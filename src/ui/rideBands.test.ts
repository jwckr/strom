import 'fake-indexeddb/auto'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Journal } from '../storage/journal'
import { defaults } from '../training/profile'
import { personalBands, pulseBandOrder, type PulseBand } from '../training/pulseBands'
import { rideTargets } from '../training/sectionTargets'
import { Workout } from '../training/session'
import { createSetup, parseSetup, selectBand } from './planSetup'

vi.mock('./Map', () => ({ MiniMap: () => null, RideLocation: () => null }))
const zones = {
  pulseTarget: { min: 120, max: 135 },
  pulseBands: {
    1: { min: 100, max: 117 },
    3: { min: 138, max: 150 },
    4: { min: 151, max: 165 },
    5: { min: 168, max: 185 },
  },
}
const higher = { pulseTarget: { min: 130, max: 145 }, pulseBands: { 1: { min: 110, max: 129 } } }
let store: Map<string, string>
beforeEach(() => {
  store = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})
async function link(ride: Workout) {
  await ride.pair('trainer', async () => ({ name: 'T', protocol: 'FTMS', disconnect: async () => {} }))
}
function choose(ride: Workout, band: PulseBand) {
  const bands = personalBands(ride.profile)
  const setup = selectBand(createSetup('pulse', bands), band, bands[band]!)
  const result = parseSetup(setup)
  if (!result.ok) throw Error(result.message)
  ride.plan(result.plan, result.limit, setup)
}
async function cockpit(ride: Workout) {
  const { Hud } = await import('./Hud')
  const noop = () => {}
  const props = { pair: noop, camera: noop, lookBack: noop, toggleFullscreen: noop, open: noop }
  return renderToStaticMarkup(
    createElement(Hud, { ...props, ride, fullscreen: false, ready: true, message: '' }),
  )
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
}
async function ridden(band: PulseBand, journal: Journal) {
  let at = 0
  const ride = new Workout(journal, { ...defaults, ...zones }, () => at)
  await link(ride)
  choose(ride, band)
  const { min } = personalBands(ride.profile)[band]!
  const packet = () => {
    at += 1000
    ride.receive('heart', { heartRateBpm: min + 1 })
    ride.receive('trainer', { powerW: 80 })
  }
  packet()
  ride.start('trainer')
  for (let i = 0; i < 5; i++) packet()
  ride.changeGoal({ type: 'next', at: ride.drive.view!.section })
  for (let i = 0; i < 20; i++) packet()
  return ride
}

it.each(pulseBandOrder)(
  'zone %i is ridden and reported with the bounds that were chosen',
  async (band) => {
    const ride = await ridden(band, new Journal('zones-' + crypto.randomUUID()))
    const target = { ...zones.pulseBands, 2: zones.pulseTarget }[band]
    expect(await cockpit(ride)).toContain(`Z${band} Pulsziel ${target.min}–${target.max} bpm Im Bereich`)
    const activity = (await ride.finish())!
    ride.updateProfile(higher)
    const report = rideTargets(activity)
    if (report.kind !== 'sections') throw Error(report.kind)
    expect(report.spans.map((s) => s.target)).toEqual([target])
    expect(report.time!.insideSeconds).toBe(report.time!.measuredSeconds)
  },
)

it('a resumed ride keeps its own zones until the end', async () => {
  const journal = new Journal('zones-' + crypto.randomUUID())
  const before = await ridden(2, journal)
  expect(await cockpit(before)).toContain('121 bpm Z2 Pulsziel 120–135 bpm Im Bereich')
  before.pause()
  await before.checkpoint()
  const { id } = before.session!.session
  const after = new Workout(journal, { ...defaults, ...zones }, () => 0)
  after.updateProfile(higher)
  after.recover(await journal.load(id))
  after.receive('heart', { heartRateBpm: 121 })
  expect(await cockpit(after)).toContain('121 bpm Z2 Pulsziel 120–135 bpm Im Bereich')
  const complete = await after.finish()
  expect(complete?.entry.status).toBe('saved')
  expect(complete?.entry).not.toHaveProperty('openBands')
  expect(after.profile.pulseTarget).toEqual(higher.pulseTarget)
})

it('English names the same zone and bounds in the cockpit', async () => {
  store.set('strom-sprache', 'en')
  vi.resetModules()
  const ride = await ridden(2, new Journal('zones-' + crypto.randomUUID()))
  expect(await cockpit(ride)).toContain('Z2 Heart rate goal 120–135 bpm In range')
})
