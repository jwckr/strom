import type { Light } from './rider'
import { scenes } from './scenes'
import { cycleFrames } from './film'

function vector(value: unknown): value is number[] {
  return Array.isArray(value) && value.length === 3 && value.every(Number.isFinite)
}

function valid(value: unknown): value is Light {
  if (!value || typeof value !== 'object') return false
  const light = value as Partial<Light>
  return (
    vector(light.direction) &&
    light.direction.some((n) => n !== 0) &&
    vector(light.sun) &&
    vector(light.sky) &&
    vector(light.ground) &&
    vector(light.lamp) &&
    vector(light.lampDirection) &&
    typeof light.exposure === 'number' &&
    Number.isFinite(light.exposure) &&
    light.exposure > 0 &&
    (light.tail === 0 || light.tail === 1)
  )
}

// Validate both ends of every possible wipe before mounting WebGL. Use the
// other location at the same time of day if one recording is incomplete.
export function readLights(data: unknown): Light[] | undefined {
  if (!data || typeof data !== 'object') return
  const records = data as Record<string, unknown>
  const lights: Light[] = []
  for (const scene of scenes) {
    const own = records[scene.id]
    const light = valid(own)
      ? own
      : scenes
          .filter((s) => s.light === scene.light)
          .map((s) => records[s.id])
          .find(valid)
    if (!light) return
    lights.push(light)
  }
  return lights
}

/** A corrupt frame invalidates its recording only. The first light of that
 * plate remains a safe fallback, including while its movie is buffering. */
export function readTracks(data: unknown): (Light[] | undefined)[] {
  return scenes.map(({ id }) => {
    const track = data && typeof data === 'object' && (data as Record<string, unknown>)[id]
    return Array.isArray(track) && track.length === cycleFrames && track.every(valid) ? track : undefined
  })
}
