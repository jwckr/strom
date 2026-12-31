import {
  DoubleSide,
  Float32BufferAttribute,
  type Group,
  Mesh,
  MeshStandardMaterial,
  type Texture,
} from 'three'
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js'
import { Surface } from '../world/geometry'
import { clamp, mix, type XYZ } from '../world/path'
import type { Field } from './field'
import { site } from './site'
import { grain } from './terrain'

const bridgeRange = 365
const railingRange = 220
const concrete = 0xaaa79c
const asphalt = 0x55575a
const verge = 0x78844b
const kerb = 0xbfbcb0
const kerbRise = 0.075
const rampSteps = 14
const landing = 4.5
const gridPitch = 0.2
const cellsPerTile = 8
const smoothAngle = Math.PI / 5
const steel = 0x475358
const shadow = 0x77766f
const up = (p: XYZ, height: number) => ({ ...p, y: p.y + height })
const footing = (p: XYZ) => ({ ...p, y: 9.55 })

// Corners of OSM 1571900599 and 1571985065 in scene metres, left and
// right on the near bank, then on the far bank. The road crosses obliquely:
// the two ends of each arch must follow the banks, not the road normal.
const crossings = [
  {
    name: 'Otto-Petersen-Straße',
    near: [3231.53, -1332.55, 3214.1, -1339.51],
    far: [3247.09, -1306.93, 3229.63, -1314.05],
    road: true,
  },
  {
    name: 'Düsselsteg',
    near: [3415.56, -1169.66, 3413.35, -1171.38],
    far: [3405.14, -1156.84, 3402.77, -1158.79],
    road: false,
  },
]

// Round off the change of grade at either end of the ramp or bank.
function slope(p: XYZ, q: XYZ, t: number) {
  return { x: mix(p.x, q.x, t), y: mix(p.y, q.y, t * t * (3 - 2 * t)), z: mix(p.z, q.z, t) }
}

// Give the cheeks, kerbs and banks the same grain as the local paths.
// Project steep faces vertically so the sides retain texel density.
function textureBanks(root: Group, map: Texture) {
  for (const mesh of root.children) {
    if (!(mesh instanceof Mesh) || mesh.geometry.hasAttribute('uv')) continue
    const { position, normal } = mesh.geometry.attributes
    const uv = []
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i),
        y = position.getY(i),
        z = position.getZ(i)
      const wall = Math.abs(normal.getY(i)) < 0.5
      const end = Math.abs(normal.getZ(i)) > Math.abs(normal.getX(i))
      uv.push((wall && !end ? z : x) / 4, (wall ? y : z) / 4)
    }
    mesh.geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
    // Smooth adjoining triangles of a slope, preserving the lip above it.
    mesh.geometry = toCreasedNormals(mesh.geometry, smoothAngle)
    mesh.material.map = map
  }
}

// OSM 86927205. Recesses in the grass pavers, mipmapped together with
// the aggregate so the open grid resolves to an even tone at a distance.
function grassPavers() {
  const map = grain(317, 0.62)
  const data = map.image.data!
  const width = map.image.width,
    cell = width / cellsPerTile
  for (let i = 0; i < data.length; i += 4) {
    const x = (i / 4) % cell,
      y = Math.floor(i / 4 / width) % cell
    if (Math.min(x, y, cell - 1 - x, cell - 1 - y) < 5) continue
    const shade = x < 8 || y < 8 ? 0.55 : 1
    data[i] *= 0.43 * shade
    data[i + 1] *= 0.49 * shade
    data[i + 2] *= 0.27 * shade
  }
  return new MeshStandardMaterial({ map, color: 0xb3ad96, side: DoubleSide, roughness: 0.93 })
}

