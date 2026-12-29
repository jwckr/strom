import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { PowerControl, SensorConnection } from '../sensors'
import { PowerControlError } from '../sensors'
import { defaults } from '../training/profile'
import { Workout } from '../training/session'
import { DriveSafety, PowerPanel } from './PowerPanel'
import { ProgramStart } from './ProgramStart'

// The alert waits for its host in the page. Without a DOM, it gets one here and renders in place.
vi.mock('react', async (original) => ({
  ...(await original<object>()),
  useState: (initial: unknown) => [
    typeof initial === 'function' ? initial() : (initial ?? {}),
    () => {},
  ],
  useLayoutEffect: () => {},
}))
vi.mock('react-dom', async (original) => ({
  ...(await original<object>()),
  createPortal: (children: unknown) => children,
}))

const text = (ride: Workout) =>
  renderToStaticMarkup(createElement(DriveSafety, { ride, menuOpen: false }))
    .replace(/<\/?strong>/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** A paired trainer. Control ends with a radio loss that leaves the given watts behind. */
function trainer(name: string, uncertainW?: number) {
  const id = Symbol(name)
  let lost!: () => void
  const powerControl: PowerControl | undefined =
    uncertainW === undefined
      ? undefined
      : {
          trainer: id,
          inspect: async () => ({ supported: true, range: { minW: 5, maxW: 1000, stepW: 5 } }),
          activate: async () => {
            throw new PowerControlError('disconnected', { handback: 'unconfirmed', uncertainW })
          },
        }
  const pair = (ride: Workout) =>
    ride.pair('trainer', async (_, onLost): Promise<SensorConnection> => {
      lost = onLost
      return { name, protocol: 'Test', disconnect: async () => {}, powerControl }
    })
  return { pair, lose: () => lost() }
}

it('words the warning by what is known about the connected trainer, across several losses', async () => {
  const ride = new Workout(undefined, defaults, () => 0)
  const a = trainer('A', 150)
  const b = trainer('B')
  const c = trainer('C', 100)
  const main = { goal: { kind: 'power' as const, watts: 150 } }
  const rest = 'kann noch auf 150 W stehen. Prüfe den Widerstand.'

  await a.pair(ride)
  await ride.drive.inspect()
  ride.drive.prepare({ main })
  ride.drive.measure({ atMs: 0, activeSeconds: 0, connected: true, riding: true, powerW: 120 })
  expect(ride.drive.activate(new Event('click'), ride.drive.view!.section, 200, 0)).toBeUndefined()
  await vi.waitFor(() => expect(ride.drive.uncertainW).toBe(150))
  a.lose()
  expect(text(ride)).toBe(
    'Rolle getrennt. 150 W könnten noch anliegen. Widerstand prüfen und Rolle neu verbinden.',
  )

  for (let i = 0; i < 2; i++) {
    expect(await b.pair(ride)).toBe(true)
    expect(text(ride)).toBe('Eine zuvor gesteuerte Rolle ' + rest)
    b.lose()
    expect(text(ride)).toBe('Eine zuvor gesteuerte Rolle ' + rest)
  }
  await c.pair(ride)
  expect(text(ride)).toBe('Eine andere Rolle ' + rest)
  c.lose()
  await a.pair(ride)
  expect(text(ride)).toBe('Die Rolle ' + rest)
  a.lose()
  expect(text(ride)).toBe('Die Rolle ' + rest)
})

it('keeps the current return visible alongside a previous trainer’s warning', () => {
  const ride = new Workout(undefined, defaults, () => 0)
  vi.spyOn(ride.drive, 'releasing', 'get').mockReturnValue(true)
  const target = { watts: 110, latest: false, connected: false }
  const targets = vi.spyOn(ride.drive, 'uncertainTargets', 'get').mockReturnValue([target])
  expect(text(ride)).toContain('Eine andere Rolle kann noch auf 110 W stehen.')
  expect(text(ride)).toContain('Warte auf die Rolle')
  targets.mockReturnValue([target, { watts: 275, latest: true, connected: true }])
  expect(text(ride)).toContain('Die Rolle kann noch auf 275 W stehen.')
  expect(text(ride)).not.toContain('Warte auf die Rolle')
})

it('explains a blocked link before either click, even after a clean return', async () => {
  const ride = new Workout(undefined, defaults, () => 0)
  const radio: PowerControl = {
    needsReconnect: true,
    inspect: async () => ({ supported: true, range: { minW: 0, maxW: 600, stepW: 5 } }),
    activate: vi.fn(),
    authorizeWorkout: vi.fn(),
  }
  await ride.pair('trainer', async () => ({
    name: 'Test',
    protocol: 'FTMS',
    disconnect: async () => {},
    powerControl: radio,
  }))
  const plan = { main: { goal: { kind: 'power' as const, watts: 150 } } }
  ride.plan(plan, 200)
  ride.drive.prepare(plan)
  await ride.drive.inspect()
  ride.drive.handback = 'reset'
  const advice = 'Trenne und verbinde die Rolle neu.'
  expect(text(ride)).toBe(advice)
  const panel = renderToStaticMarkup(
    createElement(PowerPanel, {
      ride,
      view: ride.drive.view!,
      close: vi.fn(),
      locked: false,
    }),
  )
  expect(panel).toContain(advice)
  expect(panel).not.toContain('enable-drive')
  const start = renderToStaticMarkup(
    createElement(ProgramStart, {
      ride,
      start: { plan, ready: true, edit: vi.fn(), sensors: vi.fn() },
      done: vi.fn(),
      locked: false,
    }),
  )
  expect(start).toContain(advice)
  expect(start).toContain('Sensoren')
  expect(start).toMatch(/<button[^>]*disabled[^>]*>Freigeben/)
  expect(radio.activate).not.toHaveBeenCalled()
  expect(radio.authorizeWorkout).not.toHaveBeenCalled()
})
