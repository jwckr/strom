import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RideFrame } from '../ride'
import type { Activity } from '../storage/journal'
import { storeWorkout, type Section } from '../workout'
import { rig, watts, zone } from '../workout/testing'
import { WorkoutReport } from './WorkoutReport'

vi.stubGlobal('innerWidth', 1600)
vi.stubGlobal('innerHeight', 900)

// Entirely synthetic numbers, no training advice.
const sections: Section[] = [
  { phase: 'warmup', goal: watts(80), begunBy: 'plan', from: 0, to: 60 },
  { phase: 'main', goal: zone, begunBy: 'rider', from: 60, to: 120.5 },
  { phase: 'main', goal: { ...zone, min: 126, max: 136 }, begunBy: 'change', from: 120.5 },
]
const workout = {
  version: 2,
  sections,
  requests: [],
  clock: 180,
  ceilingWatts: null,
  heldWatts: null,
}
function markup(
  entry: object = {},
  recorded: (second: number) => object = () => ({}),
  Page = WorkoutReport,
) {
  const samples = Array.from(
    { length: 180 },
    (_, i) =>
      ({
        seconds: i + 1,
        powerW: 101,
        heartRateBpm: i < 60 ? undefined : 125,
        ...recorded(i),
      }) as RideFrame,
  )
  const state = { frame: { seconds: 180 }, samples: [] }
  const startedAt = Date.UTC(2026, 0, 2, 12)
  const activity = {
    entry: { source: 'trainer', status: 'saved', route: 'long', startedAt, workout, state, ...entry },
    samples,
  } as unknown as Activity
  return renderToStaticMarkup(createElement(Page, { activity, close: () => {} }))
}

/** What is on the page before anything is opened. */
const closed = (html: string) =>
  html
    .replace(/<dl class="workout-details" hidden="">.*?<\/dl>/g, '')
    .replace(/<details>.*?<\/details>/g, '')

it('shows each target beside its own measurement', () => {
  const html = markup()
  expect(html).toContain('/scenes/kaiserswerth.webp')
  const [warmup, first, second] = html.split('<li class="workout-row').slice(1)
  expect(warmup).toContain('80 W')
  expect(warmup).toContain('101<small> W')
  expect(warmup).toContain('21 W über Soll')
  expect(warmup).not.toContain('bpm')
  expect(first).toContain('120–130 bpm')
  expect(first).toContain('<b>01:00</b> im Bereich')
  expect(first).toContain('<dt>Am Wechsel</dt><dd>0,5 s nicht zugeordnet</dd>')
  expect(second).toContain('126–136 bpm')
  expect(second).toContain('<dt>Angepasst</dt><dd>vorher 120–130 bpm</dd>')
  expect(second).toContain('<b>00:59</b> darunter')
  expect(html).toContain('<dd>01:00 <small>von 01:59</small></dd>')
})

it('keeps the details of the times closed until asked for', () => {
  const planned: Section[] = [
    { phase: 'main', goal: watts(90), begunBy: 'plan', from: 0, to: 120.4, seconds: 600 },
    { phase: 'main', goal: watts(95), begunBy: 'change', from: 120.4 },
  ]
  const html = markup({ workout: { ...workout, sections: planned } })
  const [first] = html.split('<li class="workout-row').slice(1)
  expect(first).toContain('<dt>Geplant</dt><dd>10:00, dann angepasst</dd>')
  expect(first).toMatch(/<button type="button"[^>]*aria-label="Details ab 00:00" aria-expanded="false"/)
  expect(html).toContain('<summary>Zu den Werten</summary>')
  const visible = closed(html)
  expect(visible).toContain('Dauer </span>02:00</span>')
  expect(visible).toContain('>Angepasst<')
  expect(visible).not.toMatch(/nicht zugeordnet|dann angepasst|vorher|Messsekunde|10:00/)
})

