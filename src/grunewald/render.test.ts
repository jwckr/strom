import { readFileSync } from 'node:fs'
import { InstancedMesh, Texture, Vector3, type MeshLambertMaterial } from 'three'
import { expect, it } from 'vitest'
import { sections as havelSections } from '../havel-course'
import { treeGrowth } from '../trees/coverage'
import { forest } from '../trees/transitions'
import { TreeLayout } from '../trees/progression'
import { circuits } from '../world/course'
import { havelSites } from '../world/havelSites'
import { Path, type XYZ } from '../world/path'
import { geometry, shrubScale } from './geometry'
import { model, species } from './growth'
import { plan, type Section, type Tree } from './plan'
import { render } from './render'

const forms = species.map((_, i) => model(i))
it('erzeugt intakte, indizierte und größenbeschränkte Bäume in drei Detailstufen', () => {
  const counts = []
  for (const [i, m] of forms.entries()) {
    const tris = []
    for (const level of ['near', 'middle', 'far'] as const) {
      const geo = geometry(m, i, level)
      const n = geo.attributes.position.count
      for (const a of Object.values(geo.attributes)) {
        expect(a.count).toEqual(n)
        expect(a.array.every(Number.isFinite)).toBe(true)
      }
      expect(geo.index!.array.every((v) => v < n)).toBe(true)
      expect(geo.attributes.uv.array.every((v) => v >= 0 && v <= 1)).toBe(true)
      const t = geo.index!.count / 3
      tris.push(t)
      expect(t).toBeLessThanOrEqual(level === 'near' ? 2600 : level === 'middle' ? 520 : 2)
      geo.dispose()
    }
    counts.push(tris)
  }
  if (process.env.GRUNEWALD_ROUTE) console.log(counts)
})

it('collapses the oak rings onto their painted axes only for the solid wood transition', () => {
  const trees: Tree[] = [
    { x: 3942.9, z: -2475.1, y: 0, height: 30.1, diameter: 0.5, species: 'L' },
    { x: 4690.5, z: -4224.1, y: 0, height: 30.4, diameter: 0.5, species: 'L' },
  ]
  for (const solid of [false, true]) {
    const stage = render(trees, forms, new Texture(), solid)
    const meshes = stage.root.children as InstancedMesh[]
    for (const variant of [2, 3]) {
      const mesh = meshes.find((m) => m.name === `Grunewald L${variant} middle`)!
      const { position, endPosition } = mesh.geometry.attributes
      const surface = mesh.material as MeshLambertMaterial
      for (const pass of [surface, mesh.customDepthMaterial!])
        expect(pass.defines?.SOLID_WOOD).toBe(solid ? 1 : undefined)
      if (!solid) {
        expect(endPosition).toBe(position)
        continue
      }
      const form = forms[variant]
      const layout = new TreeLayout()
      geometry(form, variant, 'middle', layout).dispose()
      const vertex = new Vector3()
      for (const [limb, { start, sides, knots }] of layout.wood) {
        let i = start
        for (const k of knots) {
          const axis = form.limbs[limb].path[k].clone().divideScalar(form.height)
          for (let j = 0; j <= sides; j++)
            expect(vertex.fromBufferAttribute(endPosition, i++).distanceTo(axis)).toBeLessThan(1e-6)
        }
      }
    }
    stage.dispose()
  }
})

function inspect(trees: Tree[], path: Path, increment: number) {
  const texture = new Texture()
  let disposed = 0
  texture.addEventListener('dispose', () => disposed++)
  const stage = render(trees, forms, texture)
  const meshes = stage.root.children as InstancedMesh[]
  let peak = 0,
    calls = 0,
    where = 0,
    maxMain = 0
  const samples = []
  for (let m = 0; m < path.length; m += increment) {
    const p = path.at(m)
    stage.update(p.x, p.z, m / 6)
    let main = 0,
      triangles = 0,
      draws = 0
    for (const mesh of meshes) {
      if (!mesh.visible) continue
      if (mesh.count > mesh.instanceMatrix.count) throw Error('Instanzpuffer zu klein')
      const tris = (mesh.count * mesh.geometry.index!.count) / 3
      main += tris
      triangles += tris * (mesh.castShadow ? 2 : 1)
      draws += mesh.castShadow ? 2 : 1
    }
    maxMain = Math.max(main, maxMain)
    if (triangles > peak) {
      peak = triangles
      where = m
    }
    calls = Math.max(calls, draws)
    samples.push(triangles)
  }
  samples.sort((a, b) => a - b)
  stage.dispose()
  expect(disposed).toBe(1)
  expect(stage.root.children).toHaveLength(0)
  expect(calls).toBeLessThan(35)
  expect(peak).toBeLessThan(250000)
  return {
    trees: trees.length,
    calls,
    maxMain,
    peak,
    where,
    median: samples[Math.floor(samples.length / 2)],
  }
}
it('hält das Budget im dichten Mischbestand samt Schattenkarte ein und gibt den Atlas frei', () => {
  const trees: Tree[] = []
  for (let i = 0; i < 1900; i++) {
    const a = 2.4 * i,
      r = Math.sqrt(i) * 2.8 + 3
    const type = species[i % species.length]
    trees.push({
      x: Math.cos(a) * r,
      z: Math.sin(a) * r,
      y: 2,
      species: type,
      height: type === 'S' ? 2 : 21,
      diameter: 0.39,
    })
  }
  const route = new Path([
    { x: 0, y: 2, z: 0 },
    { x: 21, y: 2, z: 54 },
  ])
  expect(inspect(trees, route, 3).peak).toBeGreaterThan(100000)
})

