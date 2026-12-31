import { clearOfTracks, shelterClearOfTracks } from './trackClearance'
import * as T from 'three'
import { lampSites } from './roadsideSites'
import { surfaceAt } from '../grafenberg-course'
import { surfaces } from '../grafenberg-course/route.json'
import type { Circuit } from '../world/course'
import { bakedSurface, bakedVariants, disposeGroup, StreetObjects, Surface } from '../world/geometry'
import { clamp, mix, offset, type XYZ } from '../world/path'
import { sections, crossings } from './streets.json'
import { createField } from './field'
import { b7Openings, knittkuhlDashes } from './b7Crossings'
import { bergischeLandstrasse, cycleCrossings, pathTint } from './landstrasse'
import { grain } from './terrain'
import { cycleColour, cycleDashes, moersenbroich, raabeWidth } from './moersenbroich'
import { crossingGrain, islandPanels } from './islandPanels'
import { benderDrive, benderExit, paveDrive } from './bender'

const panelLength = 1.75
const zebraHalfLength = 1.6
const zebraCentres = crossings.filter(([, zebra]) => zebra).map(([s]) => s)
const pillebachFlare = 9582
// Geobasis NRW DOP 347/5678 and 347/5679. The path along the Düssel
// has a compacted edge, not two additional paved urban footways.
const riverPath = { from: 2686, to: 3169, shoulder: 0.4, taper: 9 }
// Same single-carriageway limit as tools/grafenberg/streets.py. Longer
// continuous openings can be parallel roads, e.g. beside the tram stops.
const mouthWidth = 16

// Five driveway crossings before Irmgardstraße. The paved path
// keeps its width through them (DOP 348/5678, OSM way 1274371778).
const atDriveways = (s: number) => s >= 3591 && s < 3650

// The opening on the left at Auf der Hardt reaches the tram crossing
// one panel before the regular street profile. Keep the asphalt joined.
const hardtOpening = (s: number) => s >= 8004 && s < 8006

// Flush right edge alongside the Benderstraße tram stops.
const atStop = (s: number, sign: number) =>
  sign > 0 && ((s >= 8383 && s < 8468) || (s >= 8651 && s < 8728) || benderExit(s))

// Grass between the shared path and Knittkuhler Straße. Breaks and
// changes in width from the NRW orthophoto, in metres along the course.
// A four-metre clear path displaces the strip outwards from its true axis.
const dividers = [
  [13431, 13525, 0.94],
  [13534, 13758, 1.06],
  [13773, 14128, 1.03],
  [14160, 14331, 0.86],
  [14572, 14687, 0.76],
  [14712, 15020, 0.64],
]
// A rounded end stays centred between the two kerbs. The inner arc
// keeps a full 10 cm concrete rim even at the tip of the island.
function dividerSection(s: number) {
  for (const [from, to, width] of dividers) {
    if (s < from || s > to) continue
    const radius = width / 2
    const along = Math.max(0, radius - Math.min(s - from, to - s))
    const half = (r: number) => (along >= r - 1e-8 ? 0 : Math.sqrt(r * r - along * along))
    return { centre: 2 + radius, outer: half(radius), inner: half(radius - 0.1) }
  }
}

function urban(s: number) {
  return (
    s < 1280 ||
    (s > 1780 && s < 5065) ||
    (s > 7860 && s < 10715) ||
    (s > 14380 && s < 15660) ||
    s > 20450
  )
}

/** Last change at or before this station. Left and right widths are independent
 * because the riding line sits to the right of the OSM centreline. */
export function profile(station: number) {
  let lo = 0,
    hi = sections.length
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (sections[mid][0] <= station) lo = mid
    else hi = mid
  }
  // Extend the asphalt apron up to the island in front of the bus stop.
  if (station >= 13424 && station < 13431) return [13424, 20, 20, 0, -1, 0]
  // The oblique carriageway continues past the red refuge here. Carry
  // its left edge across the gap between the two mapped turning lanes.
  if (station >= 21795 && station < 21805) {
    const [start, left, right, , walk, paint] = sections[lo]
    return [start, left, right, -1, walk, paint]
  }
  if (atDriveways(station)) return [3591, 20, 20, 0, 0, 0]
  // DOP 349/5678: the two narrow driveways do not interrupt the
  // pavement on the opposite side. Keep the kerb clear of both tracks.
  // The mapped kerb is straight through the approach, with room for
  // parked cars. Ease into its full width over the preceding block.
  if (station >= 8316 && station < 8339) {
    const t = (station - 8316) / 23
    return [8316, 39, mix(24, 36, t * t * (3 - 2 * t)), 17, 17, 0]
  }
  if (station >= 8339 && station < 8374)
    return [8339, 39, 36, 17, station >= 8346 && station < 8355 ? -1 : 17, 0]
  // Lower just the entering side across the projected carriageway
  // at the rounded parkJunctions corners and the tram crossing.
  const row = sections[lo]
  if (
    (station >= 635 && station < 643) ||
    (station >= 982 && station < 990) ||
    (station >= 1289 && station < 1297) ||
    (station >= 1815 && station < 1823) ||
    hardtOpening(station)
  )
    return [row[0], row[1], row[2], -1, row[4], row[5]]
  // The eastern parking aisle at the tennis courts meets the outside
  // of the bend about five metres after its projected centreline.
  if (
    (station >= 762 && station < 770) ||
    (station >= 1776 && station < 1786) ||
    (station >= 9565 && station < 9574)
  )
    return [row[0], row[1], row[2], row[3], -1, row[5]]
  return row
}

