import * as T from 'three'
import { waveSlopes } from '../flusslicht/spectrum'
import { disposeGroup } from '../world/geometry'
import type { Checkpoint } from '../world/assembly'
import { seeded } from '../world/path'
import { grain as soil, resolution } from '../havel-terrain/grain'
import { slopeCover } from './slopeCover'
import { water } from './ponds.json'
import type { Field } from './field'

const palette = [0x808d51, 0x738641, 0xabaf56, 0xc3a766, 0x8c8a78, 0x91a158, 0x625e3b, 0x557061].map(
  (n) => new T.Color(n),
)

/** Repeating fine grain for the grass and stubble, also in the offline build. */
export function grain(seed: number, amount: number) {
  const random = seeded(seed)
  const size = 256
  const pixels = new Uint8Array(size * size * 4)
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = pixels[i + 1] = pixels[i + 2] = 255 * (1 - amount * random() ** 2)
    pixels[i + 3] = 255
  }
  const map = new T.DataTexture(pixels, size, size)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.anisotropy = 4
  map.needsUpdate = true
  return map
}

const tileCells = 20
const nearRadius = 670
const farDivisions = 2 // 8 m cells at distance

/** A coarse cell borrows every second vertex along a finer neighbour.
 * There are no T junctions, even at the boundary between two draw calls. */
function tile(field: Field, x0: number, z0: number, size: number, material: T.Material) {
  const {
    grid: { x: west, z: north, step },
    width,
    depth,
  } = field
  const coords: number[] = [],
    colors: number[] = [],
    coverType: number[] = [],
    uv: number[] = []
  const vertices = new Map<number, number>()
  const key = (x: number, z: number) => z * 16384 + x
  function vertex(i: number, j: number) {
    const x = west + i * step,
      z = north + j * step
    const id = key(x, z)
    const found = vertices.get(id)
    if (found !== undefined) return found
    const n = coords.length / 3
    vertices.set(id, n)
    coords.push(x, field.ground(x, z), z)
    uv.push(x / 8, z / 8)
    return n
  }
  const x1 = Math.min(x0 + size, width)
  const z1 = Math.min(z0 + size, depth)
  function detail(i: number, j: number, far: boolean) {
    const n = field.subdivisions(i, j)
    if (!far || n <= farDivisions) return n
    // Keep the entire outer edge, no matter which level the next tile uses.
    const inset = Math.min(i - x0, x1 - 1 - i, j - z0, z1 - 1 - j)
    return inset <= 0 ? n : Math.min(n, Math.max(farDivisions, 8 >> inset))
  }
  function triangles(far: boolean) {
    const indices: number[] = []
    for (let j = z0; j < z1; j++) {
      for (let i = x0; i < x1; i++) {
        const count = detail(i, j, far)
        const left = detail(i - 1, j, far) > count
        const right = detail(i + 1, j, far) > count
        const top = detail(i, j - 1, far) > count
        const bottom = detail(i, j + 1, far) > count
        for (let z = 0; z < count; z++)
          for (let x = 0; x < count; x++) {
            const a = i + x / count,
              b = j + z / count,
              d = 1 / count
            const nw = vertex(a, b),
              ne = vertex(a + d, b),
              sw = vertex(a, b + d),
              se = vertex(a + d, b + d)
            const westEdge = !x && left,
              eastEdge = x + 1 === count && right
            const northEdge = !z && top,
              southEdge = z + 1 === count && bottom
            if (!westEdge && !eastEdge && !northEdge && !southEdge) {
              indices.push(nw, sw, se, nw, se, ne)
              continue
            }
            const u = a + d / 2,
              v = b + d / 2
            const centre = vertex(u, v)
            const rim = [nw]
            if (westEdge) rim.push(vertex(a, v))
            rim.push(sw)
            if (southEdge) rim.push(vertex(u, b + d))
            rim.push(se)
            if (eastEdge) rim.push(vertex(a + d, v))
            rim.push(ne)
            if (northEdge) rim.push(vertex(u, b))
            for (let k = 0; k < rim.length; k++) indices.push(centre, rim[k], rim[(k + 1) % rim.length])
          }
      }
    }
    return indices
  }
  const indices = triangles(false)
  const reduced = indices.length > size * size * 6 * 2 ? triangles(true) : undefined
  // Reuse heights from the full mesh, sampling across tile boundaries
  // and at missing neighbours in the coarser rings.
  function height(x: number, z: number) {
    const n = vertices.get(key(x, z))
    return n === undefined ? field.ground(x, z) : coords[n * 3 + 1]
  }
  const coverAt = slopeCover({ ...field, ground: height })
  for (let n = 0; n < coords.length; n += 3) {
    const x = coords[n],
      z = coords[n + 2]
    const kind = coverAt(x, z, coords[n + 1])
    const c = palette[kind]
    coverType.push(kind === 6 ? 255 : kind === 4 || kind === 7 ? 0 : 128)
    // Stable across tile boundaries, also when a neighbouring cell has finer detail.
    const light = 0.89 + ((Math.imul(x, 73856093) ^ Math.imul(z, 19349663)) & 255) / 1400
    colors.push(c.r * light, c.g * light, c.b * light)
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(coords, 3))
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geo.setAttribute('cover', new T.Uint8BufferAttribute(coverType, 1, true))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  geo.computeBoundingSphere()
  const mesh = new T.Mesh(geo, material)
  mesh.receiveShadow = true
  mesh.name = 'Grafenberger Wald und Düsseltal'
  const far = reduced && new T.BufferGeometry()
  if (far && reduced) {
    for (const [name, attribute] of Object.entries(geo.attributes)) far.setAttribute(name, attribute)
    far.setIndex(reduced)
    far.boundingSphere = geo.boundingSphere
  }
  const { center, radius } = geo.boundingSphere!
  return {
    mesh,
    update(x: number, z: number) {
      if (far)
        mesh.geometry =
          (x - center.x) ** 2 + (z - center.z) ** 2 < (nearRadius + radius) ** 2 ? geo : far
    },
    release() {
      if (far) (mesh.geometry === geo ? far : geo).dispose()
    },
  }
}

