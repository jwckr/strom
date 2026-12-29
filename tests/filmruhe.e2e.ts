import { expect, test, type Locator, type Page } from '@playwright/test'
import { enter } from './start'

type Tab = { cover: (on: boolean) => void; refuse: boolean }
const tab = (page: Page, on: boolean) =>
  page.evaluate((covered) => (window as unknown as { tab: Tab }).tab.cover(covered), on)

/** Headless tabs are always visible. This one can be covered, and can refuse to play. */
async function prepare(page: Page, start: Partial<{ covered: boolean; refuse: boolean }> = {}) {
  const films: string[] = []
  const errors: string[] = []
  page.on('request', (req) => {
    const { pathname } = new URL(req.url())
    if (pathname.endsWith('.mp4')) films.push(pathname)
  })
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(({ covered = false, refuse = false }) => {
    let hidden = covered
    Object.defineProperty(document, 'hidden', { get: () => hidden })
    Object.defineProperty(document, 'visibilityState', { get: () => (hidden ? 'hidden' : 'visible') })
    const tab: Tab = {
      refuse,
      cover(on) {
        hidden = on
        document.dispatchEvent(new Event('visibilitychange'))
      },
    }
    Object.assign(window, { tab })
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      return tab.refuse
        ? Promise.reject(new DOMException('refused', 'NotAllowedError'))
        : play.call(this)
    }
  }, start)
  return { films, errors }
}
const welcomeFilm = (page: Page) => page.locator('.welcome-film')
const routeFilm = (page: Page) => page.locator('.scene[data-current] .route-film')
const time = (film: Locator) => film.evaluate((v: HTMLVideoElement) => v.currentTime)

async function plays(film: Locator) {
  await expect
    .poll(() => film.evaluate((v: HTMLVideoElement) => !v.paused && v.readyState > 2))
    .toBe(true)
  const from = await time(film)
  await expect.poll(async () => (await time(film)) !== from).toBe(true)
}
async function rests(film: Locator) {
  await expect.poll(() => film.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true)
  const from = await time(film)
  await film.page().waitForTimeout(400)
  expect(await time(film)).toBe(from)
}
/** Milliseconds from a click on the button to the pause of the welcome film. */
const pauseAfter = (page: Page, name: string) =>
  page.evaluate(
    (label) =>
      new Promise<number>((resolve, reject) => {
        const film = document.querySelector<HTMLVideoElement>('.welcome-film')!
        const button = [...document.querySelectorAll('button')].find(
          (b) => b.textContent.trim() === label,
        )!
        const since = performance.now()
        film.addEventListener('pause', () => resolve(performance.now() - since), { once: true })
        setTimeout(() => reject(Error('The film did not stop')), 10_000)
        button.click()
      }),
    name,
  )

test('a covered tab requests no film, and both films rest and return with it', async ({ page }) => {
  const { films, errors } = await prepare(page, { covered: true })
  await page.goto('/')
  const welcome = welcomeFilm(page)
  const poster = page.locator('.welcome-poster')
  await expect(poster).toHaveAttribute('src', '/scenes/auftakt.webp')
  await expect(poster).toHaveCSS('opacity', '1')
  await expect(page.locator('.welcome-map .city[data-on] svg')).toBeVisible()
  await rests(welcome)
  expect(films).toEqual([])
  await tab(page, false)
  await plays(welcome)
  await tab(page, true)
  await rests(welcome)
  // Leaving the welcome page behind a covered tab neither fades nor fetches the route.
  await enter(page)
  await rests(welcome)
  await rests(routeFilm(page))
  await expect(routeFilm(page)).not.toHaveAttribute('src', /.+/)
  expect(films).not.toContain('/scenes/city-day.mp4')
  await tab(page, false)
  await plays(routeFilm(page))
  await rests(welcome)
  await tab(page, true)
  await rests(routeFilm(page))
  // Quick changes interrupt attempts that are still pending. The last state counts.
  await page.evaluate(() => {
    const { cover } = (window as unknown as { tab: Tab }).tab
    for (const on of [false, true, false, true, false]) cover(on)
  })
  await plays(routeFilm(page))
  expect(errors).toEqual([])
})

