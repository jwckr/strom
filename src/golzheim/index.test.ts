import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import {
  type BufferAttribute, type InstancedMesh, Mesh, MeshLambertMaterial, Raycaster, Texture, TextureLoader, Vector3,
} from 'three'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { decodeField, groundSampler } from '../terrain/field'
import { blendWidth, north, rhine } from '../terrain/grid'
import { buildMesh } from '../terrain/mesh'
import { circuits } from '../world/course'
import { relief } from '../world/fallback/relief'
import { mix, offset } from '../world/path'
import { cyclingSymbols } from '../world/pathSurface'
import { createGolzheim, detailRange, promenadeClear, stairLength } from './index'
import {
  bayAt, bays, brink, face, gravelWeight, laneEdge, lowerLevel, lowerRoad, outlet, outletPath, pathEdge, promenade, reach, strength, wall,
} from './profile'
import { cutTerrace, guards, onTerrace, terraced, wallRange } from './terrace'

const assets = process.env.STROM_ASSETS ?? 'public'
type Ground = (x: number, z: number) => number

describe('Querprofil am Rheinpark', () => {
  it('belongs to the two laps through the park only', () => {
    expect(promenade(circuits.city.points)).toBeDefined()
    expect(promenade(circuits.north.points)).toBeDefined()
    expect(promenade(circuits.long.points)).toBeUndefined()
    expect(promenade(circuits.havel.points)).toBeUndefined()
  })

  it('puts both laps on the same spot, so one table serves both', () => {
    const { city, north } = circuits
    for (let back = reach.to; back <= reach.from; back += 10) {
      const a = city.at(city.length - back, 4.4),
        b = north.at(north.length - back, 4.4)
      expect(Math.hypot(a.x - b.x, a.z - b.z), back + ' m').toBeLessThan(0.7)
      expect(Math.abs(a.y - b.y)).toBeLessThan(0.02)
    }
  })

  it('locates stations and offsets the way the scene places them', () => {
    for (const course of [circuits.city, circuits.north]) {
      const line = promenade(course.points)!
      for (let back = reach.to; back <= reach.from; back += 3)
        for (const right of [-6, 0, 2.4, 7, 12, 17]) {
          const q = offset(course.at(course.length - back, 4.4), right)
          const p = line.locate(q.x, q.z)!
          expect(p.right).toBeCloseTo(right, 1)
          expect(Math.abs(p.back - back)).toBeLessThan(0.7)
        }
    }
  })

  it('leaves everything before metre 7200 and the ramp to the Tonhallenufer alone', () => {
    const { length } = circuits.city
    expect(length - reach.from).toBeGreaterThan(7225)
    expect(length - reach.to).toBeLessThan(7760)
    for (const s of [0, 3000, 7100, 7200, 7225, 7780, 8000]) {
      expect(strength(length - s)).toBe(0)
      expect(gravelWeight(length - s)).toBe(0)
    }
    for (let s = 7255; s <= 7730; s += 5) expect(gravelWeight(length - s)).toBe(1)
  })

  it('keeps lane, walk, wall, road and revetment in order', () => {
    for (let back = reach.to + 2; back <= reach.from - 4; back++) {
      expect(pathEdge(back)).toBeGreaterThan(laneEdge + 0.2)
      expect(face(back) - wall.depth - pathEdge(back)).toBeGreaterThan(1.3)
      if (strength(back) < 1) continue
      const road = lowerRoad(back)
      expect(road.left).toBe(face(back))
      expect(road.right - road.left).toBeGreaterThan(5.3)
      expect(brink(back)).toBeGreaterThan(road.right)
    }
  })
})

