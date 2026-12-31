import { Group, MeshStandardMaterial, ShaderLib, SkinnedMesh, type WebGLRenderer } from 'three'
import { expect, it } from 'vitest'
import { circuits } from '../world/course'
import { lamplight } from '../world/lamplight'
import { Joint } from './form'
import { createCyclingLife } from './index'

function checkLens(bike: SkinnedMesh, life: ReturnType<typeof createCyclingLife>) {
  const g = bike.geometry
  const { color, normal, skinIndex } = g.attributes
  const lens = new Set<number>()
  for (let i = 0; i < color.count; i++) {
    if (color.getX(i) <= 1) continue
    expect(normal.getZ(i)).toBeCloseTo(-1)
    expect(skinIndex.getX(i)).toBe(Joint.frame)
    expect(color.getY(i)).toBe(color.getX(i))
    expect(color.getZ(i)).toBe(color.getX(i))
    lens.add(i)
  }
  expect(lens.size).toBe(8)
  const lit = g.drawRange.count
  expect(lit).toBe(g.index!.count)
  life.setDusk(false)
  const day = g.drawRange.count
  expect(day).toBeLessThan(lit)
  expect(g.index!.array.subarray(0, day).some((i) => lens.has(i))).toBe(false)
  life.setDusk(true)
  Reflect.apply(bike.onBeforeShadow, bike, [])
  expect(g.drawRange.count).toBe(day)
  Reflect.apply(bike.onAfterShadow, bike, [])
  expect(g.drawRange.count).toBe(lit)
}

it('switches Grafenberg headlights in all three detail levels, including both bikes of a pair', () => {
  const life = createCyclingLife(circuits.grafenberg, () => -100)
  try {
    life.setDusk(true)
    const seen = new Set<number>()
    for (const [start, speed] of [
      [0, 5.2],
      [810, 4.3],
      [1990, 5.3],
      [16060, 7.6],
    ]) {
      const p = circuits.grafenberg.at(start)
      life.update(p.x, p.z, 0, start)
      for (const gap of [85, 35, 7]) {
        life.update(p.x, p.z, ((start ? 126 : 98) - gap) / speed, start)
        const bikes = life.root.children.filter(
          (m): m is SkinnedMesh => m instanceof SkinnedMesh && m.visible,
        )
        expect(bikes).toHaveLength(start === 16060 ? 2 : 1)
        for (const bike of bikes) {
          checkLens(bike, life)
          seen.add(bike.geometry.id)
        }
      }
    }
    expect(seen.size).toBe(5 * 3)
  } finally {
    life.dispose()
  }
})

it('preserves the near view mask and street lighting and lights the fading copy only on Grafenberg', () => {
  for (const course of [circuits.grafenberg, circuits.havel]) {
    const life = createCyclingLife(course, () => -100)
    const lights = lamplight([life], new Group())
    try {
      life.setDusk(true)
      for (const bike of life.warmup()) {
        if (!(bike instanceof SkinnedMesh)) continue
        const material = bike.material as MeshStandardMaterial
        const shader = { ...ShaderLib.standard, uniforms: {} }
        material.onBeforeCompile(
          shader as Parameters<typeof material.onBeforeCompile>[0],
          {} as WebGLRenderer,
        )
        expect(shader.fragmentShader.includes('totalEmissiveRadiance = diffuseColor.rgb')).toBe(
          course.id === 'grafenberg',
        )
        if (!material.alphaHash) {
          expect(shader.uniforms).toHaveProperty('companionOpacity')
          expect(shader.uniforms).toHaveProperty('lampFront')
        }
      }
    } finally {
      lights.dispose()
      life.dispose()
    }
  }
})
