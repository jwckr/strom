import { t } from '../i18n'
import { Activity as Preserve, useState, useMemo, useEffect, useRef } from 'react'
import { availableRecordings, RecordingBusy, reserveRecording } from '../storage/ownership'
import { activitySensors, buildTrends, type SensorStats, type TrendDays } from '../trends'
import type { Activity, Entry, Source } from '../storage/journal'
import { UnknownWorkout, type Workout } from '../training/session'
import type { RouteId } from '../world/course'
import type { Panel } from './Hud'
import { WarningCircle } from './icons'
import { Backup } from './Backup'
import { RideReport } from './RideReport'
import { WorkoutReport } from './WorkoutReport'
import { TrendView } from './TrendView'

interface DashboardProps {
  ride: Workout
  close: () => void
  /** Leads to the other menu pages. Missing during a ride. */
  open?: (panel: Panel) => void
  initial?: Activity
  initialSource?: Source
  review: (activity: Activity, start: number) => false | void
  hidden: boolean
}

const noRides: Entry[] = []

/** Only older recordings without a summary or with a lagging plan need their chunks.
 * Recompute in memory. An overview must not rewrite a saved ride behind the rider's back. */
function useSensors(entries: Entry[], ride: Workout) {
  const [sensors, update] = useState<ReadonlyMap<string, SensorStats>>(() => new Map())
  const [missing, markMissing] = useState(false)
  useEffect(() => {
    let cancelled = false
    const old = entries.filter(
      (e) =>
        e.source === 'trainer' &&
        e.status === 'saved' &&
        (!e.sensorSummary || (e.workout !== undefined && e.workout?.clock < e.state.frame.seconds)),
    )
    if (!old.length) return
    async function read() {
      const available = new Map<string, SensorStats>()
      let skipped = false
      for (const entry of old) {
        if (cancelled) return
        try {
          const activity = await ride.journal.load(entry.id)
          available.set(entry.id, activitySensors(activity))
        } catch {
          skipped = true
        }
      }
      if (!cancelled) {
        update(available)
        markMissing(skipped)
      }
    }
    void read()
    return () => {
      cancelled = true
    }
  }, [ride, entries])
  return { sensors, missing }
}

