import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PowerControl, PowerRange, SensorReading } from '../sensors'
import { defaults } from '../training/profile'
import { Workout } from '../training/session'
import { guidedPacing, type Plan } from '../workout'
import { Hud } from './Hud'
import { adjustWatts, stepKey, trainerArrow } from './wattAdjust'

vi.mock('./Map', () => ({ MiniMap: () => null, RideLocation: () => null }))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

// Invented numbers for the tests, no training advice.
const fine: PowerRange = { minW: 0, maxW: 1000, stepW: 1 }
const main: Plan = { main: { goal: { kind: 'power', watts: 120 } } }
const settle = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve()
}

async function controlled(plan = main, { range = fine, cap = 150 } = {}) {
  let notify!: (data: SensorReading) => void
  const journal = { append: async () => ({ revision: 1 }) }
  const ride = new Workout(journal as never, { ...defaults }, () => 0)
  const powerControl: PowerControl = {
    inspect: async () => ({ supported: true, range }),
    activate: async ({ targetW }) => ({
      range,
      status: { phase: 'active', confirmedW: targetW },
      release: async () => 'reset',
      setTargetPower: async (targetW) => ({ result: 'confirmed', targetW }),
    }),
  }
  await ride.pair('trainer', async (data) => {
    notify = data
    return { name: 'Test', protocol: 'FTMS', disconnect: async () => {}, powerControl }
  })
  ride.plan(plan)
  notify({ powerW: 110, heartRateBpm: 120 })
  ride.start('trainer')
  await ride.drive.inspect()
  const { section, goal } = ride.drive.view!
  const shown = goal.kind === 'power' ? goal.watts : goal.kind === 'pulse' ? goal.startWatts : 0
  expect(ride.takeControl(new Event('click'), section, cap, shown)).toBeUndefined()
  await settle()
  return ride
}

function markup(ride: Workout, View = Hud) {
  const noop = () => {}
  return renderToStaticMarkup(
    createElement(View, {
      ride,
      open: noop,
      pair: noop,
      camera: noop,
      lookBack: noop,
      toggleFullscreen: noop,
      fullscreen: false,
      ready: true,
      message: '',
    }),
  )
}
const plain = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
const button = (html: string, label: string) =>
  html.match(new RegExp('<button[^>]*aria-label="' + label + '"[^>]*>'))?.[0]

describe('beside the pause button', () => {
  it('offers one watt less and more while the trainer follows the main part', async () => {
    const html = markup(await controlled())
    expect(button(html, '1 Watt weniger')).not.toContain('disabled')
    expect(button(html, '1 Watt mehr')).not.toContain('disabled')
    expect(plain(html)).not.toContain('120 W Rolle 120 W')
    expect(html).toContain('title="Von der Rolle bestätigt">120 W</b>')
    expect(html).toContain('aria-label="Pause"')
    expect(html).not.toMatch(/Demo-Watt|10 Watt/)
  })

  it('shows the wish and the confirmed target of a coarse trainer side by side', async () => {
    const ride = await controlled(main, { range: { minW: 5, maxW: 600, stepW: 5 }, cap: 150 })
    adjustWatts(ride, 1)
    await settle()
    const html = markup(ride)
    expect(plain(html)).toContain('121 W Rolle 120 W')
    expect(plain(html)).not.toContain('Soll 120 W')
    expect(html).toContain('class="target-state">Rolle <b>120 W</b>')
  })

  it('names the reason at the limit and leaves the target alone', async () => {
    const ride = await controlled(main, { cap: 120 })
    const more = button(markup(ride), '1 Watt mehr')
    expect(more).toContain('disabled')
    expect(more).toContain('title="Deine Obergrenze: 120 W"')
    expect(adjustWatts(ride, 1)).toBe('Deine Obergrenze: 120 W')
    expect(ride.drive.view!.requested.watts).toBe(120)
    expect(adjustWatts(ride, -1)).toBeUndefined()
    expect(ride.drive.view!.requested.watts).toBe(119)
  })

  it('disappears with the control, in a pause, in the warm-up and in the demo', async () => {
    const off = await controlled()
    off.releaseControl()
    const paused = await controlled()
    paused.pause()
    const warmup = await controlled({
      ...main,
      warmup: { goal: { kind: 'power', watts: 90 }, seconds: 60 },
    })
    const demo = new Workout(undefined, defaults, () => 0)
    demo.start('demo')
    for (const ride of [off, paused, warmup, demo]) {
      const before = JSON.stringify(ride.drive.snapshot())
      expect(markup(ride)).not.toContain('1 Watt')
      expect(adjustWatts(ride, 1)).toBeUndefined()
      expect(JSON.stringify(ride.drive.snapshot())).toBe(before)
    }
    expect(demo.demoPower).toBe(130)
    expect(markup(demo)).toContain('10 Watt mehr')
  })

  it('speaks English as well', async () => {
    vi.stubGlobal('localStorage', { getItem: (key: string) => (key === 'strom-sprache' ? 'en' : null) })
    vi.resetModules()
    const { Hud: English } = await import('./Hud')
    const html = markup(await controlled(main, { cap: 120 }), English)
    expect(plain(html)).not.toContain('120 W Trainer 120 W')
    expect(html).toContain('title="Confirmed by the trainer">120 W</b>')
    expect(button(html, '1 watt less')).toContain('title="1 watt less (−)"')
    expect(button(html, '1 watt more')).toContain('title="Your upper limit: 120 W"')
  })
})

