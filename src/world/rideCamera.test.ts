import { describe, it, expect } from 'vitest'
import { circuits, havelViews } from './course'
import { homeCamera, leftClearance, rideCamera } from './rideCamera'
import type { XYZ } from './path'

const difference = (a: XYZ, b: XYZ) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

it('keeps Grafenberg shot settings separate from the Seentour palace view', () => {
  const { grafenberg, seentour } = circuits
  const p = grafenberg.at(21796)
  const shot = { angle: -0.15, height: 0.35, fov: 65, shift: -0.2 }
  const tower = homeCamera(grafenberg, p, 21796, false, 0, true, shot)
  expect(tower.eye.y - p.y).toBeCloseTo(shot.height)
  expect(tower.fov).toBe(shot.fov)
  const q = seentour.at(21445)
  const palace = homeCamera(seentour, q, 21445, false, 0, true)
  expect(palace.target.y - q.y).toBeCloseTo(1.49)
  expect(palace.fov).toBeCloseTo(52)
  expect(homeCamera(grafenberg, p, 21796, false, 0, true).fov).toBeCloseTo(42.8)
})

describe('camera clearance and continuity', () => {
  it('uses the riverfront width, leaving room for the wall and bridge fittings', () => {
    for (const s of [2827, 2901, 5972, 6568]) expect(leftClearance(circuits.city, s)).toBeLessThan(1.7)
    for (const s of [2901, 7887, 9977, 10643, 10876])
      expect(leftClearance(circuits.north, s)).toBeLessThan(1.7)
    expect(leftClearance(circuits.long, 28034)).toBeLessThan(2.55)
    expect(leftClearance(circuits.city, 4230)).toBe(2.8)
    expect(leftClearance(circuits.long, 25000)).toBe(2.8)
  })
  it('keeps the side lens inside the north loop handrails, including both ends of each ramp', () => {
    const route = circuits.long
    expect(route.geography.spans).toHaveLength(3)
    for (const { from, to } of route.geography.spans) {
      // The camera is behind the rider. Check at the eye's location, including
      // the few metres after the rear wheel leaves the final rail.
      let furthest = 0
      for (let d = from - 2; d <= to + 2; d += 0.5) {
        const eye = rideCamera(route, d + 3.85, 'side').eye
        const base = route.position(d)
        furthest = Math.max(furthest, Math.hypot(eye.x - base.x, eye.z - base.z))
      }
      expect(furthest).toBeLessThan(1.4)
      expect(leftClearance(route, from - 100)).toBeCloseTo(2.8)
      expect(leftClearance(route, to + 100)).toBeCloseTo(2.8)
      expect(leftClearance(route, from - 40)).toBeGreaterThan(1.4)
      expect(leftClearance(route, to + 40)).toBeLessThan(2.8)
    }
  })
  it('transitions smoothly across the stadium pan, including its endpoint heights', () => {
    for (const spot of [1885 - 217, 1885, 1885 + 217, 33410 - 280, 33410, 33410 + 280]) {
      for (const view of ['chase', 'wide'] as const) {
        const prev = rideCamera(circuits.long, spot - 0.001, view)
        const next = rideCamera(circuits.long, spot + 0.001, view)
        expect(difference(next.eye, prev.eye)).toBeLessThan(0.004)
        expect(difference(next.target, prev.target)).toBeLessThan(0.004)
      }
    }
    const stadium = rideCamera(circuits.long, 1885, 'chase')
    const stable = rideCamera(circuits.long, 1885, 'chase', true)
    expect(difference(stable.eye, stadium.eye)).toBeGreaterThan(2)
  })
  it('does not jump at the start line or after a second lap', () => {
    for (const track of Object.values(circuits)) {
      for (const view of ['chase', 'wide', 'side', 'cockpit'] as const) {
        for (const s of [0, 1885, 3100, 4407]) {
          const a = rideCamera(track, s, view),
            b = rideCamera(track, s + track.length * 2, view)
          expect(difference(a.eye, b.eye)).toBeLessThan(1e-6)
          expect(difference(a.target, b.target)).toBeLessThan(1e-6)
        }
      }
    }
  })
  it('frames both sides of the marina only in moving follow cameras', () => {
    for (const track of [circuits.city, circuits.north]) {
      for (const s of [1545, 1640]) {
        for (const view of ['side', 'cockpit'] as const)
          expect(rideCamera(track, s, view)).toEqual(rideCamera(track, s, view, true))
        for (const view of ['chase', 'wide'] as const) {
          const normal = rideCamera(track, s, view, true)
          const focused = rideCamera(track, s + track.length, view)
          expect(focused.eye.y - normal.eye.y).toBeGreaterThan(0.5)
        }
      }
      for (const s of [1503, 1543, 1550, 1590, 1591, 1632, 1658, 1699]) {
        const a = rideCamera(track, s - 0.001, 'chase')
        const b = rideCamera(track, s + 0.001, 'chase')
        expect(difference(a.eye, b.eye)).toBeLessThan(0.004)
        expect(difference(a.target, b.target)).toBeLessThan(0.004)
        expect(Math.abs(a.fov - b.fov)).toBeLessThan(0.00001)
      }
    }
  })
  it('frames Havel highlights continuously and preserves fixed views and reduced motion', () => {
    const track = circuits.havel
    for (const centre of Object.values(havelViews)) {
      for (const view of ['side', 'cockpit'] as const)
        expect(rideCamera(track, centre, view)).toEqual(rideCamera(track, centre, view, true))
      for (const view of ['chase', 'wide'] as const) {
        const normal = rideCamera(track, centre, view, true)
        const focused = rideCamera(track, centre, view)
        expect(difference(focused.target, normal.target)).toBeGreaterThan(0.9)
        for (let s = centre - 145; s <= centre + 144; s++) {
          const a = rideCamera(track, s - 0.001, view)
          const b = rideCamera(track, s + 0.001, view)
          expect(difference(a.eye, b.eye)).toBeLessThan(0.004)
          expect(difference(a.target, b.target)).toBeLessThan(0.004)
          expect(Math.abs(a.fov - b.fov)).toBeLessThan(0.0004)
        }
      }
    }
  })
  it('passes the kiosk on an unbroken line and leaves manual cameras alone', () => {
    for (const track of [circuits.city, circuits.north]) {
      for (const view of ['side', 'cockpit'] as const) {
        expect(rideCamera(track, -690, view)).toEqual(rideCamera(track, -690, view, true))
      }
      for (const view of ['wide', 'chase'] as const) {
        const centre = rideCamera(track, -690, view)
        const straight = rideCamera(track, -690, view, true)
        expect(Math.hypot(centre.eye.x - straight.eye.x, centre.eye.z - straight.eye.z)).toBeCloseTo(
          1.98,
        )
        for (const s of [-750, -704, -685, -639]) {
          const a = rideCamera(track, s - 0.005, view),
            b = rideCamera(track, s + 0.005, view)
          expect(Math.hypot(a.eye.x - b.eye.x, a.eye.z - b.eye.z)).toBeLessThan(0.013)
        }
      }
    }
  })
})