// Last visible distance as in the vertex shader, in metres from the root.
function edgeOf({ x, z, species }: Tree) {
  const seed = x * 0.34765625 + z * 0.12890625
  return species === 'S' ? 240 / shrubScale : 220 + 880 * (seed - Math.floor(seed)) ** 3
}
// The growth of the shader itself. Its first statement only needs these names.
const grown = new Function(
  'd',
  'edge',
  `const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
  const smoothstep = (a, b, v) => { const t = clamp((v-a)/(b-a), 0, 1); return t*t*(3-2*t) }
  const sqrt = Math.sqrt, vanishing = { x: edge*.76, y: edge }
  ${treeGrowth.split(';')[0].replace('float grown =', 'return')}`,
) as (d: number, edge: number) => number

// 45 km/h at 60 frames per second, on a picture with 900 lines.
const frame = 12.5 / 60
const focal = 965

/** Compare the uploaded instances with every tree the shader would show, frame by frame. */
function approach(trees: Tree[], points: { x: number; z: number }[]) {
  const stage = render(trees, forms, new Texture())
  const meshes = stage.root.children as InstancedMesh[]
  const key = (x: number, z: number) => `${Math.fround(x)},${Math.fround(z)}`
  const around = trees.map((tree) => ({ tree, id: key(tree.x, tree.z), edge: edgeOf(tree) }))
  let before = new Set<string>()
  const result = { missing: 0, premature: 0, outside: 0, entries: 0, jump: 0 }
  for (const [i, { x, z }] of points.entries()) {
    stage.update(x, z, i / 60)
    const uploaded = new Set<string>()
    for (const { visible, count, instanceMatrix, boundingSphere } of meshes) {
      if (!visible) continue
      const { center, radius } = boundingSphere!
      const m = instanceMatrix.array
      for (let k = 0; k < 16 * count; k += 16) {
        uploaded.add(key(m[k + 12], m[k + 14]))
        const span = Math.hypot(m[k], m[k + 2])
        const top = Math.max(Math.abs(m[k + 13] - center.y), Math.abs(m[k + 13] + m[k + 5] - center.y))
        if (Math.hypot(m[k + 12] - center.x, m[k + 14] - center.z, top) + span > radius) result.outside++
      }
    }
    const shown = new Set<string>()
    for (const { tree, id, edge } of around) {
      const d = Math.hypot(tree.x - x, tree.z - z)
      if (d >= edge + 2 * forest.step && uploaded.has(id)) result.premature++
      if (d >= edge) continue
      if (!uploaded.has(id)) {
        result.missing++
        continue
      }
      shown.add(id)
      if (!i || before.has(id)) continue
      result.entries++
      result.jump = Math.max(result.jump, (grown(d, edge) * tree.height * focal) / d)
    }
    before = shown
  }
  stage.dispose()
  return result
}

it('stellt am Sichtrand der Havelrunde jeden Baum bereit, bevor der Shader ihn zeigt', async () => {
  const course = circuits.havel
  const ground = () => 10
  const trees = await plan(course, havelSections, ground, havelSites(course, ground).trees)
  for (const km of [0, 8.72, 19.8]) {
    const ride = Array.from({ length: 240 }, (_, i) => course.at(km * 1000 + i * frame))
    const { jump, entries, ...faults } = approach(trees, ride)
    expect(faults, `km ${km}`).toEqual({ missing: 0, premature: 0, outside: 0 })
    expect(entries, `km ${km}`).toBeGreaterThan(20)
    // One frame of the ride is left, about a pixel for a tree of 25 m.
    expect(jump, `km ${km}`).toBeLessThan(1.2)
  }
}, 30000)

it('findet den fernsten Baum auch in der Rasterzelle hinter dem Horizont', () => {
  // Just beyond the border of a cell, with an edge within 5 cm of the horizon.
  const x = 95.99
  const z = (0.99999 - (x * 0.34765625 - Math.floor(x * 0.34765625))) / 0.12890625
  const tree: Tree = { x, z, y: 2, species: 'K', height: 25, diameter: 0.5 }
  expect(edgeOf(tree)).toBeGreaterThan(1099.95)
  const ride = Array.from({ length: 12 }, (_, i) => ({ x: 1196.05 - i * frame, z }))
  const result = approach([tree], ride)
  expect(result).toMatchObject({ missing: 0, premature: 0, outside: 0, entries: 1 })
})

const filename = process.env.GRUNEWALD_ROUTE
it.skipIf(!filename)(
  'vermisst die reale Runde in Schritten von fünf Metern',
  async () => {
    const data = JSON.parse(readFileSync(filename!, 'utf8')) as {
      route: XYZ[]
      sections: Section[]
      spans: Section[]
    }
    const course = Object.assign(new Path(data.route), { geography: data })
    const trees = await plan(course, data.sections, () => 5, [])
    const stripes = trees.filter((t) => t.stripe)
    expect(stripes.length).toBeGreaterThan(30)
    expect(stripes.every((t) => t.avenue && t.height >= 13 && t.diameter >= 0.4)).toBe(true)
    console.log({ stripes: stripes.length, ...inspect(trees, course, 5) })
  },
  30000,
)
