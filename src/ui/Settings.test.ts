import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { defaults, type Profile } from '../training/profile'
import { Workout } from '../training/session'
import { circuits } from '../world/course'
import { Settings } from './Settings'

vi.stubGlobal('innerWidth', 1600)
vi.stubGlobal('innerHeight', 900)
const pulseTarget = { min: 121, max: 139 }

function rig(profile: Partial<Profile> = {}) {
  const ride = new Workout(undefined, { ...defaults, ...profile }, () => 0)
  const trainer = () => {
    ride.devices.trainer = { name: 'Test', protocol: 'FTMS', disconnect: async () => {} }
    ride.receive('trainer', { powerW: 130 })
    ride.start('trainer')
  }
  return { ride, trainer }
}
function zone(ride: Workout) {
  const html = renderToStaticMarkup(createElement(Settings, { ride, close: () => {}, stats: null }))
  const tag = (label: string) => html.match(new RegExp(`<[^>]*aria-label="${label}"[^>]*>`))?.[0] ?? ''
  const field = (label: string) => ({
    value: tag(label).match(/ value="(.*?)"/)?.[1],
    disabled: / disabled=/.test(tag(label)),
  })
  const toggle = tag('Zone 2 anzeigen')
  return {
    html,
    on: toggle.match(/aria-checked="(.*?)"/)?.[1],
    locked: / disabled=/.test(toggle),
    min: field('Untergrenze'),
    max: field('Obergrenze'),
  }
}

it('always offers the zone 2 switch and invents no limits, without any sensor', () => {
  for (const zoneGuide of [true, false]) {
    const view = zone(rig({ zoneGuide }).ride)
    expect(view).toMatchObject({
      on: String(zoneGuide),
      locked: false,
      min: { value: '', disabled: false },
      max: { value: '', disabled: false },
    })
    expect(view.html).toContain('<b>Zone 2 anzeigen</b>')
    expect(view.html).toContain('Trag deine eigenen Grenzen ein')
  }
})

it('shows saved limits before the ride and says what the switch does', () => {
  const { ride } = rig({ pulseTarget })
  expect(zone(ride)).toMatchObject({
    on: 'true',
    min: { value: '121', disabled: false },
    max: { value: '139', disabled: false },
  })
  expect(zone(ride).html).toContain('sobald dein Puls ankommt')
  ride.receive('heart', { heartRateBpm: 130 })
  expect(zone(ride).html).toContain('neben deinem Puls')
  ride.updateProfile({ zoneGuide: false })
  expect(zone(ride)).toMatchObject({ on: 'false', min: { value: '121' } })
  expect(zone(ride).html).toContain('Beim Fahren ausgeblendet')
  expect(ride.profile.pulseTarget).toEqual(pulseTarget)
})

it('locks the limits during a ride but keeps the switch usable', () => {
  const { ride, trainer } = rig({ pulseTarget })
  trainer()
  expect(ride.session).toBeTruthy()
  expect(zone(ride)).toMatchObject({
    on: 'true',
    locked: false,
    min: { value: '121', disabled: true },
    max: { value: '139', disabled: true },
  })
})

it('explains a ride without limits and a demo instead of promising a zone', () => {
  const without = rig()
  without.trainer()
  expect(zone(without.ride)).toMatchObject({ min: { value: '', disabled: true }, locked: false })
  expect(zone(without.ride).html).toContain('Diese Fahrt läuft ohne Pulsgrenzen')

  const demo = rig({ pulseTarget }).ride
  demo.receive('heart', { heartRateBpm: 130 })
  demo.start('demo')
  expect(zone(demo)).toMatchObject({ min: { value: '121', disabled: true } })
  expect(zone(demo).html).toContain('In der Probefahrt gibt es keine Zone 2')
})

type Props = Record<string, any>
/** The first element in a rendered tree that fits. */
function find(
  node: ReactNode,
  fits: (e: ReactElement<Props>) => boolean,
): ReactElement<Props> | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = find(child, fits)
      if (found) return found
    }
  } else if (isValidElement<Props>(node)) return fits(node) ? node : find(node.props.children, fits)
}
/** Types into the fields one after the other, one per render, and returns the page after the last one. */
function typing(ride: Workout, ...entries: [label: string, value: string][]) {
  let page: ReactNode
  let closed = 0
  const left = [...entries]
  const input = (label: string) =>
    find(page, (e) => e.type === 'input' && e.props['aria-label'] === label)!.props
  function Probe() {
    page = Settings({ ride, close: () => closed++, stats: null })
    const [label, value] = left.shift() ?? []
    if (label) input(label).onChange({ target: { value } })
    return null
  }
  renderToStaticMarkup(createElement(Probe))
  return {
    km: input('Distanzziel').value,
    button: find(page, (e) => e.props.type === 'submit')!.props.children,
    /** Whether the page was saved or left as it is, and then closed. */
    submit() {
      find(page, (e) => e.type === 'form')!.props.onSubmit({ preventDefault() {} })
      return closed === 1
    },
  }
}
const lapKm = circuits.city.length / 1000

