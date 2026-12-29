// Offline only. Render the same positions, simulated cadence and clock that
// drove the recorded images. Nothing here opens an output device or sensor.
import { createMix, volumes, type SoundFrame } from '../../src/ambience/mix'
import { localSoundscape, takes as clips } from '../../src/ambience/recordings'
import { textures } from '../../src/ambience/textures'
import { RideEngine } from '../../src/ride'
import { standardGearing } from '../../src/training/cadence'
import { defaults } from '../../src/training/profile'
import { circuits, type RouteId } from '../../src/world/course'

export const rate = 48000
const fps = 30
const step = rate / fps
export const padding = 6 * step
const lead = 18
const levels = { ...standardGearing, ...volumes({}) }

// The master shot sheets. The last three columns on the tracking shots
// are m/s, rpm and relative effort. The original chase shots used watts.
type Take = [RouteId, number, number, number, number, number] | [RouteId, number, number, number]
const takes: Record<string, Take> = {
  trikot: ['city', 525, 199, 9.3, 94, 0.71],
  burg: ['city', 9040, 185, 8.6, 88, 0.6],
  bruecke: ['city', 6140, 205, 8.6, 88, 0.6],
  'fahrt-havel': ['havel', 8720, 227, 182],
  lieper: ['havel', 10243, 205, 8.8, 88, 0.6],
  havelrunde: ['havel', 13426, 183, 181],
  rheinschleife: ['long', 28252, 218, 189],
  bogen: ['city', 1488, 137, 9.6, 88, 0.6],
  sonne: ['city', 260, 146, 8.6, 88, 0.6],
  'fahrt-abend': ['city', 8530, 298, 173],
  sprint: ['city', 8994, 298, 10.8, 102, 0.94],
}

export function listenAt(name: string): (frame: number) => SoundFrame {
  if (!Object.hasOwn(takes, name)) throw Error('Missing sound cue ' + name)
  const take = takes[name]
  const [route, from, clock] = take
  if (take.length === 6) {
    const [, , , speedMps, cadenceRpm, effort] = take
    return (frame) => ({
      ...levels,
      distance: from + (speedMps * frame) / fps,
      seconds: clock + frame / fps,
      speedMps,
      cadenceRpm,
      powerW: (defaults.ftp * effort) / 0.67,
    })
  }

  // Warm up and integrate the exact chase trajectory from welcome/drive.
  // Its 24-frame loop dissolve moved frame zero forward by 0.8 seconds.
  const watts = take[3]
  let origin = from - 145,
    engine: RideEngine
  for (let i = 0; i < 5; i++) {
    engine = new RideEngine(defaults, (d) => circuits[route].grade(d + origin))
    const { distanceM } = engine.advance(20, { powerW: watts, cadenceRpm: 82 })
    if (i < 4) origin = from - distanceM
  }
  let index = -1
  return (frame) => {
    const goal = frame + 24
    if (goal < index) throw Error('Run chase shots in order')
    while (index < goal) {
      const t = ++index / fps
      engine.advance(1 / fps, {
        powerW: watts + Math.round(6 * Math.sin(t * 0.61)),
        cadenceRpm: 82 + 3.2 * Math.sin(0.9 * t),
      })
    }
    const { distanceM, speedMps, cadenceRpm, powerW } = engine.frame
    return {
      ...levels,
      distance: origin + distanceM,
      seconds: clock + index / fps,
      speedMps,
      cadenceRpm: cadenceRpm ?? 0,
      powerW,
    }
  }
}

export function envelope(i: number, length: number) {
  const edge = Math.min(i, length - i)
  return edge >= padding ? 1 : Math.sin((Math.PI / 4) * (1 + edge / padding))
}

// The microphone follows the framing. Let the road and the environment
// come forward when the camera pulls away from the bicycle.
const pickup: Record<string, [number, number, number]> = {
  trikot: [0.52, 0.38, 0.28],
  burg: [0.21, 0.27, 0.25],
  bruecke: [0.16, 0.27, 0.43],
  'fahrt-havel': [0.22, 0.19, 0.54],
  lieper: [0.19, 0.25, 0.37],
  havelrunde: [0.21, 0.2, 0.4],
  rheinschleife: [0.25, 0.25, 0.34],
  bogen: [0.23, 0.25, 0.31],
  sonne: [0.25, 0.18, 0.36],
  'fahrt-abend': [0.23, 0.21, 0.38],
  sprint: [0.36, 0.1, 0.33],
}

export async function renderFilm(cuts: Array<[string, number, number]>) {
  const source = await localSoundscape()
  if (!source) throw Error('Missing or damaged Strom sound pack')
  // Close microphone details sit behind the projected street sound. Work
  // on a copy, including the guard samples on both sides of each take.
  const field = new AudioBuffer({
    length: source.length,
    sampleRate: source.sampleRate,
    numberOfChannels: 1,
  })
  field.copyToChannel(source.getChannelData(0), 0)
  const mono = field.getChannelData(0)
  for (const [clip, level] of [
    ['bank', 0.2],
    ['wetland', 0.42],
    ['chain', 0.29],
  ] as const) {
    const [start, duration] = clips[clip]
    for (
      let i = ((start - 0.1) * field.sampleRate) | 0;
      i < (start + duration + 0.1) * field.sampleRate;
      i++
    )
      mono[i] *= level
  }
  const sources = textures()
  const length = cuts.reduce((s, [, from, to]) => s + (to - from) * step, 0)
  const pcm = new Float32Array(2 * length)
  let cursor = 0
  for (const [name, from, to] of cuts) {
    const at = listenAt(name)
    const n = (to - from) * step
    // Start the local loops at the beginning of each master. Reusing the
    // same short warm-up would repeat the same splash after every cut.
    const preRoll = Math.max(from, lead)
    const frames = preRoll + to - from + lead
    const ctx = new OfflineAudioContext(2, frames * step, rate)
    const mix = createMix(ctx, circuits[takes[name][0]], sources, field)
    const [near, far, ambientVolume] = pickup[name]
    for (let i = 0; i < frames; i++) {
      const u = Math.min(1, Math.max(0, (i - preRoll) / (to - from)))
      const bikeVolume = near + (far - near) * u
      mix({ ...at(from + i - preRoll), ambientVolume, bikeVolume }, i / fps)
    }
    const data = await ctx.startRendering()
    for (let ch = 0; ch < 2; ch++) {
      const channel = data.getChannelData(ch)
      for (let i = Math.max(-cursor, -padding); i < Math.min(n + padding, length - cursor); i++) {
        const s = i + cursor
        const fade = Math.min(1, s / (rate * 0.2), (length - 1 - s) / (rate * 0.8))
        pcm[2 * s + ch] += channel[i + preRoll * step] * envelope(i, n) * fade
      }
    }
    cursor += n
  }
  const bytes = new Uint8Array(pcm.buffer)
  const chunks = []
  // Multiple-of-three chunks allow safe transfer as a single base64 string.
  for (let i = 0; i < bytes.length; i += 24576)
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))))
  return chunks.join('')
}
