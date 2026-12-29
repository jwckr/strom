import { Bone, Group, Skeleton } from 'three'
import type { Object3D, Vector3 } from 'three'
import { X, sides, v } from './geometry'
import type { Paint, Surface } from './geometry'

// The front end turns in the middle of the head tube, 73° to the road.
export const headTop = v(0, 0.828, -0.36),
  headBase = v(0, 0.69, -0.402)
export const frontAxle = v(0, 0.34, -0.502)
const axis = headTop.clone().sub(headBase).normalize()
/** Point on the steering axis, measured down from headBase. */
export const below = (d: number) => headBase.clone().addScaledVector(axis, -d)
export const headEnd = below(0.0073)
// Points forward, square to the axis.
const ahead = axis.clone().cross(X)

const black = 0x14161b,
  carbon = 0x30333a,
  alloy = 0xa2a8b1
export const frontHub = 0.047
export const frontRotor = -0.038

// The collar turns just below the end of the head tube, on top of the arch.
// Distance below headBase, half width, half depth.
const collar = [
  [0.0085, 0.0262, 0.038],
  [0.0125, 0.0262, 0.038],
  [0.0156, 0.0232, 0.0355],
]
// Both blades and the crown are one arch over the tyre. From the dropout to the middle:
// centre x, y, z, then half width and half depth. The narrow lower end leaves the rotor
// and the caliper their room.
const blade = [
  [0.0546, 0.34, -0.502, 0.0042, 0.0145],
  [0.0544, 0.372, -0.4945, 0.0055, 0.0172],
  [0.0534, 0.42, -0.4832, 0.0068, 0.0188],
  [0.0492, 0.505, -0.463, 0.0088, 0.0205],
  [0.0418, 0.61, -0.4305, 0.0108, 0.0238],
  [0.0365, 0.6485, -0.4165, 0.0108, 0.0262],
  [0.0277, 0.6695, -0.4085, 0.0082, 0.0305],
  [0.0165, 0.6771, -0.4059, 0.0046, 0.034],
  [0, 0.6783, -0.4055, 0.0036, 0.0345],
]
const dropout = [
  [0.0495, 0.0158],
  [0.0585, 0.0158],
  [0.0595, 0.0145],
]

/** The fixed frame and everything that turns with the handlebar. Both stay in the bike's
 * coordinates, so that one mesh per finish can hold them without another draw call. */
export function frontEnd(parent: Group) {
  const fixed = new Bone(),
    bars = new Bone()
  bars.name = 'Handlebar and fork'
  parent.add(fixed, bars)
  const skeleton = new Skeleton([fixed, bars])
  // The wheel turns in a frame that is upright on the steering axis, slightly behind it.
  const mount = new Group()
  const offset = frontAxle.clone().sub(headBase)
  const caster = Math.atan2(axis.z, axis.y),
    behind = -offset.dot(ahead)
  mount.name = 'Steering axis'
  mount.position.copy(headBase).addScaledVector(axis, offset.dot(axis))
  mount.rotation.x = caster
  parent.add(mount)
  mount.updateWorldMatrix(true, false)
  function steer(angle: number, wheel: Object3D) {
    bars.quaternion.setFromAxisAngle(axis, angle)
    bars.position.copy(headBase).applyQuaternion(bars.quaternion).negate().add(headBase)
    wheel.position.set(behind * Math.sin(angle), 0, behind * Math.cos(angle))
  }
  return { bars, skeleton, mount, caster, steer }
}

/** Choose what the next parts of a surface follow. */
export const follow = (bars: boolean, ...surfaces: Surface[]) => {
  for (const surface of surfaces) surface.skin(bars ? 1 : 0, bars ? 0 : 1, 0)
}

export function fork(
  enamel: Surface,
  parts: Surface,
  fittings: Surface,
  paint: (angle: number) => Paint,
) {
  // A dark seal closes the joint between the head tube and the crown.
  fittings.tube([below(0.006), below(0.01)], 0.0238, black, 16, 1.46, X, 0.74)
  enamel.tube(
    collar.map(([d]) => below(d)),
    collar.map((p) => p[1]),
    paint,
    16,
    collar.map((p) => p[2] / p[1]),
    X,
    0.74,
  )
  const arch = [...blade.map(([x, ...p]) => [-x, ...p]), ...blade.slice(0, -1).reverse()]
  enamel.tube(
    arch.map(([x, y, z]) => v(x, y, z)),
    arch.map((p) => p[3]),
    paint,
    12,
    arch.map((p) => p[4] / p[3]),
    X,
    0.78,
  )
  for (const s of sides) {
    const at = (x: number) => frontAxle.clone().addScaledVector(X, s * x)
    enamel.tube(
      dropout.map(([x]) => at(x)),
      dropout.map((p) => p[1]),
      paint,
      16,
    )
    // The hub turns beside this end of the axle.
    parts.line(at(frontHub + 0.0005), at(0.061), 0.012, black, 16)
    fittings.line(at(0.061), at(0.062), 0.008, alloy, 14)
    fittings.line(at(0.062), at(0.063), 0.0043, black, 6)
  }
  caliper(parts, fittings)
}

/** Two halves and pads astride the rotor behind the left blade. A foot on the back of the
 * blade carries the outer half. Both bolts pass through the blade from its front. */
function caliper(parts: Surface, fittings: Surface) {
  // Rows of x, distance from the axle and angle from the top to the back.
  const arc = (rows: number[][]) =>
    rows.map(([x, r, a]) => v(x, frontAxle.y + r * Math.cos(a), frontAxle.z + r * Math.sin(a)))
  const body = [0.66, 0.96, 1.26]
  const half = (s: number) => body.map((a) => [frontRotor + s * 0.0078, 0.071, a])
  parts.tube(arc(half(1)), 0.0045, carbon, 10, 2.7, X, 0.65)
  parts.tube(
    arc([[-0.0528, 0.083, 0.44], [-0.0498, 0.0765, 0.55], ...half(-1)]),
    0.0045,
    carbon,
    10,
    [2.9, 2.8, 2.7, 2.7, 2.7],
    X,
    0.65,
  )
  parts.tube(arc(body.map((a) => [frontRotor, 0.0845, a])), 0.0115, carbon, 10, 0.36, X, 0.65)
  for (const s of sides) {
    parts.tube(
      arc([0.76, 1.16].map((a) => [frontRotor + s * 0.0027, 0.0725, a])),
      0.0012,
      black,
      6,
      4,
      X,
      0.65,
    )
  }
  const [low, high] = [blade[2], blade[3]].map(([x, y, z]) => v(-x, y, z))
  const up = high.clone().sub(low).normalize(),
    out = X.clone().cross(up)
  const at = (t: number, d: number): Vector3 =>
    low.clone().addScaledVector(up, t).addScaledVector(out, d)
  parts.tube(
    [at(-0.02, 0.0205), at(-0.015, 0.0212), at(0.024, 0.0222), at(0.029, 0.0222)],
    [0.0042, 0.0062, 0.0062, 0.0042],
    carbon,
    10,
    0.8,
    X,
    0.65,
  )
  for (const t of [-0.009, 0.018]) fittings.line(at(t, -0.02), at(t, 0.0228), 0.0034, alloy, 6)
}
