import { CubicBezierCurve3, Euler, Quaternion, type Group, type Mesh, type Object3D } from 'three'
import { nozzleHeight } from './bicycle'
import { X, Y, addPose, mix, smooth, tau, v } from './geometry'
import { bottleWrist, raisedWrist } from './glove'
import type { arm } from './limbs'

const ease = (t: number, start: number, end: number) => smooth((t - start) / (end - start))
const tilt = (t: number) => ease(t, 0.363, 0.443)

/** One envelope for reaching out and the slightly slower return to the cage. */
export function drinkProgress(phase: number) {
  return phase > 0 && phase < 1 ? Math.min(phase, (1 - phase) * 0.96) : 0
}

export function swallow(phase: number) {
  const t = (phase - 0.39) / 0.21
  return t > 0 && t < 1 ? ease(t, 0, 0.1) * (1 - ease(t, 0.9, 1)) * Math.sin(3 * tau * t - 1.2) : 0
}

const reachTurn = new Euler(-0.216, 0.35, -0.026)
const sittingTurn = new Euler(0.15, -0.167, 0)

/** Leave the waistband over the pelvis and spread the twist up the spine.
 * The armholes above 39 cm must follow the shoulders without any offset. */
export function drinkPosture(upper: Group, head: Group, shirt: Mesh) {
  for (const turn of [reachTurn, sittingTurn]) {
    const unturn = new Quaternion().setFromEuler(turn).invert()
    const positions = shirt.geometry.getAttribute('position').clone()
    const p = v(),
      correction = new Quaternion()
    for (let i = 0; i < positions.count; i++) {
      p.fromBufferAttribute(positions, i)
      correction.identity().slerp(unturn, 1 - ease(p.y, 0.165, 0.39))
      p.applyQuaternion(correction)
      positions.setXYZ(i, p.x, p.y, p.z)
    }
    addPose(shirt, positions)
  }
  const weights = shirt.morphTargetInfluences!
  return (t: number, sip: number) => {
    if (t === 0) {
      weights[0] = weights[1] = 0
      return
    }
    const dip = ease(t, 0.01, 0.119) * (1 - ease(t, 0.178, 0.326))
    const rise = ease(t, 0.22, 0.37)
    const tip = tilt(t)
    // Rotate about the spine to drop the right shoulder on pickup, then
    // advance the supporting shoulder as the rider sits up.
    weights[0] = dip
    weights[1] = rise
    upper.rotation.x += reachTurn.x * dip + sittingTurn.x * rise
    upper.rotation.y += reachTurn.y * dip + sittingTurn.y * rise
    upper.rotation.z += reachTurn.z * dip
    const glance = ease(t, 0, 0.083) * (1 - ease(t, 0.158, 0.274))
    head.rotation.x += -0.29 * glance + 0.309 * rise + 0.284 * tip + 0.022 * sip
    head.rotation.y -= 0.22 * glance + 0.478 * rise
    head.rotation.z -= 0.082 * glance + 0.074 * rise
  }
}

/**
 * Work entirely in the bike's local frame. The two endpoints are constraints:
 * the fixed down-tube socket and a point between the lips on the animated head.
 * The wrist flexes about the gripping fingers as the forearm rises.
 */
