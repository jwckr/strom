import { t } from '../i18n'
import {
  lazy,
  Suspense,
  memo,
  useId,
  useMemo,
  useState,
  useLayoutEffect,
  useRef,
  type MouseEvent,
} from 'react'
import { circuits, type Circuit } from '../world/course'
import { climbAt, type Climb } from '../world/climbs'
import { wrap, type XYZ } from '../world/path'
import type { Workout } from '../training/session'
import { Attribution } from './shared'
import { MapPin, CaretRight, ArrowUpRight, Mountains } from './icons'
import { distance, grade, km } from './format'
import { berlinLabels } from './mapData'
import { mapGeometry, routeStops } from './routeModel'
import { RoutePage } from './RoutePage'
import { useRoutePlanner } from './RoutePlanner'
import type { Panel } from './Hud'
import { RoomButton, useCompanion, type PartnerPin } from './RideRoom'
import { PartnerSymbol, partnerBearing, partnerOffset } from './PartnerPin'

const MapBase = lazy(() => import('./MapBase'))

type MapProps = {
  circuit: Circuit
  metres: number
  finishM?: number
  partner?: PartnerPin | null
  overview?: boolean
  onSelect?: (d: number) => void
}
const labels: [string, number, number][] = [
  ['Altstadt', 420, 405],
  ['Carlstadt', 410, 882],
  ['Hafen', -1210, 1325],
  ['Oberkassel', -1020, 82],
  ['Rheinpark', -216, -1450],
  ['Golzheim', 156, -2180],
  ['Pempelfort', 605, -536],
  ['Lörick', -2340, -1995],
  ['Niederkassel', -1450, -738],
  ['Rheinwiesen', -538, 356],
  ['Rheinturm', -540, 1490],
]
const lakeLabels: typeof labels = [
  ['Paderborn', 235, 460],
  ['Fischteiche', -1314, -1804],
  ['Talleseen', 138, -3753],
  ['Waldsee', -108, -4723],
  ['Habichtsee', -1371, -4623],
  ['Thuner See', -2937, -4632],
  ['Lippesee', -5231, -3721],
  ['Nesthauser See', -5276, -2927],
  ['Schloß Neuhaus', -2751, -2465],
  ['Padersee', -1625, -1128],
]
const paderbornLabels: typeof labels = [
  ['Paderborn', 235, 460],
  ['Flugplatz', 1560, 3900],
  ['Haxtergrund', 2410, 5350],
  ['Schloß Hamborn', 1680, 6700],
  ['Borchen', -2050, 6480],
  ['Wewer', -3903, 4019],
  ['Ellerbach', 140, 6270],
  ['Alme', -3000, 4620],
  ['Riemekeviertel', -1050, 420],
  ['Südstadt', -120, 1940],
]
const hillLabels: typeof labels = [
  ['Zoopark', 2420, -1310],
  ['Grafenberg', 3950, -1350],
  ['Wildpark', 5040, -1900],
  ['Gerresheim', 6440, -720],
  ['Knittkuhl', 7010, -4320],
  ['Wolfsaap', 5820, -3790],
  ['Aaper Wald', 4480, -3630],
  ['Rath', 3320, -3840],
  ['Mörsenbroich', 2980, -2590],
  ['Düsseltal', 2790, -970],
]
const northLabels: typeof labels = [
  ['Uerdingen', -8520, -14058],
  ['Mündelheim', -5650, -14011],
  ['Wittlaer', -1550, -9950],
  ['Kaiserswerth', -1240, -7952],
  ['Arena', -2360, -3550],
  ['Golzheim', -290, -1830],
  ['Hafen', -6440, -11986],
  ['Serm', -3845, -13124],
  ['Nierst', -4255, -9445],
  ['Langst-Kierst', -4920, -7760],
  ['Lohausen', -2040, -5320],
  ['Stockum', -640, -3330],
  ['Bockum', -2870, -11490],
  ['Gellep', -6860, -10927],
  ['Ilverich', -5200, -6350],
]
const routeLabels = {
  city: labels,
  long: northLabels,
  north: labels,
  grafenberg: hillLabels,
  havel: berlinLabels,
  haxterberg: paderbornLabels,
  seentour: lakeLabels,
} satisfies Record<Circuit['id'], typeof labels>

