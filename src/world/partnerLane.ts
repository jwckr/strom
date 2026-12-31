import type { Circuit } from './course'
import { bankAngle, bendAt } from './cornering'
import { carriageway } from './finishLine/profile'
import { clamp, mix, wrap, type Section, type XYZ } from './path'
import { photoRoom } from './photoCamera'
import { riderView } from './riderView'

/** Where to draw a virtual training partner. The player's own bike always stays on the riding line. */
export type PartnerLane = {
  /** Metres to the right of the riding line at the partner's station, for `offset(section, right)`. */
  right: number
  /** 0 hides the figure and its shadow, 1 shows them completely. */
  opacity: number
}

/** Space between the two lines, measured on posed vertices in partnerLane.test.ts.
 * On the left of the partner allow for the foot going down. On the right of
 * the player allow for the elbow reaching for the bottle. Add lean per bend. */
export const figure = { left: 0.36, right: 0.51, half: 0.85, height: 1.75 } as const

/** Free air between the two figures, beyond their widest poses. */
export const BODY_GAP = 0.12
/** Distance between the lines of two people who ride side by side with room to spare. */
export const COMFORT = 1.1
/** Pavement that stays free to the right of the partner's tyres. */
export const EDGE = 0.3
/** Fastest pass considered for the lean. One bike may stand upright while the other corners. */
export const FASTEST = 22
/** Two bikes a wheelbase apart turn towards each other in a bend, by this times the curvature. */
const CUT = 2.9
/** The other bike is up to this many metres away while both overlap lengthwise. */
const REACH = 3
/** Steepest change of the lateral limit per metre. Keeps the line rideable where the path narrows. */
const TAPER = 0.08

type Band = readonly [from: number, through: number, room: number]
/**
 * People beside the path: metres from the riding line to the closest space anyone uses on the right.
 * photoRoom knows static scenery only. tools/clearance/partner.test.ts compares the bands with every
 * walk, seat and fan. With STROM_PARTNER_BANDS=1 it prints the measured ones.
 */
const passers: Record<Circuit['id'], readonly Band[]> = {
  // Walkers along the whole Rheinuferpromenade.
  city: [
    [0, 720, 1.95],
    [8610, 9150, 1.95],
  ],
  north: [
    [0, 720, 1.95],
    [12687, 13227, 1.95],
  ],
  long: [
    [20, 100, 1.25],
    [175, 316, 1.5],
    [345, 357, 2.1],
    [428, 436, 1.7],
    [496, 562, 1.2],
    [649, 743, 1.6],
    [733, 788, 1.7],
    [825, 833, 2],
    [1102, 1175, 1.6],
    [1351, 1514, 1.95],
    [2472, 2648, 1.6],
    [8936, 9008, 1.7],
    [11243, 11402, 1.9],
    [23853, 23932, 1.75],
    [24826, 25015, 1.9],
    [25703, 25712, 1.25],
    [25847, 25965, 1.7],
    [26627, 26708, 1.65],
    [27158, 27313, 2],
    [27779, 27866, 1.6],
    [27900, 27988, 1.5],
    [28007, 28016, 1.4],
    [28022, 28074, 1.3],
    [28082, 28091, 1.45],
    [28119, 28186, 1.35],
    [28205, 28214, 1.35],
    [28382, 28461, 1.8],
    [28839, 28907, 2],
    [29735, 29914, 1.75],
    [36232, 36314, 1.6],
    [36632, 36766, 2],
  ],
  // The narrow lane between the houses behind the market. Falling in line before it is smoother.
  haxterberg: [[640, 700, 1.3]],
  grafenberg: [],
  seentour: [],
  havel: [],
}

/** Length over which the partner changes between the riding line and the place beside it. */
export const SHIFT = 16
/** Only then a passing partner appears, over this length. */
export const FADE = 10
/** The place beside the player is taken in full up to `near`, and left completely at `far`. */
export const BESIDE = { near: 4, far: 24 } as const
/** On a shared line both bikes would touch within `hidden`. From `clear` the partner is fully visible. */
export const BEHIND = { hidden: 2.2, clear: 6 } as const

