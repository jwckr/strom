import { describe, expect, it } from 'vitest'
import { circuits, type Circuit } from '../world/course'
import { rideCamera } from '../world/rideCamera'
import { horizontal } from '../world/path'
import { createCyclingLife } from './index'

function approach(course: Circuit, start: number) {
  const life = createCyclingLife(course, () => -1)
  function frame(t: number) {
    const p = course.at(start + 9 * t)
    life.update(p.x, p.z, t)
    return life.sidePass
  }
  return { life, frame }
}

describe('camera clearance for passing bicycles', () => {
  it('comes in gently on approach and lets the last wheel clear before easing back', () => {
    const { life, frame } = approach(circuits.long, 9370)
    try {
      expect(frame(0)).toBe(0)
      let previous = 0
      for (let i = 1; i <= 225; i++) {
        const amount = frame(i / 30)
        expect(amount).toBeGreaterThanOrEqual(previous)
        expect(amount - previous).toBeLessThan(0.03)
        previous = amount
      }
      expect(previous).toBe(1)
      // The trailing rider is still just behind the side camera.
      expect(frame(8.12)).toBe(1)
      expect(frame(8.12)).toBe(1)
      const release = frame(9.2)
      expect(release).toBeGreaterThan(0)
      expect(release).toBeLessThan(1)
      expect(life.root.visible).toBe(false)
      expect(frame(11.5)).toBe(0)
    } finally {
      life.dispose()
    }
  })

  it('avoids a stale pan when seeking back through a replay', () => {
    const { life, frame } = approach(circuits.long, 7060)
    try {
      frame(0)
      expect(frame(8.4)).toBe(1)
      expect(frame(0)).toBe(0)
    } finally {
      life.dispose()
    }
  })

  it('stays out on the broad Havelchaussee where the two lanes are well apart', () => {
    const { life, frame } = approach(circuits.havel, 7610)
    try {
      expect(frame(0)).toBe(0)
      expect(frame(7.25)).toBe(0)
      expect(life.root.visible).toBe(true)
    } finally {
      life.dispose()
    }
  })

  it('only adapts the side view and keeps camera distance and lens stable', () => {
    const course = circuits.long
    const s = 7134
    const p = course.at(s)
    const regular = rideCamera(course, s, 'side')
    const passing = rideCamera(course, s, 'side', false, p, 1)
    expect(horizontal(p, passing.eye)).toBeCloseTo(horizontal(p, regular.eye), 1)
    expect(horizontal(passing.eye, regular.eye)).toBeGreaterThan(2)
    expect(passing.fov).toBe(regular.fov)
    expect(passing.target.y).toBe(regular.target.y)
    expect(horizontal(p, passing.target)).toBeCloseTo(horizontal(p, regular.target), 2)
    expect(horizontal(passing.target, regular.target)).toBeGreaterThan(0.3)
    expect(rideCamera(course, s, 'side', true, p, 1)).toEqual(regular)
    for (const view of ['chase', 'wide', 'cockpit'] as const) {
      expect(rideCamera(course, s, view, false, p, 1)).toEqual(rideCamera(course, s, view, false, p))
    }
  })
})