// The opposite edge may change several times beside a single entrance.
// Count its full mapped length on this side, before sampling road panels.
function entrances(col: number) {
  const short = new Set<number[]>()
  for (let i = 0; i < sections.length; i++) {
    if (sections[i][col] >= 0) continue
    const first = i
    while (sections[i + 1]?.[col] < 0) i++
    if (i + 1 < sections.length && sections[i + 1][0] - sections[first][0] <= mouthWidth)
      for (let k = first; k <= i; k++) short.add(sections[k])
  }
  return short
}

// A short paved island or one or two asphalt carriageways crossing a
// paved path. Length is a model estimate, not a survey of the shoulders.
function surfaceRuns(course: Circuit) {
  const starts = surfaces.map(([index]) => course.distances[index])
  const kinds = starts.map(surfaceAt)
  return starts.map((from, i) => {
    const to = starts[i + 1] ?? course.length
    const kind = kinds[i]
    const island = kind === 'paving' && to - from <= mouthWidth
    const crossing =
      kind === 'asphalt' &&
      to - from <= 2 * mouthWidth &&
      kinds[i - 1] === 'paving' &&
      kinds[i + 1] === 'paving'
    return { from, to, kind, join: island || crossing }
  })
}

// On the light paths in the park and at the edge of the forest the
// orthophoto shows little contrast at changes of surface. Approximate
// fine gravel carried across the seam with vertex colour. This keeps the
// grain, normals and tyre sound, with no second layer over the road.
function pathDust(mesh: T.Mesh | undefined, seams: number[]) {
  if (!mesh || !seams.length) return
  const uv = mesh.geometry.getAttribute('uv')
  const color = mesh.geometry.getAttribute('color')
  for (let i = 0; i < uv.count; i++) {
    const s = uv.getY(i) * 4
    let amount = 0
    for (const seam of seams) amount = Math.max(amount, 1 - Math.abs(s - seam) / 9)
    if (!amount) continue
    const base = color.getX(i)
    const dust = base * amount
    color.setXYZ(i, base + 4.9 * dust, base + 4.1 * dust, base + 2.5 * dust)
  }
}

// The left shoulder at the Pillebach widens from 0.50 to 1.75 m in one
// panel. Surface.quad repeats the starting width at the far end. Use the
// actual lateral offsets there, keeping V tied to the riding distance.
function pillebachGrain(mesh: T.Mesh, course: Circuit) {
  const { position, uv } = mesh.geometry.attributes
  for (let i = 0; i < uv.count; i += 4) {
    const end = uv.getY(i + 2) * 4
    if (uv.getY(i) * 4 >= pillebachFlare || end < pillebachFlare) continue
    // U decreases only on the left top faces, not on the folded skirt.
    if (uv.getX(i + 1) >= uv.getX(i)) continue
    const p = course.at(end, 3.8)
    for (const j of [i + 2, i + 3]) {
      if (uv.getX(j) === 0) continue
      const r = (position.getZ(j) - p.z) * p.dx - (position.getX(j) - p.x) * p.dz
      uv.setX(j, r / 4)
    }
  }
}

function between(a: XYZ, b: XYZ, t: number) {
  return { x: mix(a.x, b.x, t), y: mix(a.y, b.y, t), z: mix(a.z, b.z, t) }
}

// Surface.quad uses the diagonal a–c. Split both axes at the same
// fraction so the sub-quads keep that diagonal and the original heights
// even on a twisted panel. No cuts on an unchanged shoulder or kerb.
function panel(start: number, end: number, seam: number) {
  return (
    first: Surface,
    last: Surface,
    a: XYZ,
    b: XYZ,
    c: XYZ,
    d: XYZ,
    u: number,
    width: number,
    tint = 1,
  ) => {
    if (first === last) {
      first.quad(a, b, c, d, u, start, width, end - start, tint)
      return
    }
    const t = (seam - start) / (end - start)
    const p = between(a, b, t),
      q = between(d, c, t)
    const l = between(a, d, t),
      m = between(a, c, t),
      r = between(b, c, t)
    const w = width * t
    first.quad(a, p, m, l, u, start, w, seam - start, tint)
    first.quad(p, b, r, m, u + w, start, width - w, seam - start, tint)
    last.quad(l, m, q, d, u, seam, w, end - seam, tint)
    last.quad(m, r, c, q, u + w, seam, width - w, end - seam, tint)
  }
}

/** The riding line, finish and oncoming bikes share the same level four-metre strip.
 * Beyond it the material changes from paving to a gravel verge outside town. */
