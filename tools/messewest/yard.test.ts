import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Mesh, Raycaster, Vector3 } from 'three'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { crossings } from '../../src/eichkamp/footprint'
import { data as paving } from '../../src/eichkamp/pavement'
import { streetTrees } from '../../src/eichkamp/tree-wells'
import { lines } from '../../src/gleisbogen/railway'
import { fenceLine } from '../../src/gleisbogen/verge'
import { geometry } from '../../src/grunewald/geometry'
import { model as treeModel } from '../../src/grunewald/growth'
import { plan, type Tree } from '../../src/grunewald/plan'
import { sections, spans } from '../../src/havel-course'
import { fallback } from '../../src/havel-terrain/fallback'
import { decode, sampler } from '../../src/havel-terrain/field'
import { refine } from '../../src/havel-terrain/lod'
import { fitRoad } from '../../src/havel-terrain/road'
import { createMesseWest, plantJaffe } from '../../src/messewest'
import survey from '../../src/messewest/jaffe.json'
import { occupied } from '../../src/messewest/planting'
import { circuits } from '../../src/world/course'
import { havelSites } from '../../src/world/havelSites'
import { rideCamera } from '../../src/world/rideCamera'
import type { Stage } from '../../src/world/renderer'

const course = circuits.havel
const assets = process.env.STROM_ASSETS ?? join(homedir(), '.cache/strom-assets')
const relief = join(assets, 'havel-terrain/grunewald-v1.bin')
// The young trees on the bank to the right of the ride.
const bank = (t: { x: number; z: number }) => survey.bank.some(([x, z]) => x === t.x && z === t.z)
const road = crossings(paving.asphalt),
  walk = crossings(paving.sidewalk)

