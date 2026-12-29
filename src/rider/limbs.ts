import { Bone, Color, Matrix4, Quaternion } from 'three'
import type { Group, MeshStandardMaterial, SkinnedMesh, Vector3 } from 'three'
import { Surface, X, Y, Z, section, smooth, tint, v } from './geometry'
import type { Paint } from './geometry'
import type { Finishes } from './finishes'
import { axle, crankLength, pedalWidth } from './bicycle'
import { sleeve } from './sleeve'
import { glove } from './glove'
import { shoe, soleHeight } from './shoe'
import { armScale, legScale } from './fit'
import { ink, white } from './kit'
import { shorts } from './shorts'
import { haltStages } from './halt'
import type { RiderStyle } from './index'

const bell = (distance: number, radius: number) => Math.exp(-((distance / radius) ** 2))
type Joint = { point: Vector3; rotation: Quaternion }
type Pose = [Joint, Joint, Joint]
type Profile = [distance: number, width: number, depth: number, back?: number, lateral?: number]
const basis = new Matrix4()
const right = v(),
  back = v(),
  direction = v()
function orient(bone: Joint, end: Vector3) {
  direction.copy(bone.point).sub(end).normalize()
  back.crossVectors(X, direction).normalize()
  right.crossVectors(direction, back)
  bone.rotation.setFromRotationMatrix(basis.makeBasis(right, direction, back))
}

/** Analytic two-link IK. The pole selects the knee or elbow side of the bend. */
function limb(a: number, b: number, pole: Vector3) {
  const pose = Array.from({ length: 3 }, () => ({ point: v(), rotation: new Quaternion() })) as Pose
  const delta = v(),
    offset = v()
  function solve(origin: Vector3, target: Vector3) {
    const [, proximal, distal] = pose
    proximal.point.copy(origin)
    delta.copy(target).sub(origin)
    const length = delta.length()
    delta.multiplyScalar(1 / length)
    const along = (a * a - b * b + length * length) / (2 * length)
    offset.copy(pole).addScaledVector(delta, -pole.dot(delta)).normalize()
    distal.point
      .copy(origin)
      .addScaledVector(delta, along)
      .addScaledVector(offset, Math.sqrt(Math.max(0, a * a - along * along)))
    orient(proximal, distal.point)
    orient(distal, target)
  }
  return { pose, solve }
}

/**
 * Sculpt in a bent rest pose. Blend the cross-section frames around the elbow or
 * patella and round the bone path with a short quadratic fillet before binding.
 */
