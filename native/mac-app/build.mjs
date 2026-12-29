#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import {
  constants,
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
} from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeLicenses } from './licenses.mjs'
import { verifyWebAssets } from '../../scripts/asset-id.mjs'
import { check, version as nodeVersion } from './runtime.mjs'

const sources = fileURLToPath(new URL('.', import.meta.url))
const project = resolve(sources, '../..')
const cache = join(project, '.cache')
const runtime = join(cache, 'runtime', nodeVersion)
const dist = resolve(process.argv[2] ?? process.env.STROM_DIST ?? join(project, 'dist'))
const stat = (path) => lstatSync(path, { throwIfNoEntry: false })

function run(command, ...args) {
  execFileSync('/usr/bin/' + command, args, { stdio: ['ignore', 'ignore', 2] })
}

function copy(source, target) {
  if (!lstatSync(source).isFile()) throw Error('Reguläre Datei erwartet – ' + source)
  copyFileSync(source, target, constants.COPYFILE_EXCL)
}

// Fail on unexpected input instead of silently omitting part of a public build.
const webFile =
  /\.(html|js|css|svg|ico|woff2?|png|jpe?g|webp|avif|mp3|wav|ogg|mp4|webm|csv|json|bin|hdr|glb|gltf|ktx2|wasm)$/i
const privateFile = /^(strom-.*\.(csv|png)|.*(credentials?|passwords?|secrets?|tokens?)\.json)$/i

function copyWeb(source, target) {
  mkdirSync(target)
  for (const name of readdirSync(source)) {
    const file = join(source, name)
    const out = join(target, name)
    if (name.startsWith('.') || name === 'node_modules' || privateFile.test(name))
      throw Error('Unerwarteter Eintrag im Web-Build – ' + file)
    if (lstatSync(file).isDirectory()) copyWeb(file, out)
    else if (webFile.test(name)) copy(file, out)
    else throw Error('Unbekannter Dateityp im Web-Build – ' + file)
  }
}

function icon(output, resources) {
  const set = join(output, 'Strom.iconset')
  mkdirSync(set)
  for (const size of [16, 32, 128, 256, 512]) {
    const base = join(set, 'icon_' + size + 'x' + size)
    for (const scale of [1, 2]) {
      const px = String(size * scale)
      // The rider needs room. Menus and lists get the three-lane version.
      const svg = join(project, size * scale > 48 ? 'public/strom.svg' : 'public/strom-klein.svg')
      const png = base + (scale === 2 ? '@2x.png' : '.png')
      run('sips', '-s', 'format', 'png', '-z', px, px, svg, '--out', png)
    }
  }
  run('iconutil', '-c', 'icns', set, '-o', join(resources, 'Strom.icns'))
  rmSync(set, { recursive: true })
}

async function build(output) {
  const app = join(output, 'Strom.app')
  const contents = join(app, 'Contents')
  const resources = join(contents, 'Resources')
  const exe = join(contents, 'MacOS/Strom')
  const ble = join(resources, '.cache/strom-ble')
  mkdirSync(join(contents, 'MacOS'), { recursive: true })
  mkdirSync(join(resources, 'scripts'), { recursive: true })
  copyWeb(dist, join(resources, 'dist'))
  for (const script of [
    'scripts/start.mjs',
    'scripts/ble-bridge.mjs',
    'scripts/asset-id.mjs',
    'scripts/assets.sha256',
  ])
    copy(join(project, script), join(resources, script))
  await verifyWebAssets(resources, join(resources, 'dist'))
  // Build into this bundle alone. The producer's cached helper may belong
  // to a different revision or be in use by a local training session.
  execFileSync(
    '/bin/bash',
    [join(project, 'native/mac-ble/build.sh'), '--package', join(resources, '.cache')],
    { stdio: ['ignore', 'ignore', 2], timeout: 60000 },
  )
  run('lipo', ble, '-verify_arch', 'arm64')
  run('codesign', '--verify', '--strict', '-R', '=identifier "app.strom.indoor.ble"', ble)
  // The official binary keeps its own signature, which also allows its just-in-time compiler.
  mkdirSync(join(resources, 'node'))
  for (const name of ['node', 'LICENSE']) copy(join(runtime, name), join(resources, 'node', name))
  run('codesign', '--verify', '--strict', '-R', '=anchor apple generic', join(resources, 'node/node'))
  writeLicenses(project, runtime, join(resources, 'Lizenzen'))
  copy(join(sources, 'Info.plist'), join(contents, 'Info.plist'))
  // macOS shows the Bluetooth request in the language of the system.
  mkdirSync(join(resources, 'en.lproj'))
  copy(join(sources, 'InfoPlist.en.strings'), join(resources, 'en.lproj/InfoPlist.strings'))
  mkdirSync(join(resources, 'de.lproj'))
  copy(join(sources, 'InfoPlist.de.strings'), join(resources, 'de.lproj/InfoPlist.strings'))
  icon(output, resources)
  run(
    'xcrun',
    '--sdk',
    'macosx',
    'swiftc',
    '-swift-version',
    '5',
    '-warnings-as-errors',
    '-target',
    'arm64-apple-macosx13.0',
    '-j',
    '1',
    '-parse-as-library',
    join(sources, 'Server.swift'),
    join(sources, 'App.swift'),
    '-o',
    exe,
  )
  run('codesign', '--force', '--sign', '-', '--timestamp=none', app)
  run('codesign', '--verify', '--deep', '--strict', app)
  console.log(app)
}

try {
  if (process.argv.length > 3) throw Error('Aufruf: node native/mac-app/build.mjs [Web-Build]')
  if (process.platform !== 'darwin' || process.arch !== 'arm64')
    throw Error('Bitte auf einem Mac mit Apple Silicon und nativem Node bauen.')
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (major < 22 || (major === 22 && minor < 12)) throw Error('Node.js ab 22.12 erforderlich.')
  if (!stat(dist)?.isDirectory() || !stat(join(dist, 'index.html'))?.isFile())
    throw Error('Als Quelle einen fertigen Strom-Web-Build angeben.')
  const index = readFileSync(join(dist, 'index.html'), 'utf8')
  const entry = index.match(/<script\b[^>]*\bsrc="\/(assets\/[\w.-]+\.js)"/)?.[1]
  if (!index.includes('<title>Strom') || !entry || !stat(join(dist, entry))?.isFile())
    throw Error('Die Quelle ist kein fertiger Strom-Web-Build.')
  if (!stat(cache)?.isDirectory() || (cache + sep).startsWith(realpathSync(dist) + sep))
    throw Error('Separate lokale .cache erforderlich. Prüfe die Quelle und native/mac-app/runtime.mjs.')
  check(runtime)
  // No caller-supplied output, replacement or cleanup of any existing build.
  const output = mkdtempSync(join(cache, 'strom-app-'))
  try {
    await build(output)
  } catch (error) {
    rmSync(output, { recursive: true, force: true })
    throw error
  }
} catch (error) {
  console.error('Strom.app konnte nicht gebaut werden. ' + error.message)
  process.exitCode = 1
}