it('shows a lap goal in short form and leaves it alone', () => {
  const { ride } = rig({ targetKm: lapKm })
  const page = typing(ride)
  expect(page).toMatchObject({ km: '9.1', button: 'Fertig' })
  expect(page.submit()).toBe(true)
  expect(ride.profile.targetKm).toBe(lapKm)
})

it('keeps the exact lap goal when other values are saved', () => {
  const { ride } = rig({ targetKm: lapKm })
  const page = typing(ride, ['Zeitziel', '45'])
  expect(page).toMatchObject({ km: '9.1', button: 'Speichern' })
  expect(page.submit()).toBe(true)
  expect(ride.profile).toMatchObject({ targetMinutes: 45, targetKm: lapKm })
})

it('takes a typed distance literally and still checks its step', () => {
  const save = (...values: string[]) => {
    const { ride } = rig({ targetKm: lapKm })
    const page = typing(ride, ...values.map((v): [string, string] => ['Distanzziel', v]))
    return [page.km, page.submit(), ride.profile.targetKm]
  }
  expect(save('9', '9.1')).toEqual(['9.1', true, 9.1])
  expect(save('36.9')).toEqual(['36.9', true, 36.9])
  expect(save('0')).toEqual(['0', true, 0])
  expect(save('9.15')).toEqual(['9.15', false, lapKm])
  expect(save('')).toEqual(['', false, lapKm])
})

const outer = { 1: { min: 100, max: 115 }, 3: { min: 140, max: 154 } }
/** Presses buttons and types into fields one after the other, one per render. */
function using(ride: Workout, ...steps: (string | [label: string, value: string])[]) {
  let page: ReactNode
  let closed = 0
  const left = [...steps, '']
  const text = (e: ReactElement<Props>) => [e.props.children].flat().join('')
  const button = (name: string) =>
    find(page, (e) => e.type === 'button' && (text(e) === name || e.props['aria-label'] === name))
  const field = (label: string) =>
    find(page, (e) => e.type === 'input' && e.props['aria-label'] === label)?.props
  let html = ''
  function Probe() {
    const step = left.shift()
    page = Settings({ ride, close: () => closed++, stats: null })
    if (Array.isArray(step)) field(step[0])!.onChange({ target: { value: step[1] } })
    else if (step === 'Speichern')
      find(page, (e) => e.type === 'form')!.props.onSubmit({ preventDefault() {} })
    else if (step) button(step)!.props.onClick()
    return page
  }
  html = renderToStaticMarkup(createElement(Probe))
  const limits = (zone: number) =>
    ['Untergrenze', 'Obergrenze'].map((side) => field(`Zone ${zone}, ${side}`)?.value)
  return { html, field, button, limits, closed: () => closed === 1 }
}

it('opens all five zones on request, keeps zone 2 and saves each zone on its own', () => {
  const { ride } = rig({ pulseTarget })
  expect(using(ride).html).not.toContain('Zone 3')
  const open = using(ride, 'Alle Pulszonen')
  expect([1, 2, 3, 4, 5].map(open.limits)).toEqual([
    ['', ''],
    ['121', '139'],
    ['', ''],
    ['', ''],
    ['', ''],
  ])
  using(
    ride,
    'Alle Pulszonen',
    ['Zone 4, Untergrenze', '160'],
    ['Zone 4, Obergrenze', '172'],
    'Speichern',
  )
  expect(ride.profile).toMatchObject({ pulseTarget, pulseBands: { 4: { min: 160, max: 172 } } })
  expect(using(ride, 'Alle Pulszonen').limits(4)).toEqual(['160', '172'])
  using(ride, 'Alle Pulszonen', ['Zone 4, Untergrenze', ''], ['Zone 4, Obergrenze', ''], 'Speichern')
  expect(ride.profile.pulseBands).toBeUndefined()
  expect(ride.profile.pulseTarget).toEqual(pulseTarget)
})

