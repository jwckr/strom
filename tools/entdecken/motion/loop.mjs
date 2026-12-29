import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkApproach, checkCapture } from './check.mjs'
import { count, fps, lead, takes } from './timeline.mjs'

/** Share of approach frame i - 450 in film frame i. Only frame 0 itself shows the start on its own. */
export function weight(i) {
  const x = Math.max(0, i - (count - lead) + 1) / (lead + 1)
  return x * x * (3 - 2 * x)
}

// The same curve for FFmpeg. T starts at zero with the overlap. The frame
// number N already is 1 there, in FFmpeg 8 at least. FFmpeg truncates to
// whole levels, so round to keep the brightness.
const x = `((T*${fps}+1)/${lead + 1})`
export const blend = `A+(B-A)*${x}*${x}*(3-2*${x})+0.5`

/** Input 0 holds the captured frames without the first `skip`, input 1 the approach. */
export function graph(finish, skip = 0) {
  const from = count - lead - skip
  return [
    '[0:v]split[ride][tail]',
    `[ride]trim=end_frame=${from}[ride]`,
    `[tail]trim=start_frame=${from}:end_frame=${count - skip},setpts=PTS-STARTPTS[tail]`,
    `[1:v]trim=end_frame=${lead}[approach]`,
    `[tail][approach]blend=all_expr='${blend}'[tail]`,
    `[ride][tail]concat=n=2:v=1,settb=1/${fps},${finish}[film]`,
  ].join(';')
}

const sizes = { wide: '2304:960', tall: '1280:1280' }

// The films and posters in use since 28 December 2026 were scaled without
// accurate rounding and are about two levels darker than the captures. Set
// COLOUR=posters to match them. A new set of posters should use the default.
const rounding = process.env.COLOUR === 'posters' ? '' : '+accurate_rnd+full_chroma_int'

/** Full-size limited-range BT.709 with the sRGB curve, as in the delivered films. */
export function scaled(format) {
  return [
    `scale=${sizes[format]}:flags=lanczos${rounding}:in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709`,
    'format=yuv420p',
    'sidedata=mode=delete:type=ICC_PROFILE',
    'setparams=range=tv:color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709',
  ].join(',')
}

function mix(a, b, t) {
  if (Array.isArray(a)) return a.map((v, i) => mix(v, b[i], t))
  return a + (b - a) * t
}

// Same interpolation as mount().light() in entdecken/rider.ts.
export function mixLight(a, b, t) {
  const light = Object.fromEntries(Object.keys(a).map((key) => [key, mix(a[key], b[key], t)]))
  const length = Math.hypot(...light.direction)
  light.direction = light.direction.map((v) => v / length)
  return light
}

export function loopLights(ride, approach) {
  return ride.map((light, i) =>
    weight(i) ? mixLight(light, approach[i - count + lead], weight(i)) : light,
  )
}

/** `CAPTURE:APPROACH`, two folders with the same name from render and lead. */
export async function readClip(pair) {
  const [source, approach, ...rest] = pair.split(':')
  const name = basename(source)
  assert(
    approach && !rest.length && basename(approach) === name,
    'Expected CAPTURE:APPROACH, got ' + pair,
  )
  const format = name.split('-').pop()
  const shot = takes.find((s) => s.id + '-' + format === name)
  assert(shot, name)
  const [capture, opening] = await Promise.all(
    [source, approach].map(async (dir) => JSON.parse(await readFile(join(dir, 'capture.json'), 'utf8'))),
  )
  const maxDegrees = Math.max(checkCapture(capture, shot, format), checkApproach(opening, capture))
  const lights = loopLights(
    capture.frames.map((f) => f.lighting),
    opening.frames.map((f) => f.lighting),
  )
  return { name, shot, format, source, approach, maxDegrees, lights }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { format } = await readClip(process.argv[2])
  console.log(graph(scaled(format)))
}
