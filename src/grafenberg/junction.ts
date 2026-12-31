import { ShapeUtils, Vector2, type Group, type Material } from 'three'
import { mix } from '../world/path'
import type { Field } from './field'
import { PathSurface, terrainProjector } from './paths'

// Geobasis NRW, nw_dop_rgb, EPSG:25832, (351868,5680639)–(351978,5680725).
// The northern continuation (351913,5680695)–(351963,5680785) starts
// at (270,-360) in the same 6 px/m grid. Local linearisation of
// the inverse projection at the image centre, in east/south scene metres.
const pixels = 6
function point(u: number, v: number) {
  const e = (u - 330) / pixels,
    s = (v - 258) / pixels
  return {
    x: 7515.12415 + 0.998177 * e + 0.02885 * s,
    z: -3141.53853 - 0.028894 * e + 0.999684 * s,
    y: 0,
  }
}

// One outline, including the two curved slip lanes. Follow the visible
// kerbs, tapering into the mapped roads under the eastern tree canopy.
// Widen the cycle path for the smoothed riding line. In the north, taper
// inside the left shoulder and bridge the gap to the parallel road.
const outline = [
  88, 293, 110, 281, 170, 251, 214, 236, 248, 222, 275, 205, 295, 191, 317, 164, 332, 137, 337, 107, 342,
  77, 350, 53, 364, 23, 390, -28, 416, -62, 425, -73, 430, -82, 434, -92, 445, -100, 454, -112, 465, -93,
  462, -63, 463, -27, 468, 0, 468, 34, 472, 57, 482, 76, 494, 89, 506, 99, 529, 113, 552, 119, 572, 119,
  608, 113, 621, 175, 530, 208, 489, 222, 463, 235, 454, 244, 450, 256, 452, 274, 465, 315, 480, 366,
  494, 416, 458, 427, 424, 401, 405, 347, 390, 320, 375, 302, 359, 289, 345, 287, 327, 301, 314, 309,
  292, 325, 270, 337, 196, 341, 108, 356,
]

// Keep the western refuge clear of the four-metre riding strip. Its
// northern nose takes the mapped signal post (399.5,134.8), between the
// two stop bars. Fan the median out again beyond the opposing stop bar.
const islands = [
  [363, 169, 385, 135, 393, 129, 401, 129, 403, 132, 403, 141, 385, 157, 380, 186, 362, 191],
  [421, 93, 430, 94, 431, 139, 423, 138, 417, 122],
  [460, 107, 488, 130, 501, 138, 502, 149, 463, 160],
  [303, 140, 316, 131, 334, 139, 319, 163, 305, 178, 296, 160],
  [316, 312, 333, 292, 346, 285, 358, 287, 373, 300, 341, 311],
  // The mapped footway joins diagonally at the tip of the grass verge.
  [
    425.5, -71, 432, -89, 437, -100, 444, -114, 451, -124, 456, -126, 462, -125, 464, -119, 451, -97,
    439, -83,
  ],
]

// Bend both western crossings around the smoothed left turn. Leave one
// dash gap between successive chords. The four others follow the DOP.
const crossings = [
  [300, 284, 314, 265],
  [315, 263, 325, 241],
  [325.6, 239, 331, 218],
  [331.4, 216, 334, 200],
  [333, 283, 345, 259],
  [345.8, 257, 353, 233],
  [353.5, 231, 359, 194],
  [335, 182, 337, 148],
  [360, 165, 361, 142],
  [386, 159, 454, 137],
  [383, 179, 459, 155],
  [368, 284, 433, 263],
  [384, 300, 446, 280],
  [479, 159, 491, 198],
  [501, 153, 511, 187],
  [484, 124, 502, 100],
  [505, 138, 523, 114],
]

