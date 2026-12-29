import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PowerControlError,
  type ActivationOptions,
  type Handback,
  type PowerControl,
  type PowerSession,
  type SensorReading,
} from '../sensors'
import { exportArchive } from '../storage/archive'
import { Journal } from '../storage/journal'
import { defaults } from './profile'
import { Workout } from './session'

const range = { minW: 5, maxW: 1000, stepW: 5 }
const plan = { main: { goal: { kind: 'power' as const, watts: 150 } } }
const neutral = 'Eine zuvor gesteuerte Rolle hat die Freigabe nicht bestätigt. Prüfe den Widerstand.'
/** `toEqual` would not tell an unknown trainer from a missing field. */
const earlier = (watts: number) => [{ watts, connected: false, latest: undefined }]
const settle = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve()
}

/** The session storage of one tab. It outlasts a reload, but no other tab sees it. */
function tab() {
  const values = new Map<string, string>()
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => void values.set(key, value)),
    removeItem: vi.fn((key: string) => void values.delete(key)),
  }
}
const use = (sessionStorage: unknown) => vi.stubGlobal('window', { sessionStorage })

/** A trainer whose answer to the end of control is given. Its label is new after every reload. */
function trainer(end: { handback: Handback; uncertainW?: number }, answered = Promise.resolve()) {
  let options!: ActivationOptions
  const session: PowerSession = {
    range,
    status: { phase: 'active', confirmedW: 150 },
    setTargetPower: async (targetW) => ({ result: 'confirmed', targetW }),
    release: async () => {
      await answered
      Object.assign(session.status, { phase: 'ended', ...end })
      return end.handback
    },
  }
  const activate = vi.fn(async (given: ActivationOptions) => {
    options = given
    Object.assign(session.status, {
      phase: 'active',
      confirmedW: given.targetW,
      handback: undefined,
      uncertainW: undefined,
    })
    return session
  })
  const radio: PowerControl = {
    trainer: Symbol('trainer'),
    inspect: async () => ({ supported: true, range }),
    activate,
  }
  return { radio, session, activate, options: () => options }
}

/** One loaded page on a shared journal. */
function page(journal: Journal) {
  let ms = 0
  let send!: (data: SensorReading) => void
  let lose!: () => void
  const ride = new Workout(journal, defaults, () => ms)
  const pair = (powerControl?: PowerControl) =>
    ride.pair('trainer', async (data, lost) => {
      send = data
      lose = lost
      return { name: 'Test', protocol: 'Test', disconnect: async () => {}, powerControl }
    })
  const pedal = (seconds: number) => {
    for (let i = 0; i < seconds; i++) {
      send({ powerW: 150 })
      ms += 1000
      ride.tick()
    }
  }
  const control = async () => {
    await ride.drive.inspect()
    send({ powerW: 150 })
    const { section } = ride.drive.view!
    expect(ride.takeControl(new Event('click'), section, 200, 150)).toBeUndefined()
    await settle()
  }
  const begin = async (radio: PowerControl) => {
    await pair(radio)
    ride.plan(plan)
    send({ powerW: 150 })
    ride.start('trainer')
    await control()
    expect(ride.drive.view!.confirmed?.watts).toBe(150)
    pedal(3)
    await ride.checkpoint()
    return ride.session!.session.id
  }
  /** A real ride with control turned on and off again. */
  const controlled = async (end: Parameters<typeof trainer>[0]) => {
    const machine = trainer(end)
    await begin(machine.radio)
    ride.releaseControl()
    await settle()
    expect(ride.drive.handback).toBe(end.handback)
    await ride.checkpoint()
    return { id: ride.session!.session.id, machine }
  }
  const reopen = async (id: string) => expect(await ride.reopen(id, () => true)).toBe(true)
  /** Another window writes the open ride, and this page then lets go of its copy. */
  const leave = async (id: string) => {
    const { entry } = await journal.load(id)
    await journal.append(entry, { ...entry.state, samples: [] }, 'open', entry.revision)
    ms += 1000
    ride.pause()
    await ride.checkpoint()
    await settle()
    expect(ride.session!.conflict).toBe(true)
    ride.leaveConflict()
    expect(ride.session).toBeNull()
  }
  return {
    ride,
    pair,
    pedal,
    control,
    begin,
    controlled,
    reopen,
    leave,
    lose: () => lose(),
    send: () => send,
    skip: (by: number) => (ms += by),
  }
}