for (const id of ['city', 'north'] as const) {
  const course = circuits[id]
  const grid = id === 'city' ? rhine : north
  const file = join(assets, 'terrain', grid.file)
  const section = (back: number) => course.at(course.length - back, 4.4)

  it(id + ' · leaves the fallback terrain without a wall in the bank', () => {
    const ground = relief(course).ground
    expect(terraced(course, ground)).toBe(false)
    const stage = createGolzheim(course, ground)
    expect(stage.root.children).toHaveLength(0)
    expect(promenadeClear(course, ground)(section(1700).x, section(1700).z)).toBe(false)
    stage.dispose()
  })

  describe.skipIf(!existsSync(file))(id + ' · DGM1', () => {
    let raw: Ground, cut: Ground, ground: Ground
    let heights: Int16Array, before: Int16Array
    let stage: ReturnType<typeof createGolzheim>
    beforeAll(async () => {
      vi.spyOn(TextureLoader.prototype, 'load').mockImplementation(() => new Texture<HTMLImageElement>())
      heights = decodeField(gunzipSync(await readFile(file)), grid).heights
      before = heights.slice()
      raw = groundSampler(before, grid)
      cutTerrace(heights, grid, course.geography.route)
      cut = groundSampler(heights, grid)
      ground = onTerrace(cut, course.geography.route)
      stage = createGolzheim(course, ground)
      const p = section(1700)
      stage.update(p.x, p.z, 0)
      stage.root.updateMatrixWorld(true)
    }, 30000)
    afterAll(() => {
      stage?.dispose()
      vi.restoreAllMocks()
    })
    const hit = (x: number, z: number, from = 20) => {
      const ray = new Raycaster(new Vector3(x, from, z), new Vector3(0, -1, 0))
      return ray.intersectObject(stage.root, true)[0]?.point.y
    }

    it('only lowers the ground, and only between wall and revetment', () => {
      let changed = 0
      const line = promenade(course.points)!
      for (let k = 0; k < heights.length; k++) {
        if (heights[k] === before[k]) continue
        changed++
        if (heights[k] > before[k]) throw new Error('raised')
        const p = line.locate((k % grid.stride) + grid.X, Math.floor(k / grid.stride) + grid.Z)!
        if (p.back > reach.from || p.back < reach.to || p.right < 3.3 || p.right > brink(p.back) + 1.1)
          throw new Error('outside the terrace: ' + JSON.stringify(p))
      }
      expect(changed).toBeGreaterThan(2500)
      expect(changed).toBeLessThan(7000)
    })

    it('restores the surveyed step of 2.6 to 3 m', () => {
      for (let back = 1895; back >= 1420; back -= 5) {
        const p = section(back)
        const up = offset(p, face(back) - 0.6),
          down = offset(p, face(back) + 1)
        const step = ground(up.x, up.z) - (cut(down.x, down.z) + 0.1)
        expect(step, back + ' m').toBeGreaterThan(2.55)
        expect(step, back + ' m').toBeLessThan(3)
        const road = offset(p, 12)
        expect(cut(road.x, road.z)).toBeCloseTo(lowerLevel(back, 12) - 0.12, 1)
      }
    })

    it('leaves the ground below the lane as it was and the lane free of the new parts', () => {
      for (let back = reach.from + 10; back >= reach.to - 10; back -= 1) {
        const p = section(back)
        for (let right = -3; right <= 2.3; right += 0.5) {
          const q = offset(p, right)
          expect(ground(q.x, q.z)).toBe(raw(q.x, q.z))
        }
      }
      const v = new Vector3()
      const line = promenade(course.points)!
      let least = Infinity,
        count = 0
      stage.root.traverse((node) => {
        if (!(node instanceof Mesh) || (node as unknown as InstancedMesh).isInstancedMesh) return
        const position = node.geometry.getAttribute('position') as BufferAttribute
        for (let i = 0; i < position.count; i++) {
          v.fromBufferAttribute(position, i)
          const p = line.locate(v.x, v.z)!
          least = Math.min(least, p.right)
          if (v.y > p.y + 0.2) least = Math.min(least, p.right - 1.9)
          count++
        }
      })
      expect(count).toBeGreaterThan(4000)
      // Nothing inside the 2.35 m of lane and shoulder, nothing upright within 4.2 m.
      expect(least).toBeGreaterThan(laneEdge - 0.02)
    })

    it('closes every joint: no terrain through the walk and no gap below it', () => {
      // Stations beside the seams of the parts. A ray exactly on a shared edge may miss both.
      for (let back = bays[0].from - 7.02; back >= reach.to + 8; ) {
        const p = section(back)
        const last = face(back) - wall.depth - 0.1
        // Closely spaced around the stairs, two metres apart along the plain wall.
        const step = bays.slice(1).some((b) => Math.abs(back - b.from) < 9) ? 0.48 : 1.96
        for (let right = laneEdge + 0.03; right < last; right += 0.35) {
          const q = offset(p, right)
          const y = hit(q.x, q.z)
          expect(y, `${back} m, ${right}`).toBeDefined()
          expect(y! - cut(q.x, q.z), `${back} m, ${right}`).toBeGreaterThan(0.03)
          // Four-metre sections follow the walk within 3 cm, and the fall at either end within 10 cm.
          const end = Math.min(bays[0].from - back, back - bays[2].to) < 8
          expect(Math.abs(y! - ground(q.x, q.z)), `${back} m, ${right}`).toBeLessThan(end ? 0.1 : 0.03)
          // Level enough to walk on, never a kerb above the wheels.
          expect(y! - p.y).toBeLessThan(0.13)
          expect(y! - p.y).toBeGreaterThan(-0.06)
        }
        const station = back
        back -= step
        if (strength(station) < 1) continue
        const road = lowerRoad(station)
        const stairs = bays.slice(1).some((b) => station > b.from - 2 && station < b.from + stairLength + 2)
        for (let right = road.left + (stairs ? 2.8 : 0.3); right < road.right; right += 0.5) {
          const q = offset(p, right)
          const y = hit(q.x, q.z)
          expect(y, `${station} m, ${right}`).toBeDefined()
          expect(y! - cut(q.x, q.z), `${station} m, ${right}`).toBeGreaterThan(0.03)
          expect(y).toBeLessThan(4.75)
        }
      }
    }, 30000)

    it('carries the footpath into the lane at both ends without terrain in between', () => {
      const first = bays[0].from,
        last = bays[bays.length - 1].to
      // From beside the wall, where the walk rises, to the tip beyond it.
      for (const [from, to] of [[first + outlet, first - 9], [last + 9, last - outlet]]) {
        const previous: number[] = []
        for (let back = from - 0.03; back > to; back -= 0.23) {
          const p = section(back)
          const beyond = back > first || back < last
          const path = beyond ? outletPath(back) : { left: pathEdge(back), right: face(back) - wall.depth - 0.04 }
          for (let right = laneEdge + 0.03; right < path.right; right += 0.12) {
            const q = offset(p, right)
            const y = hit(q.x, q.z)
            expect(y, `${back} m, ${right}`).toBeDefined()
            expect(y! - cut(q.x, q.z), `${back} m, ${right}`).toBeGreaterThan(0.002)
            expect(y! - p.y, `${back} m, ${right}`).toBeLessThan(0.13)
          }
          // No kerb across the path, also where wall and lawn meet.
          for (const [k, share] of [0.06, 0.5, 0.94].entries()) {
            const q = offset(p, mix(path.left, path.right, share))
            const y = hit(q.x, q.z)!
            if (previous[k] !== undefined)
              expect(Math.abs(y - previous[k]), `${back} m, ${share}`).toBeLessThan(0.03)
            previous[k] = y
          }
        }
      }
      for (const back of [first + outlet, last - outlet]) {
        const tip = outletPath(back)
        expect(tip.right).toBeLessThan(laneEdge + 0.15)
        expect(tip.right).toBeGreaterThan(tip.left)
      }
      for (const back of [first, last]) {
        expect(outletPath(back).left).toBeCloseTo(pathEdge(back), 6)
        expect(outletPath(back).right).toBeCloseTo(face(back) - wall.depth + 0.04, 6)
      }
    }, 30000)

    it('lets both flights of stairs reach from the walk to the lower road', () => {
      for (const { from } of bays.slice(1)) {
        const right = mix(face(from + 0.01, bayAt(from + 0.01)), face(from, bayAt(from)), 0.4)
        const p = section(from)
        let previous = Infinity,
          steepest = 0
        const heightsAlong: number[] = []
        for (let along = 0.1; along < stairLength + 1; along += 0.05) {
          const q = offset(p, right, 0, -along)
          const y = hit(q.x, q.z)!
          expect(y).toBeLessThan(previous + 0.02)
          steepest = Math.max(steepest, previous === Infinity ? 0 : previous - y)
          previous = y
          heightsAlong.push(y)
        }
        const q = offset(p, right, 0, 0.4)
        expect(Math.abs(hit(q.x, q.z)! - heightsAlong[0])).toBeLessThan(0.03)
        expect(steepest).toBeLessThan(0.19)
        expect(heightsAlong.at(-1)).toBeLessThan(4.75)
        expect(heightsAlong[0]).toBeGreaterThan(7.2)
      }
    })

    it('keeps coarse terrain triangles off the lower road while the wall is drawn', () => {
      const material = new MeshLambertMaterial()
      const kept = guards(cut, course.geography.route)
      const mesh = buildMesh(heights, material, grid, course.geography.route, [], kept)
      const plain = buildMesh(before, material, grid, course.geography.route)
      const triangles = (m: typeof mesh) =>
        m.root.children.reduce((n, o) => n + (o as Mesh).geometry.drawRange.count / 3, 0)
      try {
        for (const back of [2240, 1980, 1905, 1826, 1700, 1594, 1450, 1200]) {
          const eye = section(back)
          mesh.update(eye.x, eye.z)
          plain.update(eye.x, eye.z)
          expect(triangles(mesh)).toBeLessThan(80_000)
          expect(triangles(mesh) - triangles(plain), back + ' m').toBeLessThan(14_000)
          const drawn = rendered(mesh.root.children as Mesh[], eye.x, eye.z)
          for (let at = reach.from - 24; at > reach.to + 24; at -= 7) {
            const p = section(at)
            if (Math.hypot(p.x - eye.x, p.z - eye.z) > wallRange) continue
            const road = lowerRoad(at)
            for (const t of [0.05, 0.3, 0.6, 0.95]) {
              const q = offset(p, mix(road.left, road.right, t))
              expect(drawn(q.x, q.z), `${back} → ${at} m, ${t}`).toBeLessThan(lowerLevel(at, mix(road.left, road.right, t)) + 0.02)
            }
          }
        }
      } finally {
        mesh.dispose()
        plain.dispose()
        material.dispose()
      }
    }, 30000)

    it('shows fine stonework only close by and nothing from afar', () => {
      const shown = (back: number, side = 0) => {
        const p = offset(section(back), -side)
        stage.update(p.x, p.z, 0)
        let calls = 0,
          fine = 0
        for (const part of stage.root.children) {
          if (!part.visible) continue
          part.traverseVisible((node) => {
            if (!(node instanceof Mesh)) return
            calls++
            if (node.name === 'Rheinpark · Mauerabdeckung') fine++
          })
        }
        return { calls, fine }
      }
      expect(shown(1700).fine).toBeGreaterThan(0)
      expect(shown(1700).calls).toBeLessThan(20)
      expect(shown(1700, detailRange + 40).fine).toBe(0)
      expect(shown(1700, wallRange + 40).calls).toBe(0)
      expect(shown(5000).calls).toBe(0)
      shown(1700)
    })

    it('plants nothing on the wall or either path', () => {
      const taken = promenadeClear(course, ground)
      for (const right of [3, 6.4, 8, 12, 16]) {
        const q = offset(section(1700), right)
        expect(taken(q.x, q.z), right + ' m').toBe(true)
      }
      for (const right of [-6, 1, 18.5]) {
        const q = offset(section(1700), right)
        expect(taken(q.x, q.z), right + ' m').toBe(false)
      }
    })
  })
}

