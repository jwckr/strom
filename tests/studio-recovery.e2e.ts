import { test, expect, type Page } from '@playwright/test'
import { enter } from './start'

const switchTo = (page: Page, name: string) =>
  page
    .getByRole('navigation', { name: 'Hauptmenü' })
    .last()
    .getByRole('button', { name, exact: true })
    .click()
const ready = async (page: Page) => {
  await expect(page.locator('.fit-photo canvas[data-ready]')).toBeVisible({ timeout: 18000 })
  await expect(page.locator('.fitting [data-ready][data-kit]')).toHaveCount(7, { timeout: 15000 })
}
/** Exercise the WebGL-on-page path as well as the worker covered in kit-room-motion. */
const onPage = (page: Page) =>
  page.addInitScript(() => Reflect.deleteProperty(window, 'ImageBitmapRenderingContext'))
const lose = async (page: Page) => {
  const canvas = await page.locator('.fit-stage canvas[data-ready]').elementHandle()
  await canvas!.evaluate((el) => {
    const gl = (el as HTMLCanvasElement).getContext('webgl2')!
    gl.getExtension('WEBGL_lose_context')!.loseContext()
  })
  await page.waitForFunction((el) => !el.isConnected, canvas!)
}

test('a silent print worker still leaves a complete kit room', async ({ page }) => {
  test.setTimeout(50000)
  let stalled = 0
  await page.route('**/jerseyPrints.worker*', async (route) => {
    stalled++
    await route.fulfill({ contentType: 'text/javascript', body: 'self.onmessage=()=>{}' })
  })
  await onPage(page)
  await page.goto('/')
  await enter(page)
  await switchTo(page, 'Umkleide')
  await ready(page)
  expect(stalled).toBe(1)
})

test('the first loss restores the outfit and the second leaves a working menu', async ({ page }) => {
  test.setTimeout(70000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: 1280, height: 744 })
  await onPage(page)
  await page.goto('/')
  await enter(page)
  await switchTo(page, 'Umkleide')
  await ready(page)
  const pick = (name: string) => page.getByRole('button', { name, exact: true })
  const yellow = pick('Gelbes Trikot')
  await yellow.click()
  await expect(yellow).toHaveAttribute('aria-pressed', 'true')
  await lose(page)
  await ready(page)
  await expect(yellow).toHaveAttribute('aria-pressed', 'true')
  await lose(page)
  await expect(page.locator('.fit-photo p')).toBeVisible()
  await pick('Düsseldorf 1288').click()
  // Even after the debounce, clicking in the empty studio must not pick
  // a body part or a tube from the defunct scene.
  await page.waitForTimeout(200)
  await page.mouse.click(1000, 420)
  await expect(page.locator('.fitting .lane-title [aria-pressed=true]')).toHaveText(/Trikot/i)
  await switchTo(page, 'Strecke')
  await switchTo(page, 'Umkleide')
  await ready(page)
  expect(errors).toEqual([])
})

test('a silent studio worker hands the outfit to the page and lets the user keep navigating', async ({
  page,
}) => {
  test.setTimeout(40000)
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  let workers = 0
  await page.route('**/studio.worker*.js', async (route) => {
    workers++
    await route.fulfill({ contentType: 'text/javascript', body: 'self.onmessage=()=>{}' })
  })
  await page.goto('/')
  await enter(page)
  await switchTo(page, 'Umkleide')
  const yellow = page.getByRole('button', { name: 'Gelbes Trikot', exact: true })
  await yellow.click()
  await expect(yellow).toHaveAttribute('aria-pressed', 'true')
  await ready(page)
  expect(workers).toBeGreaterThan(0)
  expect(
    await page
      .locator('.fit-stage canvas')
      .evaluate((c) => !!(c as HTMLCanvasElement).getContext('webgl2')),
  ).toBe(true)
  await switchTo(page, 'Dashboard')
  await switchTo(page, 'Umkleide')
  await ready(page)
  await expect(yellow).toHaveAttribute('aria-pressed', 'false')
  expect(errors).toEqual([])
})