export function createHillRoad(
  course: Circuit,
  manager?: T.LoadingManager,
  ground = createField(course).ground,
) {
  const root = new T.Group()
  root.name = 'Grafenberg · Fahrbahn'
  const [asphalt, oxide] = bakedVariants('asphalt', manager, [0.23, 0xc3c5c6], [0.23, 0xff9184])
  const paving = bakedSurface('setts', 0.25, manager, 0xddd5ce)
  const gravel = new T.MeshStandardMaterial({
    color: 0xb1a68b,
    map: grain(117, 0.67),
    side: T.DoubleSide,
    vertexColors: true,
  })
  const grass = new T.MeshStandardMaterial({
    color: 0x798249,
    map: grain(351, 0.78),
    side: T.DoubleSide,
    vertexColors: true,
    roughness: 1,
  })
  const edge = new T.MeshStandardMaterial({ color: 0xeee9d9, side: T.DoubleSide, roughness: 0.9 })
  for (const mat of [asphalt, oxide, paving, gravel, edge]) mat.userData.roadLight = true
  const bands = course.sections(panelLength, 3.8)
  const runs = surfaceRuns(course)
  const corner = runs.find(({ from, kind }) => from >= 9174 && from < 9203 && kind === 'paving')!
  // Put a full cross section at each end of the oblique kerb. Otherwise
  // a panel straddling the tyre seam leaves a point on the opposite side.
  // Align dropped kerbs with the B7 crossings and end the Aprather Straße flare at full width.
  const ends = [...cycleCrossings, ...b7Openings].flatMap(({ from, to }) => [from, to])
  for (const s of [corner.from, corner.to, 11454, ...ends])
    bands[Math.round((s * (bands.length - 1)) / course.length)] = course.at(s, 3.8)
  const kerb = new T.MeshStandardMaterial({
    color: 0xbeb9ac,
    roughness: 0.94,
    side: T.DoubleSide,
    vertexColors: true,
  })
  kerb.userData.roadLight = true
  // Split at the bridge ends so the first and last posts stand on the deck.
  for (const { from, to } of course.geography.spans) bands.push(course.at(from, 3.8), course.at(to, 3.8))
  for (const [start, end, width] of dividers)
    for (const d of [0, 0.035, 0.1, width * 0.28, width / 2]) {
      bands.push(course.at(start + d, 3.8), course.at(end - d, 3.8))
    }
  bands.sort((a, b) => a.distance - b.distance)
  // One shared cross section per seam, including seams between draw calls.
  // Lower the last panel into a driveway instead of exposing a cut kerb end.
  const panels = bands.slice(1).map((b, i) => profile((bands[i].distance + b.distance) / 2))
  const edges = bands.map((p, i) => {
    const s = p.distance
    const before = panels[i - 1] ?? panels.at(-1)!
    const after = panels[i] ?? panels[0]
    const section = profile(s)
    // The width survey is rounded to decimetres. Filter those steps at the
    // edge only, retaining the centre, grade and full four-metre riding strip.
    const prev = profile(s - panelLength),
      next = profile(s + panelLength)
    // The survey chords kink in bends. Use only the lateral difference to
    // the existing smooth ride curve for the two raised pavement edges.
    const curve = course.ride(s, 3.8)
    const bend = (curve.z - p.z) * p.dx - (curve.x - p.x) * p.dz
    let deck = 0
    for (const { from, to } of course.geography.spans) {
      // Flare the approach into the existing deck over the last few metres.
      const gap = Math.max(from - s, s - to, 0)
      deck = Math.max(deck, clamp(1 - gap / 5, 0, 1))
    }
    return [-1, 1].map((sign) => {
      const col = sign < 0 ? 1 : 2
      const halfWidth = (prev[col] + 2 * section[col] + next[col]) / 40
      const walk = Math.min(before[col + 2], after[col + 2]) / 10
      const raised = walk > 0 && deck === 0
      const w = Math.max(2, halfWidth + (raised ? sign * bend : 0))
      const r = sign * w
      const h = raised ? 0.075 : 0
      const top = raised ? sign * 0.16 : 0
      const stop = atStop(s, sign) || (sign > 0 && s >= 11450 && s < 11505)
      // Taper within the asphalt mouth. Widening the last gravel
      // panel instead leaves a triangular tongue in the side street.
      const taper = walk < 0 && Math.max(before[col + 2], after[col + 2]) === 0
      // Across the near corner, continue the flare until it meets
      // the oblique five-metre OSM arm, then return inside its outline.
      const width = stop
        ? 3.75 + (s >= 11454 && s < 11459 ? 0.75 * Math.min(s - 11454, 11459 - s) : 0)
        : walk < 0
          ? taper
            ? w + (urban(s) && section[col] === 20 ? 1.75 : 0.5)
            : Math.max(4.65, w + 0.5)
          : w + (walk || (urban(s) && section[col] === 20 ? 1.75 : 0.5))
      // Lower the paving through the entrance without pinching its edges.
      const drive = benderDrive(before[0], sign) || benderDrive(after[0], sign)
      // End the gravel at the path before the Aprather Straße flare
      // and the surveyed junction. Widen only inside the asphalt mouth.
      const pinch =
        sign < 0
          ? 0
          : s >= 13326 && s < 13333
            ? clamp((s - 13326) / 5, 0, 1)
            : Math.max(0, 1 - ((s - 11450) / 4) ** 2)
      const riverside = clamp(Math.min(s - riverPath.from, riverPath.to - s) / riverPath.taper, 0, 1)
      // Projected corners of the near Düsselsteg abutment at 2997.44
      // and 3000.32 m, up to 3.36 m to the right of the riding line.
      const landing = sign > 0 ? clamp((Math.abs(s - 2999) - 3) / 4, 0, 1) : 1
      const reach = mix(width, w + riverPath.shoulder, riverside * landing)
      // At the Pillebach exit the verge widens into a footway. Carry
      // the outer edge down through all three intervening drives.
      const pillebachWalk = sign > 0 && s >= 9809 && s <= 9845
      // At the turn lanes the parallel street moves away from the
      // cycle path. Span the opening to the two 6.3 m OSM road arms.
      const flare = sign > 0 ? clamp(Math.min((s - 14445) / 24, (14498 - s) / 22), 0, 1) : 0
      const normal = flare
        ? Math.max(width, 3.75 + 5.65 * flare)
        : pillebachWalk
          ? w + mix(0.5, 1.7, Math.min(1, (s - 9809) / 3))
          : pinch
            ? mix(width, 2, pinch)
            : sign * (drive ? w + 1.7 : mix(reach, 3.8, deck))
      const junction = raabeWidth(s, sign)
      // At Staufenplatz let the 38 mm cross street meet the whole
      // west kerb of the grass island before the shoulder opens out.
      const island = sign > 0 && s >= 3847 && s < 3851
      // Ease into the opening along the diagonal footway at Auf der Hardt.
      const hardt = sign < 0 && hardtOpening(s)
      const outer = island ? 3.75 : hardt ? -4.1 : (junction ?? normal)
      const edge = offset(p, outer)
      // Keep flush crossings above the 54 mm footpath layer, even
      // along the low side of a cambered road.
      const y =
        junction || walk < 0 || stop || (!raised && urban(s) && section[col] === 20)
          ? ground(edge.x, edge.z) + 0.061
          : raised
            ? Math.max(p.y, ground(edge.x, edge.z) + 0.12)
            : p.y - 0.059
      edge.y = mix(y, p.y, pinch || deck)
      if (sign > 0 && s > 9806 && s < 9851) {
        const blend = clamp(Math.min((s - 9806) / 3, (9851 - s) / 6), 0, 1)
        edge.y = mix(edge.y, ground(edge.x, edge.z) + 0.061, blend)
      }
      return { r, h, top, outer, edge, deck, driveEnd: !!drive && before !== after }
    })
  })
  const tieIn = new Surface(4),
    footTieIn = new Surface(3)
  const crossing = new Surface(4)
  const drives = [entrances(3), entrances(4)]
  const platform = runs.find(({ from, kind }) => from >= 8383 && from < 8468 && kind === 'paving')!
  const approach = runs.find(({ from, kind }) => from >= 3755 && from < 3760 && kind === 'asphalt')!
  // Signed distance to the material boundary, measured outwards on
  // either half of the road. At Staufenplatz we cross the carriageway
  // obliquely, then enter an island between the tracks and the street.
  function boundary(s: number, sign: number, zone: 'crossing' | 'island' | 'platform') {
    if (zone === 'crossing') return sign * (s - approach.from) * 0.75
    if (zone === 'island') return Math.min(2, (s - approach.to) * 0.48)
    // At Benderstraße the path merges back into the street. Carry the
    // diagonal through the shoulder before the mouth of Ikenstraße.
    const gap = Math.max(platform.from - s, s - platform.to)
    return sign * Math.max(-0.65, gap * 0.3, (gap - 2) * 1.05)
  }
  const seams = runs
    .filter(
      ({ from, kind }, i) =>
        i > 0 &&
        ((from > 1280 && from < 1780) ||
          (from > 9620 && from < 9650) ||
          (from > 18280 && from < 18510)) &&
        (kind === 'gravel' || runs[i - 1].kind === 'gravel'),
    )
    .map((run) => run.from)
  let run = 0
  for (let from = 0; from < bands.length - 1; from += 384) {
    const road = new Surface(4),
      stones = new Surface(3),
      verge = new Surface(4),
      divider = new Surface(2),
      curbs = new Surface(),
      paint = new Surface()
    const materials = { asphalt: road, paving: stones, gravel: verge }
    for (let i = from; i < Math.min(from + 384, bands.length - 1); i++) {
      const a = bands[i],
        b = bands[i + 1],
        s = (a.distance + b.distance) / 2
      const bridge = course.viaduct(s)
      while (runs[run].to <= a.distance) run++
      // A survey step (3.8 m) is longer than a road panel. At most one
      // material change falls inside it. Paint keeps its original cadence.
      const first = runs[run]
      const last = first.to < b.distance ? runs[run + 1] : first
      const kind = s < first.to ? first.kind : last.kind
      const strip = panel(a.distance, b.distance, first.to)
      const section = panels[i]
      const cycleway = bergischeLandstrasse(a, b, road, stones, curbs, divider, paint, ground)
      const atCorner = s >= 9174 && s < 9203
      const zone =
        s >= 3753 && s < 3771
          ? s < 3764
            ? 'crossing'
            : 'island'
          : s >= 8383 && s < 8468
            ? 'platform'
            : undefined
      for (const sign of [-1, 1]) {
        const col = sign < 0 ? 1 : 2
        const u = edges[i][col - 1],
          v = edges[i + 1][col - 1]
        const r = u.r,
          t = v.r
        const mouth = section[col + 2] < 0 && !bridge
        const apron = section[col + 2] > 0 && !bridge
        const innerA = offset(a, r + u.top, u.h)
        const innerB = offset(b, t + v.top, v.h)
        if (u.h || v.h) {
          curbs.vertical(
            offset(a, r, u.h),
            offset(a, r),
            offset(b, t),
            offset(b, t, v.h),
            a.distance,
            b.distance,
            0.68,
          )
          curbs.quad(
            offset(a, r, u.h),
            innerA,
            innerB,
            offset(b, t, v.h),
            r,
            a.distance,
            u.top || v.top,
            b.distance - a.distance,
            u.h ? 1 : 0.48,
            v.h ? 1 : 0.48,
          )
        }
        // At the Benderstraße stop only the right edge follows the path.
        // Leave the parallel carriageway on the left in asphalt.
        const stop = atStop(s, sign) || (sign > 0 && s >= 11450 && s < 11505)
        // DOP 349/5678: the right verge enters the asphalt of the tram
        // fork before the profile narrows to the paved cycle crossing.
        const fork = sign > 0 && s >= 7901 && s < 7918
        // The narrow Pillebach path and bridge have no parallel urban
        // footways. Station the gravel right up to the asphalt deck.
        const pillebach = s >= 9574 && s < 9799
        const followLane = fork || pillebach || (sign > 0 && s >= 13326 && s < 13333)
        const flush = urban(s) && !apron && !bridge && (mouth || section[col] === 20)
        const entrance = drives[col - 1].has(section)
        const drive = benderDrive(section[0], sign)
        const raabe = s >= 20434 && s < (sign < 0 ? 20465 : 20463)
        const merge = s >= 20459 && s < 20463
        const exit = benderExit(s) || merge
        function side(span: typeof first) {
          // No gravel shoulders across the first paved refuge on Grafenberger Allee.
          if (s >= 3337 && s < 3347) return materials[span.kind]
          if (sign < 0 && s >= 3741 && s < 3799) return road
          if (
            followLane ||
            (span.kind === 'gravel' && span.from >= riverPath.from && span.to <= riverPath.to)
          )
            return materials[span.kind]
          if (sign > 0 && s >= 14452 && s < 14494) return road
          if (drive) return stones
          if (raabe) {
            const open = sign < 0 ? s >= 20436 : s >= 20440 && s < 20454
            return open ? road : stones
          }
          if (exit) return sign < 0 ? road : stones
          if (sign < 0 && s >= 8651 && s < 8736) return road
          if (sign > 0 && s > 11459 && s < 11505) return materials[span.kind]
          if (sign > 0 && s >= 8383 && s < 8468) return stones
          if (bridge && s < 1400) return materials[span.kind]
          if (stop || (flush && (span.join || (span.kind === 'paving' && entrance))))
            return materials[span.kind]
          if (mouth) return road
          return apron || bridge || flush ? stones : verge
        }
        const sideA = side(first),
          sideB = side(last)
        const continuous = sideA === materials[first.kind] || sideB === materials[last.kind]
        if (islandPanels(course, a, b, u, v, road, stones)) continue
        if (s >= 21774 || (raabe && s < (sign < 0 ? 20459 : 20454)))
          moersenbroich(a, b, u, v, first, last, road, stones)
        else if (zone || exit || atCorner) {
          const inside = zone === 'island' || sign < 0 ? stones : road
          const outside = inside === road ? stones : road
          // Keep the wheel strip continuous over the survey chord even
          // when the camera and wheel follow the smoother riding line.
          const halfWheel = 0.12
          const wheel = sign * halfWheel
          const start = offset(a, wheel),
            end = offset(b, wheel)
          strip(materials[first.kind], materials[last.kind], a, start, end, b, 0, wheel)
          const cutAt = (station: number) => {
            if (zone) return boundary(station, sign, zone)
            if (atCorner)
              return sign * Math.max((corner.from - station) * 0.45, (station - corner.to) * 1.4)
            const seam = first.kind === 'paving' ? first.to : first.from
            // Join the 1.90 m crossing to the right pavement as the
            // smoothed turn reaches the Mörsenbroicher Weg carriageway.
            if (merge) return Math.min(sign < 0 ? 0.95 : 2, sign * (station - seam))
            return sign * (station - seam) * 0.3
          }
          const cutA = cutAt(a.distance)
          const cutB = cutAt(b.distance)
          function row(f: number) {
            const tyre = between(start, end, f)
            const lane = between(innerA, innerB, f)
            const edge = between(u.edge, v.edge, f)
            const width = sign * mix(r, t, f)
            const outer = sign * mix(u.outer, v.outer, f)
            const cut = mix(cutA, cutB, f)
            const innerCut = clamp(cut, halfWheel, width)
            const outerCut = clamp(cut, width, outer)
            return {
              station: mix(a.distance, b.distance, f),
              points: [
                tyre,
                between(tyre, lane, (innerCut - halfWheel) / (width - halfWheel)),
                lane,
                between(lane, edge, (outerCut - width) / (outer - width)),
                edge,
              ],
              offsets: [halfWheel, innerCut, width, outerCut, outer],
            }
          }
          // Split both strips where the diagonal meets the wheel strip
          // or the lane edge. Clamping the two ends independently
          // would leave alternating slivers of paving and asphalt.
          let prev = row(0)
          function draw(f: number) {
            const next = row(f)
            for (let j = 0; j < (atCorner ? 2 : 4); j++) {
              const widthA = prev.offsets[j + 1] - prev.offsets[j]
              const widthB = next.offsets[j + 1] - next.offsets[j]
              if (widthA + widthB < 1e-6) continue
              const material = j % 2 === 0 ? inside : outside
              material.quad(
                prev.points[j],
                prev.points[j + 1],
                next.points[j + 1],
                next.points[j],
                sign * prev.offsets[j],
                prev.station,
                (sign * (widthA + widthB)) / 2,
                next.station - prev.station,
              )
            }
            prev = next
          }
          const gapA = cutA - sign * r,
            gapB = cutB - sign * t
          if (first !== last) draw((first.to - a.distance) / (b.distance - a.distance))
          else if (gapA * gapB < 0) draw(gapA / (gapA - gapB))
          draw(1)
          if (atCorner) continue
        } else {
          if ((cycleway || (s >= 13431 && s < 15028)) && first.kind === 'asphalt' && first === last) {
            const tint = (station: number) =>
              cycleway
                ? pathTint(station, first.from, first.to)
                : 1 +
                  0.69 *
                    clamp(
                      Math.min(station - 13431, 15028 - station, Math.abs(station - 14472) - 22) / 9,
                      0,
                      1,
                    )
            road.quad(
              a,
              offset(a, r),
              offset(b, t),
              b,
              0,
              a.distance,
              r,
              b.distance - a.distance,
              tint(a.distance),
              tint(b.distance),
            )
          } else
            strip(materials[first.kind], materials[last.kind], a, offset(a, r), offset(b, t), b, 0, r)
          if (cycleway && sign < 0) continue
          // The surveyed junction replaces the shoulders here.
          if ((sign < 0 && s >= 9160 && s < 9174) || (s >= 13333 && s < 13389)) continue
          const median = sign > 0 && s >= 13431 && s < 15020 && dividerSection(s)
          if (median) {
            const section = (p: typeof a, shoulder: typeof u) => {
              const { centre, outer, inner } = dividerSection(p.distance) ?? {
                centre: median.centre,
                outer: 0,
                inner: 0,
              }
              const l = centre - outer,
                r = centre + outer
              // The unsplit shoulder at either tip runs from the cycle
              // path to the far edge. Keep its crossfall under the island
              // so the two asphalt panels share that same line at the seam.
              const slope = (shoulder.edge.y - p.y) / (shoulder.outer - 2)
              const base = (x: number) => (x - 2) * slope
              const h = 0.055
              return {
                inner,
                points: [
                  offset(p, l, base(l)),
                  offset(p, l, base(l) + h),
                  offset(p, centre - inner, base(centre - inner) + h),
                  offset(p, centre + inner, base(centre + inner) + h),
                  offset(p, r, base(r) + h),
                  offset(p, r, base(r)),
                ],
              }
            }
            const { inner: start, points: q } = section(a, u),
              { inner: end, points: k } = section(b, v)
            const length = b.distance - a.distance
            const width = median.centre - 2 - median.outer
            if (width > 1e-6) road.quad(innerA, q[0], k[0], innerB, 2, a.distance, width, length)
            curbs.vertical(q[0], q[1], k[1], k[0], a.distance, b.distance, 0.66)
            curbs.quad(q[1], q[2], k[2], k[1], 0, a.distance, 0.1, length)
            if (start + end > 0) divider.quad(q[2], q[3], k[3], k[2], 0, a.distance, start + end, length)
            curbs.quad(q[3], q[4], k[4], k[3], 0, a.distance, 0.1, length)
            curbs.vertical(q[4], q[5], k[5], k[4], a.distance, b.distance, 0.66)
            const edge = median.centre + median.outer
            road.quad(q[5], u.edge, v.edge, k[5], edge, a.distance, u.outer - edge, length)
          } else if (
            sign > 0 &&
            s >= 14452 &&
            s < 14494 &&
            (first.kind === 'paving' || last.kind === 'paving')
          ) {
            // The cycle crossing reaches the paved corner. Do not
            // extend that finish all the way across the turn lane.
            const left = between(innerA, u.edge, 1.25 / (u.outer - r))
            const right = between(innerB, v.edge, 1.25 / (v.outer - t))
            strip(materials[first.kind], materials[last.kind], innerA, left, right, innerB, r, 1.25)
            strip(road, road, left, u.edge, v.edge, right, r + 1.25, u.outer - r - 1.25)
          } else
            strip(
              sideA,
              sideB,
              innerA,
              u.edge,
              v.edge,
              innerB,
              r + u.top,
              u.outer - r - u.top,
              !drive && (mouth || stop || followLane || (flush && continuous)) ? 1 : 0.87,
            )
        }
        if (drive) paveDrive(stones, ground, a, b, u, v, drive)
        // The narrow skirt closes the outside vertically into the ground.
        // Where the surround is also asphalt, a pale skirt would paint
        // a false kerb across the junction.
        const skirt = sign > 0 && ((s >= 11450 && s < 11455) || (s >= 9806 && s < 9851)) ? 0.015 : 0.2
        // At the approach the boundary turns almost across the path.
        // Scale the run by the local change in width to keep the slope
        // gentle in the direction perpendicular to the actual edge.
        const apronEnd = raabe && (sign < 0 || s < 20444)
        function toe(p: typeof a, row: typeof u, j: number) {
          let width = skirt
          if (raabe) {
            const spread = (k: number) =>
              Math.abs((edges[k][col - 1].outer - row.outer) / (bands[k].distance - p.distance))
            const across = Math.max(spread(j - 1), spread(j + 1))
            const approach = clamp(
              Math.min(sign < 0 ? 1 : (20446 - p.distance) / 3, (p.distance - 20432) / 2.5),
              0,
              1,
            )
            width = mix(0.36, 0.82 * Math.hypot(1, across), approach)
          }
          const q = offset(p, row.outer + sign * width * (1 - row.deck), mix(-0.23, -0.36, row.deck))
          if (raabe) q.y = ground(q.x, q.z) - 0.01
          return q
        }
        const atKnittkuhlCrossing = sign > 0 && s >= 14485 && s < 14493
        if (atKnittkuhlCrossing) knittkuhlDashes(paint, a, b, u, v)
        function outerFace(side: Surface) {
          if (apronEnd) return side === road ? tieIn : footTieIn
          return side === road && !followLane && !raabe && !atKnittkuhlCrossing ? curbs : side
        }
        if ((!mouth || raabe) && !bridge)
          strip(
            outerFace(sideA),
            outerFace(sideB),
            u.edge,
            toe(a, u, i),
            toe(b, v, i + 1),
            v.edge,
            u.outer,
            raabe ? 0.36 : skirt,
            apronEnd ? 1 : 0.6,
          )
        if (!mouth && kind === 'asphalt' && s > 5100 && s < 7880)
          paint.quad(
            offset(a, r - sign * 0.21, 0.009),
            offset(a, r - sign * 0.1, 0.009),
            offset(b, t - sign * 0.1, 0.009),
            offset(b, t - sign * 0.21, 0.009),
            0,
            a.distance,
            0.11,
            b.distance - a.distance,
          )
      }
      // Painted cycle crossing and dashed margins from the orthophoto.
      // Cut at the same section seams as the road, including the end
      // dashes.
      if (cycleway)
        for (const { from, to, left, right, red } of cycleCrossings) {
          if (a.distance >= to || b.distance <= from) continue
          const part = (s: number) => course.at(clamp(s, a.distance, b.distance), 3.8)
          if (red) crossing.strip(a, b, left, right, 0.009)
          for (let d = from; d < to; d += 1.25) {
            if (d + 0.62 <= a.distance || d >= b.distance) continue
            for (const r of [left - 0.14, right])
              paint.strip(part(d), part(d + 0.62), r, r + 0.14, 0.016)
          }
        }
      if (
        kind === 'asphalt' &&
        section[3] >= 0 &&
        section[4] >= 0 &&
        !zebraCentres.some((s) => a.distance < s + zebraHalfLength && b.distance > s - zebraHalfLength)
      ) {
        if (section[5] === 1 && i % 5 < 2) paint.strip(a, b, -0.76, -0.64, 0.009)
        if (section[5] === 2) paint.strip(a, b, 0.42, 0.55, 0.009)
      }
      if (bridge) {
        stones.strip(a, b, 3.8, -3.8, -0.36, -0.36, 0.5)
        for (const p of [a, b]) {
          if (course.viaduct(p.distance - 0.01) && course.viaduct(p.distance + 0.01)) continue
          stones.vertical(
            offset(p, -3.8),
            offset(p, -3.8, -0.36),
            offset(p, 3.8, -0.36),
            offset(p, 3.8),
            0,
            7.6,
            0.66,
          )
        }
        for (const r of [-3.8, 3.8])
          stones.vertical(
            offset(a, r),
            offset(a, r, -0.36),
            offset(b, r, -0.36),
            offset(b, r),
            a.distance,
            b.distance,
            0.6,
          )
      }
    }
    for (const [s, zebra] of crossings) {
      // These crossings follow the cycleway. Their measured markings
      // run lengthwise rather than across the entire carriageway.
      if (
        s === 13364 ||
        s === 21811 ||
        s === 21914 ||
        s === 21988 ||
        cycleCrossings.some(({ from, to }) => s >= from && s <= to)
      )
        continue
      if (s < bands[from].distance || s >= bands[Math.min(from + 384, bands.length - 1)].distance)
        continue
      // OSM crossing:markings=dashes follows the cycleway across each
      // driveway. Its centre lies 0.7 m to the left of the riding line.
      if (atDriveways(s)) {
        for (let d = s - 1.5; d < s + 1.5; d += 0.5)
          for (const r of [-1.45, 0.05])
            paint.strip(course.at(d, 3.8), course.at(d + 0.25, 3.8), r - 0.05, r + 0.05, 0.014)
        continue
      }
      const [, left, right] = profile(s)
      const width = (left + right) / 10
      const count = Math.floor(width / (zebra ? 1 : 0.7))
      const step = width / count
      for (let k = 0; k < count; k++) {
        const r = -left / 10 + (k + 0.5) * step
        for (const [a, b] of zebra
          ? [
              [-zebraHalfLength, 0],
              [0, zebraHalfLength],
            ]
          : [
              [-1.6, -1.45],
              [1.45, 1.6],
            ])
          paint.strip(
            course.at(s + a, 3.8),
            course.at(s + b, 3.8),
            r - step * 0.25,
            r + step * 0.25,
            0.014,
          )
      }
    }
    divider.build(root, grass, 'Trennstreifen')
    curbs.build(root, kerb, 'Bordsteine')
    const start = bands[from].distance
    const end = bands[Math.min(from + 384, bands.length - 1)].distance
    const street = road.build(root, asphalt, 'Asphalt')
    pathDust(
      street,
      seams.filter((s) => s >= start - 9 && s <= end + 9),
    )
    const pavingMesh = stones.build(root, paving, 'Pflaster')
    if ((start < 3877 && end > 2651) || (start < 20465 && end > 20433)) {
      crossingGrain(street, 4)
      crossingGrain(pavingMesh, 3)
    }
    if (from + 384 >= bands.length - 1) {
      cycleColour(street, 'asphalt')
      cycleColour(pavingMesh, 'paving')
    }
    cycleDashes(paint, (s) => course.at(s, 3.8), start, end)
    const shoulder = verge.build(root, gravel, 'Bankett')
    if (shoulder && start < pillebachFlare && end >= pillebachFlare) pillebachGrain(shoulder, course)
    paint.build(root, edge, 'Markierungen')
  }
  crossingGrain(footTieIn.build(root, paving, 'Raabe · Auslauf'), 3)
  crossingGrain(tieIn.build(root, asphalt, 'Raabe · Auslauf'), 4)
  crossing.build(root, oxide, 'Radfurt')
  return {
    root,
    asphalt,
    junction: { paving, paint: edge },
    update() {},
    dispose() {
      disposeGroup(root)
    },
  }
}