describe.each(['base', 'dgm'])('Messegleise an der Jafféstraße · %s', { timeout: 60_000 }, (mode) => {
  const missing = mode === 'dgm' && !existsSync(relief)
  let ground: ReturnType<typeof sampler>
  let stage: Stage
  let model: Mesh
  let before: Tree[], after: Tree[]
  let lights: { x: number; z: number }[]

  beforeAll(async () => {
    if (missing) return
    const route = { points: course.points, distances: course.distances, sections, spans }
    const field =
      mode === 'base'
        ? fallback(route)
        : await decode(
            new Response(readFileSync(relief)).body!.pipeThrough(new DecompressionStream('gzip')),
          )
    fitRoad(field, route)
    refine(field)
    ground = sampler(field)
    stage = createMesseWest(course, ground)
    stage.root.updateMatrixWorld(true)
    model = stage.root.getObjectByName('Jafféstraße · Messegleise') as Mesh
    const sites = havelSites(course, ground)
    lights = sites.lights
    before = await plan(course, sections, ground, sites.trees)
    after = plantJaffe(before, ground, sites.trees)
  }, 60_000)
  afterAll(() => stage?.dispose())

  it.skipIf(missing)('stays clear of the ride, the carriageway and the sidewalk', () => {
    const p = new Vector3()
    let nearest = Infinity
    const paved: string[] = []
    const seen = new Set<string>()
    {
      const position = model.geometry.getAttribute('position')
      for (let i = 0; i < position.count; i++) {
        p.fromBufferAttribute(position, i).applyMatrix4(model.matrixWorld)
        // Quarter metre cells. The limits below leave more room than that.
        const key = `${Math.round(p.x * 4)} ${Math.round(p.z * 4)}`
        if (seen.has(key)) continue
        seen.add(key)
        nearest = Math.min(nearest, course.project(p).separation)
        if (road(p.x, p.z) || walk(p.x, p.z)) paved.push(`${p.x.toFixed(1)} ${p.z.toFixed(1)}`)
      }
    }
    console.info(mode, 'Bauteile ab Fahrlinie', nearest.toFixed(2), 'm')
    expect(nearest).toBeGreaterThan(20)
    expect(paved).toEqual([])
  })

  it.skipIf(missing)('lays the yard on the terrain without gaps or buried corners', () => {
    model.geometry.setDrawRange(0, Infinity)
    const ray = new Raycaster(),
      down = new Vector3(0, -1, 0)
    let low = Infinity,
      high = -Infinity,
      hits = 0
    const dips: string[] = []
    for (let x = 1016; x < 1190; x += 4.7)
      for (let z = -1758; z < -1478; z += 4.3) {
        if (!occupied(x, z) || survey.loads.some((l) => Math.hypot(+l[1] - x, +l[2] - z) < 6)) continue
        const y = ground(x, z)
        ray.set(new Vector3(x, y + 3, z), down)
        ray.far = 6
        const hit = ray.intersectObject(model)[0]
        if (!hit) continue
        hits++
        low = Math.min(low, hit.point.y - y)
        high = Math.max(high, hit.point.y - y)
        if (hit.point.y - y < 0.03)
          dips.push(`${x.toFixed()} ${z.toFixed()} ${(hit.point.y - y).toFixed(2)}`)
      }
    console.info(mode, 'Hof über Gelände', low.toFixed(3), high.toFixed(3), hits, dips)
    expect(hits).toBeGreaterThan(700)
    expect(low).toBeGreaterThan(0.03)
    expect(high).toBeLessThan(0.4)
  })

  it.skipIf(missing)(
    'completes the row of oaks without touching lamps, traffic or existing trees',
    () => {
      const known = new Set(before)
      const added = after.filter((t) => !known.has(t))
      const oaks = added.filter((t) => t.species !== 'S')
      const bushes = added.length - oaks.length
      console.info(
        mode,
        'neu',
        oaks.length,
        'Bäume,',
        bushes,
        'Büsche, entfernt',
        before.length + added.length - after.length,
      )
      expect(oaks.length).toBeGreaterThan(20)
      expect(bushes).toBeGreaterThan(150)
      expect(added.length).toBeLessThan(330 + survey.bank.length)
      for (const t of added) {
        const { distance, separation } = course.project(t)
        expect(distance).toBeGreaterThan(19_600)
        expect(distance).toBeLessThan(20_165)
        // Crown radius at most 0.68 of the height, see grunewald/render.ts.
        if (!bank(t)) expect(separation - 0.68 * t.height).toBeGreaterThan(8)
        expect(road(t.x, t.z)).toBe(false)
        expect(occupied(t.x, t.z)).toBe(false)
        expect(t.y).toBe(ground(t.x, t.z))
      }
      for (const t of oaks) {
        for (const l of lights) expect(Math.hypot(l.x - t.x, l.z - t.z)).toBeGreaterThan(2)
        for (const o of after)
          if (o !== t && o.species !== 'S') expect(Math.hypot(o.x - t.x, o.z - t.z)).toBeGreaterThan(4)
      }
      const street = streetTrees(after, paving, road)
      const was = streetTrees(before, paving, road)
      expect(street.trees.filter((t) => !known.has(t)).length).toBeGreaterThan(added.length - 3)
      console.info(mode, 'Baumscheiben', was.wells.length, '→', street.wells.length)
    },
  )

  it.skipIf(missing)('fits the young trees between the pavement fence and the rail cutting', () => {
    // Widest instance of both oak models, see specimen() in grunewald/render.ts.
    const oaks = [2, 3].map((i) => {
      const oak = treeModel(i)
      const reach = (['near', 'middle'] as const).map((level) => {
        const p = geometry(oak, i, level).attributes.position
        let r = 0
        for (let k = 0; k < p.count; k++) r = Math.max(r, Math.hypot(p.getX(k), p.getZ(k)))
        return r
      })
      return { oak, reach: Math.max(...reach) }
    })
    const crown = ({ height, diameter }: Tree) =>
      Math.max(
        ...oaks.map(({ oak, reach }) => {
          const grown = 0.46 * height + (0.54 * oak.height * diameter) / oak.diameter
          return reach * 1.17 * Math.min(height * 1.35, Math.max(height * 0.72, grown))
        }),
      )
    const trees = after.filter(bank)
    // Every surveyed position has to survive the masks of the scene, except
    // beside a tree that already stands there.
    const missing = survey.bank.filter(([x, z]) => !trees.some((t) => t.x === x && t.z === z))
    for (const [x, z] of missing)
      expect(before.some((t) => t.species !== 'S' && Math.hypot(t.x - x, t.z - z) < 4.4)).toBe(true)
    expect(missing.length).toBeLessThan(3)
    for (const t of trees) {
      const { distance, separation } = course.project(t)
      const f = course.at(distance)
      expect((t.z - f.z) * f.dx - (t.x - f.x) * f.dz).toBeGreaterThan(0)
      expect(separation - crown(t)).toBeGreaterThan(fenceLine + 0.1)
      for (const path of Object.values(lines))
        expect(path.project(t).separation - crown(t)).toBeGreaterThan(1.55 + 0.3)
      // A loose row, never a closed wall beside the path.
      for (const o of trees) if (o !== t) expect(Math.hypot(o.x - t.x, o.z - t.z)).toBeGreaterThan(10.8)
    }
  })

  it.skipIf(missing)('uses one draw with a bounded triangle count and no pop on the straight', () => {
    const total = model.geometry.index!.count / 3
    for (let s = 19_560; s <= 20_140; s += 5) {
      const { x, z } = course.at(s)
      stage.update(x, z, 0)
      expect(model.visible).toBe(true)
      expect(model.geometry.drawRange.count / 3).toBe(total)
    }
    console.info(mode, 'Dreiecke', total)
    expect(total).toBeLessThan(5000)
    expect(!model.castShadow && model.receiveShadow).toBe(true)
  })

  it.skipIf(missing)('keeps the whole module inside its budget on every metre of the lap', () => {
    const meshes = stage.root.children as Mesh[]
    const total = meshes.reduce((sum, m) => sum + m.geometry.index!.count / 3, 0)
    let bytes = 0
    for (const { geometry: g } of meshes)
      for (const a of [...Object.values(g.attributes), g.index!]) bytes += a.array.byteLength
    let peak = 0,
      calls = 0
    for (let s = 0; s < course.length; s++) {
      const { x, z } = course.at(s)
      stage.update(x, z, 0)
      const shown = meshes.filter((m) => m.visible)
      peak = Math.max(
        peak,
        shown.reduce((sum, m) => sum + m.geometry.drawRange.count / 3, 0),
      )
      // Shadow casters count twice, the beacons add one draw at dusk.
      calls = Math.max(
        calls,
        shown.reduce((sum, m) => sum + (m.castShadow ? 2 : 1), 1),
      )
    }
    console.info(
      mode,
      'Runde',
      peak,
      'von',
      total,
      'Dreiecke,',
      calls,
      'Aufrufe,',
      bytes / 2 ** 20,
      'MiB',
    )
    expect(total).toBeLessThan(35_000)
    expect(peak).toBeLessThan(34_000)
    expect(calls).toBeLessThanOrEqual(12)
  })

  it.skipIf(missing)(
    // The fallback bank has a different slope. Require the same visibility on both surfaces.
    'puts fence, masts and loads into the left half of the chase view',
    () => {
      const ray = new Raycaster()
      for (const s of [19_651, 19_720, 19_792, 19_860, 19_937]) {
        const { x, z } = course.at(s)
        stage.update(x, z, 0)
        const { eye, target } = rideCamera(course, s, 'chase')
        const yaw = Math.atan2(target.z - eye.z, target.x - eye.x)
        const from = new Vector3(eye.x, eye.y, eye.z)
        let seen = 0
        for (let a = 5; a <= 38; a += 1)
          for (let e = -3; e <= 7; e += 0.5) {
            const h = yaw - (a * Math.PI) / 180,
              v = (e * Math.PI) / 180
            const dir = new Vector3(Math.cos(h) * Math.cos(v), Math.sin(v), Math.sin(h) * Math.cos(v))
            ray.set(from, dir)
            const hit = ray.intersectObject(model)[0]
            if (!hit) continue
            // Hidden behind the bank or the road surface?
            let clear = true
            for (let d = 6; d < hit.distance - 0.3; d += 1.5) {
              const q = from.clone().addScaledVector(dir, d)
              if (ground(q.x, q.z) > q.y) {
                clear = false
                break
              }
            }
            if (clear) seen++
          }
        console.info(mode, s, 'sichtbare Strahlen', seen, 'von', 34 * 21)
        expect(seen).toBeGreaterThan(30)
      }
    },
  )
})
