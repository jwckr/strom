import { test, expect, type Page } from '@playwright/test'
import { enter } from './start'

type Frame = {
  page: string
  rider: boolean
  /** The picture has more of the yellow jersey than of the red one. */
  yellow: boolean
  pictures: number
  home: string
  header: string
}
type Watch = { frames: Frame[]; contexts: number; draws: number; size?: string }
const watched = (page: Page) => page.evaluate(() => (window as unknown as { watch: Watch }).watch)
const forget = (page: Page) =>
  page.evaluate(() => {
    const { watch } = window as unknown as { watch: Watch }
    watch.frames = []
    watch.draws = 0
  })

/** Runs in the worker of the studio, before its own code. Reports to the page of the test. */
function overhear() {
  const channel = new BroadcastChannel('studio')
  const { getContext, transferToImageBitmap } = OffscreenCanvas.prototype
  let stage: OffscreenCanvas | undefined
  OffscreenCanvas.prototype.getContext = function (this: OffscreenCanvas, ...args: unknown[]) {
    const context = Reflect.apply(getContext, this, args)
    if (args[0] === 'webgl2' && stage !== this) {
      stage = this
      channel.postMessage({ contexts: 1 })
      channel.onmessage = () => context.getExtension('WEBGL_lose_context').loseContext()
    }
    return context
  } as typeof getContext
  OffscreenCanvas.prototype.transferToImageBitmap = function () {
    if (stage === this) channel.postMessage({ size: [this.width, this.height].join() })
    return transferToImageBitmap.call(this)
  }
  let draws = 0
  const { drawElements } = WebGL2RenderingContext.prototype
  WebGL2RenderingContext.prototype.drawElements = function (...args) {
    if (!draws++)
      setTimeout(() => {
        channel.postMessage({ draws })
        draws = 0
      })
    drawElements.apply(this, args)
  }
}
/** A driver that sees a program for the first time answers late, and holds up whoever asked. */
function stall() {
  const { linkProgram } = WebGL2RenderingContext.prototype
  let left = 4
  WebGL2RenderingContext.prototype.linkProgram = function (program) {
    linkProgram.call(this, program)
    if (left-- > 0) for (const end = performance.now() + 700; performance.now() < end;);
  }
}

/** What every frame shows, and how much WebGL work stands behind it. No frame rates. */
async function open(page: Page, { worker = true, slow = false } = {}) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/studio.worker*.js', async (route) => {
    const response = await route.fetch()
    const first = `(${overhear})();${slow ? `(${stall})();` : ''}`
    await route.fulfill({ response, body: first + (await response.text()) })
  })
  if (!worker) await page.addInitScript(() => Reflect.deleteProperty(window, 'OffscreenCanvas'))
  await page.addInitScript(() => {
    const watch: Watch = { frames: [], contexts: 0, draws: 0 }
    Object.assign(window, { watch })
    new BroadcastChannel('studio').onmessage = ({ data }) => {
      watch.contexts += data.contexts ?? 0
      watch.draws += data.draws ?? 0
      watch.size = data.size ?? watch.size
    }
    const { getContext } = HTMLCanvasElement.prototype
    const known = new WeakSet<HTMLCanvasElement>()
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
      if (args[0] === 'webgl2' && !known.has(this)) {
        known.add(this)
        watch.contexts++
      }
      // The buffer has to survive the frame, so that its colours can be read afterwards.
      if (args[0] === 'webgl2') args[1] = { ...(args[1] as object), preserveDrawingBuffer: true }
      return Reflect.apply(getContext, this, args)
    } as typeof getContext
    const sample = document.createElement('canvas')
    sample.width = 144
    sample.height = 90
    const pen = sample.getContext('2d', { willReadFrequently: true })!
    const isYellow = (stage: HTMLCanvasElement) => {
      pen.clearRect(0, 0, sample.width, sample.height)
      pen.drawImage(stage, 0, 0, sample.width, sample.height)
      const { data } = pen.getImageData(0, 0, sample.width, sample.height)
      let yellow = 0
      let red = 0
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = data.subarray(i, i + 3)
        if (r < 140 || b > r * 0.55) continue
        if (g > r * 0.68) yellow++
        else red++
      }
      return yellow > red
    }
    const { drawElements } = WebGL2RenderingContext.prototype
    WebGL2RenderingContext.prototype.drawElements = function (...args) {
      watch.draws++
      drawElements.apply(this, args)
    }
    // A message runs after the frame callbacks of the app, so it sees what they have left behind.
    const { port1, port2 } = new MessageChannel()
    port2.onmessage = () => {
      const dialog = document.querySelector('dialog[open]')
      if (!dialog) return
      const stage = dialog.querySelector<HTMLCanvasElement>('.fit-photo canvas[data-ready]')
      watch.frames.push({
        page: dialog.classList.contains('fitting') ? 'kit' : 'other',
        rider: !!stage,
        yellow: !!stage && isYellow(stage),
        pictures: dialog.querySelectorAll('canvas[data-kit][data-ready]').length,
        home: getComputedStyle(document.querySelector('.home')!).opacity,
        header: getComputedStyle(dialog.querySelector('.menu-bar')!).opacity,
      })
    }
    requestAnimationFrame(function look() {
      port1.postMessage(0)
      requestAnimationFrame(look)
    })
  })
  await page.goto('/')
  await enter(page)
  return errors
}
const go = (page: Page, name: string) =>
  page.locator('dialog[open], .home').last().getByRole('button', { name, exact: true }).click()
