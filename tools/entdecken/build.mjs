// The optional film edition is a separate build. Never replace the installed
// app, its media manifest, or the user's working copy of public/panorama.
import { constants } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { inspect, parseIndex } from '../../scripts/assets.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const filmName =
  /^(?:(?:motion-)?lights\.json|rider\.webp|strom\.mp4|studio-(?:fahrt|rueckblick|trikot)(?:-en)?\.webp|(?:(?:rhein|grunewald|bruecke|messedamm)-(?:tall|wide)|fahrt|strecke-(?:city|north|long|havel))\.(?:webp|mp4))$/

export function filmIndex(contents) {
  const keys = new Set()
  const records = contents
    .trimEnd()
    .split(/\r?\n/)
    .map((line) => {
      const [sha256, name, ...more] = line.split('  ')
      if (!/^[0-9a-f]{64}$/.test(sha256) || !filmName.test(name) || more.length || keys.has(name))
        throw Error('Ungültiger Eintrag im Filmpaket')
      keys.add(name)
      return { name, sha256 }
    })
  if (records.length !== 36) throw Error('Unvollständiges Filmpaket')
  return records
}

async function verify(directory, records) {
  const bad = await inspect(directory, records)
  if (bad.length) throw Error('Fehlende oder geänderte Datei im Paket – ' + bad[0].name)
}
async function copy(from, to, names) {
  for (const name of names) {
    const target = path.join(to, name)
    await mkdir(path.dirname(target), { recursive: true })
    await copyFile(path.join(from, name), target, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
  }
}

async function main() {
  if (process.argv.length !== 3) throw Error('Aufruf mit dem Ordner der 36 Filmdateien')
  const sources = path.resolve(process.argv[2])
  const base = path.join(root, 'public')
  const normal = parseIndex(await readFile(path.join(root, 'scripts/assets.sha256'), 'utf8')).filter(
    ({ name }) => !name.startsWith('panorama/'),
  )
  const media = filmIndex(await readFile(new URL('film.sha256', import.meta.url), 'utf8'))
  await verify(sources, media)
  await verify(base, normal)
  const cache = path.join(root, '.cache')
  await mkdir(cache, { recursive: true })
  const outDir = await mkdtemp(path.join(cache, 'entdecken-'))
  await copy(base, outDir, [
    ...normal.map((r) => r.name),
    'strom.svg',
    'strom-marke.svg',
    'strom-klein.svg',
  ])
  const panorama = path.join(outDir, 'panorama')
  await copy(
    sources,
    panorama,
    media.map((r) => r.name),
  )
  const { build } = await import('vite')
  await build({ root, mode: 'film', build: { outDir, copyPublicDir: false, emptyOutDir: false } })
  await verify(outDir, normal)
  await verify(panorama, media)
  console.log(outDir)
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e.message)
    process.exitCode = 1
  })
}
