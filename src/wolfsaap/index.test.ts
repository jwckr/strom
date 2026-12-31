import { expect, it } from 'vitest'
import { cost, field, visit } from '../grafenberg/site.fixture'
import { strips, wolfsaap } from '.'
import { thermal } from './glider'

it('follows both grass strips and grounds the sailplane at dusk', () => {
  for (const [i, strip] of strips.entries())
    expect(Math.hypot(strip.east - strip.x, strip.south - strip.z)).toBeCloseTo(i ? 420.51 : 1083.18, 1)
  const stage = wolfsaap(field)
  stage.update(5850, -3880, 18)
  const day = cost(stage.root)
  stage.setDusk(true)
  expect(cost(stage.root).triangles).toBeLessThan(day.triangles)
  expect(cost(stage.root).triangles).toBeGreaterThan(6000)
  stage.setDusk(false)
  visit(stage, 16430, 8000, 15)
})

it('flies along the tangent of a coordinated turn above the terrain', () => {
  let clearance = Infinity
  for (let t = 0; t < 67; t += 0.5) {
    const a = thermal(t - 0.01),
      b = thermal(t + 0.01),
      p = thermal(t)
    const speed = Math.hypot(b.x - a.x, b.z - a.z) / 0.02
    expect((b.x - a.x) / 0.02).toBeCloseTo(speed * Math.sin(p.yaw), 4)
    expect((b.z - a.z) / 0.02).toBeCloseTo(speed * Math.cos(p.yaw), 4)
    expect((b.y - a.y) / 0.02).toBeCloseTo(-speed * Math.tan(p.pitch), 4)
    expect(Math.tan(p.bank) * 9.81).toBeCloseTo(speed ** 2 / 255, 4)
    clearance = Math.min(clearance, p.y - field.ground(p.x, p.z))
  }
  expect(clearance).toBeGreaterThan(90)
})
