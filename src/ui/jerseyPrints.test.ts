import { expect, it, vi } from 'vitest'
import { standardBike } from '../training/profile'
import type { RiderStyle } from '../rider'
import { JerseyPrints } from './jerseyPrints'
import type { PrintJob, Printed } from './jerseyPrints.worker'

const red: RiderStyle = { ...standardBike, kit: 'rhein' }
const blue: RiderStyle = { ...standardBike, kit: 'tide' }

function setup() {
  const jobs: PrintJob[] = []
  const worker = {
    postMessage: (job: PrintJob) => void jobs.push(job),
    terminate: vi.fn(),
    onmessage: null as ((event: MessageEvent<Printed>) => void) | null,
    onmessageerror: null as (() => void) | null,
    onerror: null as ((event: ErrorEvent) => void) | null,
  }
  const open = vi.fn(() => worker)
  const answer = (id: number) => {
    const print = new Uint8Array([id])
    worker.onmessage?.({ data: { id, print } } as MessageEvent<Printed>)
    return print
  }
  return { prints: new JerseyPrints(open), jobs, worker, open, answer }
}

it('asks once per print and hands it over once', () => {
  const { prints, jobs, answer } = setup()
  expect(prints.waiting(red)).toBe(true)
  // Another person wears the same print.
  expect(prints.waiting({ ...red, athlete: 'woman', build: 'slim' })).toBe(true)
  expect(prints.waiting(blue)).toBe(true)
  expect(jobs.map(({ style }) => style.kit)).toEqual(['rhein', 'tide'])
  expect(prints.take(red)).toBeUndefined()
  const print = answer(jobs[0].id)
  expect(prints.waiting(red)).toBe(false)
  expect(prints.waiting(blue)).toBe(true)
  expect(prints.take(red)).toBe(print)
  expect(prints.take(red)).toBeUndefined()
})

it('forgets what nobody wants any more and answers from an earlier visit', () => {
  const { prints, jobs, worker, answer } = setup()
  prints.waiting(red)
  prints.waiting(blue)
  prints.keep([blue])
  answer(jobs[0].id)
  expect(prints.take(red)).toBeUndefined()
  prints.stop()
  expect(worker.terminate).toHaveBeenCalledOnce()
  expect(prints.waiting(blue)).toBe(true)
  answer(jobs[1].id)
  expect(prints.take(blue)).toBeUndefined()
  expect(prints.waiting(blue)).toBe(true)
})

it('never makes the rider wait for a worker that does not work', () => {
  const { prints, worker, open } = setup()
  prints.waiting(red)
  worker.onerror?.({ preventDefault() {} } as ErrorEvent)
  expect(prints.waiting(red)).toBe(false)
  expect(open).toHaveBeenCalledOnce()
  const blocked = new JerseyPrints(() => {
    throw Error('Worker blocked')
  })
  expect(blocked.waiting(red)).toBe(false)
})

it('falls back if the printer starts but never answers', () => {
  vi.useFakeTimers()
  try {
    const { prints, worker, open } = setup()
    expect(prints.waiting(red)).toBe(true)
    vi.advanceTimersByTime(180)
    expect(prints.waiting(red)).toBe(true)
    vi.advanceTimersByTime(4000)
    expect(prints.waiting(red)).toBe(false)
    expect(worker.terminate).toHaveBeenCalledOnce()
    expect(prints.waiting(blue)).toBe(false)
    expect(open).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
  }
})

it('allows time for each new request and keeps a print that finished before a pause', () => {
  vi.useFakeTimers()
  try {
    const { prints, worker, jobs, answer } = setup()
    expect(prints.waiting(red)).toBe(true)
    const printed = answer(jobs[0].id)
    vi.advanceTimersByTime(6500)
    expect(prints.waiting(blue)).toBe(true)
    expect(prints.waiting(red)).toBe(false)
    expect(prints.take(red)).toBe(printed)
    expect(worker.terminate).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})
