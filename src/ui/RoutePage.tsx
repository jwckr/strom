import { t } from '../i18n'
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'
import { circuits, type Circuit } from '../world/course'
import { wrap } from '../world/path'
import type { Workout } from '../training/session'
import type { Panel } from './Hud'
import { RideBar } from './RideBar'
import { useCompanion, separation, RoomButton } from './RideRoom'
import { PartnerSymbol, partnerOffset, type PinObstacle } from './PartnerPin'
import { mapPennants } from './mapPennants'
import { Attribution } from './shared'
import { CaretLeft, CaretRight, FlagCheckered, MapTrifold, X } from './icons'
import { RoutePlanner, type Planner } from './RoutePlanner'
import { MenuBar } from './MenuBar'
import { RouteLine } from './RouteLine'
import { useCartography } from './mapData'
import { atlasRiver, elevation, type Stop } from './routeModel'
import { along, clamp, colors, mix, type Point, type Size } from './lanes'
import { useLanePage } from './lanePage'
import { distance, grade, km, routeLines } from './format'
import './route-page.css'

const profileBase = 112,
  profileRise = 66
const steps = 400,
  pixels = 2300,
  tilt = (54 * Math.PI) / 180
/** Named on the map and the profile. Every other place is in the list. */
const named: Record<Circuit['id'], string[]> = {
  city: ['Rheinturm', 'Rheinkniebrücke', 'Oberkassel', 'Theodor-Heuss-Brücke', 'Tonhallenufer'],
  north: ['Rheinturm', 'Rheinkniebrücke', 'Lörick', 'Theodor-Heuss-Brücke', 'Tonhallenufer'],
  long: [
    'Arena · Stockum',
    'Flughafenbrücke',
    'Krefelder Hafen',
    'Rheinbrücke Uerdingen',
    'Kaiserswerth',
  ],
  seentour: ['Maspernplatz', 'Fischteiche', 'Waldsee', 'Lippesee', 'Schloss Neuhaus', 'Padersee'],
  grafenberg: ['ARAG-Tower', 'Staufenplatz', 'Galopprennbahn', 'Knittkuhl', 'Gerresheim', 'Zoopark'],
  haxterberg: ['Maspernplatz', 'Haxterberg', 'Schloß Hamborn', 'Borchen', 'Wewer'],
  havel: ['Havelchaussee', 'Grunewaldturm', 'Stößenseebrücke', 'Heerstraße', 'Messe Süd'],
}
const margin = {
  city: 2400,
  north: 2400,
  long: 3400,
  havel: 2900,
  haxterberg: 2700,
  grafenberg: 2380,
  seentour: 2300,
}
const turn = {
  city: 0.62,
  north: 0.55,
  long: -0.42,
  havel: 0.5,
  haxterberg: 0.3,
  grafenberg: 0.38,
  seentour: 0.58,
}

function survey(course: Circuit) {
  const points = Array.from({ length: steps }, (_, i) => {
    const at = (course.length * i) / steps
    const { x, z } = course.position(at)
    return { x, z, height: elevation(course, at) }
  })
  const xs = points.map((p) => p.x),
    zs = points.map((p) => p.z),
    heights = points.map((p) => p.height)
  const x0 = Math.min(...xs),
    x1 = Math.max(...xs),
    z0 = Math.min(...zs),
    z1 = Math.max(...zs)
  const low = Math.min(...heights)
  const cx = (x0 + x1) / 2,
    cz = (z0 + z1) / 2
  // Lay the longest extent of the loop across the window, then turn it a little into depth.
  let a = 0,
    b = 0,
    c = 0
  for (const p of points) {
    a += (p.x - cx) ** 2
    b += (p.x - cx) * (p.z - cz)
    c += (p.z - cz) ** 2
  }
  let axis = -0.5 * Math.atan2(2 * b, a - c)
  if (axis > Math.PI / 2) axis -= Math.PI
  if (axis < -Math.PI / 2) axis += Math.PI
  return {
    points,
    cx,
    cz,
    low,
    rise: Math.max(18, Math.max(...heights) - low),
    radius: Math.max(x1 - x0, z1 - z0) / 2 + margin[course.id],
    heading: axis + turn[course.id],
  }
}
type Survey = ReturnType<typeof survey>
const surveys = new Map<Circuit, Survey>()
const surveyOf = (course: Circuit) => {
  const found = surveys.get(course) ?? survey(course)
  surveys.set(course, found)
  return found
}