export function knittkuhl(
  field: Field,
  root: Group,
  asphalt: Material,
  { paving, paint }: { paving: Material; paint: Material },
) {
  // Drape all layers on identical terrain triangles. Footways are 54 mm
  // above the bed, the riding strip 90 mm. Keep paint over both surfaces.
  const project = terrainProjector(field)
  const road = new PathSurface(4, 0.085)
  const stone = new PathSurface(3, 0.113)
  const white = new PathSurface(1, 0.1)
  function polygon(target: PathSurface, coords: number[]) {
    const points = []
    for (let i = 0; i < coords.length; i += 2) points.push(point(coords[i], coords[i + 1]))
    const ring = points.map((p) => new Vector2(p.x, p.z))
    for (const [a, b, c] of ShapeUtils.triangulateShape(ring, []))
      project([points[a], points[c], points[b]], target)
  }
  polygon(road, outline)
  for (const island of islands) polygon(stone, island)

  // Widths and dash lengths estimated from the orthophoto, in metres.
  function stripe([a, b, c, d]: number[], width: number, dash = 0) {
    const length = Math.hypot(c - a, d - b)
    const r = (width * pixels) / 2 / length
    const u = (b - d) * r,
      v = (c - a) * r
    const n = dash ? Math.max(1, Math.round((length / (dash * pixels) + 1) / 2)) : 1
    for (let i = 0; i < n; i++) {
      const t = (2 * i) / (2 * n - 1),
        end = (2 * i + 1) / (2 * n - 1)
      const x = mix(a, c, t),
        y = mix(b, d, t),
        p = mix(a, c, end),
        q = mix(b, d, end)
      project(
        [point(x + u, y + v), point(p + u, q + v), point(p - u, q - v), point(x - u, y - v)],
        white,
      )
    }
  }
  for (const line of crossings) stripe(line, 0.2, 0.38)
  // Stop bars on the two slip lanes and three other approaches.
  for (const line of [
    [362, 138, 377, 146],
    [404, 134, 422, 137],
    [519, 145, 531, 117],
    [510, 151, 519, 182],
    [418, 298, 443, 291],
  ])
    stripe(line, 0.48)
  // Through lanes, turn pockets, bus lane and the start of the eastern hatch.
  for (const line of [
    [111, 283, 175, 264],
    [175, 264, 231, 235],
    [231, 235, 257, 219],
    [113, 307, 292, 253],
    [291, 253, 297, 271],
    [292, 253, 323, 244],
    [297, 271, 313, 266],
    [282, 235, 316, 205],
    [316, 205, 332, 200],
    [363, 233, 379, 228],
    [361, 253, 379, 247],
    [368, 209, 379, 206],
    [379, 206, 382, 188],
    [461, 158, 462, 181],
    [462, 181, 483, 175],
    [386, 133, 400, 99],
    [421, 90, 439, 3],
    [430, 93, 441, 4],
    [418, 298, 450, 409],
    [435, 294, 444, 324],
    [519, 145, 560, 150],
    [560, 150, 606, 138],
    [513, 187, 611, 158],
    [112, 346, 288, 294],
  ])
    stripe(line, 0.13)
  stripe([282, 235, 329, 221], 0.25)
  for (const line of [
    [182, 262, 272, 236],
    [389, 203, 453, 183],
    [359, 274, 420, 254],
  ])
    stripe(line, 0.25, 1.5)
  for (const line of [
    [108, 330, 291, 274],
    [397, 222, 459, 202],
    [397, 242, 443, 228],
    [459, 99, 466, 17],
    [447, 331, 468, 404],
    [402, 94, 415, 12],
  ])
    stripe(line, 0.13, 3)
  for (const line of [
    [521, 185, 550, 192],
    [541, 179, 571, 186],
    [562, 173, 592, 180],
  ])
    stripe(line, 0.45)

  // The elongated BUS on the west arm reads towards the west. Trace
  // the original strokes, sliding the pocket west along the lane to
  // leave the cycle crossing clear.
  for (const stroke of [
    [326, 217.3, 343, 212.1, 342.5, 210.6, 341.3, 210.3, 335.5, 212.2, 334.3, 213.6, 334.7, 214.7],
    [334.3, 213.6, 333.4, 212.9, 327, 215, 325.9, 216.2, 326, 217.3],
    [325.2, 213.2, 340.8, 208.3, 341.6, 207.3, 341.2, 206.4, 339.8, 206.3, 324.5, 211],
    [
      328, 205, 325, 206, 323.7, 207.2, 324, 208.2, 326, 208.2, 337.8, 202.1, 340, 202.4, 340.3, 203.5,
      339.2, 204.2, 336, 205.2,
    ],
  ]) {
    const shifted = stroke.map((p, i) => p + (i % 2 ? 5 : -16))
    for (let i = 2; i < shifted.length; i += 2) stripe(shifted.slice(i - 2, i + 2), 0.14)
  }
  // Left-turn arrow on the southern approach.
  stripe([443.5, 354, 440, 339], 0.2)
  polygon(
    white,
    [440.7, 340, 436.7, 335, 438.4, 335.6, 434.6, 326, 435, 337.9, 436.1, 336.1, 439.6, 340.6],
  )
  return [
    road.build(root, asphalt, 'Knittkuhler Straße · Asphalt')!,
    stone.build(root, paving, 'Knittkuhler Straße · Inseln')!,
    white.build(root, paint, 'Knittkuhler Straße · Markierungen')!,
  ]
}
