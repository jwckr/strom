import { facadeCodes } from './facadeCodes'
import { BufferAttribute, type BufferGeometry, type MeshLambertMaterial, type Uniform } from 'three'
import { mapped, estimated, residential } from './entrances.json'
import { palette, shells } from './palette'
import { cornerDormer, cornerShader } from './cornerDormers'
import { timber, mansard, eavesShader } from './eaves'
import { zooShader, zooWall } from './zooWalls'
import { zooCorner, zooCornerShader } from './zooCorner'
import { porch, porchShader } from './porches'
import { reliefDistance } from '../twin/material'
import { glass } from '../city/glass'

// Read a small copy once, before the atlas is released after upload.
// Never project the imagery of a neighbouring roof or tree onto a window.
const size = 1024
export function sampleAtlas(material: MeshLambertMaterial) {
  const image = material.map?.image
  if (!image || typeof OffscreenCanvas === 'undefined') return
  const ctx = new OffscreenCanvas(size, size).getContext('2d')
  if (!ctx) return
  ctx.drawImage(image as ImageBitmap, 0, 0, size, size)
  return ctx.getImageData(0, 0, size, size).data
}

const groundStep = 0.5
const vertical = 0.015
const maxTwist = (5 * Math.PI) / 180
const diagonalCos = Math.cos(maxTwist)
const maxSetback = 0.2
const minFacing = 0.5
const maxLean = Math.sqrt(1 - minFacing ** 2)
const minHeight = 2.65
const dormerPitch = 2.1
const minDormerGlass = 0.9

type Ground = (x: number, z: number) => number
type Wall = {
  x: number
  z: number
  dx: number
  dz: number
  width: number
  count: number
  foot: number
  bottom: number
  pitch: number
  floors: number
}
const maxRise = 0.1
const maxDrop = 0.65
// Local decimetres and outward azimuth from tools/grafenberg/entrances.py.
const entries = [...mapped, ...estimated, ...residential].map(([x, z, angle], i) => ({
  x: x / 10,
  z: z / 10,
  nx: Math.cos((angle * Math.PI) / 180),
  nz: Math.sin((angle * Math.PI) / 180),
  mapped: i < mapped.length,
}))

// Check both jambs and one metre in front, on the triangulated terrain
// and on the continuous field used by paths and paved forecourts.
function threshold({ x, z, dx, dz, foot, bottom }: Wall, centre: number, ground: Ground, yard: Ground) {
  let low = Infinity,
    high = -Infinity
  for (let i = -4; i <= 4; i++)
    for (let j = 0; j <= 4; j++) {
      const u = x + dx * (centre + i / 4) - (dz * j) / 4
      const v = z + dz * (centre + i / 4) + (dx * j) / 4
      const mesh = ground(u, v),
        paving = yard(u, v)
      low = Math.min(low, mesh, paving)
      high = Math.max(high, mesh, paving)
    }
  // Reject elevated walls without a skirt and large exposed basements.
  if (high - low <= maxRise && foot <= low && bottom - high <= maxDrop && high - bottom < 0.1)
    return high + 0.065
}

function entrance(wall: Wall, ground: Ground, yard: Ground) {
  const { x, z, dx, dz, width, count, bottom, pitch, floors } = wall
  const bay = width / count
  if (floors < 2 || floors > 7 || count > 16) return floors
  // OSM and TWN1 can disagree at corners and projections. Require a
  // position on the wall as well as a matching outward normal.
  for (const point of entries) {
    const a = point.x - x,
      b = point.z - z
    if (Math.abs(a * dz - b * dx) > 1.05 || point.nz * dx - point.nx * dz < 0.98) continue
    const s = a * dx + b * dz
    if (s < 0.95 || s > width - 0.95) continue
    if (pitch < 2.7 || pitch > 3.9 || bay < 2.45 || bay > 3.8) return -floors
    const column = Math.floor(s / bay)
    // Only an estimated entrance may move to a safer neighbouring bay.
    for (const i of point.mapped ? [column] : [column, column - 1, column + 1]) {
      if (i < 0 || i >= count) continue
      const y = threshold(wall, (i + 0.5) * bay, ground, yard)
      if (y === undefined) continue
      // Negative short: 3 bits for floors, 4 for the bay, 8 for the
      // threshold in 1/256 storeys. The upper windows keep their datum.
      const level = 192 + Math.round((256 * (y - bottom)) / pitch)
      return -(floors + 8 * (i + 16 * level))
    }
    return -floors // Residential plinth only. No level approach.
  }
  return floors
}

