import { development, type Gearing } from '../training/cadence'
import type { Circuit } from '../world/course'
import { clamp, seeded } from '../world/path'
import { takes } from './recordings'
import { mapSound } from './places'
import { buffer, call, impact, type Textures } from './textures'

export interface Levels {
  ambientVolume: number
  bikeVolume: number
}

export function volumes(options: Partial<Levels>): Levels {
  const level = (n: number | undefined, fallback: number) =>
    n !== undefined && Number.isFinite(n) ? clamp(n, 0, 1) : fallback
  return {
    ambientVolume: level(options.ambientVolume, 0.4),
    bikeVolume: level(options.bikeVolume, 0.55),
  }
}

export interface SoundFrame extends Gearing, Levels {
  distance: number
  seconds: number
  speedMps: number
  cadenceRpm: number
  powerW: number
}

export function transmission(frame: SoundFrame) {
  const rpm = frame.cadenceRpm
  const driven = rpm > 0 && frame.powerW >= 2
  // With no load, a slow pedal still turns the cassette. Only the difference
  // between hub and cassette speed is audible at the 36-tooth ratchet.
  const slip = driven ? 0 : Math.max(0, frame.speedMps - (rpm * development(frame)) / 60)
  return {
    linksPerSecond: (rpm * frame.frontTeeth) / 60,
    ticksPerSecond: (36 * slip * 1000) / frame.wheelMm,
    load: clamp(Math.sqrt(frame.powerW / Math.max(30, rpm) / 2.5), 0, 1.6),
  }
}

function bus(ctx: BaseAudioContext) {
  const gain = ctx.createGain()
  gain.gain.value = 0
  gain.connect(ctx.destination)
  return gain
}

function layer(bus: GainNode, buffer: AudioBuffer, offset = 0, q?: number, clip?: keyof typeof takes) {
  const ctx = bus.context
  const source = ctx.createBufferSource()
  source.buffer = buffer
  source.loop = true
  if (clip) {
    const [start, length] = takes[clip]
    source.loopStart = start
    source.loopEnd = start + length
    offset = start + (offset % length)
  }
  const level = ctx.createGain()
  level.gain.value = 0
  const pan = ctx.createStereoPanner()
  const filter = q ? ctx.createBiquadFilter() : null
  if (filter && q) {
    filter.type = 'bandpass'
    filter.Q.value = q
    source.connect(filter).connect(level)
  } else source.connect(level)
  level.connect(pan).connect(bus)
  source.start(0, offset)

  let last = 0
  return (t: number, volume: number, side: number, rate = 1, frequency = 0) => {
    if (!volume && !last) return
    if (volume !== last) level.gain.setTargetAtTime(volume, t, 0.055)
    // On engagement start at the actual tooth rate. Sliding up from a
    // stationary cassette sounds like a motor spinning up.
    if (!last) {
      pan.pan.setValueAtTime(side, t)
      source.playbackRate.setValueAtTime(rate, t)
      filter?.frequency.setValueAtTime(frequency, t)
    } else if (volume) {
      pan.pan.setTargetAtTime(side, t, 0.12)
      source.playbackRate.setTargetAtTime(rate, t, 0.075)
      filter?.frequency.setTargetAtTime(frequency, t, 0.12)
    }
    last = volume
  }
}

function play(bus: GainNode, buffer: AudioBuffer, at: number, volume: number, side: number, rate = 1) {
  const ctx = bus.context
  const source = ctx.createBufferSource()
  source.buffer = buffer
  source.playbackRate.value = rate
  const gain = ctx.createGain()
  gain.gain.value = volume
  const pan = ctx.createStereoPanner()
  pan.pan.value = side
  source.connect(gain).connect(pan).connect(bus)
  source.start(at)
}