const complete = async (page: Page) => {
  await expect(page.locator('.fit-photo canvas')).toHaveAttribute('data-ready', 'true', {
    timeout: 20000,
  })
  await expect(page.locator('.fitting canvas[data-kit][data-ready]')).toHaveCount(7, { timeout: 20000 })
}

for (const worker of [true, false])
  test(`comes back to the kit room with rider and jerseys in the first frame, drawn ${worker ? 'in a worker' : 'on the page'}`, async ({
    page,
  }) => {
    const errors = await open(page, { worker })
    await go(page, 'Umkleide')
    await complete(page)
    // The worker is only counted if the studio really draws there.
    expect((await watched(page)).draws).toBeGreaterThan(0)
    expect(await page.evaluate(() => typeof OffscreenCanvas !== 'undefined')).toBe(worker)
    for (const other of ['Strecke', 'Dashboard']) {
      await forget(page)
      await go(page, other)
      await expect(page.locator('dialog.fitting')).toHaveCount(0)
      await page.waitForTimeout(400)
      const away = await watched(page)
      // The start page stays covered, and the header stands still.
      const left = away.frames.filter((f) => f.page === 'other')
      expect(left.length).toBeGreaterThan(0)
      expect(left.filter((f) => f.home !== '0' || f.header !== '1')).toEqual([])
      // A parked studio does nothing at all.
      await forget(page)
      await page.waitForTimeout(400)
      expect((await watched(page)).draws).toBe(0)

      await forget(page)
      await go(page, 'Umkleide')
      await page.waitForTimeout(400)
      const back = (await watched(page)).frames.filter((f) => f.page === 'kit')
      expect(back.length).toBeGreaterThan(0)
      expect(
        back.filter((f) => !f.rider || f.pictures !== 7 || f.home !== '0' || f.header !== '1'),
      ).toEqual([])
    }
    expect((await watched(page)).contexts).toBe(1)
    expect(errors).toEqual([])
  })

test('keeps the first context when the studio arrives between two visits', async ({ page }) => {
  const errors = await open(page)
  let release!: () => void
  const pause = new Promise<void>((ready) => (release = ready))
  // Return the worker only after leaving the fitting room. This also covers
  // a prefetch that was started by the pointer on its way to the menu.
  await page.route('**/studio.worker*.js', async (route) => {
    await pause
    await route.fallback()
  })
  try {
    await go(page, 'Umkleide')
    await go(page, 'Dashboard')
  } finally {
    release()
  }
  await expect.poll(async () => (await watched(page)).contexts).toBe(1)
  await expect(page.locator('dialog[open] [aria-current="page"]').first()).toHaveText('Dashboard')
  await page.waitForTimeout(300)
  expect((await watched(page)).draws).toBe(0)
  await go(page, 'Umkleide')
  await complete(page)
  expect((await watched(page)).contexts).toBe(1)
  expect(errors).toEqual([])
})