function sculpt(
  surface: Surface,
  pose: Pose,
  length: number,
  side: number,
  style: RiderStyle,
  leg: boolean,
) {
  const [, a, b] = pose
  function form([d, w, h, z = 0, x = 0]: Profile, target = surface) {
    const scale = leg ? legScale(style, d) : armScale(style, d)
    const spread = leg ? 0.072 : 0.058
    const t = smooth(0.5 + (d - length) / (2 * spread))
    const q = a.rotation.clone().slerp(b.rotation, t)
    const bend = Math.max(0, spread - Math.abs(d - length)) ** 2 / (4 * spread)
    const before = v(0, Math.max(0, length - d) + bend, 0).applyQuaternion(a.rotation)
    const after = v(0, -Math.max(0, d - length) - bend, 0).applyQuaternion(b.rotation)
    const u = X.clone().applyQuaternion(q)
    const posterior = Z.clone().applyQuaternion(q)
    const p = b.point
      .clone()
      .add(before)
      .add(after)
      .addScaledVector(posterior, z)
      .addScaledVector(u, x * side)
    const ring = section(
      p,
      u.clone().multiplyScalar(w * scale),
      posterior.clone().multiplyScalar(h * Math.sqrt(scale)),
    )
    return (angle: number) => {
      const point = ring(angle)
      const outside = Math.cos(angle) * side
      const rear = Math.max(0, Math.sin(angle)),
        front = Math.max(0, -Math.sin(angle))
      const peak = (center: number, radius: number) => bell(d - center, radius)
      // Let the patella and the tip of the elbow follow the bisector. On
      // the inside, fold over a shorter span. Ordinary two-bone blending
      // collapses the cross section when the cranks pass top dead centre.
      const tip = leg ? front : rear
      const span = spread * (0.96 + 0.44 * tip - 0.2 * (leg ? rear : front))
      if (d < length / 2) target.skin(0, 1, smooth((d + (leg ? 0.008 : 0.022)) / (leg ? 0.18 : 0.103)))
      else if (leg && d > 0.53)
        target.skin(2, 4, smooth((d - 0.53) / 0.023) * peak(0.59 - 0.023 * outside, 0.054) * rear ** 2)
      else target.skin(3, d < length ? 1 : 2, smooth(Math.abs(d - length) / span))
      if (leg && d > 0.31 && d < 0.7) {
        const medial = Math.max(0, -outside)
        const quad = peak(0.37, 0.036) * medial * front
        const cap = peak(0.437, 0.028) * front ** 5
        const shin = peak(0.564, 0.105)
        const calf = peak(0.581 - 0.026 * outside, 0.055)
        const cleft = bell(outside - 0.055, 0.2)
        const tendon = peak(0.458, 0.046) * rear ** 2 * bell(Math.abs(outside) - 0.58, 0.22)
        point.addScaledVector(
          u,
          side *
            (-0.014 * quad +
              0.003 * outside * peak(0.421, 0.022) -
              0.002 * outside * peak(0.461, 0.013) +
              0.006 * outside * rear * calf +
              0.004 * front * peak(0.513, 0.043) * Math.max(0, outside)),
        )
        point.addScaledVector(
          posterior,
          -0.014 * quad -
            0.007 * cap +
            0.002 * front ** 3 * peak(0.469, 0.014) +
            rear ** 2 * (calf * (0.01 - 0.012 * cleft) - 0.006 * peak(0.439, 0.024)) +
            0.005 * tendon -
            0.005 * front ** 11 * shin +
            0.003 * front ** 2 * bell(outside - 0.32, 0.2) * shin,
        )
      } else if (!leg && d > 0.25) {
        const extensor = peak(0.377 + 0.025 * outside, 0.063)
        point.addScaledVector(
          posterior,
          0.0055 * rear ** 4 * peak(0.31, 0.021) -
            0.004 * front ** 2 * extensor +
            0.004 * front ** 3 * peak(0.304, 0.013) -
            0.002 * front * peak(0.518, 0.052) * bell(outside - 0.28, 0.16),
        )
        point.addScaledVector(
          u,
          side *
            (0.0035 * outside * peak(0.317, 0.022) +
              0.006 * outside * front * extensor -
              0.002 * outside * peak(0.477, 0.069) +
              0.0025 * outside * peak(0.54, 0.014)),
        )
      }
      return point
    }
  }
  function piece(profile: Profile[], color: Paint | ((a: number, j: number) => Paint), n = 20) {
    surface.loft(
      profile.map((p) => form(p)),
      color,
      n,
    )
  }
  function joint(skin: Surface, profile: Profile[], base: string) {
    // Hermite midpoints keep the joint silhouette smooth in profile.
    const dense: Profile[] = []
    for (let i = 0; i < profile.length; i++) {
      dense.push(profile[i])
      if (i < 1 || i >= profile.length - 2 || Math.abs(profile[i][0] - length) > (leg ? 0.212 : 0.122))
        continue
      const mid = Array.from(
        { length: 5 },
        (_, k) =>
          (9 * ((profile[i][k] ?? 0) + (profile[i + 1][k] ?? 0)) -
            (profile[i - 1][k] ?? 0) -
            (profile[i + 2][k] ?? 0)) /
          16,
      )
      dense.push(mid as Profile)
    }
    const rings = dense.map((p) => form(p, skin))
    const tone = new Color(base)
    skin.grid(
      leg ? 32 : 28,
      dense.length,
      (a, j) => rings[j](a),
      (a, j) => {
        const d = dense[j][0]
        const inside = Math.max(0, -side * Math.cos(a))
        const tip = (leg ? -1 : 1) * Math.sin(a)
        const flush = bell(d - length, leg ? 0.042 : 0.028)
        const crease = bell(d - length, 0.012) * Math.max(0, -tip) ** 3
        const rim = bell(d - (leg ? 0.326 : 0.25), 0.012)
        const end = bell(d - (leg ? 0.68 : 0.562), 0.016)
        const separation = leg
          ? 0.11 * bell(d - 0.585, 0.064) * bell(Math.cos(a), 0.19) * Math.max(0, -tip)
          : 0
        const warm = flush * (0.8 + 0.2 * tip)
        const shade = 1 - 0.27 * rim - 0.21 * end - 0.12 * inside ** 2 - 0.2 * crease - separation
        return new Color(
          tone.r * (1 + 0.07 * warm),
          tone.g * (1 - 0.15 * warm),
          tone.b * (1 - 0.09 * warm),
        ).multiplyScalar(shade)
      },
      true,
    )
  }
  function stripe(start: Profile, end: Profile, color: Paint) {
    surface.loft([form(start), form(end)], color, 20, false)
  }
  return { piece, stripe, form: (profile: Profile) => form(profile), joint }
}

