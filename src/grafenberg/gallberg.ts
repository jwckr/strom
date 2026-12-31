import type { Plant } from '../trees'
import type { Field } from './field'
import { surface } from './groundContact'

// Bergische Landstraße at Aprather Straße. Geobasis NRW, DOP RGB/CIR
// 7 April 2025, tile 350/5679. Scene metres east, south, height.
// Sample DOM1 minus DGM1 (2022) at the estimated stem within each crown.
// Keep these infill sites out of the neighbourhood count for closed stands.
const crowns = [
  // Approach from the east
  [6455.8, -2015.6, 7.7],
  [6449.4, -2019.9, 4.5],
  [6442.8, -2023.2, 4.9],
  [6434.6, -2028.1, 6.0],
  // Between the junction and the drive beyond the shelter
  [6420.6, -2037.5, 4.9],
  [6421.2, -2043.0, 6.0],
  [6414.8, -2037.8, 5.3],
  [6407.5, -2043.3, 7.3],
  [6397.3, -2044.5, 6.2],
  [6389.7, -2047.4, 9.5],
  [6385.4, -2050.5, 11.1],
  [6374.0, -2052.8, 9.5],
  // Across the carriageway, behind the footpath
  [6446.4, -1993.3, 7.0],
  [6417.6, -2010.7, 7.4],
  [6411.3, -2013.3, 8.4],
  [6401.4, -2014.7, 13.2],
  [6384.0, -2024.6, 14.1],
]

// The canopy masks the lower growth. These are estimated clumps along
// the visible green edges, with a gap for the shelter and its approaches.
const hedges = [
  // Eastern garden, turning into Aprather Straße
  [6460.6, -2012.2, 1.3],
  [6459.1, -2013.2, 1.6],
  [6457.1, -2014.4, 1.5],
  [6455.2, -2015.9, 1.35],
  [6453.4, -2017.4, 1.9],
  [6451.2, -2018.8, 1.5],
  [6449.7, -2019.7, 1.85],
  [6448.1, -2020.1, 1.4],
  [6445.6, -2021.4, 1.55],
  [6444.2, -2022.1, 1.45],
  [6441.5, -2024.5, 1.95],
  [6440.2, -2025.2, 1.9],
  [6437.2, -2027.4, 1.3],
  [6435.2, -2028.6, 1.45],
  [6433.0, -2030.7, 1.5],
  [6432.7, -2033.1, 2],
  // Western garden, interrupted at the stop
  [6421.8, -2035.3, 1.2],
  [6420.3, -2036.1, 1.65],
  [6418.2, -2036.8, 1.4],
  [6416.3, -2037.7, 1.75],
  [6414.6, -2038.1, 1.65],
  [6412.8, -2038.4, 1.35],
  [6411.4, -2039.4, 1.65],
  [6409.6, -2040.3, 1.8],
  [6407.5, -2040.8, 1.6],
  [6405.3, -2041.5, 1.5],
  [6404.3, -2045.0, 1.2],
  [6397.6, -2045.1, 1.4],
  [6396.1, -2045.0, 1.5],
  [6394.5, -2045.5, 1.45],
  [6392.6, -2045.8, 1.2],
  [6390.9, -2047.1, 1.65],
  [6388.4, -2047.9, 1.45],
  [6386.6, -2048.5, 1.65],
  [6384.4, -2049.5, 1.85],
  // Return along the southern courtyard
  [6420.0, -2006.8, 1.15],
  [6419.5, -2008.3, 1.35],
  [6418.7, -2009.8, 1.3],
  [6416.4, -2010.3, 1.25],
  [6414.6, -2010.9, 1.35],
  [6413.1, -2011.5, 1.1],
  [6411.6, -2012.5, 1.2],
  [6409.8, -2013.4, 1.25],
  [6408.2, -2013.6, 1.4],
  [6406.5, -2014.5, 1.2],
  [6404.3, -2014.8, 1.45],
  [6402.7, -2014.8, 1.3],
]

export function gallberg(ground: Field['ground']): Plant[] {
  const land = surface({ ground })
  const plants: Plant[] = []
  function add(sites: number[][], kind: Plant['kind']) {
    for (const [x, z, height] of sites) {
      const { y, dx, dz } = land(x, z)
      // Allow for the spread of the root ring on the downhill side.
      const radius = height * (kind === 'bush' ? 0.12 : 0.05)
      plants.push({ x, z, height, kind, y: y - 0.08 - radius * Math.hypot(dx, dz) })
    }
  }
  add(crowns, 'plane')
  add(hedges, 'bush')
  return plants
}