test('survives quick changes and shows the saved outfit after a discarded one', async ({ page }) => {
  const errors = await open(page)
  await go(page, 'Umkleide')
  // Away and back while the studio is still being built
  for (const name of ['Strecke', 'Umkleide', 'Dashboard', 'Umkleide']) await go(page, name)
  await complete(page)
  await go(page, 'Gelbes Trikot')
  await expect(page.getByRole('button', { name: 'Gelbes Trikot', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  // The rider puts it on a moment later.
  await expect.poll(async () => (await watched(page)).frames.at(-1)?.yellow).toBe(true)
  await go(page, 'Strecke')
  await forget(page)
  await go(page, 'Umkleide')
  await expect(page.getByRole('button', { name: 'Einfarbig', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await complete(page)
  // The yellow rider of the last visit must not appear, not even in the first frame.
  const back = (await watched(page)).frames.filter((f) => f.page === 'kit' && f.rider)
  expect(back.length).toBeGreaterThan(0)
  expect(back.filter((f) => f.yellow)).toEqual([])
  expect((await watched(page)).contexts).toBe(1)
  await page.keyboard.press('Escape')
  await expect(page.locator('main')).toHaveAttribute('data-view', 'home')
  await expect(page.locator('main')).not.toHaveAttribute('data-passing')
  await expect(page.locator('.home')).toHaveCSS('opacity', '1')
  expect(errors).toEqual([])
})

test('keeps the lanes moving while the graphics driver holds up the studio', async ({ page }) => {
  const errors = await open(page, { slow: true })
  await page.evaluate(() => {
    let last = performance.now()
    let longest = 0
    requestAnimationFrame(function look() {
      const now = performance.now()
      longest = Math.max(longest, now - last)
      last = now
      Object.assign(window, { longest })
      requestAnimationFrame(look)
    })
  })
  await go(page, 'Umkleide')
  await complete(page)
  // Each of the four pauses takes 700 ms. On the page every one of them would be a gap.
  expect(await page.evaluate(() => (window as unknown as { longest: number }).longest)).toBeLessThan(500)
  expect(errors).toEqual([])
})

test('replaces a lost studio and stays usable without one', async ({ page }) => {
  const errors = await open(page)
  const lose = () => page.evaluate(() => new BroadcastChannel('studio').postMessage('lose'))
  const canvas = page.locator('.fit-photo canvas')
  await go(page, 'Umkleide')
  await complete(page)
  const gone = await canvas.elementHandle()
  await lose()
  await expect.poll(() => gone!.evaluate((element) => element.isConnected)).toBe(false)
  await complete(page)
  await lose()
  await expect(page.getByText('Die Studiovorschau benötigt WebGL 2.')).toBeVisible()
  await expect(canvas).toHaveCount(0)
  await go(page, 'Gelbes Trikot')
  await go(page, 'Strecke')
  await go(page, 'Umkleide')
  await complete(page)
  await expect(page.getByText('Die Studiovorschau benötigt WebGL 2.')).toBeHidden()
  expect(errors).toEqual([])
})

test('answers the pointer on the rider and follows the size of the window', async ({ page }) => {
  const errors = await open(page)
  await go(page, 'Umkleide')
  await complete(page)
  for (const [width, height] of [
    [640, 480],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height })
    await expect.poll(async () => (await watched(page)).size).toBe([width, height].join())
  }
  // Somewhere on the way down are the shorts, whatever the pose of the moment.
  const label = page.locator('.fit-aim')
  const hip = await page.locator('.fitting').evaluate((room) => {
    const css = getComputedStyle(room)
    return (
      parseFloat(css.getPropertyValue('--stage-x')) -
      0.11 * parseFloat(css.getPropertyValue('--stage-span'))
    )
  })
  await expect(async () => {
    for (let y = 250; y < 480; y += 30) {
      await page.mouse.move(hip, y)
      await page.waitForTimeout(110)
      if ((await label.textContent({ timeout: 50 }).catch(() => '')) === 'Radhose') return
    }
    throw Error('Not found')
  }).toPass({ timeout: 15000 })
  await page.mouse.down()
  await page.mouse.up()
  await expect(page.getByRole('button', { name: 'Outfit', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(label).toHaveCount(0)
  expect(errors).toEqual([])
})