function bind(
  surface: Surface,
  skin: Surface,
  parent: Group,
  name: string,
  pose: Pose,
  fabric: MeshStandardMaterial,
  materials: Finishes,
  leg = false,
) {
  const bones = Array.from({ length: leg ? 5 : 4 }, () => new Bone())
  function apply() {
    for (let i = 0; i < 3; i++) {
      bones[i].position.copy(pose[i].point)
      bones[i].quaternion.copy(pose[i].rotation)
    }
    const [, proximal, distal, hinge, calf] = bones
    hinge.position.copy(distal.position)
    hinge.quaternion.slerpQuaternions(proximal.quaternion, distal.quaternion, 0.5)
    if (calf) {
      calf.position.copy(distal.position)
      calf.quaternion.copy(distal.quaternion)
      const contraction = 0.06 * (1 - proximal.quaternion.angleTo(distal.quaternion) / 1.9)
      calf.scale.set(1 + 0.55 * contraction, 1, 1 + contraction)
    }
  }
  apply()
  const clothed = surface.mesh(parent, name, fabric, bones) as SkinnedMesh
  skin.mesh(parent, name + ' skin', materials.skin, clothed.skeleton)
  return apply
}

// Left foot flat on the road, beside the bottom bracket and turned out a little.
// The cleat and the heel tread share the load, so the toe points up slightly.
const planted = v(-0.255, 0, -0.065)
const plantedPitch = 0.072
const plantedYaw = 0.12
// From the saddle only the toes reach the road. The shoe tips over this point.
const tiptoe = -0.58
const saddled = haltStages(0)

