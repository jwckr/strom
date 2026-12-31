// Standalone QA entry. Not loaded by the shipped app or by benchmark laps.
import { createWorld } from '../../src/world/renderer'
import { circuits, limitFrom } from '../../src/world/course'
import { defaults } from '../../src/training/profile'
import { RideEngine } from '../../src/ride'
import { compareCanopy, comparePasses } from './canopy-comparison.mjs'

const cuts = {
  grafenberg: [6446, 13, 'day', 146, 194],
  seentour: [23350, 13, 'day', 156, 171],
  haxterberg: [6440, 13, 'day', 156, 171],
  havel: [8720, 13, 'day', 227, 182],
  city: [1210, 12, 'sunset', 208, 180],
  north: [9470, 13, 'day', 208, 180],
  long: [17510, 13, 'day', 208, 180],
}
const hz = 60
const tick = () => new Promise((resolve) => requestAnimationFrame(resolve))

export async function lap({ route }) {
  const [start, seconds, light, clock, watts] = cuts[route]
  const profile = {
    ...defaults,
    route,
    light,
    camera: 'chase',
    quality: 'high',
    rider: {
      ...defaults.rider,
      kit: route === 'city' ? 'leader' : 'rhein',
      athlete: route === 'city' ? 'man' : 'woman',
    },
  }
  const course = circuits[route]
  // Approach speed from twenty seconds of actual simulated riding. Solve
  // for the roll-in distance on this grade, independent of the test host.
  let origin = start - 145,
    engine
  for (let n = 0; n < 5; n++) {
    engine = new RideEngine(profile, (d) => course.grade(d + origin), limitFrom(course, origin))
    const f = engine.advance(20, { powerW: watts, cadenceRpm: 82 })
    if (n < 4) origin = start - f.distanceM
  }
  const canvas = document.querySelector('canvas')
  const crop = document.createElement('canvas')
  const width = (crop.width = route === 'city' ? 704 : 1280)
  const height = (crop.height = 281)
  const ctx = crop.getContext('2d', { alpha: false, willReadFrequently: true })
  const probe = comparePasses(() => {
    ctx.drawImage(canvas, 0, 0, 1280, 720)
    return ctx.getImageData(0, 0, width, height).data
  })
  globalThis.stromCanopy = probe
  let world
  const frames = []
  let at = start
  try {
    world = await createWorld(canvas, profile)
    if (probe.groups.length !== (route === 'long' ? 2 : 1))
      throw Error('Missing tree groups for ' + route + ': ' + probe.groups.join(', '))
    let next = performance.now()
    for (let i = -30; i < seconds * hz; i++) {
      if (i >= 0) {
        const wait = next - performance.now()
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
        next = Math.max(next + 67, performance.now() + 30)
      }
      const t = i / hz
      const f =
        i < 0
          ? engine.frame
          : engine.advance(1 / hz, {
              powerW: watts + Math.round(6 * Math.sin(t * 0.61)),
              cadenceRpm: 82 + Math.sin(0.9 * t) * 3.2,
            })
      const previous = course.at(at, 3.8)
      at = origin + f.distanceM
      const draw = () =>
        world.draw((100 + t) * 1000, {
          distanceM: at,
          speedMps: f.speedMps,
          cadenceRpm: f.cadenceRpm,
          worldSeconds: clock + Math.max(0, t),
          effort: (f.powerW / profile.ftp) * 0.67,
          drinkPhase: 0,
          moving: true,
        })
      if (i < 0) draw()
      else {
        const [before, after] = probe.sample(previous, draw)
        frames.push({ i, at, ...compareCanopy(before, after, width, height) })
      }
      if (i % 20 === 0) await tick()
    }
    const worst = (key) => frames.reduce((a, b) => (a[key] > b[key] ? a : b))
    if (!worst('changed').changed) throw Error('No visible variation in tree geometry')
    return {
      options: {
        mode: 'canopy',
        route,
        start,
        seconds,
        light,
        clock,
        watts,
        advance: 1 / hz,
        quality: profile.quality,
        camera: profile.camera,
        kit: profile.rider.kit,
        athlete: profile.rider.athlete,
        crop: { width, height },
        canvas: { width: canvas.width, height: canvas.height },
      },
      end: at,
      unexpected: [],
      groups: probe.groups,
      frames,
      canopy: { changed: worst('changed'), large: worst('large'), block: worst('block') },
    }
  } finally {
    delete globalThis.stromCanopy
    world?.dispose()
  }
}