export function drinking(
  bottle: Mesh,
  head: Group,
  { hand, pole }: ReturnType<typeof arm>,
  bars: Object3D,
) {
  const base = bottle.position.clone()
  const docked = bottle.quaternion.clone()
  const axis = Y.clone().applyQuaternion(docked)
  const wrist = hand.wrist
  // The hood moves with the handlebar in a bend.
  const rest = v(),
    held = new Quaternion()
  const hoodPole = pole.clone()
  const down = v(1, -0.16, -0.586),
    raised = v(0.75, -1, 0.55)
  const gripHeight = 0.138
  // Just past the cage lip. Further along, the cap would meet the top tube.
  const draw = 0.101
  const initialPitch = Math.atan2(axis.z, axis.y)
  const withdrawn = 0.214,
    besideBars = 0.266,
    atLips = 0.382
  const exitTime = besideBars - withdrawn,
    liftTime = atLips - besideBars
  const side = v(0.22, 0.825, -0.306)
  const lift = new CubicBezierCurve3(side, v(0.35, 1.013, -0.308), v(0.252, 1.46, -0.456), v())
  // Match velocity on both sides of the join, accounting for segment duration.
  const exit = new CubicBezierCurve3(
    base.clone().addScaledVector(axis, draw + gripHeight),
    v(0.071, 0.732, -0.251),
    mix(side, lift.v1, -exitTime / liftTime),
    side,
  )
  const direction = v(),
    centre = v(),
    rotation = new Quaternion()
  const gripRoll = 1.285
  const twist = new Quaternion().setFromAxisAngle(Y, gripRoll)
  const grasp = new Quaternion()

  return (t: number, sip: number) => {
    hand.hold(bars)
    if (t === 0) {
      bottle.position.copy(base)
      bottle.quaternion.copy(docked)
      pole.copy(hoodPole)
      hand.curl(0, 0)
      return
    }

    rest.copy(wrist.position)
    held.copy(wrist.quaternion)
    const free = ease(t, 0, 0.023)
    const close = ease(t, 0.127, 0.156)
    const tip = tilt(t)
    // Start the elbow as the fingers loosen. A late start makes the arm snap
    // when the shoulders are rocking in a sprint.
    pole
      .copy(hoodPole)
      .lerp(down, ease(t, 0, 0.135))
      .lerp(raised, ease(t, 0.208, 0.308))
    // The glove morph and IK must blend the very same two wrist offsets.
    const flex = ease(t, 0.301, 0.367)
    hand.curl(free - close, close, flex)

    if (t <= withdrawn) {
      // Draw the base along the rail, between the down tube and the top tube.
      const reach = ease(t, 0.028, 0.143)
      bottle.position.copy(base).addScaledVector(axis, draw * ease(t, 0.157, withdrawn))
      bottle.quaternion.copy(docked)
      grasp.copy(bottle.quaternion).multiply(twist)
      wrist.quaternion.copy(held).slerp(grasp, ease(t, 0.03, 0.12))
      wrist.position
        .copy(bottleWrist)
        .applyQuaternion(grasp)
        .add(bottle.position)
        .lerp(rest, 1 - reach)
      // Lift over the end of the brake hood before folding down and in.
      const release = ease(t, 0.001, 0.039) * (1 - ease(t, 0.039, 0.114))
      wrist.position.x += 0.091 * Math.sin(Math.PI * reach)
      wrist.position.y += 0.086 * release + 0.009 * ease(t, 0.096, 0.127) * (1 - ease(t, 0.127, 0.143))
      wrist.position.z += 0.064 * release + 0.046 * ease(t, 0.022, 0.053) * (1 - ease(t, 0.088, 0.132))
      return
    }

    // Roll the grip only once the foot has cleared the lip. The first
    // curve goes sideways below the bars, the second up past the drops.
    const liftOff = ease(t, 0.221, 0.371)
    const yaw = -0.987 * ease(t, 0.277, 0.377)
    const pitch = initialPitch + (1.336 - initialPitch) * liftOff + 0.379 * tip + 0.064 * sip
    const roll = -0.946 * ease(t, 0.222, 0.29) + 0.303 * ease(t, 0.29, 0.36) - 0.112 * tip
    bottle.quaternion
      .setFromAxisAngle(Y, yaw)
      .multiply(rotation.setFromAxisAngle(X, pitch))
      .multiply(rotation.setFromAxisAngle(Y, roll))
    wrist.quaternion.copy(bottle.quaternion).multiply(twist)
    direction.copy(Y).applyQuaternion(bottle.quaternion)
    if (t < besideBars) {
      const u = (t - withdrawn) / exitTime
      exit.getPoint(u * u * (2 - u), centre)
    } else {
      lift.v3
        .set(0, -0.068, -0.095)
        .applyQuaternion(head.quaternion)
        .add(head.position)
        .addScaledVector(direction, gripHeight - nozzleHeight)
      const u = Math.min(1, (t - besideBars) / liftTime)
      lift.getPoint(u + u * u * (1 - u), centre)
    }
    bottle.position.copy(centre).addScaledVector(direction, -gripHeight)
    wrist.position
      .copy(bottleWrist)
      .lerp(raisedWrist, flex)
      .applyQuaternion(wrist.quaternion)
      .add(bottle.position)
  }
}
