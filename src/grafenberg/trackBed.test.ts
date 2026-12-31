import { Group, Mesh, MeshStandardMaterial, Raycaster } from 'three'
import { expect, it } from 'vitest'
import { offset } from '../world/path'
import { buildingGround } from './buildingGround'
import { course, field } from './site.fixture'
import { trackBed } from './trackBed'

it('continues under both rails at the three stops without reaching into the cycleway', () => {
  const road = { root: new Group(), asphalt: new MeshStandardMaterial({ vertexColors: true }) }
  const update = trackBed(course, field, road)!
  const ray = new Raycaster()
  ray.ray.direction.set(0, -1, 0)
  const ground = buildingGround(field)
  const mesh = road.root.children[0] as Mesh
  expect(mesh.material).toBe(road.asphalt)
  // Midway between tracks and just beyond the far rail, read across
  // the surveyed cross sections. Test actual indexed triangles.
  for (const [station, far] of [
    [3790, 7.1],
    [8400, 7.4],
    [8445, 7.25],
    [8665, 9.85],
    [8705, 7.0],
  ]) {
    const lane = course.at(station, 3.8)
    update(lane.x, lane.z)
    expect(mesh.visible).toBe(true)
    for (let r = 3.15; r < far; r += 0.2) {
      const { x, z } = offset(lane, -r)
      const height = ground(x, z)
      ray.ray.origin.set(x, height + 2, z)
      expect(ray.intersectObject(mesh)[0]?.point.y).toBeCloseTo(height + 0.058, 3)
    }
    const { x, z } = offset(lane, -1.95)
    ray.ray.origin.set(x, lane.y + 2, z)
    expect(ray.intersectObject(mesh)).toHaveLength(0)
  }
  update(-2000, -5000)
  expect(mesh.visible).toBe(false)
  mesh.geometry.dispose()
  road.asphalt.dispose()
})
