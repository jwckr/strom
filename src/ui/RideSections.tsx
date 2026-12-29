import { t } from '../i18n'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { RideFrame } from '../ride'
import type { Activity, Journal } from '../storage/journal'
import type { Ascent } from '../training/ascents'
import { bestSplit, distanceSplits } from '../training/splits'
import type { bestEfforts, PowerDuration } from '../trends'
import { priorEfforts, type Effort, type PriorEfforts } from '../trends/efforts'
import { dateOf, elapsed, fixed, km, num, travelled } from './format'

/** A part of the ride that the lanes light up, in active seconds. */
export interface Section {
  id: string
  label: string
  value: string
  from: number
  to: number
  /** Where the 3D review starts. */
  review: number
  title: string
  facts: string
  climb?: number
}
type Kind = 'power' | 'splits' | 'climbs'
type Props = {
  activity: Activity
  journal?: Journal
  samples: readonly RideFrame[]
  ascents: Ascent[]
  best: ReturnType<typeof bestEfforts>
  lapM: number
  chosen: Section | null
  choose: (section: Section | null, kind: Kind) => void
  /** Stands at the end of the line that picks the kind of section. */
  children?: ReactNode
}

function Reference({ title, effort, duration }: { title: string; effort: Effort; duration: number }) {
  // Compute the difference at the same precision as the two visible times.
  const delta = Math.round(duration) - Math.round(effort.duration)
  const difference = Math.abs(delta)
  const time = difference < 60 ? difference + ' s' : elapsed(difference)
  return (
    <p className="effort-reference">
      {title} · {dateOf(effort.startedAt)} · {elapsed(Math.round(effort.duration))} · Ø{' '}
      {num(effort.watts)} W{' '}
      <b className={delta < 0 ? 'quicker' : undefined}>
        {delta === 0
          ? t('Zeitgleich', 'Same time')
          : time + (delta < 0 ? t(' schneller', ' faster') : t(' langsamer', ' slower'))}
      </b>
    </p>
  )
}

function Comparison({ prior, duration }: { prior: PriorEfforts; duration: number }) {
  const { latest, best, count, otherMass, unreadable } = prior
  const same = best && latest && best.rideId === latest.rideId
  return (
    <>
      {latest && (
        <Reference
          title={same && count > 1 ? t('Zuletzt · Bestzeit', 'Last · best time') : t('Zuletzt', 'Last')}
          effort={latest}
          duration={duration}
        />
      )}
      {best && !same && (
        <Reference
          title={t('Bisherige Bestzeit', 'Best time so far')}
          effort={best}
          duration={duration}
        />
      )}
      {!latest && !unreadable && (
        <p>{t('Noch keine frühere Vergleichszeit.', 'No earlier time to compare yet.')}</p>
      )}
      {otherMass > 0 && (
        <p>
          {t('Anderes Gesamtgewicht ·', 'Different total weight ·')} {otherMass}{' '}
          {otherMass === 1 ? t('Fahrt', 'Ride') : t('Fahrten', 'rides')} {t('ausgelassen', 'left out')}
        </p>
      )}
      {unreadable > 0 && (
        <p>
          {t('Vergleich unvollständig ·', 'Comparison incomplete ·')} {unreadable}{' '}
          {unreadable === 1 ? t('Fahrt', 'Ride') : t('Fahrten', 'rides')}{' '}
          {t('nicht lesbar', 'not readable')}
        </p>
      )}
    </>
  )
}

