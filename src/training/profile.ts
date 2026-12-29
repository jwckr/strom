import type { RideConfig } from '../ride'
import type { RiderStyle } from '../rider'
import { callSign, raceNumber } from '../rider/club'
import { circuits, type RouteId } from '../world/course'
import type { WorldOptions } from '../world/renderer'
import { standardGearing, type Gearing } from './cadence'
import { validPulseTarget, type PulseTarget } from './pulse'
import { validPulseBands, type PulseBands } from './pulseBands'

export interface Profile extends RideConfig, WorldOptions, Gearing {
  scenicCamera: boolean
  /** The time of day chooses the light. `light` keeps the last choice by hand. */
  autoLight: boolean
  climbProfile: boolean
  calibrated: boolean
  zoneGuide: boolean
  /** The rider's own zone 2 */
  pulseTarget?: PulseTarget
  /** The other personal zones. Read them together with zone 2 through `personalBands`. */
  pulseBands?: PulseBands
  targetMinutes: number
  targetKm: number
  sound: boolean
  bikeVolume: number
  ambientVolume: number
  /** A short click at every 5 km mark, as long as the ride itself is audible. */
  showFinish: boolean
  markCue: boolean
  display: 'full' | 'minimal'
}
export const standardBike: RiderStyle = {
  athlete: 'man',
  jersey: '#ff4824',
  bike: '#f5efdf',
  helmet: '#1c2028',
  skin: '#bd7855',
  build: 'regular',
  wheels: 'aero',
  kit: 'solid',
}
export const defaults: Profile = {
  ...standardGearing,
  route: 'city',
  weightKg: 75,
  bikeKg: 8,
  ftp: 200,
  calibrated: false,
  zoneGuide: true,
  targetMinutes: 0,
  targetKm: 0,
  light: 'day',
  autoLight: false,
  camera: 'chase',
  scenicCamera: true,
  climbProfile: true,
  quality: 'auto',
  rider: standardBike,
  sound: true,
  bikeVolume: 0.55,
  ambientVolume: 0.4,
  showFinish: true,
  markCue: true,
  display: 'full',
}
const settingsKey = 'strom.settings.1'
function pick<const T extends string>(value: unknown, fallback: T, list: T[]): T {
  return typeof value === 'string' && list.includes(value as T) ? (value as T) : fallback
}
function color<T extends string | undefined>(value: unknown, fallback: T): string | T {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback
}
function numeric(value: unknown, fallback: number, min: number, max: number) {
  return typeof value === 'number' && value >= min && value <= max ? value : fallback
}
export function normalize(input: Partial<Profile>): Profile {
  const b = input.rider ?? standardBike
  return {
    frontTeeth: Math.round(numeric(input.frontTeeth, defaults.frontTeeth, 20, 70)),
    rearTeeth: Math.round(numeric(input.rearTeeth, defaults.rearTeeth, 9, 60)),
    wheelMm: Math.round(numeric(input.wheelMm, defaults.wheelMm, 1200, 2650)),
    weightKg: numeric(input.weightKg, defaults.weightKg, 25, 300),
    bikeKg: numeric(input.bikeKg, defaults.bikeKg, 3, 50),
    ftp: Math.round(numeric(input.ftp, defaults.ftp, 30, 650)),
    calibrated: input.calibrated === true,
    targetMinutes: numeric(input.targetMinutes, 0, 0, 720),
    targetKm: numeric(input.targetKm, 0, 0, 500),
    sound: input.sound !== false,
    bikeVolume: numeric(input.bikeVolume, defaults.bikeVolume, 0, 1),
    ambientVolume: numeric(input.ambientVolume, defaults.ambientVolume, 0, 1),
    showFinish: input.showFinish !== false,
    markCue: input.markCue !== false,
    zoneGuide: input.zoneGuide !== false,
    pulseTarget: validPulseTarget(input.pulseTarget),
    pulseBands: validPulseBands(input.pulseBands),
    route:
      typeof input.route === 'string' && Object.hasOwn(circuits, input.route) ? input.route : 'city',
    scenicCamera: input.scenicCamera !== false,
    climbProfile: input.climbProfile !== false,
    camera: pick(input.camera, 'chase', ['chase', 'cockpit', 'wide', 'side']),
    quality: pick(input.quality, 'auto', ['eco', 'auto', 'high']),
    light: pick(input.light, 'day', ['day', 'sunset', 'dusk']),
    autoLight: input.autoLight === true,
    display: pick(input.display, 'full', ['full', 'minimal']),
    rider: {
      athlete: pick(b.athlete, 'man', ['woman', 'man']),
      jersey: color(b.jersey, standardBike.jersey),
      bike: color(b.bike, standardBike.bike),
      skin: color(b.skin, standardBike.skin),
      helmet: color(b.helmet, standardBike.helmet),
      build: pick(b.build, 'regular', ['slim', 'regular', 'strong']),
      kit: pick(b.kit, 'solid', ['solid', 'rhein', 'leader', 'tide', 'alpine', 'violet', 'club']),
      clubColor: color(b.clubColor, undefined),
      trimColor: color(b.trimColor, undefined),
      callsign: typeof b.callsign === 'string' ? callSign(b.callsign) : undefined,
      raceNumber: typeof b.raceNumber === 'string' ? raceNumber(b.raceNumber) : undefined,
      bib: color(b.bib, undefined),
      socks: color(b.socks, undefined),
      shoes: color(b.shoes, undefined),
      gloves: color(b.gloves, undefined),
      tape: color(b.tape, undefined),
      bottle: color(b.bottle, undefined),
      wheels: pick(b.wheels, 'aero', ['aero', 'classic']),
    },
  }
}
export function readProfile(): Profile {
  try {
    return normalize(JSON.parse(localStorage.getItem(settingsKey) ?? '{}'))
  } catch {
    return defaults
  }
}
/** Persist edits to the shared defaults, keeping the in-memory plan local to
 * each window. Forms can submit unchanged fields and normalize() also rebuilds
 * the rider and pulse target, so compare values rather than object identity. */