/** The flat ground, drawn once per course. CSS lays it into the same perspective as `project`. */
function paintGround(
  canvas: HTMLCanvasElement,
  course: Circuit,
  land: Survey,
  map: ReturnType<typeof useCartography>,
) {
  const g = canvas.getContext('2d')
  if (!g) return
  const { cx, cz, radius } = land
  const metres = (2 * radius) / pixels
  const paths = map(cx - radius, cz - radius, cx + radius, cz + radius, 'overview')
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.globalCompositeOperation = 'source-over'
  g.fillStyle = '#0f1a17'
  g.fillRect(0, 0, pixels, pixels)
  g.setTransform(1 / metres, 0, 0, 1 / metres, -(cx - radius) / metres, -(cz - radius) / metres)
  g.lineJoin = 'round'
  const area = (d: string, fill: string) => {
    if (!d) return
    g.fillStyle = fill
    g.fill(new Path2D(d), 'evenodd')
  }
  const line = (d: string, stroke: string, width: number, dash: number[] = []) => {
    if (!d) return
    g.strokeStyle = stroke
    g.lineWidth = width * metres
    g.setLineDash(dash.map((v) => v * metres))
    g.stroke(new Path2D(d))
  }
  area(paths.urban, '#1a2925')
  area(paths.parks, '#163b2a')
  area(paths.woods, '#123f2c')
  area(paths.water, '#136a69')
  line(paths.water, 'rgba(95,208,170,.35)', 1.2)
  line(paths.local, 'rgba(190,225,210,.2)', 0.9)
  line(paths.minor, 'rgba(190,225,210,.32)', 1.3)
  line(paths.rail, 'rgba(190,225,210,.16)', 1.2, [7, 6])
  line(paths.major, 'rgba(215,240,228,.6)', 2.2)
  if (course.atlas === 'duesseldorf') {
    const river = atlasRiver()
    area(river, '#136a69')
    line(river, 'rgba(95,208,170,.5)', 1.6)
  }
  const bridges =
    course.atlas !== 'duesseldorf'
      ? course.geography.bridges
      : [...circuits.city.geography.bridges, ...circuits.long.geography.bridges]
  line(
    bridges.map((b) => 'M' + b.points.map((p) => p.x + ' ' + p.z).join('L')).join(''),
    'rgba(225,245,235,.8)',
    3,
  )
  // Fade the square into the page.
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.globalCompositeOperation = 'destination-in'
  const half = pixels / 2
  const edge = g.createRadialGradient(half, half, pixels * 0.2, half, half, half)
  edge.addColorStop(0, '#000')
  edge.addColorStop(0.6, 'rgba(0,0,0,.9)')
  edge.addColorStop(1, 'rgba(0,0,0,0)')
  g.fillStyle = edge
  g.fillRect(0, 0, pixels, pixels)
}

type Camera = {
  heading: number
  relief: number
  distance: number
  scale: number
  x: number
  y: number
}
function project(land: Survey, camera: Camera, x: number, z: number, height: number) {
  const px = (x - land.cx) * camera.scale,
    pz = (z - land.cz) * camera.scale
  const c = Math.cos(camera.heading),
    s = Math.sin(camera.heading)
  const across = c * px - s * pz,
    away = s * px + c * pz
  const depth = away * Math.sin(tilt) + height * Math.cos(tilt)
  const near = camera.distance / (camera.distance - depth)
  return {
    x: camera.x + across * near,
    y: camera.y + (away * Math.cos(tilt) - height * Math.sin(tilt)) * near,
    depth,
  }
}
const wallHeight = (land: Survey, height: number, u: number) =>
  (40 + (150 * (height - land.low)) / land.rise) * u

function bounds(land: Survey, camera: Camera) {
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity
  for (const p of land.points)
    for (const h of [0, wallHeight(land, p.height, camera.relief)]) {
      const q = project(land, camera, p.x, p.z, h)
      x0 = Math.min(x0, q.x)
      x1 = Math.max(x1, q.x)
      y0 = Math.min(y0, q.y)
      y1 = Math.max(y1, q.y)
    }

  return { x0, y0, x1, y1 }
}

/** Keep the scale on a turn until a marker would reach the live toolbar,
 * profile or the copy on the left. Scaling distance, ground and relief
 * together leaves the perspective intact. */
function turnMap(
  land: Survey,
  base: Camera,
  by: number,
  size: Size,
  top: number,
  bottom: number,
  controls: number,
) {
  const c = { ...base, heading: base.heading + by }
  if (!by || !top) return c
  const { width, u, narrow } = size
  const gap = 15 * u + 4
  const left = gap + (narrow ? 0 : controls || Math.min(width * 0.49, 558 * u))
  const right = width - gap
  const ceiling = top + gap,
    floor = bottom - gap
  if (right <= left || floor <= ceiling) return c
  const { x0, y0, x1, y1 } = bounds(land, c)
  const k = Math.min(1, (right - left) / (x1 - x0), (floor - ceiling) / (y1 - y0))
  c.x = clamp(c.x, left - (x0 - c.x) * k, right - (x1 - c.x) * k)
  c.y = clamp(c.y, ceiling - (y0 - c.y) * k, floor - (y1 - c.y) * k)
  c.scale *= k
  c.relief *= k
  c.distance *= k
  return c
}

/** Frame the whole loop with room for the controls. */
function frame(
  land: Survey,
  { width, height, u, narrow }: Size,
  mapBottom: number,
  mapTop: number,
  mapLeft: number,
): Camera {
  const box = narrow
    ? {
        left: 32 * u,
        top: Math.min(mapBottom - 60, mapTop),
        right: width - 32 * u,
        bottom: mapBottom - 14 * u,
      }
    : { left: mapLeft, top: Math.min(196 * u, height * 0.28), right: width - 90 * u, bottom: mapBottom }
  // Keep the relief proportional to the available space. The extrusion alone
  // used to fill a short window and the camera would shrink the course to a dot.
  const relief = Math.min(u, Math.max(0.08, (box.bottom - box.top) / 390))
  const camera = { heading: land.heading, relief, distance: 2100 * u, scale: 0.1, x: 0, y: 0 }
  for (let n = 0; n < 8; n++) {
    const { x0, y0, x1, y1 } = bounds(land, camera)
    camera.scale *= Math.min((box.right - box.left) / (x1 - x0), (box.bottom - box.top) / (y1 - y0))
    camera.x += (box.left + box.right - x0 - x1) / 2
    camera.y += (box.top + box.bottom - y0 - y1) / 2
  }
  return camera
}

