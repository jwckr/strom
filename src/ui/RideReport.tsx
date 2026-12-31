import { scenes } from './routeMedia'
import { t } from '../i18n'
import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { activitySeries, average, sensorSummary } from '../training/analysis'
import { completedAscents } from '../training/ascents'
import { forecastResult } from '../training/forecastResult'
import { rideTargets } from '../training/sectionTargets'
import { bestEfforts } from '../trends'
import type { Activity, Journal } from '../storage/journal'
import type { RideFrame } from '../ride'
import { circuits } from '../world/course'
import type { Panel } from './Hud'
import { Attribution, IconButton } from './shared'
import { CaretLeft, CheckCircle, DownloadSimple, Trash } from './icons'
import {
  dateOf,
  clockTime,
  elapsed,
  fixed,
  num,
  pulseTime,
  grade,
  rideTicks,
  travelled,
  work,
} from './format'
import { download } from './download'
import { RideSections, type Section } from './RideSections'
import { MenuBar } from './MenuBar'
import { LaneSlider } from './LaneSlider'
import { clamp, ease, mix } from './lanes'
import { useLanePage, useLaneShape } from './lanePage'
import {
  closeAxis,
  columnAt,
  columns,
  dataBands,
  gaps,
  leaning,
  strip,
  targetBands,
  targetLimits,
  zeroAxis,
  type Axis,
  type Column,
} from './dataLanes'
import { reportLayout, reportSize } from './reportLayout'
import { targetText } from './reportTargets'
import './data-page.css'

const MapView = lazy(() => import('./ActivityMap').then((module) => ({ default: module.ActivityMap })))
const fields = {
  powerW: { name: t('Leistung', 'Power'), unit: 'W', digits: 0 },
  speedMps: { name: t('Tempo', 'Speed'), unit: 'km/h', digits: 1 },
  gradePercent: { name: t('Steigung', 'Gradient'), unit: '%', digits: 1 },
  heartRateBpm: { name: t('Puls', 'Heart rate'), unit: 'bpm', digits: 0 },
  cadenceRpm: { name: t('Kadenz', 'Cadence'), unit: 'rpm', digits: 0 },
} as const
type Field = keyof typeof fields
/** Resolution of the lanes. About one value every three pixels. */
const resolution = 360

function measurement(s: RideFrame, key: Field) {
  if (key === 'speedMps') return s.speedMps * 3.6
  return s[key] ?? null
}
function asValue(val: number | null, key: Field) {
  if (val === null) return t('Keine Messung', 'Not measured')
  return key === 'gradePercent' ? grade(val) : fixed(val, fields[key].digits) + ' ' + fields[key].unit
}