export function duesselBridges(root: Group, ground: Field['ground'], grainMap: Texture) {
  return crossings.map(({ name, near, far, road }) => {
    const centre = { x: (near[0] + far[2]) / 2, z: (near[1] + far[3]) / 2, y: 0 }
    const {
      root: bridgeRoot,
      faces,
      trim: rail,
      finish,
    } = site(name, centre, 0, bridgeRange, railingRange)
    const length = road ? 30 : 16.5
    // DOM1 over the water. Lower the first end of the footbridge to meet
    // the smoothed riding shoulder. The DGM itself only contains the bed.
    function deck(s: number, u: number): XYZ {
      const t = s / length
      const x = mix(mix(near[0], near[2], u), mix(far[0], far[2], u), t)
      const z = mix(mix(near[1], near[3], u), mix(far[1], far[3], u), t)
      const y = road ? 13.56 + 0.06 * 4 * t * (1 - t) : mix(11.93, 12.32, t) + 0.35 * 4 * t * (1 - t)
      return { x: x - centre.x, y, z: z - centre.z }
    }
    // Continue over the sloping cut until the surveyed approaches are
    // back on dry ground. Spread the two paved edges to the mapped walks.
    function top(s: number, u: number) {
      // DGM1 along Otto-Petersen-Straße rises from 12.86 to 13.49 m.
      // Taper the east margin where the riding bed approaches the street.
      const toe = clamp((-s - 30) * 0.013, -0.16, 0.16) * clamp((-s - 10.4) / 6, 0, 1)
      const edge = u === 0 && road ? toe : u
      const p = deck(s, edge)
      if (s < 0) {
        const height = 13.56 + s * 0.017
        const base = ground(p.x + centre.x, p.z + centre.z) + (u === 0 ? -0.08 : 0.042)
        const weight = u === 0 ? clamp((s + 10.4) / 2.8, 0, 1) : clamp((s + 44) / 16, 0, 1)
        p.y = mix(base, height, weight)
      } else if (s > length) {
        const span = road ? 14 : landing
        const foot = deck(length + span, u)
        const t = (s - length) / span
        p.y = mix(deck(length, u).y, ground(foot.x + centre.x, foot.z + centre.z) + 0.04, t * t)
      }
      return p
    }
    // Keep the outside edge flush with the grass-paved branch. Both
    // kerbs meet the same edge as the abutment and the railing feet.
    const rise = (s: number, u: number) =>
      kerbRise * (u === 1 ? 1 : clamp(Math.max(-7.6 - s, s + 2) / 2, 0, 1))
    const rim = (s: number, u: number) => up(top(s, u), road && (u === 1 || s >= -7.6) ? rise(s, u) : 0)
    const steps = road ? 16 : 10
    const start = (2 * length) / steps,
      end = ((steps - 2) * length) / steps
    const approach = [
      ...Array.from({ length: 15 }, (_, i) => -44 + i * 2),
      -15,
      -12,
      -10.4,
      -9,
      -7.6,
      -6,
      -3.9,
      -3,
      -2,
    ]
    const rows = [
      ...(road ? approach : []),
      ...Array.from({ length: steps + 1 }, (_, i) => (length * i) / steps),
      ...(road ? [33, 36, 40, 44] : [17, 18, 19, 20, length + landing]),
    ]
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1],
        b = rows[i]
      const strip = (l: number, r: number, color: number) =>
        faces.quad(top(a, l), top(a, r), top(b, r), top(b, l), color)
      if (road) {
        // The skewed 18.8 m end projects to 11.3 m across the road.
        // Leave the 6.3 m carriageway clear between the kerbs.
        for (const [u, edge, outside] of [
          [0, 0.19, 0.176],
          [1, 0.75, 0.764],
        ]) {
          const lip = (s: number, v: number) => up(top(s, v), rise(s, u))
          const p = top(a, edge),
            q = top(b, edge)
          const l = lip(a, edge),
            r = lip(b, edge)
          if (q.y < r.y) faces.triangle(p, q, r, 0x77756c)
          if (p.y < l.y) faces.triangle(p, r, l, 0x77756c)
          faces.quad(l, lip(a, outside), lip(b, outside), r, kerb)
          const footA = rim(a, u),
            footB = rim(b, u)
          const crownA = lip(a, outside),
            crownB = lip(b, outside)
          if (u === 0 && b <= -7.6) {
            let from = footA,
              to = footB
            for (const t of [0.2, 0.5, 0.8, 1]) {
              const nextA = slope(footA, crownA, t),
                nextB = slope(footB, crownB, t)
              faces.quad(from, nextA, nextB, to, verge)
              from = nextA
              to = nextB
            }
          } else faces.quad(footA, crownA, crownB, footB, concrete)
        }
        // DOP 347/5679: solid to the north, then three short dashes.
        // Split the surface itself to follow its crossfall without flicker.
        const paint = b <= -15 || (a >= -12 && b <= -9) || (a >= -6 && b <= -3) || (a >= 0 && b <= start)
        strip(0.19, 0.474, asphalt)
        strip(0.474, 0.486, paint ? 0xe6e4da : asphalt)
        strip(0.486, 0.75, asphalt)
      } else if (a >= length) {
        // The asphalt ends with the footbridge. OSM 53575652 continues
        // on compacted ground across the cut, above the smoothed bank.
        strip(0, 1, 0xb9ac91)
      } else {
        strip(0, 0.06, concrete)
        strip(0.06, 0.94, asphalt)
        strip(0.94, 1, concrete)
      }

      // An arched soffit on the street bridge, a simple slab on the
      // smaller crossing. Close both abutments down into the bank.
      const opening = a >= start && b <= end
      function bottom(s: number, u: number) {
        const p = top(s, u)
        if (!road && a >= length) {
          const t = (s - length) / landing
          const toe = deck(s, u + (u === 0 ? -1 : 1) * 0.32 * 4 * t * (1 - t))
          toe.y = ground(toe.x + centre.x, toe.z + centre.z) - 0.08
          return toe
        }
        if (!opening) return footing(p)
        const t = (2 * s - start - end) / (end - start)
        return up(p, road ? -0.57 - 2.9 * t * t : -0.33)
      }
      for (const u of [0, 1]) {
        faces.quad(
          rim(a, u),
          rim(b, u),
          bottom(b, u),
          bottom(a, u),
          (road ? b <= -7.6 : a >= length) ? verge : concrete,
        )
      }
      if (opening) {
        faces.quad(bottom(a, 0), bottom(b, 0), bottom(b, 1), bottom(a, 1), shadow)
        for (const s of [a, b])
          if (s === start || s === end) {
            const left = bottom(s, 0),
              right = bottom(s, 1)
            faces.quad(left, right, footing(right), footing(left), shadow)
          }
      }
    }
    // Footpath from the north approach to the riverside path (sites 317).
    // Keep its mouth open before the railing and land outside the riding bed.
    if (road) {
      const a = top(-7.6, 0),
        b = top(-3.9, 0)
      const foot = (x: number, z: number) => ({
        x: x - centre.x,
        z: z - centre.z,
        y: ground(x, z) + 0.054,
      })
      const c = foot(3240.45, -1331.9),
        d = foot(3241.34, -1334.1)
      // Round both grade breaks. Blend the cheeks back into the bank
      // before reaching the riding shoulder instead of a vertical skirt.
      const ramp = new Surface(gridPitch * cellsPerTile)
      const step = 12 / rampSteps
      function section(i: number) {
        const t = i / rampSteps
        function flank(p: XYZ, q: XYZ, start: number) {
          const toe = deck(start, 0)
          toe.x = mix(toe.x, q.x, t)
          toe.z = mix(toe.z, q.z, t)
          toe.y = ground(toe.x + centre.x, toe.z + centre.z) - 0.08
          return { edge: slope(p, q, t), toe }
        }
        return [flank(a, d, -10.4), flank(b, c, -1.1)]
      }
      let last = section(0)
      for (let i = 1; i <= rampSteps; i++) {
        const next = section(i)
        ramp.quad(last[0].edge, last[1].edge, next[1].edge, next[0].edge, 0, (i - 1) * step, 2.4, step)
        for (const j of [0, 1]) faces.quad(last[j].edge, next[j].edge, next[j].toe, last[j].toe, verge)
        last = next
      }
      const path = ramp.build(bridgeRoot, grassPavers(), 'Düssel · Rasengitter', true)!
      path.geometry = toCreasedNormals(path.geometry, smoothAngle)
    }
    for (const u of [0.03, 0.97]) {
      let last: XYZ | undefined
      for (let i = road ? 0 : 1; i <= steps; i++) {
        const p = up(deck((length * i) / steps, u), road ? kerbRise : 0)
        rail.beam(p, up(p, 1.14), 0.045, steel, false)
        if (last)
          for (const h of [0.31, 0.72, 1.12])
            rail.beam(up(last, h), up(p, h), h === 1.12 ? 0.055 : 0.023, steel, false)
        last = p
      }
    }
    const bridge = finish()
    textureBanks(bridge.root, grainMap)
    root.add(bridge.root)
    return bridge.update
  })
}
