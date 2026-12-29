// Add the app's own ride sounds only to the film that opens on a click.
// Call from the repository root with a silent deliver.mjs edit and a new path.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { chromium } from '@playwright/test'
import { build } from 'vite'
import { cuts, frames } from './deliver.mjs'

const [input, output] = process.argv.slice(2)
if (!input || !output || existsSync(output))
  throw Error('Usage: node tools/entdecken/dub.mjs <silent.mp4> <new.mp4>')
const source = resolve(input),
  result = resolve(output)
function run(name, args, input) {
  const job = spawnSync(name, args, { input, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
  if (job.status !== 0) throw job.error ?? Error(job.stderr)
  return job
}
function tracks(file) {
  return JSON.parse(run('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', file]).stdout).streams
}
const duration = frames(cuts.strom) / 30
function checkVideo(v) {
  assert.equal(v.codec_name, 'h264')
  assert.equal(v.avg_frame_rate, '30/1')
  assert.equal(v.width, 1920)
  assert.equal(v.height, 1080)
  assert.equal(+v.nb_frames, duration * 30)
  assert.equal(+v.duration, duration)
}
const [picture, extra] = tracks(source)
assert(!extra, 'Expected silent input')
checkVideo(picture)
const layers = readFileSync('public/atmo/riverside.mp3')
const [bundle] = await build({
  configFile: false,
  logLevel: 'error',
  build: {
    write: false,
    target: 'es2022',
    lib: { entry: 'tools/entdecken/kulisse.ts', formats: ['es'] },
  },
})
const browser = await chromium.launch({
  channel: 'chrome',
  chromiumSandbox: true,
  headless: true,
  args: ['--disable-gpu', '--mute-audio'],
})
let audio
try {
  const page = await browser.newPage()
  const origin = 'http://localhost'
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) return route.abort()
    if (url.pathname === '/')
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Strom</title>' })
    if (url.pathname === '/atmo/riverside.mp3')
      return route.fulfill({ contentType: 'audio/mpeg', body: layers })
    const part = bundle.output.find((file) => '/' + file.fileName === url.pathname)
    if (!part) return route.abort()
    return route.fulfill({ contentType: 'text/javascript', body: part.code ?? part.source })
  })
  await page.goto(origin)
  const { fileName } = bundle.output.find((file) => file.isEntry)
  const data = await page.evaluate(
    async ({ entry, tracks }) => (await import(entry)).renderFilm(tracks),
    { entry: '/' + fileName, tracks: cuts.strom },
  )
  audio = Buffer.from(data, 'base64')
} finally {
  await browser.close()
}

const rate = 48000
assert.equal(audio.byteLength, duration * rate * 2 * 4)
assert(new Float32Array(audio.buffer, audio.byteOffset, audio.byteLength / 4).every(Number.isFinite))
const base = ['-hide_banner', '-nostdin', '-xerror', '-nostats', '-threads', '1', '-filter_threads', '1']
const colour = 'highpass=f=43,highshelf=f=2650:g=-5'
const stream = ['-f', 'f32le', '-ar', String(rate), '-ac', '2', '-i', 'pipe:0']
function meter(args, raw = false) {
  const filter = (raw ? colour + ',' : '') + 'ebur128=peak=true:framelog=verbose'
  const { stderr } = run(
    'ffmpeg',
    [...base, ...args, '-vn', '-af', filter, '-f', 'null', '-'],
    raw ? audio : undefined,
  )
  const lufs = Number(/I:\s*(-?[\d.]+) LUFS/.exec(stderr)?.[1])
  const peak = Number(/Peak:\s*(-?[\d.]+) dBFS/.exec(stderr)?.[1])
  assert(Number.isFinite(peak) && Number.isFinite(lufs) && lufs > -65, 'Missing audio')
  return { lufs, peak }
}
const before = meter(stream, true)
const gain = Math.min(-26 - before.lufs, -3 - before.peak)
run(
  'ffmpeg',
  [
    ...base,
    '-n',
    '-i',
    source,
    ...stream,
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-c:v',
    'copy',
    '-af',
    colour + ',volume=' + gain + 'dB',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-map_metadata',
    '-1',
    '-movflags',
    '+faststart',
    result,
  ],
  audio,
)
const [video, sound, rest] = tracks(result)
checkVideo(video)
assert(!rest && sound.codec_name === 'aac' && sound.channels === 2 && +sound.sample_rate === rate)
assert(Math.abs(+sound.duration - duration) < 0.001)
function hash(file) {
  return run('ffmpeg', [
    ...base,
    '-v',
    'error',
    '-i',
    file,
    '-map',
    '0:v:0',
    '-c:v',
    'copy',
    '-f',
    'hash',
    '-',
  ]).stdout.trim()
}
const videoHash = hash(result)
assert.equal(videoHash, hash(source))
const after = meter(['-i', result])
console.log(JSON.stringify({ duration, videoHash, before, gain, after, chrome: browser.version() }))
assert(after.peak < -1 && after.lufs <= -22 && after.lufs >= -28)