function visibleLabels(
  items: typeof labels,
  cx: number,
  cy: number,
  width: number,
  height: number,
  scale: number,
  p: XYZ,
  goal?: XYZ,
) {
  const used: [number, number, number][] = []
  return items.filter(([name, x, z]) => {
    const half = (name.length * 2.9 + 5) * scale
    if (Math.abs(x - cx) > width / 2 - half || Math.abs(z - cy) > height / 2 - 9 * scale) return false
    if (Math.abs(p.x - x) < half + 12 * scale && Math.abs(p.z - z) < 18 * scale) return false
    if (
      goal &&
      Math.abs(goal.x + 7 * scale - x) < half + 10 * scale &&
      Math.abs(goal.z - 14 * scale - z) < 22 * scale
    )
      return false
    if (used.some(([u, v, a]) => Math.abs(u - x) < a + half && Math.abs(v - z) < 15 * scale))
      return false
    used.push([x, z, half])
    return true
  })
}

export const CourseMap = memo(function CourseMap({
  circuit,
  metres,
  finishM,
  partner,
  overview = false,
  onSelect,
}: MapProps) {
  const map = useMemo(() => mapGeometry(circuit), [circuit])
  const p = circuit.at(metres, 9)
  const width = overview ? Math.max(map.width, map.height) * 1.24 : 2020
  const height = overview ? width : width * 0.665
  const scale = width / (overview ? 430 : 218)
  const cx = overview ? map.cx : p.x + p.dx * 110,
    cy = overview ? map.cy : p.z + p.dz * 110
  const rotate = (Math.atan2(p.dx, -p.dz) * 180) / Math.PI
  const goal = finishM === undefined ? undefined : circuit.at(finishM, 9)
  const other = partner && circuit.at(partner.distanceM, 9)
  const pin = other && { x: (other.x - cx) / scale, y: (other.z - cy) / scale }
  const bearing =
    pin &&
    partnerBearing(pin, { x: (p.x - cx) / scale, y: (p.z - cy) / scale }, width / scale, height / scale)
  const names = visibleLabels(routeLabels[circuit.id], cx, cy, width, height, scale, p, goal)
  const tileX = overview ? cx : Math.round(cx / 640) * 640
  const tileZ = overview ? cy : Math.round(cy / 640) * 640
  function select(e: MouseEvent<SVGSVGElement>) {
    const svg = e.currentTarget
    const m = svg.getScreenCTM()
    if (!onSelect || !m) return
    const pos = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse())
    const closest = circuit.project({ x: pos.x, z: pos.y })
    if (closest.separation < width * 0.1) onSelect(closest.distance)
  }
  return (
    <svg
      viewBox={[cx - width / 2, cy - height / 2, width, height].join(' ')}
      className={'map-art' + (overview ? ' big' : '') + (onSelect ? ' selectable' : '')}
      onClick={select}
      aria-label={t('Streckenkarte · ', 'Route map · ') + circuit.title}
      role="img"
      preserveAspectRatio={overview ? 'xMidYMid meet' : 'xMidYMid slice'}
    >
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        <Suspense fallback={null}>
          <MapBase
            atlas={circuit.atlas}
            x={tileX}
            z={tileZ}
            span={overview ? width * 0.53 : width * 0.74}
            scale={scale}
            overview={overview}
          />
        </Suspense>
        <path d={map.river} stroke="#223c3a" strokeWidth={scale * 3} />
        <path d={map.river} fill="#245e76" stroke="#42778a" strokeWidth={scale * 0.8} />
        <path d={map.bridges} stroke="#829194" strokeWidth={scale * 2.9} />
        <path d={map.bridges} stroke="#4d6469" strokeWidth={scale * 1.1} />
        <path d={map.line} stroke="#0c251b" strokeWidth={scale * 6} />
        <path d={map.line} stroke="#bdfa56" strokeWidth={scale * 3.1} />
      </g>
      <g
        textAnchor="middle"
        fill="#d2dfdf"
        fontSize={scale * (overview ? 10.3 : 9.5)}
        fontWeight={550}
        stroke="#263333"
        strokeWidth={scale * 2.8}
        paintOrder="stroke"
      >
        {names.map(([label, x, y]) => (
          <text key={label} x={x} y={y}>
            {label}
          </text>
        ))}
      </g>
      {partner &&
        pin &&
        other &&
        (bearing ? (
          <g
            className="partner-pin partner-bearing"
            transform={`translate(${cx + bearing.x * scale} ${cy + bearing.y * scale}) scale(${scale}) rotate(${bearing.angle})`}
            opacity={partner.stale ? 0.6 : 1}
          >
            <title>
              {partner.alias} {t('· außerhalb der Karte', '· outside the map')}
            </title>
            <path
              d="M-7 4L0 -4L7 4"
              fill="none"
              stroke="#111923"
              strokeWidth="7"
              strokeLinejoin="round"
            />
            <path
              d="M-7 4L0 -4L7 4"
              fill="none"
              stroke={partner.stale ? '#bac1cf' : '#81e8ff'}
              strokeWidth="3"
            />
          </g>
        ) : (
          <g transform={'translate(' + other.x + ' ' + other.z + ') scale(' + scale + ')'}>
            <PartnerSymbol
              pin={partner}
              angle={(Math.atan2(other.dx, -other.dz) * 180) / Math.PI}
              {...partnerOffset(
                pin.x + width / scale / 2,
                pin.y + height / scale / 2,
                { x: (p.x - cx + width / 2) / scale, y: (p.z - cy + height / 2) / scale },
                goal
                  ? { x: (goal.x - cx + width / 2) / scale, y: (goal.z - cy + height / 2) / scale }
                  : undefined,
                width / scale,
                height / scale,
              )}
            />
          </g>
        ))}
      {goal && (
        <g
          className="map-finish"
          transform={`translate(${goal.x} ${goal.z}) scale(${scale})`}
          strokeLinejoin="round"
        >
          <path d="M0 0V-26H15V-16H0" stroke="#101720" strokeWidth="4" strokeLinecap="round" />
          <path
            d="M0 0V-26H15V-16H0"
            stroke="#fff"
            strokeWidth="1.75"
            strokeLinecap="round"
            fill="#fafafa"
          />
          <path d="M0-26h5v5h5v-5h5v5h-5v5H5v-5H0Z" fill="#151a20" />
          <circle r="3" fill="#fff" stroke="#151a20" strokeWidth="1.5" />
        </g>
      )}
      <g transform={'translate(' + p.x + ' ' + p.z + ') rotate(' + rotate + ') scale(' + scale + ')'}>
        <circle r="18" fill="#c6ff6a" opacity=".16" />
        <circle r="11" fill="#111e1c" stroke="#f8fff8" strokeWidth="1.7" />
        <path
          d="M0 -7L6 6 0 3 -6 6Z"
          fill="#d0ff72"
          strokeLinejoin="round"
          strokeWidth="1.35"
          stroke="#d0ff72"
        />
      </g>
    </svg>
  )
})

