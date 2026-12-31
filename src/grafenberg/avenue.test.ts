import { Mesh, Raycaster, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { Masonry, netting, Wall } from '../twin/relief'
import { avenueDetails } from './avenue'
import { buildingGround } from './buildingGround'
import { field } from './site.fixture'

function elevation(startX: number) {
  const {
    edge: [x, z, a, b],
    decorate,
  } = avenueDetails.find(({ edge }) => edge[0] === startX)!
  const width = Math.hypot(a - x, b - z)
  const batch = new Masonry(0.075)
  const terrain = buildingGround(field)
  const wall = new Wall(batch, 0, 0, 1, 0, width, () => [0, 0])
  decorate(wall)
  const mesh = new Mesh(batch.finish(true))
  const { color, surface } = mesh.geometry.attributes
  function front(u: number, y: number) {
    const ray = new Raycaster(new Vector3(u, y, 2), new Vector3(0, 0, -1))
    const [hit] = ray.intersectObject(mesh)
    const i = hit.face!.a
    return { depth: hit.point.z, kind: surface.getZ(i), light: color.getX(i) }
  }
  return {
    front,
    wall,
    ground: (u: number) => terrain(x + (u * (a - x)) / width, z + (u * (b - z)) / width),
  }
}

it('sets the door back inside the jambs and carries it over the plinth to the ground', () => {
  const { front, ground } = elevation(2137.23)
  const base = ground(10.04)
  const lintel = front(10.04, 15.3)
  const jamb = front(9.12, 13)
  expect(lintel.depth).toBeGreaterThan(jamb.depth)
  for (const height of [0.03, 0.5, 1.3, 2.1, 3.3]) {
    const leaf = front(10.04, base + height)
    expect(leaf.depth).toBeGreaterThan(front(8, base + height).depth)
    expect(leaf.depth).toBeLessThan(jamb.depth)
  }
})

it('shows lighter scaffold bays and bracing through the cloth without exposing windows', () => {
  const turn = elevation(2040)
  expect(turn.front(5, 18).light).toBeGreaterThan(turn.front(9, 18).light)
  const { front, wall } = elevation(2046.47)
  expect(wall.openings).toHaveLength(0)
  const clear = front(11, 20.5)
  expect(clear.kind).toBe(netting)
  expect(clear.light).toBeGreaterThan(front(8, 20.5).light)
  expect(clear.light).toBeGreaterThan(front(11, 12.5).light)
  const brace = front(15.9, 18.55)
  expect(brace.kind).toBe(netting)
  expect(brace.depth).toBeGreaterThan(front(15.9, 18.2).depth)
  expect(brace.depth).toBeLessThan(front(17.19, 18.55).depth)
})
