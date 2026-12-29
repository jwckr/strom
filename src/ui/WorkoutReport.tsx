import { scenes } from './routeMedia'
import { t } from '../i18n'
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { Activity } from '../storage/journal'
import { circuits } from '../world/course'
import { clockTime, dateOf, num } from './format'
import { CaretDown, CaretLeft } from './icons'
import { stillMotion } from './lanes'
import { useLanePage, useLaneShape } from './lanePage'
import { MenuBar } from './MenuBar'
import {
  besidePlan,
  gap,
  goalValue,
  jumps,
  lasting,
  offTarget,
  phaseNames,
  tenths,
  timeAt,
  workoutLanes,
  workoutReport,
  workoutSize,
  type Earlier,
  type Group,
  type Report,
  type Row,
  type Unusable,
} from './workoutSections'
import './data-page.css'
import './workout-report.css'

const rest = t(' Die übrige Auswertung bleibt gültig.', ' The rest of the analysis stays valid.')
const reasons: Record<Unusable, [title: string, text: string]> = {
  none: [
    t('Kein Workout gespeichert', 'No workout saved'),
    t('Diese Fahrt hat keine Abschnitte.', 'This ride has no sections.'),
  ],
  demo: [
    t('Probefahrt ohne Messwerte', 'Demo ride without readings'),
    t('Leistung und Puls sind simuliert.', 'Power and heart rate are simulated.'),
  ],
  version: [
    t('Format nicht lesbar', 'Format not readable'),
    t(
      'Das Workout stammt aus einer anderen Version von Strom.',
      'The workout comes from another version of Strom.',
    ) + rest,
  ],
  mismatch: [
    t('Workout passt nicht zur Fahrt', 'Workout does not match the ride'),
    t(
      'Die Abschnitte lassen sich der Aufzeichnung nicht zuordnen.',
      'The sections cannot be matched to the recording.',
    ) + rest,
  ],
  damaged: [
    t('Workout beschädigt', 'Workout damaged'),
    t(
      'Die Abschnitte sind unvollständig oder widersprüchlich.',
      'The sections are incomplete or contradictory.',
    ) + rest,
  ],
  empty: [
    t('Noch kein Abschnitt', 'No section yet'),
    t(
      'Die Aufzeichnung endet vor dem ersten Abschnitt.',
      'The recording ends before the first section.',
    ),
  ],
}
const percent = (part: number, whole: number) => Math.min(100, (100 * part) / whole) + '%'

function Power({ row, scale }: { row: Row; scale?: number }) {
  const { power, goal, compared } = row
  if (!power) return <p className="workout-missing">{t('Leistung fehlt', 'Power missing')}</p>
  const off = compared && offTarget(row)
  return (
    <div className="workout-measure">
      <strong>
        <span className="hidden">{t('Mittlere Leistung', 'Average power')} </span>
        {num(power.meanWatts)}
        <small> W</small>
      </strong>
      {scale !== undefined && (
        <div>
          <span className="workout-lane" aria-hidden="true">
            <i style={{ width: percent(power.meanWatts, scale) }} />
            {compared && goal.kind === 'power' && <b style={{ left: percent(goal.watts, scale) }} />}
          </span>
          {off && <p className="workout-off">{off}</p>}
        </div>
      )}
    </div>
  )
}

