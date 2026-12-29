import { BufferGeometry, Float32BufferAttribute, Group, Mesh } from 'three'
import type { Circuit } from '../world/course'
import type { Stage } from '../world/renderer'
import { density, pole, rows } from './groyne'
import {
  banks,
  beach,
  grain,
  section,
  shape,
  type Ground,
  type Point,
  type Shape,
  type Station,
} from './profile'
import { stones, tile } from './stones'

type Bank = { bank: Station[]; kind: Shape }

function build(ground: Ground, list: Bank[]) {
  const positions: number[] = []
  const colors: number[] = []
  const uv: number[] = []
  const indices: number[] = []
  const add = (p: Point, u: number, v: number) => {
    positions.push(p.x, p.y, p.z)
    colors.push(...p.rgb)
    uv.push(u, v)
  }
  /** Rows of equal length. `next` returns the pattern's scale and the distance from the row before. */
  function strip(rows: Point[][], next: (i: number) => { scale: number; step: number }) {
    let along = 0
    rows.forEach((row, i) => {
      const { scale, step } = next(i)
      if (i) along += step * scale
      const base = positions.length / 3
      // Measure the pattern along the slope, so that blocks keep their size on it.
      let across = 0
      row.forEach((p, k) => {
        if (k) across += Math.hypot(p.out - row[k - 1].out, p.y - row[k - 1].y)
        add(p, along, across * scale)
        if (!i || !k) return
        const [a, b, c, d] = [base - row.length + k - 1, base - row.length + k, base + k - 1, base + k]
        indices.push(a, b, c, c, b, d)
      })
    })
  }
  for (const { bank, kind } of list) {
    strip(
      bank.map((_, i) => section(bank, i, ground, kind)),
      (i) => ({
        scale: grain(bank[i], kind) / tile,
        // Stations stand 3, 6 or 12 m apart.
        step: i && 3 * Math.round(Math.hypot(bank[i].x - bank[i - 1].x, bank[i].z - bank[i - 1].z) / 3),
      }),
    )
    // The groyne belongs to the low beach.
    if (bank !== beach) continue
    strip(rows(ground), () => ({ scale: 1 / tile, step: density.along }))
    pole().forEach(({ ring, top }, i) => {
      const base = positions.length / 3
      // Many repeats average the stone pattern to an even tone.
      ring.forEach((p, k) => add(p, 2 * k, 2 * i))
      if (top)
        for (let k = 0; k < 4; k++) {
          const [a, b] = [base + k, base + ((k + 1) % 4)]
          indices.push(a - 4, b - 4, a, a, b - 4, b)
        }
      if (top) indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
    })
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()
  return geometry
}

/**
 * Both banks at the mouth of Düsseldorf harbour for the city course: gravel and low riprap
 * around the mole of the Lausward, the groyne on its beach and a slope of stones below the head
 * of the Speditionstraße.
 * Empty without the surveyed terrain.
 * DGM1, DOM1, bDOM50 and DOP, Geobasis NRW, dl-de/zero-2-0. © OpenStreetMap contributors, ODbL. See README.md.
 */
export function createHafenmund(course: Circuit, ground: Ground): Stage {
  const root = new Group()
  root.name = 'Hafenmund'
  root.matrixAutoUpdate = false
  const stage = { root, update() {}, dispose() {} }
  // Each bank depends on its own terrain only.
  const list = banks.flatMap((bank, i): Bank[] => {
    const kind = course.downtownRhine ? shape(bank, ground) : null
    if (!kind) return []
    return [{ bank: i === 0 && kind === 'shelf' ? beach : bank, kind }]
  })
  if (!list.length) return stage

  const geometry = build(ground, list)
  const stone = stones()
  const mesh = new Mesh(geometry, stone.material)
  mesh.name = 'Hafenmund · Deckwerk'
  mesh.matrixAutoUpdate = false
  root.add(mesh)
  let disposed = false
  return {
    ...stage,
    warmup: () => [mesh],
    dispose() {
      if (disposed) return
      disposed = true
      root.removeFromParent()
      root.clear()
      geometry.dispose()
      stone.dispose()
    },
  }
}
