import { Vector3 } from 'three'
import type { Section, XYZ } from './path'

const FOLLOW_RATE = 15

/** Carry the camera along with the rider. Only damp changes of composition.
 * A world-space spring instead has a trailing error proportional to playback speed. */
export class TrackingShot {
  /** After four time constants, less than 2% of the initial offset remains. */
  static readonly settleSeconds = 4 / FOLLOW_RATE
  readonly position = new Vector3()
  readonly aim = new Vector3()
  private readonly origin = new Vector3()
  private readonly delta = new Vector3()

  move(eye: XYZ, target: XYZ, anchor: XYZ, dt: number, jump: boolean, orbit: boolean) {
    if (jump) {
      this.position.copy(eye)
      this.aim.copy(target)
    } else {
      let decay = dt * FOLLOW_RATE
      if (orbit) {
        // Photo and fitting views turn around their chosen focus, even when panning vertically.
        this.position.sub(this.aim).add(target)
        this.aim.copy(target)
      } else {
        this.delta.subVectors(anchor, this.origin)
        this.position.add(this.delta)
        this.aim.add(this.delta)
        // Keep the eye on the surveyed camera path on tight turns at high replay rates.
        // Leave the normal 15/s spring unchanged up to 12 m/s.
        decay = Math.max(decay, this.delta.length() / 0.8)
      }
      const k = 1 - Math.exp(-decay)
      this.position.lerp(eye, k)
      this.aim.lerp(target, k)
    }
    this.origin.copy(anchor)
  }

  /** Keep the rear contact patch above the ride controls when a landmark
   * tilts the lens up. Widen the shot, without moving the eye through railings
   * or turning away from the top of a tower. No viewport readback is needed. */
  ridingFov(requested: number, along: Section, grade: number, aspect: number) {
    const { position, aim } = this
    const x = aim.x - position.x,
      y = aim.y - position.y,
      z = aim.z - position.z
    const horizontal = Math.sqrt(x * x + z * z)
    // The rear axle is 50.2 cm behind the rider origin. Include the small
    // part of the tyre behind the contact patch seen from a raised camera.
    const back = 0.56
    const rx = along.x - back * along.dx - position.x
    const rz = along.z - back * along.dz - position.z
    const ry = along.y - back * grade * 0.01 - position.y
    const depth = rx * x + ry * y + rz * z
    if (horizontal < 1e-5 || depth < 1e-5) return requested
    // Project the patch onto the orthogonal up and forward axes of the shot.
    const tangent = (y - (ry * (horizontal * horizontal + y * y)) / depth) / horizontal
    // The central pause control is 4.7% of the window width (app.css).
    // Leave room for its bottom inset and a gap, also on short laptop windows.
    const reserve = Math.min(0.205, Math.max(0.15, 0.065 + 0.047 * aspect))
    const lowerHalf = tangent / (1 - 2 * reserve)
    return Math.max(requested, (Math.atan(lowerHalf) * 360) / Math.PI)
  }
}
