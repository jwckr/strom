import { t } from '../i18n'
import type { Entry } from './journal'

const heldKey = (id: string) => 'strom.recording.' + id
const lastRide = 'strom.recording'
const openReturn = (id: string) => 'strom.return.' + id

export class RecordingBusy extends Error {
  constructor() {
    super(t('Diese Fahrt läuft in einem anderen Fenster.', 'This ride is running in another window.'))
  }
}

// A remembered id is just a hint. Browsers can clone sessionStorage when a
// tab is duplicated; only the exclusive lock authorizes a recovery or delete.
export function rememberRecording(id?: string) {
  if (typeof window === 'undefined') return
  try {
    if (id) window.sessionStorage.setItem(lastRide, id)
    else window.sessionStorage.removeItem(lastRide)
  } catch {
    // Blocked storage must not stop a ride.
  }
}

/** What an unproven return of the trainer left to warn about: the highest target that may still
 * apply, or `open` if none is known. */
export type Leftover = number | 'open'

/** Keeps the warning of this ride for a reload of this tab, and only that: neither the trainer nor
 * any permission. Never part of the journal or a backup. Nothing left to warn about removes it,
 * but never the note of another ride that is still open. */
export function rememberLeftover(id: string, left?: Leftover) {
  if (typeof window === 'undefined') return
  try {
    if (left === undefined) window.sessionStorage.removeItem(openReturn(id))
    else window.sessionStorage.setItem(openReturn(id), String(left))
  } catch {
    // Without storage, the warning lasts until the reload, as long as this page.
  }
}

/** Only for the very ride it was noted in. Anything unreadable counts as nothing. */
export function recentLeftover(id: string): Leftover | undefined {
  if (typeof window === 'undefined') return
  try {
    const left = window.sessionStorage.getItem(openReturn(id))
    if (left === 'open') return left
    // The trainer reports watts as a signed 16-bit number.
    if (left && /^[1-9]\d{0,4}$/.test(left) && Number(left) <= 0x7fff) return Number(left)
  } catch {
    // Blocked or damaged. A warning needs a finding.
  }
}

export function recentRecording(entries: Entry[]) {
  let preferred: string | null = null
  try {
    preferred = window.sessionStorage.getItem(lastRide)
  } catch {
    // The journal is already ordered by start time.
  }
  const open = entries.filter((entry) => entry.status === 'open')
  return open.find((entry) => entry.id === preferred) ?? open[0]
}

function manager() {
  return typeof window === 'undefined' ? undefined : window.navigator?.locks
}

/** List only abandoned recordings, never a neighbour's paused workout.
 * This snapshot is for display only. Recheck on every action. */
export async function availableRecordings(entries: Entry[]) {
  const locks = manager()
  if (!locks?.query || !entries.some((entry) => entry.status === 'open')) return entries
  const { held } = await locks.query()
  const keys = new Set(held?.map((lock) => lock.name))
  return entries.filter((entry) => entry.status !== 'open' || !keys.has(heldKey(entry.id)))
}

/** Acquire before reading the checkpoint. A lock lasts across pauses and
 * backgrounding. Chrome releases it when the document is destroyed, even on a
 * crash. Don't enqueue a waiter which could steal a ride minutes later. Older
 * clients without Web Locks still have the journal's revision checks. */
export function reserveRecording(id: string): Promise<() => void> {
  const locks = manager()
  if (!locks) return Promise.resolve(() => {})
  return new Promise((accept, reject) => {
    void locks
      .request(heldKey(id), { ifAvailable: true }, (lock) => {
        if (!lock) return reject(new RecordingBusy())
        return new Promise<void>((release) => accept(release))
      })
      .catch(reject)
  })
}