/** Lamp stations and sides are surveyed independently of the bridge rails. */
export function streetLights(course: Circuit, ground?: (x: number, z: number) => number) {
  const root = new T.Group()
  root.name = 'Grafenberg · Straßenlaternen und Brückengeländer'
  const poles = new StreetObjects()
  const lamps: XYZ[] = []
  for (const [s, lateral] of lampSites) {
    const p = course.at(s)
    const dir = Math.sign(lateral)
    const angle = Math.atan2(p.dx, p.dz)
    if (course.viaduct(s)) continue
    const side = lateral / 10
    const foot = offset(p, side, -0.55)
    if (!clearOfTracks(foot, 0.07)) continue
    if (ground) foot.y = Math.min(foot.y, ground(foot.x, foot.z) - 0.3)
    poles.beam(foot, offset(p, side, 5.75), 0.064, 0x44494a)
    poles.beam(offset(p, side, 5.5), offset(p, side - dir * 1.19, 5.87), 0.049, 0x414446)
    poles.box(offset(p, side - dir * 1.39, 5.85), 0.86, 0.13, 0.32, angle, 0x363f40)
    poles.box(offset(p, side - dir * 1.39, 5.77), 0.74, 0.043, 0.25, angle, 0xffefcf)
    lamps.push(offset(p, side - dir * 1.39, 5.72))
  }
  for (const { from, to } of course.geography.spans) {
    const n = Math.ceil((to - from) / 2)
    for (const r of [-3.6, 3.6])
      for (let i = 0; i < n; i++) {
        const a = course.at(from + ((to - from) * i) / n),
          b = course.at(from + ((to - from) * (i + 1)) / n)
        poles.beam(offset(a, r, -0.23), offset(a, r, 1.14), 0.045, 0x475358, false)
        for (const h of [0.31, 0.72, 1.12])
          poles.beam(offset(a, r, h), offset(b, r, h), h === 1.12 ? 0.055 : 0.023, 0x5b6568)
        if (i === n - 1) poles.beam(offset(b, r, -0.23), offset(b, r, 1.14), 0.045, 0x475358, false)
      }
  }
  poles.build(root, new T.MeshStandardMaterial({ roughness: 0.7 }))
  return {
    root,
    lamps,
    update() {},
    dispose() {
      disposeGroup(root)
    },
  }
}

