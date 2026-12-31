import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { installedAssets, parseIndex } from '../scripts/assets.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const read = (file) => readFile(join(root, file), 'utf8')
const hash = (data) => createHash('sha256').update(data).digest('hex')
const line = (file, data) => hash(data) + '  ' + file
const film = 'scenes/city-day.mp4'
const extra = 'paderborn/stadt.bin'
const day = 'scenes/north-day.mp4'

describe('public and development data', () => {
  let project, installed, source
  beforeEach(async () => {
    project = await mkdtemp(join(tmpdir(), 'strom-source-'))
    installed = join(project, 'public')
    source = join(project, 'unpacked')
    const scripts = join(project, 'scripts')
    await mkdir(scripts)
    for (const dir of [source, installed])
      for (const folder of ['scenes', 'paderborn']) await mkdir(join(dir, folder), { recursive: true })
    for (const file of ['asset-id.mjs', 'assets.mjs'])
      await copyFile(join(root, 'scripts', file), join(scripts, file))
    await writeFile(join(scripts, 'assets.json'), JSON.stringify({ url: 'offline:', megabytes: 1 }))
    await writeFile(
      join(scripts, 'assets-release.sha256'),
      [line(film, 'old'), line(day, 'same')].join('\n'),
    )
    await writeFile(
      join(scripts, 'assets.sha256'),
      [line(film, 'new'), line(day, 'same'), line(extra, 'city')].join('\n'),
    )
    await writeFile(join(installed, day), 'same')
    await writeFile(join(installed, film), 'old')
    await writeFile(join(source, film), 'new')
    await writeFile(join(source, extra), 'city')
  })
  afterEach(async () => rm(project, { recursive: true, force: true }))

  function run(args, own = '') {
    return execFileSync(process.execPath, ['scripts/assets.mjs', ...args], {
      cwd: project,
      encoding: 'utf8',
      stdio: 'pipe',
      env: { ...process.env, STROM_ASSETS: own },
    })
  }

  it('keeps built-in scenery with only previews and recognises the first world asset', async () => {
    const previews = await installedAssets(project)
    expect(previews.baseOnly).toBe(true)
    await writeFile(join(installed, extra), 'city')
    const world = await installedAssets(project)
    expect(world.baseOnly).toBe(false)
    expect(world.id).not.toEqual(previews.id)
    expect(world.missingScenes).toEqual(previews.missingScenes)
  })

  it.each([
    ['seentour', 'paderborn/seentour.bin'],
    ['grafenberg', 'grafenberg/ufer.bin'],
  ])('identifies standalone %s files without requiring shared scenery', async (route, model) => {
    const photo = route + '-day.webp'
    const film = route + '-day.mp4'
    await writeFile(
      join(project, 'scripts/assets.sha256'),
      [line('scenes/' + photo, 'photo'), line('scenes/' + film, 'film'), line(model, 'model')].join(
        '\n',
      ),
    )
    const empty = await installedAssets(project)
    expect(empty.missingScenes).toEqual([photo, film])
    await writeFile(join(installed, 'scenes', photo), 'photo')
    const partial = await installedAssets(project)
    expect(partial.id).not.toEqual(empty.id)
    expect(partial.missingScenes).toEqual([film])
    await mkdir(join(installed, model.split('/')[0]), { recursive: true })
    await writeFile(join(installed, model), 'model')
    const buildings = await installedAssets(project)
    expect(buildings.id).not.toEqual(partial.id)
    expect(buildings.baseOnly).toBe(true)
    expect(buildings.missingScenes).toEqual([film])
  })

  it('accepts a verified public pack offline and distinguishes it from the current pack', () => {
    expect(run(['sync'])).toContain('0 Dateien übernommen')
    expect(run(['check'])).toContain('Veröffentlichtes Paket')
    expect(() => run(['check', '--current'])).toThrow(/fehlen oder weichen ab/)
  })

  async function publishFixture() {
    const archive = join(project, 'published.tar.gz')
    execFileSync('tar', ['-czf', archive, film, day], {
      cwd: installed,
      env: { ...process.env, COPYFILE_DISABLE: '1' },
    })
    const bytes = await readFile(archive)
    const url = 'data:application/gzip;base64,' + bytes.toString('base64')
    await writeFile(
      join(project, 'scripts', 'assets.json'),
      JSON.stringify({ url, sha256: hash(bytes), megabytes: 1 }),
    )
  }

  it('installs the published archive on a clean checkout before upgrading it', async () => {
    await publishFixture()
    await rm(installed, { recursive: true })
    expect(run(['sync'])).toContain('2 Dateien übernommen')
    expect(run(['check'])).toContain('Veröffentlichtes Paket')
    expect(await readFile(join(installed, film), 'utf8')).toBe('old')
    expect(run(['sync'], source)).toContain('2 Dateien übernommen')
    expect(run(['check', '--current'])).toContain('3 Dateien')
  })

  it('repairs a partial pack from the release when both manifests agree, even with --current', async () => {
    await publishFixture()
    const scripts = join(project, 'scripts')
    await copyFile(join(scripts, 'assets-release.sha256'), join(scripts, 'assets.sha256'))
    await rm(join(installed, day))
    expect(run(['sync', '--current'])).toContain('1 Datei übernommen')
    expect(run(['check', '--current'])).toContain('Veröffentlichtes Paket')
    expect(await readFile(join(installed, day), 'utf8')).toBe('same')
  })

  it('imports all development files from an explicit source and keeps them on later syncs', async () => {
    expect(run(['sync'], source)).toContain('2 Dateien übernommen')
    expect(run(['check', '--current'])).toContain('3 Dateien')
    expect(run(['sync'])).toContain('0 Dateien übernommen')
    expect(await readFile(join(installed, film), 'utf8')).toBe('new')
    expect(await readFile(join(installed, extra), 'utf8')).toBe('city')
  })

  it('does not replace newer films in a partial installation with older downloads', async () => {
    await writeFile(join(installed, film), 'new')
    expect(() => run(['sync'])).toThrow(/STROM_ASSETS/)
    expect(await readFile(join(installed, film), 'utf8')).toBe('new')
    expect(() => run(['check'])).toThrow(/fehlen oder weichen ab/)
  })

  it('rejects damaged files and fails before deploying a bad upgrade', async () => {
    await writeFile(join(source, extra), 'corrupt')
    expect(() => run(['sync'], source)).toThrow(/Prüfsumme/)
    expect(await readFile(join(installed, film), 'utf8')).toBe('old')
    await writeFile(join(installed, day), 'broken')
    expect(() => run(['check'])).toThrow(/fehlen oder weichen ab/)
  })
})

