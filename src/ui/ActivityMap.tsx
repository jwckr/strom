import { t } from '../i18n'
import { memo, useMemo } from 'react'
import { useCartography } from './mapData'
import { circuits, type Circuit } from '../world/course'
import { atlasRiver, atlasView, mapGeometry, type AtlasView } from './routeModel'

// Draw the expensive streets and borders only when the framing changes.
const Terrain = memo(function Terrain({
  track,
  view,
  route,
  course,
}: {
  course: Circuit
  track: string
  view: AtlasView
  route?: string
}) {
  const { width, height, ground, transform, scale } = view
  const { x, z } = ground({ x: width / 2, y: height / 2 })
  const radius = Math.hypot(width, height + 320) / scale
  const cartography = useCartography(course.atlas)
  const paths = cartography(
    x - radius,
    z - radius,
    x + radius,
    z + radius,
    scale > 0.08 ? 'near' : 'overview',
  )
  const river = useMemo(() => (course.atlas === 'duesseldorf' ? atlasRiver() : ''), [course.atlas])
  const bridges = useMemo(
    () =>
      (course.atlas !== 'duesseldorf'
        ? course.geography.bridges
        : [...circuits.city.geography.bridges, ...circuits.long.geography.bridges]
      )
        .map((b) => 'M' + b.points.map((p) => p.x + ' ' + p.z).join('L'))
        .join(''),
    [course],
  )
  return (
    <g transform={transform} strokeWidth={1 / scale} strokeLinecap="round" strokeLinejoin="round">
      <g fillRule="evenodd">
        <path d={paths.urban} fill="#444e60" />
        <path d={paths.parks} fill="#364051" />
        <path d={paths.woods} fill="#333b4c" />
        <path d={paths.water} fill="#32658d" />
      </g>
      <g fill="none">
        <path d={paths.local} stroke="#606e82" strokeWidth={0.85 / scale} />
        <path
          d={paths.rail}
          stroke="#6a7a90"
          strokeWidth={0.85 / scale}
          strokeDasharray={3 / scale + ' ' + 2 / scale}
        />
        <path d={paths.minor} stroke="#718099" strokeWidth={1.35 / scale} />
        <path d={paths.major} stroke="#8794a9" strokeWidth={2.2 / scale} />
        <path d={river} fill="#386f9b" stroke="#729bbd" strokeWidth={1.1 / scale} />
        <path d={bridges} stroke="#1b2c41" strokeWidth={5 / scale} />
        <path d={bridges} stroke="#a2b3c9" strokeWidth={2.5 / scale} />
        {route && <path d={route} stroke="#dbe4ff" strokeOpacity=".64" strokeWidth={3 / scale} />}
        <path d={track} stroke="#141721" strokeOpacity=".38" strokeWidth={12 / scale} />
        <path d={track} stroke="#151a20" strokeWidth={8 / scale} />
        <path d={track} stroke="var(--lime)" strokeWidth={5 / scale} />
      </g>
    </g>
  )
})

/** One framing per activity. Only the marker moves when scrubbing the time series. */
export function ActivityMap({
  course,
  start,
  distance,
  at,
}: {
  course: Circuit
  start: number
  distance: number
  at: number
}) {
  const view = useMemo(() => atlasView(course, 300, 300, false), [course])
  const route = useMemo(() => mapGeometry(course).line, [course])
  const track = useMemo(() => {
    if (distance >= course.length) return route
    const count = Math.max(1, Math.ceil(distance / 12))
    return Array.from({ length: count + 1 }, (_, i) => {
      const p = course.position(start + (distance * i) / count)
      return (i === 0 ? 'M' : 'L') + p.x.toFixed(1) + ' ' + p.z.toFixed(1)
    }).join('')
  }, [course, start, distance, route])
  const p = view.screen(course.position(start + at))
  const origin = view.screen(course.position(start))
  return (
    <svg
      viewBox="-34 -28 368 368"
      role="img"
      aria-label={t('Streckenkarte · ', 'Route map · ') + course.title}
    >
      <Terrain course={course} view={view} track={track} route={route} />
      <circle cx={origin.x} cy={origin.y} r="5" fill="#222633" stroke="white" strokeWidth="2" />
      <g transform={'translate(' + p.x + ' ' + p.y + ')'}>
        <circle r="16" fill="var(--lime)" fillOpacity=".24" />
        <circle r="7" stroke="#181c27" strokeWidth="3" fill="var(--lime)" />
      </g>
    </svg>
  )
}
