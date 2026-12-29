#!/usr/bin/env node
// Run with Node 22 and FFmpeg 8 with libzimg. Input is a read-only directory of the new
// 1440p masters. An output directory can hold several individually built shots.
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const fps = 30
const complete = (name) => [name, 0, 720]
export const cuts = {
  // Start close enough to read the number. Follow the road from the Rhine to
  // the Havel and finish at the light strip in Düsseldorf (sprint, frame 239).
  strom: [
    ['trikot', 51, 174],
    ['burg', 63, 180],
    ['bruecke', 206, 350],
    ['fahrt-havel', 114, 249],
    ['lieper', 65, 176],
    ['havelrunde', 422, 548],
    ['rheinschleife', 134, 257],
    ['bogen', 93, 267],
    ['sonne', 58, 241],
    ['fahrt-abend', 28, 151],
    ['sprint', 123, 324],
  ],
  // At the harbour we pass the Gehry buildings. Use a second angle
  // on the same ride as the cutaway instead of blending two moving bicycles.
  'strecke-city': [
    ['bogen', 0, 360],
    ['sonne', 82, 292],
  ],
  'strecke-north': [complete('loericker')],
  'strecke-long': [complete('rheinschleife')],
  'strecke-havel': [complete('havelrunde')],
  fahrt: [
    ['sonne', 33, 225],
    ['fahrt-havel', 114, 280],
    ['fahrt-abend', 38, 198],
  ],
}

export function frames(shots) {
  return shots.reduce((total, [name, start, end]) => {
    if (
      !/^[a-z0-9-]+$/.test(name) ||
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      start >= end
    )
      throw Error('Invalid cut ' + name)
    return total + end - start
  }, 0)
}

function run(cmd, args) {
  const result = spawnSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
  if (result.status !== 0) throw result.error || Error(cmd + ' exited with ' + result.status)
  return result.stdout.trim()
}

const ff = (...args) =>
  run('ffmpeg', [
    '-hide_banner',
    '-nostdin',
    '-v',
    'error',
    '-xerror',
    '-n',
    '-filter_threads',
    '1',
    '-filter_complex_threads',
    '1',
    ...args,
  ])
const probe = (file) =>
  JSON.parse(run('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', file])).streams
const input = (file) => ['-threads', '1', '-i', file]

function inspect(file, width, height, count, transfer) {
  const [track, extra] = probe(file)
  if (
    extra ||
    !track ||
    track.width !== width ||
    track.height !== height ||
    track.pix_fmt !== 'yuv420p' ||
    track.codec_name !== 'h264' ||
    track.avg_frame_rate !== fps + '/1' ||
    track.color_space !== 'bt709' ||
    track.color_primaries !== 'bt709' ||
    track.color_transfer !== transfer ||
    track.color_range !== 'tv' ||
    !Number.isSafeInteger(Number(track.nb_frames)) ||
    Number(track.nb_frames) < count
  )
    throw Error('Unexpected master or missing frames in ' + basename(file))
  return Number(track.nb_frames)
}

// Use at most one decoder and one encoder during the cut. Inputs are never
// modified and a failed render is kept outside the installable media directory.
function encode(src, out, key) {
  const shots = cuts[key]
  const target = join(out, key + '.mp4')
  const work = join(out, '.work-' + key)
  const width = key.startsWith('strecke-') ? 1600 : 1920
  const height = (width * 9) / 16
  const rate = key === 'strom' ? 8200 : width === 1600 ? 3700 : 5200
  const poster = join(out, key + '.webp')
  const needPoster = key !== 'strom'
  // Inline previews and their WebP posters both use sRGB. Changing the video
  // transfer curve alone makes the first frame flash on some displays.
  const transfer = needPoster ? 'iec61966-2-1' : 'bt709'
  if (!shots || existsSync(target) || (needPoster && existsSync(poster)))
    throw Error('Unknown or already rendered ' + key)
  const wanted = frames(shots)
  mkdirSync(work)
  const parts = []
  for (const [name, start, end] of shots) {
    const movie = join(src, name + '.mp4')
    inspect(movie, 2560, 1440, end, 'iec61966-2-1')
    const file = join(work, 'part-' + parts.length + '.mp4')
    ff(
      ...input(movie),
      '-an',
      '-map',
      '0:v:0',
      '-vf',
      'trim=start_frame=' +
        start +
        ':end_frame=' +
        end +
        ',setpts=PTS-STARTPTS,zscale=w=' +
        width +
        ':h=' +
        height +
        ':filter=lanczos:transfer=' +
        transfer +
        ':primaries=bt709:matrix=bt709:dither=ordered,setsar=1',
      '-fps_mode',
      'passthrough',
      '-pix_fmt',
      'yuv420p',
      '-c:v',
      'libx264',
      '-threads',
      '1',
      '-preset',
      'fast',
      '-crf',
      key === 'strom' ? '18' : '20',
      '-maxrate',
      rate + 'k',
      '-bufsize',
      rate * 2 + 'k',
      '-g',
      '60',
      '-color_primaries',
      'bt709',
      '-colorspace',
      'bt709',
      '-color_trc',
      transfer,
      file,
    )
    parts.push("file '" + basename(file) + "'")
  }
  writeFileSync(join(work, 'shots.txt'), parts.join('\n') + '\n', { flag: 'wx' })
  const result = join(work, 'final.mp4')
  ff(
    '-f',
    'concat',
    '-safe',
    '1',
    ...input(join(work, 'shots.txt')),
    '-an',
    '-c:v',
    'copy',
    '-movflags',
    '+faststart',
    result,
  )
  if (inspect(result, width, height, wanted, transfer) !== wanted) throw Error('Incorrect frame count')
  ff(...input(result), '-f', 'null', '-')
  if (needPoster) {
    const still = join(work, 'first.webp')
    ff(
      ...input(result),
      '-vf',
      'zscale=transfer=iec61966-2-1:matrix=170m:primaries=bt709:dither=ordered',
      '-frames:v',
      '1',
      '-c:v',
      'libwebp',
      '-q:v',
      '91',
      '-threads',
      '1',
      still,
    )
    renameSync(still, poster)
  }
  renameSync(result, target)
  for (const item of needPoster ? [target, poster] : [target]) {
    console.log(createHash('sha256').update(readFileSync(item)).digest('hex') + '  ' + basename(item))
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [src, out, ...keys] = process.argv.slice(2)
  if (!src || !out || !keys.length)
    throw Error('Usage: node tools/entdecken/deliver.mjs <masters> <output> <shot> ...')
  mkdirSync(out, { recursive: true })
  for (const key of keys) {
    if (!Object.hasOwn(cuts, key)) throw Error('Unknown cut')
    encode(resolve(src), resolve(out), key)
  }
}
