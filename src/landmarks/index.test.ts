import { Box3, Group, Mesh, Points, type BufferGeometry, type PointsMaterial } from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLandmarks, locations } from './index'
import { FADE_IN_MS } from './rheinturm'

describe('Düsseldorfer Landmarken', () => {
  let scene: ReturnType<typeof createLandmarks>
  beforeEach(() => { scene = createLandmarks() })
  afterEach(() => scene.dispose())

  it('uses the same ground anchors for rendering and exclusions', () => {
    expect(locations).toHaveLength(9)
    expect(new Set(locations.map(p => p.name)).size).toBe(locations.length)
    for (const { name, x, y, z } of locations) {
      const landmark = scene.root.getObjectByName(name)!
      expect(landmark.position.toArray()).toEqual([x, y, z])
      const bounds = new Box3().setFromObject(landmark)
      expect(bounds.min.y).toBeCloseTo(0)
      if (name === 'Rheinturm') expect(bounds.max.y).toBeCloseTo(246.5)
      if (name === 'Stadttor') expect(bounds.max.y).toBeCloseTo(78.55)
    }
  })

  it('bounds the cost even with every site at full detail', () => {
    let calls = 0, triangles = 0
    scene.root.traverse(object => {
      if (!(object instanceof Mesh || object instanceof Points)) return
      calls++
      const geometry: BufferGeometry = object.geometry
      expect(geometry.groups).toHaveLength(0)
      for (const attribute of Object.values(geometry.attributes)) {
        expect(attribute.array.every(Number.isFinite)).toBe(true)
      }
      if (object instanceof Mesh) {
        const index = geometry.getIndex()!
        expect(index.array.every(i => i < geometry.getAttribute('position').count)).toBe(true)
        triangles += index.count / 3
      }
    })
    expect(calls).toBeLessThan(45)
    expect(triangles).toBeLessThan(100_000)
  })

  it('switches draw ranges without replacing buffers and culls distant sites', () => {
    const tower = scene.root.getObjectByName('Rheinturm') as Mesh
    const { x, z } = tower.position
    const geometry = tower.geometry
    const counts = [0, 400, 1200].map(distance => {
      scene.update(x + distance, z, 0)
      expect(tower.visible).toBe(true)
      expect(tower.geometry).toBe(geometry)
      return geometry.drawRange.count
    })
    expect(counts[0]).toBeGreaterThan(counts[1])
    expect(counts[1]).toBeGreaterThan(counts[2])
    scene.update(10_000, 10_000, 0)
    expect(scene.root.children.every(site => !site.visible)).toBe(true)
  })

  it('advances the six decimal banks once per second and rolls over at midnight', () => {
    const dots = scene.root.getObjectByName('Lichtzeitpegel') as Points
    const colors = dots.geometry.getAttribute('color')
    const digits = () => {
      let i = 0
      return [9, 5, 9, 5, 9, 2].map(n => {
        let digit = 0
        for (let j = 0; j < n; j++) if (colors.getX(i++) > 0) digit++
        return digit
      })
    }
    expect(digits()).toEqual([7, 3, 4, 2, 9, 1])
    scene.update(0, 0, 3.2)
    expect(digits()).toEqual([0, 4, 4, 2, 9, 1])
    scene.update(0, 0, 4 * 3600 + 35 * 60 + 23)
    expect(digits()).toEqual([0, 0, 0, 0, 0, 0])
  })

  describe('Lichtzeitpegel and daylight', () => {
    const { x, z } = locations[0]
    let ms = 0
    let dots: Points<BufferGeometry, PointsMaterial>
    beforeEach(() => {
      ms = 5000
      vi.spyOn(performance, 'now').mockImplementation(() => ms)
      dots = scene.root.getObjectByName('Lichtzeitpegel') as typeof dots
    })
    afterEach(() => { vi.restoreAllMocks() })
    const shine = () => dots.visible ? dots.material.opacity : 0
    // The first lamp of the seconds bank, on at 19:24:37.
    const mirrored = () => scene.reflectionLights[3]

    it('stays dark by day and at sunset, while the time runs on unseen', () => {
      scene.setDusk(false)
      for (const seconds of [0, 1, 7200]) {
        scene.update(x + 300, z, seconds)
        expect(shine()).toBe(0)
      }
    })

    it('shows the full clock in the first frame of a ride that starts at night', () => {
      scene.setDusk(true)
      scene.update(x + 300, z, 0)
      expect(shine()).toBe(1)
      expect(mirrored()).toBeCloseTo(.29 * 5)
    })

    it('comes up softly while the clock stands still, together with its reflection', () => {
      scene.update(x + 300, z, 0)
      scene.setDusk(true)
      const levels: number[] = []
      const glints: number[] = []
      for (let i = 0; i <= 20; i++) {
        scene.update(x + 300, z, 0)
        levels.push(shine())
        glints.push(mirrored())
        ms += FADE_IN_MS / 20
      }
      expect(levels[0]).toBe(0)
      expect(levels[20]).toBe(1)
      for (let i = 1; i <= 20; i++) {
        expect(levels[i]).toBeGreaterThan(levels[i - 1])
        expect(levels[i] - levels[i - 1]).toBeLessThan(.15)
      }
      glints.forEach((value, i) => expect(value).toBeCloseTo(.29 * 5 * levels[i]))
      // Repeating the same light must not restart it.
      scene.setDusk(true)
      scene.update(x + 300, z, 0)
      expect(shine()).toBe(1)
    })

    it('announces every step of the fade to the mirror and nothing afterwards', () => {
      scene.setDusk(true)
      scene.update(x + 300, z, 0)
      scene.setDusk(false)
      scene.update(x + 300, z, 0)
      scene.setDusk(true)
      scene.update(x + 300, z, 0)
      const before = scene.reflectionRevision
      ms += FADE_IN_MS / 2
      scene.update(x + 300, z, 0)
      expect(scene.reflectionRevision).toBe(before + 1)
      ms += FADE_IN_MS
      scene.update(x + 300, z, 0)
      expect(scene.reflectionRevision).toBe(before + 2)
      ms += FADE_IN_MS
      scene.update(x + 300, z, 1)
      expect(scene.reflectionRevision).toBe(before + 2)
    })

    it('goes out at once by daylight and returns with the current time', () => {
      scene.setDusk(true)
      scene.update(x + 300, z, 0)
      scene.setDusk(false)
      expect(shine()).toBe(0)
      scene.update(x + 300, z, 3.2)
      expect(shine()).toBe(0)
      scene.setDusk(true)
      ms += FADE_IN_MS
      scene.update(x + 300, z, 3.2)
      expect(shine()).toBe(1)
      // 19:24:40 has no single seconds left, but four tens.
      const colors = dots.geometry.getAttribute('color')
      expect([0, 9, 12, 13].map(i => colors.getX(i))).toEqual([0, 5, 5, 0])
      expect(mirrored()).toBe(0)
      expect(scene.reflectionLights[6 * 9 + 3]).toBeCloseTo(.29 * 5)
    })

    it('settles on a cut to another place', () => {
      scene.update(x + 300, z, 0)
      scene.setDusk(true)
      scene.update(x + 300.2, z, 0)
      expect(shine()).toBe(0)
      scene.update(x + 900, z, 0)
      expect(shine()).toBe(1)
    })
  })

  it('detaches from the parent and frees all GPU resources exactly once', () => {
    const parent = new Group().add(scene.root)
    const resources = new Set<{ dispose(): void }>()
    scene.root.traverse(object => {
      if (!(object instanceof Mesh || object instanceof Points)) return
      resources.add(object.geometry)
      resources.add(object.material)
    })
    const spies = [...resources].map(resource => vi.spyOn(resource, 'dispose'))
    scene.dispose()
    scene.dispose()
    expect(parent.children).toHaveLength(0)
    expect(scene.root.children).toHaveLength(0)
    for (const spy of spies) expect(spy).toHaveBeenCalledTimes(1)
  })
})
