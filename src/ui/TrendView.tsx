import { scenes } from './routeMedia'
import { locale, t } from '../i18n'
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { compareMetric, type TrendDays, type Trends, type TrendPeriod } from '../trends'
import {
  metricName,
  metrics,
  series,
  closestIndex,
  type TrendMetric,
  type Series,
  type Point,
} from '../trends/plot'
import type { Entry, Source } from '../storage/journal'
import { circuits, type RouteId } from '../world/course'
import type { Panel } from './Hud'
import { ArrowRight, FileArchive } from './icons'
import { clockTime, elapsed, fixed, duration, num, rideDistance, travelled } from './format'
import { MenuBar } from './MenuBar'
import { RouteLine } from './RouteLine'
import { LaneSlider } from './LaneSlider'
import { mix, clamp } from './lanes'
import { useLanePage, useLaneShape } from './lanePage'
import { barHeight, dataBands, leaning, strip, type Bar } from './dataLanes'
import { peakRoom, trendLayout, trendSize } from './trendLayout'
import './data-page.css'

const choices: [TrendDays, string][] = [
  [7, t('7 Tage', '7 days')],
  [28, t('28 Tage', '28 days')],
  [84, t('12 Wochen', '12 weeks')],
  [365, t('1 Jahr', '1 year')],
  ['all', t('Gesamt', 'All time')],
]
const units = {
  day: t('Tag', 'Day'),
  week: t('Woche', 'Week'),
  month: t('Monat', 'Month'),
  year: t('Jahr', 'Year'),
}
const shortDate = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' })
const longDate = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' })
const month = new Intl.DateTimeFormat(locale, { month: 'short', year: '2-digit' })
const day = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'numeric' })
const plural = (n: number) => (n === 1 ? t('1 Fahrt', '1 ride') : n + t(' Fahrten', ' rides'))
const whole = (ms: number) => new Date(ms).getFullYear()
function period(start: number, end: number, full = false) {
  const format = full || whole(start) !== whole(end - 1) ? longDate : shortDate
  if (new Date(start).toDateString() === new Date(end - 1).toDateString()) return format.format(start)
  return (
    (whole(start) !== whole(end - 1) ? longDate : shortDate).format(start) +
    ' – ' +
    format.format(end - 1)
  )
}
function labels(s: Series) {
  const n = s.points.length
  if (n === 0) return []
  const count = Math.min(6, n)
  const ticks = Array.from(
    { length: count },
    (_, i) => s.points[closestIndex(s.points, i / (count - 1 || 1))],
  )
  return ticks
    .filter((p, i) => !i || p.x - ticks[i - 1].x > 0.08)
    .map((p) => ({
      x: p.x,
      text:
        s.granularity === 'year'
          ? String(whole(p.start))
          : s.granularity === 'month'
            ? month.format(p.start)
            : n <= 7 && s.granularity === 'day'
              ? day.format(p.start)
              : shortDate.format(p.end - 1),
    }))
}

/** Sums and unit conversions leave fractions behind. 119.9999999 s must not lose a whole minute. */
const exact = (seconds: number) => Math.round(seconds * 1000) / 1000
/** Full minutes, below one minute full seconds. Every time on this page is cut, never rounded up. */
const lasting = (seconds: number) => (seconds > 0 && seconds < 1 ? '< 1 s' : duration(exact(seconds)))

function valueLabel(key: TrendMetric, raw: number, precise = false) {
  const { digits, factor, unit } = metrics[key]
  if (key === 'distanceM') return travelled(raw)
  if (key === 'seconds' || key === 'zone2Seconds')
    return precise && !(raw > 0 && raw < 1) ? elapsed(exact(raw)) : lasting(raw)
  return fixed(raw * factor, digits) + ' ' + unit
}
/** Short enough to stand above a bar. The unit is next to the lane's name. */
function barLabel(key: TrendMetric, raw: number) {
  if (key === 'distanceM') return raw < 999.5 ? Math.round(raw) + ' m' : fixed(raw / 1000)
  if (key !== 'seconds' && key !== 'zone2Seconds')
    return fixed(raw * metrics[key].factor, metrics[key].digits)
  const minutes = Math.floor(exact(raw) / 60)
  if (minutes < 1) return lasting(raw)
  return Math.floor(minutes / 60) + ':' + String(minutes % 60).padStart(2, '0')
}