export async function landscape(field: Field, step: Checkpoint) {
  const root = new T.Group()
  root.name = 'Grafenberg · Gelände'
  const soilMap = new T.DataTexture(soil(), resolution, resolution)
  soilMap.wrapS = soilMap.wrapT = T.RepeatWrapping
  soilMap.magFilter = T.LinearFilter
  soilMap.minFilter = T.LinearMipmapLinearFilter
  soilMap.generateMipmaps = true
  soilMap.anisotropy = 4
  soilMap.needsUpdate = true
  const material = new T.MeshStandardMaterial({
    vertexColors: true,
    roughness: 1,
    map: soilMap,
  })
  // The channels of Berlin's ground tile hold grit, litter, grass and
  // moisture. Mix by land cover, with the same weights across LOD seams.
  material.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'attribute float cover; varying float vCover;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvCover=cover;')
    shader.fragmentShader =
      'varying float vCover;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        /* glsl */ `
      vec2 p = vMapUv*8.;
      vec4 broad = texture2D(map,mat2(-.008,.009,-.009,-.008)*p)*2.-1.;
      vec4 mid = texture2D(map,mat2(.056,-.042,.042,.056)*p-.27*broad.aa)*2.-1.;
      vec4 fine = texture2D(map,p*.272)*2.-1.;
      float nearWeight = 1.-smoothstep(20.,155.,length(vViewPosition));
      float cover = vCover+mid.a*.12;
      float turf = smoothstep(.16,.42,cover);
      float wood = smoothstep(.62,.94,cover);
      float moss = smoothstep(-.1,.55,mid.a*.58+broad.a*.46+fine.a*.36);
      vec3 litter = mix(vec3(1.09,.72,.56),vec3(.62,.94,.71),moss);
      vec3 grass = mix(vec3(1.12,1.01,.92),vec3(.69,.85,.66),moss);
      vec3 tone = mix(vec3(.84),mix(grass,litter,wood),turf);
      float micro = mix(fine.r*.14, mix(fine.b*.42+mid.b*.22,fine.g*.42+mid.g*.18,wood),turf);
      float change = nearWeight*(micro+(.18*fine.a+.22*mid.a)*turf)+.16*broad.a;
      diffuseColor.rgb *= tone*max(.35,1.+change);
    `,
      )
  }
  material.userData.roadLight = true
  const { width, depth } = field
  const tiles: ReturnType<typeof tile>[] = []
  const span = tileCells
  function dispose() {
    for (const block of tiles) block.release()
    disposeGroup(root)
  }
  try {
    for (let j = 0; j < depth; j += span) {
      for (let i = 0; i < width; i += span) {
        const part = tile(field, i, j, span, material)
        root.add(part.mesh)
        tiles.push(part)
      }
      if (j % (span * 3) === 0) await step()
    }
    const sheets = ponds()
    root.add(sheets)
    return {
      root,
      update(x: number, z: number, time = 0) {
        sheets.material.normalMap!.offset.set(time * 0.018, time * 0.007)
        for (const block of tiles) block.update(x, z)
      },
      dispose,
    }
  } catch (e) {
    dispose()
    throw e
  }
}

/** One indexed mesh across all levels, with the islands cut out. Earcut's
 * winding in the XZ plane is reversed so the normals point up. */
function ponds() {
  const vertices: number[] = [],
    indices: number[] = []
  for (const { level, rings } of water) {
    const [rim, ...holes] = rings.map((points) => {
      const ring: T.Vector2[] = []
      for (let i = 0; i < points.length; i += 2)
        ring.push(new T.Vector2(points[i] / 10, points[i + 1] / 10))
      return ring
    })
    const triangles = T.ShapeUtils.triangulateShape(rim, holes)
    const start = vertices.length / 3
    for (const [a, b, c] of triangles) indices.push(a + start, c + start, b + start)
    for (const ring of [rim, ...holes]) {
      const shore = ring.map((p) => ({ x: p.x, z: p.y, waterLine: level / 10 }))
      for (const p of shore) vertices.push(p.x, p.waterLine, p.z)
    }
  }
  const geo = new T.BufferGeometry()
  geo.setIndex(indices)
  geo.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
  geo.setAttribute(
    'uv',
    new T.Float32BufferAttribute(
      vertices.filter((_, i) => i % 3 !== 1).map((v) => v / 12),
      2,
    ),
  )
  const ripples = waveSlopes()
  // The river texture packs a second slope in BA. For a standard tangent
  // normal map keep the first pair and give the normal a positive Z.
  const pixels = ripples.image.data as Uint8Array
  for (let i = 2; i < pixels.length; i += 4) pixels[i] = 255
  geo.computeVertexNormals()
  const mesh = new T.Mesh(
    geo,
    new T.MeshStandardMaterial({
      color: 0x446e69,
      normalMap: ripples,
      normalScale: new T.Vector2(0.28, 0.22),
      roughness: 0.25,
      metalness: 0.08,
      side: T.DoubleSide,
    }),
  )
  mesh.name = 'Düssel, Pillebach und Teiche'
  mesh.receiveShadow = true
  return mesh
}
