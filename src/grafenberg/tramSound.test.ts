import 'fake-indexeddb/auto'
import { afterEach, expect, it, vi } from 'vitest'
import type { SoundFrame } from '../ambience/mix'
import { mapSound } from '../ambience/places'
import { Journal } from '../storage/journal'
import { defaults } from '../training/profile'
import { Workout } from '../training/session'
import { rideSound } from '../training/sound'
import { course, field } from './site.fixture'
import { tram } from './tram'
import { rideTram, tramClock } from './tramMotion'

const levels: number[] = []
vi.mock('../ambience/recordings', () => ({ localSoundscape: async () => undefined }))
vi.mock('../ambience/mix', async (original) => ({
  ...(await original<typeof import('../ambience/mix')>()),
  createMix:
    (
      _: unknown,
      course: unknown,
      sounds: unknown,
      field: unknown,
      locate: ReturnType<typeof mapSound>,
    ) =>
    (frame: SoundFrame) => {
      levels.push(locate(frame.distance, frame.speedMps, frame.seconds).tram?.level ?? 0)
    },
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('shares a hidden departure with the returning scene, a rebuild and reopened audio', async () => {
  class Output {
    state = 'running'
    currentTime = 0
    async close() {}
  }
  class Loader {
    onmessage?: (event: { data: object }) => void
    constructor() {
      queueMicrotask(() => this.onmessage?.({ data: {} }))
    }
    terminate() {}
  }
  vi.stubGlobal('AudioContext', Output)
  vi.stubGlobal('window', Object.assign(new EventTarget(), { AudioContext: Output }))
  const page = Object.assign(new EventTarget(), { hidden: false })
  vi.stubGlobal('document', page)
  vi.stubGlobal('Worker', Loader)
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  })
  let ms = 0
  const epoch = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => epoch + ms)
  const ride = new Workout(
    new Journal(crypto.randomUUID()),
    { ...defaults, route: 'grafenberg', sound: false },
    () => ms,
  )
  const stop = rideSound(ride)
  const scene = tram(course, field)
  const rebuilt = tram(course, field)
  const reference = tram(course, field)
  const sound = mapSound(course)
  function show(stage: typeof scene) {
    const frame = ride.motion
    const p = course.ride(frame.distanceM)
    stage.update(p.x, p.z, frame.worldSeconds!, frame.distanceM, frame)
    return stage.root.children[0].position.clone()
  }
  function checkAudio() {
    const { distance, worldSeconds, frame } = ride
    const level = sound(distance, frame.speedMps, worldSeconds).tram?.level
    expect(level).toBeGreaterThan(0)
    expect(levels.at(-1)).toBeCloseTo(level!, 8)
  }
  const ready = async () => {
    const before = levels.length
    await new Promise((resolve) => setTimeout(resolve))
    expect(levels.length).toBeGreaterThan(before)
  }
  try {
    ride.previewAt(3399)
    ride.start('demo')
    ride.setDemoPower(85)
    show(scene)
    page.hidden = true
    page.dispatchEvent(new Event('visibilitychange'))
    // Only the simulation sees the crossing. No picture and no audio graph.
    while (ride.distance < 3500 && ms < 60000) {
      const before = ride.distance
      ms += 400
      ride.tick()
      if (before < 3400 && ride.distance >= 3400) {
        const departure = ride.worldSeconds - (0.4 * (ride.distance - 3400)) / (ride.distance - before)
        sound(3400, 0, departure)
        const p = course.ride(3400)
        reference.update(p.x, p.z, departure, 3400)
      }
    }
    expect(ride.distance).toBeGreaterThanOrEqual(3500)
    expect(levels).toHaveLength(0)
    page.hidden = false
    page.dispatchEvent(new Event('visibilitychange'))
    ride.updateProfile({ sound: true })
    await ready()
    const { distance, worldSeconds } = ride
    const point = course.ride(distance)
    reference.update(point.x, point.z, worldSeconds, distance)
    const position = reference.root.children[0].position
    expect(show(scene).distanceTo(position)).toBeLessThan(1e-6)
    expect(show(rebuilt).distanceTo(position)).toBeLessThan(1e-6)
    checkAudio()
    ride.pause()
    ms += 3000
    expect(show(rebuilt).distanceTo(position)).toBeCloseTo(27, 0)
    ride.resume()
    await ready()
    checkAudio()
    await ride.discard()
    ride.previewAt(distance)
    ride.start('demo')
    await ready()
    expect(levels.at(-1)).toBe(0)
    expect(show(scene).distanceTo(position)).toBeGreaterThan(20)
  } finally {
    stop()
    ride.dispose()
    scene.dispose()
    rebuilt.dispose()
    reference.dispose()
  }
})

it('distinguishes a throttled ride step from a seek and isolates each ride and lap', () => {
  const first = rideTram(course, 3390, 0)!
  const second = rideTram(course, 3500, 0)!
  const standalone = tramClock(course.length)
  standalone(3390, 0)
  // After a ten-second pause, a four-second integration spans the trigger.
  first.observe(3410, 14, 4)
  expect(first.at(14)).toEqual({ observed: true, speed: 2, station: 20 })
  expect(standalone(3410, 14).observed).toBe(false)
  expect(second.at(14).observed).toBe(false)
  const passing = first.at(32)
  expect(passing.station).toBeCloseTo(157.5)
  second.observe(course.length + 3390, 3000, 2986)
  second.observe(course.length + 3410, 3004, 4)
  expect(second.at(3004)).toEqual(first.at(14))
  expect(first.at(32)).toEqual(passing)
  first.observe(course.length + 3500, 3100, 3068)
  expect(first.at(3100).observed).toBe(false)
})