export function writeProfile(profile: Profile, previous: Profile) {
  try {
    const saved = { ...readProfile() }
    for (const key of Object.keys(profile) as (keyof Profile)[]) {
      if (JSON.stringify(profile[key]) !== JSON.stringify(previous[key]))
        Object.assign(saved, { [key]: profile[key] })
    }
    // A new time goal can clear the other window's distance goal, or vice versa.
    if (profile.targetKm !== previous.targetKm || profile.targetMinutes !== previous.targetMinutes) {
      saved.targetKm = profile.targetKm
      saved.targetMinutes = profile.targetMinutes
    }
    if (profile.ftp !== previous.ftp) saved.calibrated = profile.calibrated
    if (profile.light !== previous.light) saved.autoLight = profile.autoLight
    localStorage.setItem(settingsKey, JSON.stringify(saved))
    return true
  } catch {
    return false
  }
}

const startsKey = 'strom.starts.1'
type StartChoice = { at: number; revision?: string }

function readStarts() {
  const starts = new Map<RouteId, StartChoice>()
  try {
    const stored = JSON.parse(localStorage.getItem(startsKey) ?? '{}')
    for (const { id, length } of Object.values(circuits)) {
      const at: unknown = stored[id]
      const revision: unknown = stored.revisions?.[id]
      if (typeof at === 'number' && at >= 0 && at < length)
        starts.set(id, { at, revision: typeof revision === 'string' ? revision : undefined })
    }
  } catch {
    // Blocked or damaged storage counts as no choice.
  }
  return starts
}

function saveStarts(starts: Map<RouteId, StartChoice>) {
  // Keep the numeric fields readable by older versions. A single write stores
  // both the point and its identity, including an explicit start at metre zero.
  const positions: Partial<Record<RouteId, number>> = {}
  const revisions: Partial<Record<RouteId, string>> = {}
  for (const [id, { at, revision }] of starts) {
    positions[id] = at
    if (revision) revisions[id] = revision
  }
  try {
    localStorage.setItem(
      startsKey,
      JSON.stringify({ ...positions, revisions: Object.keys(revisions).length ? revisions : undefined }),
    )
    return true
  } catch {
    return false
  }
}

/** Each window keeps the start it showed the rider. Only consume that selection
 * after a demo, even if a second window picked the same place again. */
export class PlannedStarts {
  private readonly choices = readStarts()

  get(route: RouteId) {
    return this.choices.get(route)?.at
  }

  choose(route: RouteId, at: number) {
    const choice = { at, revision: crypto.randomUUID() }
    this.choices.set(route, choice)
    return saveStarts(readStarts().set(route, choice))
  }

  consume(route: RouteId) {
    const choice = this.choices.get(route)
    if (!choice) return
    this.choices.delete(route)
    const starts = readStarts()
    const current = starts.get(route)
    if (current?.at !== choice.at || current.revision !== choice.revision) return
    starts.delete(route)
    saveStarts(starts)
  }
}