it('covers the painted cycle symbols on gravel, as the marking belongs to asphalt', () => {
  // The station stays in the table. The shader fades the paint by the share of gravel.
  const { city } = circuits
  const share = cyclingSymbols(city).map((s) => gravelWeight(city.length - s))
  expect(share.filter((w) => w === 1)).toHaveLength(1)
  // None may fade out halfway along the change of surface.
  expect(share.every((w) => w < 0.15 || w === 1)).toBe(true)
})

/** Height of the triangles as drawn, including the morph of the vertex shader. */
function rendered(chunks: Mesh[], x: number, z: number): Ground {
  const cell = 8
  const bins = new Map<string, number[][]>()
  const { position, terrainMorph } = chunks[0].geometry.attributes as Record<string, BufferAttribute>
  const index = chunks[0].geometry.index!
  const vertex = (k: number) => {
    const i = index.getX(k),
      vx = position.getX(i),
      vz = position.getZ(i),
      radius = terrainMorph.getX(i)
    const t = Math.min(1, Math.max(0, (Math.hypot(vx - x, vz - z) - radius + blendWidth) / blendWidth))
    return [vx, position.getY(i) + (radius ? terrainMorph.getY(i) * 0.005 * t * t * (3 - 2 * t) : 0), vz]
  }
  for (const { geometry } of chunks) {
    const { start, count } = geometry.drawRange
    for (let k = start; k < start + count; k += 3) {
      const t = [vertex(k), vertex(k + 1), vertex(k + 2)]
      const [x0, x1] = [Math.min(...t.map((v) => v[0])), Math.max(...t.map((v) => v[0]))]
      const [z0, z1] = [Math.min(...t.map((v) => v[2])), Math.max(...t.map((v) => v[2]))]
      if (x0 > 0 || x1 < -330 || z0 > -1000 || z1 < -1600) continue
      for (let i = Math.floor(Math.max(x0, -330) / cell); i * cell <= Math.min(x1, 0); i++)
        for (let j = Math.floor(Math.max(z0, -1600) / cell); j * cell <= Math.min(z1, -1000); j++) {
          const key = i + ',' + j
          const list = bins.get(key)
          if (list) list.push(t.flat())
          else bins.set(key, [t.flat()])
        }
    }
  }
  return (px, pz) => {
    for (const [ax, ay, az, bx, by, bz, cx, cy, cz] of bins.get(Math.floor(px / cell) + ',' + Math.floor(pz / cell)) ?? []) {
      const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az)
      const v = ((px - ax) * (cz - az) - (cx - ax) * (pz - az)) / area
      const w = ((bx - ax) * (pz - az) - (px - ax) * (bz - az)) / area
      if (v >= -1e-9 && w >= -1e-9 && v + w <= 1 + 1e-9) return ay + v * (by - ay) + w * (cy - ay)
    }
    throw new Error('No terrain triangle at ' + px + ', ' + pz)
  }
}
