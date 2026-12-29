import type { Group } from 'three'
import { bus } from '../traditionsbus/dimensions'
import type { Circuit } from '../world/course'
import { clamp, horizontal, offset, wrap } from '../world/path'
import type { Stage } from '../world/renderer'

// Havelchaussee, platform towards Pfaueninsel (OSM way 391880771).
// In course coordinates the platform runs from 8797.29 m to 8807.83 m.
export const stop = 8803
const approach = 8500,
  leave = 9010
export const cruise = 8.15
const brake = 7.5,
  depart = 9.5,
  dwell = 7.6
const arrival = 26.8
const { wheelbase } = bus

// Integral of a half-cosine velocity curve with zero acceleration at both
// ends. Distances are positive in either direction away from the stop.
function run(t: number, ramp: number) {
  if (t >= ramp) return cruise * (t - ramp * 0.5)
  return cruise * 0.5 * (t - (ramp / Math.PI) * Math.sin((Math.PI * t) / ramp))
}
function ease(t: number) {
  const x = clamp(t, 0, 1)
  return x * x * (3 - 2 * x)
}

/** Seconds relative to arriving at the stop. Independent of pedal speed. */
export function service(t: number) {
  const gap = t < 0 ? run(-t, brake) : t > dwell ? -run(t - dwell, depart) : 0
  const progress = clamp(t < 0 ? -t / brake : (t - dwell) / depart, 0, 1)
  return {
    station: stop + gap,
    frontDoor: stop + gap + bus.frontDoor.z,
    speed: cruise * 0.5 * (1 - Math.cos(progress * Math.PI)),
    wheelTravel: run(arrival, brake) - gap,
    lateral: -4.33 + 0.36 * ease(Math.abs(gap) / 38),
    open: ease((t - 0.45) / 1.05) * ease((dwell - 0.55 - t) / 1.1),
  }
}

/** Both the view and the sound stage use the same timed run. No dependency
 * on render frames, and no departure while the ride clock is paused. */
export function createService(length: number) {
  let arrivalTime: number | undefined
  let lastStation = 0,
    lastTime = 0
  return (distance: number, seconds: number) => {
    const here = wrap(distance, length)
    if (here < approach || here > leave) {
      arrivalTime = undefined
      return
    }
    // Seed starts inside the stretch as if approached at a typical pace.
    // Once present, a slower rider can watch the bus leave at its own speed.
    const dt = seconds - lastTime
    if (arrivalTime === undefined || dt < 0 || Math.abs(here - lastStation) > Math.max(14, dt * 40)) {
      arrivalTime = seconds + arrival - (here - approach) / 9.25
    }
    lastTime = seconds
    lastStation = here
    const elapsed = seconds - arrivalTime
    const trip = service(elapsed)
    const gap = trip.station - here
    if (gap < -120) return
    return { ...trip, gap, elapsed }
  }
}

interface BusModel {
  root: Group
  update(metres: number, dusk: boolean, open: number): void
  dispose(): void
}

export function createLine218(course: Circuit, model: BusModel): Stage {
  const root = model.root
  const visit = createService(course.length)
  root.visible = false
  let passage = 0,
    dusk = false,
    disposed = false
  function update(x: number, z: number, seconds: number, distance?: number) {
    if (disposed) return
    const trip = visit(distance ?? course.project({ x, z }).distance, seconds)
    root.visible = !!trip
    // A wide bus passes just left of the side camera. Ease behind the
    // bicycle until the rear of the bus has cleared the lens.
    passage = trip ? ease((68 - Math.abs(trip.gap + 3)) / 54) : 0
    if (!trip) return
    const { station, lateral, wheelTravel, open } = trip
    // Travel south. Sample both axles so the rigid chassis follows both
    // the horizontal curve and the local elevation of the asphalt.
    const front = offset(course.at(station - wheelbase / 2, 3.8), lateral)
    const rear = offset(course.at(station + wheelbase / 2, 3.8), lateral)
    root.position.set((front.x + rear.x) * 0.5, (front.y + rear.y) * 0.5, (front.z + rear.z) * 0.5)
    root.rotation.set(
      Math.atan2(front.y - rear.y, horizontal(front, rear)),
      Math.atan2(rear.x - front.x, rear.z - front.z),
      0,
      'YXZ',
    )
    model.update(wheelTravel, dusk, open)
  }
  return {
    root,
    update,
    get sidePass() {
      return passage
    },
    setDusk(enabled) {
      dusk = enabled
    },
    dispose() {
      if (disposed) return
      disposed = true
      root.visible = false
      root.removeFromParent()
      model.dispose()
    },
  }
}
