import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Curtain, routeOrder } from './curtain'
import { scenes, stills } from './routeMedia'
import { curtainRest, measure, type Drawn, type LanePainter } from './lanes'

/** Counts what reaches the page. */
let writes = 0
const style = () =>
  new Proxy({} as Record<string, string>, {
    set(o, k: string, v: string) {
      writes++
      o[k] = v
      return true
    },
  })
let clock = 0
beforeEach(() => {
  clock = 1000
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.stubGlobal('performance', { now: () => clock })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function setup() {
  const boxes = Object.fromEntries(
    routeOrder.map((id) => {
      const image = {
        style: style(),
        src: '',
        onload() {},
        getAttribute() {
          return this.src
        },
      }
      const shade = { style: style() }
      const take = { style: style() }
      const box = {
        image,
        take,
        style: style(),
        dataset: {} as Record<string, string>,
        classList: { add() {}, remove() {}, contains: () => false },
        querySelector: (what: string) => (what === 'img' ? image : what === '.take' ? take : shade),
      }
      return [id, box]
    }),
  )
  const stage = { querySelector: (what: string) => boxes[what.split('"')[1]] }
  const lanes = { live: null, wake() {} } as unknown as LanePainter
  const arrive = vi.fn()
  const curtain = new Curtain(stage as unknown as HTMLElement, lanes, 'city', 'day', {
    busy() {},
    move() {},
    arrive,
  })
  const size = measure(1440, 900)
  curtain.resize(size)
  const frame = (now: number) => lanes.live!(now) as { sets: Drawn[]; more: boolean } | null
  const edge = () => parseFloat(boxes.long.style.transform.slice('translate3d('.length))
  return { curtain, frame, edge, size, arrive, boxes }
}

it('opens from its first frame and brings the picture to rest after a dropped frame', () => {
  const { curtain, frame, edge, size } = setup()
  curtain.peek(true, true)
  const out = edge()
  expect(frame(1400)!.more).toBe(true)
  expect(edge()).toBe(out)
  frame(2300)
  expect(edge()).toBeLessThan(out)
  expect(edge()).toBeGreaterThan(curtainRest(size) + 5)
  expect(frame(2800)).toBeNull()
  expect(edge()).toBeCloseTo(curtainRest(size), 6)
})
it('places the picture by the time of the frame, not of the call', () => {
  const { curtain, frame, edge } = setup()
  curtain.peek(true, true)
  frame(1000)
  clock = 1300
  frame(1200)
  const early = edge()
  clock = 1390
  frame(1200)
  expect(edge()).toBe(early)
})
it('writes nothing to the page while nothing moves', () => {
  const { curtain, frame } = setup()
  curtain.peek(true, false)
  frame(1000)
  writes = 0
  expect(frame(1016)).toBeNull()
  expect(writes).toBe(0)
})
it('ends a change of route with a single arrival and no further frames', () => {
  const { curtain, frame, arrive } = setup()
  curtain.peek(true, false)
  curtain.go('long')
  expect(frame(1400)!.more).toBe(true)
  expect(frame(1820)).toBeNull()
  expect(arrive).toHaveBeenCalledExactlyOnceWith('long')
})

it('keeps the riding scene underneath a selection of the preceding course', () => {
  const { curtain, frame, boxes } = setup()
  curtain.peek(true, false)
  const before = boxes.city.style.transform
  curtain.go('seentour')
  for (const now of [1000, 1008, 1040, 1090, 1390, 1650]) {
    frame(now)
    expect(boxes.city.style.transform).toBe(before)
    expect(boxes.city.dataset.shown).toBe('true')
  }
})

it('has the next poster ready as the new right edge enters', () => {
  const { curtain, boxes } = setup()
  curtain.peek(true, false)
  expect(boxes.north.image.src).toBe('')
  curtain.go('long')
  expect(boxes.north.image.src).toBe('/scenes/north-day.jpg')
  expect(boxes.havel.image.src).toBe('')
})

it('reverses an unfinished swipe when the original course is picked again', () => {
  const { curtain, frame, arrive, edge, size } = setup()
  curtain.peek(true, false)
  curtain.go('long')
  frame(1420)
  clock = 1420
  curtain.go('city')
  frame(2200)
  expect(arrive).not.toHaveBeenCalled()
  expect(edge()).toBeCloseTo(curtainRest(size), 6)
})

it('opens an editor on the visible route and stops the transition behind it', () => {
  const { curtain, frame, arrive } = setup()
  curtain.peek(true, false)
  curtain.go('havel')
  frame(1008)
  curtain.finish()
  expect(frame(2200)).toBeNull()
  expect(arrive).not.toHaveBeenCalled()
  clock = 2250
  curtain.go('north')
  frame(2500)
  curtain.finish()
  expect(frame(3300)).toBeNull()
  expect(arrive).toHaveBeenCalledExactlyOnceWith('north')
})

it('counts quick key presses from the new destination without dropping the second press', () => {
  const { curtain, frame, arrive } = setup()
  curtain.peek(true, false)
  curtain.advance(1)
  frame(1070)
  clock = 1070
  curtain.advance(1)
  frame(2000)
  expect(arrive).toHaveBeenCalledExactlyOnceWith('north')
  clock = 2050
  curtain.advance(-1)
  frame(2370)
  clock = 2370
  curtain.advance(-1)
  frame(3250)
  expect(arrive).toHaveBeenLastCalledWith('city')
})

it('centres both riders in portrait even when only older photographs accompany the films', () => {
  vi.spyOn(scenes, 'cover').mockReturnValue(undefined)
  const { curtain, boxes } = setup()
  curtain.resize(measure(768, 1024))
  curtain.peek(true, false)
  const x = (style: Record<string, string>) =>
    style.transform ? parseFloat(style.transform.slice('translate3d('.length)) : 0
  for (const light of ['day', 'sunset', 'dusk'] as const) {
    curtain.setLight(light)
    for (const id of routeOrder) {
      curtain.setRoute(id)
      const { image, take, style } = boxes[id]
      image.onload()
      const left = x(style) + x(take.style)
      const width = parseFloat(take.style.width)
      expect(left + 0.707 * width).toBeCloseTo(384)
      const photoWidth = parseFloat(image.style.width) || width
      expect(left + x(image.style) + stills[id][light].x * photoWidth).toBeCloseTo(384)
    }
  }
})
