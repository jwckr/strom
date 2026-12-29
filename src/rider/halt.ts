/** The stop itself, without Three. Safe to import from the ride or a replay. */
const tau = 2 * Math.PI
const ease = (t: number, from: number, to: number) => {
  t = Math.min(1, Math.max(0, (t - from) / (to - from)))
  return t * t * (3 - 2 * t)
}

/** Seconds from the saddle to a loaded foot, and from the kerb back into the pedal. */
export const HALT_IN_S = 1.9
export const HALT_OUT_S = 1.2
/** The sole touches down here. Later progress only settles the weight. */
export const TOUCHDOWN = 0.8
/** Metres the bike may roll before the standing leg runs out of reach. */
export const STRIDE_M = 0.14

// Begin slightly before the wheels stop. The foot needs longer than this to
// reach the road, so it never touches a moving surface.
const lead = 1.2
const walking = 1.2
const gravity = 9.81
const rolling = 0.004 // as in ride/physics.ts

export interface HaltInput {
  /** No active seconds yet: the start screen and waiting for the first watts. */
  ready?: boolean
  /** As shown, so 0 while paused. */
  speedMps: number
  /** Leave out while paused or without a reading. Silence never counts as zero watts. */
  powerW?: number
  gradePercent: number
  /** From pausedAtRest(): the bike is known to stand, so the foot needs no reading. */
  atRest?: boolean
}

/** A pause shows speed 0 even if the bike was still rolling. Only the ride's own
 * speed tells a real stop. A missing reading during the ride never counts as one. */
export const pausedAtRest = (ride: { moving: boolean; speedMps: number }) =>
  !ride.moving && ride.speedMps === 0

const hover = TOUCHDOWN - 0.06

/** How far the hips may leave the saddle at a drink's progress (0 at both ends).
 * Stay seated on tiptoe until the hand clears the knee on its way back to the hood. */
export const besideBottle = (reach: number) => 1 - ease(reach, 0, 0.1)

/** True once a freewheeling bike is at rest, or about to be within a second or so.
 * Downhill it gains speed instead, however slowly it moves. */
export function comesToRest(speedMps: number, powerW: number, gradePercent: number) {
  if (powerW > 0 || !(speedMps < walking)) return false
  const slope = gradePercent / 100
  const slowing = (gravity * (slope + rolling)) / Math.hypot(1, slope)
  return speedMps <= 0 ? slowing >= 0 : speedMps < slowing * lead
}

/** Advance `grounded` by one frame. Reversible at any point without a jump. */
export function nextGrounded(grounded: number, dtSeconds: number, input: HaltInput) {
  const { ready, speedMps, powerW, gradePercent, atRest } = input
  const rolls = speedMps > 0
  if (ready && !rolls) return 1
  const dt = Math.max(0, dtSeconds)
  // Silence starts nothing, but a foot already on its way never waits on a moving road.
  if (powerW === undefined && !rolls) return atRest ? Math.min(1, grounded + dt / HALT_IN_S) : grounded
  if (powerW === undefined || !comesToRest(speedMps, powerW, gradePercent)) {
    // Only a very light rider or a steep descent outruns the usual push-off.
    const hurry = grounded > TOUCHDOWN && rolls ? (speedMps * (1 - TOUCHDOWN)) / STRIDE_M : 0
    return Math.max(0, grounded - dt * Math.max(1 / HALT_OUT_S, hurry))
  }
  // A push cut short on a climb: wait on the toes just above the road until the bike stands.
  if (rolls && grounded > hover) return Math.max(hover, grounded - dt / HALT_OUT_S)
  return Math.min(rolls ? hover : 1, grounded + dt / HALT_IN_S)
}

/** The same envelope for a recorded stop, at any instant and in any order. */
export function groundedAt(seconds: number, from: number, until = Infinity) {
  const reached = Math.min(1, Math.max(0, (Math.min(seconds, until) - from) / HALT_IN_S))
  return Math.max(0, reached - Math.max(0, seconds - until) / HALT_OUT_S)
}