/** Best powers, splits and climbs of a ride in one row. The chosen one lights up in the lanes. */
export function RideSections(props: Props) {
  const { activity, journal, samples, ascents, best, lapM, chosen, choose, children } = props
  const total = samples.at(-1)?.distanceM ?? 0
  const steps = (
    [
      [lapM, t('Runden', 'Laps')],
      [5000, '5 km'],
      [1000, '1 km'],
    ] as const
  ).filter(([step]) => step <= total)
  const [picked, select] = useState<number>()
  const step = steps.find(([size]) => size === picked)?.[0] ?? steps[0]?.[0]

  const power = useMemo(
    () =>
      ([5, 60, 300, 1200] as PowerDuration[]).flatMap((s): Section[] => {
        const effort = best[s]
        if (!effort) return []
        const from = Math.max(0, effort.endSeconds - s)
        const label = s === 5 ? '5 s' : s / 60 + ' min'
        return [
          {
            id: 'power ' + s,
            label,
            value: num(effort.watts) + ' W',
            from,
            to: effort.endSeconds,
            review: from,
            title: t('Beste ', 'Best ') + label,
            facts: t(
              `Von ${elapsed(Math.round(from))} bis ${elapsed(Math.round(effort.endSeconds))}`,
              `From ${elapsed(Math.round(from))} to ${elapsed(Math.round(effort.endSeconds))}`,
            ),
          },
        ]
      }),
    [best],
  )
  const splitsBy = (size: number | undefined) => {
    const parts = size ? distanceSplits(samples, size) : []
    const quickest = bestSplit(parts)
    const list = parts.map((part, i): Section => {
      const label = !part.complete
        ? t('Rest · ', 'Rest · ') + travelled(part.distanceM)
        : size === lapM
          ? t('Runde ', 'Lap ') + (i + 1)
          : part.fromM / 1000 + '–' + (part.fromM + size!) / 1000 + ' km'
      return {
        id: size + ' ' + i,
        label,
        value: part.duration < 1 ? '< 1 s' : elapsed(Math.round(part.duration)),
        from: part.startSeconds,
        to: part.startSeconds + part.duration,
        review: part.startSeconds,
        title: label,
        facts:
          (i === quickest ? t('Schnellste Zeit · ', 'Fastest time · ') : '') +
          `Ø ${fixed(part.speedKmh)} km/h · Ø ${num(part.watts)} W`,
      }
    })
    return { list, first: list[Math.max(0, quickest)] ?? null }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const splits = useMemo(() => splitsBy(step), [samples, step, lapM])
  const climbs = useMemo(
    () =>
      ascents.map(({ climb, seconds, metres, watts, duration }): Section => ({
        id: 'climb ' + seconds,
        label: climb.name,
        value: elapsed(Math.round(duration)),
        from: seconds,
        to: seconds + duration,
        review: Math.max(0, seconds - 1.5),
        title: climb.name + ' ab km ' + km(metres),
        facts: t(
          `Ab km ${km(metres)} · ${num(climb.rise)} hm · Ø ${num(watts)} W`,
          `From km ${km(metres)} · ${num(climb.rise)} m · Ø ${num(watts)} W`,
        ),
        climb: climb.from,
      })),
    [ascents],
  )
  const kinds = [
    { kind: 'power', name: t('Beste Leistung', 'Best power'), list: power, first: null },
    { kind: 'splits', name: t('Zwischenzeiten', 'Splits'), list: splits.list, first: splits.first },
    { kind: 'climbs', name: t('Anstiege', 'Climbs'), list: climbs, first: climbs[0] },
  ] as const
  const filled = kinds.filter(({ list }) => list.length)
  const [wanted, turn] = useState<Kind>('power')
  const open = filled.find(({ kind }) => kind === wanted) ?? filled[0]

  const [times, setTimes] = useState<ReadonlyMap<number, PriorEfforts> | 'error'>()
  const comparing = open?.kind === 'climbs' && journal
  useEffect(() => {
    if (!comparing) return
    const task = new AbortController()
    setTimes(undefined)
    priorEfforts(activity, comparing, task.signal).then(
      (result) => {
        if (!task.signal.aborted) setTimes(result)
      },
      () => {
        if (!task.signal.aborted) setTimes('error')
      },
    )
    return () => task.abort()
  }, [comparing, activity])

  const row = useRef<HTMLOListElement>(null)
  useEffect(() => {
    const list = row.current,
      item = list?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!list || !item) return
    list.scrollLeft = item.offsetLeft - (list.clientWidth - item.offsetWidth) / 2
  }, [chosen, open?.kind])

  if (!open)
    return children ? (
      <section className="ride-sections" aria-label={t('Abschnitte der Fahrt', 'Sections of the ride')}>
        <div className="section-kinds">{children}</div>
      </section>
    ) : null
  const prior = chosen?.climb !== undefined && times && times !== 'error' && times.get(chosen.climb)
  return (
    <section className="ride-sections" aria-label={t('Abschnitte der Fahrt', 'Sections of the ride')}>
      <div className="section-kinds">
        <div
          className="data-choice"
          role="group"
          aria-label={t('Art der Abschnitte', 'Kind of sections')}
        >
          {filled.map(({ kind, name, first, list }) => (
            <button
              key={kind}
              type="button"
              aria-label={name}
              aria-pressed={kind === open.kind}
              onClick={() => {
                turn(kind)
                choose(first, kind)
              }}
            >
              {name}
              {kind === 'climbs' && <small> {list.length}</small>}
            </button>
          ))}
        </div>
        {open.kind === 'splits' && steps.length > 1 && (
          <div
            className="section-steps"
            role="group"
            aria-label={t('Abschnittslänge', 'Section length')}
          >
            {steps.map(([size, label]) => (
              <button
                key={size}
                type="button"
                aria-pressed={step === size}
                onClick={() => {
                  select(size)
                  choose(splitsBy(size).first, 'splits')
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {children}
      </div>
      <ol
        ref={row}
        className={'section-row report-' + open.kind}
        aria-label={open.name}
        onScroll={(e) =>
          e.currentTarget.toggleAttribute('data-scrolled', e.currentTarget.scrollLeft > 4)
        }
        onWheel={(e) => {
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY
        }}
      >
        {open.list.map((section) => (
          <li key={section.id}>
            <button
              type="button"
              aria-pressed={chosen?.id === section.id}
              onClick={() => choose(chosen?.id === section.id ? null : section, open.kind)}
            >
              {section.label} <b>{section.value}</b>
            </button>
          </li>
        ))}
      </ol>
      <div className="section-facts" aria-live="polite">
        {chosen && (
          <p
            title={t(
              'Ohne Pausen. Zwischen Messpunkten sind die Zeiten geschätzt.',
              'Without pauses. Times between readings are estimated.',
            )}
          >
            {chosen.facts}
          </p>
        )}
        {chosen?.climb !== undefined && journal && (!times || times === 'error') && (
          <p role="status">
            {times
              ? t(
                  'Vergleichszeiten konnten nicht geladen werden.',
                  'Times to compare could not be loaded.',
                )
              : t('Suche frühere Fahrten …', 'Looking for earlier rides …')}
          </p>
        )}
        {prior && <Comparison prior={prior} duration={chosen.to - chosen.from} />}
      </div>
    </section>
  )
}
