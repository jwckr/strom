import { test, expect, type Page } from '@playwright/test'
import { circuits } from '../src/world/course'
import { enter } from './start'

// Optional measurement, independent of the functional checks in preview.e2e.
// Keep the viewport, action sequence and observation window of the M1 comparison.
if (process.env.STROM_MENU_STATS === '1') {
  test.use({
    viewport: { width: 1280, height: 644 },
    deviceScaleFactor: 2,
    reducedMotion: 'no-preference',
  })
  test('times menu draws and video presentation separately', async ({ page }) => {
    if (process.env.SOFTWARE === '1') throw Error('Use hardware video playback for this comparison')
    await page.goto('/')
    await enter(page)
    await expect(page.locator('.scene[data-current] [data-playing]')).toBeVisible()
    await page.waitForTimeout(1200)
    for (const id of ['long', 'north', 'havel', 'long'] as const) {
      const button = page.getByRole('button', { name: circuits[id].title, exact: true })
      await button.evaluate((element, id) => {
        const stats = {
          start: 0,
          first: 0,
          ready: 0,
          intervals: [] as number[],
          longTasks: [] as number[],
        }
        const ends = () => stats.start + 2200
        const observer = new PerformanceObserver((list) => {
          for (const { startTime, duration } of list.getEntries())
            if (stats.start && startTime >= stats.start && startTime < ends())
              stats.longTasks.push(duration)
        })
        observer.observe({ entryTypes: ['longtask'] })
        element.addEventListener(
          'click',
          () => {
            stats.start = performance.now()
            const target = document.querySelector<HTMLElement>('.scene[data-route="' + id + '"]')!
            const start = document.querySelector<HTMLButtonElement>('.go-row .lane-button')!
            let prev = stats.start
            let video: HTMLVideoElement | null = null
            const frame = (now: number) => {
              if (now <= prev) {
                requestAnimationFrame(frame)
                return
              }
              if (now <= ends()) stats.intervals.push(now - prev)
              prev = now
              if (!video) {
                video = target.querySelector('video')
                video?.requestVideoFrameCallback((t) => {
                  stats.first = t - stats.start
                })
              }
              if (!stats.ready && target.hasAttribute('data-current') && !start.disabled)
                stats.ready = now - stats.start
              if (now <= ends()) requestAnimationFrame(frame)
              else {
                observer.disconnect()
                const { droppedVideoFrames: dropped, totalVideoFrames: frames } =
                  video?.getVideoPlaybackQuality() ?? {}
                const gaps = stats.intervals.sort((a, b) => a - b)
                const round = Math.round
                element.setAttribute(
                  'data-report',
                  JSON.stringify({
                    id,
                    first: round(stats.first),
                    ready: round(stats.ready),
                    p95: round(gaps[Math.floor(0.95 * gaps.length)]),
                    max: round(gaps.at(-1) ?? 0),
                    long: stats.longTasks.length,
                    frames,
                    dropped,
                  }),
                )
              }
            }
            requestAnimationFrame(frame)
          },
          { once: true, capture: true },
        )
        element.removeAttribute('data-report')
      }, id)
      await button.click()
      await expect(button).toHaveAttribute('data-report', /.+/, { timeout: 10000 })
      const sample = JSON.parse((await button.getAttribute('data-report'))!)
      console.log('Menü', JSON.stringify(sample))
      // No hardware-dependent budget in assertions. Check that this was a real
      // switch with a presented frame, using the intended idle scene.
      expect(sample.first).toBeGreaterThan(0)
      expect(sample.ready).toBeGreaterThan(0)
      expect(sample.frames).toBeGreaterThan(0)
      await expect(page.locator('main')).toHaveAttribute('data-world', 'idle')
    }
  })
}

type Watch = {
  /** One text per painted frame of a lane canvas, made from the outlines of its bands. */
  frames: { home: string[]; route: string[] }
  /** Elements that started to enter. */
  entered: string[]
  /** Films that were fetched again or given up. */
  reloads: number
}
const watched = (page: Page) => page.evaluate(() => (window as unknown as { watch: Watch }).watch)
const forget = (page: Page) =>
  page.evaluate(() => {
    const { watch } = window as unknown as { watch: Watch }
    watch.frames = { home: [], route: [] }
    watch.entered = []
    watch.reloads = 0
  })

/** Records which shapes reach the two lane canvases. Counting frames alone would not do: a morph
 * from a shape to itself paints just as often and moves nothing. */
async function observe(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => {
    const watch: Watch = { frames: { home: [], route: [] }, entered: [], reloads: 0 }
    Object.assign(window, { watch })
    const outlines = new WeakMap<Path2D, number>()
    for (const name of ['moveTo', 'lineTo'] as const) {
      const draw = Path2D.prototype[name]
      Path2D.prototype[name] = function (x, y) {
        outlines.set(this, (outlines.get(this) ?? 0) + x + 3 * y)
        draw.call(this, x, y)
      }
    }
    const list = (g: CanvasRenderingContext2D) =>
      g.canvas.matches('.home .lanes')
        ? watch.frames.home
        : g.canvas.matches('.route-lanes')
          ? watch.frames.route
          : undefined
    const pen = CanvasRenderingContext2D.prototype
    const { clearRect, fill } = pen
    pen.clearRect = function (...box) {
      list(this)?.push('')
      clearRect.apply(this, box)
    }
    pen.fill = function (...args: unknown[]) {
      const frames = list(this)
      if (frames?.length && args[0] instanceof Path2D)
        frames[frames.length - 1] += (outlines.get(args[0]) ?? 0).toFixed(1) + ' '
      Reflect.apply(fill, this, args)
    }
    document.addEventListener(
      'animationstart',
      (e) => {
        if (e.animationName === 'page-in') watch.entered.push((e.target as Element).className)
      },
      true,
    )
    for (const type of ['loadstart', 'emptied'])
      document.addEventListener(
        type,
        (e) => {
          if (e.target instanceof HTMLVideoElement) watch.reloads++
        },
        true,
      )
  })
  return errors
}
const shapes = (frames: string[]) => new Set(frames).size
const menu = (page: Page, name: string) =>
  page.locator('.home').getByRole('navigation').getByRole('button', { name, exact: true })