// TWN1 is an unindexed triangle list. Join only edges shared by the same
// photo island. A shared party wall must never join two different houses.
export function courses(g: BufferGeometry, pixels?: Uint8ClampedArray, ground?: Ground, yard = ground) {
  const { position: p, normal: n, uv, lightUV } = g.attributes
  const normals = new Int8Array(p.count * 3)
  const bays = new Int16Array(p.count * 4)
  const parents = new Int32Array(p.count / 3)
  const interior = new Uint8Array(p.count)
  const keys = new Uint32Array(p.count)
  const previous = new Int32Array(p.count)
  const seams = new Map<number, number>()
  function root(i: number): number {
    while (parents[i] !== i) {
      parents[i] = parents[parents[i]]
      i = parents[i]
    }
    return i
  }
  const next = (i: number) => (i % 3 === 2 ? i - 2 : i + 1)
  function same(i: number, j: number) {
    return p.getX(i) === p.getX(j) && p.getY(i) === p.getY(j) && p.getZ(i) === p.getZ(j)
  }
  // A small setback at the foot of a wall can turn a narrow filler
  // triangle sharply. Require both tips to stay near the same vertical plane.
  function shallow(a: number, b: number, c: number, d: number) {
    const dx = p.getX(b) - p.getX(a),
      dz = p.getZ(b) - p.getZ(a)
    const offset = (k: number) => Math.abs((p.getX(k) - p.getX(a)) * dz - (p.getZ(k) - p.getZ(a)) * dx)
    const depth = Math.max(offset(c), offset(d)) / Math.hypot(dx, dz)
    // Sub-millimetre folds with steep normals are degenerate ridge slivers.
    return depth > 0.001 && depth <= maxSetback
  }
  for (let i = 0; i < p.count; i++) {
    normals[i * 3] = Math.round(127 * n.getX(i))
    normals[i * 3 + 1] = Math.round(127 * n.getY(i))
    normals[i * 3 + 2] = Math.round(127 * n.getZ(i))
    keys[i] = Math.round(uv.getX(i) * 65535) * 65536 + Math.round(uv.getY(i) * 65535)
  }
  for (let i = 0; i < p.count; i++) {
    const tri = Math.floor(i / 3)
    if (i % 3 === 0) parents[tri] = tri
    if (Math.abs(n.getY(i)) > maxLean) continue
    // Find the reversed edge in the same photo. Skirts repeat the UVs
    // of their top edge below ground, so check both endpoints in 3D too.
    const end = next(i)
    for (let j = seams.get(keys[end]) ?? -1; j >= 0; j = previous[j]) {
      if (!same(end, j) || !same(i, next(j)) || keys[i] !== keys[next(j)]) continue
      const dot = n.getX(i) * n.getX(j) + n.getZ(i) * n.getZ(j)
      if (dot < minFacing) continue
      if (dot <= 0.9998 || Math.max(Math.abs(n.getY(i)), Math.abs(n.getY(j))) > vertical) {
        // Warped walls can turn a few degrees across a diagonal. Keep
        // upright corners and horizontal roof edges separate.
        const rise = Math.abs(p.getY(end) - p.getY(i))
        const run = Math.hypot(p.getX(end) - p.getX(i), p.getZ(end) - p.getZ(i))
        if (rise < 0.1 || run < rise * 0.1) continue
        if (dot < diagonalCos) {
          const a = next(end),
            b = next(next(j))
          // A short diagonal is a poor baseline. Near horizontal eaves
          // only trust the shared edge, never bridge a step between wings.
          const span = Math.hypot(p.getX(a) - p.getX(b), p.getZ(a) - p.getZ(b))
          const across = span > run && rise > run * 0.1
          if (across ? !shallow(a, b, i, end) : !shallow(i, end, a, b)) continue
        }
      }
      interior[i] = interior[j] = 1
      const a = root(tri),
        b = root(Math.floor(j / 3))
      // A sloping triangle may complete a wall, never start one on its own.
      if (Math.abs(n.getY(3 * a)) < Math.abs(n.getY(3 * b))) parents[b] = a
      else parents[a] = b
    }
    previous[i] = seams.get(keys[i]) ?? -1
    seams.set(keys[i], i)
  }
  const { adjacent, group } = shells(g)
  const colour = pixels && palette(g, pixels, size, group)

  // At a dormer jamb a triangular cheek runs back between the pitched
  // roof and the cap. Follow both edges in space across the atlas seams.
  // This also works where the front sits flush with the wall below.
  const cheeks: number[] = []
  function hasCheek(j: number, k: number) {
    const side = adjacent[j]
    if (side < 0 || Math.abs(n.getY(side)) > vertical) return false
    const facing = (i: number) => n.getX(k) * n.getX(i) + n.getZ(k) * n.getZ(i)
    if (Math.abs(facing(side)) > 0.15) return false
    const tip = next(next(side))
    const depth = (p.getX(j) - p.getX(tip)) * n.getX(k) + (p.getZ(j) - p.getZ(tip)) * n.getZ(k)
    if (depth < 0.3) return false
    const rising = p.getY(next(j)) > p.getY(j)
    const roof = adjacent[rising ? next(side) : tip]
    const cap = adjacent[rising ? tip : next(side)]
    return roof >= 0 && cap >= 0 && n.getY(roof) > 0.22 && facing(roof) > 0.3 && n.getY(cap) > 0.22
  }

  const faces = new Map<number, number[]>()
  for (let i = 0; i < p.count; i += 3) {
    const id = root(i / 3)
    if (Math.abs(n.getY(id * 3)) > vertical) {
      // The red corner retains its attic details above both street fronts.
      if (mansard(g.attributes, i, bays)) continue
      const tone = colour?.(i)
      if (tone && tone.red - tone.blue > 39) for (let j = i; j < i + 3; j++) bays[4 * j + 3] = -1
      continue
    }
    const face = faces.get(id)
    if (face) face.push(i)
    else faces.set(id, [i])
  }
  // St. Franziskus Xaverius has its own windows. Test both ends against
  // the diagonal LoD2 envelope, since the parish house shares a corner.
  function churchCorner(i: number) {
    const x = p.getX(i),
      z = p.getZ(i)
    return x - z > 4627.6 && x - z < 4707.5 && x + z > -25.6 && x + z < 35.4
  }
  for (const [id, tris] of faces) {
    const k = Math.abs(n.getY(tris[0])) <= vertical ? tris[0] : 3 * id,
      dx = n.getZ(k),
      dz = -n.getX(k)
    const along = (i: number) => p.getX(i) * dx + p.getZ(i) * dz
    let l = Infinity,
      r = -Infinity,
      base = Infinity,
      start = k,
      end = k
    let relief = false
    for (const i of tris) {
      // Skirts have zero area in the photograph. Do not count them as floors.
      const area =
        (uv.getX(i + 1) - uv.getX(i)) * (uv.getY(i + 2) - uv.getY(i)) -
        (uv.getY(i + 1) - uv.getY(i)) * (uv.getX(i + 2) - uv.getX(i))
      for (let j = i; j < i + 3; j++) {
        if (lightUV?.getX(j) >= 0.5) relief = true
        const s = along(j)
        if (s < l) {
          l = s
          start = j
        }
        if (s > r) {
          r = s
          end = j
        }
        if (area !== 0) base = Math.min(base, p.getY(j))
      }
    }
    const w = r - l
    let count = Math.max(1, Math.round(w / 3.05))
    // In the local wall plane the foot boundary runs left to right and
    // the upper one right to left. Use the band common to the whole wall,
    // below both eaves and any valley. Ignore near-vertical returns in the
    // outer blank margin (even the widest sill leaves 0.15 of a bay).
    const margin = (0.12 * w) / count
    let warp = 0,
      foot = -Infinity,
      top = Infinity
    for (const i of tris)
      for (let j = i; j < i + 3; j++) {
        warp = Math.max(
          warp,
          Math.abs((p.getX(j) - p.getX(start)) * dz - (p.getZ(j) - p.getZ(start)) * dx),
        )
        if (interior[j]) continue
        const a = along(j),
          b = along(next(j))
        if (Math.max(a, b) < l + margin || Math.min(a, b) > r - margin) continue
        if (b > a + 0.08) foot = Math.max(foot, p.getY(j), p.getY(next(j)))
        if (b < a - 0.08) top = Math.min(top, p.getY(j), p.getY(next(j)))
      }
    // A missing photograph leaves no UV area. The measured roof intersection
    // still defines a sill, even when a strip of the front continues to grade.
    let bottom = Math.max(base, foot)
    const church = churchCorner(start) && churchCorner(end)
    let dormer = false
    if (!church && !relief && w >= 0.85 && top - foot >= 0.5 && top - foot <= minHeight) {
      for (const i of tris)
        for (let j = i; j < i + 3; j++) {
          if (interior[j] || Math.abs(along(j) - along(next(j))) > 0.08) continue
          const a = p.getY(j),
            b = p.getY(next(j))
          if (Math.abs(Math.min(a, b) - foot) < 0.08 && Math.max(a, b) >= top - 0.08 && hasCheek(j, k)) {
            dormer = true
            cheeks.push(adjacent[j])
          }
        }
      if (dormer) {
        bottom = foot
        count = Math.max(1, Math.round(w / dormerPitch))
      }
    }
    // One horizontal datum above the bank, even if its crest is between
    // the wall ends. Sample only walls tall and wide enough for a window.
    const windows = !church && !relief && Number.isFinite(top) && top - bottom > minHeight && w > 2.45
    if (ground && windows) {
      const steps = Math.ceil(w / groundStep)
      for (let i = 0; i <= steps && top - bottom > minHeight; i++) {
        const t = i / steps
        const x = p.getX(start) + (p.getX(end) - p.getX(start)) * t
        const z = p.getZ(start) + (p.getZ(end) - p.getZ(start)) * t
        bottom = Math.max(bottom, ground(x, z))
      }
    }
    const h = top - bottom
    // Reserve the top two signed shorts for dormers. Negative values
    // encode the residential ground floor and entrances. A shallow roof
    // step (68 cm by the racecourse) gets flashing only, without glass.
    const floors = windows && h > minHeight ? Math.max(1, Math.round(h / 3.25)) : 0
    const levels =
      floors && ground && yard && warp < 0.025 && Number.isFinite(foot)
        ? entrance(
            {
              x: p.getX(start),
              z: p.getZ(start),
              dx,
              dz,
              width: w,
              count,
              foot,
              bottom,
              pitch: h / floors,
              floors,
            },
            ground,
            yard,
          )
        : floors
    const bay =
      !relief && !dormer
        ? (porch(p.getX(start), p.getZ(start), p.getX(end), p.getZ(end)) ??
          cornerDormer(p.getX(start), p.getZ(start), p.getX(end), p.getZ(end)) ??
          zooWall(p.getX(start), p.getZ(start), p.getX(end), p.getZ(end)) ??
          zooCorner(p.getX(start), p.getZ(start), p.getX(end), p.getZ(end)) ??
          timber(p.getX(start), p.getZ(start), p.getX(end), p.getZ(end)))
        : undefined
    // Mörsenbroicher Weg. The lean-to meets the first 2.70 m of the
    // east wall. Keep the two-bay grid so the exposed room stays put.
    const annex =
      levels === 1 &&
      count === 2 &&
      Math.abs(p.getX(start) - 3354.65) < 0.04 &&
      Math.abs(p.getZ(start) + 2264.88) < 0.04 &&
      Math.abs(p.getX(end) - 3354.18) < 0.04 &&
      Math.abs(p.getZ(end) + 2272.21) < 0.04
    const kind = dormer
      ? h >= minDormerGlass
        ? facadeCodes.dormer.glass
        : facadeCodes.dormer.flashing
      : annex
        ? facadeCodes.annex.kind
        : levels
    const rows = dormer ? 1 : floors
    // Group the tint by brightness and warmth, keeping the style separate.
    const tint = colour?.(k)
    const value = tint ? Math.min(7, Math.max(0, Math.round((tint.green - 70) / 25))) : 4
    const warmth = tint
      ? Math.min(3, Math.max(0, Math.round((tint.red - tint.green * 0.8 - tint.blue * 0.2) / 15)))
      : 1
    const seed = 1 + (Math.abs(Math.round(l * 91 + (Number.isFinite(base) ? base : 0) * 31)) % 1021)
    // A single brick tone across the sunny and shaded sides of the shaft.
    const code = seed + 1024 * (church ? 1 + 8 * 2 : value + 8 * warmth)
    for (const i of tris)
      for (let j = i; j < i + 3; j++) {
        // Light a warped infill like its supporting wall, retaining its measured vertices.
        if (Math.abs(n.getY(i)) > vertical) normals.copyWithin(3 * j, 3 * k, 3 * k + 3)
        if (bay) {
          bays[4 * j] = Math.round(128 * (bay.offset + ((along(j) - l) * bay.columns) / w))
          bays[4 * j + 1] = Math.round((128 * (p.getY(j) - bay.base)) / bay.pitch)
          bays[4 * j + 2] = bay.kind
          bays[4 * j + 3] = bay.brick ? seed + 1024 * (2 + 8 * 2) : code
          continue
        }
        bays[4 * j] = Math.round((128 * (along(j) - l) * count) / Math.max(0.01, w))
        bays[4 * j + 1] = rows ? Math.round((128 * (p.getY(j) - bottom) * rows) / h) : 0
        bays[4 * j + 2] = kind
        bays[4 * j + 3] = code
      }
  }
  // The exposed triangular sides get the same cladding, never a pane.
  for (const side of cheeks) {
    const i = side - (side % 3)
    if (bays[4 * i + 2] !== 0) continue
    if (lightUV && Math.max(lightUV.getX(i), lightUV.getX(i + 1), lightUV.getX(i + 2)) >= 0.5) continue
    for (let j = i; j < i + 3; j++) bays[4 * j + 2] = facadeCodes.dormer.flashing
  }
  // 3 signed bytes and 4 shorts replace 3 floats per vertex. All positions,
  // UVs, actual roof profiles and the independent close-up relief stay intact.
  g.setAttribute('normal', new BufferAttribute(normals, 3, true))
  g.setAttribute('courses', new BufferAttribute(bays, 4))
}

