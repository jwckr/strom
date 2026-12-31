import { Vector2 } from 'three'

// These two buildings are below the TWN1 area cut. Both use the simple
// district atlas even with ufer.bin present. Match the oriented footprints.
const shelter = [49343, -39955, 49393, -39918, 49430, -39968, 49379, -40005]
const garden = [37902, -27875, 37902, -27829, 37978, -27829, 37978, -27858, 38019, -27858, 38019, -27876]

export function lowBuilding(row: number[]) {
  const shape = row[2] === shelter[0] ? shelter : row[2] === garden[0] ? garden : undefined
  if (shape && row.length === shape.length + 2 && shape.every((v, i) => row[i + 2] === v))
    return shape === shelter ? 1 : 2
}

// Two previously unused cells between the door and gate. Both are dark
// in the emission map. No door leaf, glazed shopfront or room behind them.
export function paintFront(g: CanvasRenderingContext2D, cell: number) {
  const hut = cell === 1
  const x = hut ? 42 : 5
  const y = hut ? 13 : 26
  g.fillStyle = hut ? '#8b7661' : '#ebe7db'
  g.fillRect(0, 0, 128, 128)
  const shade = g.createLinearGradient(0, 0, 0, 128)
  shade.addColorStop(0, '#1c1c20')
  shade.addColorStop(1, hut ? '#473f37' : '#49484a')
  g.fillStyle = hut ? '#5d4e41' : '#827f78'
  g.fillRect(x - 2, y - 2, 132 - 2 * x, 130 - y)
  g.fillStyle = shade
  g.fillRect(x, y, 128 - 2 * x, 128 - y)
  g.fillStyle = '#100f1177'
  g.fillRect(0, 0, 128, 6)
}

type Corner = [Vector2, number]
type Emit = (p: Vector2, height: number, tint: number, u?: number, v?: number) => void

// Keep the existing OSM footprint. Local eaves, ridge and roof tip from
// Düsseldorf LoD2. Extend the lower edges into the sloping terrain.
export function lowShell(cell: 1 | 2, outline: Vector2[], emit: Emit) {
  const [a, b, c, d, e, f] = outline
  const wall = cell === 1 ? 0x88735f : 0xe9e3d6
  const slate = 0x645f59
  const base = cell === 1 ? 77.5 : 15.9
  function face(tint: number, ...corners: Corner[]) {
    for (let i = 2; i < corners.length; i++)
      for (const [p, h] of [corners[0], corners[i - 1], corners[i]]) emit(p, h, tint)
  }
  function front(p: Vector2, q: Vector2, y: number) {
    // Leave a texel at each edge of the atlas cell.
    const l = cell + 0.01,
      r = cell + 0.99
    emit(p, base, 0xffffff, l, 0.01)
    emit(p, y, 0xffffff, l, 0.99)
    emit(q, y, 0xffffff, r, 0.99)
    emit(p, base, 0xffffff, l, 0.01)
    emit(q, y, 0xffffff, r, 0.99)
    emit(q, base, 0xffffff, r, 0.01)
  }
  function side(p: Vector2, q: Vector2, y: number) {
    face(wall, [p, base], [p, y], [q, y], [q, base])
  }
  if (cell === 1) {
    const eave = 80.2
    const peak: Corner = [new Vector2(4938.91, -3996.46), 83.04]
    for (const [i, p] of outline.entries()) {
      const q = outline[(i + 1) % 4]
      if (i === 0) front(p, q, eave)
      else side(p, q, eave)
      face(0x514b44, [p, eave], [q, eave], peak)
    }
    return
  }

  // Boskampweg. The broad shaded field is under the flat roof at
  // the eastern end. The longer, pitched part has its own lower eaves.
  const seam = a.clone().lerp(f, (c.x - a.x) / (f.x - a.x))
  const eave = 18.92,
    ridge = 19.67,
    flat = 19.06
  const left: Corner = [a.clone().lerp(b, 0.5), ridge]
  const right: Corner = [seam.clone().lerp(c, 0.5), ridge]
  side(a, b, eave)
  side(b, c, eave)
  side(c, seam, eave)
  side(seam, a, eave)
  face(wall, [a, eave], [b, eave], left)
  face(wall, [c, eave], [seam, eave], right)
  face(slate, [a, eave], left, right, [seam, eave])
  face(slate, left, [b, eave], [c, eave], right)
  side(d, e, flat)
  side(e, f, flat)
  front(f, seam, flat)
  // Close the step where the rising gable meets the flat roof.
  const joint = seam.clone().lerp(right[0], (flat - eave) / (ridge - eave))
  face(wall, [seam, eave], [seam, flat], [joint, flat])
  face(0x99978c, [d, flat], [e, flat], [f, flat], [seam, flat])
}
