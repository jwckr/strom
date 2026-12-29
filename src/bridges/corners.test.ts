import { BufferGeometry, Mesh, type Object3D, Raycaster, Vector3 } from 'three'
import { afterAll, describe, expect, it } from 'vitest'
import { circuits } from '../world/course'
import { offset } from '../world/path'
import { bridgeRailMask, createBridges } from './index'
import { Alignment } from './alignment'

const down = new Vector3(0, -1, 0)

/** The fixed triangles within 14 m. Without them every ray would search the whole bridge. */
function solid(root: Object3D, { x, z }: { x: number; z: number }) {
  const meshes: Mesh[] = []
  root.traverse((node) => {
    if (!(node instanceof Mesh) || 'isInstancedMesh' in node) return
    const { position } = node.geometry.attributes
    const all: ArrayLike<number> = node.geometry.index!.array
    const index: number[] = []
    for (let i = 0; i < all.length; i += 3) {
      const corners = [all[i], all[i + 1], all[i + 2]]
      const xs = corners.map((k) => position.getX(k) - x),
        zs = corners.map((k) => position.getZ(k) - z)
      if (Math.min(...xs) < 14 && Math.max(...xs) > -14 && Math.min(...zs) < 14 && Math.max(...zs) > -14)
        index.push(...corners)
    }
    if (index.length)
      meshes.push(
        new Mesh(new BufferGeometry().setAttribute('position', position).setIndex(index), node.material),
      )
  })
  return meshes
}

describe.each([
  // The Löricker Runde joins at the western end of the bridge. Only the exit is an open corner there,
  // but the railings of its ramp end at the abutment as well.
  { id: 'city' as const, name: 'Nordbrücke', stems: 4, seams: [5733.2, 6613.4] },
  { id: 'north' as const, name: 'Nordbrücke', stems: 4, seams: [10689.6], abutments: [9741.5] },
  { id: 'city' as const, name: 'Rheinkniebrücke', stems: 2, seams: [2536.4, 3280.5] },
  { id: 'north' as const, name: 'Rheinkniebrücke', stems: 2, seams: [2536.4, 3280.5] },
])('$name auf dem Kurs $id', ({ id, stems, seams, abutments = [] as number[] }) => {
  const course = circuits[id]
  const scene = createBridges(course.geography)
  const bridge = course.geography.bridges.find((b) => b.pylons.length === stems)!
  let meshes: Mesh[] = []
  const focus = (at: number) => {
    meshes = solid(scene.root.getObjectByName(bridge.name)!, course.at(at))
  }
  const line = new Alignment(bridge, course.geography.route)
  const mask = bridgeRailMask(course.geography)
  const ray = new Raycaster()
  afterAll(() => scene.dispose())

  const cast = (origin: Vector3, direction: Vector3, far = Infinity) => {
    ray.set(origin, direction)
    ray.far = far
    return ray.intersectObjects(meshes, false)
  }

  it.each(seams)('closes the railing beside the ramp at %d m', (at) => {
    focus(at)
    const match = line.ride.find((m) => Math.abs(course.distances[m.i] - at) < 0.1)!
    expect(mask[match.i]).not.toBe(mask[(match.i + mask.length - 1) % mask.length])
    const p = course.at(course.distances[match.i], 4.4)
    const deck = line.at(match.s).at(line.profile.side * (line.profile.width - 0.22), 0)
    const { x, z } = offset(p, -2.62)
    const from = new Vector3(deck.x, 0, deck.z),
      to = new Vector3(x, 0, z)
    const gap = from.distanceTo(to)
    expect(gap).toBeGreaterThan(1)

    // A handrail runs the whole way, at least as high as the railing of the ramp.
    // Stay clear of its two end faces, where a ray hits or misses by rounding.
    for (let t = 0.01; t < 1; t += 0.0245) {
      const q = from.clone().lerp(to, t)
      q.y = deck.y + 4
      expect(cast(q, down)[0]?.point.y ?? 0, 'handrail ' + t.toFixed(2)).toBeGreaterThan(p.y + 1.05)
    }

    // Below it no opening wider than the bars of the neighbouring railing.
    const along = to.clone().sub(from).normalize()
    const across = new Vector3(-along.z, 0, along.x)
    let open = 0,
      widest = 0
    for (let d = 0; d <= gap; d += 0.01) {
      const q = from.clone().addScaledVector(along, d).addScaledVector(across, -0.4)
      q.y = p.y + 0.95
      open = cast(q, across, 0.8).length ? 0 : open + 0.01
      widest = Math.max(widest, open)
    }
    expect(widest).toBeLessThan(0.15)

    // The step between the two railings is bridged on both sides of the lane.
    for (const side of [-1, 1])
      for (const r of [2.2, 2.4, 2.55]) {
        const q = offset(p, side * r, 3)
        expect(cast(new Vector3(q.x, q.y, q.z), down)[0].point.y).toBeGreaterThan(p.y + 0.95)
      }
  })

  it.each(abutments)('ends the railings of the ramp on posts at %d m', (at) => {
    focus(at)
    const match = line.ride.find((m) => Math.abs(course.distances[m.i] - at) < 0.1)!
    const p = course.at(course.distances[match.i], 4.4)
    for (const side of [-1, 1]) {
      for (const r of [2.2, 2.4, 2.55]) {
        const q = offset(p, side * r, 3)
        expect(cast(new Vector3(q.x, q.y, q.z), down)[0]?.point.y ?? 0).toBeGreaterThan(p.y + 0.95)
      }
      // A post carries the last bars. Look along the ride at half height between two of them.
      const q = offset(p, side * 2.15, 0.4, -1)
      expect(cast(new Vector3(q.x, q.y, q.z), new Vector3(p.dx, 0, p.dz), 2).length).toBeGreaterThan(0)
    }
  })

  it.each([...seams, ...abutments])('keeps the lane free at %d m', (at) => {
    focus(at)
    for (let s = at - 6; s <= at + 6; s += 0.25)
      for (let r = -2.05; r <= 2.06; r += 0.205) {
        const p = course.ride(s, 4.4)
        const q = offset(p, r, 3)
        const hit = cast(new Vector3(q.x, q.y, q.z), down)[0]
        expect(hit?.point.y ?? -Infinity, s.toFixed(2) + ' / ' + r.toFixed(2)).toBeLessThan(p.y - 0.1)
      }
  })
})
