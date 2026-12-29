import { Group, type Object3D } from 'three'
import { hood } from './bicycle'
import type { Finishes } from './finishes'
import { Surface, X, Z, tint, v } from './geometry'
import type { RiderStyle } from './index'
import { ink, white } from './kit'

const hoodWrist = (side: number) => hood(side).add(v(0, 0.022, 0.083))
// In the grip frame (+Y along the bottle). The fingers keep their positions
// while the wrist straightens between the low and raised grips.
export const bottleWrist = v(0.014, 0.188, 0.104)
export const raisedWrist = v(0.014, 0.144, 0.113)

function shape(side: number, style: RiderStyle, grip: 'hood' | 'open' | 'bottle' | 'raised') {
  const hand = new Surface(),
    fingers = new Surface()
  const glove = style.gloves ?? ink
  const pads = style.gloves ? tint(glove, 0.54) : 0x14161f
  const seam = tint(glove, 1.66)
  const skin = style.skin
  const nail = tint(skin, 0.92).lerp(tint(0xffc9bc, 0.85), 0.19)
  // Millimetres relative to the brake hood (p) or the base of the bottle (g).
  // Convert every pose to the same wrist-local topology before blending.
  const raised = grip === 'raised'
  const p = (x: number, y: number, z: number) => {
    const point = v(x * side, y - 22, z - 83).multiplyScalar(0.001)
    if (raised) point.applyAxisAngle(X, 0.66)
    return point
  }
  const g = (x: number, y: number, z: number) =>
    v(x, y, z)
      .multiplyScalar(0.001)
      .sub(raised ? raisedWrist : bottleWrist)
  const wrap = grip !== 'hood'
  const open = grip === 'open' ? 1 : 0

  // Palm and folded wrist binding. The padded heel of the hand sits behind
  // the rubber hood, the thumb opposes the index finger on its inside.
  hand.tube(
    raised
      ? [g(13, 143, 119), g(16, 144, 95), g(22, 144, 75), g(30, 143, 58), g(37, 143, 44), g(42, 143, 31)]
      : wrap
        ? [
            g(13, 191, 110),
            g(16, 181, 91),
            g(22, 169, 74),
            g(30, 157, 58),
            g(37, 149, 44),
            g(42, 143, 31),
          ]
        : [p(0, 23, 89), p(0, 16, 68), p(1, 6, 45), p(2, -4, 23), p(4, -11, 6), p(5, -16, -11)],
    wrap ? [0.031, 0.032, 0.03, 0.027, 0.021, 0.017] : [0.031, 0.032, 0.033, 0.035, 0.034, 0.028],
    (a, j) => (j === 5 || Math.sin(a) < -0.58 ? pads : glove),
    18,
    wrap ? [1.06, 1.12, 1.28, 1.47, 1.82, 2.19] : 1.12,
    X,
    0.81,
  )
  hand.tube(
    [p(0, 27, 98), p(0, 26, 95), p(0, 22, 82), p(0, 21, 79)],
    [0.031, 0.033, 0.0335, 0.032],
    (_, j) => (j === 1 ? seam : pads),
    18,
    1.05,
    X,
    0.85,
  )
  hand.tube(
    wrap
      ? [
          g(-3, raised ? 156 : 174, 76),
          g(-23, raised ? 159 : 169, 53),
          g(-37 - open * 5, 163, 32),
          g(-43 - open * 8, 157, 13),
        ]
      : [p(-18, 1, 39), p(-28, -7, 22), p(-31, -14, 2), p(-29, -18, -12)],
    [0.018, 0.017, 0.015, 0.0135],
    pads,
    12,
    1.05,
  )
  fingers.tube(
    wrap
      ? [
          g(-43 - open * 8, 158, 16),
          g(-44 - open * 10, 155, 8),
          g(-44 - open * 12, 154, 0),
          g(-42 - open * 13, 152, -10),
          g(-39 - open * 14, 151, -16),
        ]
      : [p(-29, -18, -9), p(-29, -20, -16), p(-27, -22, -25), p(-23, -24, -33), p(-20, -24, -36)],
    [0.012, 0.012, 0.011, 0.008, 0.003],
    (_, j) => tint(skin, j === 0 ? 0.52 : 1),
    12,
  )
  fingers.tube(
    wrap
      ? [g(-55 - open * 11, 155, 6), g(-54 - open * 12, 154, -1), g(-51 - open * 13, 152, -9)]
      : [p(-39, -21, -17), p(-38, -23, -24), p(-33, -24, -31)],
    [0.001, 0.0016, 0.001],
    nail,
    7,
    3.8,
    X,
  )

  for (let i = 0; i < 4; i++) {
    const x = 33 - i * 3.3,
      y = 2 - i * 17.9,
      reach = [51, 58, 60, 58][i]
    const radius = [1, 0.99, 0.94, 0.86][i]
    const knuckle = (dx: number, dy: number, z: number) => p(x + dx, y + dy, z)
    const curl = (dx: number, dy: number, dz: number) => knuckle(dx, dy, dz - reach)
    // Extend at the two finger joints to slip over the neck, then wrap
    // around its varying radius. The nails follow the distal phalanges.
    const r = [44, 43, 37, 41][i],
      h = 166 - 18.5 * i
    const finger = (angle: number, lift = 0, thickness = 0) => {
      const t = angle * (1 - 0.74 * open)
      const spread = open * (Math.max(0, angle) * 2.4 + 49 - r)
      const length = open * Math.max(0, angle) * 16
      return g(
        (r + thickness) * Math.cos(t) + spread,
        h + lift + open * (1.5 - i) * 3,
        -(r + thickness) * Math.sin(t) - length,
      )
    }
    hand.tube(
      wrap
        ? [
            g(32, h + 9 + 2.7 * i, 50),
            g(40, h + 5 + i, 35),
            finger(-0.49, 3),
            finger(-0.24, 2),
            finger(0),
            finger(0.22),
            finger(0.34),
            finger(0.41),
          ]
        : [
            knuckle(-14, 6, 32),
            knuckle(-5, 5, 17),
            knuckle(2, 3, 3),
            knuckle(3, 1, -9),
            curl(0, 0, 24),
            curl(-1, 0, 19),
            curl(-2, 0, 16),
            curl(-2.8, 0, 15),
          ],
      [0.012, 0.013, 0.012, 0.011, 0.0104, 0.0106, 0.0102, 0.0094].map((r) => r * radius),
      (_, j) => (j === 6 ? seam : j < 3 ? glove : pads),
      10,
    )
    // Taper into the curled second joint, then flatten under the nail.
    fingers.tube(
      wrap
        ? [0.34, 0.47, 0.65, 0.88, 1.08, 1.27, 1.45, 1.62, 1.77, 1.86].map((a) =>
            finger(a, -Math.sin(a * 2)),
          )
        : [
            curl(-2, 0, 18),
            curl(-3, 0, 13),
            curl(-6, -0.4, 6),
            curl(-11, -1, 1),
            curl(-17, -1, -1),
            curl(-22, -0.5, -1),
            curl(-27, 0.5, -0.4),
            curl(-33, 2, 2),
            curl(-37, 3, 6),
            curl(-39, 3, 8),
          ],
      [0.008, 0.0092, 0.009, 0.0094, 0.0084, 0.008, 0.0081, 0.0076, 0.0053, 0.002].map(
        (r) => r * radius,
      ),
      (a, j) => tint(skin, (j <= 1 ? 0.66 : j === 5 ? 0.81 : 1) * (0.95 + 0.065 * Math.sin(a))),
      10,
    )
    fingers.tube(
      wrap
        ? [1.32, 1.43, 1.54, 1.63].map((a) => finger(a, -Math.sin(a * 2), 7.75 * radius))
        : [
            curl(-24, 0.5, -7.95 * radius),
            curl(-28, 0.8, -7.47 * radius),
            curl(-32, 1.5, -5.7 * radius),
            curl(-35, 2.4, -2.9 * radius),
          ],
      [0.00055, 0.0012, 0.00115, 0.0005],
      nail,
      7,
      4.2,
      open ? X : Z,
    )
    hand.tube(
      wrap
        ? [finger(-0.46, 3, 11), finger(-0.32, 2, 11), finger(-0.16, 1, 10), finger(0, 0, 10)]
        : [knuckle(10, 3, 10), knuckle(14, 2, 3), knuckle(14, 2, -7), curl(10, 1, 27)],
      0.00093,
      seam,
      5,
    )
  }
  // Stitched rocker panel with the three transfers of the kit.
  hand.tube(
    raised
      ? [g(45, 143, 109), g(49, 139, 92), g(54, 135, 66), g(57, 135, 44)]
      : wrap
        ? [g(45, 180, 103), g(49, 169, 88), g(54, 151, 66), g(57, 140, 44)]
        : [p(28, 6, 75), p(32, -4, 59), p(34, -11, 39), p(36, -19, 20)],
    0.00125,
    seam,
    5,
  )
  for (let i = 0; i < 3; i++) {
    hand.tube(
      raised
        ? [g(48, 156 - i * 5, 94), g(51, 155 - i * 5, 80), g(53, 153 - i * 5, 68 + i * 2)]
        : wrap
          ? [g(48, 180 - i * 5, 92), g(51, 172 - i * 5, 80), g(53, 163 - i * 5, 68 + i * 2)]
          : [p(32, 13 - i * 5, 62), p(34, 12 - i * 5, 49), p(35, 7 - i * 5, 40 + i * 2)],
      0.00125,
      white,
      5,
    )
  }
  return { hand, fingers }
}