export function leg(parent: Group, side: number, style: RiderStyle, hips: Group, materials: Finishes) {
  const scale = legScale(style)
  const foot = shoe(parent, side, materials, style.shoes)
  const pole = v(0, 0, -1)
  const { pose, solve } = limb(0.445, 0.433, pole)
  const ankle = v(),
    hip = v(),
    ground = v(),
    turn = new Quaternion()
  function position(phase: number, halt = saddled, roll = 0, trail = 0) {
    // Ankle plantarflexion peaks on the upstroke. The cleat stays on the spindle.
    foot.position.set(
      side * pedalWidth,
      axle.y - side * crankLength * Math.sin(phase),
      axle.z - side * crankLength * Math.cos(phase),
    )
    const pitch = -0.168 + side * (0.102 * Math.cos(phase) + 0.066 * Math.sin(phase))
    foot.rotation.set(pitch, 0, 0)
    pole.x = side * 0.049
    if (side > 0) {
      // Clear the top tube but keep the knee inside the handlebar drop
      // when the right crank points forward and up (about 315 degrees).
      const opening = 0.24 - 0.08 * Math.cos(phase + Math.PI / 4)
      pole.x += opening * halt.forward - 0.22 * halt.lower
      // With the bottle, drop the heel to keep the knee behind the reaching hand.
      foot.rotation.x -= (0.42 - 0.14 * Math.sin(phase)) * halt.forward
      foot.rotation.x += 0.28 * halt.perch
    } else if (halt.unclip > 0) {
      // Heel out to release the cleat, sideways clear of the pedal, down beside
      // the crank, then from the ball of the foot onto the heel. The road is
      // level in the root frame while the bike leans. Setting off, the foot
      // stays with the road and falls behind the bike.
      const { unclip, lift, aside, swing, roll: heel, free } = halt
      // Only open the knee as the empty pedal passes the loaded calf.
      // Once the crank is ready for take-off, settle back over the shoe.
      const besideCalf = 0.5 + 0.5 * Math.cos(phase - 2.13)
      // The calf only gets there late in the swing. Any earlier the leg is still
      // bent and the knee would flare out. Off the saddle, most of the opening
      // waits for the heel, when the leg is almost straight.
      const late = swing ** 12 * (1 - 0.6 * free * (1 - heel))
      pole.x -= 0.9 * late * besideCalf ** 2
      // The heel stays up while the foot is behind, or the leg would be too short.
      const loaded = -0.23 + (plantedPitch + 0.23) * Math.min(heel, 1 - smooth(trail / 0.1))
      const landing = tiptoe + (loaded - tiptoe) * free
      ground.copy(planted)
      ground.y = soleHeight(landing)
      ground.z += trail
      ground.applyAxisAngle(Z, -roll)
      // Keep the cleat centred to within 2 mm while engaged. Most of the
      // heel turn and lateral travel comes with the 14 mm lift.
      const release = 0.001 * unclip + 0.009 * lift
      const yaw = -0.01 * unclip - 0.11 * lift
      const x = foot.position.x - release
      foot.position.lerp(ground, swing)
      foot.position.x = x + (ground.x - x) * aside
      const clear = Math.sin(Math.PI * swing)
      foot.position.y += 0.05 * clear + 0.014 * lift * (1 - swing)
      foot.quaternion
        .setFromAxisAngle(Z, -roll * swing)
        .multiply(turn.setFromAxisAngle(Y, yaw * (1 - swing) + plantedYaw * swing))
        .multiply(turn.setFromAxisAngle(X, pitch + (landing - pitch) * swing))
    }
    ankle.set(0, 0.099, 0.116).applyQuaternion(foot.quaternion).add(foot.position)
    hip
      .set(side * 0.086 * scale, 0, 0)
      .applyQuaternion(hips.quaternion)
      .add(hips.position)
    pose[0].point.copy(hips.position)
    pose[0].rotation.copy(hips.quaternion)
    solve(hip, ankle)
  }
  position(side === 1 ? 0 : Math.PI)
  const fabric = new Surface()
  const { piece, stripe, form, joint } = sculpt(fabric, pose, 0.445, side, style, true)
  const skin = new Surface()
  const thigh: Profile[] = [
    [0.143, 0.081, 0.099, 0, 0.001],
    [0.183, 0.078, 0.094, -0.001, 0.002],
    [0.216, 0.075, 0.089, -0.002, 0.003],
    [0.246, 0.073, 0.084, -0.003, 0.003],
    [0.275, 0.069, 0.078, -0.004, 0.003],
    [0.29, 0.0665, 0.074, -0.004, 0.002],
    [0.292, 0.067, 0.075, -0.004, 0.002],
    [0.308, 0.0647, 0.072, -0.004, 0.002],
    [0.323, 0.0625, 0.0688, -0.003, 0.001],
    [0.326, 0.0618, 0.068, -0.003, 0.001],
    [0.326, 0.0605, 0.066, -0.003, 0.001],
  ]
  shorts(
    fabric,
    side,
    scale,
    hips.position,
    thigh.map((p) => form(p)),
    style.bib,
    style.athlete,
  )
  // Narrow printed strokes on the outer thigh, registered to the moving fabric.
  for (let i = 0; i < 3; i++) {
    const a = form([0.222 + i * 0.011, 0.0756 - i * 0.001, 0.089 - i * 0.002, -0.002, 0.003])
    const b = form([0.228 + i * 0.011, 0.075 - i * 0.001, 0.088 - i * 0.002, -0.002, 0.003])
    fabric.grid(
      4,
      2,
      (u, j) => (j ? b : a)((side > 0 ? 0 : Math.PI) + side * (u * 0.39 - 0.27 + 0.05 * j)),
      white,
      false,
      side < 0,
    )
  }
  joint(
    skin,
    [
      [0.315, 0.06, 0.066, -0.003],
      [0.327, 0.061, 0.067, -0.003],
      [0.344, 0.061, 0.066, -0.004],
      [0.366, 0.059, 0.063, -0.004, -0.001],
      [0.389, 0.055, 0.057, -0.005, -0.001],
      [0.406, 0.052, 0.055, -0.007],
      [0.423, 0.051, 0.054, -0.009],
      [0.439, 0.05, 0.054, -0.012],
      [0.455, 0.049, 0.053, -0.011],
      [0.474, 0.047, 0.051, -0.007],
      [0.493, 0.045, 0.049, -0.003],
      [0.515, 0.045, 0.05, 0.003],
      [0.537, 0.049, 0.055, 0.006],
      [0.56, 0.052, 0.059, 0.009, -0.002],
      [0.59, 0.054, 0.061, 0.011, -0.002],
      [0.615, 0.053, 0.06, 0.011, -0.002],
      [0.639, 0.05, 0.056, 0.011],
      [0.665, 0.046, 0.052, 0.011],
      [0.693, 0.041, 0.046, 0.01],
      [0.713, 0.038, 0.043, 0.01],
    ],
    style.skin,
  )
  const sock = style.socks ?? white
  const welt = style.socks ? tint(sock, 0.57) : 0xb7bac2
  const heel = style.socks ? tint(sock, 0.8) : 0xdbdce0
  piece(
    [
      [0.677, 0.045, 0.052, 0.011],
      [0.681, 0.045, 0.051, 0.011],
      [0.69, 0.043, 0.049, 0.011],
      [0.705, 0.041, 0.046, 0.01],
      [0.732, 0.037, 0.041, 0.009],
      [0.763, 0.033, 0.036, 0.007],
      [0.796, 0.03, 0.032, 0.006],
      [0.834, 0.029, 0.031, 0.004],
      [0.857, 0.031, 0.034, 0.002],
      [0.879, 0.032, 0.037, 0],
      [0.902, 0.029, 0.036, 0.001],
      [0.925, 0.025, 0.031, 0.004],
    ],
    (a, j) => {
      if (j === 0) return welt
      if (j > 8) return heel
      const front = Math.max(0, -Math.sin(a))
      return front > 0.75 && j > 3 ? tint(sock, 0.89) : sock
    },
    32,
  )
  stripe([0.681, 0.04535, 0.05135, 0.011], [0.683, 0.045, 0.051, 0.011], welt)
  stripe([0.688, 0.0444, 0.0507, 0.011], [0.694, 0.0437, 0.049, 0.011], ink)
  stripe([0.701, 0.0427, 0.0482, 0.01], [0.704, 0.0423, 0.0477, 0.01], ink)
  for (let i = 0; i < 3; i++) {
    const a = form([0.735 + i * 0.009, 0.0376 - i * 0.0012, 0.0416 - i * 0.0014, 0.009 - i * 0.0005])
    const b = form([0.74 + i * 0.009, 0.037 - i * 0.0012, 0.041 - i * 0.0014, 0.009 - i * 0.0005])
    fabric.grid(4, 2, (u, j) => (j ? b : a)(Math.PI / 2 + (u - 0.5) * (0.62 - i * 0.1) + 0.075 * j), ink)
  }
  const apply = bind(
    fabric,
    skin,
    parent,
    side > 0 ? 'Right leg' : 'Left leg',
    pose,
    materials.knit,
    materials,
    true,
  )
  function move(phase: number, halt = saddled, roll = 0, trail = 0) {
    position(phase, halt, roll, trail)
    apply()
  }
  // The symmetric binding pose uses the same raised knee on both sides.
  // Align both feet with their spindles before the very first render.
  move(0)
  return move
}