interface Props {
  journal: Journal
  activity: Activity
  saved: boolean
  sample: boolean
  overview: () => void
  close: () => void
  open?: (panel: Panel) => void
  remove: () => Promise<void>
  resume?: () => void
  error: ReactNode
  busy: boolean
  inRide: boolean
  review: (activity: Activity, start: number) => void
  /** Opens the sections of the workout. Offered only for a ride that has one. */
  onWorkout?: () => void
}
export function RideReport(props: Props) {
  const { journal, activity, saved, sample, overview, close, open, remove } = props
  const { resume, error, busy, inRide, review, onWorkout } = props
  const { page, canvas, painter, size } = useLanePage(reportSize)
  const { u, width, height, narrow } = size
  const [confirm, ask] = useState(false)
  const [kind, pick] = useState<Field>('powerW')
  const [spare, setSpare] = useState<Field>('heartRateBpm')
  const [hover, locate] = useState<number | null>(null)
  const [anchor, pin] = useState<number | null>(null)
  const [chosen, mark] = useState<Section | null>(null)
  const cursor = hover ?? anchor
  const { entry } = activity
  const course = circuits[entry.route]
  const f = entry.state.frame
  const replayButton = useRef<HTMLButtonElement>(null)
  const reviewed = useRef(false)
  // The page is only hidden during the 3D review, see Preserve in Dashboard.tsx. Its effects run again
  // on the way back, after the dialog has focused its first button.
  useEffect(() => {
    if (reviewed.current) replayButton.current?.focus({ preventScroll: true })
    reviewed.current = false
  }, [])
  const canReplay = !inRide && !sample && f.seconds > 0 && entry.status === 'saved'
  const total = f.seconds || 1
  const demo = entry.source === 'demo'
  const { samples, points, heart, cadence, ticks, pauses, trainerMean } = useMemo(() => {
    const samples = activitySeries(activity)
    return {
      samples,
      points: samples.map((s) => ({ x: s.seconds / total })),
      heart: demo ? undefined : sensorSummary(samples, 'heartRateBpm'),
      cadence: demo ? undefined : sensorSummary(samples, 'cadenceRpm'),
      ticks: rideTicks(f.seconds),
      pauses: (entry.pauses ?? []).filter((p) => p.duration > 0).map((p) => p.at / total),
      trainerMean: demo ? undefined : average(samples, 'trainerSpeedKmh'),
    }
  }, [activity, demo, entry, f.seconds, total])
  const ascents = useMemo(() => completedAscents(activity, samples), [activity, samples])
  const best = useMemo(() => bestEfforts(activity), [activity])
  const targets = useMemo(() => rideTargets(activity, samples), [activity, samples])
  const outcome = targets.kind === 'sections' ? forecastResult(entry, targets.sections) : undefined
  const { targetParts, limits } = useMemo(() => {
    // A single target for the ride counts from its first measurement on, as it always did.
    const drawn = targets.kind === 'sections' || (targets.kind === 'ride' && targets.time)
    const targetParts = drawn ? targetBands(targets.spans, total) : []
    return { targetParts, limits: targetLimits(targetParts) }
  }, [targets, total])
  const speed = (f.distanceM * 3.6) / total

  // Power and speed always have a lane. The third shows whichever other measurement was chosen.
  const available = (Object.keys(fields) as Field[]).filter(
    (k) =>
      (k !== 'heartRateBpm' || heart?.mean !== undefined) &&
      (k !== 'cadenceRpm' || cadence?.mean !== undefined),
  )
  const third = available.includes(spare) ? spare : 'gradePercent'
  const lanes = useMemo<Field[]>(() => ['powerW', 'speedMps', third], [third])
  const big = Math.max(0, lanes.indexOf(kind))
  const shown = lanes[big]
  const pulseShown = shown === 'heartRateBpm'
  const wheels = shown === 'speedMps' && trainerMean !== undefined

  const layout = useMemo(() => reportLayout(size, big), [size, big])
  const { rows } = layout
  const across = (t: number) => mix(rows.from, rows.to, t)
  const data = useMemo(
    () =>
      lanes.map((k) => ({
        columns: columns(
          samples.map((s) => ({ x: s.seconds / total, value: measurement(s, k) })),
          resolution,
        ),
        // The means above hide single peaks, so the labels name the measured one.
        peak: samples.reduce((top, s) => Math.max(top, measurement(s, k) ?? 0), 0),
      })),
    [lanes, samples, total],
  )
  const wheel = useMemo(
    () =>
      wheels
        ? columns(
            samples.map((s) => ({ x: s.seconds / total, value: s.trainerSpeedKmh ?? null })),
            resolution,
          )
        : undefined,
    [wheels, samples, total],
  )
  const { bands, axes, level } = useMemo(() => {
    const axes = data.map(({ columns }, lane): Axis => {
      if (lanes[lane] === 'heartRateBpm') {
        const close = closeAxis(columns, 50, lane === big ? limits : undefined)
        if (close) return close
      }
      return zeroAxis(columns, lane === big ? wheel : undefined)
    })
    const level = (lane: number, value: number) =>
      clamp((value - axes[lane].bottom) / axes[lane].range, 0, 1) *
      (rows.heights[lane] - strip(rows, lane, u))
    const slope = 6 * u
    const bands = dataBands(size, rows, (lane, x) => {
      if (x < rows.from - slope || x > rows.to + slope) return 0
      const value = columnAt(data[lane].columns, (x - rows.from) / (rows.to - rows.from))
      if (value === null) return 0
      return (
        level(lane, value) * ease((x - rows.from + slope) / slope) * ease((rows.to + slope - x) / slope)
      )
    })
    return { bands, axes, level }
  }, [data, lanes, big, limits, wheel, rows, size, u])

  const at = cursor === null ? null : across(points[cursor]?.x ?? 1)
  const from = at !== null ? -500 * u : chosen ? across(chosen.from / total) : null
  const to = at ?? (chosen ? Math.max(across(chosen.to / total), from! + 3) : null)
  const light = useMemo(
    () => (from === null || to === null ? null : { from, to, base: rows.base }),
    [from, to, rows.base],
  )
  useLaneShape(painter, size, bands, light, 480)

  const point = cursor === null ? f : (samples[cursor] ?? f)
  // The map and the place follow the pointer, then the start of the chosen section.
  const spot = cursor === null && chosen ? (samples.find((s) => s.seconds >= chosen.from) ?? f) : point
  const averages: Record<Field, number | undefined> = {
    powerW: f.avgPowerW,
    speedMps: speed,
    gradePercent: undefined,
    heartRateBpm: heart?.mean,
    cadenceRpm: cadence?.mean,
  }
  const laneValue = (lane: number) => {
    const field = lanes[lane]
    if (cursor !== null) return measurement(point, field)
    return field === 'gradePercent' ? data[lane].peak : (averages[field] ?? null)
  }
  const wheelSpeed = cursor === null ? trainerMean : point.trainerSpeedKmh
  const summary = () => {
    switch (shown) {
      case 'heartRateBpm':
        return pulseTime(heart?.seconds ?? 0) + t(' mit Pulswert', ' with heart rate')
      case 'cadenceRpm':
        return pulseTime(cadence?.seconds ?? 0) + t(' mit Kadenzwert', ' with cadence')
      case 'speedMps':
        return fixed(data[big].peak) + t(' km/h Spitze', ' km/h peak')
      case 'gradePercent':
        return t('am steilsten Anstieg', 'on the steepest climb')
      case 'powerW':
        return num(f.maxPowerW) + t(' W Spitze', ' W peak')
    }
  }
  const show = (field: Field) => {
    pick(field)
    if (!lanes.includes(field)) setSpare(field)
  }
  const foot = rows.bases[big] - strip(rows, big, u)
  const top = rows.bases[big] - rows.heights[big]
  const line = (values: readonly Column[]) => {
    let d = ''
    let pen = false
    values.forEach((value, i) => {
      if (value === null) {
        pen = false
        return
      }
      const y = foot - level(big, value)
      const x = leaning(rows, across((i + 0.5) / values.length), y)
      d += (pen ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1)
      pen = true
    })
    return d
  }
  const state = sample
    ? t('Beispieldaten', 'Example data')
    : entry.status === 'open'
      ? t('Unterbrochen', 'Interrupted')
      : saved
        ? t('Fahrt gespeichert', 'Ride saved')
        : demo
          ? t('Probefahrt', 'Demo ride')
          : t('Training', 'Training')
  const targetNote = pulseShown && targetText(targets, cursor === null ? undefined : samples[cursor])
  const replayAt = anchor !== null ? samples[anchor].seconds : (chosen?.review ?? 0)

  return (
    <dialog
      ref={page}
      className="data-page report"
      aria-label={t('Fahrt · ', 'Ride · ') + course.title}
      data-narrow={narrow || undefined}
      data-flat={layout.flat || undefined}
      data-tight={layout.tight || undefined}
      style={{ '--u': u + 'px' } as CSSProperties}
      onCancel={(e) => {
        e.preventDefault()
        if (confirm) ask(false)
        else if (chosen) mark(null)
        else overview()
      }}
    >
      <div className="report-sheet" style={{ height }}>
        <img className="data-ground" src={scenes.report(entry.route)} alt="" />
        <div className="data-veil" aria-hidden="true" />
        <canvas ref={canvas} className="data-lanes" aria-hidden="true" />
        <MenuBar
          page="history"
          open={open}
          home={close}
          logoLabel={open ? undefined : t('Strom, zurück zur Fahrt', 'Strom, back to the ride')}
        >
          {!sample && (
            <div className="report-tools">
              <button type="button" onClick={() => download(activity, 'tcx')}>
                <DownloadSimple /> TCX
              </button>
              <button type="button" onClick={() => download(activity, 'csv')}>
                <DownloadSimple /> CSV
              </button>
              <IconButton
                label={t('Fahrt löschen', 'Delete ride')}
                aria-expanded={confirm}
                onClick={() => ask(!confirm)}
              >
                <Trash />
              </IconButton>
            </div>
          )}
        </MenuBar>
        {confirm && (
          <div className="report-confirm" role="alert">
            <h2>{t('Fahrt endgültig löschen?', 'Delete ride for good?')}</h2>
            <button
              type="button"
              className="negative"
              disabled={busy}
              onClick={() => {
                ask(false)
                void remove()
              }}
            >
              {t('Löschen', 'Delete')}
            </button>
            <button type="button" className="quiet" disabled={busy} onClick={() => ask(false)}>
              {t('Abbrechen', 'Cancel')}
            </button>
          </div>
        )}
        <div className="report-head">
          <button type="button" className="report-up" onClick={overview}>
            <CaretLeft weight="bold" /> {t('Zum Dashboard', 'To the dashboard')}
          </button>
          <h1>{course.title}</h1>
          <p className="report-status">
            {dateOf(entry.startedAt)} · {clockTime(entry.startedAt)}
            <b>
              {saved && !sample && <CheckCircle weight="fill" />} {state}
            </b>
            {outcome && (
              <span className="report-forecast">
                {t('Hauptteil ', 'Main part ')}
                <strong>{num(outcome.riddenW)} W</strong>
                {outcome.bpm && (
                  <span className="report-forecast-pulse">
                    {t(' bei ', ' at ')}
                    {num(outcome.bpm)} bpm
                  </span>
                )}
                {t(', erwartet ≈ ', ', expected ≈ ')}
                {num(outcome.expectedW)} W
              </span>
            )}
          </p>
          {error}
          <dl className="dash-metrics">
            {[
              [t('Distanz', 'Distance'), travelled(f.distanceM)],
              [t('Fahrzeit', 'Ride time'), pulseTime(f.seconds)],
              [t('Höhenmeter', 'Elevation gain'), num(f.ascentM) + t(' hm', ' m')],
              [t('Arbeit', 'Work'), work(f.workKj)],
            ].map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
            {targets.kind === 'ride' && targets.time && (
              <div className="report-pulse">
                <dt>
                  Zone 2 · {targets.spans[0].target.min}–{targets.spans[0].target.max} bpm
                  <small>
                    {t(', Puls gemessen', ', heart rate measured')}{' '}
                    {pulseTime(targets.time.measuredSeconds)}
                  </small>
                </dt>
                <dd>{pulseTime(targets.time.insideSeconds)}</dd>
              </div>
            )}
            {targets.kind === 'sections' && targets.time && (
              <div className="report-pulse">
                <dt>
                  {t('Im Pulsziel', 'In heart rate goal')}
                  <small>
                    {t(', mit Puls und Ziel', ', with heart rate and goal')}{' '}
                    {pulseTime(targets.time.measuredSeconds)}
                  </small>
                </dt>
                <dd>{pulseTime(targets.time.insideSeconds)}</dd>
              </div>
            )}
            {targets.kind === 'invalid' && (
              <div className="report-pulse">
                <dt>{t('Pulsziel nicht lesbar', 'Heart rate goal not readable')}</dt>
                <dd>–</dd>
              </div>
            )}
          </dl>
          <RideSections
            activity={activity}
            journal={canReplay ? journal : undefined}
            samples={samples}
            ascents={ascents}
            best={best}
            lapM={course.length}
            chosen={chosen}
            choose={(section, kind) => {
              mark(section)
              pin(null)
              if (kind === 'power') pick('powerW')
            }}
          >
            {onWorkout && entry.workout !== undefined && (
              <button
                type="button"
                className="section-workout"
                aria-haspopup="dialog"
                onClick={onWorkout}
              >
                {t('Trainingsabschnitte', 'Training sections')}
              </button>
            )}
          </RideSections>
        </div>
        <div className="report-map">
          <Suspense fallback={null}>
            <MapView course={course} start={entry.startM} distance={f.distanceM} at={spot.distanceM} />
          </Suspense>
          <Attribution />
        </div>
        <div className="report-place">
          <p>
            <b>{travelled(spot.distanceM)}</b>
            {course.progress(entry.startM + spot.distanceM).segment}
          </p>
          {resume || inRide ? (
            <button
              type="button"
              className="lane-button report-return"
              disabled={busy}
              onClick={resume ?? close}
            >
              {resume
                ? t('Fahrt wieder aufnehmen', 'Resume ride')
                : t('Zurück zur Fahrt', 'Back to the ride')}
            </button>
          ) : (
            canReplay && (
              <button
                type="button"
                className="lane-button report-replay"
                disabled={busy}
                aria-label={
                  t('3D-Rückblick', '3D replay') +
                  (anchor === null && chosen ? ' · ' + chosen.title : '')
                }
                ref={replayButton}
                onClick={() => {
                  reviewed.current = true
                  review(activity, replayAt)
                }}
              >
                {replayAt
                  ? t('3D ab ', '3D from ') + elapsed(Math.round(replayAt))
                  : t('3D-Rückblick', '3D replay')}
              </button>
            )
          )}
        </div>
        <div className="lane-marks" aria-hidden="true">
          {axes[big].ticks.slice(1).map(({ y, text }) => {
            const h = foot - y * (rows.heights[big] - strip(rows, big, u))
            return (
              <i
                key={text}
                className="lane-grid"
                style={{ left: leaning(rows, rows.from, h), top: h, width: rows.to - rows.from }}
              >
                <b>{text}</b>
              </i>
            )
          })}
          {pulseShown &&
            targetParts.map(({ from, to, min, max }) => (
              <i
                key={from}
                className="lane-band"
                style={{
                  left: leaning(rows, across(from), foot - level(big, (min + max) / 2)),
                  width: (to - from) * (rows.to - rows.from),
                  top: foot - level(big, max),
                  height: level(big, max) - level(big, min),
                }}
              />
            ))}
          {data.map(({ columns }, lane) =>
            gaps(columns).map(({ from, to }) => {
              const h = strip(rows, lane, u)
              return (
                <i
                  key={lane + ' ' + from}
                  className="lane-gap"
                  style={{
                    left: leaning(rows, across(from), rows.bases[lane]),
                    width: (to - from) * (rows.to - rows.from),
                    top: rows.bases[lane] - h,
                    height: h,
                  }}
                />
              )
            }),
          )}
          {pauses.map((x) => (
            <i
              key={x}
              className="lane-pause"
              style={{
                left: across(x),
                top: rows.bases[0] - rows.heights[0],
                bottom: height - rows.base,
              }}
            />
          ))}
          {ticks.map(({ x, text }) => (
            <span
              key={x}
              style={{ left: clamp(across(x), 40 * u, width - 40 * u), top: rows.base + 12 * u }}
            >
              {text}
            </span>
          ))}
        </div>
        <div className="dash-lanes" role="group" aria-label={t('Messreihe', 'Reading')}>
          {lanes.map((field, lane) => {
            const value = laneValue(lane)
            const { name, unit, digits } = fields[field]
            const prefix = cursor !== null ? '' : field === 'gradePercent' ? t('Höchste ', 'Max ') : 'Ø '
            return (
              <button
                key={lane}
                type="button"
                className="lane-value"
                aria-label={name}
                aria-pressed={lane === big}
                aria-describedby={'lane-value-' + lane}
                onClick={() => show(field)}
                style={layout.values[lane]}
              >
                <span>
                  {prefix}
                  {name}
                </span>
                <strong id={'lane-value-' + lane}>
                  {value === null
                    ? '–'
                    : field === 'gradePercent'
                      ? grade(value).replace(/ %$/, '')
                      : fixed(value, digits)}
                  <small> {unit}</small>
                </strong>
                {lane === big && (
                  <em className="dash-summary">
                    {cursor === null
                      ? summary()
                      : pulseTime(point.seconds) +
                        ', ' +
                        grade(point.gradePercent) +
                        t(' Steigung', ' gradient')}
                  </em>
                )}
              </button>
            )
          })}
        </div>
        <div className="lane-legend" style={{ top: layout.legendTop }}>
          {trainerMean !== undefined && shown === 'speedMps' && (
            <span
              className="trainer-speed dashed"
              title={t(
                'Tempo direkt von der Rolle. Für die Strecke zählt das aus Leistung und Steigung berechnete Tempo.',
                'Speed straight from the trainer. On the route, the speed calculated from power and gradient counts.',
              )}
            >
              {t('Rolle ·', 'Trainer ·')} {cursor === null ? 'Ø ' : ''}
              {wheelSpeed === undefined ? '–' : fixed(wheelSpeed)} km/h
            </span>
          )}
          {targetNote && <span className="report-target">{targetNote}</span>}
          {!!pauses.length && (
            <span className="trace-pause">
              {pauses.length === 1 ? '1 Pause' : pauses.length + t(' Pausen', ' pauses')}
            </span>
          )}
          {anchor !== null && (
            <button
              type="button"
              className="quiet"
              onClick={() => {
                pin(null)
                locate(null)
              }}
            >
              {t('Markierung lösen', 'Clear marker')}
            </button>
          )}
          <span className="lane-others">
            {available
              .filter((k) => !lanes.includes(k))
              .map((k) => (
                <button key={k} type="button" aria-pressed={false} onClick={() => show(k)}>
                  {fields[k].name}
                </button>
              ))}
          </span>
        </div>
        <LaneSlider
          label={
            wheels
              ? t('Tempo auf der Strecke und an der Rolle', 'Speed on the route and at the trainer')
              : fields[shown].name + t(' im Verlauf', ' over time')
          }
          points={points}
          rows={rows}
          height={rows.base + 14 * u}
          cursor={cursor}
          setCursor={locate}
          pin={canReplay ? pin : undefined}
          describe={(i) => {
            const value = asValue(measurement(samples[i], shown), shown)
            const detail = wheels
              ? t('Strecke ', 'Route ') +
                value +
                t(' · Rolle ', ' · trainer ') +
                asValue(samples[i].trainerSpeedKmh ?? null, shown)
              : value
            // The band on the curve is not in the accessibility tree.
            const target =
              pulseShown && targets.kind === 'sections' ? targetText(targets, samples[i]) : undefined
            return elapsed(samples[i].seconds) + ' · ' + detail + (target ? ' · ' + target : '')
          }}
        >
          {wheel && (
            <svg
              aria-hidden="true"
              style={{ left: -rows.from, top: -rows.top, width, height }}
              className="lane-trace"
            >
              <path d={line(wheel)} strokeDasharray="6 6" />
            </svg>
          )}
        </LaneSlider>
        {at !== null && (
          <i
            className="lane-cursor"
            aria-hidden="true"
            style={{ left: at, top, height: rows.base - top + 6 * u }}
          >
            <b style={{ marginLeft: Math.min(0, rows.to - at - Math.max(26, 42 * u)) }}>
              {pulseTime(point.seconds)}
            </b>
          </i>
        )}
      </div>
    </dialog>
  )
}
