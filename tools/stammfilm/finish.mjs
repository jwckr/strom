import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { checkMotion } from '../entdecken/motion/check.mjs'
import { fps, viewport } from './shots.mjs'

const [directory, id] = process.argv.slice(2)
const base = join(directory, id)
const recipe = JSON.parse(await readFile(base + '.json', 'utf8'))
assert.equal(recipe.mode, 'master')
assert.equal(recipe.shot.id, id)
const count = recipe.shot.seconds * fps
assert.equal(count, recipe.frames)
const deliver = join(directory, 'deliver')
await mkdir(deliver, { recursive: true })
const video = join(deliver, id + '.mp4')
const ff = (args, options = {}) =>
  execFileSync(
    'ffmpeg',
    [
      '-nostdin',
      '-n',
      '-loglevel',
      'error',
      '-xerror',
      '-threads',
      '1',
      '-filter_threads',
      '1',
      ...args,
    ],
    options,
  )
const codec = [
  '-vf',
  'scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuv420p,setparams=range=tv:color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709',
  '-an',
  '-c:v',
  'libx264',
  '-preset',
  'medium',
  '-crf',
  '12',
  '-threads',
  '1',
  '-g',
  '60',
  '-colorspace',
  'bt709',
  '-color_primaries',
  'bt709',
  '-color_trc',
  'iec61966-2-1',
  '-color_range',
  'tv',
  '-movflags',
  '+faststart',
]
ff(['-framerate', String(fps), '-start_number', '0', '-i', base + '-%03d.png', ...codec, video])
const { streams, packets } = JSON.parse(
  execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_packets', '-of', 'json', video]),
)
assert.equal(streams.length, 1)
const [stream] = streams
for (const [field, value] of Object.entries({
  ...viewport,
  codec_name: 'h264',
  pix_fmt: 'yuv420p',
  color_space: 'bt709',
  color_primaries: 'bt709',
  color_transfer: 'iec61966-2-1',
  color_range: 'tv',
  avg_frame_rate: fps + '/1',
  r_frame_rate: fps + '/1',
  nb_frames: String(count),
}))
  assert.equal(stream[field], value, field)
const [num, den] = stream.time_base.split('/').map(Number)
const ticks = den / (num * fps)
assert.equal(packets.length, count)
packets
  .sort((a, b) => a.pts - b.pts)
  .forEach(({ pts, duration }, i) => {
    assert.equal(pts, ticks * i)
    assert.equal(duration, ticks)
  })
const bytes = await readFile(video)
let faststart = false
for (let offset = 0; offset + 8 <= bytes.length;) {
  const type = bytes.toString('ascii', offset + 4, offset + 8)
  const length = bytes.readUInt32BE(offset)
  if (type === 'mdat' || length < 8) break
  if (type === 'moov') faststart = true
  offset += length
}
assert.ok(faststart)
const sha256 = createHash('sha256').update(bytes).digest('hex')
const n = 160 * 90 * 3
const data = ff(
  [
    '-i',
    video,
    '-vf',
    'scale=160:90:flags=area',
    '-pix_fmt',
    'rgb24',
    '-threads',
    '1',
    '-f',
    'rawvideo',
    '-',
  ],
  { maxBuffer: n * (count + 1) },
)
assert.equal(data.length, count * n)
const deltas = []
for (let i = 1; i < count; i++) {
  let d = 0
  for (let j = i * n; j < (i + 1) * n; j++) d += Math.abs(data[j] - data[j - n])
  deltas.push({ i, d: d / n })
}
const sorted = deltas.slice().sort((a, b) => a.d - b.d)
const motion = checkMotion(deltas.map(({ d }) => d))
const peaks = []
for (const { i } of sorted.reverse()) {
  if (peaks.every((p) => Math.abs(p - i) > 12)) peaks.push(i)
  if (peaks.length === 3) break
}
const review = [
  ...new Set([
    0,
    Math.floor(count / 2),
    count - 1,
    ...peaks.flatMap((i) => [i - 1, i, Math.min(count - 1, i + 1)]),
  ]),
].sort((a, b) => a - b)
const stats = {
  frames: count,
  timeBase: stream.time_base,
  ticksPerFrame: ticks,
  faststart,
  ...motion,
  min: sorted.at(-1),
  median: sorted[Math.floor(count / 2)],
  max: sorted[0],
  peaks,
  review,
}
console.log(id, stats, sha256)
await writeFile(base + '-motion.json', JSON.stringify(deltas), { flag: 'wx' })
ff([
  '-i',
  video,
  '-vf',
  'select=' + review.map((i) => 'eq(n\\,' + i + ')').join('+') + ',scale=800:450:flags=lanczos,tile=3x4',
  '-frames:v',
  '1',
  '-threads',
  '1',
  base + '-review.png',
])
await writeFile(
  join(deliver, id + '.json'),
  JSON.stringify({ ...recipe, codec, stats, sha256 }, null, 2) + '\n',
  { flag: 'wx' },
)
