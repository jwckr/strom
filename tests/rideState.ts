import type { Page } from '@playwright/test'
import type { Workout } from '../src/training/session'

/** Reach the running workout of the page through React, to wind a ride forward in seconds instead of
 * minutes. Only the engine is advanced. The app's own clock then crosses the mark, lap or goal. */
export async function windTo(page: Page, metres: number) {
  await page.evaluate((metres) => {
    type Fiber = { memoizedProps?: { ride?: Workout }; child?: Fiber; sibling?: Fiber; return?: Fiber }
    const main = document.querySelector('main')!
    let top = Reflect.get(
      main,
      Object.keys(main).find((k) => k.startsWith('__reactFiber'))!,
    ) as Fiber
    while (top && !top.memoizedProps?.ride?.journal) top = top.return!
    const engine = top.memoizedProps!.ride!.session!.engine
    while (engine.frame.distanceM < metres - 40) engine.advance(1, { powerW: 260 })
    while (engine.frame.distanceM < metres - 1.5) engine.advance(0.05, { powerW: 200 })
  }, metres)
}
