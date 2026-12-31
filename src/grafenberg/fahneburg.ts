// The straight rise between the car park and the forest. Coordinates are
// projected onto the local course tangent at 5,250 m, in scene metres.
export const apronStart = 5148
export const apronEnd = 5400
const gardenEdge = 8.5

export function bankCover(x: number, z: number, cover: number) {
  if (x < 3770 || x > 4090 || z < -2520 || z > -2360) return cover
  const dx = x - 3930.8,
    dz = z + 2438.51
  const station = 5250 + dx * 0.95348 - dz * 0.30147
  const side = dx * 0.30147 + dz * 0.95348
  // The mapped footpath has its own mesh. In the April DOP the bank
  // between the path and the road is open, with woodland above it.
  if (station >= 5100 && station < apronEnd && side < -4 && side > -26) {
    if (station > 5137 && station < 5170 && side < -8) return cover
    return side < -13 ? 6 : 1
  }
  if (station < apronStart || station > apronEnd || side < 3 || side > 24) return cover
  if (side < gardenEdge) return 4
  // Driveways through the planted strip, estimated from the orthophoto.
  if (
    (station > 5162 && station < 5173) ||
    (station > 5276 && station < 5284) ||
    (station > 5335 && station < 5342)
  )
    return 4
  return side > 13 ? 6 : 1
}
// Low foliage visible in the DOP. Rounded DOM1 minus DGM1 samples, capped
// at 2.4 m where the canopy overlaps the garden. Individual shrubs estimated.
export const shrubs = [
  [3862.4, -2403.1, 1.7],
  [3894.0, -2415.8, 2.3],
  [3896.0, -2416.0, 1.0],
  [3898.2, -2415.6, 1.0],
  [3904.6, -2415.5, 1.6],
  [3906.5, -2416.1, 2.4],
  [3908.5, -2416.3, 2.1],
  [3910.3, -2417.3, 2.0],
  [3912.2, -2417.9, 2.0],
  [3913.8, -2419.5, 1.2],
  [3914.9, -2422.5, 1.3],
  [3916.8, -2423.1, 1.8],
  [3930.0, -2427.8, 1.7],
  [3936.0, -2428.6, 2.2],
  [3941.9, -2429.9, 2.4],
  [3943.5, -2431.5, 2.4],
  [3949.0, -2433.8, 2.0],
  [3956.7, -2436.2, 2.4],
  [3962.4, -2438.0, 2.0],
  [3972.0, -2440.5, 2.1],
  [3977.9, -2441.8, 1.3],
  [3998.7, -2448.9, 2.2],
  [4034.7, -2460.8, 1.2],
]