export function MiniMap({
  ride,
  open,
  together,
}: {
  ride: Workout
  open: () => void
  together?: () => void
}) {
  const partner = useCompanion()
  return (
    <aside className="mini-map">
      <button
        className="mini-button"
        onClick={open}
        aria-label={t('Streckenkarte öffnen', 'Open route map')}
      >
        <CourseMap
          circuit={ride.course}
          metres={ride.distance}
          finishM={ride.upcomingFinish?.line}
          partner={partner}
        />
        <span className="compass">
          <i />N
        </span>
        <span className="map-expand">
          <ArrowUpRight weight="bold" />
        </span>
      </button>
      <Attribution />
      {together && <RoomButton place="ride" open={together} />}
    </aside>
  )
}

export function ProfileLine({
  circuit,
  metres,
  start = 0,
  hill,
}: {
  circuit: Circuit
  metres: number
  start?: number
  hill?: Climb
}) {
  const clip = useId()
  const origin = hill?.from ?? start
  const length = hill ? hill.to - hill.from : circuit.length
  const { points, line } = useMemo(() => {
    const heights = Array.from(
      { length: 211 },
      (_, i) => circuit.position(origin + (i * length) / 210).y,
    )
    const min = Math.min(...heights),
      max = Math.max(...heights)
    const points = heights.map((h) => 29 - (24 * (h - min)) / (max - min || 1))
    const line = points.map((y, i) => (i * 1.2).toFixed(1) + ',' + y.toFixed(1)).join(' ')
    return { points, line }
  }, [circuit, origin, length])
  const along = hill ? Math.max(0, wrap(metres, circuit.length) - origin) : wrap(metres - start, length)
  const marker = Math.min(210, (along / length) * 210)
  const i = Math.min(209, Math.floor(marker))
  const y = points[i] + (points[i + 1] - points[i]) * (marker - i)
  return (
    <svg
      className="profile-line"
      viewBox="-4 0 260 34"
      preserveAspectRatio="none"
      aria-label={hill ? t('Anstieg · ', 'Climb · ') + hill.name : t('Höhenprofil', 'Elevation profile')}
      role="img"
    >
      <defs>
        <clipPath id={clip}>
          <rect x="-4" width={marker * 1.2 + 4} height="34" />
        </clipPath>
      </defs>
      <polygon points={'0,34 ' + line + ' 252,34'} fill="currentColor" opacity=".13" />
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        points={line}
        opacity=".68"
        strokeLinejoin="round"
      />
      <polyline
        fill="none"
        stroke="var(--lime)"
        strokeWidth="2"
        points={line}
        strokeLinejoin="round"
        clipPath={'url(#' + clip + ')'}
      />
      <line x1={marker * 1.2} x2={marker * 1.2} y1={y} y2="34" stroke="var(--lime)" strokeWidth="1.5" />
      <circle cx={marker * 1.2} cy={y} r={3.5} fill="var(--lime)" stroke="#213522" strokeWidth="1.1" />
    </svg>
  )
}

