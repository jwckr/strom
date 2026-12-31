import type { Group, Material } from 'three'
import { PathSurface, type terrainProjector } from './paths'
import { plotTriangles } from './pathsLawns'

// Uncut OSM traffic islands and NRW DOP RGB kerbs, 10 px/m, EPSG:25832.
// Transform the three local grids into scene decimetres for plotTriangles.
// The common linear part differs by less than 2 cm across these windows.
function grid(x: number, z: number) {
  return (pixels: number[]) => {
    const points = []
    for (let i = 0; i < pixels.length; i += 2) {
      const u = pixels[i],
        v = pixels[i + 1]
      points.push(10 * x + 0.99777 * u + 0.0296 * v, 10 * z - 0.02965 * u + 0.99965 * v)
    }
    return points
  }
}

const river = grid(3137.19, -1435.1) // 347490,5679105
const avenue = grid(3619.624, -994.216) // 347960,5678650
const stop = grid(3933.55, -1353.72) // 348285,5679000

const islands = [
  // Vautierstraße / Otto-Petersen-Straße, ways 1571900625 and 1571900628.
  river([
    381, 315, 398, 331, 416, 346, 434, 367, 443, 374, 449, 372, 453, 366, 445, 346, 436, 322, 427, 297,
    418, 270, 413, 267, 319, 252, 313, 252, 309, 257, 311, 260, 319, 267, 355, 290,
  ]),
  river([
    505, 312, 515, 338, 525, 363, 533, 381, 538, 383, 543, 383, 546, 378, 550, 367, 559, 347, 569, 327,
    585, 307, 604, 291, 576, 287, 553, 285, 529, 282, 510, 280, 502, 282, 499, 286, 498, 292,
  ]),
  // Grafenberger Allee, ways 1241184647 and 1241184642.
  avenue([
    236, 556, 259, 572, 292, 596, 296, 599, 316, 604, 331, 597, 388, 535, 387, 522, 369, 506, 341, 479,
    324, 464,
  ]),
  avenue([
    623, 407, 631, 405, 637, 409, 638, 417, 622, 459, 601, 494, 583, 524, 572, 531, 559, 528, 552, 517,
    553, 506, 573, 477, 595, 444,
  ]),
  // Staufenplatz, ways 1274402667, 1274402669 and 1274371874.
  stop([372, 657, 434, 606, 474, 578, 488, 569, 476, 551, 463, 558, 421, 586, 410, 595, 358, 640]),
  stop([421, 692, 467, 663, 508, 638, 523, 632, 534, 655, 522, 662, 478, 687, 436, 714, 429, 703]),
  stop([
    556, 417, 516, 408, 478, 399, 474, 396, 471, 393, 470, 388, 472, 384, 475, 380, 480, 379, 485, 379,
    516, 383, 538, 384, 561, 385, 587, 385, 591, 386, 594, 388, 595, 391, 595, 394, 594, 396, 592, 399,
  ]),
]

// streets.py clips plots at 4.8 m from the route. Two tips can belong
// to one refuge. Match surviving OSM vertices, allowing for dm rounding.
export function crossingIsland(points: number[]) {
  return islands.some((ring) => {
    for (let i = 0; i < points.length; i += 2)
      for (let j = 0; j < ring.length; j += 2)
        if (Math.hypot(points[i] - ring[j], points[i + 1] - ring[j + 1]) < 2) return true
    return false
  })
}

// Inside the visible kerbs, taper back into the OSM road ribbons.
// At the stop the two planted strips on either side of the tracks stay open.
const asphalt = [
  river([
    235, 207, 341, 216, 611, 258, 622, 292, 586, 337, 562, 390, 562, 451, 582, 501, 532, 527, 445, 446,
    382, 389, 357, 367, 290, 271,
  ]),
  avenue([
    262, 343, 294, 304, 352, 374, 418, 423, 458, 439, 493, 412, 580, 314, 617, 341, 515, 480, 389, 647,
    320, 727, 275, 682, 233, 640, 205, 601, 229, 553, 317, 457, 353, 422,
  ]),
  avenue([
    330, 687, 615, 317, 676, 354, 743, 382, 682, 450, 658, 518, 676, 564, 701, 636, 647, 686, 583, 651,
    526, 662, 456, 747, 407, 758, 344, 716,
  ]),
  stop([
    294, 342, 334, 309, 562, 326, 714, 301, 786, 284, 801, 344, 722, 376, 679, 416, 632, 465, 576, 493,
    525, 528, 532, 539, 486, 571, 471, 545, 376, 611, 332, 592, 376, 537, 390, 495, 354, 435,
  ]),
  // Asphalt through the curve between the two planted strips.
  stop([
    294, 700, 390, 618, 471, 545, 486, 571, 532, 539, 580, 511, 585, 505, 585, 498, 576, 493, 632, 465,
    679, 416, 745, 456, 811, 490, 746, 511, 684, 514, 616, 548, 553, 587, 476, 633, 441, 645, 399, 700,
    334, 751,
  ]),
  stop([412, 686, 523, 632, 534, 655, 619, 611, 710, 573, 688, 608, 497, 691, 428, 737]),
]

const corners = [
  avenue([
    332, 330, 401, 380, 445, 380, 489, 343, 508, 373, 486, 429, 465, 454, 434, 470, 403, 461, 381, 435,
    356, 404,
  ]),
  avenue([695, 449, 719, 469, 759, 513, 808, 555, 790, 600, 694, 551, 660, 527, 653, 497]),
  stop([
    315, 397, 368, 421, 407, 454, 444, 449, 468, 440, 440, 478, 401, 514, 367, 537, 380, 499, 361, 454,
    317, 416,
  ]),
  stop([
    453, 284, 568, 294, 606, 274, 639, 234, 692, 224, 721, 289, 652, 316, 568, 338, 503, 337, 465, 323,
  ]),
]

export function islandCrossings(
  project: ReturnType<typeof terrainProjector>,
  root: Group,
  road: Material,
  paving: Material,
) {
  // Keep the fill below the ordinary asphalt and the paving between
  // the projected footways (54 mm) and the riding shoulders (61 mm).
  const base = new PathSurface(4, 0.038)
  const stone = new PathSurface(3, 0.058)
  for (const ring of asphalt) for (const triangle of plotTriangles(ring)) project(triangle, base)
  for (const ring of [...islands, ...corners])
    for (const triangle of plotTriangles(ring)) project(triangle, stone)
  return [
    base.build(root, road, 'Düsseltal · Querfahrbahnen')!,
    stone.build(root, paving, 'Düsseltal · Inseln und Gehwege')!,
  ]
}
