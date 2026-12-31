import { expect, it } from 'vitest'
import { course, field, visit } from '../grafenberg/site.fixture'
import { eisstadion, ice, zooteich } from '.'

it('keeps the ice rink on the Brehmstraße side of the park', () => {
  const box = visit(eisstadion(), 1687, 1600, 5)
  expect(box.max.y).toBeCloseTo(24.5, 0)
  expect(course.project(ice).separation).toBeGreaterThan(88)
})

it('keeps the waterbirds over the lake bed around a full cycle', () => {
  const stage = zooteich()
  const { x, y, z } = stage.root.position
  const flock = stage.root.children[0].children.filter((b) => b.type === 'Group')
  expect(flock).toHaveLength(5)
  let depth = Infinity
  for (let t = 0; t < 46; t += 0.1) {
    stage.update(x, z, t)
    for (const { position: p } of flock) depth = Math.min(depth, y - field.ground(x + p.x, z + p.z))
  }
  expect(depth).toBeGreaterThan(0.5)
  visit(stage, 1560, 4800, 16)
})
