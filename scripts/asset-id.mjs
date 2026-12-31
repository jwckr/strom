// Shared with the offline Mac launcher. No installer or network access.
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

const allowed =
  /^(?:atmo|facades|fernrelief|grunewald|havel-terrain|havelstadt|materials|nordgruen|nordstadt|portraits|quay|scenes|terrain|twin)\/[A-Za-z0-9_-]+\.(?:webp|hdr|jpg|bin|csv|mp3|mp4)$/
const panorama =
  /^panorama\/(?:lights\.json|rider\.webp|(?:rhein|grunewald|bruecke|messedamm)-(?:tall|wide)\.webp)$/
const hash = (buffer) => createHash('sha256').update(buffer).digest('hex')

export function parseIndex(text) {
  const keys = new Set()
  const records = text
    .trim()
    .split(/\r?\n/)
    .map((line) => {
      const [sha256, name, ...extra] = line.split('  ')
      if (
        extra.length ||
        !/^[a-f0-9]{64}$/.test(sha256) ||
        (!allowed.test(name) &&
          !panorama.test(name) &&
          name !== 'paderborn/stadt.bin' &&
          name !== 'grafenberg/ufer.bin' &&
          name !== 'paderborn/seentour.bin') ||
        keys.has(name)
      )
        throw new Error('Ungültiger Eintrag im Anlagenverzeichnis')
      keys.add(name)
      return { name, sha256 }
    })
  return records
}

/** Identify the actual contents of the optional data pack. A base installation,
 * an older pack and the current one can all have identical JS and CSS. Never
 * include local paths, timestamps or unrelated files in the exported identity. */
export async function installedAssets(project, directory = path.join(project, 'public')) {
  const index = await readFile(path.join(project, 'scripts', 'assets.sha256'), 'utf8')
  const fingerprint = createHash('sha256')
  const missingScenes = []
  let baseOnly = true
  for (const { name } of parseIndex(index)) {
    let digest
    try {
      digest = hash(await readFile(path.join(directory, name)))
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      if (name.startsWith('scenes/')) missingScenes.push(name.slice('scenes/'.length))
    }
    // Optional previews can be installed even on a checkout with no ride data.
    if (
      digest &&
      name !== 'grafenberg/ufer.bin' &&
      name !== 'paderborn/seentour.bin' &&
      !name.startsWith('scenes/') &&
      !name.startsWith('panorama/')
    )
      baseOnly = false
    fingerprint.update(name + ':' + (digest ?? '-') + '\n')
  }
  return { id: fingerprint.digest('hex'), missingScenes, baseOnly }
}

const pages = ['index.html', 'entdecken/index.html']
const asset = /^assets\/[\w-][\w.-]*\.(?:js|css|woff2?|webp|svg|png|wasm)$/
const invalid = (name) => Error('Web-App unvollständig oder verändert – ' + name + '. Bitte neu bauen.')

// Only the final Vite outputs, never a scan of a possibly incomplete copy.
// The outer checksum covers the sorted list, not the file containing it.
export function webManifest(files) {
  const entries = Object.keys(files)
    .sort()
    .map((name) => [name, hash(files[name])])
  return JSON.stringify({ entries, sha256: hash(JSON.stringify(entries)) }) + '\n'
}

function regular(file) {
  const info = lstatSync(file)
  if (!info.isFile()) throw invalid(path.basename(file))
  return info
}

// On a later page load only rehash files whose expected digest or metadata changed.
export function fileStamp(info) {
  return [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join(':')
}

export function verifyWebProgram(directory, previous) {
  const manifest = 'strom-web.json'
  if (!lstatSync(directory).isDirectory()) throw invalid('dist')
  const list = path.join(directory, manifest)
  regular(list)
  const { entries, sha256 } = JSON.parse(readFileSync(list, 'utf8'))
  if (!Array.isArray(entries) || hash(JSON.stringify(entries)) !== sha256) throw invalid(manifest)
  for (const dir of ['assets', 'entdecken'])
    if (!lstatSync(path.join(directory, dir)).isDirectory()) throw invalid(dir)
  const files = new Map()
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length !== 2) throw invalid(manifest)
    const [name, digest] = entry
    if (
      typeof name !== 'string' ||
      (!pages.includes(name) && !asset.test(name)) ||
      files.has(name) ||
      !/^[a-f0-9]{64}$/.test(digest)
    )
      throw invalid(manifest)
    const file = path.join(directory, name)
    const stamp = fileStamp(regular(file))
    const cached = previous?.get(name)
    if (cached?.digest !== digest || cached?.stamp !== stamp) {
      if (hash(readFileSync(file)) !== digest) throw invalid(name)
    }
    files.set(name, { digest, stamp })
  }
  if (!pages.every((name) => files.has(name)) || !entries.some(([name]) => name.endsWith('.js')))
    throw invalid(manifest)
  return files
}

/**
 * Check the final copy, not the public tree that could have changed since
 * Vite chose the posters and bundled the list of missing scenes.
 */
export async function verifyWebAssets(project, directory) {
  const { id } = await installedAssets(project, directory)
  const files = verifyWebProgram(directory)
  for (const page of pages) {
    const html = readFileSync(path.join(directory, page), 'utf8')
    if (!html.includes('<meta name="strom-assets" content="' + id + '"'))
      throw Error('Die Streckendaten passen nicht zur Web-App. Bitte die Web-App neu bauen.')
  }
  return files
}