export const glazing = /* glsl */ `
  float cityNoise(vec2 p) {
    vec3 n=fract(p.xyx*vec3(.113,.137,.109));
    n+=dot(n,n.yzx+21.27);
    return fract((n.x+n.y)*n.z);
  }
  float cityBand(float d,float w,float aa) { return 1.-smoothstep(w-aa,w+aa,abs(d)); }
  ${glass}
`

const fragment = /* glsl */ `
  ${glazing}
  ${eavesShader}
  // A stone surround at the wall plane. Follow the eye ray through the
  // opening to the recessed leaf. Only visible glass reflects or emits.
  void portal(inout vec3 base,inout vec3 glow,vec3 normal,vec2 p,vec2 aa,float style,float detail){
    float w=style<.42?.213:.252;
    float h=style>.72?.744:.786;
    vec3 stone=mix(base,vec3(.62,.57,.49),.64);
    float surround=cityBand(p.x,w+.046,aa.x)*cityBand(p.y-h*.5,h*.5+.047,aa.y);
    float lintel=cityBand(p.x,w+.066,aa.x)*cityBand(p.y-h-.044,.014,aa.y);
    base=mix(base,stone,surround);
    base*=1.+detail*(.19*lintel-.22*cityBand(p.y-h-.02,.009,aa.y)*surround);
    float opening=cityBand(p.x,w,aa.x)*cityBand(p.y-h*.5,h*.5,aa.y);
    if(opening<.001)return;
    vec3 view=normalize(vViewPosition);
    vec3 eye=transformDirectionByInverseViewMatrix(view,viewMatrix);
    vec3 outward=transformNormalByInverseViewMatrix(normal,viewMatrix);
    float facing=clamp(dot(view,normal),.025,1.);
    vec2 ray=vec2(dot(eye,vec3(outward.z,0.,-outward.x)),eye.y);
    vec2 back=p-ray*(.063+.038*style)/facing;
    float leaf=cityBand(back.x,w,aa.x)*cityBand(back.y-h*.5,h*.5,aa.y);
    float shade=.56+.44*smoothstep(0.,.102,min(w-abs(p.x),h-p.y));
    vec3 reveal=stone*(.26+.26*shade);
    vec3 paint=style<.32?vec3(.17,.073,.04):(style<.7?vec3(.04,.087,.082):vec3(.067,.079,.095));
    float inner=cityBand(back.x,w-.033,aa.x);
    float transom=cityBand(back.y-h+.077,.048,aa.y);
    float light=cityBand(back.y-h*.476,style<.42?.099:.18,aa.y);
    float split=style>.42?cityBand(back.x-.067,.011,aa.x):0.;
    float glassMask=inner*max(transom,light*(1.-split));
    vec3 door=mix(paint,vec3(.036,.054,.062),glassMask);
    float panel=inner*cityBand(back.y-.115,.065,aa.y);
    door*=1.+detail*(.23*panel-.28*cityBand(back.y-.047,.008,aa.y)*inner);
    float pull=cityBand(back.x+w-.047,.009,aa.x)*cityBand(back.y-.333,.061,aa.y);
    door=mix(door,vec3(.76,.60,.36),detail*pull);
    base=mix(base,mix(reveal,door*shade,leaf),opening);
    vec3 lightOnGlass=cityReflection(reflect(-eye,outward),style,pow(1.-facing,3.),false);
    if(districtDusk)lightOnGlass=lightOnGlass*.14+vec3(.43,.218,.088)*(.35+.65*transom);
    glow+=lightOnGlass*glassMask*opening*leaf*shade;
  }
  void localSurface(inout vec3 base,inout vec3 glow,vec3 normal){
    vec2 uv=vCourse.xy;
    vec2 stepSize=max(fwidth(uv),vec2(.0001));
    float pixel=max(stepSize.x,stepSize.y);
    float detail=1.-smoothstep(.035,.18,pixel);
    float code=floor(vCourse.w+.5);
    float seed=mod(code,1024.);
    vec3 photo=clamp(base,vec3(.04),vec3(.78));
    if(code<=0.){
      // Preserve hip and ridge geometry. Limit sky bleed and tree shadows.
      vec3 face=transformNormalByInverseViewMatrix(normal,viewMatrix);
      vec2 roof=vec2(dot(vPoint.xz,normalize(vec2(face.z,-face.x)+vec2(.0001))),vPoint.y);
      float rows=roof.y*5.2;
      float aa=max(.008,fwidth(rows));
      float joint=cityBand(fract(rows)-.5,.08,aa)*(1.-smoothstep(.2,.52,aa))*(1.-smoothstep(.88,.97,abs(face.y)));
      vec3 tile=mix(vec3(.113,.103,.097),vec3(.278,.112,.066),-code);
      base=(tile+photo*.10)*(1.-.26*joint);
      if(vCourse.z>${facadeCodes.eaves.front - 0.5} && vCourse.z<${facadeCodes.eaves.side + 0.5})base=attic(uv,stepSize,joint,vCourse.z);
      return;
    }
    float floors=vCourse.z;
    vec2 cell=floor(uv);
    vec2 q=fract(uv)-.5;
    float style=fract(seed*.382);
    float room=cityNoise(cell+vec2(seed,seed*.39));
    float tone=mod(floor(code/1024.),8.)/7.;
    float warm=floor(code/8192.)/3.;
    bool brick=warm>.58 && tone<.72;
    vec3 tint=mix(vec3(.32,.306,.28),vec3(.79,.762,.70),tone);
    tint*=mix(vec3(.995,1.,1.02),vec3(1.13,.77,.56),warm);
    if(brick)tint=mix(vec3(.247,.103,.071),vec3(.46,.228,.129),tone);
    base=tint*(.97+photo*.08);
    float fine=cityNoise(floor(vPoint.xz*73.)+floor(vPoint.yy*81.));
    base*=1.+detail*.073*(fine-.5);
    if(brick){
      float a=vPoint.y*12.;
      float b=dot(vPoint.xz,transformNormalByInverseViewMatrix(normal,viewMatrix).zx*vec2(1.,-1.))*3.9+.5*mod(floor(a),2.);
      float seam=max(cityBand(fract(a)-.5,.046,.09),cityBand(fract(b)-.5,.018,.055));
      base*=1.+(.16*seam+.1*(cityNoise(floor(vec2(b,a)))-.5))*(1.-smoothstep(.005,.04,pixel));
    }
    #ifdef GRAFENBERG_RELIEF
    if(vLightUV.z>.5){
      // In the distance the original photograph resolves the openings
      // again. The light mask already uses the same measured coordinates.
      base=mix(base,photo,smoothstep(${reliefDistance - 95}.,${reliefDistance - 60}.,length(vViewPosition)));
      return;
    }
    #endif
    if(floors>${facadeCodes.eaves.longWall - 0.5} && floors<${facadeCodes.eaves.gable + 0.5}){
      base=timberWall(uv,stepSize,floors)*(1.+detail*.073*(fine-.5));
      return;
    }
    ${porchShader}
    ${cornerShader}
    ${zooCornerShader}
    ${zooShader}
    if(abs(floors-${facadeCodes.annex.kind}.)<.5){
      floors=1.;
      if(cell.x<1.)q.x=1.;
    }
    bool dormer=floors>${facadeCodes.dormer.glass - 0.5};
    if(dormer){
      if(uv.y<0.)return;
      bool flashing=floors>${facadeCodes.dormer.glass + 0.5};
      base=vec3(.105,.11,.119)+photo*(flashing?.24:.065);
      base*=.69+.31*smoothstep(0.,.09,abs(uv.y-1.));
      if(flashing || uv.y>=1.)return;
      floors=1.;
      style=.55; // Light trim and a single central mullion.
    }
    if(floors<.5)return;
    base*=.67+.33*smoothstep(.02,.2,uv.y);
    base*=.64+.36*smoothstep(.0,.13,abs(uv.y-floors));
    vec2 aa=clamp(stepSize*.6,.001,.12);
    bool groundFloor=vEntry.y>-.5 && uv.y<1.;
    if(vEntry.y>-.5 && uv.y<1.1){
      // A low dressed plinth and the shadow below the first string course.
      float belt=cityBand(uv.y-.968,.026,aa.y);
      float shadow=cityBand(uv.y-.928,.018,aa.y);
      base*=1.+(.16*belt-.24*shadow)*detail;
      if(uv.y<.94){
        base=mix(base,vec3(.32,.288,.25),brick?.17:.09+.19*style);
        if(!brick && style<.64){
          float joint=cityBand(fract(uv.y*6.)-.5,.041,aa.y*6.);
          base*=1.-.19*joint*detail;
        }
      }
      float plinth=1.-smoothstep(.119-aa.y,.119+aa.y,uv.y);
      base=mix(base,vec3(.167,.154,.14),.67*plinth);
      if(uv.y<1. && abs(cell.x-vEntry.x)<.5){
        portal(base,glow,normal,vec2(q.x,uv.y-vEntry.y),aa,style,detail);
        return;
      }
    }else if(uv.y<.09)base=mix(base,vec3(.175,.145,.12),.66);
    if(uv.y<.09 || uv.y>=floors)return;
    // Vary divisions by facade, never by triangle or by pane.
    bool wide=style>.72;
    bool single=style<.18;
    vec2 extent=vec2(single?.159:(wide?.302:.218),.227+.045*fract(seed*.237));
    if(groundFloor){
      // A higher sill facing the pavement, with a shadow under the slab.
      float lift=.018+.035*style;
      q.y-=lift;
      extent.y-=lift;
      float shadow=cityBand(q.y+extent.y+.067,.017,aa.y)*cityBand(q.x,extent.x+.043,aa.x);
      base*=1.-.34*shadow*detail;
    }
    if(surveyed)extent=vec2(.29,floors<1.5?.24:.175);
    if(dormer)extent=vec2(.34,.33);
    if(style>.34 && style<.65 && floors>2.5){
      float trim=cityBand(fract(uv.y+.53)-.5,.021,stepSize.y);
      base*=1.-.17*trim*detail;
    }
    vec2 edge=abs(q)-extent;
    vec2 outside=smoothstep(-aa,aa,edge);
    float pane=(1.-outside.x)*(1.-outside.y);
    vec2 rim=smoothstep(-aa,aa,edge-.029);
    vec3 trim=style>.62 && !brick ? vec3(.108,.113,.11) : vec3(.795,.76,.675);
    base=mix(base,trim,(1.-rim.x)*(1.-rim.y));
    float sill=cityBand(q.y+extent.y+.037,.016,aa.y)*cityBand(q.x,extent.x+.048,aa.x);
    base=mix(base,trim*.7,sill);
    if(pane<.001)return;
    vec3 view=normalize(vViewPosition);
    vec3 eye=transformDirectionByInverseViewMatrix(view,viewMatrix);
    vec3 outward=transformNormalByInverseViewMatrix(normal,viewMatrix);
    float facing=clamp(dot(view,normal),.025,1.);
    vec3 ray=vec3(-dot(vec3(outward.z,0.,-outward.x),eye),-eye.y*.89,facing);
    vec3 interior=vec3(.056,.067,.078);
    if(detail>0.)interior=mix(interior,cityRoom(q/extent*vec2(1.31,1.08),ray,room,false,detail),detail);
    float bar=wide?cityBand(abs(q.x)-.108,.008,aa.x):cityBand(q.x,.009,aa.x);
    if(single || zoo)bar=0.;
    if(style<.5 || style>.84)bar=max(bar,cityBand(q.y-.119,.01,aa.y));
    float mask=pane*(1.-bar);
    float shade=.55+.45*smoothstep(.0,.073,min(extent.y-q.y,extent.x-abs(q.x)));
    base=mix(base,interior*shade,mask);
    glow+=mask*(cityReflection(reflect(-eye,outward),room,pow(1.-facing,3.),false)*(districtDusk?.14:.74));
    if(districtDusk && room>.68)glow+=mask*vec3(.96,.53,.26)*(.19+interior*1.65);
  }
`