const unproven = { handback: 'unconfirmed', uncertainW: 150 } as const
let journal: Journal
let storage: ReturnType<typeof tab>
const key = (id: string) => 'strom.return.' + id
const note = () => [...storage.values].find(([k]) => k.startsWith('strom.return.'))?.[1]

beforeEach(() => {
  journal = new Journal('trainer-reload-' + crypto.randomUUID())
  storage = tab()
  use(storage)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('a warning about the trainer across a reload of the tab', () => {
  it('comes back with the ride, neutrally, and also after another reload', async () => {
    const { id } = await page(journal).controlled(unproven)
    expect(storage.values.get(key(id))).toBe('150')
    for (let i = 0; i < 2; i++) {
      const { ride, reopen } = page(journal)
      expect(ride.drive.uncertainTargets).toEqual([]) // It belongs to the ride, not to the home page.
      await reopen(id)
      expect(ride.drive.uncertainTargets).toStrictEqual(earlier(150))
      expect(ride.drive.error).toBeUndefined()
      expect(ride.drive.enabled).toBe(false)
      expect(storage.values.get(key(id))).toBe('150')
    }
  })

  it('does not get lost when the home page publishes before the ride is resumed', async () => {
    const { id } = await page(journal).controlled(unproven)
    const { ride, pair, reopen } = page(journal)
    await pair(trainer(unproven).radio)
    await reopen(id)
    // Whether this is the same trainer is unknown, so neither "the" nor "another" one.
    expect(ride.drive.uncertainTargets).toStrictEqual(earlier(150))
  })

  it('writes nothing to a new link, blocks nothing and ends with the next confirmed target', async () => {
    const { id } = await page(journal).controlled(unproven)
    const next = page(journal)
    await next.reopen(id)
    const { radio, activate, options } = trainer({ handback: 'reset' })
    await next.pair(radio)
    expect(next.ride.drive.needsReconnect).toBe(false)
    next.send()({ powerW: 150 })
    next.ride.resume()
    next.pedal(3)
    expect(next.ride.running).toBe(true)
    expect(activate).not.toHaveBeenCalled()
    expect(next.ride.drive.uncertainTargets).toStrictEqual(earlier(150))
    await next.control()
    expect(activate).toHaveBeenCalledOnce()
    expect(next.ride.drive.uncertainTargets).toEqual([])
    options().onReset?.()
    next.ride.releaseControl()
    await settle()
    expect(next.ride.drive.handback).toBe('reset')
    expect(note()).toBeUndefined()

    await next.ride.checkpoint()
    const last = page(journal)
    await last.reopen(id)
    expect(last.ride.drive.uncertainTargets).toEqual([])
    expect(last.ride.drive.error).toBeUndefined()
  })

  it('is not settled by Reset alone or by a failed attempt', async () => {
    const { id } = await page(journal).controlled(unproven)
    const next = page(journal)
    await next.reopen(id)
    const { radio } = trainer(unproven)
    await next.pair({
      ...radio,
      activate: async ({ onReset }) => {
        onReset?.()
        throw new PowerControlError('failed', { handback: 'reset' })
      },
    })
    next.send()({ powerW: 150 })
    next.ride.resume()
    await next.control()
    expect(next.ride.drive.handback).toBe('reset')
    expect(next.ride.drive.uncertainTargets).toStrictEqual(earlier(150))
    expect(storage.values.get(key(id))).toBe('150')
  })

  it('outlasts radio losses and a trainer without power control', async () => {
    const { id } = await page(journal).controlled(unproven)
    const next = page(journal)
    await next.reopen(id)
    for (const radio of [undefined, trainer(unproven).radio, undefined]) {
      await next.pair(radio)
      expect(next.ride.drive.uncertainTargets).toStrictEqual(earlier(150))
      next.lose()
      expect(next.ride.drive.uncertainTargets).toStrictEqual(earlier(150))
    }
    expect(storage.values.get(key(id))).toBe('150')
  })

  it('keeps an open return without known watts across new links without requiring them to reconnect', async () => {
    const { id } = await page(journal).controlled({ handback: 'unconfirmed' })
    expect(storage.values.get(key(id))).toBe('open')
    const next = page(journal)
    await next.reopen(id)
    expect(next.ride.drive.uncertainTargets).toEqual([])
    expect(next.ride.drive.earlierWarning).toBe(neutral)
    await next.pair() // CPS could be any trainer.
    expect(next.ride.drive.earlierWarning).toBe(neutral)
    next.lose()
    await next.pair(trainer(unproven).radio)
    expect(next.ride.drive.error).toBeUndefined()
    expect(next.ride.drive.needsReconnect).toBe(false)
    expect(next.ride.drive.earlierWarning).toBe(neutral)
    expect(note()).toBe('open')
  })

  it('never blocks a link that was there before the ride was resumed', async () => {
    const { id } = await page(journal).controlled({ handback: 'unconfirmed' })
    const next = page(journal)
    await next.pair(trainer(unproven).radio)
    await next.reopen(id)
    expect(next.ride.drive.needsReconnect).toBe(false)
    expect(next.ride.drive.error).toBeUndefined()
  })
})

describe('no warning without a finding', () => {
  it('notes nothing after a confirmed return', async () => {
    const { id } = await page(journal).controlled({ handback: 'reset' })
    expect(note()).toBeUndefined()
    const { ride, reopen } = page(journal)
    await reopen(id)
    expect(ride.drive.uncertainTargets).toEqual([])
    expect(ride.drive.error).toBeUndefined()
  })

  it('keeps the warnings of two different open rides separate', async () => {
    const { id: first } = await page(journal).controlled(unproven)
    const { id: second } = await page(journal).controlled({ handback: 'unconfirmed', uncertainW: 110 })
    const after = page(journal)
    await after.reopen(first)
    expect(after.ride.drive.uncertainTargets).toStrictEqual(earlier(150))
    await after.ride.discard()
    const last = page(journal)
    await last.reopen(second)
    expect(last.ride.drive.uncertainTargets).toStrictEqual(earlier(110))
    await last.ride.finish()
  })

  it('keeps an unfinished return across a reload even if the trainer is paired first', async () => {
    const first = page(journal)
    await first.pair(trainer(unproven).radio)
    first.ride.plan(plan)
    first.send()({ powerW: 150 })
    first.ride.start('trainer')
    await first.control()
    first.pedal(3)
    const id = first.ride.session!.session.id
    await first.ride.checkpoint()
    first.ride.releaseControl('clock-gap')
    expect(first.ride.drive.releasing).toBe(true)
    const tabCopy = tab()
    for (const [k, v] of storage.values) tabCopy.values.set(k, v)
    await settle()
    use(tabCopy)
    const next = page(journal)
    const rig = trainer({ handback: 'reset' })
    await next.pair(rig.radio)
    await next.reopen(id)
    expect(next.ride.drive.earlierWarning).toBe(neutral)
    expect(next.ride.drive.needsReconnect).toBe(false)
    expect(next.ride.drive.enabled).toBe(false)
    expect(rig.activate).not.toHaveBeenCalled()
    next.send()({ powerW: 150 })
    next.ride.resume()
    next.pedal(3)
    await next.control()
    expect(rig.activate).toHaveBeenCalledOnce()
    expect(next.ride.drive.earlierWarning).toBeUndefined()
    next.ride.releaseControl()
    await settle()
    await next.ride.discard()
  })

  it('notes only a pending return until the result is known', async () => {
    const first = page(journal)
    const { radio } = trainer(unproven)
    await first.pair(radio)
    first.ride.plan(plan)
    first.send()({ powerW: 150 })
    first.ride.start('trainer')
    await first.control()
    first.pedal(2)
    expect(first.ride.drive.enabled).toBe(true)
    expect(note()).toBeUndefined()
    first.ride.releaseControl()
    expect(first.ride.drive.releasing).toBe(true)
    expect(note()).toBe('open')
    await settle()
    expect(note()).toBeDefined()
  })

  it.each(['finish', 'discard'] as const)('forgets it with the end of the ride (%s)', async (end) => {
    const { id } = await page(journal).controlled(unproven)
    const next = page(journal)
    await next.reopen(id)
    await next.ride[end]()
    expect(next.ride.session).toBeNull()
    expect(note()).toBeUndefined()
    // This page has no proof either, so it goes on saying so. The next ride does not inherit it.
    expect(next.ride.drive.uncertainTargets).toStrictEqual(earlier(150))
    next.ride.start('demo')
    expect(next.ride.session).not.toBeNull()
    expect(note()).toBeUndefined()
  })

  it('does not carry it over to another ride', async () => {
    const other = page(journal)
    use(tab()) // An abandoned ride of another tab.
    const { id: foreign } = await other.controlled({ handback: 'reset' })
    use(storage)
    const { id } = await page(journal).controlled(unproven)
    const next = page(journal)
    await next.reopen(foreign)
    expect(next.ride.drive.uncertainTargets).toEqual([])
    expect(storage.values.get(key(id))).toBe('150') // Its own ride is still open.
  })

  it.each(['trainer', 'demo'] as const)(
    'outlasts another ride that never began or was discarded (%s)',
    async (source) => {
      const { id } = await page(journal).controlled(unproven)
      const next = page(journal)
      await next.pair(trainer(unproven).radio)
      next.ride.start(source)
      expect(next.ride.drive.uncertainTargets).toEqual([])
      await next.ride.discard()
      expect(next.ride.session).toBeNull()
      expect(storage.values.get(key(id))).toBe('150')
      await next.reopen(id)
      expect(next.ride.drive.uncertainTargets).toStrictEqual(earlier(150))
    },
  )

  it('shows nothing in a new tab', async () => {
    const { id } = await page(journal).controlled(unproven)
    use(tab())
    const { ride, reopen } = page(journal)
    await reopen(id)
    expect(ride.drive.uncertainTargets).toEqual([])
    expect(ride.drive.error).toBeUndefined()
  })

  it.each([
    '',
    '{',
    'null',
    '0',
    '-7',
    '150.5',
    '00150',
    '150 ',
    '32768',
    '999999',
    '1e2',
    '[]',
    '{"left":150}',
    'Open',
  ])('ignores the damaged note %s', async (text) => {
    const { id } = await page(journal).controlled(unproven)
    storage.values.set(key(id), text)
    const { ride, reopen } = page(journal)
    await reopen(id)
    expect(ride.drive.uncertainTargets).toEqual([])
    expect(ride.drive.error).toBeUndefined()
  })
})

describe('several rides or a conflict on one page', () => {
  it.each([
    { second: { handback: 'unconfirmed' }, noted: 'open' },
    { second: { handback: 'unconfirmed', uncertainW: 110 }, noted: '110' },
  ] as const)(
    'keeps the highest warning but leaves the note $noted as it is',
    async ({ second, noted }) => {
      const { id: a } = await page(journal).controlled(unproven)
      const { id: b } = await page(journal).controlled(second)
      const next = page(journal)
      await next.reopen(a)
      await next.ride.finish()
      await next.reopen(b)
      expect(next.ride.drive.uncertainTargets).toStrictEqual(earlier(150))
      expect(storage.values.get(key(b))).toBe(noted)
    },
  )

  it('names the trainer once when the ride is resumed after a conflict', async () => {
    const { ride, controlled, leave, reopen } = page(journal)
    const { id } = await controlled(unproven)
    await leave(id)
    expect(storage.values.get(key(id))).toBe('150')
    await reopen(id)
    expect(ride.drive.uncertainTargets).toStrictEqual([{ watts: 150, connected: true, latest: true }])
  })

  it('does not bring back a target that a Reset settled after the conflict', async () => {
    const { ride, controlled, leave, reopen } = page(journal)
    const { id, machine } = await controlled(unproven)
    await leave(id)
    machine.options().onReset?.()
    await reopen(id)
    expect(ride.drive.uncertainTargets).toEqual([])
  })

  it.each([
    { end: { handback: 'reset' }, noted: undefined },
    { end: unproven, noted: '150' },
  ] as const)('still notes an answer after leaving the conflict ($noted)', async ({ end, noted }) => {
    let answer!: () => void
    const { radio } = trainer(end, new Promise<void>((done) => (answer = done)))
    const { begin, leave } = page(journal)
    const id = await begin(radio)
    await leave(id)
    expect(storage.values.get(key(id))).toBe('open')
    answer()
    await settle()
    expect(storage.values.get(key(id))).toBe(noted)
  })

  it('keeps the note when a new link replaces the old one after a conflict', async () => {
    const { ride, pair, controlled, leave, lose, reopen } = page(journal)
    const { id } = await controlled({ handback: 'unconfirmed' })
    await leave(id)
    lose()
    await pair(trainer(unproven).radio)
    expect(storage.values.get(key(id))).toBe('open')
    await reopen(id)
    expect(ride.drive.earlierWarning).toBe(neutral)
    expect(ride.drive.needsReconnect).toBe(false)
  })

  it.each([
    { end: { handback: 'reset' }, noted: undefined },
    { end: unproven, noted: '150' },
    { end: { handback: 'unconfirmed' }, noted: 'open' },
  ] as const)('returns to the right ride even during another ride ($noted)', async ({ end, noted }) => {
    let answer!: () => void
    const machine = trainer(end, new Promise<void>((done) => (answer = done)))
    const { ride, begin, leave, reopen } = page(journal)
    const a = await begin(machine.radio)
    await leave(a)
    ride.start('demo')
    const b = ride.session!.session.id
    answer()
    await settle()
    expect(storage.values.get(key(a))).toBe(noted)
    expect(storage.values.has(key(b))).toBe(false)
    await ride.discard()
    await reopen(a)
    expect(ride.drive.uncertainTargets).toStrictEqual(
      noted === '150' ? [{ watts: 150, connected: true, latest: true }] : [],
    )
    expect(ride.drive.enabled).toBe(false)
  })

  it('updates the earlier ride for proof from the same trainer even after a demo', async () => {
    const { ride, controlled, leave, reopen } = page(journal)
    const { id, machine } = await controlled(unproven)
    await leave(id)
    ride.start('demo')
    await ride.discard()
    machine.options().onReset?.()
    expect(storage.values.has(key(id))).toBe(false)
    await reopen(id)
    expect(ride.drive.uncertainTargets).toEqual([])
  })

  it('does not duplicate a live trainer after an intervening ride', async () => {
    const { ride, controlled, leave, reopen } = page(journal)
    const { id } = await controlled(unproven)
    await leave(id)
    ride.start('demo')
    await ride.discard()
    await reopen(id)
    expect(ride.drive.uncertainTargets).toStrictEqual([{ watts: 150, connected: true, latest: true }])
  })

  it('keeps the numbers of two different trainers with their own rides', async () => {
    const first = page(journal)
    const { id: a, machine } = await first.controlled(unproven)
    await first.leave(a)
    first.lose()
    const { id: b } = await first.controlled({ handback: 'unconfirmed', uncertainW: 110 })
    expect(storage.values.get(key(b))).toBe('110')
    machine.options().onResidual?.(170)
    expect(storage.values.get(key(a))).toBe('170')
    expect(storage.values.get(key(b))).toBe('110')
    expect(first.ride.drive.uncertainW).toBe(170)
    machine.options().onReset?.()
    expect(storage.values.has(key(a))).toBe(false)
    expect(first.ride.drive.uncertainW).toBe(110)
    expect(storage.values.get(key(b))).toBe('110')
  })

  it.each([90, 150, 175])(
    'keeps one warning for an unacknowledged %i W target on the same trainer in another ride',
    async (uncertainW) => {
      const first = page(journal)
      const { id: a, machine } = await first.controlled(unproven)
      await first.leave(a)
      first.lose()
      await first.pair({
        ...machine.radio,
        activate: async () => {
          throw new PowerControlError('disconnected', { handback: 'unconfirmed', uncertainW })
        },
      })
      first.ride.plan(plan)
      first.send()({ powerW: 150 })
      first.ride.start('trainer')
      const b = first.ride.session!.session.id
      await first.control()
      first.pedal(3)
      await first.ride.checkpoint()
      const highest = Math.max(150, uncertainW)
      expect(first.ride.drive.uncertainTargets).toHaveLength(1)
      expect(storage.values.get(key(b))).toBe(String(highest))
      expect(storage.values.get(key(a))).toBe(String(highest))
      const next = page(journal)
      await next.reopen(b)
      expect(next.ride.drive.uncertainTargets).toStrictEqual(earlier(highest))
      machine.options().onReset?.()
      expect(storage.values.has(key(a))).toBe(false)
      expect(storage.values.has(key(b))).toBe(false)
    },
  )

  it.each(['clean', 'later', 'during demo'] as const)(
    'listens for new residual power on the earlier recording after a reset (%s)',
    async (when) => {
      const first = page(journal)
      const { id: a, machine } = await first.controlled(
        when === 'clean' ? { handback: 'reset' } : unproven,
      )
      await first.leave(a)
      if (when !== 'clean') machine.options().onReset?.()
      if (when === 'during demo') first.ride.start('demo')
      expect(storage.values.has(key(a))).toBe(false)
      machine.options().onResidual?.(170)
      expect(storage.values.get(key(a))).toBe('170')
      if (when === 'during demo')
        expect(storage.values.has(key(first.ride.session!.session.id))).toBe(false)
      const next = page(journal)
      await next.reopen(a)
      expect(next.ride.drive.uncertainTargets).toStrictEqual(earlier(170))
    },
  )

  it('does not associate a failed authorization on the same trainer with a new ride', async () => {
    const first = page(journal)
    const { id, machine } = await first.controlled(unproven)
    await first.leave(id)
    first.lose()
    await first.pair({
      ...machine.radio,
      activate: async () => {
        throw new PowerControlError('needs-reconnect', { uncertainW: 150 })
      },
    })
    first.ride.plan(plan)
    first.send()({ powerW: 150 })
    first.ride.start('trainer')
    await first.control()
    expect(storage.values.get(key(id))).toBe('150')
    expect(storage.values.has(key(first.ride.session!.session.id))).toBe(false)
  })

  it('does not re-create a cleared note for a conflict recording removed via the dashboard', async () => {
    const first = page(journal)
    const { id, machine } = await first.controlled({ handback: 'reset' })
    await first.leave(id)
    first.ride.forgetReturn(id)
    machine.options().onResidual?.(170)
    expect(first.ride.drive.uncertainW).toBe(170)
    expect(storage.values.has(key(id))).toBe(false)
  })

  it('never restores a note after the associated ride was removed elsewhere', async () => {
    const { controlled, leave } = page(journal)
    const { id, machine } = await controlled(unproven)
    await leave(id)
    storage.removeItem(key(id))
    machine.options().onResidual?.(200)
    expect(storage.values.has(key(id))).toBe(false)
  })

  it.each([true, false])(
    'publishes a load reported while cancelling activation before a session exists (early: %s)',
    async (early) => {
      const { ride, pair, send, control, pedal } = page(journal)
      let options!: ActivationOptions
      let activationW: number | undefined
      const radio: PowerControl = {
        inspect: async () => ({ supported: true, range }),
        activate: (given) => {
          options = given
          return new Promise(() => {})
        },
        get activationW() {
          return activationW
        },
      }
      await pair(radio)
      ride.plan(plan)
      send()({ powerW: 150 })
      ride.start('trainer')
      pedal(2)
      await ride.checkpoint()
      const id = ride.session!.session.id
      await control()
      expect(ride.drive.starting).toBe(true)
      if (early) activationW = 280
      ride.releaseControl()
      if (!early) {
        expect(storage.values.get(key(id))).toBe('open')
        activationW = 280
        options.onActivationReturn?.()
      }
      expect(ride.drive.uncertainW).toBe(280)
      expect(storage.values.get(key(id))).toBe('280')
      const next = page(journal)
      await next.reopen(id)
      expect(next.ride.drive.uncertainW).toBe(280)
    },
  )

  it('does not hide the higher pending return behind the first trainer in one ride', async () => {
    const { ride, controlled, pair, pedal, control, lose } = page(journal)
    const { id } = await controlled({ handback: 'unconfirmed', uncertainW: 110 })
    lose()
    const second = trainer({ handback: 'reset' }, new Promise(() => {}))
    await pair(second.radio)
    ride.resume()
    pedal(2)
    await control()
    expect(ride.drive.view?.confirmed?.watts).toBe(150)
    ride.releaseControl()
    expect(ride.drive.releasing).toBe(true)
    expect(storage.values.get(key(id))).toBe('150')
  })

  it.each([false, true])(
    'remembers the return status before the answer, including a different trainer in the ride (%s)',
    async (two) => {
      const { ride, controlled, pair, pedal, control, lose, begin } = page(journal)
      const second = trainer({ handback: 'reset' }, new Promise(() => {}))
      let id: string
      if (two) {
        id = (await controlled({ handback: 'unconfirmed', uncertainW: 110 })).id
        lose()
        await pair(second.radio)
        ride.resume()
        pedal(2)
        await control()
      } else id = await begin(second.radio)
      ride.releaseControl()
      Object.assign(second.session.status, { phase: 'releasing', uncertainW: 280 })
      second.options().onChange?.(second.session.status)
      expect(ride.drive.uncertainTargets.map((it) => it.watts)).toEqual(two ? [280, 110] : [280])
      expect(storage.values.get(key(id))).toBe('280')
      const next = page(journal)
      await next.reopen(id)
      expect(next.ride.drive.uncertainW).toBe(280)
    },
  )

  it('distinguishes an open release from a reconnect of the same trainer', async () => {
    const { ride, controlled, leave, reopen, pair, lose } = page(journal)
    const { id, machine } = await controlled({ handback: 'unconfirmed' })
    await leave(id)
    lose()
    await pair({ ...trainer({ handback: 'reset' }).radio, trainer: machine.radio.trainer })
    await reopen(id)
    expect(ride.drive.needsReconnect).toBe(false)
    expect(ride.drive.earlierWarning).toBe(neutral)
    expect(storage.values.get(key(id))).toBe('open')
    machine.options().onReset?.()
    expect(ride.drive.earlierWarning).toBeUndefined()
    expect(storage.values.has(key(id))).toBe(false)
  })

  it('keeps an unrelated open recording after confirming a new target for this one', async () => {
    const { id } = await page(journal).controlled(unproven)
    const other = page(journal)
    await other.reopen(id)
    await other.leave(id)
    const next = trainer({ handback: 'reset' })
    const b = await other.begin(next.radio)
    expect(other.ride.drive.uncertainTargets).toStrictEqual(earlier(150))
    expect(storage.values.has(key(b))).toBe(false)
    expect(storage.values.get(key(id))).toBe('150')
    other.ride.releaseControl()
    await settle()
    await other.ride.finish()
    await other.reopen(id)
    expect(other.ride.drive.uncertainTargets).toStrictEqual(earlier(150))
  })

  it('clears only the old, known trainer after switching rides and confirming a new target', async () => {
    const first = page(journal)
    const { id, machine } = await first.controlled(unproven)
    await first.leave(id)
    first.lose()
    const same = trainer({ handback: 'reset' })
    const b = await first.begin({ ...same.radio, trainer: machine.radio.trainer })
    expect(first.ride.drive.uncertainTargets).toHaveLength(0)
    expect(storage.values.has(key(id))).toBe(false)
    expect(storage.values.has(key(b))).toBe(false)
  })

  it('notes a return that began by itself just before the page goes', async () => {
    const { ride, begin, send, skip } = page(journal)
    const id = await begin(trainer(unproven, new Promise(() => {})).radio)
    for (let i = 0; i < 400 && ride.drive.enabled; i++) {
      skip(100)
      send()({ powerW: 20 })
    }
    expect(ride.drive.releasing).toBe(true)
    ride.releaseControl('clock-gap') // What `pagehide` does.
    expect(storage.values.get(key(id))).toBe('open')
  })
})

describe('limits of the note', () => {
  it.each(['access', 'calls'])('rides on with blocked storage (%s)', async (blocked) => {
    const fail = () => {
      throw new DOMException('Blocked', 'SecurityError')
    }
    if (blocked === 'calls') use({ getItem: fail, setItem: fail, removeItem: fail })
    else vi.stubGlobal('window', Object.defineProperty({}, 'sessionStorage', { get: fail }))
    const first = page(journal)
    const { id } = await first.controlled(unproven)
    expect(first.ride.drive.uncertainW).toBe(150)
    expect(first.ride.warning).toBe('')
    const { ride, reopen } = page(journal)
    await reopen(id)
    expect(ride.drive.uncertainTargets).toEqual([])
    expect(await ride.finish()).toBeDefined()
  })

  it('holds only the ride and the watts, and stays out of the journal and a backup', async () => {
    const { ride, controlled } = page(journal)
    const { id } = await controlled(unproven)
    expect([...storage.values.keys()].sort()).toEqual(['strom.recording', key(id)])
    expect(note()).toBe('150')
    const open = JSON.stringify(await journal.load(id))
    await ride.finish() // Only finished rides are part of a backup.
    const { blob } = await exportArchive(journal)
    const backup = new Response(blob.stream().pipeThrough(new DecompressionStream('gzip')))
    const saved = [open, JSON.stringify(await journal.load(id)), await backup.text()]
    for (const text of saved) {
      expect(text).toContain(id)
      expect(text).not.toMatch(/strom\.return|uncertain|handback|leftover/i)
    }
  })

  it('writes on a change only, not with every reading', async () => {
    const first = page(journal)
    await first.controlled(unproven)
    const writes = () =>
      [...storage.setItem.mock.calls, ...storage.removeItem.mock.calls].filter(([key]) =>
        key.startsWith('strom.return.'),
      ).length
    const before = writes()
    first.pedal(30)
    expect(writes()).toBe(before)
  })
})
