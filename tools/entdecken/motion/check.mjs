import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { count, fps, lead } from './timeline.mjs'

export function fastStart(file) {
  for (let offset = 0; offset + 8 <= file.length;) {
    const type = file.toString('ascii', offset + 4, offset + 8)
    const length = file.readUInt32BE(offset)
    if (length < 8 || offset + length > file.length) return false
    if (type === 'moov') return true
    if (type === 'mdat') return false
    offset += length
  }
  return false
}

// These are continuous moving shots. An H.264 encode of the very same
// image can still differ by a few grey levels. Test local motion rather
// than requiring bit-identical pixels or a fixed brightness.
export function checkMotion(delta) {
  assert(delta.length > 1)
  let weakest = Infinity,
    at = 0
  const repeats = []
  for (const [i, motion] of delta.entries()) {
    const around = delta
      .slice(Math.max(0, i - 5), i)
      .concat(delta.slice(i + 1, i + 6))
      .sort((a, b) => a - b)
    const median = around[Math.floor(around.length / 2)]
    const ratio = motion / median
    if (!Number.isFinite(ratio) || ratio < 0.3) repeats.push(i + 1)
    if (ratio < weakest) {
      weakest = ratio
      at = i + 1
    }
  }
  assert.equal(repeats.length, 0, 'Check for repeated frame ' + repeats.join(', '))
  return { duplicates: repeats.length, weakest, at }
}

// Decoder drops and callbacks missed by the rider's foreground compositor
// are different counters. A five-frame hole is visible even on an otherwise
// fast run. Record incomplete runs, but never package them as a passed review.
export function checkPlayback(sample) {
  assert.equal(sample.duration, count / fps)
  for (const field of ['decoded', 'last', 'callbacks', 'dropped', 'largestGap']) {
    assert(Number.isInteger(sample[field]) && sample[field] >= 0, field)
  }
  assert.equal(sample.decoded, count)
  assert(sample.last >= count - 2 && sample.last < count, 'last')
  assert(sample.callbacks >= count * 0.98 && sample.callbacks <= count, 'callbacks')
  assert(sample.dropped <= count * 0.01, 'dropped')
  assert(sample.largestGap >= 1 && sample.largestGap <= 3, 'largestGap')
}

export function checkTiming({ streams, packets }, format) {
  assert.equal(streams.length, 1)
  const [v] = streams
  assert.equal(v.codec_name, 'h264')
  assert.equal(v.pix_fmt, 'yuv420p')
  for (const [field, expected] of Object.entries({
    color_space: 'bt709',
    color_primaries: 'bt709',
    color_transfer: 'iec61966-2-1',
    color_range: 'tv',
  }))
    assert.equal(v[field], expected, field)
  assert.deepEqual([v.width, v.height], format === 'wide' ? [2304, 960] : [1280, 1280])
  assert.equal(v.avg_frame_rate, fps + '/1')
  assert.equal(Number(v.duration), count / fps)
  assert.equal(packets.length, count)
  const [n, d] = v.time_base.split('/').map(Number)
  packets
    .sort((a, b) => a.pts - b.pts)
    .forEach(({ pts, duration }, i) => {
      assert.equal(pts * n * fps, i * d)
      assert.equal(duration * n * fps, d)
    })
}

const area = (format) => 288 * (format === 'wide' ? 120 : 288)
export const small = (format) => `scale=288:${format === 'wide' ? 120 : 288}:flags=area`

export function decode(input, output, format) {
  const gray = execFileSync(
    'ffmpeg',
    [
      ...['-v', 'error', '-xerror', '-threads', '1', '-filter_threads', '1'],
      ...input,
      ...output,
      ...['-fps_mode', 'passthrough', '-pix_fmt', 'gray', '-threads', '1', '-f', 'rawvideo', '-'],
    ],
    { maxBuffer: area(format) * (count + 1) },
  )
  assert.equal(gray.length, area(format) * count)
  return gray
}

/** Mean absolute difference of frame i in a and frame j in b, in grey levels. */
export function difference(a, i, b, j, format) {
  const size = area(format)
  let sum = 0
  for (let k = 0; k < size; k++) sum += Math.abs(a[i * size + k] - b[j * size + k])
  return sum / size
}