export function Dashboard(props: DashboardProps) {
  const { ride, close, open: navigate, initial, initialSource, review, hidden } = props
  const [activity, show] = useState(initial)
  const [backup, manage] = useState(false)
  const [example, present] = useState<Entry[]>()
  const [actualSource, select] = useState<Source>(initial?.entry.source ?? initialSource ?? 'trainer')
  const source = example ? 'demo' : actualSource
  const [route, filter] = useState<RouteId>()
  const [days, range] = useState<TrendDays>(28)
  const [archive, update] = useState<Entry[] | null>(null)
  const [error, warn] = useState('')
  const [busy, working] = useState(false)
  const [sectionId, inspectSections] = useState<string>()
  const [now, today] = useState(Date.now)
  const active = ride.session?.session.id
  const screen = useRef(0)
  useEffect(
    () => () => {
      screen.current++
    },
    [hidden, activity],
  )
  useEffect(() => {
    let cancelled = false
    void ride.journal
      .list()
      .then(availableRecordings)
      .then((data) => {
        if (!cancelled) update(data)
      })
      .catch(() => {
        if (!cancelled) {
          warn(t('Der lokale Speicher ist nicht verfügbar.', 'Local storage is not available.'))
          update([])
        }
      })
    const date = new Date()
    const timer = setTimeout(() => today(Date.now()), date.setHours(24, 0, 0, 15) - Date.now())
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [ride, now])
  const entries = useMemo(
    () => example ?? archive?.filter((r) => r.id !== active) ?? noRides,
    [archive, active, example],
  )
  const { sensors, missing } = useSensors(entries, ride)
  const { trends, earlier, open, hasActivity } = useMemo(() => {
    const opts = { source, route, days, now, sensors }
    const trends = buildTrends(entries, opts)
    const earlier = trends.previous?.totals.count
      ? buildTrends(entries, { ...opts, now: trends.current.start - 1 })
      : undefined
    const open = entries.filter(
      (e) => e.status === 'open' && e.source === source && (!route || route === e.route),
    )
    const hasActivity = entries.some((e) => e.status === 'saved' && e.source === source)
    return { trends, earlier, open, hasActivity }
  }, [entries, source, route, days, now, sensors])

  async function toggleSample() {
    if (busy) return
    if (example) {
      present(undefined)
      filter(undefined)
      range(28)
      return
    }
    working(true)
    warn('')
    try {
      const { exampleEntries } = await import('../trends/example')
      const simulated = await exampleEntries(now)
      present(simulated)
      filter(undefined)
      range(28)
    } catch {
      warn(t('Die Vorschau konnte nicht geladen werden.', 'The preview could not be loaded.'))
    } finally {
      working(false)
    }
  }
  async function load(id: string) {
    if (busy) return
    working(true)
    warn('')
    try {
      if (example) {
        const { exampleRide } = await import('../trends/example')
        show(exampleRide(id, now))
      } else show(await ride.journal.load(id))
    } catch {
      warn(t('Diese Fahrt konnte nicht geladen werden.', 'This ride could not be loaded.'))
    } finally {
      working(false)
    }
  }
  async function remove() {
    if (!activity || busy || example) return
    const { id, revision } = activity.entry
    working(true)
    warn('')
    try {
      const release = await reserveRecording(id)
      try {
        await ride.journal.remove(id, revision)
        ride.forgetReturn(id)
      } finally {
        release()
      }
      update((list) => list?.filter((e) => e.id !== id) ?? [])
      show(undefined)
    } catch (e) {
      warn(
        e instanceof RecordingBusy
          ? e.message
          : t(
              'Löschen fehlgeschlagen. Öffne das Dashboard erneut, um die aktuelle Version zu laden.',
              'Deleting failed. Open the dashboard again to load the current version.',
            ),
      )
    } finally {
      working(false)
    }
  }
  async function recover() {
    if (!activity || activity.entry.status !== 'open' || ride.session || busy) return
    const current = screen.current
    working(true)
    try {
      if (await ride.reopen(activity.entry.id, () => current === screen.current)) close()
      else if (current === screen.current)
        warn(t('Diese Fahrt wurde bereits beendet.', 'This ride has already been finished.'))
    } catch (e) {
      if (current === screen.current)
        warn(
          e instanceof UnknownWorkout || e instanceof RecordingBusy
            ? e.message
            : t('Diese Fahrt konnte nicht fortgesetzt werden.', 'This ride could not be continued.'),
        )
    } finally {
      working(false)
    }
  }
  const problem = error && (
    <p role="alert" className="dash-warning">
      <WarningCircle />
      {error}
    </p>
  )
  if (backup && archive)
    return (
      <Backup
        journal={ride.journal}
        entries={archive}
        back={() => manage(false)}
        home={close}
        open={navigate}
        imported={(source) => {
          select(source)
          filter(undefined)
          range('all')
          today(Date.now())
        }}
      />
    )
  if (activity)
    return (
      <Preserve mode={hidden ? 'hidden' : 'visible'}>
        <RideReport
          key={activity.entry.id}
          journal={ride.journal}
          sample={!!example}
          activity={activity}
          saved={activity === initial}
          onWorkout={activity.entry.workout ? () => inspectSections(activity.entry.id) : undefined}
          close={close}
          open={navigate}
          overview={() => {
            if (!busy) {
              warn('')
              show(undefined)
            }
          }}
          error={problem}
          busy={busy}
          resume={activity.entry.status === 'open' && !ride.session ? recover : undefined}
          remove={remove}
          inRide={!!active}
          review={(item, start) => {
            if (review(item, start) === false)
              warn(
                t(
                  'Keine vollständigen Fahrdaten für den Rückblick.',
                  'No complete ride data for the replay.',
                ),
              )
          }}
        />
        {sectionId === activity.entry.id && (
          <WorkoutReport activity={activity} close={() => inspectSections(undefined)} />
        )}
      </Preserve>
    )
  return (
    <TrendView
      source={source}
      setSource={select}
      days={days}
      setDays={range}
      route={route}
      filter={filter}
      resetFilter={() => {
        filter(undefined)
        range('all')
      }}
      trends={trends}
      earlier={earlier}
      openRides={open}
      hasActivity={hasActivity}
      loading={!archive || busy}
      busy={busy}
      sample={!!example}
      toggleSample={() => void toggleSample()}
      show={(id) => void load(id)}
      manage={example ? undefined : () => manage(true)}
      close={close}
      open={navigate}
      notes={
        <>
          {problem}
          {source === 'trainer' && missing && (
            <p className="dash-warning">
              {t(
                'Einige ältere Sensordaten konnten nicht gelesen werden.',
                'Some older sensor data could not be read.',
              )}
            </p>
          )}
        </>
      }
    />
  )
}
