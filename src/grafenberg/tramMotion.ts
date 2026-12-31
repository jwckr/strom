import type { Circuit } from '../world/course'
import { clamp, Path, wrap } from '../world/path'
import { rails } from './streets.json'

// Grafenberger Allee, citybound. Match streetLife's chords in plan, so
// neither the timetable nor the sound needs the terrain or a renderer.
export function citybound() {
  const line = rails.find((r) => r[0] === 39003 && r[1] === -12172)!
  const points = []
  for (let i = 0; i < line.length; i += 2) points.push({ x: line[i] / 10, y: 0, z: line[i + 1] / 10 })
  return new Path(points, false).sections(1.8, 1)
}

// Staged departure beyond the Staufenplatz shelters. The nose stops before
// the cycle crossing at rail metre 355. Bogie centres are estimates in metres.
export const bogies = [-11.8, -1.65, 1.65, 11.8]
export const cruise = 9
const start = 18,
  stop = 317,
  ramp = 9
const approach = 3400,
  nominalRiderSpeed = 9
const duration = (stop - start) / cruise + ramp

// Symmetric acceleration and braking at 1 m/s². Keep the parked vehicle
// in place at both ends even if the rider stops to watch.
function motion(seconds: number) {
  const t = clamp(seconds, 0, duration)
  const speed = cruise * Math.min(1, t / ramp, (duration - t) / ramp)
  const station =
    t < ramp
      ? start + (speed * t) / 2
      : t > duration - ramp
        ? stop - (speed * (duration - t)) / 2
        : start + cruise * (t - ramp / 2)
  return { station, speed }
}

/** Only the ride observes the approach. A late picture or a reopened
 * audio output can sample the run without changing its departure. */
function tramService(length: number) {
  let departure: number | undefined
  let previous = 0,
    lastTime = -Infinity,
    observed = false
  function observe(distance: number, seconds: number, stepSeconds?: number) {
    const s = wrap(distance, length)
    // A real integration step can span a throttled tab or follow a pause.
    // Only standalone frames need a time limit to distinguish a seek.
    const dt = stepSeconds ?? seconds - lastTime
    const advance = distance - previous
    const sameLap = advance >= 0 && advance <= s + 1e-6 && seconds >= lastTime
    if (s < approach || !sameLap) {
      departure = undefined
      observed = false
    }
    if (departure === undefined && s >= approach) {
      const crossed =
        sameLap && advance > s - approach && (stepSeconds !== undefined || dt < 2) && advance <= 40 * dt
      observed = s === approach || crossed
      departure = seconds - (s - approach) * (crossed ? dt / advance : 1 / nominalRiderSpeed)
    }
    previous = distance
    lastTime = seconds
  }
  function at(seconds: number) {
    return { ...motion(departure === undefined ? 0 : seconds - departure), observed }
  }
  return { observe, at }
}

/** Starting or recovering beyond the trigger gives a silent estimate. */
export function rideTram(course: Circuit, distance: number, seconds: number) {
  if (course.id !== 'grafenberg') return
  const service = tramService(course.length)
  service.observe(distance, seconds)
  return service
}

/** Standalone scenes and offline audio have only their own frames to go by. */
export function tramClock(length: number) {
  const service = tramService(length)
  return (distance: number, seconds: number) => {
    service.observe(distance, seconds)
    return service.at(seconds)
  }
}