const dialog = (page: Page) => page.locator('dialog[open]')

/** Waits until the lanes of the canvas rest and returns their shape. */
async function rested(page: Page, which: 'home' | 'route') {
  let last = -1
  await expect
    .poll(
      async () => {
        const { length } = (await watched(page)).frames[which]
        const same = length > 0 && length === last
        last = length
        return same
      },
      { intervals: [350] },
    )
    .toBe(true)
  return (await watched(page)).frames[which].at(-1)!
}
async function ridePage(page: Page) {
  await page.goto('/')
  await enter(page)
  await expect(page.locator('.home')).toHaveAttribute('data-page', 'start')
  return rested(page, 'home')
}

test.describe('menu changes', () => {
  test.use({ reducedMotion: 'no-preference' })

  test('every change between the ride and the route page moves the lanes', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = await observe(page)
    const home = await ridePage(page)
    const film = page.locator('.scene[data-current] .route-film')
    await expect(film).toHaveAttribute('src', /.+/)
    await film.evaluate((v) => v.setAttribute('data-kept', ''))
    const inside = (name: string) => () =>
      dialog(page).getByRole('button', { name, exact: true }).click()
    const byTab = () => menu(page, 'Strecke').click()
    const byKey = () => page.keyboard.press('m')
    const ways: [string, () => Promise<void>, () => Promise<void>][] = [
      ['tab and tab', byTab, inside('Fahren')],
      ['key and Escape', byKey, () => page.keyboard.press('Escape')],
      ['tab and logo', byTab, inside('Strom, zurück zu Fahren')],
      ['key and start here', byKey, inside('Hier starten')],
      ['tab and tab again', byTab, inside('Fahren')],
    ]
    for (const [way, there, back] of ways)
      await test.step(way, async () => {
        await forget(page)
        await there()
        await expect(dialog(page)).toBeVisible()
        const route = await rested(page, 'route')
        const out = await watched(page)
        // They set off from the ride page.
        expect(out.frames.route[0]).toBe(home)
        expect(shapes(out.frames.route)).toBeGreaterThan(3)
        expect(route).not.toBe(home)
        expect(out.reloads).toBe(0)

        await forget(page)
        await back()
        await expect(dialog(page)).toHaveCount(0)
        // The page takes input while the lanes are still on their way.
        await expect(page.locator('.home')).not.toHaveAttribute('data-away')
        expect(await rested(page, 'home')).toBe(home)
        const { frames, entered, reloads } = await watched(page)
        expect(frames.home[0]).toBe(route)
        expect(shapes(frames.home)).toBeGreaterThan(3)
        // The content enters again once, and the header stands still.
        for (const part of ['scenes', 'start-copy', 'goal-row', 'goal-lanes'])
          expect(entered.filter((name) => name === part)).toHaveLength(1)
        expect(entered).not.toContain('menu-bar')
        expect(reloads).toBe(0)
        await expect(film).toHaveAttribute('data-kept')
        await expect(page.locator('main')).toHaveAttribute('data-world', 'idle')
      })
    expect(errors).toEqual([])
  })

  test('quick changes end in order and a swipe takes the returning lanes over', async ({ page }) => {
    const errors = await observe(page)
    const home = await ridePage(page)
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('m')
      await expect(dialog(page)).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(dialog(page)).toHaveCount(0)
    }
    expect(await rested(page, 'home')).toBe(home)

    await page.keyboard.press('m')
    await expect(dialog(page)).toBeVisible()
    await rested(page, 'route')
    await forget(page)
    await page.keyboard.press('Escape')
    await page.keyboard.press('ArrowRight')
    await expect(page.locator('.scene[data-current]')).toHaveAttribute('data-route', 'long')
    await expect(page.locator('.home')).not.toHaveAttribute('data-moving')
    expect(await rested(page, 'home')).toBe(home)
    // Most of a swipe shows a second set of lanes. A morph that ran on would have hidden it.
    const { frames } = await watched(page)
    const double = frames.home.filter((shape) => shape.trim().split(' ').length > 3)
    expect(double.length).toBeGreaterThan(frames.home.length / 2)
    expect(errors).toEqual([])
  })
})

test('reduced motion changes the page at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const errors = await observe(page)
  const home = await ridePage(page)
  for (let i = 0; i < 2; i++) {
    await forget(page)
    await menu(page, 'Strecke').click()
    await expect(dialog(page)).toBeVisible()
    await rested(page, 'route')
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
    expect(await rested(page, 'home')).toBe(home)
    const { frames, entered } = await watched(page)
    expect(shapes(frames.route)).toBe(1)
    expect(shapes(frames.home)).toBe(1)
    expect(entered).toEqual([])
  }
  expect(errors).toEqual([])
})
