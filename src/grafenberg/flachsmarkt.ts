import type { Circuit } from '../world/course'
import { clamp } from '../world/path'
import type { PathSurface, terrainProjector } from './paths'

// Geobasis NRW, nw_dop_rgb, EPSG:25832, (350500,5678310)–(350640,5678410).
// Linearised inverse projection at the centre of the 1400 × 1000 image.
function point(u: number, v: number) {
  const east = (u - 700) / 10,
    south = (v - 500) / 10
  return {
    x: 6232.16448 + 0.997706 * east + 0.029078 * south,
    z: -781.02421 - 0.029135 * east + 0.999676 * south,
    y: 0,
  }
}

// The rails leave Benderstraße before the two refuges. Follow the curve
// down to the OSM grass track south of the crossing. The raised islands
// have their own kerbs. Each row joins a pair of opposite edges.
const turn = [
  [172, 222, 172, 285],
  [339, 219, 338, 320],
  [623, 231, 579, 393],
  [686, 240, 647, 414],
  [727, 249, 703, 435],
  [782, 265, 735, 459],
  [842, 272, 748, 493],
  [888, 263, 757, 542],
  [958, 250, 859, 539],
  [942, 360, 875, 548],
  [943, 403, 880, 570],
  [960, 456, 883, 596],
  [977, 530, 894, 619],
  [985, 599, 906, 635],
  [982, 705, 915, 705],
]
const crossing = [
  [859, 539, 757, 542],
  [875, 548, 738, 580],
  [880, 570, 722, 599],
  [883, 596, 712, 615],
  [894, 619, 700, 635],
  [906, 635, 692, 646],
  [776, 745, 674, 673],
  [750, 798, 638, 710],
]

// The paved corner follows the smoothed riding line where it cuts across
// the real kerb. Join both sides of Neusser Tor to the building fronts.
const paving = [
  [
    [523, 384, 523, 498],
    [579, 393, 575, 499],
    [648, 402, 646, 495],
    [703, 426, 654, 533],
    [755, 461, 657, 577],
    [763, 516, 658, 604],
    [765, 554, 643, 631],
    [742, 596, 626, 665],
    [683, 680, 626, 726],
  ],
  [
    [643, 631, 600, 625],
    [626, 665, 600, 681],
    [626, 726, 600, 694],
  ],
  [
    [906, 635, 864, 609],
    [923, 705, 804, 701],
    [923, 723, 790, 723],
  ],
  // Keep both mapped tree pits open beside the crossing.
  [
    [884, 723, 790, 723],
    [884, 743, 775, 746],
    [884, 822, 744, 799],
    [884, 875, 836, 864],
  ],
  [
    [923, 723, 903, 723],
    [923, 822, 903, 822],
    [923, 892, 903, 884],
  ],
  [
    [903, 743, 884, 743],
    [903, 804, 884, 804],
  ],
  [
    [903, 822, 884, 822],
    [903, 884, 884, 875],
  ],
  [
    [1073, 268, 981, 260],
    [1049, 405, 943, 403],
    [1040, 474, 960, 456],
    [1111, 531, 977, 530],
    [1115, 689, 982, 599],
    [1031, 704, 979, 704],
    [1021, 775, 979, 775],
    [1029, 937, 979, 937],
  ],
  // North side of Benderstraße, around the mapped tree beds.
  [
    [254, 145, 254, 208],
    [271, 146, 271, 195],
    [335, 147, 335, 190],
  ],
  [
    [335, 147, 335, 229],
    [626, 151, 626, 234],
    [681, 152, 687, 240],
  ],
]

// The pale footway continues around the house into the shared waiting
// area (DOP and DUS005). Only tint the projected paving on the inside
// of the bend. Fade back to the ordinary setts before the crossing.
export function footwayTint(course: Circuit) {
  // Stop at the south end of the house, before the next approach.
  const north = point(523, 384).z
  const south = point(643, 631).z
  const bend = course.ride(9188, 3.8)
  const end = course.ride(9198, 3.8)
  return (x: number, z: number) => {
    if (z < north) return 1
    const right = (z - bend.z) * bend.dx - (x - bend.x) * bend.dz
    const remaining = (end.x - x) * end.dx + (end.z - z) * end.dz
    return 1 + 0.7 * clamp(Math.min(right - 0.8, remaining / 3, (south - z) / 2), 0, 1)
  }
}

export function flachsmarkt(
  project: ReturnType<typeof terrainProjector>,
  bed: PathSurface,
  stones: PathSurface,
) {
  function strip(rows: number[][], surface: Pick<PathSurface, 'add'>) {
    for (let i = 1; i < rows.length; i++) {
      const [a, b, c, d] = rows[i - 1]
      const [e, f, g, h] = rows[i]
      project([point(a, b), point(c, d), point(g, h), point(e, f)], surface)
    }
  }
  // The northern rail chords dip below 58 mm. Stay 4 mm below
  // the side streets and leave the mapped crossings visible.
  const surface: Pick<PathSurface, 'add'> = {
    add(face) {
      bed.add(face.map((p) => ({ ...p, y: p.y - 0.02 })))
    },
  }
  strip(turn, surface)
  strip(crossing, surface)
  for (const rows of paving) strip(rows, stones)
}