// Short, non-feedback reflections of the bike off the underside of a bridge.
function reflections(bus: GainNode) {
  const ctx = bus.context
  const wet = ctx.createGain()
  wet.gain.value = 0
  const shade = ctx.createBiquadFilter()
  shade.frequency.value = 2700
  bus.connect(shade).connect(wet)
  for (const side of [-1, 1]) {
    const delay = ctx.createDelay(0.06)
    delay.delayTime.value = 0.036 + side * 0.008
    const pan = ctx.createStereoPanner()
    pan.pan.value = side * 0.82
    wet.connect(delay).connect(pan).connect(ctx.destination)
  }
  return wet.gain
}

type Place = ReturnType<ReturnType<typeof mapSound>>

function bicycle(ctx: BaseAudioContext, sounds: Textures, noise: AudioBuffer, field?: AudioBuffer) {
  const bike = bus(ctx)
  const echo = reflections(bike)
  const left = layer(bike, noise, 0, 0.53)
  const right = layer(bike, noise, 2.32, 0.55)
  const tyre = layer(bike, noise, 1.53, 0.76)
  const grain = layer(bike, buffer(ctx, sounds.blocks))
  const links = layer(bike, buffer(ctx, sounds.chain))
  const spool = layer(bike, buffer(ctx, sounds.hub))
  const chainMetal = field && layer(bike, field, 0, undefined, 'chain')
  const pawls = field && layer(bike, field, 0, undefined, 'hub')
  const seam = impact(ctx, 'joint')
  const engage = impact(ctx, 'catch')
  let previous: { distance: number; joint: number | null; bridge: boolean; free: boolean } | undefined

  return (ride: SoundFrame, place: Place, gust: number, t: number) => {
    const { distance, speedMps, cadenceRpm } = ride
    const { dike, paving, bridge, under, deck } = place
    bike.gain.setTargetAtTime(ride.bikeVolume, t, 0.025)
    echo.setTargetAtTime(0.27 * under, t, 0.075)

    const speed = clamp(speedMps / 10, 0, 1.75)
    const air = (field ? 0.198 : 0.31) * speed ** 1.65 * gust * (1 + 0.23 * deck - 0.55 * under)
    left(t, air, -0.65, 0.95, 154 + 126 * speed)
    right(t, air * 0.96, 0.65, 1.09, 162 + 126 * speed)
    const rough = 0.95 + 0.08 * Math.sin(distance * 1.2) + 0.06 * Math.sin(distance * 0.38)
    tyre(
      t,
      (field ? 0.194 : 0.29) * speed * rough,
      0,
      0.64 + 0.36 * speed,
      510 + speed * 650 + 285 * dike - 140 * deck,
    )
    grain(t, speed * (0.012 + 0.076 * paving + 0.025 * dike), -0.06, Math.max(0.17, speed))

    const { linksPerSecond, ticksPerSecond, load } = transmission(ride)
    const free = ticksPerSecond > 5
    // Fine-grained mechanical noise underneath the tooth-synchronous pulses.
    chainMetal?.(
      t,
      0.041 * Math.min(1, cadenceRpm / 48) * (0.44 + load * 0.64),
      0.25,
      clamp(linksPerSecond / 70, 0.22, 1.8),
    )
    pawls?.(
      t,
      free ? 0.083 * Math.min(1.13, Math.sqrt(ticksPerSecond / 144)) : 0,
      0.19,
      clamp(ticksPerSecond / 111, 0.14, 2.1),
    )
    links(
      t,
      (field ? 0.025 : 0.043) * (0.36 + load) * Math.min(1, cadenceRpm / 50),
      0.23,
      clamp(linksPerSecond / 75, 0.12, 3),
    )
    spool(
      t,
      free ? (field ? 0.042 : 0.079) * Math.min(1.2, Math.sqrt(ticksPerSecond / 130)) : 0,
      0.14,
      clamp(ticksPerSecond / 144, 0.04, 3),
    )

    if (previous && distance >= previous.distance && distance - previous.distance < 10) {
      if (previous.free && !free && load > 0 && speed > 0.08) play(bike, engage, t, 0.059, 0.19)
      const crossing =
        bridge !== previous.bridge ||
        (place.joint !== null && previous.joint !== null && place.joint !== previous.joint)
      if (speed > 0.05 && crossing) {
        const gain = Math.min(1, speed) * (bridge === previous.bridge ? 0.061 : 0.105)
        play(bike, seam, t, gain, -0.09, 1.06)
        play(bike, seam, t + 1.02 / speedMps, gain * 0.87, 0.09, 0.94)
      }
    }
    previous = { distance, joint: place.joint, bridge, free }
  }
}

