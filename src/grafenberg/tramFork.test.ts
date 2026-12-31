import { Group, Mesh, MeshStandardMaterial, Raycaster } from 'three'
import { expect, it } from 'vitest'
import { offset } from '../world/path'
import { course, field } from './site.fixture'
import { streetLife } from './streetLife'
import { trackBed } from './trackBed'

it('fills the gaps at the tram fork without paving the grass track or raising the ride', () => {
  const root = new Group()
  const asphalt = new MeshStandardMaterial({ vertexColors: true })
  const update = trackBed(course, field, { root, asphalt })!
  const p = course.at(7912)
  update(p.x, p.z)
  const ray = new Raycaster()
  ray.ray.direction.set(0, -1, 0)
  function bed(x: number, z: number) {
    ray.ray.origin.set(x, 130, z)
    return ray.intersectObject(root)[0]?.point.y
  }
  // Asphalt between the mapped ribbons, at both through tracks and the turnout.
  for (const [x, z] of [
    [5075.09, -1215.35],
    [5080.02, -1217.4],
    [5082.22, -1210.56],
    [5086.21, -1210.67],
    [5088.88, -1215.16],
    [5072.23, -1210.56],
    [5083.39, -1200.95],
    [5084.36, -1209],
    [5077.63, -1216.9],
    [5087.32, -1203.4],
    [5094.65, -1198.82],
    [5103.21, -1202.97],
    [5102.08, -1221.25],
  ])
    expect(bed(x, z), [x, z].join()).toBeDefined()
  // Narrow grass island beside the crossing, then grass between the rails.
  expect(bed(5099.35, -1222.47)).toBeUndefined()
  expect(bed(5113.69, -1220.49)).toBeUndefined()
  // Probe the actual rail heads at the lowest clearances on the western arm.
  const scene = streetLife(course, field)
  scene.update(p.x, p.z)
  const meshes = scene.root.children.filter((m) => m.visible)
  for (const [x, z] of [
    [5067.333, -1213.353],
    [5072.041, -1212.697],
    [5070.089, -1213.013],
    [5071.904, -1202.803],
  ]) {
    const y = bed(x, z)
    ray.ray.origin.set(x, 130, z)
    const head = ray.intersectObjects(meshes)[0]?.point.y
    expect(head - y, [x, z].join()).toBeGreaterThan(0.004)
    expect(head - y).toBeLessThan(0.025)
  }
  scene.dispose()
  for (let s = 7890; s <= 7965; s++) {
    const a = course.ride(s, 3.8)
    for (const r of [-1.95, 0, 1.95]) {
      const q = offset(a, r)
      expect(bed(q.x, q.z) ?? -Infinity).toBeLessThan(q.y - 0.01)
    }
  }
  update(-2000, -5000)
  const mesh = root.children[0] as Mesh
  expect(mesh.visible).toBe(false)
  mesh.geometry.dispose()
  asphalt.dispose()
})
