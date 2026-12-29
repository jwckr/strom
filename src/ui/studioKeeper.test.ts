import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RiderStyle } from '../rider'
import { standardBike } from '../training/profile'
import type { Stage } from './stage'
import { KEEP_MS, StudioKeeper } from './studioKeeper'

const red: RiderStyle = { ...standardBike, kit: 'rhein' }
const settle = () => vi.advanceTimersByTimeAsync(0)

/** Studios that only write down what happens to them. */
function house(load = () => Promise.resolve()) {
  const log: string[] = []
  const losses: (() => void)[] = []
  const keeper = new StudioKeeper(async (_, lost) => {
    await load()
    const id = losses.push(lost)
    log.push('open ' + id)
    const note = (what: string) => (style?: RiderStyle) =>
      void log.push([what, id, style?.kit].filter(Boolean).join(' '))
    return {
      style: note('style'),
      park: note('park'),
      dispose: note('dispose'),
    } as unknown as Stage
  })
  const visit = (look: RiderStyle = standardBike) => {
    const ready = vi.fn()
    const failed = vi.fn()
    return { ready, failed, leave: keeper.enter(() => look, ready, failed) }
  }
  return { keeper, visit, losses, log, take: () => log.splice(0) }
}
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

it('hands the parked studio back at once, in the outfit of the new visit', async () => {
  const { visit, take } = house()
  const first = visit()
  expect(first.ready).not.toHaveBeenCalled()
  await settle()
  first.leave(red)
  expect(take()).toEqual(['open 1', 'park 1 rhein'])
  const second = visit(red)
  expect(second.ready).toHaveBeenCalledOnce()
  expect(take()).toEqual(['style 1 rhein'])
  // The clock of the first visit must not close the second one.
  await vi.advanceTimersByTimeAsync(KEEP_MS * 2)
  expect(take()).toEqual([])
})

it('gives everything back some time after the last visit', async () => {
  const { visit, take } = house()
  const { leave } = visit()
  await settle()
  leave(standardBike)
  await vi.advanceTimersByTimeAsync(KEEP_MS - 1)
  expect(take()).toEqual(['open 1', 'park 1 solid'])
  await vi.advanceTimersByTimeAsync(1)
  expect(take()).toEqual(['dispose 1'])
  visit()
  await settle()
  expect(take()).toEqual(['open 2'])
})

it('parks a studio that finishes opening between visits and returns the same one', async () => {
  let arrive!: () => void
  const { visit, take } = house(() => new Promise((done) => (arrive = done)))
  const gone = visit()
  gone.leave(red)
  arrive()
  await settle()
  expect(gone.ready).not.toHaveBeenCalled()
  expect(take()).toEqual(['open 1', 'park 1 rhein'])

  const back = visit(red)
  expect(back.ready).toHaveBeenCalledOnce()
  expect(take()).toEqual(['style 1 rhein'])
  gone.leave(standardBike)
  expect(take()).toEqual([])
})

it('counts idle time from leaving, even if the worker has not loaded yet', async () => {
  let arrive!: () => void
  const { visit, take } = house(() => new Promise((done) => (arrive = done)))
  visit().leave(standardBike)
  await vi.advanceTimersByTimeAsync(KEEP_MS - 1)
  arrive()
  await settle()
  expect(take()).toEqual(['open 1', 'park 1 solid'])
  await vi.advanceTimersByTimeAsync(1)
  expect(take()).toEqual(['dispose 1'])
})

it('keeps a single studio through quick changes and a double mount', async () => {
  let arrive!: () => void
  const { visit, take } = house(() => new Promise((done) => (arrive = done)))
  const gone = visit()
  gone.leave(standardBike)
  const back = visit()
  arrive()
  await settle()
  expect(back.ready).toHaveBeenCalledOnce()
  expect(gone.ready).not.toHaveBeenCalled()
  expect(take()).toEqual(['open 1'])
  gone.leave(red)
  expect(take()).toEqual([])
})

it('hands a studio that is still on its way to the next visit, in its outfit', async () => {
  let arrive!: () => void
  const { visit, take } = house(() => new Promise((done) => (arrive = done)))
  const gone = visit()
  gone.leave(standardBike)
  const back = visit(red)
  arrive()
  await settle()
  expect(gone.ready).not.toHaveBeenCalled()
  expect(back.ready).toHaveBeenCalledOnce()
  expect(take()).toEqual(['open 1', 'style 1 rhein'])
})

it('releases the parked studio for a ride but never one in use', async () => {
  const { keeper, visit, take } = house()
  const { leave } = visit()
  await settle()
  keeper.release()
  expect(take()).toEqual(['open 1'])
  leave(standardBike)
  keeper.release()
  expect(take()).toEqual(['park 1 solid', 'dispose 1'])
  await vi.advanceTimersByTimeAsync(KEEP_MS)
  expect(take()).toEqual([])
})