/** On the common dike oncoming cyclists use the outer half of the opposite lane, 0.62 m to its right.
 * A partner on that lane rides towards the axis instead, still 2.1 m from the player. */
export const DIKE = -0.7
/** Cyclists appear up to 132 m ahead. The partner has changed sides before that. */
const DIKE_RANGE = { near: 140, far: 200 } as const
/** Oncoming riders run on past the end of the common stretch. */
const DIKE_END = { near: 20, far: 60 } as const

/** Distance between the partner's line and the view of the player. `clear` is the closest two may ride
 * abreast. Ahead of and behind the wheels the same fade is `stretch` times as long. */
export const VIEW = { hidden: 0.66, clear: 0.94, stretch: 5.5 } as const

const partnerClearance = { ...figure, ...VIEW }

const ease = (t: number) => {
  const x = clamp(t, 0, 1)
  return x * x * (3 - 2 * x)
}
/** 1 up to `near`, 0 from `far`. */
const within = (d: number, { near, far }: { near: number; far: number }) =>
  ease((far - d) / (far - near))

/** Signed distance from the player to the partner along the lap, the short way across the timing line. */
export function partnerGap(course: Circuit, ownM: number, otherM: number) {
  const half = course.length / 2
  return wrap(otherM - ownM + half, course.length) - half
}

export type PartnerProfile = { right: Float32Array; clear: Float32Array }
const profiles = new WeakMap<Circuit, PartnerProfile>()

/** Room for two abreast at every metre of the lap. Once per course, 0.2 to 0.3 s for the longest. */
function survey(course: Circuit): PartnerProfile {
  const n = Math.ceil(course.length)
  const dx = course.length / n
  const at = (i: number) => (i + n) % n
  const lean = new Float32Array(n)
  const need = new Float32Array(n)
  const limit = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    // Negative in right bends, where the partner leans outwards.
    const bend = bendAt(course, i * dx)
    const tilt = Math.sin(bankAngle(bend, FASTEST)) * figure.height
    lean[i] = Math.abs(tilt) + CUT * Math.abs(bend)
    // The survey behind the photo camera also keeps finish banners and spectators outside.
    let room = photoRoom(course, i * dx, true)
    for (const [from, through, width] of passers[course.id])
      if (i * dx >= from && i * dx <= through) room = Math.min(room, width)
    limit[i] = Math.min(
      carriageway(course, i * dx).right - EDGE,
      room - figure.right - Math.max(0, -tilt),
    )
  }
  const window = Math.ceil(REACH / dx)
  for (let i = 0; i < n; i++) {
    let most = 0
    for (let k = -window; k <= window; k++) most = Math.max(most, lean[at(i + k)])
    need[i] = figure.right + figure.left + BODY_GAP + most
  }
  // Twice in both directions, so that the start line is no exception.
  const sweep = (values: Float32Array, step: number) => {
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n; i++) values[i] = Math.min(values[i], values[at(i - 1)] + step)
      for (let i = n - 1; i >= 0; i--) values[i] = Math.min(values[i], values[at(i + 1)] + step)
    }
  }
  sweep(limit, TAPER * dx)
  // Metres to the closest place without enough room.
  const open = new Float32Array(n)
  for (let i = 0; i < n; i++) open[i] = limit[i] >= need[i] ? SHIFT + FADE : 0
  sweep(open, dx)
  const right = new Float32Array(n)
  const clear = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    right[i] = Math.min(limit[i], Math.max(COMFORT, need[i])) * ease(open[i] / SHIFT)
    clear[i] = ease((open[i] - SHIFT) / FADE)
  }
  return { right, clear }
}

export const partnerLaneReady = (course: Circuit) => profiles.has(course)