export function arm(
  parent: Group,
  side: number,
  style: RiderStyle,
  upper: Group,
  armhole: (side: number, angle: number) => Vector3,
  material: MeshStandardMaterial,
  materials: Finishes,
) {
  const scale = armScale(style)
  const pole = v(0.21 * side, -0.55, 1)
  const { pose, solve } = limb(0.306, 0.262, pole)
  const hand = glove(parent, side, style, materials)
  const wrist = hand.wrist.position
  const shoulder = v()
  const humerus = v(),
    forearm = v(),
    bend = new Quaternion()
  function position(flex = 0) {
    shoulder
      .set(side * 0.173 * scale, 0.497, 0.003)
      .applyQuaternion(upper.quaternion)
      .add(upper.position)
    pose[0].point.copy(upper.position)
    pose[0].rotation.copy(upper.quaternion)
    solve(shoulder, wrist)
    if (flex > 0) {
      // Transport the sleeve frame through the flexion plane. Projecting
      // both links on world X would flip the skin as the hand turns inwards.
      const [, upperArm, lowerArm] = pose
      humerus.subVectors(lowerArm.point, shoulder).normalize()
      forearm.subVectors(wrist, lowerArm.point).normalize()
      bend.setFromUnitVectors(humerus, forearm).multiply(upperArm.rotation)
      lowerArm.rotation.slerp(bend, flex)
    }
  }
  position()
  const fabric = new Surface()
  const { form, joint } = sculpt(fabric, pose, 0.306, side, style, false)
  sleeve(fabric, side, scale, armhole, {
    upper,
    form,
    axis: v(0, 1, 0).applyQuaternion(pose[1].rotation),
  })
  const skin = new Surface()
  joint(
    skin,
    [
      [0.24, 0.043, 0.046, 0.003],
      [0.253, 0.044, 0.046, 0.003],
      [0.271, 0.041, 0.043, 0.004],
      [0.291, 0.039, 0.042, 0.005],
      [0.308, 0.039, 0.042, 0.008],
      [0.327, 0.039, 0.041, 0.007],
      [0.346, 0.042, 0.044, 0.003],
      [0.369, 0.044, 0.046, 0.001],
      [0.392, 0.043, 0.045, 0],
      [0.418, 0.04, 0.043, -0.001],
      [0.449, 0.037, 0.039, -0.002],
      [0.483, 0.033, 0.034, -0.001],
      [0.518, 0.029, 0.03, 0],
      [0.545, 0.027, 0.028, 0],
      [0.558, 0.027, 0.027, 0],
      [0.571, 0.024, 0.024, 0],
      [0.583, 0.018, 0.018, 0],
    ],
    style.skin,
  )
  const apply = bind(
    fabric,
    skin,
    parent,
    side > 0 ? 'Right arm' : 'Left arm',
    pose,
    material,
    materials,
  )
  function move(flex = 0) {
    position(flex)
    apply()
  }
  return { move, hand, pole }
}
