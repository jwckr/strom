import { createLakeRoad } from '../../paderborn/lakeRoad'
import { createValleyRoad } from '../../paderborn/road'
import { createHillRoad } from '../../grafenberg/road'
import { InstancedMesh, Mesh, Texture, TextureLoader, type Object3D } from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBridges } from '../../bridges'
import { createDikeRoad } from '../../deichweg'
import { underpasses } from '../../havel-course'
import { createHavelBridges } from '../../havelbruecken'
import { createHavelweg } from '../../havelweg'
import * as northern from '../../long-course'
import { createNorthBridges } from '../../nordbruecken'
import { circuits, type Circuit } from '../course'
import type { XYZ } from '../path'
import { createQuay } from '../quay'
import { createRoad } from '../road'
import { createFinishLine, type Placement } from './index'
import type { Ground } from './placement'
import { surveyed, terrain } from './terrain.fixture'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** The road, the bridges and the quay as the app builds them. */
function structures(course: Circuit, ground: Ground) {
  vi.spyOn(TextureLoader.prototype, 'load').mockImplementation(() => new Texture<HTMLImageElement>())
  const context = new Proxy(
    {},
    { get: (_, key) => (key === 'getImageData' ? () => ({ data: [] }) : () => {}) },
  )
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) })
  if (course.id === 'seentour') return [createLakeRoad(course)]
  if (course.id === 'haxterberg') return [createValleyRoad(course)]
  if (course.id === 'grafenberg') return [createHillRoad(course)]
  if (course.id === 'havel')
    return [createHavelweg(course, ground), createHavelBridges(course, underpasses, ground)]
  if (course.id === 'long')
    return [createDikeRoad(northern, ground), createNorthBridges(northern, ground)]
  return [createRoad(course, ground), createBridges(course.geography), createQuay(course)]
}

type Corner = XYZ & { where: string; support: number }

/** Lower corners of every base plate, read from the finished mesh. */
function plates(course: Circuit, ground: Ground) {
  const line = createFinishLine(course, ground)
  const { position } = (line.root as Mesh).geometry.attributes
  const corners: Corner[] = []
  const seen = new Set<string>()
  const read = ({ at, masts }: Placement) => {
    for (const { side, section, pole, foot } of masts) {
      const key = side + ':' + section.distance.toFixed(2)
      if (seen.has(key)) continue
      seen.add(key)
      const plate: XYZ[] = []
      for (let i = 0; i < position.count; i++) {
        const x = position.getX(i) - section.x,
          y = position.getY(i),
          z = position.getZ(i) - section.z
        const along = x * section.dx + z * section.dz,
          across = z * section.dx - x * section.dz - pole
        // The pole itself is thin, and the panel begins half a metre above.
        const reach = Math.hypot(along, across)
        if (reach > 0.1 && reach < 0.15 && Math.abs(y - section.y - foot) < 0.15)
          plate.push({ x: position.getX(i), y, z: position.getZ(i) })
      }
      const bottom = Math.min(...plate.map((p) => p.y))
      const lower = plate.filter((p) => p.y < bottom + 1e-3)
      const where = `${course.id} Ziel ${at} m, ${side < 0 ? 'links' : 'rechts'} ${section.distance.toFixed(1)} m`
      if (new Set(lower.map((p) => p.x.toFixed(2) + p.z.toFixed(2))).size < 4)
        throw new Error('Fußplatte nicht gefunden: ' + where)
      for (const p of lower) corners.push({ ...p, where, support: ground(p.x, p.z) })
    }
  }
  for (let s = 0; s < course.length; s += course.viaduct(s) || course.quayside(s) ? 2 : 6)
    read(line.place(s)!)
  line.dispose()
  return { corners, masts: seen.size }
}

/** Raises `support` to the highest surface that lies under a corner, or into which it is set. */
function rest(corners: Corner[], roots: Object3D[]) {
  const cells = new Map<number, Corner[]>()
  const key = (x: number, z: number) => Math.floor(x) * 65536 + Math.floor(z)
  let x0 = Infinity,
    x1 = -Infinity,
    z0 = Infinity,
    z1 = -Infinity
  for (const p of corners) {
    const list = cells.get(key(p.x, p.z))
    if (list) list.push(p)
    else cells.set(key(p.x, p.z), [p])
    x0 = Math.min(x0, p.x)
    x1 = Math.max(x1, p.x)
    z0 = Math.min(z0, p.z)
    z1 = Math.max(z1, p.z)
  }
  for (const root of roots) {
    root.updateMatrixWorld(true)
    root.traverse((node) => {
      if (!(node instanceof Mesh) || node instanceof InstancedMesh) return
      const { index, attributes } = node.geometry
      const { position } = attributes
      const m = node.matrixWorld.elements
      const n = index?.count ?? position.count
      const t = new Float64Array(9)
      for (let i = 0; i < n; i += 3) {
        for (let k = 0; k < 3; k++) {
          const v = index ? index.getX(i + k) : i + k
          const x = position.getX(v),
            y = position.getY(v),
            z = position.getZ(v)
          for (let a = 0; a < 3; a++) t[3 * k + a] = m[a] * x + m[4 + a] * y + m[8 + a] * z + m[12 + a]
        }
        const [ax, ay, az, bx, by, bz, cx, cy, cz] = t
        const det = (bx - ax) * (cz - az) - (bz - az) * (cx - ax)
        if (Math.abs(det) < 1e-9) continue
        const fromX = Math.max(x0, Math.min(ax, bx, cx)),
          toX = Math.min(x1, Math.max(ax, bx, cx))
        const fromZ = Math.max(z0, Math.min(az, bz, cz)),
          toZ = Math.min(z1, Math.max(az, bz, cz))
        for (let x = Math.floor(fromX); x <= toX; x++)
          for (let z = Math.floor(fromZ); z <= toZ; z++)
            for (const p of cells.get(key(x, z)) ?? []) {
              const u = ((p.x - ax) * (cz - az) - (p.z - az) * (cx - ax)) / det
              const v = ((bx - ax) * (p.z - az) - (bz - az) * (p.x - ax)) / det
              if (u < -1e-3 || v < -1e-3 || u + v > 1.001) continue
              const y = ay + u * (by - ay) + v * (cy - ay)
              if (y < p.y + 0.4) p.support = Math.max(p.support, y)
            }
      }
    })
  }
}

describe.each(Object.values(circuits))('footing on $title', (course) => {
  const missing = !process.env.STROM_ASSETS && !surveyed(course)
  it.for(['DGM1', 'Rückfall'] as const)(
    'sets every base plate on a deck, the quay or the ground: %s',
    { timeout: 60_000 },
    async (kind, { skip }) => {
      skip(kind === 'DGM1' && missing, 'needs STROM_ASSETS')
      const ground = await terrain(course, kind)
      const { corners, masts } = plates(course, ground)
      const stages = structures(course, ground)
      rest(
        corners,
        stages.map((stage) => stage.root),
      )
      for (const stage of stages) stage.dispose()
      const gaps = corners.map((p) => p.y - p.support)
      const worst = gaps.reduce((a, b) => Math.max(a, b), -Infinity)
      const floating = [...new Set(corners.filter((_, i) => gaps[i] > 0.001).map(({ where }) => where))]
      console.info(course.id, kind, masts, 'Banner, größter Abstand', worst.toFixed(3), 'm')
      expect(masts).toBeGreaterThan(1500)
      expect(floating).toEqual([])
    },
  )
})