// Right pedal in front and close to level, ready for the first push. Leave
// the crank alone if it already stopped there.
const above = -0.2
const below = 0.45

/** Radians left to pedal backwards. Forwards would drive the standing wheel. */
export function backpedal(phase: number) {
  const past = (((phase - above) % tau) + tau) % tau
  return Math.max(0, past - (below - above))
}

// Metres per crank turn in the easiest gear.
const easiest = 2.6
const rolledOut = 0.25

const wheelCadence = (speedMps: number) => (60 * Math.max(0, speedMps)) / easiest

// Turning the trainer by hand takes a few watts. A real start soon exceeds them.
const byHandW = 25
const ridingW = 75

/** Soft limit for a cadence guessed from the trainer's speed, never for a reported one.
 * A light flywheel spins fast at a few watts, while the bike on the road barely moves.
 * Fades out with power, so pushing off or climbing in earnest keeps the full estimate. */
export function plausibleCadence(estimatedRpm: number, speedMps: number, powerW: number) {
  const possible = Math.min(estimatedRpm, wheelCadence(speedMps))
  return possible + (estimatedRpm - possible) * ease(powerW, byHandW, ridingW)
}

/** The cadence the figure can show. A reading of 55 rpm at zero watts is real on
 * the trainer, but forwards the crank would drive a wheel that stands still.
 * Fades to the unchanged reading while the left shoe is on its pedal. */
export function shownCadence(cadenceRpm: number, speedMps: number, grounded: number) {
  if (!(grounded > 0)) return cadenceRpm
  const possible = Math.min(cadenceRpm, wheelCadence(speedMps))
  return cadenceRpm + (possible - cadenceRpm) * ease(grounded, 0, 0.14)
}

/** One step of the crank through a stop. `cadenceRpm` is the reading as it came. */
export function turnCrank(
  phase: number,
  dtSeconds: number,
  cadenceRpm: number,
  speedMps: number,
  grounded: number,
) {
  const turned = phase + (dtSeconds * shownCadence(cadenceRpm, speedMps, grounded) * tau) / 60
  if (!(grounded > 0)) return turned
  // Let go of the free crank as the wheels begin to turn.
  return settleCrank(turned, grounded, dtSeconds * (1 - ease(speedMps, 0, rolledOut)))
}

/** Hook the free crank round once the other foot is clear of it. */
export function settleCrank(phase: number, grounded: number, dtSeconds: number) {
  const start = backpedal(phase)
  let dt = dtSeconds * ease(grounded, 0.58, 0.8)
  if (start === 0 || dt <= 0) return phase
  let left = start
  const speed = 5.2,
    rate = 5
  // Constant speed, then an exponential finish with the same slope.
  const cruise = Math.min(dt, Math.max(0, left - speed / rate) / speed)
  left -= cruise * speed
  dt -= cruise
  left *= Math.exp(-rate * dt)
  return phase - (start - left)
}

/** How far the left foot is behind its usual spot, in metres, and how fast that grows. */
export interface Trail {
  behind: number
  drift: number
}

// In the air the leg swings the foot back like a critically damped pendulum.
// It leaves with the speed of the road, so the lift-off shows no kink.
const swingRate = 6
function swingForward(trail: Trail, dt: number) {
  const pull = trail.drift + swingRate * trail.behind
  const fade = Math.exp(-swingRate * dt)
  trail.behind = (trail.behind + pull * dt) * fade
  trail.drift = pull * fade - swingRate * trail.behind
}

/** The leg reaches no further back. A single frame longer than this skipped a whole step. */
const reach = 0.18

/** One frame of a foot that keeps to its spot on the road while it stands.
 * `was` holds the previous frame, `now` the current one. `metres` is the way the
 * bike really moved in between. Speeds alone miss it in a stutter or a pause. */
