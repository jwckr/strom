import { Mesh, Raycaster } from 'three'
import { expect, it, vi } from 'vitest'
import { surfaceAt } from '../grafenberg-course'
import { offset } from '../world/path'
import { createHillRoad } from './road'
import { course, field } from './site.fixture'

vi.mock('../pack', () => ({ baseOnly: true }))

it('keeps the cycle path continuous across the islands and guides riders along the crossings', () => {
  const road = createHillRoad(course, undefined, field.ground)
  const ray = new Raycaster()
  ray.ray.direction.set(0, -1, 0)
  const meshes = road.root.children.filter(
    (m): m is Mesh => m instanceof Mesh && ['Asphalt', 'Pflaster', 'Markierungen'].includes(m.name),
  )
  const probe = (s: number, r: number) => {
    const p = offset(course.at(s, 3.8), r)
    ray.ray.origin.set(p.x, p.y + 1, p.z)
    return ray.intersectObjects<Mesh>(meshes)
  }
  // Sample a dash and its gap on each side of every carriageway.
  for (const start of [21779.6, 21802.4, 21908, 21917.3, 21929.3, 21961.9, 21980]) {
    for (const r of [-0.95, 0.95]) {
      expect(probe(start + 0.25, r)[0].object.name).toBe('Markierungen')
      expect(probe(start + 0.8, r)[0].object.name).toBe('Asphalt')
    }
  }
  for (const s of [21811, 21914, 21988])
    for (const delta of [-1.52, 1.52]) expect(probe(s + delta, 0.35)[0].object.name).toBe('Asphalt')
  for (const s of [21774, 21775, 21776, 21777]) expect(probe(s, 2.4)[0]?.object.name).toBe('Pflaster')
  // Cover the taper between the refuge and the oblique turning lanes.
  for (const s of [21798, 21800, 21802, 21804, 21805]) {
    expect(probe(s, -3.95)[0]?.object.name, String(s)).toBe('Asphalt')
  }
  // The mapped path alongside the construction site has no side road.
  // Paving continues on both flanks through the change beneath the tyres.
  for (const s of [21860, 21865, 21883, 21900]) {
    for (const r of [-3, -1.35, 1.35, 3]) expect(probe(s, r)[0].object.name).toBe('Pflaster')
  }
  for (const s of [21777, 21793, 21947, 21994, 22010]) {
    const hit = probe(s, 0.3)[0]
    expect(hit.object.name).toBe('Pflaster')
    const color = hit.object.geometry.getAttribute('color')
    expect(color.getX(hit.face!.a)).toBeGreaterThan(color.getY(hit.face!.a))
  }
  for (let s = 21774.2; s < 22032; s += 3) {
    for (const r of [-0.65, 0.65]) {
      const hits = probe(s, r)
      expect(hits.length, [s, r].join()).toBe(1)
      expect(hits[0].object.name).toBe(surfaceAt(s) === 'paving' ? 'Pflaster' : 'Asphalt')
    }
  }
  // A diagonal island edge must cross the break in crossfall once.
  // Clipping the lane and shoulder independently leaves detached wedges.
  for (const s of [21788, 21800.6, 21818.5, 21940.5, 21960.5, 21992.5, 21995.5, 22005]) {
    for (const side of [-1, 1]) {
      const row = [0.4, 1.3, 1.8, 1.97, 2.03, 2.2, 2.6, 3.2, 3.6].map(
        (r) => probe(s, side * r)[0].object.name,
      )
      const edge = row.indexOf('Asphalt')
      if (edge >= 0) expect(row.lastIndexOf('Pflaster'), [s, side].join()).toBeLessThan(edge)
    }
  }
  road.dispose()
}, 15000)