// delta[i] is the change from frame i to the next one, with the return from
// the last frame to frame 0 at the end. Look for a cut anywhere in the overlap
// and up to five frames after it, measured against the steps on both sides.
export function checkLoop(delta) {
  assert.equal(delta.length, count)
  const step = (i) => delta[(i + count) % count]
  let steepest = 0
  for (let i = count - lead - 1; i < count + 5; i++) {
    const around = [-5, -4, -3, -2, -1, 1, 2, 3, 4, 5].map((k) => step(i + k)).sort((a, b) => a - b)
    const ratio = step(i) / ((around[4] + around[5]) / 2)
    steepest = Math.max(steepest, ratio)
    assert(ratio > 0.3 && ratio < 2, `Jump or repeated frame after ${i % count}: ${ratio.toFixed(2)}`)
  }
  return { seam: delta[count - 1], steepest }
}

export function checkFilm(file, format) {
  const bytes = readFileSync(file)
  assert(fastStart(bytes), 'Missing moov before mdat')
  const metadata = execFileSync('ffprobe', [
    '-v',
    'error',
    '-threads',
    '1',
    '-show_streams',
    '-show_entries',
    'packet=pts,duration',
    '-of',
    'json',
    file,
  ])
  checkTiming(JSON.parse(metadata), format)
  // Decode every frame, preserving presentation timestamps without duplication.
  const gray = decode(['-i', file], ['-vf', small(format)], format)
  const delta = []
  for (let i = 1; i < count; i++) delta.push(difference(gray, i, gray, i - 1, format))
  const min = Math.min(...delta),
    max = Math.max(...delta)
  return {
    ...checkMotion(delta),
    ...checkLoop([...delta, difference(gray, 0, gray, count - 1, format)]),
    bytes: bytes.length,
    min,
    minAt: delta.indexOf(min) + 1,
    max,
    maxAt: delta.indexOf(max) + 1,
  }
}

function turn(a, b) {
  const dot = a.reduce((sum, v, j) => sum + v * b[j], 0)
  return (360 * Math.acos(Math.min(1, Math.abs(dot)))) / Math.PI
}

function checkLight(lighting, shot) {
  for (const key of ['lamp', 'lampDirection', 'direction', 'sun', 'sky', 'ground']) {
    assert.equal(lighting[key].length, 3)
    assert(lighting[key].every(Number.isFinite))
  }
  assert(Number.isFinite(lighting.exposure))
  assert.equal(lighting.tail, Number(shot.light === 'dusk'))
}

export function checkCapture(capture, shot, format) {
  assert.deepEqual(capture.shot, shot)
  assert.equal(capture.format, format)
  const { frames } = capture
  assert.equal(frames.length, count)
  let maxDegrees = 0
  for (const [i, { rotation, blocked, lighting }] of frames.entries()) {
    assert.equal(frames[i].i, i)
    assert.equal(blocked, 0, 'Object in front of rider at ' + i)
    checkLight(lighting, shot)
    if (i) maxDegrees = Math.max(maxDegrees, turn(rotation, frames[i - 1].rotation))
  }
  assert(maxDegrees < 0.5, 'Camera step >= 0.5 degrees')
  return maxDegrees
}

// The approach runs from frame -20 up to a second rendering of frame 0. Light
// and camera of that image have to meet the film exactly.
export function checkApproach(approach, capture) {
  assert.deepEqual(approach.shot, capture.shot)
  assert.equal(approach.format, capture.format)
  const { frames } = approach
  assert.deepEqual(
    frames.map((f) => f.i),
    Array.from({ length: lead + 1 }, (_, i) => i - lead),
  )
  let maxDegrees = 0
  for (const [k, { i, rotation, blocked, lighting }] of frames.entries()) {
    assert.equal(blocked, 0, 'Object in front of rider at ' + i)
    checkLight(lighting, approach.shot)
    if (k) maxDegrees = Math.max(maxDegrees, turn(rotation, frames[k - 1].rotation))
  }
  assert.deepEqual(frames[lead].rotation, capture.frames[0].rotation, 'Camera differs at frame 0')
  assert.deepEqual(frames[lead].lighting, capture.frames[0].lighting, 'Light differs at frame 0')
  assert(maxDegrees < 0.5, 'Camera step >= 0.5 degrees')
  return maxDegrees
}