it('does not make a main part adjusted twice look aborted', () => {
  const goals: Section[] = [
    { phase: 'main', goal: watts(100), begunBy: 'plan', from: 0, to: 60, seconds: 180 },
    { phase: 'main', goal: watts(105), begunBy: 'change', from: 60, to: 120, seconds: 120 },
    { phase: 'main', goal: watts(110), begunBy: 'change', from: 120, seconds: 60 },
  ]
  const html = markup({ workout: { ...workout, sections: goals } })
  expect(closed(html).match(/Dauer <\/span>01:00<\/span>/g)).toHaveLength(3)
  expect(closed(html)).not.toMatch(/ von \d/)
  expect(html.match(/<dt>Geplant<\/dt><dd>[^<]*/g)).toEqual([
    '<dt>Geplant</dt><dd>03:00, dann angepasst',
    '<dt>Geplant</dt><dd>02:00, dann angepasst',
  ])
})

it('warns about missing measurements without opening anything', () => {
  const partly = closed(markup({}, (i) => (i >= 60 && i < 90 ? { heartRateBpm: undefined } : {})))
  expect(partly).toContain('Puls nur 00:30 gemessen')
  const none = closed(markup({}, () => ({ powerW: undefined, heartRateBpm: undefined })))
  expect(none.match(/Leistung fehlt/g)).toHaveLength(3)
  expect(none.match(/Puls fehlt/g)).toHaveLength(2)
  const pulseZone = { target: { min: 100, max: 128 }, measuredSeconds: 90, inZoneSeconds: 80 }
  const late: Section[] = [{ phase: 'main', goal: zone, begunBy: 'plan', from: 120 }]
  const before = { pulseZone, workout: { ...workout, sections: late } }
  expect(closed(markup(before))).toContain('Puls nur 01:30 gemessen')
  const rounded = { ...before, pulseZone: { ...pulseZone, measuredSeconds: 119.98 } }
  expect(closed(markup(rounded))).not.toContain('gemessen')
  const damaged = { ...before, pulseZone: { ...pulseZone, measuredSeconds: 121 } }
  expect(closed(markup(damaged))).toContain('Pulsziel nicht lesbar')
})

it('labels equal phases of several plans once each', () => {
  const again: Section[] = [
    { phase: 'main', goal: watts(90), begunBy: 'plan', from: 0, to: 60 },
    { phase: 'free', goal: { kind: 'free' }, begunBy: 'rider', from: 60, to: 90 },
    { phase: 'main', goal: watts(95), begunBy: 'rider', from: 90 },
  ]
  const html = markup({ workout: { ...workout, version: 3, sections: again } })
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id)
  expect(ids).toEqual(['workout-main', 'workout-free', 'workout-main-2'])
  const labels = [...html.matchAll(/aria-labelledby="([^"]+)"/g)].map(([, id]) => id)
  expect(labels).toEqual(ids)
  expect(html).toContain('Hauptteil <small>Training 1</small>')
  expect(html).toContain('Freies Fahren <small>nach Training 1</small>')
  expect(html).toContain('Hauptteil <small>Training 2</small>')
})

it('numbers no training if the only other plan was never ridden', () => {
  // Free from 0 to 20, a plan begun and left in the pause, free again, then a plan that was ridden.
  const only: Section[] = [
    { phase: 'free', goal: { kind: 'free' }, begunBy: 'rider', from: 20, to: 40 },
    { phase: 'main', goal: watts(95), begunBy: 'plan', from: 40 },
  ]
  const html = markup({ workout: { ...workout, version: 3, sections: only } })
  expect(html).toContain('Workout ab 00:20')
  expect(html).toContain('<dt>im Workout</dt>')
  expect(html).not.toMatch(/Training \d/)
})

it('shows the target from before the workout apart and without any watts', () => {
  const pulseZone = { target: { min: 100, max: 128 }, measuredSeconds: 120, inZoneSeconds: 110 }
  const late: Section[] = [{ phase: 'main', goal: zone, begunBy: 'plan', from: 120 }]
  const html = markup({ pulseZone, workout: { ...workout, sections: late } })
  const [earlier, section] = html.split('<li class="workout-row').slice(1)
  expect(html).toContain('Vor dem Workout</h2>')
  // As in every other row the label comes first, so time and target share a line on phones.
  expect(earlier).toContain('<span class="workout-label">Eigenes Ziel</span><strong>100–128 bpm')
  expect(earlier).toContain('01:50')
  expect(earlier.split('</li></ol></section>')[0]).not.toMatch(/Soll|Start mit|\d( |<small> )W\b/)
  expect(section).toContain('120–130 bpm')
  expect(html).toContain('<dd>02:50 <small>von 03:00</small></dd>')
  expect(html).toContain('Im Bereich vor dem Workout: 01:50.')
  expect(html).toContain('<dt>im Pulsbereich inkl. Vorlauf</dt>')
})

