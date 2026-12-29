import 'fake-indexeddb/auto'
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { click } from '../ambience/cue'
import { Journal } from '../storage/journal'
import { Hud } from '../ui/Hud'
import { KilometreMark } from '../ui/KilometreMark'
import { RideMessages } from '../ui/RideMessages'
import { defaults, normalize, readProfile, type Profile } from './profile'
import { Workout } from './session'
import { rideSound } from './sound'

vi.mock('../ui/Map', () => ({ MiniMap: () => null, RideLocation: () => null }))
vi.mock('../ambience/recordings', () => ({ localSoundscape: async () => undefined }))
// The surroundings have their own tests. Here every started source is a click.
vi.mock('../ambience/mix', async (original) => ({
  ...(await original<typeof import('../ambience/mix')>()),
  createMix: () => () => {},
}))

const active = 14 * 60 + 50
let ms = 0
let clicks: number[] = []
/** What the audio output does. A click only counts where the rider could hear it. */
let output: { state: string; opening?: Promise<void> }
interface Fake {
  state: string
  closed: boolean
  onstatechange?: () => void
}
let contexts: Fake[] = []
const open = () => contexts.filter((ctx) => !ctx.closed).length

beforeEach(() => {
  ms = 0
  clicks = []
  contexts = []
  output = { state: 'running' }
  const epoch = 1_800_000_000_000
  vi.spyOn(Date, 'now').mockImplementation(() => epoch + ms)
  let storage: string | null = null
  vi.stubGlobal('localStorage', {
    getItem: () => storage,
    setItem: (_: string, value: string) => (storage = value),
  })
  const page = Object.assign(new EventTarget(), { hidden: false })
  class Context {
    state = output.state
    closed = false
    sampleRate = 48000
    outputLatency = 0.01
    constructor() {
      contexts.push(this)
    }
    get currentTime() {
      return ms / 1000
    }
    destination = {}
    createBuffer = () => ({ copyToChannel: () => {} })
    createGain = () => ({ gain: { value: 0 }, connect: (to: unknown) => to })
    createBufferSource = () => {
      let volume = 0
      return {
        connect(node: { gain: { value: number } }) {
          volume = node.gain.value
          return node
        },
        start: () => {
          if (this.closed || this.state !== 'running') throw Error('click without an output')
          clicks.push(volume)
        },
      }
    }
    close = async () => {
      this.closed = true
    }
    resume = async () => {}
  }
  class Loader {
    onmessage?: (event: { data: object }) => void
    constructor() {
      queueMicrotask(() => this.onmessage?.({ data: {} }))
    }
    terminate() {}
  }
  vi.stubGlobal('document', page)
  vi.stubGlobal('AudioContext', Context)
  vi.stubGlobal('Worker', Loader)
  vi.stubGlobal('window', Object.assign(new EventTarget(), { AudioContext: Context }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function rig(profile: Partial<Profile> = {}, journal = new Journal('mark-' + crypto.randomUUID())) {
  const ride = new Workout(journal, { ...defaults, ...profile }, () => ms)
  ride.devices.trainer = { name: 'Test', protocol: 'FTMS', disconnect: async () => {} }
  const stop = rideSound(ride)
  /** One second on the trainer, paced to pass 5000 m after 14:50 of active riding. */
  function second() {
    const behind = (5000 / active) * ride.frame.seconds - ride.frame.distanceM
    ride.receive('trainer', { powerW: Math.min(400, Math.max(20, 110 + 40 * behind)) })
    if (!ride.session) ride.start('trainer')
    ms += 1000
    ride.tick()
  }
  async function rideTo(metres: number) {
    second()
    // Let the sound engine load.
    await new Promise((done) => setTimeout(done))
    while (ride.frame.distanceM < metres) second()
  }
  function rest(seconds: number) {
    ride.pause()
    ms += seconds * 1000
    ride.receive('trainer', { powerW: 110 })
    ride.resume()
    expect(ride.running).toBe(true)
  }
  return { ride, journal, stop, second, rideTo, rest }
}
function hudProps(ride: Workout, message = '') {
  const noop = () => {}
  const actions = { open: noop, pair: noop, camera: noop, lookBack: noop, toggleFullscreen: noop }
  return { ...actions, ride, fullscreen: false, ready: true, message }
}
const hud = (ride: Workout, message = '') =>
  renderToStaticMarkup(createElement(Hud, hudProps(ride, message)))
/** Where React finds the mark among the messages of the cockpit. The same place and key keep the element on the page,
 * so that neither its animation starts over nor a screen reader announces it again. */
function slot(ride: Workout, message = '') {
  const find = (node: ReactNode, path: string): string | undefined => {
    if (Array.isArray(node)) {
      for (const [i, child] of node.entries()) {
        const found = find(child, path + '/' + i)
        if (found) return found
      }
    } else if (isValidElement(node)) {
      if (node.type === KilometreMark) return path + '#' + node.key
      return find((node as ReactElement<{ children?: ReactNode }>).props.children, path + '>')
    }
  }
  return find(RideMessages({ ride, message, lookBack: () => {} }), '')
}
const settle = () => new Promise((done) => setTimeout(done))
/** Ride up to a few metres before 5000 m, then on in display frames until the mark is crossed. */
async function crossInFrames({ ride, rideTo }: ReturnType<typeof rig>) {
  await rideTo(4993)
  ride.receive('trainer', { powerW: 110 })
  while (ride.frame.distanceM < 5000) {
    expect(clicks).toEqual([])
    ms += 16
    ride.tick()
  }
}
const words = (html: string) =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

it('announces 5000 m once after 14:50 of active riding, a rest not counted', async () => {
  const { ride, rideTo, rest, second } = rig()
  await rideTo(2000)
  rest(300)
  await rideTo(4990)
  expect(clicks).toEqual([])
  expect(hud(ride)).not.toContain('kilometre-mark')
  await rideTo(5000)
  expect(Math.abs(ride.frame.seconds - active)).toBeLessThanOrEqual(2)
  expect(ms / 1000 - ride.frame.seconds).toBeCloseTo(300)
  expect(clicks).toHaveLength(1)

  const html = hud(ride)
  const text = words(html)
  expect(text).toContain('5 km gefahren ' + ride.highlight!.subtitle)
  // The readings come first and stay complete, the message follows outside of them.
  expect(html.indexOf('kilometre-mark')).toBeGreaterThan(html.indexOf('</section>'))
  expect(text).toMatch(/Distanz 5,0\d? km.*Fahrzeit 00:14:\d\d/)
  expect(html).not.toContain('ride-cheer')

  for (let i = 0; i < 6; i++) second()
  expect(hud(ride)).not.toContain('kilometre-mark')
  expect(clicks).toHaveLength(1)
})

it('shows and sounds the mark in the very step that crosses it', async () => {
  const test = rig()
  const seen: (number | undefined)[] = []
  test.ride.subscribe(() => seen.push(test.ride.currentHighlight?.km))
  await crossInFrames(test)
  expect(seen.at(-1)).toBe(5)
  expect(clicks).toHaveLength(1)
})

it.each([0, 1, 2, 3])(
  'keeps message and click when pausing %i frames after the mark',
  async (frames) => {
    const test = rig()
    const { ride, second } = test
    await crossInFrames(test)
    for (let i = 0; i < frames; i++) {
      ms += 16
      ride.tick()
    }
    const place = slot(ride)
    expect(place).toBeDefined()
    ride.pause()
    // The click has a few hundredths of a second to go, then the output closes.
    if (frames < 3) expect(open()).toBe(1)
    await vi.waitFor(() => expect(open()).toBe(0))
    expect(clicks).toHaveLength(1)
    expect(words(hud(ride))).toMatch(/Pause Rückblick 5 km gefahren/)
    expect(slot(ride)).toBe(place)

    ms += 1000
    ride.receive('trainer', { powerW: 110 })
    ride.resume()
    await settle()
    expect(slot(ride)).toBe(place)
    for (let i = 0; i < 6; i++) second()
    expect(slot(ride)).toBeUndefined()
    expect(clicks).toHaveLength(1)
  },
)

it('takes the message away during a pause without any sensor', async () => {
  const { ride, rideTo } = rig()
  await rideTo(5000)
  ride.pause()
  ride.devices.trainer = null
  ms += 5000
  const notify = vi.fn()
  ride.subscribe(notify)
  ride.tick()
  expect(notify).toHaveBeenCalledOnce()
  expect(hud(ride)).not.toContain('kilometre-mark')
})

it('hands over a mark that is crossed in the step of the pause, the dropout or the end', async () => {
  const pause = rig()
  await pause.rideTo(4993)
  ms += 1500
  pause.ride.pause()
  expect(pause.ride.phase).toBe('paused')
  expect(pause.ride.currentHighlight).toMatchObject({ km: 5 })
  expect(clicks).toHaveLength(1)

  // The last reading stays valid for 4.5 s. The mark lies on those metres.
  const dropout = rig({ targetKm: 5 })
  await dropout.rideTo(4985)
  ms += 4600
  dropout.ride.tick()
  expect(dropout.ride.pauseReason).toContain('kein Wattwert')
  expect(dropout.ride.frame.distanceM).toBeGreaterThan(5000)
  expect(dropout.ride.currentHighlight).toMatchObject({ km: 5, subtitle: 'Distanzziel erreicht' })
  expect(clicks).toHaveLength(2)

  const lost = rig()
  let drop = () => {}
  lost.ride.devices.trainer = null
  await lost.ride.pair('trainer', async (_, onLost) => {
    drop = onLost
    return { name: 'Test', protocol: 'FTMS', disconnect: async () => {} }
  })
  await lost.rideTo(4993)
  ms += 1500
  drop()
  expect(lost.ride.pauseReason).toContain('abgebrochen')
  expect(lost.ride.currentHighlight).toMatchObject({ km: 5 })
  expect(clicks).toHaveLength(3)

  const end = rig()
  await end.rideTo(4993)
  ms += 1500
  const saved = end.ride.finish()
  expect(clicks).toHaveLength(4)
  expect((await saved)!.entry.state.frame.distanceM).toBeGreaterThan(5000)
  await vi.waitFor(() => expect(open()).toBe(0))
  expect(clicks).toHaveLength(4)
})

it('cuts the click off at once when muted, even while it rings out in a pause', async () => {
  const { ride, rideTo } = rig()
  await rideTo(5000)
  ride.pause()
  expect(open()).toBe(1)
  ride.updateProfile({ sound: false })
  expect(open()).toBe(0)
})

/** Resume just before the mark with an audio output that is still closed, and cross it. */
async function crossWhileOpening() {
  const test = rig()
  await test.rideTo(4993)
  output.state = 'suspended'
  test.rest(1)
  test.second()
  test.second()
  expect(test.ride.currentHighlight).toMatchObject({ km: 5 })
  expect(clicks).toEqual([])
  const wake = () => {
    output.state = 'running'
    const ctx = contexts.at(-1)!
    ctx.state = 'running'
    ctx.onstatechange?.()
  }
  return { ...test, wake }
}

it('plays the click as soon as the output opens, and only once', async () => {
  const { wake, second } = await crossWhileOpening()
  ms += 900
  wake()
  expect(clicks).toHaveLength(1)
  for (let i = 0; i < 3; i++) second()
  expect(clicks).toHaveLength(1)
})

it.each<[string, (ride: Workout) => void]>([
  ['the output takes longer than two seconds', () => (ms += 2100)],
  [
    'the ride is paused meanwhile',
    (ride) => {
      ride.pause()
      ride.resume()
    },
  ],
  [
    'the ride is muted meanwhile',
    (ride) => {
      ride.updateProfile({ sound: false })
      ride.updateProfile({ sound: true })
    },
  ],
  [
    'the click is switched off meanwhile',
    (ride) => {
      ride.updateProfile({ markCue: false })
      ride.updateProfile({ markCue: true })
    },
  ],
])('drops a waiting click when %s', async (_, interrupt) => {
  const { ride, wake, second } = await crossWhileOpening()
  interrupt(ride)
  expect(ride.running).toBe(true)
  wake()
  await settle()
  for (let i = 0; i < 3; i++) second()
  expect(contexts.at(-1)!.state).toBe('running')
  expect(clicks).toEqual([])
})

it('waits for the real output instead of clicking into the silent one, also if that is refused', async () => {
  for (const refused of [false, true]) {
    clicks = []
    let finish = () => {}
    const opening = new Promise<void>((done, fail) => {
      finish = refused ? () => fail(Error('refused')) : done
    })
    const prototype = window.AudioContext.prototype as object
    Object.assign(prototype, { setSinkId: () => output.opening ?? Promise.resolve() })
    const { ride, rideTo, rest, second, stop } = rig()
    await rideTo(4993)
    output.opening = opening
    rest(1)
    second()
    second()
    expect(ride.currentHighlight).toMatchObject({ km: 5 })
    expect(clicks).toEqual([])
    finish()
    await settle()
    second()
    expect(clicks).toHaveLength(1)
    stop()
    output.opening = undefined
  }
})

it('does not need the textures of the surroundings for the click', async () => {
  const { rideTo, rest, second } = rig()
  await rideTo(4993)
  class Busy {
    terminate() {}
  }
  vi.stubGlobal('Worker', Busy)
  rest(1)
  second()
  second()
  expect(clicks).toHaveLength(1)
})

it('stays in place below a warning or a short notice', async () => {
  const { ride, rideTo } = rig()
  await rideTo(5000)
  const place = slot(ride)
  expect(place).toBeDefined()
  expect(slot(ride, 'Kamera · Verfolger')).toBe(place)
  expect(slot(ride)).toBe(place)
  ride.warning = 'Zwischenspeichern fehlgeschlagen.'
  expect(slot(ride, 'Ton aus')).toBe(place)
  expect(words(hud(ride))).toMatch(/Zwischenspeichern fehlgeschlagen\. 5 km gefahren/)
})

it('restores a crashed ride beyond the mark and stays quiet until the next one', async () => {
  const first = rig()
  await first.rideTo(4985)
  await first.ride.checkpoint()
  await first.rideTo(5000)
  first.stop()
  // No pause and no regular checkpoint since: the window is simply gone.
  await vi.waitFor(async () => {
    const [entry] = await first.journal.list()
    expect(entry.state.frame.distanceM).toBeGreaterThanOrEqual(5000)
  })
  const [entry] = await first.journal.list()
  const later = rig({}, first.journal)
  later.ride.recover(await first.journal.load(entry.id))
  expect(later.ride.currentHighlight).toBeNull()
  later.ride.receive('trainer', { powerW: 110 })
  later.ride.resume()
  await later.rideTo(5200)
  expect(later.ride.highlight).toBeNull()
  expect(clicks).toHaveLength(1)
  await later.rideTo(10000)
  expect(later.ride.highlight).toMatchObject({ km: 10 })
  expect(clicks).toHaveLength(2)
})

it.each([
  ['the ride is muted', { sound: false }],
  ['both volumes are at zero', { bikeVolume: 0, ambientVolume: 0 }],
  ['only the click is switched off', { markCue: false }],
])('stays silent but visible when %s, and never catches up', async (_, profile) => {
  const { ride, rideTo, second } = rig(profile)
  await rideTo(5000)
  expect(hud(ride)).toContain('kilometre-mark')
  ride.updateProfile({ sound: true, bikeVolume: 0.5, markCue: true })
  await new Promise((done) => setTimeout(done))
  for (let i = 0; i < 3; i++) second()
  expect(clicks).toEqual([])
})

it('still sounds a mark that is also the distance goal, and follows the volume', async () => {
  const { ride, rideTo } = rig({ targetKm: 5, bikeVolume: 0.1, ambientVolume: 0.3 })
  await rideTo(5000)
  expect(ride.highlight).toMatchObject({ km: 5, title: '5 km gefahren' })
  expect(words(hud(ride))).toContain('5 km gefahren Distanzziel erreicht')
  expect(clicks).toEqual([expect.closeTo(0.06)])
})

it('names a lap or a time goal reached together with the mark', async () => {
  const lap = rig()
  await lap.rideTo(4990)
  const { course } = lap.ride
  vi.spyOn(lap.ride, 'course', 'get').mockReturnValue(Object.create(course, { length: { value: 5000 } }))
  await lap.rideTo(5000)
  expect(words(hud(lap.ride))).toContain('5 km gefahren Runde 1 geschafft')

  const time = rig({ targetMinutes: 1 })
  await time.rideTo(4993)
  time.ride.profile.targetMinutes = (time.ride.frame.seconds + 1) / 60
  ms += 1500
  time.ride.tick()
  expect(words(hud(time.ride))).toContain('5 km gefahren Zeitziel erreicht')
  expect(clicks).toHaveLength(2)
})

it('keeps the choice against the click and is on for older profiles', () => {
  const { ride } = rig()
  expect(normalize({}).markCue).toBe(true)
  ride.updateProfile({ markCue: false })
  expect(readProfile().markCue).toBe(false)
})

it('synthesizes a short, dry click without a pitch', () => {
  const rate = 48000
  const x = click(rate)
  expect(x.length / rate).toBeLessThan(0.05)
  expect(Math.max(...x.map(Math.abs))).toBeCloseTo(1)
  expect(Math.abs(x[0])).toBeLessThan(0.05)
  expect(Math.max(...x.slice(-100).map(Math.abs))).toBeLessThan(0.01)
  // A pitched sound would match itself again one period later.
  const similar = (lag: number) => {
    let sum = 0,
      energy = 0
    for (let i = 0; i < x.length; i++) {
      energy += x[i] ** 2
      if (i + lag < x.length) sum += x[i] * x[i + lag]
    }
    return sum / energy
  }
  for (let lag = Math.round(rate / 1500); lag < rate / 80; lag++) expect(similar(lag)).toBeLessThan(0.5)
})

it('reports a finish once next to the controls and leaves the other clock running', async () => {
  const { ride, rideTo, second } = rig({ targetKm: 0.1, targetMinutes: 10 })
  await rideTo(100)
  const html = hud(ride)
  const [above, controls] = html.split('class="ride-bottom"')
  expect(above).not.toContain('Distanzziel erreicht')
  expect(controls.match(/Distanzziel erreicht/g)).toHaveLength(1)
  expect(words(controls)).toMatch(/Distanzziel erreicht 0,1 km 09:\d\d übrig/)
  expect(controls).toMatch(/role="status"[^>]*>[^]*?Distanzziel erreicht/)
  for (let i = 0; i < 6; i++) second()
  expect(words(hud(ride))).toMatch(/Distanzziel erreicht 09:\d\d übrig/)
})

it('announces a time goal once and keeps counting down the distance', async () => {
  const { ride, second } = rig({ targetKm: 0.6, targetMinutes: 1 })
  for (let i = 0; i < 60; i++) second()
  const html = hud(ride)
  expect(html.match(/Zeitziel erreicht/g)).toHaveLength(1)
  expect(words(html)).toMatch(/Zeitziel erreicht 1 min .*bis zum Ziel/)
})

it('shares the 5 km mark with a finish, including when a second target stays active', async () => {
  const { ride, rideTo } = rig({ targetKm: 5, targetMinutes: 25 })
  await rideTo(5000)
  const html = hud(ride)
  expect(html.match(/Distanzziel erreicht/g)).toHaveLength(1)
  expect(words(html)).toMatch(/5 km gefahren Distanzziel erreicht .*übrig/)
  expect(clicks).toHaveLength(1)
})