function compareText(key: TrendMetric, current: TrendPeriod, previous: TrendPeriod | null) {
  if (!previous?.totals.count) return null
  const { delta } = compareMetric(current.totals[key], previous.totals[key])
  if (delta === null) return null
  const { digits, factor } = metrics[key]
  const same =
    key === 'distanceM'
      ? Math.abs(delta) < 0.05
      : Number(fixed(delta * factor, digits).replace(',', '.')) === 0
  if (same && (factor !== 1 / 60 || Math.abs(delta) < 1)) return t('Unverändert', 'Unchanged')
  return (delta > 0 ? '+' : '−') + valueLabel(key, Math.abs(delta))
}

function displayPoint(key: TrendMetric, p: Point, running: boolean) {
  const info =
    p.total === null
      ? t('Keine Messung', 'Not measured')
      : valueLabel(key, p.total / metrics[key].factor, true)
  const part = running && p.value !== null ? ' · +' + valueLabel(key, p.value / metrics[key].factor) : ''
  return period(p.start, p.end) + ' · ' + info + part + ' · ' + plural(p.count)
}

/** Total with its unit set apart. */
function Amount({ metric, raw }: { metric: TrendMetric; raw: number }) {
  const parts =
    metric === 'distanceM'
      ? [rideDistance(raw)]
      : metric === 'seconds' || metric === 'zone2Seconds'
        ? [...lasting(raw).matchAll(/([<\d ]*\d) (\w+)/g)].map(([, value, unit]) => ({ value, unit }))
        : [
            {
              value: fixed(raw * metrics[metric].factor, metrics[metric].digits),
              unit: metrics[metric].unit,
            },
          ]
  return (
    <strong>
      {parts.map(({ value, unit }) => (
        <span key={unit}>
          {value}
          <small> {unit} </small>
        </span>
      ))}
    </strong>
  )
}

const lights = {
  city: ['sunset', 'dusk', 'day'],
  long: ['day', 'dusk', 'sunset'],
  north: ['sunset', 'day', 'dusk'],
  haxterberg: ['day', 'sunset', 'dusk'],
  grafenberg: ['day', 'sunset', 'dusk'],
  seentour: ['day', 'sunset', 'dusk'],
  havel: ['sunset', 'day', 'dusk'],
} as const
const pictureOf = ({ route, startedAt }: Entry) =>
  scenes.picture(route, lights[route][Math.floor(startedAt / 86_400_000) % 3])

function RideCard({
  entry,
  busy,
  show,
  lit,
  light,
}: {
  entry: Entry
  busy: boolean
  show: (id: string) => void
  lit: boolean
  light: (id: string | null) => void
}) {
  const course = circuits[entry.route]
  const f = entry.state.frame
  return (
    <button
      className="dash-row"
      type="button"
      data-lit={lit || undefined}
      onClick={() => show(entry.id)}
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') light(entry.id)
      }}
      onPointerLeave={() => light(null)}
      onFocus={(e) => {
        if (e.currentTarget.matches(':focus-visible')) light(entry.id)
      }}
      onBlur={() => light(null)}
      disabled={busy}
      title={course.title}
    >
      <img src={pictureOf(entry)} alt="" loading="lazy" draggable={false} />
      <RouteLine course={course} />
      <span className="row-text">
        {entry.status === 'open' && <em>{t('Unterbrochen', 'Interrupted')}</em>}
        <strong>{travelled(f.distanceM)}</strong>
        <small>
          {cardDate(entry.startedAt)} ·{' '}
          {exact(f.seconds) < 60 ? lasting(f.seconds) : barLabel('seconds', f.seconds) + ' h'}
        </small>
        <span className="hidden">
          {course.title} · {clockTime(entry.startedAt)} · {num(f.avgPowerW)} W
        </span>
      </span>
    </button>
  )
}

const cardDate = (ms: number) =>
  (whole(ms) === new Date().getFullYear() ? shortDate : longDate).format(ms)