/** A late arrival supplies the worker's survey of the same circuit. */
export function preparePartnerLane(course: Circuit, surveyed?: PartnerProfile): PartnerProfile {
  let profile = profiles.get(course)
  if (!profile) profiles.set(course, (profile = surveyed ?? survey(course)))
  return profile
}

/** What a partner exactly beside the player gets here. `clear` is 0 where the path is too narrow. */
export function besideAt(course: Circuit, metres: number) {
  const { right, clear } = preparePartnerLane(course)
  const n = right.length
  const station = (wrap(metres, course.length) * n) / course.length
  const i = Math.floor(station) % n,
    j = (i + 1) % n,
    t = station - Math.floor(station)
  return { right: mix(right[i], right[j], t), clear: mix(clear[i], clear[j], t) }
}

/** 1 while both ride the common dike in opposite directions and are about to meet. */
function meeting(course: Circuit, ownM: number, otherM: number) {
  if (!('shared' in course.geography)) return 0
  const { shared } = course.geography
  const own = wrap(ownM, course.length),
    other = wrap(otherM, course.length)
  const outside = (s: number, { from, to }: { from: number; to: number }) =>
    s >= from && s <= to ? 0 : Math.min(wrap(from - s, course.length), wrap(s - to, course.length))
  let most = 0
  for (let i = 0; i < 2; i++) {
    const a = shared[i],
      b = shared[1 - i]
    const ends = within(outside(own, a), DIKE_END) * within(outside(other, b), DIKE_END)
    if (!ends) continue
    const opposite = b.to - ((own - a.from) * (b.to - b.from)) / (a.to - a.from)
    most = Math.max(most, ends * within(Math.abs(partnerGap(course, opposite, other)), DIKE_RANGE))
  }
  return most
}

// Pull over while braking, then steer back out over the first few metres.
// Even if the player passes quickly, a standing bike has no lateral travel.
const PULL_OVER = { near: 2, far: 6 } // m/s
const STEER = 0.2 // lateral metres per metre rolled

/** The previous offset only constrains a continuous ride. Leave it out on
 * arrival or a jump, so a waiting partner starts in the surveyed place. */
export function partnerLane(
  course: Circuit,
  ownM: number,
  otherM: number,
  speed = Infinity,
  previous?: number,
  rolled = 0,
): PartnerLane {
  const gap = Math.abs(partnerGap(course, ownM, otherM))
  if (gap >= DIKE_RANGE.far) {
    const target = DIKE * meeting(course, ownM, otherM)
    // Near a fork the opposing lane may change while this rider waits.
    // Fade before the reserved space for oncoming traffic reaches the bike.
    const right = !rolled && previous !== undefined ? previous : target
    return { right, opacity: ease(1 - Math.abs(right - target) / EDGE) }
  }
  const pull = within(speed, PULL_OVER)
  if (gap >= BESIDE.far && !pull && !previous) return { right: 0, opacity: 1 }
  const { right, clear } = besideAt(course, otherM)
  const passing = right * within(gap, BESIDE)
  const target = Math.max(right * pull, passing)
  const step = STEER * rolled
  const side =
    previous === undefined ? target : Math.min(right, clamp(target, previous - step, previous + step))
  // An abrupt stop may leave the rider short of the safe line. Use the
  // same fade as on a narrow path instead of sliding across with a foot down.
  const touching = ease((BEHIND.clear - gap) / (BEHIND.clear - BEHIND.hidden))
  const room = clear * ease(1 - (passing - side) / (BODY_GAP / 2))
  return { right: side, opacity: 1 - touching * (1 - room) }
}

/**
 * Whether the partner leaves the lens and the view of the player free, from 0 (hidden) to 1. Multiply with
 * `opacity`. Pass the position of the camera as drawn, after its own smoothing. `own` is the section of the
 * player, `partner` the section at the partner's station and `right` the result of `partnerLane`.
 */
export function partnerView(eye: XYZ, own: XYZ, partner: Section, right: number) {
  return riderView(eye, own, partner, right, partnerClearance)
}
