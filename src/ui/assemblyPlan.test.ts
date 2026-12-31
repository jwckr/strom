import { describe, expect, it } from 'vitest'
import { circuits } from '../world/course'
import { assemblyPlan } from './assemblyPlan'

describe('route sketch during assembly', () => {
  for (const course of Object.values(circuits)) {
    it('uses the selected start and keeps every deck inside the frame for ' + course.title, () => {
      const first = assemblyPlan(course, 0)
      const other = assemblyPlan(course, course.length / 2)
      const after = assemblyPlan(course, course.length)
      expect(other.start).not.toEqual(first.start)
      expect(after.start).toEqual(first.start)
      expect(other.water).toMatch(/^(?:M[^Z]+Z)+$/)
      if (course.id === 'seentour')
        expect(other.water.match(/M/g)).toHaveLength(course.geography.basins.length)
      expect(other.route).not.toBe(other.base)
      const path = other.route.match(/-?\d+\.\d+/g)!.map(Number)
      expect(path.length).toBeGreaterThan(800)
      expect(path[0]).toBeCloseTo(other.start[0], 0)
      expect(path[1]).toBeCloseTo(other.start[1], 0)
      expect(path.every((value, i) => value > 14 && value < (i % 2 ? 346 : 586))).toBe(true)
      expect(other.pins).not.toMatch(/NaN|Infinity/)
    })
  }
})
