import { Mesh, Raycaster, Vector3 } from 'three'
import { expect, it, vi } from 'vitest'
import { offset, Path } from '../world/path'
import { createHillRoad } from './road'
import { course, field } from './site.fixture'
import { streets } from './sites.json'
import { district } from './town'

vi.mock('../pack', () => ({ baseOnly: true }))

it('keeps the B7 and Knittkuhl lanes clear between paved approaches', async () => {
  const road = createHillRoad(course, undefined, field.ground)
  const town = await district(field, async () => {}, { buildings: [], streets }, road)
  const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0))
  const meshes = [...town.root.children, ...road.root.children].filter(
    (m): m is Mesh => m instanceof Mesh,
  )
  for (const m of meshes) m.geometry.computeBoundingBox()
  const paint = meshes.filter((m) => m.name === 'Fahrstreifen' || m.name === 'Markierungen')
  function top(p: { x: number; z: number }, surfaces = meshes) {
    ray.ray.origin.set(p.x, 150, p.z)
    return ray.intersectObjects(surfaces, false)[0]?.object.name
  }
  try {
    // Metres from the mapped start, in the original direction of each way.
    // Probe the visible layer, including the apron above the side streets.
    for (const { way, walk, lanes, mark } of [
      { way: 1086, mark: [4.7, 2.675], walk: [0.7, 2, 3.5], lanes: [[3.8, 11]] },
      { way: 1565, mark: [3.1, 2.3], walk: [0.1, 1.65], lanes: [[1.95, 9.6]] },
      { way: 632, mark: [1.5, 1.5], walk: [3.5, 6, 12], lanes: [[0.2, 3]] },
      { way: 1468, mark: [5, 1.575], walk: [1, 4.2], lanes: [[4.9, 12.2]] },
      { way: 1139, mark: [6.7, 1.575], walk: [11.6, 14], lanes: [[3.6, 10.9]] },
      {
        way: 1084,
        mark: [4, 1.475],
        walk: [2, 8, 9.8],
        lanes: [
          [3.8, 6.8],
          [10.9, 16.1],
        ],
      },
    ]) {
      const [, x, z, u, v] = streets[way]
      const axis = new Path(
        [
          { x: x / 10, z: z / 10, y: 0 },
          { x: u / 10, z: v / 10, y: 0 },
        ],
        false,
      )
      // Two dashed margins on the opposite lane, none at the dirt track.
      for (const side of [-1, 1]) {
        const name = top(offset(axis.at(mark[0]), side * mark[1]))
        if (way === 632) expect(name).toBe('Nebenstraßen')
        else expect(name, String(way)).toBe('Fahrstreifen')
        // Follow both dashed lines across the joint with the sloping apron.
        if (way === 1086 || way === 1565) {
          const at = (d: number) => top(offset(axis.at(d), side * mark[1]))
          expect(at(mark[0] + 0.6)).toBe('Nebenstraßen')
          expect(at(mark[0] + 3.6)).toBe('Fahrstreifen')
          for (const d of way === 1086 ? [9.5, 10.7] : [8, 9.1])
            expect(at(d), [way, d, side].join()).toBe('Markierungen')
          // Measure every paint edge on the triangles to the nearest 2 cm.
          // The bend offsets the first dash by 10 cm between the two rows.
          const first = way === 1565 ? 280 : side < 0 ? 445 : 435
          const count = way === 1565 && side < 0 ? 7 : 6
          const origin = axis.at(0)
          const edges: number[] = []
          let painted = false
          for (let cm = first - 100; cm < first + count * 120; cm += 2) {
            const hit = !!top(offset(origin, side * mark[1], 0, (cm + 1) / 100), paint)
            if (hit !== painted) edges.push(cm)
            painted = hit
          }
          expect(edges, [way, side].join()).toEqual(
            Array.from({ length: 2 * count }, (_, i) => first + 60 * i),
          )
          if (way === 1565) {
            // The south row extends beyond the mapped kerb on the skew apron.
            const p = offset(axis.at(0), side * mark[1], 0, 10.3)
            expect(top(p)).toBe(side < 0 ? 'Markierungen' : 'Pflaster')
          }
        }
      }
      // The outside face of the B7 apron used to show a thin kerb here.
      if (way === 1086) expect(top(offset(axis.at(8.9), -1.8))).toBe('Asphalt')
      const offsets = way === 1086 || way === 1565 ? [-1.8, -0.85, 0, 0.85, 1.8] : [-0.85, 0, 0.85]
      for (const r of offsets) {
        for (const d of walk) expect(top(offset(axis.at(d), r)), [way, d, r].join()).toBe('Fußwege')
        for (const [a, b] of lanes)
          for (let d = a; d <= b; d += 0.25)
            expect(['Nebenstraßen', 'Asphalt', 'Fahrstreifen'], [way, d, r].join()).toContain(
              top(offset(axis.at(d), r)),
            )
      }
    }
    for (const s of [11584, 11591]) expect(top(offset(course.at(s, 3.8), -2.2))).toBe('Bordsteine')
    for (const s of [11585.3, 11587.5, 11589.6])
      expect(top(offset(course.at(s, 3.8), -2.2))).toBe('Pflaster')
    for (const s of [14486, 14488, 14490]) expect(top(offset(course.at(s, 3.8), 3.1))).toBe('Pflaster')
    for (const [s, start, end] of [
      [12360.4, 12359.03, 12361.72],
      [12394.6, 12393.13, 12396.07],
      [12749.4, 12748.08, 12751.07],
    ]) {
      for (const mark of [start, end])
        expect(top(offset(course.at(mark, 3.8), -4.67)), String(mark)).toBe('Markierungen')
      for (const ds of [-2.4, 2.4]) expect(top(offset(course.at(s + ds, 3.8), -3))).toBe('Trennstreifen')
      expect(top(offset(course.at(s, 3.8), -3))).toBe('Pflaster')
    }
  } finally {
    town.dispose()
    road.dispose()
  }
}, 30000)