it.each([
  ['Zone 3', '139', '150', 'Zone 3 muss über Zone 2 beginnen, also frühestens bei 140 bpm.', 2],
  ['Zone 1', '100', '121', 'Zone 2 muss über Zone 1 beginnen, also frühestens bei 122 bpm.', 2],
  ['Zone 5', '100', '110', 'Zone 5 muss über Zone 2 beginnen', 2],
  ['Zone 3', '150', '150', 'Die Obergrenze muss höher sein', 1],
  ['Zone 3', '150', '', 'Fülle beide Felder aus', 1],
  ['Zone 3', '150', '256', 'ganze Zahlen von 1 bis 255', 1],
  ['Zone 3', '150.5', '160', 'ganze Zahlen von 1 bis 255', 1],
])('refuses %s from %s to %s and says why', (zone, min, max, message, fields) => {
  const { ride } = rig({ pulseTarget })
  const page = using(
    ride,
    'Alle Pulszonen',
    [zone + ', Untergrenze', min],
    [zone + ', Obergrenze', max],
    'Speichern',
  )
  expect(page.html).toContain(message)
  expect(page.html.match(/aria-invalid="true"/g)).toHaveLength(fields)
  expect(page.closed()).toBe(false)
  expect(ride.profile).toMatchObject({ pulseTarget })
  expect(ride.profile.pulseBands).toBeUndefined()
})

it('only suggests zones on request, fills them after a confirmation and saves them last', () => {
  const { ride } = rig({ pulseTarget, pulseBands: { 3: outer[3] } })
  expect(using(ride, 'Alle Pulszonen').html).not.toMatch(/102–120|155–173/)
  const offer = using(ride, 'Alle Pulszonen', 'Vorschlag ansehen')
  expect(offer.html).toMatch(/Vorschlag<\/strong>.*Z1<\/b> 102–120.*Z4<\/b> 155–173.*Z5<\/b> 174–192/)
  expect(offer.html).toContain('Nur gerechnet')
  expect(offer.limits(1)).toEqual(['', ''])
  expect(using(ride, 'Alle Pulszonen', 'Vorschlag ansehen', 'Verwerfen').limits(1)).toEqual(['', ''])
  const steps = ['Alle Pulszonen', 'Vorschlag ansehen', 'In die Felder übernehmen']
  const filled = using(ride, ...steps)
  expect([1, 2, 3, 4, 5].map(filled.limits)).toEqual([
    ['102', '120'],
    ['121', '139'],
    ['140', '154'],
    ['155', '173'],
    ['174', '192'],
  ])
  expect(filled.html).toContain('sobald du sie speicherst')
  expect(ride.profile.pulseBands).toEqual({ 3: outer[3] })
  using(ride, ...steps, 'Speichern')
  expect(ride.profile.pulseBands).toMatchObject({ 1: { min: 102, max: 120 }, 5: { min: 174, max: 192 } })
  // Nothing is left to suggest once the rider has filled in the last zone.
  const full = rig({ pulseTarget, pulseBands: { ...outer, 4: { min: 160, max: 170 } } }).ride
  const last: [string, string][] = [
    ['Zone 5, Untergrenze', '171'],
    ['Zone 5, Obergrenze', '180'],
  ]
  const done = using(full, 'Alle Pulszonen', 'Vorschlag ansehen', ...last)
  expect(done.html).toContain('Du kannst Zonen leer lassen')
  expect(done.html).not.toContain('Vorschlag')
  // Without an own zone 2 there is nothing to calculate from.
  expect(using(rig().ride, 'Alle Pulszonen').button('Vorschlag ansehen')).toBeUndefined()
})

it('goes back to the other values, also when one of them is wrong, and keeps what was typed', () => {
  const { ride } = rig({ pulseTarget })
  const typed: [string, string][] = [
    ['Zone 3, Untergrenze', '140'],
    ['Zone 3, Obergrenze', '154'],
  ]
  const open = using(ride, 'Alle Pulszonen', ...typed)
  expect(open.field('Zeitziel')).toBeUndefined()
  expect(using(ride, 'Alle Pulszonen', ...typed, 'Zurück', 'Alle Pulszonen').limits(3)).toEqual([
    '140',
    '154',
  ])
  const wrong = using(ride, ['Zeitziel', '900'], 'Alle Pulszonen', ...typed, 'Speichern')
  expect(wrong.field('Zeitziel')).toMatchObject({ value: '900', 'aria-invalid': true })
  expect(ride.profile.pulseBands).toBeUndefined()
})

it('points out zones from two windows that do not fit together', () => {
  const { ride } = rig({ pulseTarget: { min: 121, max: 145 }, pulseBands: outer })
  expect(using(ride).html).toContain('Zone 3 muss über Zone 2 beginnen')
  expect(ride.profile.pulseBands).toEqual(outer)
})

it('only reads the zones during a ride', () => {
  const { ride, trainer } = rig({ pulseTarget, pulseBands: outer })
  trainer()
  const page = using(ride)
  expect(page.html).toMatch(
    /Deine Pulszonen<\/strong>.*Z1<\/b> 100–115.*Z2<\/b> 121–139.*Z3<\/b> 140–154/,
  )
  expect(page.field('Zone 1, Untergrenze')).toBeUndefined()
  expect(page.button('Alle Pulszonen')).toBeUndefined()
  expect(zone(ride)).toMatchObject({ locked: false, min: { value: '121', disabled: true } })
})