const mainMetrics = ['distanceM', 'seconds'] as const
/** Cards the film strip starts with. Years of rides follow on request. */
const firstCards = 40

interface TrendViewProps {
  source: Source
  setSource: (s: Source) => void
  days: TrendDays
  setDays: (d: TrendDays) => void
  trends: Trends
  earlier?: Trends
  route?: RouteId
  filter: (route?: RouteId) => void
  resetFilter: () => void
  openRides: Entry[]
  hasActivity: boolean
  loading: boolean
  busy: boolean
  sample: boolean
  toggleSample: () => void
  show: (id: string) => void
  manage?: () => void
  close: () => void
  open?: (panel: Panel) => void
  notes: ReactNode
}

export function TrendView(props: TrendViewProps) {
  const { source, setSource, days, setDays, trends, earlier, route, filter, openRides } = props
  const { hasActivity, loading, busy, sample, toggleSample, resetFilter, show, close, open } = props
  const { page, canvas, painter, size } = useLanePage(trendSize)
  const { u, width, narrow } = size
  const [metric, setMetric] = useState<TrendMetric>('distanceM')
  const [spare, setSpare] = useState<TrendMetric>('avgPowerW')
  const [accumulate, accum] = useState(false)
  const [cursor, locate] = useState<number | null>(null)
  const [ride, point] = useState<string | null>(null)
  const [limit, extend] = useState(firstCards)
  const { current, previous, buckets, bucketSize } = trends
  const totals = current.totals
  const nameOf = (k: TrendMetric) => metricName(k, totals, previous?.totals)
  const visible = (Object.keys(metrics) as TrendMetric[]).filter(
    (k) =>
      totals[k] !== null &&
      (source === 'trainer' ||
        (k !== 'avgHeartRateBpm' && k !== 'avgCadenceRpm' && k !== 'zone2Seconds')),
  )
  const third = visible.includes(spare) ? spare : 'avgPowerW'
  const lanes: TrendMetric[] = useMemo(() => [...mainMetrics, third], [third])
  const key = lanes.includes(metric) ? metric : 'distanceM'
  const big = lanes.indexOf(key)
  const empty = totals.count === 0
  const { rows, film, hint, tight, upright } = useMemo(() => trendLayout(size, big), [size, big])
  const across = (t: number) => mix(rows.from, rows.to, t)

  const { shown, prior, bars, segments, heights, bands, ticks } = useMemo(() => {
    const across = (t: number) => mix(rows.from, rows.to, t)
    const begin = buckets[0]?.start ?? 0,
      length = (buckets.at(-1)?.end ?? 1) - begin
    const inset = buckets.length > 14 ? 0.07 : 0.1
    const bars = buckets.map(({ start, end }): Bar => {
      const from = across((start - begin) / length),
        to = across((end - begin) / length)
      return { from: from + (to - from) * inset, to: to - (to - from) * inset }
    })
    // Rides of the same day share its bar by their duration.
    const segments: (Bar & { id: string; bucket: number })[] = []
    buckets.forEach(({ start, end, totals }, bucket) => {
      if (!totals.count) return
      let from = bars[bucket].from
      const rides = current.entries.filter((e) => e.startedAt >= start && e.startedAt < end).reverse()
      for (const { id, state } of rides) {
        const to = from + ((bars[bucket].to - bars[bucket].from) * state.frame.seconds) / totals.seconds
        segments.push({ id, bucket, from, to })
        from = to
      }
    })
    const shown = lanes.map((k) => series(buckets, k, bucketSize, accumulate))
    const priors = lanes.map((k) =>
      previous?.totals.count && previous.totals[k] !== null && earlier
        ? series(earlier.buckets, k, bucketSize, accumulate)
        : undefined,
    )
    const heights = shown.map((s, lane) => {
      const compared = s.running ? (priors[lane]?.points ?? []) : []
      const peak = Math.max(1e-9, ...[...s.points, ...compared].map((p) => p.total ?? 0))
      const room =
        (lane === big ? peakRoom(rows, lane, size) : rows.heights[lane] * 0.86) - strip(rows, lane, u)
      return { of: (total: number | null) => ((total ?? 0) / peak) * room, running: s.running }
    })
    const ramp = (s: Series, t: number) => {
      const points = [{ x: 0, total: 0 }, ...s.points]
      const i = points.findIndex((p) => p.x >= t)
      if (i <= 0) return i < 0 ? points.at(-1)!.total : 0
      const a = points[i - 1],
        b = points[i]
      return mix(a.total ?? 0, b.total ?? 0, (t - a.x) / (b.x - a.x || 1))
    }
    const barHeights = shown.map((s, lane) => s.points.map((p) => heights[lane].of(p.total)))
    const bands = dataBands(size, rows, (lane, x) => {
      if (!heights[lane].running) return barHeight(bars, barHeights[lane], x, 4 * u)
      const t = (x - rows.from) / (rows.to - rows.from)
      if (t < 0) return 0
      return heights[lane].of(ramp(shown[lane], Math.min(1, t)))
    })
    const main = shown[big]
    const before = main.running ? priors[big] : undefined
    const prior =
      before &&
      'M' +
        [{ x: 0, total: 0 }, ...before.points]
          .map((p) => {
            const y = rows.bases[big] - strip(rows, big, u) - heights[big].of(p.total)
            return leaning(rows, across(p.x), y).toFixed(1) + ' ' + y.toFixed(1)
          })
          .join('L')
    return { shown, prior, bars, segments, heights, bands, ticks: labels(main) }
  }, [size, rows, big, lanes, buckets, bucketSize, earlier, previous, accumulate, current, u])

  const main = shown[big]
  const selected = segments.find((s) => s.id === ride)
  const lit = selected ?? (cursor === null || main.running ? undefined : bars[cursor])
  const from = lit && lit.from - 1,
    to = lit && lit.to + 1
  const light = useMemo(
    () => (from === undefined || to === undefined ? null : { from, to, base: rows.base }),
    [from, to, rows.base],
  )
  useLaneShape(painter, size, bands, light)

  const delta = compareText(key, current, previous)
  const looked = cursor ?? selected?.bucket
  let free = -Infinity
  const numbers = main.running
    ? []
    : main.points.flatMap((p, i) => {
        if (!p.count || p.value === null) return []
        const y = rows.bases[big] - strip(rows, big, u) - heights[big].of(p.total) - 8 * u
        const text = barLabel(key, p.value / metrics[key].factor)
        const half = (text.length * 5 + 3) * Math.max(u, 0.75)
        const x = Math.min(leaning(rows, (bars[i].from + bars[i].to) / 2, y), width - half - 4)
        if (x - half < free && i !== looked) return []
        free = x + half
        return [{ i, x, y, text }]
      })
  const top = rows.bases[big] - rows.heights[big]
  const list = current.entries
  const cards = (entries: Entry[]) =>
    entries.map((entry) => (
      <RideCard
        key={entry.id}
        entry={entry}
        busy={busy}
        show={show}
        lit={ride === entry.id || (cursor !== null && looked !== undefined && inBucket(entry, looked))}
        light={point}
      />
    ))
  const inBucket = ({ startedAt }: Entry, i: number) =>
    startedAt >= buckets[i].start && startedAt < buckets[i].end
  const pick = (name: TrendMetric) => {
    locate(null)
    setMetric(name)
    if (!lanes.includes(name)) setSpare(name)
  }
  const others = visible.filter((k) => !lanes.includes(k))
  const segmentAt = (x: number) => segments.find((s) => x >= s.from - 4 * u && x <= s.to + 4 * u)

  return (
    <dialog
      ref={page}
      className="data-page dash"
      aria-label={t('Dashboard', 'Dashboard')}
      data-narrow={narrow || undefined}
      data-upright={upright || undefined}
      data-tight={tight || undefined}
      style={{ '--u': u + 'px' } as CSSProperties}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <img className="data-ground" src={scenes.picture('north', 'dusk')} alt="" />
      <div className="data-veil" aria-hidden="true" />
      <canvas ref={canvas} className="data-lanes" aria-hidden="true" />
      <MenuBar
        page="history"
        open={open}
        home={close}
        logoLabel={open ? undefined : t('Strom, zurück zur Fahrt', 'Strom, back to the ride')}
      >
        {props.manage && (
          <button type="button" className="backup-link" disabled={loading} onClick={props.manage}>
            <FileArchive /> {t('Sicherung', 'Backup')}
          </button>
        )}
        {!open && (
          <button type="button" className="data-back" onClick={close}>
            {t('Zurück zur Fahrt', 'Back to the ride')} <ArrowRight weight="bold" />
          </button>
        )}
      </MenuBar>
      <div className="route-shapes" role="group" aria-label={t('Strecke filtern', 'Filter by route')}>
        {Object.values(circuits).map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={c.id === route}
            aria-label={c.title}
            title={
              c.id === route
                ? t('Alle Strecken zeigen', 'Show all routes')
                : t('Nur ', 'Only ') + c.title
            }
            onClick={() => {
              locate(null)
              filter(c.id === route ? undefined : c.id)
            }}
          >
            <RouteLine course={c} />
            <span>{c.title}</span>
          </button>
        ))}
      </div>
      <div className="data-tools">
        {sample ? (
          <button type="button" className="demo-exit" onClick={toggleSample}>
            {t('Beispieldaten verlassen', 'Leave example data')} <ArrowRight weight="bold" />
          </button>
        ) : (
          <div className="data-choice" role="group" aria-label={t('Fahrttyp', 'Kind of ride')}>
            {(['trainer', 'demo'] as const).map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={s === source}
                onClick={() => {
                  locate(null)
                  setSource(s)
                }}
              >
                {s === 'trainer' ? t('Training', 'Training') : t('Probefahrten', 'Demo rides')}
              </button>
            ))}
          </div>
        )}
        <div className="data-choice" role="group" aria-label={t('Zeitraum', 'Period')}>
          {choices.map(([d, label]) => (
            <button
              key={d}
              type="button"
              aria-pressed={days === d}
              onClick={() => {
                locate(null)
                setDays(d)
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <h1 className="hidden">{t('Dashboard', 'Dashboard')}</h1>
      <div className="data-notes">{props.notes}</div>
      {empty ? (
        <div className="dash-empty" style={{ top: rows.top + (narrow ? 0 : 20) * u }}>
          <h2>
            {loading
              ? t('Fahrten werden geladen', 'Loading rides')
              : hasActivity
                ? t('Keine passende Fahrt', 'No matching ride')
                : source === 'trainer'
                  ? t('Deine erste Fahrt zählt', 'Your first ride counts')
                  : t('Eine Runde ohne Rolle', 'A lap without a trainer')}
          </h2>
          <p>
            {loading
              ? t('Die Aufzeichnungen bleiben auf diesem Gerät.', 'Your recordings stay on this device.')
              : hasActivity
                ? t(
                    'Für diese Auswahl gibt es keine gespeicherten Fahrten.',
                    'There are no saved rides for this selection.',
                  )
                : source === 'trainer'
                  ? t(
                      'Hier siehst du nach jeder gespeicherten Fahrt, wie du dich entwickelst.',
                      'After every saved ride, you see your progress here.',
                    )
                  : t(
                      'Starte eine Probefahrt und speichere sie. Dein Training bleibt davon getrennt.',
                      'Start a demo ride and save it. Your training stays separate.',
                    )}
          </p>
          {!loading && (
            <button
              type="button"
              className="lane-button"
              onClick={hasActivity ? resetFilter : toggleSample}
            >
              {hasActivity
                ? t('Alle Fahrten zeigen', 'Show all rides')
                : t('Beispieldaten ansehen', 'See example data')}
            </button>
          )}
        </div>
      ) : (
        <>
          <LaneSlider
            label={nameOf(key) + t(' im Verlauf', ' over time')}
            points={main.points}
            rows={rows}
            height={rows.base + 14 * u}
            cursor={cursor}
            setCursor={locate}
            describe={(i) => displayPoint(key, main.points[i], main.running)}
            hover={(x) => point(segmentAt(x)?.id ?? null)}
            leave={() => point(null)}
            pick={(x, i) => {
              const found = segmentAt(x) ?? segments.find((s) => s.bucket === i)
              if (found) show(found.id)
            }}
            clickable={!!ride}
          />
          <div className="lane-marks" aria-hidden="true">
            {prior && (
              <svg>
                <path d={prior} />
              </svg>
            )}
            {numbers.map(({ i, x, y, text }) => (
              <b
                key={i}
                style={{ left: x, top: y }}
                data-dim={(looked !== undefined && looked !== i) || undefined}
              >
                {text}
              </b>
            ))}
            {main.running && cursor !== null && (
              <i
                className="lane-cursor"
                style={{
                  left: across(main.points[cursor].x),
                  top,
                  height: rows.base - top,
                }}
              />
            )}
            {ticks.map(({ x, text }) => (
              <span
                key={x}
                style={{ left: clamp(across(x), 40 * u, width - 40 * u), top: rows.base + 10 * u }}
              >
                {text}
              </span>
            ))}
          </div>
          <div className="dash-metrics" role="group" aria-label={t('Kennzahl', 'Figure')}>
            {lanes.map((k, lane) => {
              const h = rows.heights[lane],
                room = narrow ? (lane === big ? 104 : 44) * u : 0
              return (
                <button
                  key={lane}
                  type="button"
                  className="lane-value"
                  aria-pressed={k === key}
                  onClick={() => pick(k)}
                  style={{
                    top: rows.bases[lane] - h - (narrow ? room : 10 * u),
                    height: narrow ? room : h + (lane === big ? -14 : 4) * u,
                  }}
                >
                  <span>{nameOf(k)}</span>
                  <Amount metric={k} raw={totals[k] ?? 0} />
                  {lane === big && (
                    <em className="dash-summary">
                      {plural(totals.count)}
                      {delta && (
                        <>
                          , <b>{delta}</b> {t('zum Vorzeitraum', 'on the previous period')}
                        </>
                      )}
                      {k === 'zone2Seconds' && (
                        <>
                          {t(', mit Pulsziel gemessen', ', measured with a heart rate goal')}{' '}
                          {lasting(totals.zoneMeasuredSeconds)}
                        </>
                      )}
                      {(k === 'avgHeartRateBpm' || k === 'avgCadenceRpm') && (
                        <>
                          {t(', gemessen', ', measured')}{' '}
                          {lasting(
                            k === 'avgHeartRateBpm' ? totals.heartRateSeconds : totals.cadenceSeconds,
                          )}
                        </>
                      )}
                    </em>
                  )}
                </button>
              )
            })}
            <div className="lane-others" style={{ bottom: film + 14 * u }}>
              {others.map((k) => (
                <button key={k} type="button" aria-pressed={false} onClick={() => pick(k)}>
                  {nameOf(k)} <b>{valueLabel(k, totals[k]!)}</b>
                </button>
              ))}
              <span className="data-choice" role="group" aria-label={t('Darstellung', 'Display')}>
                <button type="button" aria-pressed={!accumulate} onClick={() => accum(false)}>
                  {t('Pro', 'Per')} {units[bucketSize]}
                </button>
                <button type="button" aria-pressed={accumulate} onClick={() => accum(true)}>
                  {t('Kumuliert', 'Cumulative')}
                </button>
              </span>
            </div>
          </div>
        </>
      )}
      <p className="data-hint" style={{ bottom: hint }}>
        {cursor !== null && !empty ? (
          <span aria-hidden="true">{displayPoint(key, main.points[cursor], main.running)}</span>
        ) : prior && previous ? (
          <span className="dashed">
            {period(previous.start, previous.end)} {t('zum Vergleich', 'to compare')}
          </span>
        ) : (
          sample && t('Beispieldaten', 'Example data')
        )}
      </p>
      <div className="dash-film" style={{ height: film }}>
        {!!openRides.length && (
          <section aria-label={t('Unterbrochene Fahrten', 'Interrupted rides')}>
            {cards(openRides)}
          </section>
        )}
        {!!list.length && (
          <section aria-label={t('Gespeicherte Fahrten', 'Saved rides')}>
            {cards(list.slice(0, limit))}
            {list.length > limit && (
              <button type="button" className="film-more" onClick={() => extend((n) => n + 80)}>
                {list.length - limit} {t('ältere zeigen', 'show older')}
              </button>
            )}
          </section>
        )}
      </div>
    </dialog>
  )
}
