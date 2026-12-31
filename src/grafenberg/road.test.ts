import { Mesh, Raycaster, Vector3 } from 'three'
import { expect, it, vi } from 'vitest'
import { mapSound } from '../ambience/places'
import { surfaceAt } from '../grafenberg-course'
import { surfaces } from '../grafenberg-course/route.json'
import { offset } from '../world/path'
import { course, field } from './site.fixture'
import { createHillRoad } from './road'

vi.mock('../pack', () => ({ baseOnly: true }))

it('joins the deck approaches and keeps kerbs continuous through bends and driveways', () => {
  const road = createHillRoad(course, undefined, field.ground)
  const ray = new Raycaster()
  ray.ray.direction.set(0, -1, 0)
  for (const { from, to } of course.geography.spans)
    for (const s of [from - 0.15, to + 0.15])
      for (const side of [-3.6, 3.6]) {
        const p = offset(course.at(s, 3.8), side)
        ray.ray.origin.set(p.x, p.y + 1, p.z)
        const hit = ray.intersectObject(road.root)[0]
        expect(hit?.point.y).toBeCloseTo(p.y, 2)
      }

  // Every upright edge above the lane must meet its neighbour. A lowered
  // kerb has zero height at the shared vertex with the driveway.
  const ends = new Map<string, number>()
  const bend = course.at(5080)
  const right: Vector3[] = []
  for (const mesh of road.root.children) {
    if (!(mesh instanceof Mesh) || mesh.name !== 'Bordsteine') continue
    const positions = mesh.geometry.getAttribute('position')
    const point = (i: number) => new Vector3().fromBufferAttribute(positions, i)
    for (let i = 0; i < positions.count; i += 4)
      for (const j of [i, i + 2]) {
        const a = point(j),
          b = point(j + 1)
        if (a.x !== b.x || a.z !== b.z || a.y === b.y) continue
        const key = [a.x, Math.max(a.y, b.y), a.z].join()
        if (!ends.has(key) && Math.hypot(a.x - bend.x, a.z - bend.z) < 11) {
          const side = (a.z - bend.z) * bend.dx - (a.x - bend.x) * bend.dz
          if (side > 0) right.push(a)
        }
        ends.set(key, (ends.get(key) ?? 0) + 1)
      }
  }
  expect(ends.size).toBeGreaterThan(1000)
  expect([...ends.values()].every((n) => n === 2)).toBe(true)
  // The inside kerb in the right turn must never kink back to the left.
  expect(right.length).toBeGreaterThan(8)
  for (let i = 2; i < right.length; i++) {
    const a = right[i - 2],
      b = right[i - 1],
      c = right[i]
    expect((b.x - a.x) * (c.z - b.z) - (b.z - a.z) * (c.x - b.x)).toBeGreaterThan(0)
  }
  road.dispose()
})

it('keeps the gravel scale on both triangles of the widening left edge at the Pillebach', () => {
  const road = createHillRoad(course, undefined, field.ground)
  const ray = new Raycaster()
  ray.ray.direction.set(0, -1, 0)
  const gravel = road.root.children.filter((m) => m.name === 'Bankett')
  const faces = new Set<number>()
  for (const [s, r] of [
    [9581, -2.6],
    [9582, -2.55],
  ]) {
    const p = offset(course.at(s, 3.8), r)
    ray.ray.origin.set(p.x, p.y + 1, p.z)
    const hit = ray.intersectObjects(gravel)[0]
    if (!(hit?.object instanceof Mesh) || !hit.face) throw new Error('Missing gravel at ' + s)
    const { position, uv } = hit.object.geometry.attributes
    const { a, b, c } = hit.face
    faces.add(hit.faceIndex!)
    for (const [i, j] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      const length = new Vector3()
        .fromBufferAttribute(position, i)
        .distanceTo(new Vector3().fromBufferAttribute(position, j))
      // One tile covers four metres. Allow for the shorter inside arc and crossfall.
      const scale = (4 * Math.hypot(uv.getX(i) - uv.getX(j), uv.getY(i) - uv.getY(j))) / length
      expect(scale, [s, r, i, j].join()).toBeGreaterThan(0.8)
      expect(scale, [s, r, i, j].join()).toBeLessThan(1.2)
    }
  }
  expect(faces.size).toBe(2)
  road.dispose()
})