type Wall = { foot: ReturnType<typeof project>; top: ReturnType<typeof project> }[]
function paintWall(canvas: HTMLCanvasElement, wall: Wall, { width, height, u }: Size) {
  const ratio = Math.min(2, devicePixelRatio || 1)
  const wide = Math.round(width * ratio),
    high = Math.round(height * ratio)
  // A new size also clears the canvas. Turning the map only needs the second.
  if (canvas.width !== wide || canvas.height !== high) {
    canvas.width = wide
    canvas.height = high
  }
  const g = canvas.getContext('2d')
  if (!g) return
  g.setTransform(ratio, 0, 0, ratio, 0, 0)
  g.clearRect(0, 0, width, height)
  g.lineJoin = 'round'
  g.beginPath()
  for (const { foot } of wall) g.lineTo(foot.x, foot.y)
  g.closePath()
  g.strokeStyle = 'rgba(5,9,8,.75)'
  g.lineWidth = 11 * u
  g.stroke()
  g.strokeStyle = 'rgba(95,208,112,.5)'
  g.lineWidth = 2 * u
  g.stroke()
  const order = wall.map((_, i) => i).sort((a, b) => wall[a].foot.depth - wall[b].foot.depth)
  for (const i of order) {
    const a = wall[i],
      b = wall[(i + 1) % wall.length]
    const am = { x: (a.foot.x + a.top.x) / 2, y: (a.foot.y + a.top.y) / 2 },
      bm = { x: (b.foot.x + b.top.x) / 2, y: (b.foot.y + b.top.y) / 2 }
    for (const [p, q, r, s, tone] of [
      [a.top, b.top, bm, am, 'rgba(120,225,120,.42)'],
      [am, bm, b.foot, a.foot, 'rgba(23,150,140,.34)'],
    ] as const) {
      g.fillStyle = tone
      g.beginPath()
      g.moveTo(p.x, p.y)
      g.lineTo(q.x + 0.4, q.y)
      g.lineTo(r.x + 0.4, r.y)
      g.lineTo(s.x, s.y)
      g.fill()
    }
  }
}

type RoutePageProps = {
  /** During a ride the page shows where it is. Course and start stay as they are. */
  live?: Workout
  plan?: Planner
  course: Circuit
  stops: Stop[]
  position: number
  hover?: number
  select: (course: Circuit) => void
  choose: (at: number) => void
  preview: (at?: number) => void
  apply: () => void
  close: () => void
  open: (panel: Panel) => void
}

