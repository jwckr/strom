import { t } from '../i18n'
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { RideEngine, type RideFrame, type RideSnapshot } from '../ride'
import { circuits, limitFrom, type RouteId } from '../world/course'
import { activitySensors, type SensorStats } from '../trends/metrics'
import type { StoredWorkout } from '../workout'

export type Source = 'trainer' | 'demo'
export type Break = { at: number; duration: number }
export interface Session {
  id: string
  startedAt: number
  /** Automatic light sampled when the course was selected, before the first pedal stroke. */
  startLight?: 'day' | 'sunset' | 'dusk'
  route: RouteId
  source: Source
  startM: number
  pauses: Break[]
  /** Animation only. These are not observations of the athlete's fluid intake. */
  bottleMovesMs?: number[]
  calibrated: boolean
  targetMinutes: number
  targetKm?: number
  /** Phases and requested watts, stored in the same step as the ride. Holds no control.
   * Never edit it in place: replace it with a new `storeWorkout` result. */
  workout?: StoredWorkout
  /** `workout` was unusable when the ride went on without it. It stays as it was and is never used
   * again, even once the ride has caught up with its clock. */
  workoutRejected?: true
  /** Watts of the pulse goal that were expected before the start, as shown to the rider. */
  forecastW?: number
}

export interface Entry extends Session {
  updatedAt: number
  status: 'open' | 'saved'
  revision: number
  state: RideSnapshot
  sensorSummary?: SensorStats
}
export interface Activity {
  entry: Entry
  samples: readonly RideFrame[]
}

interface CyclingLog extends DBSchema {
  rides: { key: string; value: Entry }
  chunks: { key: [string, number]; value: { id: string; start: number; samples: readonly RideFrame[] } }
}

/** Number of recorded one-second samples. Hours into a ride, n + 0.999… can round up to
 * n + 1 in frame.seconds although that second is still partial. */
export function completeSeconds({ frame, partial }: Pick<RideSnapshot, 'frame' | 'partial'>) {
  return partial ? Math.round(frame.seconds - partial.seconds) : Math.floor(frame.seconds)
}

/** A synchronous put or add error alone does not roll back: IndexedDB would still commit
 * the requests queued before it, such as samples without their metadata. */
async function rollback(tx: { abort(): void; done: Promise<void> }) {
  try {
    tx.abort()
  } catch {
    // Already aborted by IndexedDB or past the commit point.
  }
  await tx.done.catch(() => {})
}

/** Including revision, write time and totals. Structured cloning keeps the key order. */
const sameEntry = (a: Entry, b: Entry) => JSON.stringify(a) === JSON.stringify(b)

const range = (id: string) => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER])

/** A concurrent edit cannot be fixed by retrying the same revision. */
export class JournalConflict extends Error {}
/** Distinct from a transient IndexedDB failure: the stored chunks could actually be read. */
export class MissingSamples extends Error {}

export class Journal {
  private connection?: Promise<IDBPDatabase<CyclingLog>>
  constructor(private readonly name = 'strom-local') {}
  private db() {
    this.connection ??= openDB<CyclingLog>(this.name, 1, {
      upgrade(db) {
        db.createObjectStore('rides', { keyPath: 'id' })
        db.createObjectStore('chunks', { keyPath: ['id', 'start'] })
      },
      terminated: () => {
        this.connection = undefined
      },
    }).catch((error) => {
      this.connection = undefined
      throw error
    })
    return this.connection
  }

  /** A connection can die without its close event. Every retry would then fail until a
   * reload, so open a new one once. */
  private async transaction<Mode extends 'readonly' | 'readwrite'>(mode: Mode) {
    const connection = this.db()
    const db = await connection
    try {
      return db.transaction(['rides', 'chunks'], mode)
    } catch (error) {
      if ((error as Error).name !== 'InvalidStateError') throw error
      if (this.connection === connection) this.connection = undefined
      return (await this.db()).transaction(['rides', 'chunks'], mode)
    }
  }

  async list() {
    const db = await this.db()
    const rides = await db.getAll('rides')
    return rides.sort((a, b) => b.startedAt - a.startedAt)
  }

  async ids() {
    return (await this.db()).getAllKeys('rides')
  }