it('changes material at the same stations as the tyres and carries crossings to the flush edges', () => {
  const road = createHillRoad(course, undefined, field.ground)
  const sound = mapSound(course)
  const ray = new Raycaster()
  ray.ray.direction.set(0, -1, 0)
  const ground = road.root.children.filter((m) => ['Asphalt', 'Pflaster', 'Bankett'].includes(m.name))
  function material(s: number, side: number) {
    const p = offset(course.ride(s, 3.8), side)
    ray.ray.origin.set(p.x, p.y + 1, p.z)
    return ray.intersectObjects(ground)[0]?.object.name
  }
  for (const [index] of surfaces.slice(1)) {
    for (const delta of [-0.02, 0.02]) {
      const s = course.distances[index] + delta
      const kind = surfaceAt(s)
      expect(material(s, 0.05), String(s)).toBe(
        { paving: 'Pflaster', asphalt: 'Asphalt', gravel: 'Bankett' }[kind],
      )
      expect(sound(s, 7, 42).paving).toBe({ paving: 0.65, asphalt: 0, gravel: 0.28 }[kind])
    }
  }

  // Islands and short entrances on Grafenberger Allee, at Gerresheim,
  // Knittkuhl and on the way back to the ARAG tower.
  for (const s of [3354, 3630, 3638, 3647, 7920, 9212, 14476.8, 21993, 21995])
    for (const side of [-3, 3]) expect(material(s, side), [s, side].join()).toBe('Pflaster')
  for (const s of [3368, 7924, 8004, 9205, 9217, 21999])
    for (const side of [-3, 3]) expect(material(s, side), [s, side].join()).toBe('Asphalt')
  // At Auf der Hardt the left shoulder stays asphalt across the
  // tyre change and into the opening beside the rails.
  for (const s of [8005.45, 8005.62, 8006]) {
    expect(material(s, -3), String(s)).toBe('Asphalt')
    expect(material(s, -1), String(s)).toBe(surfaceAt(s) === 'paving' ? 'Pflaster' : 'Asphalt')
  }
  // No exposed ground between the path and the two diverging
  // carriageways, even beyond the shoulders of the paved corner.
  for (const [s, r] of [
    [14455, 4.5],
    [14465, 7.3],
    [14472, 8.35],
    [14480, 7.1],
    [14490, 5.25],
  ])
    expect(material(s, r), [s, r].join()).toBe('Asphalt')
  // The river path has no additional urban footways. Check both bridges
  // and the long runs between them independently of the tyre probe.
  for (const s of [2696, 2711, 2744, 2860, 2977, 3010, 3100, 3158])
    for (const sign of [-1, 1]) {
      expect(material(s, sign * 2.2), String(s)).toBe('Bankett')
      expect(material(s, sign * 3), String(s)).toBeUndefined()
    }
  // The tennis car park driveway crosses the right-hand pavement.
  expect(material(9559, 3.3)).toBe('Pflaster')
  for (const s of [9566, 9568, 9570, 9572])
    for (const r of [2.4, 3.3, 3.9]) expect(material(s, r), [s, r].join()).toBe('Asphalt')
  // The Pillebach bridge interrupts a gravel path, including its edges.
  for (const s of [9586, 9601, 9620, 9634, 9640, 9645, 9655, 9740])
    for (const r of [-2.25, 2.25])
      expect(material(s, r), [s, r].join()).toBe(s === 9640 ? 'Asphalt' : 'Bankett')
  // The short gravel apron joins both corners of the footbridge.
  for (const [s, r] of [
    [2997.44, 3.36],
    [2998, 3.3],
    [3000.32, 3.22],
  ]) {
    expect(material(s, r)).toBe('Bankett')
    expect(material(s, -3)).toBeUndefined()
  }
  // At Auf der Hardt the right shoulder is inside the paved junction.
  // The approach narrows from 2.4 to 2.1 m before the cycle crossing.
  expect(material(7896, 2.65)).toBe('Bankett')
  for (const [s, r] of [
    [7903, 2.65],
    [7908, 2.5],
    [7912, 2.4],
    [7916, 2.35],
    [7918, 2.35],
  ])
    expect(material(s, r), String(s)).toBe('Asphalt')
  // The outside face of the taper lies inside the surrounding asphalt.
  for (const [s, r] of [
    [7912, 2.8],
    [7916, 2.68],
    [7917, 2.64],
    [13328, 2.2],
    [13330, 2.08],
  ]) {
    const p = offset(course.at(s, 3.8), r)
    ray.ray.origin.set(p.x, p.y + 1, p.z)
    expect(ray.intersectObject(road.root)[0]?.object.name, [s, r].join()).toBe('Asphalt')
  }
  // No pavement across the six carriageways rejoined near Zoopark.
  for (const [station, side] of [
    [639, -3.6],
    [765, 3],
    [985, -3.6],
    [1293, -3.4],
    [1781, 3],
    [1819, -3.6],
  ])
    expect(material(station, side), String(station)).toBe('Asphalt')
  // The crossing widens towards the right as the rider leaves the path.
  // The paved island beyond it has asphalt on both sides, down to the
  // near rail (OSM track axis about 2.9 m left of the riding line).
  expect(material(3756.5, -1.5)).toBe('Asphalt')
  expect(material(3756.5, 1.5)).toBe('Pflaster')
  expect(material(3759, 2.8)).toBe('Pflaster')
  expect(material(3763, 2.8)).toBe('Asphalt')
  for (const side of [-1, 1]) {
    expect(material(3766, side * 0.25)).toBe('Pflaster')
    expect(material(3766, side * 1.5)).toBe('Asphalt')
    for (const s of [3768, 3773, 3780, 3790, 3798]) {
      expect(material(s, side * 0.8)).toBe('Pflaster')
      expect(material(s, side * 2.1), [s, side].join()).toBe('Asphalt')
      expect(material(s, side * 3.4), [s, side].join()).toBe('Asphalt')
    }
  }
  // Crossing the end of the platform is diagonal. The right edge is
  // still paved when the centre has already returned to the rails.
  expect(material(8463, 0.2)).toBe('Asphalt')
  expect(material(8463, 1.5)).toBe('Pflaster')
  expect(material(8465, 3)).toBe('Pflaster')
  expect(material(8467, 3)).toBe('Asphalt')
  // A diagonal crossing the seam between the level lane and the
  // shoulder must not leave a second sliver of asphalt beyond paving.
  for (const s of [3757.9, 3760, 8461.55, 8465]) {
    const row = [-1, -0.2, 0, 0.5, 1.25, 1.8, 1.95, 2.12, 2.25, 2.6, 3.5].map((r) => material(s, r))
    expect(row.lastIndexOf('Asphalt')).toBe(row.indexOf('Pflaster') - 1)
  }
  expect(material(8450, -1)).toBe('Asphalt')
  // Adjacent carriageways at the two tram stops stay separate.
  for (const s of [8420, 8665, 8700, 11478]) {
    expect(material(s, -3)).toBe('Asphalt')
    expect(material(s, 3)).toBe('Pflaster')
  }
  road.dispose()
})

