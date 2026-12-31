import { createWorld } from '../../src/world/renderer'
import { circuits, limitFrom } from '../../src/world/course'
import { defaults } from '../../src/training/profile'
import { RideEngine } from '../../src/ride'
import { fps, viewport } from './routes.mjs'

// Warm up the same power/grade integrator as the ride. Compensate for the distance
// it travels during the lead-in, including where a course wraps through its start.
function start(profile, course, at, powerW) {
  let origin = at - 145
  for (let i = 0; i < 5; i++) {
    const engine = new RideEngine(profile, (d) => course.grade(d + origin), limitFrom(course, origin))
    const { distanceM } = engine.advance(20, { powerW, cadenceRpm: 82 })
    if (i === 4) return { engine, origin }
    origin = at - distanceM
  }
}

/** `rider` replaces the example outfit, `size` the size of the menu films, `view` their camera. The product page uses both. */
export async function shoot({
  route,
  light,
  athlete,
  kit,
  from,
  menuCamera,
  clock,
  watts,
  frames,
  rider,
  size = viewport,
  view = 'home',
}) {
  const profile = {
    ...defaults,
    route,
    menuCamera,
    light,
    camera: 'chase',
    quality: 'high',
    rider: { ...defaults.rider, kit, athlete, ...rider },
  }
  const { engine, origin } = start(profile, circuits[route], from, watts)
  const canvas = document.querySelector('canvas')
  const world = await createWorld(canvas, profile)
  function draw(t, frame) {
    world.draw(
      (100 + t) * 1000,
      {
        speedMps: frame.speedMps,
        distanceM: origin + frame.distanceM,
        cadenceRpm: frame.cadenceRpm,
        worldSeconds: clock + Math.max(0, t),
        effort: (frame.powerW / profile.ftp) * 0.67,
        drinkPhase: 0,
        moving: true,
      },
      view,
    )
  }
  try {
    for (let i = -30; i < 0; i++) {
      draw(i / 60, engine.frame)
      if (i % 7 === 0) await new Promise((resolve) => requestAnimationFrame(resolve))
    }
    const first = origin + engine.frame.distanceM
    for (let i = 0; i < frames; i++) {
      const t = i / fps
      const frame = engine.advance(1 / fps, {
        powerW: watts + Math.round(6 * Math.sin(t * 0.61)),
        cadenceRpm: 82 + 3.2 * Math.sin(0.9 * t),
      })
      draw(t, frame)
      if (canvas.width !== size.width || canvas.height !== size.height)
        throw Error('Unerwartete Größe der 3D-Szene ' + world.stats.resolution)
      // Read before yielding. Wait for the previous frame to reach disk, so the
      // driver never has to queue a whole movie in graphics memory.
      await window.saveFrame(canvas.toDataURL('image/jpeg', 0.98).split(',')[1])
    }
    return { first, last: origin + engine.frame.distanceM }
  } finally {
    world.dispose()
  }
}