  /** One transaction for a validated archive. Only synchronous iterators and IDB
   * requests here, so the browser cannot auto-commit between rides. */
  async addSaved(
    batch: Iterable<{ entry: Entry; chunks: Iterable<readonly RideFrame[]> }>,
    signal?: AbortSignal,
  ) {
    const db = await this.db()
    signal?.throwIfAborted()
    const tx = db.transaction(['rides', 'chunks'], 'readwrite')
    const rides = tx.objectStore('rides')
    const chunks = tx.objectStore('chunks')
    const abort = () => {
      try {
        tx.abort()
      } catch {
        // Already aborted by IndexedDB or past the commit point.
      }
    }
    signal?.addEventListener('abort', abort)
    let added = 0
    try {
      for (const ride of batch) {
        const { id, status, state } = ride.entry
        if (status !== 'saved')
          throw new Error(t('Die Fahrt ist noch offen.', 'The ride is still open.'))
        if ((await rides.getKey(id)) !== undefined) continue
        if ((await chunks.getKey(range(id))) !== undefined)
          throw new Error(
            t(
              'Zu dieser Fahrt gibt es bereits Messwerte ohne Journaleintrag.',
              'There are already readings for this ride without a log entry.',
            ),
          )
        await rides.add(ride.entry)
        let start = 0
        for (const samples of ride.chunks) {
          await chunks.add({ id, start, samples })
          start += samples.length
        }
        if (start !== completeSeconds(state))
          throw new Error(t('Die Aufzeichnung ist unvollständig.', 'The recording is incomplete.'))
        added++
      }
      await tx.done
      return added
    } catch (error) {
      abort()
      await tx.done.catch(() => {})
      throw error
    } finally {
      signal?.removeEventListener('abort', abort)
    }
  }

  /** Store only the appended seconds. Metadata and samples commit together.
   *
   * IndexedDB can commit and still report a failure if the connection breaks before the
   * reply. Callers that retry keep one `unconfirmed` list per recording, maintained here:
   * a stored entry from that list is their own write, not another window's. */
  async append(
    session: Session,
    snapshot: RideSnapshot,
    status: Entry['status'],
    expectedRevision: number,
    fullSeries?: readonly RideFrame[],
    unconfirmed: Entry[] = [],
  ) {
    const tx = await this.transaction('readwrite')
    // An abort can reject this before anything below awaits it.
    tx.done.catch(() => {})
    try {
      const rides = tx.objectStore('rides')
      const older = await rides.get(session.id)
      const own = older && unconfirmed.find((entry) => sameEntry(entry, older))
      // Everything else on the list has been rolled back or replaced.
      unconfirmed.splice(0, Infinity, ...(own ? [own] : []))
      const revision = own?.revision ?? expectedRevision
      if ((older?.revision ?? 0) !== revision || (older?.status === 'saved' && !own))
        throw new JournalConflict(
          t(
            'Diese Fahrt wurde in einem anderen Fenster geändert.',
            'This ride was changed in another window.',
          ),
        )
      const { samples: pending, ...rest } = snapshot
      const start = older ? completeSeconds(older.state) : 0
      // Only an unconfirmed write can already contain some of the pending seconds.
      const stored = start - (completeSeconds(snapshot) - pending.length)
      if (stored < 0 || stored > (own ? pending.length : 0))
        throw new Error(
          t(
            'Die Messreihe schließt nicht an den letzten Zwischenstand an.',
            'The recorded data does not continue from the last saved state.',
          ),
        )
      const samples = pending.slice(stored)
      const entry: Entry = {
        ...session,
        status,
        revision: revision + 1,
        updatedAt: Date.now(),
        state: { ...rest, samples: [] },
      }
      // Keep the dashboard independent of the number of seconds in the archive.
      // Older entries without this optional field are still readable.
      if (status === 'saved' && fullSeries && fullSeries.length === completeSeconds(rest)) {
        entry.sensorSummary = activitySensors({ entry, samples: fullSeries })
      }
      unconfirmed.push(entry)
      // One request at a time, so a failure never leaves another one unobserved.
      if (samples.length) await tx.objectStore('chunks').add({ id: session.id, start, samples })
      await rides.put(entry)
      await tx.done
      return entry
    } catch (error) {
      await rollback(tx)
      throw error
    }
  }

  async load(id: string): Promise<Activity> {
    const tx = await this.transaction('readonly')
    const [entry, chunks] = await Promise.all([
      tx.objectStore('rides').get(id),
      tx.objectStore('chunks').getAll(range(id)),
      tx.done,
    ])
    if (!entry) throw new Error(t('Fahrt nicht gefunden.', 'Ride not found.'))
    const samples = chunks.flatMap((c) => c.samples)
    if (samples.length !== completeSeconds(entry.state))
      throw new MissingSamples(t('Die Aufzeichnung ist unvollständig.', 'The recording is incomplete.'))
    return { entry, samples }
  }

  async remove(id: string, revision: number) {
    const tx = await this.transaction('readwrite')
    tx.done.catch(() => {})
    try {
      const store = tx.objectStore('rides')
      const entry = await store.get(id)
      if (entry?.revision !== revision)
        throw new JournalConflict(
          t('Die Fahrt wurde zwischenzeitlich geändert.', 'The ride has been changed in the meantime.'),
        )
      await tx.objectStore('chunks').delete(range(id))
      await store.delete(id)
      await tx.done
    } catch (error) {
      await rollback(tx)
      throw error
    }
  }
}

export function restoreEngine({ entry, samples }: Activity) {
  const course = circuits[entry.route]
  return RideEngine.restore(
    entry.state,
    (d) => course.gradeAt(entry.startM + d),
    samples,
    limitFrom(course, entry.startM),
  )
}
