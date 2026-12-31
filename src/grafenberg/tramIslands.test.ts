import { Mesh, Raycaster } from 'three'
import { expect, it, vi } from 'vitest'
import { kind } from '../paderborn/life/kit'
import { mix, offset, Path } from '../world/path'
import { buildingGround } from './buildingGround'
import { createHillRoad } from './road'
import { course, field } from './site.fixture'
import { streets } from './sites.json'
import { streetLife } from './streetLife'
import { district } from './town'
import { trackBed } from './trackBed'

vi.mock('../pack', () => ({ baseOnly: true }))

it('keeps the grass inside the tram kerbs and joins the paths and turning circle', async () => {
  const road = createHillRoad(course, undefined, field.ground)
  const update = trackBed(course, field, road)!
  const town = await district(field, async () => {}, { streets, buildings: [] }, road)
  const life = streetLife(course, field)
  const ground = buildingGround(field)
  const ray = new Raycaster()
  ray.ray.direction.set(0, -1, 0)
  function visit(station: number) {
    const p = course.at(station)
    update(p.x, p.z)
    town.update(p.x, p.z)
    life.update(p.x, p.z)
    const meshes = [...road.root.children, ...town.root.children, ...life.root.children].filter(
      (m) => m.visible,
    )
    return (x: number, z: number) => {
      ray.ray.origin.set(x, ground(x, z) + 0.3, z)
      const hit = ray.intersectObjects(meshes, false)[0]
      const mat = (hit?.object as Mesh | undefined)?.geometry.attributes.surface
      return {
        name: hit?.object.name,
        lift: hit?.point.y - ground(x, z),
        material: mat?.getZ(hit.face!.a),
      }
    }
  }
  try {
    // Cross both kerbs at right angles, from the path towards the rails.
    for (const [station, x, z, u, v] of [
      [3848, 3989.92, -1304.98, 3991.23, -1302.79],
      [7933, 5099.06, -1222.99, 5099.23, -1222.04],
    ]) {
      const sample = visit(station)
      const seen: number[] = []
      for (let i = -12; i <= 62; i++) {
        const a = mix(x, u, i / 50),
          b = mix(z, v, i / 50)
        const hit = sample(a, b)
        expect(hit.lift, [a, b].join()).toBeGreaterThan(0.005)
        if (Math.abs(hit.lift - 0.104) < 0.001 && hit.material !== seen.at(-1)) seen.push(hit.material!)
      }
      expect(seen).toEqual([kind.matt, kind.lawn, kind.matt])
    }
    const stop = visit(3848)
    expect(stop(3986.84, -1300.87).name).toBe('Düsseltal · Querfahrbahnen')
    expect(stop(3988.97, -1303.34).material).toBe(kind.lawn)
    // The full west kerb must stand on the same 38 mm crossing.
    for (const [x, z] of [
      [3987.53, -1301.3],
      [3987.13, -1302.06],
      [3987.08, -1302.22],
      [3987.19, -1302.75],
      [3987.37, -1303.2],
      [3988.57, -1304.07],
    ]) {
      const hit = stop(x, z)
      expect(hit.name, [x, z].join()).toBe('Düsseltal · Querfahrbahnen')
      expect(hit.lift, [x, z].join()).toBeCloseTo(0.038, 3)
    }
    const circle = visit(3945)
    expect(circle(3977.4, -1397.34).name).toBe('Nebenstraßen')
    expect(circle(3989.7, -1396.91).name).toBe('Nebenstraßen')
    expect(circle(3993.63, -1399.12).name).not.toBe('Nebenstraßen')
    expect(circle(3987.5, -1408.2).material).toBe(kind.lawn)
    expect(circle(3989.1, -1394.2).name).toBe('Nebenstraßen')
    expect(circle(3989.5, -1393.8).name).toBe('Nebenstraßen')
    expect(circle(3991, -1393).name).not.toBe('Nebenstraßen')
    const fork = visit(7933)
    expect(fork(5094.57, -1225.43).name).toBe('Fußwege')
    // No exposed track bed between the footway, crossing and island.
    expect(fork(5097.16, -1222.37).name).toBe('Fußwege')
    expect(fork(5097.28, -1222.29).name).toBe('Fußwege')
    expect(fork(5100.82, -1223.06).name).toBe('Gleisbett')
    expect(fork(5099.35, -1222.47).material).toBe(kind.lawn)
    const hardt = visit(8005)
    expect(hardt(5143.1, -1162.4).name).toBe('Asphalt')
    expect(hardt(5143.1, -1163.1).name).toBe('Fußwege')
    const link = new Path(
      [
        { x: 5133.1, z: -1156.6, y: 0 },
        { x: 5137.8, z: -1153.2, y: 0 },
      ],
      false,
    )
    for (const p of link.sections(0.1)) {
      expect(hardt(p.x, p.z).name).toBe('Fußwege')
      const q = offset(p, -1.2)
      expect(['Nebenstraßen', 'Asphalt']).toContain(hardt(q.x, q.z).name)
    }
  } finally {
    life.dispose()
    town.dispose()
    road.dispose()
  }
}, 30000)
