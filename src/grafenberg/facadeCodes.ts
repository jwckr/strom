// Reserved values in the signed 16-bit storey count. Each shader uses a
// closed interval. Keep these groups ordered and their ranges disjoint.
export const facadeCodes = {
  eaves: { front: 32743, side: 32744, longWall: 32745, gable: 32746 },
  zooCorner: { kind: 32747 },
  zooWalls: { gable: 32748, ribbon: 32749, oriel: 32750 },
  annex: { kind: 32751 },
  cornerDormers: {
    panels: 32752,
    atticPair: 32753,
    endWall: 32754,
    upperRow: 32755,
    pointed: 32756,
    shaded: 32757,
  },
  porches: {
    bands: 32758,
    highWindow: 32759,
    highTransom: 32760,
    leftWindow: 32761,
    rightWindow: 32762,
    side: 32763,
    gable: 32764,
    obscured: 32765,
  },
  dormer: { glass: 32766, flashing: 32767 },
} as const
