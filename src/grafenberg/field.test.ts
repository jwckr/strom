import { expect, it } from 'vitest'
import { course, field } from './site.fixture'
import { walkers } from './people'
import { spans } from '../grafenberg-course'
import { offset } from '../world/path'

it('seats both shoulders on the hillside without filling the three channels', () => {
  let worst = 0
  for (const p of course.sections(2)) {
    if (course.viaduct(p.distance)) continue
    for (const side of [-2, 0, 2]) {
      const { x, z } = offset(p, side)
      worst = Math.max(worst, Math.abs(field.ground(x, z) + 0.09 - p.y))
    }
  }
  expect(worst).toBeLessThan(0.06)
  for (const { from, to } of spans) {
    const p = course.at((from + to) / 2)
    expect(p.y - field.ground(p.x, p.z)).toBeGreaterThan(0.44)
  }
})

it('keeps walkers, runners and seated figures off the road through both turns', () => {
  const people = walkers(field.ground)
  expect(people.filter((p) => p.action === 'sit')).toHaveLength(10)
  expect(people.filter((p) => p.path)).toHaveLength(90)
  let nearest = Infinity,
    steepest = 0
  for (const walker of people) {
    if (walker.path) expect(walker.path.length).toBeGreaterThan(9)
    let lastY = walker.y
    for (const p of [walker, ...(walker.path ?? [])]) {
      nearest = Math.min(nearest, course.project(p).separation)
      steepest = Math.max(steepest, Math.abs(p.y - lastY))
      lastY = p.y
    }
  }
  // Waypoints are at most 1.05 m apart, including the end of each trip.
  expect(nearest).toBeGreaterThan(5.5)
  expect(steepest).toBeLessThanOrEqual(0.18)
})
