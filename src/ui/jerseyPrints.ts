import type { RiderStyle } from '../rider'
import { isPrinted, printKey } from '../rider/artwork'
import type { PrintJob, Printed } from './jerseyPrints.worker'

// A worker can start and accept messages without ever sending its first print.
// The build asks once per frame, so no extra timer survives a visit.
const PRINT_TIMEOUT_MS = 2000

type Print = Uint8Array<ArrayBuffer>
type Helper = Pick<Worker, 'postMessage' | 'terminate'> & {
  onmessage: ((event: MessageEvent<Printed>) => void) | null
  onmessageerror: (() => void) | null
  onerror: ((event: ErrorEvent) => void) | null
}
const start = () =>
  new Worker(new URL('./jerseyPrints.worker.ts', import.meta.url), { type: 'module' }) as Helper

/** Draws the jersey artwork away from the page. One print takes 20 to 90 ms, and the gallery needs
 * seven of them. Without a worker the jersey draws its own print, as it does on the road. */
export class JerseyPrints {
  private worker?: Helper
  private broken = false
  private jobs = new Map<string, { id: number; requested: number; print?: Print }>()
  private count = 0

  constructor(private open: () => Helper = start) {}

  /** Asks for a print ahead of time. False means that there is nothing to wait for. */
  waiting(style: RiderStyle) {
    const key = printKey(style)
    const job = this.jobs.get(key)
    if (job) {
      if (job.print) return false
      if (performance.now() - job.requested < PRINT_TIMEOUT_MS) return true
      this.fail()
      return false
    }
    if (this.broken || isPrinted(key)) return false
    const id = this.count++
    try {
      this.worker ??= this.connect()
      this.worker.postMessage({ id, style } satisfies PrintJob)
    } catch {
      this.fail()
      return false
    }
    this.jobs.set(key, { id, requested: performance.now() })
    return true
  }
  /** Hands a finished print over. Its 8 MB belong to the caller from then on. */
  take(style: RiderStyle) {
    const key = printKey(style)
    const print = this.jobs.get(key)?.print
    if (print) this.jobs.delete(key)
    return print
  }
  /** Drops prints nobody waits for any more, such as a name that was changed again. */
  keep(styles: readonly RiderStyle[]) {
    const wanted = new Set(styles.map((style) => printKey(style)))
    for (const key of this.jobs.keys()) if (!wanted.has(key)) this.jobs.delete(key)
  }
  stop() {
    this.worker?.terminate()
    this.worker = undefined
    this.jobs.clear()
  }

  private connect() {
    const worker = this.open()
    worker.onmessage = ({ data }) => {
      for (const job of this.jobs.values()) if (job.id === data.id) job.print = data.print
    }
    worker.onmessageerror = () => this.fail()
    worker.onerror = (event) => {
      event.preventDefault()
      this.fail()
    }
    return worker
  }
  private fail() {
    this.broken = true
    this.stop()
  }
}