export function elevations(material: MeshLambertMaterial, dusk: Uniform<boolean>) {
  const before = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer)
    shader.uniforms.districtDusk = dusk
    if (shader.uniforms.uWindows)
      shader.fragmentShader = '#define GRAFENBERG_RELIEF\n' + shader.fragmentShader
    const varying = 'varying vec4 vCourse; varying vec2 vEntry; varying vec3 vPoint;\n'
    shader.vertexShader =
      varying +
      'attribute vec4 courses;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        vPoint=position;
        vCourse=vec4(courses.xy/128.,courses.zw);
        vEntry=vec2(-1.);
        if(courses.z<0.){
          vCourse.z=mod(-courses.z,8.);
          vEntry=vec2(-1.,0.);
          if(courses.z< -8.)vEntry=vec2(mod(floor(-courses.z/8.),16.),(floor(-courses.z/128.)-192.)/256.);
        }`,
      )
    shader.fragmentShader =
      varying +
      'uniform bool districtDusk;\n' +
      shader.fragmentShader
        .replace('void main() {', fragment + '\nvoid main() {')
        .replace(
          '#include <normal_fragment_maps>',
          '#include <normal_fragment_maps>\nlocalSurface(diffuseColor.rgb,totalEmissiveRadiance,normal);',
        )
  }
}