function Pulse({ row }: { row: Row }) {
  const { heartRate, goal, seconds } = row
  if (!heartRate)
    return goal.kind === 'pulse' ? (
      <p className="workout-missing">{t('Puls fehlt', 'Heart rate missing')}</p>
    ) : null
  const { zone } = heartRate
  const parts = zone && [
    { kind: 'below', time: zone.belowSeconds, text: t('darunter', 'below') },
    { kind: 'inside', time: zone.insideSeconds, text: t('im Bereich', 'in range') },
    { kind: 'above', time: zone.aboveSeconds, text: t('darüber', 'above') },
  ]
  return (
    <div className="workout-measure">
      <strong>
        <span className="hidden">{t('Mittlerer Puls', 'Average heart rate')} </span>
        {num(heartRate.meanBpm)}
        <small> bpm</small>
      </strong>
      {parts && (
        <div>
          <span className="workout-lane" aria-hidden="true">
            {parts.map(({ kind, time }) => (
              <i key={kind} data-zone={kind} style={{ width: percent(time, seconds) }} />
            ))}
          </span>
          <ul className="workout-zones">
            {parts
              .filter(({ kind, time }) => time > 0 || kind === 'inside')
              .map(({ kind, time, text }) => (
                <li key={kind} data-zone={kind}>
                  <b>{lasting(time)}</b> {text}
                </li>
              ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function SectionRow({ row, scale, hours }: { row: Row; scale?: number; hours: boolean }) {
  const { goal, seconds, gaps, details } = row
  const [open, setOpen] = useState(false)
  const value = goalValue(goal)
  const from = timeAt(row.from, hours)
  return (
    <li className="workout-row workout-columns">
      <p className="workout-time">
        <strong>
          <span className="hidden">{t('Ab', 'From')} </span>
          {from}
        </strong>
        <span>
          <span className="hidden">{t('Dauer', 'Duration')} </span>
          {lasting(seconds)}
        </span>
      </p>
      <div className="workout-goal">
        <span className="workout-label">{t('Soll', 'Target')}</span>
        {value ? (
          <strong>
            {row.goalAtEnd && (
              <>
                <small>{t('zuletzt', 'last')}</small>{' '}
              </>
            )}
            {value}
          </strong>
        ) : (
          <em>{t('Frei', 'Free')}</em>
        )}
        {row.adjusted !== undefined && (
          <span className="workout-adjusted">{t('Angepasst', 'Adjusted')}</span>
        )}
      </div>
      <div className="workout-result">
        <span className="workout-label">{t('Gemessen', 'Measured')}</span>
        {row.tooShort ? (
          <p className="workout-missing">{t('Zu kurz für Messwerte', 'Too short for readings')}</p>
        ) : (
          <>
            <Power row={row} scale={scale} />
            <Pulse row={row} />
          </>
        )}
        {!!gaps.length && <p className="workout-missing">{gaps.join(' · ')}</p>}
      </div>
      {!!details.length && (
        <>
          <button
            type="button"
            className="workout-more"
            aria-label={t('Details ab ', 'Details from ') + from}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <CaretDown weight="bold" />
          </button>
          <dl className="workout-details" hidden={!open}>
            {details.map(({ label, text }) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </li>
  )
}

/** Only the times are stored for it, so nothing is said about watts or about too low and too high. */
function EarlierTarget({
  earlier,
  seconds,
  hours,
}: {
  earlier: Earlier
  seconds: number
  hours: boolean
}) {
  const { target, measuredSeconds, insideSeconds } = earlier
  const gaps = measuredSeconds > 0 ? gap(t('Puls', 'Heart rate'), seconds, measuredSeconds) : []
  return (
    <section aria-labelledby="workout-earlier">
      <h2 id="workout-earlier" tabIndex={-1}>
        {t('Vor dem Workout', 'Before the workout')}
      </h2>
      <ol>
        <li className="workout-row workout-columns">
          <p className="workout-time">
            <strong>
              <span className="hidden">{t('Ab', 'From')} </span>
              {timeAt(0, hours)}
            </strong>
            <span>
              <span className="hidden">{t('Dauer', 'Duration')} </span>
              {lasting(seconds)}
            </span>
          </p>
          <div className="workout-goal">
            <span className="workout-label">{t('Eigenes Ziel', 'Own goal')}</span>
            <strong>
              {target.min}–{target.max} bpm
            </strong>
          </div>
          <div className="workout-result">
            <span className="workout-label">{t('Gemessen', 'Measured')}</span>
            {measuredSeconds > 0 ? (
              <div className="workout-measure">
                <strong>{lasting(insideSeconds)}</strong>
                <div>
                  <span className="workout-lane" aria-hidden="true">
                    <i data-zone="inside" style={{ width: percent(insideSeconds, seconds) }} />
                  </span>
                  <ul className="workout-zones">
                    <li data-zone="inside">{t('im Bereich', 'in range')}</li>
                  </ul>
                </div>
              </div>
            ) : (
              <p className="workout-missing">{t('Puls fehlt', 'Heart rate missing')}</p>
            )}
            {!!gaps.length && <p className="workout-missing">{gaps}</p>}
          </div>
        </li>
      </ol>
    </section>
  )
}

/** With several plans the same phase can occur again, so each one names its training. */
function groupFacts({ phase, plan, seconds, adjustments, rows }: Group, plans: number) {
  return [
    ...(plans > 1 ? [phase === 'free' ? besidePlan(plan) : t('Training ', 'Training ') + plan] : []),
    // A single section already shows its own time.
    ...(rows.length > 1 ? [lasting(seconds)] : []),
    ...(adjustments
      ? [
          t(
            adjustments + '× angepasst',
            adjustments === 1 ? '1 adjustment' : adjustments + ' adjustments',
          ),
        ]
      : []),
  ].join(' · ')
}

/** What is missing stays visible in a few words. How the values come about opens on request. */
function Remarks({ report, open }: { report: Report; open: boolean }) {
  const { ahead, earlier, mixedSeconds, plannedFrom, plans, pulse, pulseUnreadable } = report
  const withEarlier = earlier && earlier.measuredSeconds > 0
  return (
    <footer className="workout-remarks">
      {!!ahead.length && (
        <p>
          <b>
            {open ? t('Noch nicht gefahren', 'Not ridden yet') : t('Nicht gefahren', 'Not ridden')}
            {plans > 1 && t(' in Training ', ' in training ') + plans}
          </b>{' '}
          {ahead.map((phase) => phaseNames[phase]).join(', ')}
        </p>
      )}
      {plannedFrom !== undefined && (
        <p>
          <b>{t('Nach Plan ergänzt', 'Added from the plan')}</b>
          {t(' ab ', ' from ')}
          {timeAt(plannedFrom)}
        </p>
      )}
      {pulseUnreadable && (
        <p>
          <b>{t('Pulsziel nicht lesbar', 'Heart rate goal not readable')}</b>{' '}
          {t('vor dem Workout', 'before the workout')}
        </p>
      )}
      <details>
        <summary>{t('Zu den Werten', 'About the values')}</summary>
        <p>
          <b>{t('Soll', 'Target')}</b>{' '}
          {t(
            'Dein eingestelltes Ziel, keine Rückmeldung der Rolle.',
            'The goal you set, not feedback from the trainer.',
          )}
        </p>
        {report.groups.some(({ rows }) => rows.some(({ goalAtEnd }) => goalAtEnd)) && (
          <p>
            <b>{t('Zuletzt', 'Last')}</b>{' '}
            {t(
              'Ziel am Ende des Abschnitts. Frühere Vorgaben können abweichen.',
              'Goal at the end of the section. Earlier targets may differ.',
            )}
          </p>
        )}
        {pulse && (
          <p>
            <b>{t('Pulsbereich', 'Heart rate range')}</b>{' '}
            {t(
              'Jeder Abschnitt zählt mit seinen eigenen Grenzen, nur Zeit mit Pulswert.',
              'Each section counts with its own limits, only time with a heart rate.',
            )}
            {withEarlier &&
              t(' Im Bereich vor dem Workout: ', ' In range before the workout: ') +
                lasting(earlier.insideSeconds) +
                '.'}
          </p>
        )}
        {earlier && (
          <p>
            <b>{t('Vor dem Workout', 'Before the workout')}</b>{' '}
            {t('Eigenes Pulsziel bis', 'Own heart rate goal until')} {timeAt(report.before)}
            {t(', Wattziel nicht gespeichert.', ', power target not saved.')}
          </p>
        )}
        {plannedFrom !== undefined && (
          <p>
            <b>{t('Nach Plan ergänzt', 'Added from the plan')}</b>{' '}
            {t(
              'Workout bis ' + timeAt(plannedFrom) + ' gespeichert. Spätere Wechsel folgen dem Plan.',
              'Workout saved until ' + timeAt(plannedFrom) + '. Later changes follow the plan.',
            )}
          </p>
        )}
        {pulseUnreadable && (
          <p>
            <b>{t('Pulsziel nicht lesbar', 'Heart rate goal not readable')}</b>{' '}
            {t(
              'Es ist beschädigt. Deshalb fehlt die gesamte Zeit im Pulsbereich.',
              'It is damaged, so all time in the heart rate range is missing.',
            )}
          </p>
        )}
        {mixedSeconds >= 0.05 && (
          <p>
            <b>{t('Am Wechsel', 'At the change')}</b>{' '}
            {t(
              'Eine Messsekunde über einen Wechsel hinweg zählt in keinem Abschnitt. Zusammen',
              'A measured second across a change counts in neither section. In total',
            )}{' '}
            {tenths(mixedSeconds)}.
          </p>
        )}
      </details>
    </footer>
  )
}

/** The sections of a recorded workout from top to bottom, requested and measured side by side. */
export function WorkoutReport({ activity, close }: { activity: Activity; close: () => void }) {
  const { page, canvas, painter, size } = useLanePage(workoutSize)
  const { u, narrow } = size
  const bands = useMemo(() => workoutLanes(size), [size])
  useLaneShape(painter, size, bands, null, 480)
  const list = useRef<HTMLDivElement>(null)
  // The arrow keys should scroll at once. The dialog itself would focus the logo.
  useLayoutEffect(() => list.current?.focus({ preventScroll: true }), [])

  const { entry } = activity
  const course = circuits[entry.route]
  const report = useMemo(() => workoutReport(activity), [activity])
  const marked =
    typeof report === 'object' &&
    report.groups.some(({ rows }) => rows.some(({ compared, power }) => compared && power))
  const hours = entry.state.frame.seconds >= 3600
  const overview = typeof report === 'object' ? jumps(report) : []
  const jump = (id: string) => {
    const title = list.current?.querySelector<HTMLElement>('#' + id)
    title?.scrollIntoView({ block: 'start', behavior: stillMotion() ? 'auto' : 'smooth' })
    title?.focus({ preventScroll: true })
  }

  return (
    <dialog
      ref={page}
      className="data-page workout-report"
      aria-label={t('Trainingsabschnitte · ', 'Training sections · ') + course.title}
      data-narrow={narrow || undefined}
      style={{ '--u': u + 'px' } as CSSProperties}
      onCancel={(e) => {
        e.preventDefault()
        // React also hands this event to a dialog around this one, which would close as well.
        e.stopPropagation()
        close()
      }}
    >
      <img className="data-ground" src={scenes.report(entry.route)} alt="" />
      <div className="data-veil" aria-hidden="true" />
      <canvas ref={canvas} className="data-lanes" aria-hidden="true" />
      <MenuBar
        page="history"
        home={close}
        logoLabel={t('Strom, zurück zur Auswertung', 'Strom, back to the analysis')}
      />
      <div className="workout-page">
        <header className="workout-head">
          <button type="button" className="report-up" onClick={close}>
            <CaretLeft weight="bold" /> {t('Zur Auswertung', 'To the analysis')}
          </button>
          <h1>{t('Abschnitte', 'Sections')}</h1>
          <p>
            {course.title} · {dateOf(entry.startedAt)} · {clockTime(entry.startedAt)}
          </p>
          {typeof report === 'object' && (
            <>
              <dl>
                <div>
                  <dt>
                    {report.plans > 1
                      ? t('Training und frei', 'Training and free')
                      : t('im Workout', 'in the workout')}
                  </dt>
                  <dd>{lasting(report.seconds)}</dd>
                </div>
                <div>
                  <dt>{report.count === 1 ? t('Abschnitt', 'Section') : t('Abschnitte', 'Sections')}</dt>
                  <dd>{report.count}</dd>
                </div>
                {report.pulse && report.pulse.measuredSeconds > 0 && (
                  <div>
                    <dt>
                      {t('im Pulsbereich', 'in heart rate range')}
                      {!!report.earlier?.measuredSeconds && t(' inkl. Vorlauf', ' incl. lead-in')}
                    </dt>
                    <dd>
                      {lasting(report.pulse.insideSeconds)}{' '}
                      <small>
                        {t('von', 'of')} {lasting(report.pulse.measuredSeconds)}
                      </small>
                    </dd>
                  </div>
                )}
              </dl>
              {overview.length > 1 && (
                <nav aria-label={report.plans > 1 ? t('Trainings', 'Trainings') : t('Phasen', 'Phases')}>
                  {overview.map(({ id, name, seconds, after }) => (
                    <button key={id} type="button" onClick={() => jump(id)}>
                      <span>
                        {name}
                        {after && <span className="hidden"> {after}</span>}
                      </span>{' '}
                      <b>{lasting(seconds)}</b>
                    </button>
                  ))}
                </nav>
              )}
            </>
          )}
        </header>
        {typeof report === 'string' ? (
          <div className="workout-empty">
            <h2>{reasons[report][0]}</h2>
            <p>{reasons[report][1]}</p>
          </div>
        ) : (
          <div className="workout-body">
            <div className="workout-scale workout-columns" aria-hidden="true">
              <span>{t('Fahrzeit', 'Ride time')}</span>
              <span>{t('Soll', 'Target')}</span>
              <div className="workout-measure">
                <span>{t('Gemessen', 'Measured')}</span>
                {report.scaleWatts !== undefined && (
                  <span className="workout-axis">
                    <i>0</i>
                    {marked && <i>{t('Strich = Soll', 'Line = target')}</i>}
                    <i>{num(report.scaleWatts)} W</i>
                  </span>
                )}
              </div>
            </div>
            <div
              ref={list}
              className="workout-list"
              role="region"
              aria-label={t('Verlauf der Abschnitte', 'Course of the sections')}
              tabIndex={0}
            >
              {report.earlier ? (
                <EarlierTarget earlier={report.earlier} seconds={report.before} hours={hours} />
              ) : (
                report.before >= 1 && (
                  <p className="workout-before">
                    {t('Workout ab', 'Workout from')} {timeAt(report.before)}
                  </p>
                )
              )}
              {report.groups.map((group) => (
                <section key={group.id} aria-labelledby={group.id}>
                  <h2 id={group.id} tabIndex={-1}>
                    {phaseNames[group.phase]} <small>{groupFacts(group, report.plans)}</small>
                  </h2>
                  <ol>
                    {group.rows.map((row) => (
                      <SectionRow key={row.from} row={row} scale={report.scaleWatts} hours={hours} />
                    ))}
                  </ol>
                </section>
              ))}
              <Remarks report={report} open={entry.status === 'open'} />
            </div>
          </div>
        )}
      </div>
    </dialog>
  )
}