export function RideLocation({ ride, open }: { ride: Workout; open: () => void }) {
  const course = ride.course,
    progress = course.progress(ride.distance)
  const lap = Math.floor(ride.frame.distanceM / course.length) + 1
  const climb = ride.session && ride.profile.climbProfile ? climbAt(course, ride.distance) : undefined
  return (
    <button
      className="location"
      onClick={open}
      aria-label={t('Strecke und Startpunkt', 'Route and start point')}
    >
      <div className="place-title">
        <MapPin weight="fill" />
        <strong>{progress.segment}</strong>
        <CaretRight weight="bold" />
      </div>
      {climb ? (
        <div className="place-sub climb-note">
          <b>{t('Anstieg', 'Climb')}</b>
          <span>·</span>
          {distance(Math.ceil(climb.distanceLeft))} ·{' '}
          {climb.ascentLeft < 0.5 ? '< 1' : Math.round(climb.ascentLeft)} {t('hm übrig', 'm to climb')}
        </div>
      ) : (
        <div className="place-sub">
          {course.title}
          <span>·</span>
          {ride.phase === 'ready'
            ? km(course.length) + ' km'
            : t('Runde ', 'Lap ') +
              lap +
              ' · ' +
              distance(course.length - wrap(ride.frame.distanceM, course.length)) +
              t(' übrig', ' left')}
        </div>
      )}
      <div className="hill">
        <ProfileLine circuit={course} metres={ride.distance} start={ride.startM} hill={climb?.hill} />
        <span className="grade">
          <Mountains />
          {grade(ride.frame.gradePercent)}
        </span>
      </div>
    </button>
  )
}

export function CourseSheet({
  planning,
  pace,
  ride,
  close,
  open,
}: {
  ride: Workout
  close: () => void
  open: (panel: Panel) => void
  planning: boolean
  pace: number
}) {
  const [picked, pick] = useState(ride.course)
  // Keep tentative choices local. Closing the map discards the entire draft.
  const starts = useRef(new Map<Circuit, number>())
  const useSavedStarts = useRef(true)
  const [start, choose] = useState(ride.startM)
  const [manual, setManual] = useState(false)
  const [hover, preview] = useState<number>()
  const busy = Boolean(ride.session)
  const plan = useRoutePlanner(
    planning && !busy,
    ride.profile,
    pace,
    picked,
    start,
    manual || ride.chosenStart(picked.id) !== undefined,
    () => {
      // A fresh suggestion starts a new comparison, leaving the saved ride untouched.
      starts.current.clear()
      useSavedStarts.current = false
    },
  )
  const course = busy ? ride.course : plan ? circuits[plan.suggestion.route] : picked
  const stops = useMemo(() => routeStops(course), [course])
  const position = busy ? wrap(ride.distance, course.length) : (plan?.suggestion.start.at ?? start)
  function select(next: Circuit) {
    if (plan) {
      preview(undefined)
      // A start of zero is a choice too, even if it came from the initial map or goal.
      if (plan.fixedStart) starts.current.set(course, position)
      plan.select(
        next,
        starts.current.get(next) ?? (useSavedStarts.current ? ride.chosenStart(next.id) : undefined),
      )
      return
    }
    setManual(true)
    if (next === course) return
    pick(next)
    preview(undefined)
    choose(starts.current.get(next) ?? ride.plannedStart(next.id))
  }
  function apply() {
    if (ride.session || (plan && !plan.valid)) return
    const id = course.id
    if (plan || id !== ride.course.id) ride.updateProfile({ route: id, ...plan?.targets })
    ride.previewAt(position)
    close()
  }
  return (
    <RoutePage
      live={busy ? ride : undefined}
      course={course}
      stops={stops}
      position={position}
      hover={hover}
      select={select}
      plan={plan}
      choose={(at) => {
        starts.current.set(course, at)
        if (plan) plan.choose(at)
        else {
          setManual(true)
          choose(at)
        }
      }}
      preview={preview}
      apply={apply}
      close={close}
      open={open}
    />
  )
}