function surroundings(ctx: BaseAudioContext, sounds: Textures, noise: AudioBuffer, field?: AudioBuffer) {
  const world = bus(ctx)
  const chatter = buffer(ctx, sounds.voices)
  const bank = layer(world, buffer(ctx, sounds.water))
  const voices = layer(world, chatter)
  const tables = layer(world, chatter, 2.11)
  const cafe = field && layer(world, field, 0, undefined, 'cafe')
  const terrace = field && layer(world, field, 0, undefined, 'table')
  const water = field && layer(world, field, 0, undefined, 'bank')
  const marsh = field && layer(world, field, 0, undefined, 'wetland')
  const birds = field && layer(world, field, 0, undefined, 'birds')
  const motor = layer(world, buffer(ctx, sounds.ship))
  // Start these loops only on an actual encounter. A ride in Berlin
  // has no tram, and the 218 stays silent in Düsseldorf.
  let tram: ReturnType<typeof layer> | undefined
  let coach: ReturnType<typeof layer> | undefined
  let doors: ReturnType<typeof layer> | undefined
  const traffic = layer(world, noise, 3.9, 0.65)
  const passing = layer(world, noise, 0.8, 0.72)
  const leaves = layer(world, buffer(ctx, sounds.leaves))
  const mill = layer(world, noise, 1.26, 1.7)
  const random = seeded(17023 + Math.round(ctx.currentTime * 1000))
  let birdAt = 3 + random() * 5,
    clatterAt = 1 + random() * 2,
    carAt = 1.5

  return (ride: SoundFrame, place: Place, gust: number, t: number) => {
    const { distance, seconds } = ride
    const { dike, bridge, under, deck, ship } = place
    world.gain.setTargetAtTime(ride.ambientVolume, t, 0.025)
    bank(t, (field ? 0.048 : 0.096) * place.water, 0.62 * place.bank, 0.95 + 0.07 * gust)
    motor(t, 0.139 * ship.level, 0.73 * ship.side, ship.rate)
    const train = place.tram
    if (train) tram ??= layer(world, buffer(ctx, sounds.rail))
    tram?.(t, 0.135 * (train?.level ?? 0), 0.79 * (train?.side ?? 0), train?.rate ?? 1)
    const vehicle = place.coach
    if (vehicle) {
      coach ??= layer(world, buffer(ctx, sounds.coach))
      doors ??= layer(world, noise, 0.32, 0.86)
    }
    coach?.(t, 0.096 * (vehicle?.level ?? 0), vehicle?.side ?? 0, vehicle?.rate ?? 1)
    doors?.(t, 0.062 * (vehicle?.hiss ?? 0), -0.5, 0.93, 1970)
    const nearTable = 0.5 + 0.5 * Math.cos(distance * 0.32)
    // Control the detail of a source from its distance along the banks. Vary
    // the mix and pan on a longer period than the recording itself.
    const tree = 0.5 + 0.5 * Math.sin(0.28 * seconds + distance / 48)
    const edge = Math.max(0, 1 - deck - under * 0.5)
    const garden = Math.max(place.cafe, 0.055 * place.traffic * edge)
    water?.(t, 0.078 * place.water * edge * (1 - 0.59 * dike), 0.69 * place.bank, 0.91 + 0.08 * gust)
    marsh?.(t, 0.1 * dike * place.water * edge, 0.65 * place.bank, 0.94 + 0.08 * tree)
    birds?.(
      t,
      0.081 * dike * edge * tree ** 2,
      0.68 * Math.sin(distance / 74),
      0.9 + 0.08 * Math.sin(distance / 189),
    )
    cafe?.(t, 0.165 * garden * (0.75 + 0.25 * nearTable), -0.42 - 0.31 * nearTable, 0.99)
    terrace?.(t, 0.074 * place.cafe, -0.32 - 0.21 * nearTable, 1.03)
    voices(t, (field ? 0.033 : 0.084) * place.cafe, -0.31, 1.03)
    tables(
      t,
      (field ? 0.34 : 1) * (0.038 + 0.051 * nearTable) * place.cafe,
      -0.47 - 0.26 * nearTable,
      0.89,
    )
    const breeze = Math.max(0, Math.sin(0.72 * seconds) + 0.38 * Math.sin(1.92 * seconds))
    leaves(t, dike * (0.005 + 0.056 * breeze), 0.62 * Math.sin(distance / 61), 0.81 + 0.13 * gust)
    const loading = Math.max(
      0,
      0.45 + 0.48 * Math.sin(0.48 * seconds) + 0.22 * Math.sin(distance * 0.09),
    )
    mill(t, 0.48 * place.port * loading, 0.57 * place.yardSide, 0.77, 246 + 170 * loading)
    traffic(t, 0.43 * place.traffic, place.roadSide * 0.42, 0.84, 310 + 185 * deck - 95 * under)
    // An occasional tyre wash from the carriageway, with more high end abreast.
    if (t > carAt + 2.4) carAt = t + 1 + random() * (deck ? 4 : 9)
    const pass = Math.exp(-(((t - carAt) / (deck ? 0.64 : 1.23)) ** 2))
    passing(
      t,
      0.34 * pass * place.traffic,
      place.roadSide * pass * 0.76,
      1.05 - 0.06 * Math.tanh((t - carAt) * 2),
      500 + 620 * pass,
    )

    if (t >= clatterAt) {
      const cup = place.cafe > place.port
      const gain = cup ? 0.037 * place.cafe : 0.047 * place.port
      if (gain > 0.008) {
        const sound = impact(ctx, cup ? 'cup' : 'steel')
        const side = cup ? -0.62 : 0.75 * place.yardSide
        play(world, sound, t, gain, side, 0.82 + 0.32 * random())
        play(world, sound, t + 0.11 + 0.18 * random(), gain * 0.52, side, 0.91)
        clatterAt = t + (cup ? 2 : 7) + random() * (cup ? 6 : 14)
      } else clatterAt = t + 1.3
    }
    if (t >= birdAt) {
      const gull = place.water > 0.48 && (dike < 0.4 || random() < 0.5)
      const habitat = gull ? place.water : dike
      if (habitat > 0.42 && !bridge) {
        const side = gull ? place.bank * 0.67 : random() * 1.4 - 0.7
        const sound = call(ctx, gull, Math.floor(random() * 1e6))
        play(world, sound, t, 0.022 * habitat, side)
        if (!gull || random() < 0.4)
          play(world, sound, t + sound.duration + random() * 0.29, 0.014 * habitat, side, 0.92)
        birdAt = t + 16 + random() * 32
      } else birdAt = t + 3 + random() * 6
    }
  }
}

/** Native nodes run between Workout notifications. Tests can schedule the
 * exact same graph ahead of time in an OfflineAudioContext. */
export function createMix(
  ctx: BaseAudioContext,
  course: Circuit,
  sounds: Textures,
  field?: AudioBuffer,
  locate = mapSound(course),
) {
  const noise = buffer(ctx, sounds.noise)
  const bike = bicycle(ctx, sounds, noise, field)
  const world = surroundings(ctx, sounds, noise, field)
  return (ride: SoundFrame, t = ctx.currentTime) => {
    const { distance, speedMps, seconds } = ride
    const place = locate(distance, speedMps, seconds)
    const gust = 0.93 + 0.13 * Math.sin(1.63 * seconds) + 0.08 * Math.sin(0.81 * seconds)
    bike(ride, place, gust, t)
    world(ride, place, gust, t)
  }
}
