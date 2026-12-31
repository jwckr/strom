import { BufferAttribute, type BufferGeometry, Vector3 } from 'three'
import type { Spray } from './forms'
import type { Level } from './geometry'

type Branch = { start: number; sides: number; knots: readonly number[]; count: number }
type Tuft = { start: number; count: number; buds?: number[] }

/** Temporary index of matching branches and shoots, discarded after construction. */
export class TreeLayout {
  wood = new Map<number, Branch>()
  leaves = new Map<Spray, Tuft>()
}

// Fan of six close corners -> three, four or five corners. The shoulders of
// the two models face opposite directions on the narrow forest shoots.
const folds: Record<number, number[]> = {
  3: [0, 2, 1, 2, 1, 1],
  4: [0, 2, 1, 3, 3, 3],
  5: [0, 1, 2, 3, 4, 3],
}

// Match rings in branch order, then vertices around the ring. At the outer
// edge every surviving triangle has the exact position, shading, UV and wind
// response of the corresponding middle triangle. Extra triangles are points
// or lines. No two translucent copies of the tree share a depth buffer.
function targets(high: BufferGeometry, low: BufferGeometry, a: TreeLayout, b: TreeLayout) {
  const count = high.attributes.position.count
  const p = new BufferAttribute(new Float32Array(count * 3), 3)
  const n = new BufferAttribute(new Float32Array(count * 3), 3)
  const c = new BufferAttribute(new Float32Array(count * 3), 3)
  const s = new BufferAttribute(new Float32Array(count * 4), 4)
  function match(i: number, j: number, mesh: BufferGeometry) {
    const { position, normal, color, uv, detail } = mesh.attributes
    p.setXYZ(i, position.getX(j), position.getY(j), position.getZ(j))
    n.setXYZ(i, normal.getX(j), normal.getY(j), normal.getZ(j))
    c.setXYZ(i, color.getX(j), color.getY(j), color.getZ(j))
    s.setXYZW(i, uv.getX(j), uv.getY(j), detail.getX(j), detail.getY(j))
  }
  for (const [index, branch] of a.wood) {
    const reduced = b.wood.get(index)
    let ring = 0
    for (let i = 0; i < branch.count; i++) {
      const row = Math.floor(i / (branch.sides + 1))
      const col = i - row * (branch.sides + 1)
      if (!reduced) {
        // Thin out a twig around its own axis, including its end grain.
        match(branch.start + i, branch.start + i - col, high)
        continue
      }
      while (
        ring + 1 < reduced.knots.length &&
        2 * branch.knots[row] >= reduced.knots[ring] + reduced.knots[ring + 1]
      )
        ring++
      const j =
        reduced.start + ring * (reduced.sides + 1) + Math.round((col * reduced.sides) / branch.sides)
      match(branch.start + i, j, low)
    }
  }
  const root = new Vector3()
  const tip = new Vector3()
  const pivot = new Vector3()
  for (const [spray, tuft] of a.leaves) {
    const reduced = b.leaves.get(spray)
    if (!reduced) {
      for (let i = 0; i < tuft.count; i++) match(tuft.start + i, tuft.start, high)
      continue
    }
    if (tuft.buds) {
      for (let i = 0; i < tuft.count; i++) match(tuft.start + i, reduced.start + i, low)
      if (!tuft.buds.length) continue
      // Side growth folds back into the same point on the moving parent stem.
      const { position, detail } = low.attributes
      const r = reduced.start
      root.fromBufferAttribute(position, r)
      const diamond = reduced.count === 4
      if (diamond) tip.fromBufferAttribute(position, r + 3)
      else tip.fromBufferAttribute(position, r + 1).lerp(pivot.fromBufferAttribute(position, r + 2), 0.5)
      const endLift = diamond ? detail.getX(r + 3) : (detail.getX(r + 1) + detail.getX(r + 2)) * 0.5
      for (const [k, t] of tuft.buds.entries()) {
        pivot.lerpVectors(root, tip, t)
        const lift = detail.getX(r) + (endLift - detail.getX(r)) * t
        const start = tuft.start + tuft.count + 3 * k
        for (let i = start; i < start + 3; i++) {
          match(i, i, high)
          p.setXYZ(i, pivot.x, pivot.y, pivot.z)
          s.setZ(i, lift)
          s.setW(i, 0)
        }
      }
      continue
    }
    const fold = folds[reduced.count]
    for (let i = 0; i < tuft.count; i++) match(tuft.start + i, reduced.start + fold[i], low)
  }
  high.setAttribute('endPosition', p)
  high.setAttribute('endNormal', n)
  high.setAttribute('endColor', c)
  high.setAttribute('endSurface', s)
}

// A reflection can always use the two-triangle model, including when only
// the fully modelled tree is submitted. The geometry belongs to the stage.
export const treeCards = new WeakMap<BufferGeometry, { card: BufferGeometry; level: Level }>()

export function progressiveTrees(
  build: (i: number, level: Level, layout?: TreeLayout) => BufferGeometry,
) {
  const variants = new Map<number, Record<Level, BufferGeometry>>()
  return (i: number, level: Level) => {
    let meshes = variants.get(i)
    if (!meshes) {
      const a = new TreeLayout(),
        b = new TreeLayout()
      const near = build(i, 'near', a)
      const middle = build(i, 'middle', b)
      const far = build(i, 'far')
      targets(near, middle, a, b)
      near.boundingSphere!.union(middle.boundingSphere!)
      // One shared shader. On the other two levels alias buffers already
      // bound to this geometry, without storing another copy of the mesh.
      for (const m of [middle, far]) {
        if (!m.hasAttribute('endPosition')) m.setAttribute('endPosition', m.attributes.position)
        m.setAttribute('endNormal', m.attributes.normal)
        m.setAttribute('endColor', m.attributes.color)
        m.setAttribute('endSurface', m.attributes.detail)
      }
      meshes = { near, middle, far }
      for (const level of ['near', 'middle', 'far'] as const)
        treeCards.set(meshes[level], { card: far, level })
      variants.set(i, meshes)
    }
    return meshes[level]
  }
}
