// Measured centre and principal direction of the main pitch. The sprint
// straight is parallel to the forest road on the western side.
export const pitch = { x: 3884.93, y: 26.22, z: -3504.63, angle: 1.143 }
export const straight = 42.2
const cos = Math.cos(pitch.angle),
  sin = Math.sin(pitch.angle)

/** At 16 m resolution the wooded embankment spills onto the almost flat track.
 * Restore the surface level inside the oval, blending at the retaining edge. */
export function stadiumGround(x: number, z: number, y: number) {
  const dx = x - pitch.x,
    dz = z - pitch.z
  if (Math.abs(dx) > 95 || Math.abs(dz) > 110) return y
  const u = Math.abs(dx * cos - dz * sin),
    v = dx * sin + dz * cos
  const radius = Math.hypot(Math.max(0, u - straight), v)
  return y + (pitch.y - 0.09 - y) * Math.min(1, Math.max(0, (55 - radius) / 7))
}
