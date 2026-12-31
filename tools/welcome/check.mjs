// Measure the finished offline films. No browser, GPU, BLE or live app needed.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { fps, loop, selection, viewport } from './routes.mjs'
import { FADE, SECONDS, shots } from './shots.mjs'

const opening = {
  id: 'auftakt',
  width: 1920,
  height: 1080,
  count: Math.round(shots.length * (SECONDS - FADE) * fps),
}
const channelCount = 96 * 54 * 3

function decode(path, frames) {
  return execFileSync(
    'ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      '-xerror',
      '-threads',
      '1',
      '-i',
      path,
      '-filter_threads',
      '1',
      '-vf',
      'scale=96:54:flags=area',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      '-',
    ],
    { maxBuffer: channelCount * (frames + 1) },
  )
}

// Consecutive frame differences use the same scale for the loop seam and the poster.
// Report them separately so that a hard cut doesn't hide in a good average.
export function differences(data, poster) {
  const n = poster.length
  assert.ok(n > 0 && data.length >= 2 * n && data.length % n === 0, 'Unvollständige Bildfolge')
  const distance = (a, b) => {
    let sum = 0
    for (let i = 0; i < n; i++) sum += Math.abs(a[i] - b[i])
    return sum / n
  }
  const first = data.subarray(0, n)
  let previous = first
  const steps = []
  for (let i = n; i < data.length; i += n) {
    const frame = data.subarray(i, i + n)
    steps.push(distance(previous, frame))
    previous = frame
  }
  const peakFrame = steps.indexOf(Math.max(...steps)) + 1
  steps.sort((a, b) => a - b)
  const q = (p) => steps[Math.floor((steps.length - 1) * p)]
  return {
    frames: steps.length + 1,
    poster: distance(first, poster),
    median: q(0.5),
    peakFrame,
    p99: q(0.99),
    max: q(1),
    loop: distance(previous, first),
    duplicates: steps.filter((v) => v === 0).length,
  }
}

export function inspectFilm(video, poster, shot) {
  const welcome = shot.id === opening.id
  const { width, height, count } = welcome ? opening : { ...viewport, count: loop(shot.frames).count }
  const { streams } = JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', video]),
  )
  const [v] = streams
  assert.equal(streams.length, 1, shot.id)
  assert.equal(v.codec_name, 'h264', shot.id)
  assert.equal(v.pix_fmt, 'yuv420p', shot.id)
  assert.equal(Number(v.nb_frames), count, shot.id)
  assert.equal(v.avg_frame_rate, fps + '/1', shot.id)
  assert.equal(v.width, width, shot.id)
  assert.equal(v.height, height, shot.id)
  if (!welcome) {
    assert.equal(v.color_range, 'tv', shot.id)
    assert.equal(v.color_space, 'bt709', shot.id)
    assert.equal(v.color_transfer, 'iec61966-2-1', shot.id)
    assert.equal(v.color_primaries, 'bt709', shot.id)
  }
  const cover = decode(poster, 1)
  assert.equal(cover.length, channelCount, shot.id)
  const results = differences(decode(video, count), cover)
  assert.equal(results.frames, count, shot.id)
  return results
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2] ?? 'public/scenes'
  const names = process.argv.slice(3)
  const all = !names.length || (names.length === 1 && names[0] === '--all')
  for (const shot of all ? [opening, ...selection(['--all'])] : selection(names)) {
    const file = join(root, shot.id)
    const video = file + '.mp4'
    const poster = file + (shot === opening ? '.webp' : '.jpg')
    // Explicit requests and incomplete pairs still fail for optional downloads.
    if (
      !names.length &&
      ['grafenberg', 'seentour'].includes(shot.route) &&
      !existsSync(video) &&
      !existsSync(poster)
    )
      continue
    const check = inspectFilm(video, poster, shot)
    console.log(
      shot.id,
      JSON.stringify(check, (_, v) => (typeof v === 'number' ? Math.round(100 * v) / 100 : v)),
    )
  }
}
