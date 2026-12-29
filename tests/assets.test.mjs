import { afterEach, beforeEach, describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, mkdir, rm, writeFile, symlink, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
import { parseIndex, inspect, restore, withPack } from '../scripts/assets.mjs'

const sha = (text) => createHash('sha256').update(text).digest('hex')
const line = sha('rhine') + '  terrain/rhine.bin'
describe('verified local asset import', () => {
  let dir, source, dest
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'strom-transfer-'))
    source = join(dir, 'input data')
    dest = join(dir, 'public')
    await mkdir(join(source, 'terrain'), { recursive: true })
    await writeFile(join(source, 'terrain', 'rhine.bin'), 'rhine')
  })
  afterEach(async () => rm(dir, { recursive: true, force: true }))
  it('accepts only named files in the packaged folders', () => {
    for (const text of [
      '',
      line + '\n' + line,
      'bad  terrain/north.bin',
      ...[
        'terrain/../../etc',
        'terrain/north.jpg.bak',
        'ride.tcx',
        '/tmp/abc',
        'users/fahrt.gpx',
        'paderborn/other.bin',
        'paderborn/../stadt.bin',
        'panorama/secret.json',
        'panorama/other.png',
        'panorama/../lights.json',
      ].map((n) => sha('a') + '  ' + n),
    ])
      expect(() => parseIndex(text)).toThrow()
  })
  it('ships the same city plates and lighting as the reviewed captures', async () => {
    const data = await readFile(new URL('../scripts/assets.sha256', import.meta.url), 'utf8')
    const media = await readFile(new URL('../tools/entdecken/media.sha256', import.meta.url), 'utf8')
    const expected = parseIndex(media.trim().replaceAll('  ', '  panorama/'))
    expect(expected).toHaveLength(10)
    expect(parseIndex(data).filter((record) => record.name.startsWith('panorama/'))).toEqual(expected)
  })
  it('checks the actual film copy after bundling and identifies the separate film edition', async () => {
    // A real Vite build with a two-byte stand-in for a route film. The swap
    // occurs after config resolution but before Vite copies the public tree.
    await mkdir(join(dir, 'scripts'))
    await mkdir(join(dir, 'entdecken'))
    await mkdir(join(dest, 'scenes'), { recursive: true })
    await symlink(new URL('../node_modules', import.meta.url), join(dir, 'node_modules'), 'junction')
    for (const file of ['vite.config.ts', 'scripts/asset-id.mjs'])
      await writeFile(join(dir, file), await readFile(new URL('../' + file, import.meta.url)))
    await writeFile(join(dir, 'package.json'), '{"type":"module"}')
    await writeFile(join(dir, 'scripts/assets.sha256'), sha('AA') + '  scenes/city-day.mp4\n')
    await writeFile(join(dest, 'scenes/city-day.mp4'), 'AA')
    for (const entry of ['index.html', 'entdecken/index.html'])
      await writeFile(
        join(dir, entry),
        '<html><head></head><body><script type="module" src="/main.js"></script></body></html>',
      )
    await writeFile(
      join(dir, 'main.js'),
      `
      import './style.css'
      import('./renderer.js')
      new Worker(new URL('./city.worker.js', import.meta.url))
    `,
    )
    await writeFile(join(dir, 'renderer.js'), 'console.log("render")')
    await writeFile(join(dir, 'city.worker.js'), 'postMessage("city")')
    await writeFile(join(dir, 'style.css'), 'body { color: red }')
    const script = `
      import assert from 'node:assert/strict'
      import { build } from 'vite'
      import { copyFile, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
      import { verifyWebAssets } from './scripts/asset-id.mjs'
      const film = 'scenes/city-day.mp4'
      await assert.rejects(build({ logLevel:'silent', plugins:[{
        name:'change-film',
        async configResolved(){ await writeFile('public/' + film, 'BB') }
      }]}), /Streckendaten passen nicht/)
      assert.equal(await readFile('dist/' + film,'utf8'), 'BB')
      await build({ logLevel:'silent' })
      await verifyWebAssets('.', 'dist')
      const assets = await readdir('dist/assets')
      for (const part of ['renderer-', 'city.worker-', '.css'])
        assert.ok(assets.some(name => name.includes(part)), part)
      for (const name of ['index.html', 'entdecken/index.html', ...assets.map(x => 'assets/' + x)]) {
        const file = 'dist/' + name
        const original = await readFile(file)
        await rename(file, 'original')
        await assert.rejects(verifyWebAssets('.', 'dist'))
        for (const damaged of [original.subarray(1), Buffer.alloc(original.length, 65)]) {
          await writeFile(file, damaged)
          await assert.rejects(verifyWebAssets('.', 'dist'))
        }
        await rename('original', file)
        await verifyWebAssets('.', 'dist')
      }
      await build({ logLevel:'silent', build:{ outDir:'clone', copyPublicDir:false } })
      await assert.rejects(verifyWebAssets('.', 'clone'), /Streckendaten/)
      await mkdir('clone/scenes')
      await copyFile('public/' + film, 'clone/' + film)
      await verifyWebAssets('.', 'clone')
      await mkdir('edition/scenes', { recursive:true })
      await writeFile('edition/' + film, 'CC')
      await build({ logLevel:'silent', mode:'film', build:{ outDir:'edition', copyPublicDir:false, emptyOutDir:false } })
      await verifyWebAssets('.', 'edition')
      assert.equal(await readFile('public/' + film,'utf8'), 'BB')
    `
    execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: dir,
      env: { ...process.env, VITEST: '' },
      stdio: 'pipe',
    })
  }, 30_000)

  it('skips verified files and leaves unrelated files intact', async () => {
    const list = parseIndex(line)
    expect(await inspect(dest, list)).toEqual(list)
    expect(await restore(dest, list, source)).toBe(1)
    await writeFile(join(dest, 'strom.svg'), 'user')
    expect(await restore(dest, list, join(dir, 'does not exist'))).toBe(0)
    expect(await readFile(join(dest, 'strom.svg'), 'utf8')).toBe('user')
    expect(await inspect(dest, list)).toEqual([])
  })
  it('does not deploy any files if another one is damaged', async () => {
    const data = parseIndex(line + '\n' + sha('north') + '  terrain/north.bin')
    await writeFile(join(source, 'terrain', 'north.bin'), 'defect')
    await mkdir(join(dest, 'terrain'), { recursive: true })
    await writeFile(join(dest, 'terrain', 'rhine.bin'), 'old')
    await expect(restore(dest, data, source)).rejects.toThrow('Prüfsumme')
    expect(await readFile(join(dest, 'terrain', 'rhine.bin'), 'utf8')).toBe('old')
    expect(await readdir(dir)).toHaveLength(2)
  })
  it('unpacks a release pack only if its hash matches and leaves nothing behind', async () => {
    const pack = join(dir, 'pack.tar.gz')
    execFileSync('tar', ['-czf', pack, '-C', source, 'terrain'])
    const data = await readFile(pack)
    const server = createServer((_, response) => response.end(data)).listen(0, '127.0.0.1')
    await new Promise((resolve) => server.once('listening', resolve))
    const url = 'http://127.0.0.1:' + server.address().port
    let used
    try {
      const count = await withPack({ url, sha256: sha(data) }, (files) => {
        used = files
        return restore(dest, parseIndex(line), files)
      })
      expect(count).toBe(1)
      expect(await readFile(join(dest, 'terrain', 'rhine.bin'), 'utf8')).toBe('rhine')
      await expect(readdir(used)).rejects.toThrow('ENOENT')
      await expect(withPack({ url, sha256: sha('other') }, () => 1)).rejects.toThrow('Prüfsumme')
    } finally {
      server.close()
    }
  })
  it('does not follow a linked package folder', async () => {
    await mkdir(dest)
    await symlink(join(source, 'terrain'), join(dest, 'terrain'), 'dir')
    await expect(restore(dest, parseIndex(line), source)).rejects.toThrow('Verzeichnis')
  })
})