it('replaces a lost context once and reports the second loss', async () => {
  const { visit, losses, take } = house()
  const { ready, failed, leave } = visit()
  await settle()
  losses[0]()
  await settle()
  expect(ready).toHaveBeenCalledTimes(2)
  expect(failed).not.toHaveBeenCalled()
  losses[1]()
  await settle()
  expect(failed).toHaveBeenCalledOnce()
  expect(take()).toEqual(['open 1', 'dispose 1', 'open 2', 'dispose 2'])
  leave(standardBike)
  // A new visit gets a new chance.
  const next = visit()
  await settle()
  expect(next.ready).toHaveBeenCalledOnce()
  next.leave(standardBike)
  losses[2]()
  expect(take()).toEqual(['open 3', 'park 3 solid', 'dispose 3'])
})

it('reports a studio that cannot be built, but only to the page that is still open', async () => {
  const { visit } = house(() => Promise.reject(Error('WebGL')))
  const gone = visit()
  gone.leave(standardBike)
  await settle()
  expect(gone.failed).not.toHaveBeenCalled()
  const open = visit()
  await settle()
  expect(open.failed).toHaveBeenCalledOnce()
})

it('ignores a late loss from a retired canvas', async () => {
  const { visit, losses, take } = house()
  const { ready, failed } = visit()
  await settle()
  losses[0]()
  await settle()
  losses[0]()
  await settle()
  expect(ready).toHaveBeenCalledTimes(2)
  expect(failed).not.toHaveBeenCalled()
  expect(take()).toEqual(['open 1', 'dispose 1', 'open 2'])
})

it('recovers in the current outfit and detaches the old studio immediately', async () => {
  const opened: RiderStyle[] = []
  const losses: (() => void)[] = []
  const keeper = new StudioKeeper(async (style, lost) => {
    opened.push(style)
    losses.push(lost)
    return { dispose() {} } as unknown as Stage
  })
  let current = standardBike
  const invalidated = vi.fn()
  const failed = vi.fn()
  keeper.enter(() => current, vi.fn(), failed, invalidated)
  await settle()
  current = red
  losses[0]()
  expect(invalidated).toHaveBeenCalledOnce()
  await settle()
  expect(opened).toEqual([standardBike, red])
  losses[1]()
  await settle()
  expect(failed).toHaveBeenCalledOnce()
  expect(invalidated).toHaveBeenCalledTimes(2)
})

it('a loss while opening cannot replace a later visit', async () => {
  const waiting: { lost: () => void; finish: (stage: Stage) => void }[] = []
  const keeper = new StudioKeeper((_, lost) => new Promise((finish) => waiting.push({ lost, finish })))
  const old = keeper.enter(() => standardBike, vi.fn(), vi.fn())
  old(standardBike)
  // Starting a ride invalidates the opening. Ordinary page switches share it.
  keeper.release()
  const ready = vi.fn()
  keeper.enter(() => red, ready, vi.fn())
  const stale = { dispose: vi.fn() } as unknown as Stage
  const current = { dispose: vi.fn() } as unknown as Stage
  waiting[1].finish(current)
  await settle()
  waiting[0].lost()
  waiting[0].finish(stale)
  await settle()
  expect(ready).toHaveBeenCalledExactlyOnceWith(current)
  expect(stale.dispose).toHaveBeenCalledOnce()
  expect(current.dispose).not.toHaveBeenCalled()
  expect(waiting).toHaveLength(2)
})

it('cancels the handshake immediately when a ride starts and does not send its failure to the next visit', async () => {
  const starts: AbortSignal[] = []
  const keeper = new StudioKeeper(
    (_, __, signal) =>
      new Promise((_, reject) => {
        starts.push(signal)
        signal.addEventListener('abort', () => reject(Error('ride')))
      }),
  )
  const failed = vi.fn()
  const leave = keeper.enter(() => standardBike, vi.fn(), failed)
  leave(standardBike)
  keeper.release()
  expect(starts[0].aborted).toBe(true)
  const second = keeper.enter(() => red, vi.fn(), failed)
  await settle()
  expect(failed).not.toHaveBeenCalled()
  expect(starts).toHaveLength(2)
  expect(starts[1].aborted).toBe(false)
  second(red)
  keeper.release()
  await settle()
})

it('uses the outfit chosen during the handshake before waiting for a later edit', async () => {
  let look = standardBike
  let attached = false
  const style = vi.fn(() => expect(attached).toBe(true))
  const keeper = new StudioKeeper(async () => ({ style }) as unknown as Stage)
  keeper.enter(
    () => look,
    () => {
      attached = true
    },
    vi.fn(),
  )
  look = red
  await settle()
  expect(style).toHaveBeenCalledExactlyOnceWith(red)
})