export function followRoad(
  trail: Trail,
  dtSeconds: number,
  was: { grounded: number; speedMps: number },
  now: { grounded: number; speedMps: number },
  metres = (dtSeconds * (was.speedMps + now.speedMps)) / 2,
) {
  if (!(now.grounded > 0)) {
    trail.behind = trail.drift = 0
    return
  }
  // Lift-off falls between two frames.
  const falls = was.grounded - now.grounded
  let standing = was.grounded >= TOUCHDOWN ? 1 : 0
  if (standing && now.grounded < TOUCHDOWN) standing = (was.grounded - TOUCHDOWN) / falls
  if (standing) {
    const gain = (now.speedMps - was.speedMps) * standing
    const mean = (was.speedMps + now.speedMps) / 2
    trail.behind += metres * standing * (mean > 0 ? (was.speedMps + gain / 2) / mean : 1)
    trail.drift = was.speedMps + gain
    if (trail.behind > reach) trail.behind = standing === 1 && metres > reach ? 0 : reach
  }
  if (standing < 1) swingForward(trail, dtSeconds * (1 - standing))
}

/** The same distance behind for a recorded stop. `metresAt` is the replay's own odometer. */
export function trailAt(
  seconds: number,
  from: number,
  until: number,
  metresAt: (seconds: number) => number,
) {
  const loaded = groundedAt(until, from) - TOUCHDOWN
  if (!(loaded >= 0 && seconds > until && groundedAt(seconds, from, until) > 0)) return 0
  const lifted = until + loaded * HALT_OUT_S
  const behind = metresAt(Math.min(seconds, lifted)) - metresAt(until)
  if (seconds <= lifted) return behind
  const moment = 0.01
  const trail = { behind, drift: (metresAt(lifted + moment) - metresAt(lifted - moment)) / (2 * moment) }
  swingForward(trail, seconds - lifted)
  return trail.behind
}

/** The live stop from one drawn frame to the next, by the ride's own clock and
 * odometer. The renderer shortens long frames for the camera, the road does not. */
export class LiveHalt {
  grounded = 0
  /** Real time and way since the previous frame, for the figure. */
  seconds = 0
  metres = 0
  private at?: number
  private distanceM = 0
  private speedMps = 0
  private riding = false

  /** Leave out `input` where nobody rides, as in the menus. */
  step(nowMs: number, distanceM: number, speedMps: number, input?: Omit<HaltInput, 'speedMps'>) {
    this.seconds = this.at === undefined ? 0 : Math.max(0, nowMs - this.at) / 1000
    // Choosing another start moves a standing bike without rolling it.
    const rolled = this.at !== undefined && (speedMps > 0 || this.speedMps > 0)
    this.metres = rolled ? Math.max(0, distanceM - this.distanceM) : 0
    this.at = nowMs
    this.distanceM = distanceM
    this.speedMps = speedMps
    // A ride recovered or shown again at rest already stood there. Nobody saw the foot come down.
    if (input?.atRest && !this.riding && !(speedMps > 0)) this.grounded = 1
    else this.grounded = input ? nextGrounded(this.grounded, this.seconds, { ...input, speedMps }) : 0
    this.riding = !!input
  }
}

/** Overlapping parts of the movement. All of them are zero in the saddle.
 * `free` is besideBottle(): at 0 the foot comes down with the hips still seated. */
export function haltStages(grounded: number, free = 1) {
  const g = Math.min(1, Math.max(0, grounded || 0))
  return {
    unclip: ease(g, 0, 0.17),
    // Up out of the pedal, sideways off it, and only then down past it.
    lift: ease(g, 0.07, 0.17),
    aside: ease(g, 0.13, 0.44),
    swing: ease(g, 0.22, TOUCHDOWN),
    roll: ease(g, TOUCHDOWN - 0.04, 0.96),
    free,
    perch: ease(g, 0.22, TOUCHDOWN) * (1 - free),
    forward: ease(g, 0.1, 0.72) * free,
    lower: ease(g, 0.4, 0.86) * free,
    upright: ease(g, 0.12, 0.9) * free,
  }
}
