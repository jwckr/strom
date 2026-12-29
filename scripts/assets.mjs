// A public pack can predate the code on main. STROM_ASSETS points to the
// development pack in a directory or at an rsync address like host:path/.
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { parseIndex } from './asset-id.mjs'

export { installedAssets, parseIndex } from './asset-id.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const remote = /^[\w.@-]{2,}:/
const hash = (buffer) => createHash('sha256').update(buffer).digest('hex')

async function safeDirectory(dir) {
  const stat = await lstat(dir).catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
  if (stat && !stat.isDirectory()) throw Error('Kein lokales Verzeichnis: ' + dir)
}

export async function inspect(directory, records) {
  const changed = []
  await safeDirectory(directory)
  for (const record of records) {
    const file = path.join(directory, record.name)
    await safeDirectory(path.dirname(file))
    try {
      if (!(await lstat(file)).isFile() || hash(await readFile(file)) !== record.sha256)
        changed.push(record)
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
      changed.push(record)
    }
  }
  return changed
}

/** Unpacks a release pack into a temporary folder and hands it to `use`. The hash is checked first. */
export async function withPack({ url, sha256 }, use) {
  const folder = await mkdtemp(path.join(tmpdir(), 'strom-pack-'))
  try {
    const response = await fetch(url)
    if (!response.ok) throw Error('Datenpaket nicht erreichbar, HTTP ' + response.status + ' – ' + url)
    const file = path.join(folder, 'pack.tar.gz')
    const digest = createHash('sha256')
    const measure = new Transform({
      transform(chunk, _, done) {
        digest.update(chunk)
        done(null, chunk)
      },
    })
    await pipeline(Readable.fromWeb(response.body), measure, createWriteStream(file))
    if (digest.digest('hex') !== sha256) throw Error('Prüfsumme des Datenpakets stimmt nicht.')
    const files = path.join(folder, 'files')
    await mkdir(files)
    const unpack = spawnSync('tar', ['-xzf', file, '-C', files], { encoding: 'utf8' })
    if (unpack.status !== 0) throw Error(unpack.stderr.trim() || 'Datenpaket nicht lesbar')
    return await use(files)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

export async function restore(directory, records, source) {
  const needed = await inspect(directory, records)
  if (!needed.length) return 0
  if (!remote.test(source)) source = path.resolve(source) + path.sep
  await mkdir(path.dirname(directory), { recursive: true })
  const staging = await mkdtemp(path.join(path.dirname(directory), '.strom-import-'))
  try {
    const copy = spawnSync('rsync', ['-rt', '--files-from=-', '--', source, staging + '/'], {
      input: needed.map(({ name }) => name + '\n').join(''),
      encoding: 'utf8',
      timeout: 180000,
    })
    if (copy.status !== 0)
      throw Error(copy.error?.message ?? (copy.stderr.trim() || 'Übertragung fehlgeschlagen'))
    const rejected = await inspect(staging, needed)
    if (rejected.length) throw Error('Prüfsumme stimmt nicht: ' + rejected.map((x) => x.name).join(', '))
    // Only verified files are moved. Leave unrelated user data and working packages in place.
    for (const { name } of needed) {
      const file = path.join(directory, name)
      await mkdir(path.dirname(file), { recursive: true })
      await rename(path.join(staging, name), file)
    }
    return needed.length
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

async function installation(directory, requireCurrent) {
  const index = async (name) => parseIndex(await readFile(new URL(name, import.meta.url), 'utf8'))
  const current = await index('assets.sha256')
  const missing = await inspect(directory, current)
  const published = await index('assets-release.sha256')
  const expected = new Map(current.map(({ name, sha256 }) => [name, sha256]))
  const changed = published.filter(({ name, sha256 }) => expected.get(name) !== sha256)
  // On a release the verified download is also a valid source for --current.
  if (!changed.length && published.length === current.length)
    return { current: false, list: published, missing }

  const development = { current: true, list: current, missing }
  if (requireCurrent || !missing.length) return development

  // Keep newer files even if the development pack is incomplete. Only files
  // with a different digest need a second check against the published pack.
  const absent = new Set(missing.map(({ name }) => name))
  if (changed.some(({ name }) => expected.has(name) && !absent.has(name))) return development
  const sharedMissing = published.filter(
    ({ name, sha256 }) => expected.get(name) === sha256 && absent.has(name),
  )
  return {
    current: false,
    list: published,
    missing: [...sharedMissing, ...(await inspect(directory, changed))],
  }
}

async function main() {
  const target = path.join(root, 'public')
  const sync = process.argv[2] === 'sync'
  const own = sync && process.env.STROM_ASSETS
  const { current, list, missing } = await installation(
    target,
    own || process.argv.includes('--current'),
  )
  const label = current ? 'Entwicklungspaket' : 'Veröffentlichtes Paket'
  if (sync) {
    let count = 0
    if (own) count = await restore(target, missing, own)
    else if (missing.length) {
      if (current)
        throw Error(
          'Entwicklungspaket unvollständig. Bitte mit STROM_ASSETS ergänzen. Die vorhandenen Dateien bleiben erhalten.',
        )
      const pack = JSON.parse(await readFile(new URL('assets.json', import.meta.url), 'utf8'))
      console.log('Lade das Datenpaket, rund ' + pack.megabytes + ' MB – ' + pack.url)
      count = await withPack(pack, (files) => restore(target, missing, files))
    }
    const copied = count === 1 ? '1 Datei' : count + ' Dateien'
    console.log(label + ' · ' + copied + ' übernommen. Alle ' + list.length + ' Dateien geprüft.')
    return
  }
  if (missing.length) {
    console.error(
      label + ' · ' + missing.length + ' von ' + list.length + ' Dateien fehlen oder weichen ab.',
    )
    for (const name of new Set(missing.map((x) => x.name.split('/')[0]))) console.error(' · ' + name)
    console.error(
      current
        ? 'Mit STROM_ASSETS und npm run assets:sync ergänzen. Die Basisversion bleibt verfügbar.'
        : 'Mit npm run assets:sync aus dem Datenpaket ergänzen. Die Basisversion bleibt verfügbar.',
    )
    process.exitCode = 1
  } else console.log(label + ' · Alle ' + list.length + ' Dateien geprüft.')
}
if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error('Lokales Datenpaket: ' + e.message)
    process.exitCode = 1
  })
}