it('mentions the time before the workout only where it counts', () => {
  expect(markup()).toContain('im Pulsbereich</dt>')
  const pulseZone = { target: { min: 100, max: 128 }, measuredSeconds: 0, inZoneSeconds: 0 }
  const late: Section[] = [{ phase: 'main', goal: zone, begunBy: 'plan', from: 120 }]
  const html = markup({ pulseZone, workout: { ...workout, sections: late } })
  expect(html).toContain('Vor dem Workout</h2>')
  expect(html).toContain('<dt>im Pulsbereich</dt><dd>01:00 <small>von 01:00</small></dd>')
  expect(html).not.toContain('Im Bereich vor dem Workout')
})

it.each([
  ['Kein Workout gespeichert', { workout: undefined }],
  ['Probefahrt ohne Messwerte', { source: 'demo' }],
  ['Workout beschädigt', { workout: { ...workout, sections: [] } }],
  ['Workout passt nicht zur Fahrt', { workout: { ...workout, clock: 181 } }],
  ['Workout passt nicht zur Fahrt', { workoutRejected: true }],
])('explains instead of showing values: %s', (title, entry) => {
  const html = markup(entry)
  expect(html).toContain(title)
  expect(html).toContain('Zur Auswertung')
  expect(html).not.toContain('workout-row')
  expect(html).not.toMatch(/\d (W|bpm)\b/)
})

describe('a goal corrected by single watts', () => {
  afterEach(() => void vi.resetModules())
  /** The trainer only takes steps of 5 W, so two watts more never became a request. */
  function corrected(by = 2) {
    const r = rig({ main: { goal: watts(120) } })
    r.engage({ device: { minWatts: 30, maxWatts: 600, stepWatts: 5 } })
    r.ride(170)
    for (let i = 0; i < by; i++) r.send({ type: 'adjust', by: 1 })
    r.ride(10)
    expect(r.state.requests.map((request) => request.watts)).toEqual([120])
    return { workout: storeWorkout(r.state) }
  }

  it('is named as the last one, without a distance and without a mark', () => {
    const html = markup(corrected())
    const [row] = html.split('<li class="workout-row').slice(1)
    expect(row).toContain('<strong><small>zuletzt</small> 122 W</strong>')
    expect(row).toContain('101<small> W')
    expect(html).not.toMatch(
      /W (über|unter) Soll|im Soll|Strich = Soll|class="workout-lane"[^>]*><i[^>]*><\/i><b/,
    )
    expect(html).toContain('<b>Zuletzt</b> Ziel am Ende des Abschnitts.')
    expect(closed(html)).not.toContain('Ziel am Ende')
  })

  it('leaves an untouched goal and its comparison as they were', () => {
    const html = markup(corrected(0))
    expect(html).toContain('<strong>120 W</strong>')
    expect(html).toContain('19 W unter Soll')
    expect(html).toContain('Strich = Soll')
    expect(html).not.toMatch(/zuletzt/i)
  })

  it('says the same in English', async () => {
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: (key: string) => (key === 'strom-sprache' ? 'en' : null) })
    const { WorkoutReport: English } = await import('./WorkoutReport')
    vi.stubGlobal('localStorage', undefined)
    const html = markup(corrected(), undefined, English)
    expect(html).toContain('<strong><small>last</small> 122 W</strong>')
    expect(html).toContain('<b>Last</b> Goal at the end of the section.')
    expect(html).not.toMatch(/(above|below) Target|on target|Line = target|zuletzt/i)
    expect(markup(corrected(0), undefined, English)).toContain('19 W below target')
    const adjusted = markup({ workout: { ...workout, clock: 160 } }, undefined, English)
    expect(adjusted).toContain('previously 120–130 bpm')
    expect(adjusted).toContain('1 adjustment')
    expect(adjusted).toContain('Added from the plan</b> from 02:40')
    expect(adjusted).toContain('Workout saved until 02:40.')
    expect(adjusted).not.toMatch(/vorher|angepasst|>Ab | ab |02:40 \./)
    expect(adjusted).toContain('<span class="hidden">From </span>')
  })
})
