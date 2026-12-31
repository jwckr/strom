import { cars } from './streets.json'

// Pillebach, Geobasis NRW DOP 350924/5678473. Approximate occupied bays
// inside the mapped lot, omitting those crossed by the model's aisles.
// Same units as streets.py: decimetres east/south and yaw in radians.
export const pillebach = [
  // West row, starting at the southern entrance.
  [65912, -8788, 1.73],
  [65906, -8812, -1.405],
  [65907, -8838, 1.7],
  [65906, -8865, 1.74],
  // Back-to-back row facing the central aisle.
  [65958, -8871, -1.38],
  [65945, -8925, -1.39],
  [65940, -8951, 1.73],
  [65936, -9000, -1.4],
  [65930, -9028, -1.39],
  [65921, -9082, 1.745],
  [65914, -9110, -1.39],
  [65909, -9141, 1.72],
  [65903, -9192, -1.39],
  [65891, -9221, -1.41],
  [65893, -9251, 1.75],
  [65890, -9278, -1.4],
  // Other side of the central aisle.
  [66078, -8866, 1.755],
  [66057, -8953, -1.415],
  [66053, -9008, 1.73],
  [65994, -9305, -1.4],
]

// Preserve the seeded choice of body and paint for the generated sites.
export const parkingSites = [...cars, ...pillebach]
