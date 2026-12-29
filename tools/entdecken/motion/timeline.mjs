import { shots } from '../shots.mjs'
import { pose, speed, rpm, effort } from '../../../entdecken/frame.ts'

export const fps = 30
export const count = 15 * fps
// Newly rendered frames -20 to -1. They cover the last 20 frames of the loop.
export const lead = 20
export const takes = shots.map((shot) => ({
  ...shot,
  ...{ grunewald: { distanceM: 15420 }, messedamm: { distanceM: 20590 } }[shot.id],
}))

export function motion(shot, i) {
  const seconds = i / fps
  const playback = { ...pose(seconds), cut: 0 }
  return {
    distanceM: shot.distanceM + playback.along,
    worldSeconds: shot.clock + seconds,
    speedMps: speed,
    moving: true,
    effort,
    cadenceRpm: rpm,
    playback,
  }
}