export function glove(parent: Group, side: number, style: RiderStyle, materials: Finishes) {
  const wrist = new Group()
  wrist.name = side > 0 ? 'Right wrist' : 'Left wrist'
  const rest = hoodWrist(side)
  wrist.position.copy(rest)
  parent.add(wrist)
  const grip = shape(side, style, 'hood')
  const glove = grip.hand.mesh(wrist, 'Glove and fingers', materials.knit)
  const fingertips = grip.fingers.mesh(wrist, 'Fingertips', materials.skin)
  if (side > 0) {
    for (const grip of ['open', 'bottle', 'raised'] as const) {
      const { hand, fingers } = shape(side, style, grip)
      hand.morphTarget(glove)
      fingers.morphTarget(fingertips)
    }
  }
  const pieces = [glove, fingertips]
  function curl(open: number, closed: number, raised = 0) {
    for (const mesh of pieces) {
      mesh.morphTargetInfluences![0] = open
      mesh.morphTargetInfluences![1] = closed - raised
      mesh.morphTargetInfluences![2] = raised
    }
  }
  /** Keep the palm on the brake hood as the handlebar turns. */
  function hold(bars: Object3D) {
    wrist.position.copy(rest).applyQuaternion(bars.quaternion).add(bars.position)
    wrist.quaternion.copy(bars.quaternion)
  }
  return { wrist, curl, hold }
}
