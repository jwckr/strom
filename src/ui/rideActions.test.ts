import { Children, createElement, isValidElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaults } from '../training/profile'
import { Workout } from '../training/session'
import { Fan, holdMs, settleMs } from './fan'
import { Hud } from './Hud'

vi.mock('./Map', () => ({ MiniMap: () => null, RideLocation: () => null }))

function props(ride: Workout, open = vi.fn()) {
  const noop = () => {}
  return {
    ride,
    open,
    pair: noop,
    camera: noop,
    lookBack: noop,
    toggleFullscreen: noop,
    fullscreen: false,
    ready: true,
    message: '',
  }
}
const markup = (ride: Workout) => renderToStaticMarkup(createElement(Hud, props(ride)))
function demo() {
  const ride = new Workout(undefined, defaults, () => 0)
  ride.start('demo')
  return ride
}
type Labelled = { label?: string; onClick?: () => void; children?: ReactNode }
function labelled(node: ReactNode, label: string): Labelled | undefined {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<Labelled>(child)) continue
    if (child.props.label === label) return child.props
    const found = labelled(child.props.children, label)
    if (found) return found
  }
}

describe('ride menu', () => {
  it('offers live statistics but neither fitting room nor archive, riding or paused', () => {
    const ride = demo()
    for (const phase of ['riding', 'paused']) {
      if (phase === 'paused') ride.pause()
      expect(ride.phase).toBe(phase)
      const html = markup(ride)
      expect(html).toContain('aria-label="Live-Statistik"')
      expect(html).not.toMatch(/Umkleide|Dashboard/)
    }
  })

  it('keeps opening the history panel', () => {
    const open = vi.fn()
    labelled(Hud(props(demo(), open)), 'Live-Statistik')?.onClick?.()
    expect(open.mock.calls).toEqual([['history']])
  })
})

describe('ride control', () => {
  it('folds only while riding and keeps every action reachable by name', () => {
    const ride = demo()
    const riding = markup(ride)
    expect(riding).toMatch(/class="transport fan"/)
    expect(riding).not.toContain('data-open')
    for (const name of ['10 Watt weniger', 'Pause', '10 Watt mehr'])
      expect(riding).toContain('aria-label="' + name + '"')
    expect(riding).toContain('Beenden')
    ride.pause()
    const paused = markup(ride)
    expect(paused).toMatch(/class="transport fan paused" data-open="true"/)
    expect(paused).toContain('aria-label="Weiterfahren"')
    expect(paused).toContain('Beenden')
  })
})

describe('fan', () => {
  let ms = 0
  let fan: Fan
  const finger = { pointerType: 'touch' }
  const mouse = { pointerType: 'mouse' }
  /** Whether the click reaches the button. */
  function tap(main = false, pointer = finger, detail = 1) {
    const event = { detail, preventDefault: vi.fn(), stopPropagation: vi.fn() }
    fan.press(pointer)
    fan.click(event, main)
    return !event.stopPropagation.mock.calls.length
  }
  const wait = (time: number) => {
    ms += time
    vi.advanceTimersByTime(time)
  }
  beforeEach(() => {
    vi.useFakeTimers()
    ms = 0
    fan = new Fan(() => ms)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('only unfolds on the first tap and ignores the second half of a double tap', () => {
    expect(tap()).toBe(false)
    expect(fan.isOpen()).toBe(true)
    wait(settleMs - 1)
    expect(tap()).toBe(false)
    wait(1)
    expect(tap()).toBe(true)
  })

  it('lets the main button through at once', () => {
    expect(tap(true)).toBe(true)
  })

  it('folds after a rest, and every tap starts the rest again', () => {
    tap()
    wait(holdMs - 1)
    expect(tap()).toBe(true)
    wait(holdMs - 1)
    expect(fan.isOpen()).toBe(true)
    wait(1)
    expect(fan.isOpen()).toBe(false)
    expect(tap()).toBe(false)
  })

  it('judges a tap by what was visible when the finger came down', () => {
    tap()
    wait(holdMs - 10)
    const event = { detail: 1, preventDefault: vi.fn(), stopPropagation: vi.fn() }
    fan.press(finger)
    wait(20)
    expect(fan.isOpen()).toBe(false)
    fan.click(event, false)
    expect(event.stopPropagation).not.toHaveBeenCalled()
  })

  it('unfolds for a mouse and for visible focus, but not for a passing finger', () => {
    fan.hover(finger, true)
    expect(fan.isOpen()).toBe(false)
    fan.hover(mouse, true)
    expect(fan.isOpen()).toBe(true)
    expect(tap(false, mouse)).toBe(true)
    fan.hover(mouse, false)
    expect(fan.isOpen()).toBe(false)
    fan.focus(true)
    expect(fan.isOpen()).toBe(true)
    fan.focus(false)
    expect(fan.isOpen()).toBe(false)
  })

  it('never blocks a click from the keyboard, even after an abandoned touch', () => {
    fan.press(finger)
    const event = { detail: 0, preventDefault: vi.fn(), stopPropagation: vi.fn() }
    fan.click(event, false)
    expect(event.stopPropagation).not.toHaveBeenCalled()
  })

  it('lets the first touch finish, except while the control has only just appeared', () => {
    const finish = () => {
      const event = { detail: 1, preventDefault: vi.fn(), stopPropagation: vi.fn() }
      fan.press(finger)
      fan.click(event, false, true)
      return !event.stopPropagation.mock.calls.length
    }
    wait(settleMs - 1)
    expect(finish()).toBe(false)
    wait(1)
    expect(finish()).toBe(true)
    wait(holdMs)
    expect(fan.isOpen()).toBe(false)
    // Folded, the power buttons beside it still need their first tap to appear.
    expect(finish()).toBe(true)
    wait(holdMs)
    expect(tap()).toBe(false)
  })

  it('stays unfolded in a pause and shows the actions for a moment after it', () => {
    const changed = vi.fn()
    fan.subscribe(changed)
    fan.setPaused(true)
    wait(10 * holdMs)
    expect(fan.isOpen()).toBe(true)
    expect(tap()).toBe(true)
    fan.setPaused(false)
    expect(fan.isOpen()).toBe(true)
    wait(holdMs)
    expect(fan.isOpen()).toBe(false)
    expect(changed).toHaveBeenCalledTimes(2)
  })
})
