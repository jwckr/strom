import { grassyBank } from './knittkuhlBank'
import { approachCover } from '../wolfsaap/pastures'
import { bankCover } from './fahneburg'
import type { Field } from './field'

const spacing = 2 // roadside mesh, metres
const bankGrade = 0.15
const fineDivisions = 4 // 4 m inserts and the 2 m roadside mesh

// Gently sloping lawn east of Bergische Landstraße at 12.12 km. Estimated strip
// under the trees, Geobasis NRW DOP 350/5680 (7 April 2025). The road,
// parking bays and the cross path are outside it or on separate meshes.
function lawn(x: number, z: number) {
  const east = x - 6464,
    south = z + 2580
  const along = east * 0.5 - south * 0.866
  const across = east * 0.866 + south * 0.5
  return along >= -40 && along <= 65 && across >= 3 && across <= 24
}

/** Class 4 includes entire residential blocks and bright 16 m DOP samples.
 * Reject that paving estimate on banks. Test each side independently so a
 * crest or a ditch cannot cancel its opposite slope. Streets, paths, plots
 * and paved frontages have their own meshes above this ground layer. */
export function slopeCover({ grid, subdivisions, ground, dryBank }: Field) {
  return (x: number, z: number, y = ground(x, z)) => {
    const i = (x - grid.x) / grid.step,
      j = (z - grid.z) / grid.step
    let cover = ((grid.cells[Math.round(j)][Math.round(i)] % 10) + 10) % 10
    if (grassyBank(x, z)) return 1
    if (cover === 7 && dryBank(x, z, y)) cover = 6
    if (cover === 4 && subdivisions(Math.floor(i), Math.floor(j)) >= fineDivisions) {
      const dx = Math.max(Math.abs(ground(x - spacing, z) - y), Math.abs(ground(x + spacing, z) - y))
      const dz = Math.max(Math.abs(ground(x, z - spacing) - y), Math.abs(ground(x, z + spacing) - y))
      if (dx * dx + dz * dz > (spacing * bankGrade) ** 2 || lawn(x, z)) cover = 1
    }
    // Local DOP interpretations take precedence, including the three drives.
    return approachCover(x, z, bankCover(x, z, cover))
  }
}