// The last route name can extend into the course, especially at the minimum
// font size. Measure the settled box, not the animated entry transform.
function useCoursePicker(shown: boolean, size: Size) {
  const ref = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState<PinObstacle>()
  useLayoutEffect(() => {
    const row = ref.current
    if (!shown || !row) return
    const measure = () => {
      const { offsetLeft: x, offsetTop: y, offsetWidth: w, offsetHeight: h } = row
      const next: PinObstacle = [x - 4, y - 4, x + w + 4, y + h + 4]
      setBox((old) => (old?.every((v, i) => v === next[i]) ? old : next))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(row)
    return () => observer.disconnect()
  }, [shown, size])
  return { ref, box: shown ? box : undefined }
}

export function RoutePage(props: RoutePageProps) {
  const { live, course, stops, position, hover, select, choose, preview, apply, close, open, plan } =
    props
  const { page, canvas: laneCanvas, painter, size: measured } = useLanePage()
  // A phone on its side has room for a map beside the text, but not below it.
  const landscape = measured.width >= 520 && measured.width >= measured.height * 1.16
  const compact = landscape && measured.height < 630 && !live && !plan
  const stacked = !landscape || (!live && !compact)
  // Portrait tablets stack the whole editor between the map and the profile.
  // Leave room for two title lines and the pennants above the highest climb.
  const portraitTablet = !live && measured.narrow && measured.width >= 680
  const size = useMemo(() => {
    if (portraitTablet)
      return { ...measured, u: Math.min(measured.u, measured.height / 1080, measured.width / 740) }
    return measured.narrow && !stacked ? { ...measured, narrow: false } : measured
  }, [measured, stacked, portraitTablet])
  const ground = useRef<HTMLCanvasElement>(null)
  const wallCanvas = useRef<HTMLCanvasElement>(null)
  const [turned, turnTo] = useState<{ course: Circuit; by: number }>()
  const [listed, showList] = useState(false)
  const cartography = useCartography(course.atlas)
  const { u, width, height, narrow } = size

  const land = surveyOf(course)
  const profileScale = Math.min(u, height / (narrow || height < 540 ? 1350 : 900))
  const mapBottom = narrow ? height * (plan ? 0.445 : 0.47) : height - profileScale * 268
  const pickerBottom = Math.max(86, 118 * u) + 52 * u + 12
  const mapTop = portraitTablet ? pickerBottom + 72 * u : 200 * u + 22
  const fullEditor = !live && width >= 680 && height > 540
  const mapLeft = fullEditor && !compact ? (plan ? 630 : 720) * u : 590 * u
  // Room for the start picker, or the wider row of navigation arrows.
  const controls = fullEditor && !narrow ? mapLeft - 24 * u : 0
  // Keep the western tip of PB 1 above “All places” even in a tall
  // window. The start controls stay at the same height in design pixels.
  const frameBottom =
    course.id === 'seentour' && !narrow && !live && !plan ? Math.min(mapBottom, 840 * u) : mapBottom
  const settled = useMemo(
    () => frame(land, size, frameBottom, mapTop, mapLeft),
    [land, size, frameBottom, mapTop, mapLeft],
  )
  const by = turned?.course === course ? turned.by : 0
  const barBottom = live
    ? (narrow ? 18 * u + Math.max(40, 42 * u) : 52 * u + Math.max(20, 24 * u)) + 4
    : 0
  const labelTop = narrow && !live ? pickerBottom : fullEditor ? (plan ? 90 : 155) * u : barBottom
  const camera = useMemo(
    () => turnMap(land, settled, by, size, fullEditor ? labelTop : barBottom, mapBottom, controls),
    [land, settled, by, size, fullEditor, labelTop, barBottom, mapBottom, controls],
  )
  const wall = useMemo<Wall>(
    () =>
      land.points.map((p) => ({
        foot: project(land, camera, p.x, p.z, 0),
        top: project(land, camera, p.x, p.z, wallHeight(land, p.height, camera.relief)),
      })),
    [land, camera, size.u],
  )
  useEffect(() => paintGround(ground.current!, course, land, cartography), [course, land, cartography])
  useLayoutEffect(() => paintWall(wallCanvas.current!, wall, size), [wall, size])
  const drawn = useRef<{ course?: Circuit; size?: Size }>({})
  useLayoutEffect(() => {
    const lanes = painter.current!
    const { course: before, size: old } = drawn.current
    drawn.current = { course, size }
    if (old !== size) lanes.resize(size.width, size.height)
    const crown = [...wall, wall[0]].map((w) => w.top)
    const bands = [0, 1, 2].map((lane) =>
      along(
        crown.map((p): Point => [p.x, p.y + lane * 8.5 * size.u]),
        6.2 * size.u,
        true,
      ),
    )
    const settledSize = old === size || !old
    lanes.show(bands, null, settledSize && before !== course ? 850 : 0)
  }, [wall, size, course])

  const metresPerPixel = (2 * land.radius) / pixels
  const floor = [
    `translate(${camera.x}px,${camera.y}px)`,
    `perspective(${camera.distance}px)`,
    `rotateX(${tilt}rad) rotateZ(${camera.heading}rad)`,
    `scale(${camera.scale * metresPerPixel}) translate(-50%,-50%)`,
  ].join(' ')
  const spot = (at: number) => {
    const t = (wrap(at, course.length) / course.length) * steps
    const i = Math.floor(t) % steps
    const a = wall[i].top,
      b = wall[(i + 1) % steps].top
    return { x: mix(a.x, b.x, t - Math.floor(t)), y: mix(a.y, b.y, t - Math.floor(t)) }
  }
  const nameAt = (at: number) => stops.find((s) => s.at === at)?.name ?? course.progress(at).segment

  // Elevation strip along the lower edge
  const max = Math.floor(course.length)
  const strip = { top: height - 198 * profileScale, height: 198 * profileScale, side: 48 * u }
  // The graph scales with height, but the start sign and its stem scale with
  // the type. Include both in the slider's hit area, independent of position.
  const crest = (profileBase - profileRise) * profileScale
  const stem = 18 * u
  // The shared flag is 1.05 em high, with another 0.58 em of vertical padding.
  const headroom = 1.63 * Math.max(13, 20 * u) + stem + 8
  const scrubHeight = strip.height + (fullEditor ? Math.max(0, headroom - crest) : 0)
  const across = (at: number) => strip.side + (at / course.length) * (width - 2 * strip.side)
  // The return action extends into the profile in portrait. Reserve its footprint
  // plus the label height even where a hill would lift the marker behind it.
  const profileLabelTop = live ? strip.top + (narrow ? 26 * u : 0) + Math.max(28, 40 * u) : 0
  const lapM = live ? wrap(live.frame.distanceM, course.length) : 0
  // Highlight the plan ahead, or the distance already covered in a live lap.
  // Both can pass the zero point, and the map must follow metres, not projected pixels.
  const plannedM = plan?.valid ? plan.suggestion.km * 1000 : 0
  const partial = plannedM > 0 && plannedM < course.length - 15
  const highlight = !!live || partial
  const from = wrap(position - lapM, course.length)
  const to = from + (live ? lapM : plannedM)
  const ridden =
    to <= course.length
      ? [[from, to]]
      : [
          [from, course.length],
          [0, to - course.length],
        ]
  function routeLeg() {
    const start = spot(from)
    const end = spot(to)
    let d = `M${start.x} ${start.y}`
    for (let i = Math.floor((from / course.length) * steps) + 1; i < (to / course.length) * steps; i++) {
      const { x, y } = wall[i % steps].top
      d += ` L${x.toFixed(1)} ${y.toFixed(1)}`
    }
    return d + ` L${end.x} ${end.y}`
  }
  const leg = partial ? routeLeg() : undefined
  const drop = useMemo(() => {
    const y = (at: number) =>
      (profileBase - ((elevation(course, at) - land.low) / land.rise) * profileRise) * profileScale
    const points = Array.from({ length: 431 }, (_, i) => {
      const x = -10 + ((width + 20) * i) / 430
      return [x, y(((x - 48 * u) / (width - 96 * u)) * course.length)]
    })
    const line = (offset: number) =>
      'M' + points.map(([x, y]) => x.toFixed(1) + ' ' + (y + offset).toFixed(1)).join('L')
    return {
      y,
      area: line(16 * profileScale),
      lines: colors.map((_, lane) => line(lane * 8 * profileScale)),
    }
  }, [course, land, u, width, profileScale])

  const at = hover ?? position
  const incline = course.grade(at)
  const start = spot(position)
  const partner = useCompanion(!!live)
  const other = partner && spot(partner.distanceM)
  const goal = live?.upcomingFinish
  const finishAt = goal
    ? wrap(goal.line, course.length)
    : plan?.valid
      ? plan.suggestion.finish.at
      : undefined
  const finish = finishAt === undefined ? undefined : spot(finishAt)
  // Map coordinates coincide a whole lap before the finish, too. While riding,
  // merge the pennants only when the remaining distance really is that small.
  const same = live
    ? !!goal && goal.line - live.distance <= 15
    : finishAt !== undefined &&
      Math.min(Math.abs(finishAt - position), course.length - Math.abs(finishAt - position)) <= 15
  const picker = useCoursePicker(!live && !narrow, size)
  const signs = mapPennants(start, same ? undefined : finish, {
    width,
    u,
    top: labelTop,
    left: controls,
    picker: picker.box,
    bottom: narrow ? mapBottom : height - scrubHeight,
    live: !!live,
    combined: same,
  })
  const { below: startBelow, shift: startShift } = signs.start
  const finishBelow = signs.finish?.below
  const finishShift = signs.finish?.shift
  const pinOnly = !signs.finish
  const leftM =
    finish && !same && pinOnly ? (live && goal ? goal.line - live.distance : plannedM) : undefined
  const flagBeside =
    leftM === undefined ? undefined : leftM >= 1000 ? km(leftM) + ' km' : distance(leftM)
  const shareProfileLabel =
    finishAt !== undefined &&
    !same &&
    Math.abs(across(finishAt) - across(position)) < Math.max(50, (live ? 58 : 78) * u)
  const startLabel = live
    ? same
      ? t('Du · Ziel', 'You · finish')
      : 'Du'
    : same
      ? t('Start / Ziel', 'Start / finish')
      : t('Start', 'Start')
  const finishLabel =
    (plan && !plan.targets.targetKm) || goal?.since ? t('Ziel ≈', 'Finish ≈') : t('Ziel', 'Goal')
  const shift = (x: number, half: number) => {
    const inset = half * Math.max(0.68, u) + 8
    return clamp(x, inset, width - inset) - x
  }
  const look = hover === undefined ? undefined : spot(hover)
  const taken = signs.obstacles
  if (picker.box) taken.push(picker.box)
  if (look) {
    const half = nameAt(at).length * 5 * u + 10 * u
    taken.push([look.x - half, look.y - 58 * u, look.x + half, look.y + 14 * u])
  }
  let partnerPlacement: ReturnType<typeof partnerOffset> | undefined
  if (other) {
    taken.push([0, 0, width, barBottom])
    partnerPlacement = partnerOffset(
      other.x,
      other.y,
      start,
      finish,
      width,
      narrow ? mapBottom : strip.top,
      taken,
    )
    const x = other.x + partnerPlacement.dx,
      y = other.y + partnerPlacement.dy
    taken.push([x - 12, y - 12, x + 12, y + 12])
  }
  const marks = named[course.id].flatMap((name) => stops.find((s) => s.name === name) ?? [])
  if (live && Math.min(lapM, course.length - lapM) > course.length / 40)
    marks.unshift({ name: t('Start', 'Start'), at: wrap(live.startM, course.length) })
  const ahead = live
    ? stops
        .map((s) => ({ ...s, left: wrap(s.at - position, course.length) || course.length }))
        .sort((a, b) => a.left - b.left)
        .slice(0, 3)
    : []
  const labels = marks.flatMap((stop) => {
    const p = spot(stop.at)
    const half = (stop.name.length * 4.8 + 8) * Math.max(u, 0.78)
    const box = [p.x - half, p.y - 56 * u, p.x + half, p.y] as const
    const blocked = taken.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])
    if (
      blocked ||
      (labelTop && box[1] < labelTop) ||
      box[0] < (narrow ? 6 : 540 * u) ||
      box[2] > width - 8 * u
    )
      return []
    taken.push(box)
    return [{ ...stop, ...p }]
  })
  let end = -1
  const captions = [...marks]
    .sort((a, b) => a.at - b.at)
    .flatMap((stop) => {
      const w = stop.name.length * 8.5 * Math.max(u, 0.78)
      const x = clamp(across(stop.at), w / 2 + 16 * u, width - w / 2 - 210 * u)
      if (narrow || x - w / 2 < end) return []
      end = x + w / 2 + 14 * u
      return [{ name: stop.name, x }]
    })

  const drag = useRef<'start' | { x: number; by: number } | null>(null)
  const [grabbing, grab] = useState(false)
  function closest(e: PointerEvent, reach: number) {
    let best = 0,
      gap = Infinity
    wall.forEach(({ foot, top }, i) => {
      for (const p of [foot, top]) {
        const d = (p.x - e.clientX) ** 2 + (p.y - e.clientY) ** 2
        if (d < gap) {
          gap = d
          best = i
        }
      }
    })
    if (gap > (reach * u) ** 2) return
    const metres = (best / steps) * course.length
    const step = (18 * course.length) / 9000
    return stops.find((s) => Math.abs(s.at - metres) < step)?.at ?? Math.round(metres)
  }
  const map = {
    onPointerDown(e: PointerEvent<HTMLDivElement>) {
      if (e.button) return
      e.currentTarget.setPointerCapture(e.pointerId)
      const hit = closest(e, 46)
      preview()
      showList(false)
      if (hit !== undefined && !live) {
        drag.current = 'start'
        choose(hit)
      } else {
        drag.current = { x: e.clientX, by }
        grab(true)
      }
    },
    onPointerMove(e: PointerEvent<HTMLDivElement>) {
      const held = drag.current
      if (held === 'start') {
        const hit = closest(e, 400)
        if (hit !== undefined) choose(hit)
      } else if (held) turnTo({ course, by: held.by - ((e.clientX - held.x) / width) * 2.6 })
      else if (e.pointerType === 'mouse') preview(closest(e, 46))
    },
    onPointerUp() {
      drag.current = null
      grab(false)
    },
    onPointerCancel() {
      drag.current = null
      grab(false)
    },
    onPointerLeave() {
      if (!drag.current) preview()
    },
  }
  const scrub = (e: PointerEvent<HTMLDivElement>) => {
    const raw = clamp(((e.clientX - strip.side) / (width - 2 * strip.side)) * course.length, 0, max)
    const metres = (6 * course.length) / (width - 2 * strip.side)
    const value = stops.find((s) => Math.abs(s.at - raw) < metres)?.at ?? Math.round(raw)
    if (!live && e.currentTarget.hasPointerCapture(e.pointerId)) {
      preview()
      choose(value)
    } else if (e.pointerType === 'mouse') preview(value)
  }
  function key(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const step = e.shiftKey ? 100 : 1
    const by = {
      ArrowLeft: -step,
      ArrowDown: -step,
      ArrowRight: step,
      ArrowUp: step,
      PageUp: 1000,
      PageDown: -1000,
      Home: -max,
      End: max,
    }[e.key]
    if (by === undefined) return
    e.preventDefault()
    preview()
    choose(clamp(Math.round(position) + by, 0, max))
  }
  const own = !stops.some((s) => Math.abs(s.at - position) < 1e-6)
  const choices = own
    ? [...stops, { name: t('Eigener Startpunkt', 'Own start point'), at: position }].sort(
        (a, b) => a.at - b.at,
      )
    : stops
  const current = choices.findIndex((s) => Math.abs(s.at - position) < 1e-6)
  const stepTo = (by: number) => choose(choices[wrap(current + by, choices.length)].at)
  const list = useRef<HTMLDivElement>(null)
  const wasListed = useRef(false)
  const planning = !!plan
  useLayoutEffect(() => {
    if (listed) {
      const selected = list.current?.children[current]
      selected?.scrollIntoView({ block: 'nearest' })
      if (planning && !wasListed.current && selected instanceof HTMLElement)
        selected.focus({ preventScroll: true })
    }
    if (planning && !listed && wasListed.current) {
      page.current
        ?.querySelector<HTMLButtonElement>('.wish-places button')
        ?.focus({ preventScroll: true })
    }
    wasListed.current = listed
  }, [listed, current, size, planning, page])

  const words = routeLines(course.title)
  const longest = Math.max(...words.map((w) => w.length))
  const oneLine = live ? height < 680 || (narrow && height < 820) : compact || (narrow && height < 735)
  const heading = oneLine
    ? Math.min(
        (narrow ? 58 : 78) * u,
        (narrow ? width - 58 * u : Math.min(width * 0.41, 485 * u)) / (course.title.length * 0.525),
      )
    : narrow
      ? Math.min(58 * u, (width - 56 * u) / (longest * 0.49))
      : Math.min(98 * u, (470 * u) / (longest * 0.475))
  return (
    <dialog
      ref={page}
      className={'route-page' + (live ? ' live' : '') + (plan ? ' planning' : '')}
      aria-label={
        live
          ? t('Deine Runde', 'Your loop')
          : plan
            ? t('Strecke planen', 'Plan route')
            : t('Strecken', 'Routes')
      }
      data-narrow={narrow || undefined}
      data-compact={compact || undefined}
      style={{ '--u': u + 'px', '--profile-height': scrubHeight + 'px' } as CSSProperties}
      onCancel={(e) => {
        e.preventDefault()
        if (listed) showList(false)
        else close()
      }}
    >
      <div
        className="route-ground"
        role="img"
        aria-label={t('Streckenkarte · ', 'Route map · ') + course.title}
      >
        <canvas ref={ground} width={pixels} height={pixels} style={{ transform: floor }} />
      </div>
      <canvas ref={wallCanvas} className="route-wall" aria-hidden="true" />
      <div className="route-veil" aria-hidden="true" />
      <canvas
        ref={laneCanvas}
        className="route-lanes"
        data-part={partial || undefined}
        aria-hidden="true"
      />
      {leg && (
        <svg
          className="route-leg"
          aria-hidden="true"
          fill="none"
          strokeWidth={6.2 * u}
          strokeLinejoin="round"
        >
          {colors.map((color, i) => (
            <path key={color} d={leg} stroke={color} transform={`translate(0 ${i * 8.5 * u})`} />
          ))}
        </svg>
      )}
      <div
        className="route-map"
        data-near={hover !== undefined || undefined}
        data-turning={grabbing || undefined}
        style={{ height: narrow ? height * 0.52 : strip.top }}
        {...map}
      />
      <div className="route-labels" aria-hidden="true">
        {partner && other && partnerPlacement && (
          <svg width={width} height={height} className="partner-layer">
            <g transform={'translate(' + other.x + ' ' + other.y + ')'}>
              <PartnerSymbol pin={partner} {...partnerPlacement} />
            </g>
          </svg>
        )}
        {labels.map(({ name, x, y }) => (
          <span key={name} style={{ transform: `translate(${x}px,${y}px)` }}>
            <b>{name}</b>
          </span>
        ))}
        {look && hover !== position && (
          <span className="route-look" style={{ transform: `translate(${look.x}px,${look.y}px)` }}>
            <b>{nameAt(at)}</b>
          </span>
        )}
        {finish && !same && (
          <span
            className="route-start route-finish"
            data-below={finishBelow || undefined}
            data-pin-only={pinOnly || undefined}
            style={{ transform: `translate(${finish.x}px,${finish.y}px)` }}
          >
            <b style={{ left: finishShift }}>
              <FlagCheckered weight="fill" />
              {finishLabel}
            </b>
          </span>
        )}
        <span
          className="route-start"
          data-below={startBelow || undefined}
          style={{ transform: `translate(${start.x}px,${start.y}px)` }}
        >
          <b style={{ left: startShift }}>
            {startLabel}
            {flagBeside && (
              <i className="route-flag-beside">
                <FlagCheckered weight="fill" />
                {plan && !plan.targets.targetKm && '≈ '}
                {flagBeside}
              </i>
            )}
          </b>
        </span>
      </div>
      {live ? (
        <RideBar ride={live} close={close} title={t('Deine Runde', 'Your loop')}>
          <RoomButton place="map" open={() => open('together')} />
        </RideBar>
      ) : (
        <MenuBar page="routes" open={open} home={plan ? close : apply}>
          {plan ? (
            <button
              key="close-plan"
              type="button"
              className="wish-open"
              data-plan-switch=""
              onClick={close}
              aria-label={t('Planung schließen', 'Close planning')}
            >
              <X weight="bold" />
            </button>
          ) : (
            <button
              type="button"
              key="open-plan"
              className="wish-open"
              data-plan-switch=""
              onClick={() => {
                showList(false)
                preview()
                open('planner')
              }}
            >
              <MapTrifold weight="bold" />
              {t('Strecke planen', 'Plan route')}
            </button>
          )}
        </MenuBar>
      )}
      {!live && (
        <div
          ref={picker.ref}
          className="route-shapes"
          role="radiogroup"
          aria-label={t('Strecke wählen', 'Choose route')}
        >
          {Object.values(circuits).map((c) => (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={c === course}
              aria-label={c.title}
              title={c.cityName + ' · ' + c.title}
              tabIndex={c === course ? 0 : -1}
              onClick={() => select(c)}
              onKeyDown={(e) => {
                const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
                if (!by) return
                e.preventDefault()
                const all = Object.values(circuits)
                const next = wrap(all.indexOf(c) + by, all.length)
                select(all[next])
                e.currentTarget.parentElement?.querySelectorAll('button')[next].focus()
              }}
            >
              <RouteLine course={c} />
              <span>{c.title}</span>
            </button>
          ))}
        </div>
      )}
      <div
        className="route-copy"
        style={
          !narrow
            ? undefined
            : live
              ? { top: 'auto', bottom: strip.height - Math.min(12, 14 * u) }
              : { top: height * (plan ? 0.445 : 0.5) }
        }
      >
        {plan ? (
          <RoutePlanner plan={plan} apply={apply} listed={listed} list={() => showList(!listed)} />
        ) : (
          <>
            <h1 style={{ fontSize: heading }}>
              {oneLine ? course.title : words.map((w) => <span key={w}>{w} </span>)}
            </h1>
            <p className="route-facts">
              {live ? (
                <>
                  {t('Runde', 'Lap')} {Math.floor(live.frame.distanceM / course.length) + 1}
                  <b>{km(course.length - lapM)}</b> {t('km übrig', 'km left')}
                </>
              ) : (
                <>
                  {course.cityName} <b>{km(course.length)}</b> km <b>{Math.round(course.ascent)}</b>{' '}
                  {t('hm', 'm')}
                </>
              )}
            </p>
            <div className="route-place">
              <strong data-testid="route-place">
                {at === position && !live && t('Start: ', 'Start: ')}
                {nameAt(at)}
              </strong>
              <p>
                <b>{km(at)}</b> km <b>{Math.round(elevation(course, at))}</b>{' '}
                {t('m Höhe', 'm elevation')} <b>{grade(incline)}</b>
              </p>
            </div>
            {live && (
              <ol className="route-ahead" aria-label={t('Auf dem Weg', 'On the way')}>
                {partner && (
                  <li className="partner-summary">
                    <b>{partner.alias}</b> · {separation(partner)}
                  </li>
                )}
                {ahead.slice(0, partner ? 2 : 3).map(({ name, at, left }) => (
                  <li key={at}>
                    <b>{name}</b> in {distance(left)}
                  </li>
                ))}
              </ol>
            )}
            <div className="route-go">
              <button
                type="button"
                className="lane-button"
                data-plan-switch={live ? undefined : ''}
                onClick={live ? close : apply}
              >
                <span>
                  {live ? t('Zurück zur Fahrt', 'Back to the ride') : t('Hier starten', 'Start here')}
                </span>
              </button>
              {!live && (
                <>
                  <button
                    type="button"
                    aria-label={t('Vorheriger Startpunkt', 'Previous start point')}
                    onClick={() => stepTo(-1)}
                  >
                    <CaretLeft weight="bold" />
                  </button>
                  <button
                    type="button"
                    aria-label={t('Nächster Startpunkt', 'Next start point')}
                    onClick={() => stepTo(1)}
                  >
                    <CaretRight weight="bold" />
                  </button>
                  <button
                    type="button"
                    className="quiet"
                    aria-expanded={listed}
                    onClick={() => showList(!listed)}
                  >
                    {t('Alle Orte', 'All places')}
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </div>
      {listed && (
        <div className="route-list" data-plan-switch={plan ? 'places' : undefined}>
          <header>
            <h2>{t('Startpunkt', 'Start point')}</h2>
            <button
              type="button"
              aria-label={t('Orte schließen', 'Close places')}
              onClick={() => showList(false)}
            >
              <X weight="bold" />
            </button>
          </header>
          <div
            ref={list}
            role="radiogroup"
            aria-label={t('Startpunkt', 'Start point')}
            onPointerLeave={() => preview()}
          >
            {choices.map(({ name, at }, i) => (
              <button
                key={at}
                type="button"
                role="radio"
                aria-checked={i === current}
                tabIndex={i === current ? 0 : -1}
                onClick={() => {
                  choose(at)
                  if (plan) {
                    preview()
                    showList(false)
                  }
                }}
                onPointerMove={(e) => {
                  if (e.pointerType === 'mouse') preview(at)
                }}
                onKeyDown={(e) => {
                  const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
                  if (!by) return
                  e.preventDefault()
                  preview()
                  const next = wrap(i + by, choices.length)
                  const buttons = e.currentTarget.parentElement!.querySelectorAll('button')
                  // Leaving a custom start point removes its row. Focus the place itself.
                  const target = buttons[next]
                  target.focus({ preventScroll: true })
                  choose(choices[next].at)
                }}
              >
                <span>{name}</span>
                <small>{km(at)} km</small>
              </button>
            ))}
          </div>
        </div>
      )}
      <svg
        className="route-profile"
        viewBox={`0 0 ${width} ${strip.height}`}
        style={{ height: strip.height }}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="route-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset=".2" stopColor="#17857f" stopOpacity=".6" />
            <stop offset=".85" stopColor="#0b100f" stopOpacity="0" />
          </linearGradient>
          {highlight && (
            <clipPath id="route-ridden">
              {ridden.map(([from, to]) => (
                <rect
                  key={from}
                  x={across(from)}
                  width={across(to) - across(from)}
                  height={strip.height}
                />
              ))}
            </clipPath>
          )}
        </defs>
        <path d={drop.area + `L${width} ${strip.height}L0 ${strip.height}Z`} fill="url(#route-fill)" />
        {colors.map((color, lane) => (
          <path
            key={color}
            d={drop.lines[lane]}
            fill="none"
            stroke={color}
            strokeWidth={5.5 * profileScale}
            strokeLinejoin="round"
            opacity={highlight ? 0.32 : undefined}
          />
        ))}
        {highlight && (
          <g clipPath="url(#route-ridden)">
            {colors.map((color, lane) => (
              <path
                key={color}
                d={drop.lines[lane]}
                fill="none"
                stroke={color}
                strokeWidth={5.5 * profileScale}
                strokeLinejoin="round"
              />
            ))}
          </g>
        )}
      </svg>
      <div className="route-captions" aria-hidden="true">
        {captions.map(({ name, x }) => (
          <span key={name} style={{ left: x, bottom: 28 * profileScale }}>
            {name}
          </span>
        ))}
        {look && hover !== undefined && (
          <i
            style={{
              left: across(hover),
              top: strip.top + drop.y(hover) - 10 * u,
              bottom: 52 * profileScale,
            }}
          />
        )}
        {finishAt !== undefined && !same && (
          <i
            className="route-to"
            style={{
              left: across(finishAt),
              top: Math.max(profileLabelTop, strip.top + drop.y(finishAt) - 9 * u),
              bottom: 52 * profileScale,
            }}
          >
            {!shareProfileLabel && <FlagCheckered weight="fill" />}
          </i>
        )}
        <i
          className="route-from"
          style={{
            left: across(position),
            top: Math.max(profileLabelTop, strip.top + drop.y(position) - stem),
            bottom: 52 * profileScale,
          }}
        >
          <b style={{ left: shift(across(position), (live ? 24 : 48) + (shareProfileLabel ? 25 : 0)) }}>
            {live ? 'Du' : t('Start', 'Start')}
            {shareProfileLabel && <FlagCheckered weight="fill" />}
          </b>
        </i>
      </div>
      <div
        className="route-scrub"
        {...(!live && {
          role: 'slider',
          tabIndex: 0,
          'aria-label': t('Startposition auf der Strecke', 'Start position on the route'),
          'aria-description': t(
            'Pfeiltasten für einzelne Meter, mit Umschalttaste für 100 Meter.',
            'Arrow keys for single metres, with Shift for 100 metres.',
          ),
          'aria-valuemin': 0,
          'aria-valuemax': max,
          'aria-valuenow': Math.min(max, Math.round(position)),
          'aria-valuetext': Math.round(position) + ' m · ' + nameAt(position),
          onKeyDown: key,
        })}
        style={{ height: scrubHeight }}
        onPointerDown={(e) => {
          if (e.button) return
          e.currentTarget.setPointerCapture(e.pointerId)
          scrub(e)
        }}
        onPointerMove={scrub}
        onPointerLeave={() => preview()}
        onPointerCancel={() => preview()}
      />
      {!narrow && width > 960 && height > 540 && !listed && !plan && (
        <p className="route-hint">
          {live
            ? t('Ziehen dreht die Karte', 'Drag to turn the map')
            : t(
                'Startpunkt auf Karte oder Profil ziehen, daneben ziehen dreht die Karte',
                'Drag the start point on the map or profile. Drag beside it to turn the map',
              )}
        </p>
      )}
      <Attribution />
    </dialog>
  )
}