it('separates the path along Knittkuhler Straße and opens the strip at mapped crossings', () => {
  const road = createHillRoad(course, undefined, field.ground)
  const ray = new Raycaster()
  ray.ray.direction.set(0, -1, 0)
  const grass = road.root.children.filter((m) => m.name === 'Trennstreifen')
  function divider(station: number, side: number) {
    const p = offset(course.at(station, 3.8), side)
    ray.ray.origin.set(p.x, p.y + 1, p.z)
    return ray.intersectObjects(grass).length > 0
  }
  for (const s of [13480, 13620, 13800, 14100, 14220, 14600, 14850]) {
    expect(divider(s, 2.32)).toBe(true)
    expect(divider(s, 1.98)).toBe(false)
  }
  // The leading kerb wraps around the grass, with asphalt on both sides.
  for (const [s, r, name] of [
    [13429, 2.25, 'Asphalt'],
    [13431.06, 2.04, 'Asphalt'],
    [13431.06, 2.47, 'Bordsteine'],
    [13431.06, 2.9, 'Asphalt'],
    [13431.28, 2.47, 'Trennstreifen'],
  ] as const) {
    const p = offset(course.at(s, 3.8), r)
    ray.ray.origin.set(p.x, p.y + 1, p.z)
    expect(ray.intersectObject(road.root)[0]?.object.name, [s, r].join()).toBe(name)
  }
  // Outside each rounded end, the asphalt must meet the uncut
  // shoulder within a millimetre, including on the downhill side.
  for (const tip of [
    13431, 13525, 13534, 13758, 13773, 14128, 14160, 14331, 14572, 14687, 14712, 15020,
  ]) {
    const height = (delta: number) => {
      const p = offset(course.at(tip + delta, 3.8), 3.15)
      ray.ray.origin.set(p.x, p.y + 1, p.z)
      return ray.intersectObject(road.root)[0].point.y
    }
    expect(Math.abs(height(-0.002) - height(0.002)), String(tip)).toBeLessThan(0.001)
  }
  for (const s of [13530, 13765, 14150, 14476, 14700]) expect(divider(s, 2.32)).toBe(false)
  road.dispose()
})

it('keeps zebra gaps clear and marks both cycle path edges across the five driveways', () => {
  const road = createHillRoad(course, undefined, field.ground)
  const ray = new Raycaster()
  ray.ray.direction.set(0, -1, 0)
  function top(s: number, side: number) {
    const p = offset(course.at(s, 3.8), side)
    ray.ray.origin.set(p.x, p.y + 1, p.z)
    return ray.intersectObject(road.root)[0]?.object.name
  }
  for (const crossing of [1922, 7033]) {
    for (const step of [-1.4, -0.7, 0, 0.7, 1.4]) {
      const s = crossing + step
      expect(top(s, -0.7), String(s)).toBe('Asphalt')
      for (const stripe of [-1.275, -0.225]) expect(top(s, stripe)).toBe('Markierungen')
    }
  }
  for (const s of [3593, 3607, 3629, 3638, 3647]) {
    for (const side of [-4.25, 4.25]) expect(top(s, side)).toBeUndefined()
    for (const side of [-3.6, -0.7, 1.5, 3.6]) expect(top(s, side)).toBe('Pflaster')
    for (const side of [-1.45, 0.05]) {
      expect(top(s + 0.12, side)).toBe('Markierungen')
      expect(top(s + 0.38, side)).toBe('Pflaster')
    }
    expect(top(s + 1.52, -0.7)).toBe('Pflaster')
  }
  road.dispose()
})
