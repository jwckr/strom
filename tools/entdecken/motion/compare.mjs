// Compare one looped film with its captured frames and with the earlier,
// hard-cut film. Writes NAME.json and a contact sheet into the report folder.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkFilm, decode, difference, small } from './check.mjs'
import { graph, readClip, scaled } from './loop.mjs'
import { count, lead } from './timeline.mjs'

const [media, previous, report, pair] = process.argv.slice(2)
const { name, format, source, approach } = await readClip(pair)
const film = join(media, name + '.mp4')
const old = join(previous, name + '.mp4')
const quiet = ['-v', 'error', '-nostdin', '-threads', '1']
const images = (dir, first = 0) => [
  '-threads',
  '1',
  '-framerate',
  '30',
  '-start_number',
  String(first),
  '-i',
  join(dir, '%03d.jpg'),
]
const run = (args) => execFileSync('ffmpeg', [...quiet, ...args], { maxBuffer: 1 << 26 })
const round = (v) => Number(v.toFixed(4))

const levels = `scale=288:${format === 'wide' ? 120 : 288}:flags=area:in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p`
const seen = decode(['-i', film], ['-vf', small(format)], format)
const seenBefore = decode(['-i', old], ['-vf', small(format)], format)
const expected = decode(
  [...images(source), ...images(approach)],
  ['-filter_complex_threads', '1', '-filter_complex', graph(levels), '-map', '[film]'],
  format,
)

// Every film frame has to look most like its own source image, and clearly
// less like the images before and after it. That rules out a dropped,
// repeated or shifted frame, including the first and last one.
let clearest = 0,
  clearestAt = 0,
  error = 0
for (let i = 0; i < count; i++) {
  const own = difference(seen, i, expected, i, format)
  const next = Math.min(
    ...[-2, -1, 1, 2].map((k) => difference(seen, i, expected, (i + k + count) % count, format)),
  )
  assert(own < next, `Frame ${i} is not in its place`)
  error = Math.max(error, own)
  if (own / next > clearest) {
    clearest = own / next
    clearestAt = i
  }
}

function seamOf(gray) {
  const step = (i) => difference(gray, (i + 1) % count, gray, (i + count) % count, format)
  const around = [-5, -4, -3, -2, -1, 1, 2, 3, 4, 5]
    .map((k) => step(count - 1 + k))
    .sort((a, b) => a - b)
  const usual = (around[4] + around[5]) / 2
  const overlap = Array.from({ length: lead }, (_, k) => step(count - lead - 1 + k))
  const ride = Array.from({ length: count - lead - 1 }, (_, i) => step(i)).sort((a, b) => a - b)
  return {
    step: round(step(count - 1)),
    usual: round(usual),
    ratio: round(step(count - 1) / usual),
    overlapMax: round(Math.max(...overlap)),
    rideMedian: round(ride[ride.length >> 1]),
    rideMax: round(ride.at(-1)),
  }
}

const hashes = (file) =>
  run(['-i', file, '-fps_mode', 'passthrough', '-f', 'framemd5', '-'])
    .toString()
    .split('\n')
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split(',').pop().trim())
const now = hashes(film)
const before = hashes(old)
const changed = now.findIndex((hash, i) => hash !== before[i])

// Compare the last 50 frames at full size, each with its own ideal image.
const from = count - 50
function similarity(file, inputs, ideal) {
  const lines = run([
    ...inputs,
    ...['-i', file, '-filter_complex_threads', '1', '-filter_complex'],
    `${ideal};[${inputs.filter((v) => v === '-i').length}:v]trim=start_frame=${from},setpts=PTS-STARTPTS[seen];[seen][film]ssim=stats_file=-[out]`,
    ...['-map', '[out]', '-f', 'null', '-'],
  ])
  const all = [...lines.toString().matchAll(/All:([\d.]+)/g)].map((m) => Number(m[1]))
  assert.equal(all.length, 50)
  const mean = (part) => round(part.reduce((a, b) => a + b, 0) / part.length)
  return {
    ride: mean(all.slice(0, 50 - lead)),
    overlap: mean(all.slice(50 - lead)),
    worst: Math.min(...all),
  }
}
const last = images(source, from)
const quality = similarity(film, [...last, ...images(approach)], graph(scaled(format), from))
const qualityBefore = similarity(old, last, `[0:v]settb=1/30,${scaled(format)}[film]`)

// The second rendering of frame 0 against the one already in the film.
const plain = (file) => run(['-i', file, '-pix_fmt', 'gray', '-f', 'rawvideo', '-'])
const [end, start, next, eve] = [
  join(approach, '020.jpg'),
  join(source, '000.jpg'),
  join(source, '001.jpg'),
  join(approach, '019.jpg'),
].map(plain)
function apart(a, b) {
  let sum = 0,
    visible = 0
  for (let k = 0; k < a.length; k++) {
    const d = Math.abs(a[k] - b[k])
    sum += d
    if (d > 8) visible++
  }
  return { mean: round(sum / a.length), over8Percent: round((100 * visible) / a.length) }
}

const poster = join(previous, name + '.webp')
const still = run([
  ...['-i', film, '-frames:v', '1', '-vf'],
  'scale=in_color_matrix=bt709:out_color_matrix=bt601:flags=accurate_rnd+full_chroma_int',
  ...['-c:v', 'libwebp', '-quality', '93', '-f', 'webp', '-'],
])
const sha = (data) => createHash('sha256').update(data).digest('hex')

const result = {
  name,
  film: checkFilm(film, format),
  before: seamOf(seenBefore),
  after: seamOf(seen),
  order: { highestError: round(error), closestNeighbour: round(clearest), at: clearestAt },
  sameAsBefore: changed < 0 ? count : changed,
  posterUnchanged: existsSync(poster) && sha(still) === sha(readFileSync(poster)),
  ssim: { before: qualityBefore, after: quality },
  connection: { frame0: apart(end, start), step: apart(eve, start), nextStep: apart(start, next) },
}
writeFileSync(join(report, name + '.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' })

const shown = [429, 434, 437, 440, 443, 446, 449, 450]
const size = format === 'wide' ? '576:240' : '320:320'
const row = (i, label) =>
  `[${i}:v]select='${shown.map((n) => `eq(n,${n})`).join('+')}',scale=${size}:flags=area,` +
  `drawtext=text='${label} %{eif\\:mod(t*30+0.5\\,450)\\:d}':x=8:y=8:fontsize=18:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=4,` +
  `setpts=N/30/TB,tile=4x2:padding=4[r${i}]`
run([
  ...['-stream_loop', '1', '-i', old, '-stream_loop', '1', '-i', film, '-filter_complex_threads', '1'],
  '-filter_complex',
  `${row(0, 'vorher')};${row(1, 'nachher')};[r0][r1]vstack[out]`,
  ...['-map', '[out]', '-frames:v', '1', '-q:v', '3', '-n', join(report, name + '.jpg')],
])
console.log(JSON.stringify(result))