test('both films follow the reduced motion setting while the app is open', async ({ page }) => {
  const { films, errors } = await prepare(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const welcome = welcomeFilm(page)
  await rests(welcome)
  await enter(page)
  await rests(routeFilm(page))
  await page.keyboard.press('Escape')
  expect(films).toEqual([])
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await plays(welcome)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await rests(welcome)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await plays(welcome)
  await enter(page)
  await plays(routeFilm(page))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await rests(routeFilm(page))
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.scene[data-current]')).toHaveAttribute('data-route', 'long')
  await expect(page.locator('.scene[data-current] img')).toHaveCSS('opacity', '1')
  await rests(routeFilm(page))
  expect(films).not.toContain('/scenes/long-day.mp4')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await plays(routeFilm(page))
  expect(errors).toEqual([])
})

test('the welcome film fades only into the route page and stops at once behind a dialog', async ({
  page,
}) => {
  await prepare(page)
  await page.goto('/')
  const welcome = welcomeFilm(page)
  await plays(welcome)
  expect(await pauseAfter(page, 'Hardware verbinden')).toBeLessThan(600)
  await expect(page.locator('dialog[open]')).toBeVisible()
  // Back to the front of a covered tab, the film behind the dialog still rests.
  await tab(page, true)
  await tab(page, false)
  await rests(welcome)
  await page.keyboard.press('Escape')
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await plays(welcome)
  expect(await pauseAfter(page, 'Workout starten')).toBeGreaterThan(850)
  await plays(routeFilm(page))
  await page.keyboard.press('m')
  await expect(page.locator('dialog[open]')).toBeVisible()
  await rests(routeFilm(page))
  await tab(page, true)
  await tab(page, false)
  await rests(routeFilm(page))
  await page.keyboard.press('Escape')
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await plays(routeFilm(page))
})

test('a refused film leaves the poster and is tried again when the tab returns', async ({ page }) => {
  const { errors } = await prepare(page, { refuse: true })
  const refuse = (on: boolean) =>
    page.evaluate((value) => void ((window as unknown as { tab: Tab }).tab.refuse = value), on)
  await page.goto('/')
  const welcome = welcomeFilm(page)
  await rests(welcome)
  await expect(welcome).toBeVisible()
  await refuse(false)
  await tab(page, true)
  await tab(page, false)
  await plays(welcome)
  await refuse(true)
  await enter(page)
  await rests(routeFilm(page))
  await expect(routeFilm(page)).not.toHaveAttribute('data-playing')
  await expect(page.locator('.scene[data-current] img')).toHaveCSS('opacity', '1')
  await refuse(false)
  await tab(page, true)
  await tab(page, false)
  await plays(routeFilm(page))
  await expect(routeFilm(page)).toHaveAttribute('data-playing')
  expect(errors).toEqual([])
})

test('a quick course change during the opening fade never plays three films at once', async ({
  page,
}) => {
  const { errors } = await prepare(page)
  await page.goto('/')
  const welcome = welcomeFilm(page)
  await plays(welcome)
  await page.evaluate(() => {
    document.addEventListener(
      'play',
      () => {
        const count = [...document.querySelectorAll('video')].filter((v) => !v.paused).length
        if (count > 2) document.documentElement.dataset.tooManyFilms = String(count)
      },
      true,
    )
  })
  await enter(page)
  await page.keyboard.press('ArrowRight')
  const film = routeFilm(page)
  await expect(film).toHaveAttribute('src', '/scenes/long-day.mp4')
  await plays(film)
  await expect(page.locator('html[data-too-many-films]')).toHaveCount(0)
  await rests(welcome)
  expect(errors).toEqual([])
})

test('a broken intro poster reveals the route until the intro can play', async ({ page }) => {
  const { films, errors } = await prepare(page, { covered: true })
  await page.setViewportSize({ width: 1024, height: 600 })
  await page.addInitScript(() => {
    Object.defineProperty(document, 'hasFocus', { value: () => false, configurable: true })
  })
  await page.route('**/scenes/auftakt.webp', (r) =>
    r.fulfill({ contentType: 'image/webp', body: 'broken' }),
  )
  await page.goto('/')
  const image = page.locator('.scene[data-current] img')
  await expect(image).toHaveCSS('opacity', '1')
  await expect(welcomeFilm(page)).toHaveCSS('opacity', '0')
  await expect(page.locator('.welcome-map .city[data-on] svg')).toBeHidden()
  const { x, width } = (await image.boundingBox())!
  expect(x + width).toBeGreaterThanOrEqual(1023)
  await tab(page, false)
  await rests(welcomeFilm(page))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.evaluate(() => {
    Object.defineProperty(document, 'hasFocus', { value: () => true })
    window.dispatchEvent(new FocusEvent('focus'))
  })
  await rests(welcomeFilm(page))
  expect(films).toEqual([])
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await plays(welcomeFilm(page))
  await expect(welcomeFilm(page)).toHaveCSS('opacity', '1')
  await expect(page.locator('.welcome-map .city[data-on] svg')).toBeVisible()
  expect(errors).toEqual([])
})

test('a legacy photo and a playing film each keep the rider in the portrait crop', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/scenes/long-day.jpg', (r) => r.abort())
  await page.goto('/')
  await enter(page)
  await page.keyboard.press('ArrowRight')
  const photo = page.locator('.scene[data-current] img')
  await expect(photo).toHaveAttribute('src', '/scenes/kaiserswerth.webp')
  await photo.evaluate((img: HTMLImageElement) => img.decode())
  const before = (await photo.boundingBox())!
  expect(before.x + before.width * 0.4).toBeCloseTo(384, 0)
  const film = routeFilm(page)
  await expect(film).not.toHaveAttribute('src', /.+/)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await plays(film)
  await expect(film).toHaveCSS('opacity', '1')
  await expect(film).not.toHaveCSS('transition-duration', '0s')
  const { x, width } = (await film.boundingBox())!
  expect(x + width * 0.707).toBeCloseTo(384, 0)
  expect(await photo.boundingBox()).toEqual(before)
  await page.locator('button.light').click()
  await expect(photo).toHaveAttribute('src', '/scenes/long-sunset.jpg')
  await photo.evaluate((img: HTMLImageElement) => img.decode())
  await plays(film)
  await expect(film).toHaveCSS('transition-duration', '0s')
  expect(await photo.boundingBox()).toEqual(await film.boundingBox())
})