it('ships both Paderborn routes and Grafenberg with their city models and previews', async () => {
  const available = JSON.parse(await read('scripts/assets.json'))
  const released = parseIndex(await read('scripts/assets-release.sha256'))
  const current = parseIndex(await read('scripts/assets.sha256'))
  const previews = parseIndex(await read('tools/welcome/paderborn.sha256'))
  expect(available.url).toMatch(
    /^https:\/\/github\.com\/jwckr\/strom\/releases\/download\/v(\d+\.\d+\.\d+)\/Strom-assets-\1\.tar\.gz$/,
  )
  expect(available.sha256).toMatch(/^[a-f0-9]{64}$/)
  const files = new Set(current.map(({ name }) => name))
  expect(released.every(({ name }) => files.has(name))).toBe(true)
  const published = new Set(released.map(({ name }) => name))
  for (const model of ['paderborn/stadt.bin', 'paderborn/seentour.bin', 'grafenberg/ufer.bin'])
    expect(published.has(model)).toBe(true)
  for (const route of ['seentour', 'grafenberg'])
    for (const light of ['day', 'sunset', 'dusk'])
      for (const type of ['mp4', 'jpg', 'webp'])
        expect(published.has(`scenes/${route}-${light}.${type}`)).toBe(true)
  expect(previews.every(({ name }) => published.has(name))).toBe(true)
  expect(previews).toHaveLength(9)
  expect(previews.every(({ name }) => name.startsWith('scenes/haxterberg-') && files.has(name))).toBe(
    true,
  )
})

it('builds the bilingual product page from this checkout and advertises the same installer as the README', async () => {
  const output = await mkdtemp(join(tmpdir(), 'strom-product-'))
  try {
    execFileSync(process.execPath, ['produkt/bauen.mjs', output, output, '--nur-text'], {
      cwd: root,
      stdio: 'pipe',
      env: { ...process.env, VITEST: '' },
    })
    const html = await readFile(join(output, 'index.html'), 'utf8')
    const readme = await read('README.md')
    expect(await readFile(join(output, 'README.md'), 'utf8')).toEqual(readme)
    const links = [
      ...readme.matchAll(
        /https:\/\/github\.com\/jwckr\/strom\/releases\/download\/v(\d+\.\d+\.\d+)\/Strom-\1\.dmg/g,
      ),
    ]
    expect(links.length).toBeGreaterThan(0)
    expect(new Set(links.map(([url]) => url)).size).toBe(1)
    expect(html).toContain('href="' + links[0][0] + '"')
    expect(html).toContain('Haxterberg und Almetal')
    expect(html).toContain('Paderborn')
    const installer = JSON.parse(await read('produkt/download.json'))
    const pack = JSON.parse(await read('scripts/assets.json'))
    const notes = await read('docs/releases/' + installer.version + '.md')
    expect(links[0][1]).toBe(installer.version)
    expect(await readFile(join(output, '.nojekyll'), 'utf8')).toBe('')
    expect(readme).toContain('docs/releases/' + installer.version + '.md')
    expect(readme).toContain(pack.url)
    for (const text of [readme, html, notes]) {
      expect(text).toContain(links[0][0] + '.sha256')
      for (const pr of [1, 2, 3]) expect(text).toContain('https://github.com/jwckr/strom/pull/' + pr)
    }
    expect(html).toContain('/releases/tag/v' + installer.version)
    expect(html).not.toMatch(/<video[^>]*\bautoplay\b/)
    for (const [, file] of readme.matchAll(/https:\/\/jwckr\.github\.io\/strom\/(medien\/[\w.-]+)/g))
      expect(html).toContain(file)
    expect(html.match(/<article class="route pad"/g)).toHaveLength(7)
    expect(html.match(/class="scene pad"/g)).toHaveLength(4)
    for (const clip of ['grafenberg', 'seentour', 'haxterberg', 'fahrt-paderborn']) {
      expect(html).toContain('poster="medien/' + clip + '.jpg"')
      for (const suffix of ['-klein', '-gross', ''])
        expect(html).toContain('src="medien/' + clip + suffix + '.mp4"')
    }
    expect(html).toContain('Grafenberger Bergrunde')
    expect(html).toContain('Paderborner Seentour')
    expect(html).toContain('David')
    expect(html).toContain('24.5')
    expect(html).toContain('24,5')
    expect(html).toContain('248 m')
    expect(html).not.toMatch(/Four loops|Vier Runden|four loops|vier Runden/)
    expect(html).not.toMatch(/\[\[|\{\{|undefined/)
  } finally {
    await rm(output, { recursive: true, force: true })
  }
})