describe('keys', () => {
  it('shifts one step per press, keeping the pulse goal and respecting control off', async () => {
    const ride = await controlled({
      main: { goal: { kind: 'pulse', min: 115, max: 125, startWatts: 85, pacing: guidedPacing } },
    })
    for (const [key, watts] of [
      ['ArrowLeft', 80],
      ['ArrowRight', 85],
      ['ArrowUp', 90],
      ['ArrowDown', 85],
    ] as const) {
      expect(trainerArrow(ride, { key, repeat: false })).toContain('Puls')
      await settle()
      expect(trainerArrow(ride, { key, repeat: true })).toBeUndefined()
      expect(ride.drive.view!.confirmed?.watts).toBe(watts)
      expect(ride.drive.view!.goal).toMatchObject({ kind: 'pulse', min: 115, max: 125 })
    }
    ride.releaseControl()
    await settle()
    expect(trainerArrow(ride, { key: 'ArrowLeft', repeat: false })).toContain('Regelung aus')
    expect(trainerArrow(ride, { key: 'ArrowRight', repeat: false })).toContain('Training (T)')
    expect(ride.drive.enabled).toBe(false)
    expect(markup(ride)).toContain('Regelung aus · T')
    expect(trainerArrow(ride, { key: 't', repeat: false })).toBeUndefined()
  })

  it('shifts a fixed target, leaving pauses and demo keys alone', async () => {
    const fixed = await controlled()
    const up = { key: 'ArrowUp', repeat: false }
    expect(trainerArrow(fixed, up)).toContain('125 W')
    expect(fixed.drive.view!.requested.watts).toBe(125)
    fixed.pause()
    expect(trainerArrow(fixed, up)).toBeUndefined()
    const demo = new Workout(undefined, defaults, () => 0)
    demo.start('demo')
    expect(trainerArrow(demo, up)).toBeUndefined()
  })

  const none = { ctrlKey: false, metaKey: false, altKey: false, repeat: false }
  it.each([
    ['German plus', '+', 'BracketRight', 1],
    ['English plus', '+', 'Equal', 1],
    ['English plus without Shift', '=', 'Equal', 1],
    ['number pad plus', '+', 'NumpadAdd', 1],
    ['German minus', '-', 'Slash', -1],
    ['English minus', '-', 'Minus', -1],
    ['number pad minus', '-', 'NumpadSubtract', -1],
    ['German equals sign', '=', 'Digit0', undefined],
    ['underscore', '_', 'Minus', undefined],
    ['arrow', 'ArrowUp', 'ArrowUp', undefined],
  ])('reads the %s', (_, key, code, step) => {
    expect(stepKey({ ...none, key, code })).toBe(step)
  })

  it('leaves the browser zoom and a held key alone', () => {
    for (const pressed of ['ctrlKey', 'metaKey', 'altKey', 'repeat'])
      for (const key of ['+', '-'])
        expect(stepKey({ ...none, key, code: '', [pressed]: true }), pressed).toBeUndefined()
  })
})