type Fixtures = { benches: number[][]; stops: number[][]; shelters: number[][] }

/** Stops are mapped points, shelter axes are measured along the carriageway.
 * The shelters were deliberately left out of the solid building layer. */
export function furniture(course: Circuit, ground: (x: number, z: number) => number, sites: Fixtures) {
  const root = new T.Group()
  root.name = 'Grafenberg · Bänke und Haltestellen'
  const objects = new StreetObjects()
  const glass = new StreetObjects()
  const steel = 0x47535c
  const wood = 0x946241
  function local(x: number, z: number, angle: number) {
    const y = ground(x, z),
      cos = Math.cos(angle),
      sin = Math.sin(angle)
    return (u: number, h: number, v = 0) => ({
      x: x + u * cos + v * sin,
      y: y + h,
      z: z - u * sin + v * cos,
    })
  }
  for (const [a, b, angle] of sites.benches) {
    const p = local(a / 10, b / 10, angle)
    for (const u of [-0.66, 0.66]) {
      objects.box(p(u, 0.1), 0.07, 0.72, 0.38, angle, steel)
      objects.beam(p(u, 0.36, 0.2), p(u, 0.91, 0.31), 0.033, steel, false)
    }
    for (let i = 0; i < 4; i++) objects.box(p(0, 0.48, (i - 1.5) * 0.13), 1.85, 0.057, 0.11, angle, wood)
    for (const h of [0.69, 0.84]) objects.box(p(0, h, 0.12 + h * 0.17), 1.85, 0.115, 0.062, angle, wood)
  }
  for (const [a, b, angle] of sites.stops) {
    if (!clearOfTracks({ x: a / 10, z: b / 10 }, 0.3)) continue
    const p = local(a / 10, b / 10, angle)
    objects.beam(p(0, -0.45), p(0, 3.2), 0.039, steel)
    objects.box(p(0, 2.88), 0.58, 0.64, 0.09, angle, 0x31734e)
    objects.box(p(0, 2.88), 0.49, 0.54, 0.101, angle, 0xf2da61)
    for (const u of [-0.1, 0.1]) objects.box(p(u, 2.88), 0.056, 0.32, 0.115, angle, 0x276137)
    objects.box(p(0, 2.88), 0.2, 0.063, 0.115, angle, 0x276137)
    objects.box(p(0, 2.41), 0.57, 0.25, 0.09, angle, 0xe5e5dd)
  }
  for (const [station, side] of sites.shelters) {
    const axis = course.at(station)
    if (!shelterClearOfTracks(axis, side / 10)) continue
    const { x, z } = offset(axis, side / 10)
    const angle = Math.atan2(-axis.dz, axis.dx) + (side < 0 ? Math.PI : 0)
    const p = local(x, z, angle)
    for (const u of [-1.6, 0, 1.6]) objects.box(p(u, 1.03, 0.59), 0.09, 2.84, 0.09, angle, steel)
    for (const u of [-0.8, 0.8]) glass.box(p(u, 1.28, 0.59), 1.52, 2.15, 0.047, angle, 0xa7c8c0)
    objects.box(p(0, 2.49), 3.7, 0.16, 1.66, angle, steel)
    objects.box(p(0, 2.44, -0.84), 3.7, 0.06, 0.04, angle, 0xce3930)
    objects.box(p(0, 0.48, 0.27), 2.88, 0.087, 0.63, angle, 0x798188)
    for (const u of [-1.17, 1.17]) objects.box(p(u, 0.08, 0.22), 0.09, 0.8, 0.48, angle, steel)
  }
  objects.build(root, new T.MeshStandardMaterial({ roughness: 0.76 }))
  glass.build(
    root,
    new T.MeshStandardMaterial({ transparent: true, opacity: 0.28, depthWrite: false }),
    false,
  )
  return {
    root,
    update() {},
    dispose() {
      disposeGroup(root)
    },
  }
}
