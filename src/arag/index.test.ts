import { expect, it } from 'vitest'
import { cost, course, field, visit } from '../grafenberg/site.fixture'
import { aragTower, depth, tower } from '.'
import { junction } from './junction'

it('retains the curved, double-height crown all the way to the finish', () => {
  const stage = aragTower()
  const atFinish = course.at(0)
  stage.update(atFinish.x, atFinish.z)
  const close = cost(stage.root)
  stage.update(tower.x + 1850, tower.z)
  expect(cost(stage.root).triangles).toBeGreaterThan(0)
  expect(cost(stage.root).triangles).toBeLessThan(close.triangles)
  expect(depth(0)).toBeGreaterThan(depth(30))
  const box = visit(stage, 21835, 5080, 6)
  expect(box.max.y).toBeCloseTo(135, 0)
  expect(course.project(tower).separation).toBeCloseTo(72.64, 0)
})

it('keeps the hoarding and canal railings at the junction', () => {
  const box = visit(junction(field), 21844, 6400, 4)
  expect(box.min.x).toBeLessThan(2130)
  expect(box.max.x).toBeGreaterThan(2280)
})
