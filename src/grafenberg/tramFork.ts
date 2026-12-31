import type { PathSurface, terrainProjector } from './paths'

// Geobasis NRW, nw_dop_rgb, EPSG:25832, (349370,5678770)–(349500,5678860).
// The OSM lane ribbons leave holes between the through tracks and the
// turn into Benderstraße. Opposite kerbs in the 1300 × 900 DOP, tapering
// into the mapped lanes under the trees to the west and south.
const rows = [
  [425, 146, 542, 104],
  [466, 229, 605, 151],
  [469, 255, 678, 206],
  [461, 289, 711, 275],
  [439, 310, 875, 310],
  [382, 322, 888, 335],
  [389, 432, 933, 417],
  [489, 443, 909, 441],
  [559, 474, 895, 470],
  [628, 511, 904, 509],
  [699, 551, 943, 587],
  [802, 617, 987, 653],
  [897, 681, 955, 689],
]

// Linearised inverse projection at the image centre in scene metres.
function point(u: number, v: number) {
  const east = (u - 650) / 10,
    south = (v - 450) / 10
  return {
    x: 5086.44594 + 0.997777 * east + 0.029305 * south,
    z: -1202.67759 - 0.029361 * east + 0.999665 * south,
    y: 0,
  }
}

export function tramFork(project: ReturnType<typeof terrainProjector>, bed: PathSurface) {
  // On the falling western arm the rail chords dip below the usual 58 mm
  // bed. Stay 4 mm below the 42 mm side streets, sharing their terrain mesh.
  const surface: Pick<PathSurface, 'add'> = {
    add(face) {
      bed.add(face.map((p) => ({ ...p, y: p.y - 0.02 })))
    },
  }
  for (let i = 1; i < rows.length; i++) {
    const [a, b, c, d] = rows[i - 1]
    const [e, f, g, h] = rows[i]
    project([point(a, b), point(e, f), point(g, h), point(c, d)], surface)
  }
  // The infrared photo separates the narrow grass island north of the
  // rails from the paved crossing and the eastern approach.
  project([point(711, 275), point(875, 310), point(801, 256), point(770, 259)], surface)
  project([point(711, 275), point(770, 259), point(766, 255), point(742, 252)], surface)
  project([point(801, 256), point(875, 310), point(864, 245), point(798, 249)], surface)
  project([point(888, 335), point(933, 417), point(976, 394), point(949, 321)], surface)
}
