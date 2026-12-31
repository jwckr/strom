import { Group, Mesh, MeshStandardMaterial, Triangle, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { offset } from '../world/path'
import { lowBuilding } from './aaper'
import { buildingGround } from './buildingGround'
import { course, field } from './site.fixture'
import { buildings } from './sites.json'
import { district } from './town'

it('matches only the two complete footprints, even beside the adjoining roof', () => {
  expect(buildings.map(lowBuilding).filter(Boolean).sort()).toEqual([1, 2])
  for (const index of [4149, 4069]) {
    const row = buildings[index].slice()
    row[row.length - 1]++
    expect(lowBuilding(row)).toBeUndefined()
  }
})

it('uses one low facade per site, reaching the ground at the approach and under the flat roof', async () => {
  const road = { root: new Group(), asphalt: new MeshStandardMaterial() }
  const ground = buildingGround(field)
  const town = await district(
    field,
    async () => {},
    { buildings: [buildings[4149], buildings[4069]], streets: [] },
    road,
  )
  const triangle = new Triangle()
  const peaks = [-Infinity, -Infinity]
  let fronts = 0
  for (const mesh of town.root.children) {
    if (!(mesh instanceof Mesh) || !['Fassaden', 'Dächer'].includes(mesh.name)) continue
    const { position: p, uv } = mesh.geometry.attributes
    const hut = p.getX(0) > 4900
    const site = hut ? 0 : 1
    for (let i = 0; i < p.count; i += 3) {
      triangle.setFromAttributeAndIndices(p, i, i + 1, i + 2)
      expect(triangle.getArea()).toBeGreaterThan(0.001)
      peaks[site] = Math.max(peaks[site], triangle.a.y, triangle.b.y, triangle.c.y)
    }
    if (mesh.name !== 'Fassaden') continue
    fronts++
    expect(p.count).toBe(6)
    const a = new Vector3().fromBufferAttribute(p, 0)
    const b = new Vector3().fromBufferAttribute(p, 5)
    expect(a.distanceTo(b)).toBeCloseTo(hut ? 6.22 : 4.1, 2)
    expect(p.getY(1)).toBeCloseTo(hut ? 80.2 : 19.06, 2)
    for (let i = 0; i < 6; i++) {
      expect(Math.floor(uv.getX(i) * 4)).toBe(site + 1)
      expect(Math.floor(uv.getY(i) * 9)).toBe(0)
    }
    if (hut) {
      const path = offset(course.at(17466, 3.8), 7)
      const mid = a.clone().lerp(b, 0.5)
      expect(Math.hypot(path.x - mid.x, path.z - mid.z)).toBeLessThan(0.5)
    } else {
      expect(a.x).toBeCloseTo(3801.9)
      expect(a.z).toBeCloseTo(-2787.6)
    }
    for (let i = 0; i <= 30; i++) {
      const { x, y, z } = a.clone().lerp(b, i / 30)
      expect(y).toBeLessThan(Math.min(ground(x, z), field.ground(x, z)))
    }
  }
  town.dispose()
  road.asphalt.dispose()
  expect(fronts).toBe(2)
  expect(peaks[0]).toBeCloseTo(83.04)
  expect(peaks[1]).toBeCloseTo(19.67)
})
