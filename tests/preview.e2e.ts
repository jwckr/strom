import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { enter } from './start'

const available = (name: string) => existsSync(join(process.env.STROM_DIST || 'dist', 'scenes', name))

async function preview(page: Page, id: string, light = 'day') {
  const scene = page.locator('.scene[data-current]')
  await expect(scene).toHaveAttribute('data-route', id)
  const name = id + '-' + light
  const film = scene.locator('video.route-film')
  if (available(name + '.mp4')) {
    await expect(film).toHaveAttribute('src', '/scenes/' + name + '.mp4')
    return true
  }
  const image = scene.locator('img')
  await expect(film).toHaveCount(0)
  await expect(image).toHaveCSS('opacity', '1')
  if (
    (id === 'haxterberg' || id === 'grafenberg' || id === 'seentour') &&
    !available(name + '.jpg') &&
    !available(name + '.webp')
  )
    await expect(image).toHaveAttribute('src', /^data:image\/svg\+xml,/)
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  return false
}

test('plays only the chosen route and leaves the terrain and WebGL cold while browsing', async ({
  page,
}) => {
  test.setTimeout(60_000)
  const loads: string[] = []
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname
    if (path.startsWith('/scenes/') && !available(path.slice('/scenes/'.length))) loads.push(path)
    if (
      /\/(terrain|havel-terrain|twin|facades|paderborn|grafenberg)\/|\/assets\/(paderborn|grafenberg|seentour)-(relief|umgebung|fahrbahn|wald)-/.test(
        req.url(),
      )
    )
      loads.push(req.url())
  })
  await page.addInitScript(() => {
    Object.defineProperty(window, 'contexts', { value: [] })
    HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
      apply(target, node, args) {
        if (String(args[0]).includes('webgl'))
          (window as unknown as { contexts: string[] }).contexts.push(args[0])
        return Reflect.apply(target, node, args)
      },
    })
  })
  await page.goto('/')
  await enter(page)
  const main = page.locator('main')
  const film = page.locator('.scene[data-current] video.route-film')
  for (const [light, button] of [
    ['day', 'Tageslicht'],
    ['sunset', 'Abendlicht'],
    ['dusk', 'Blaue Stunde'],
  ] as const) {
    for (const [id, index] of [
      ['city', 0],
      ['long', 1],
      ['north', 2],
      ['grafenberg', 3],
      ['havel', 4],
      ['haxterberg', 5],
      ['seentour', 6],
    ] as const) {
      const selector = page.locator('.route-shapes button').nth(index)
      if ((await selector.getAttribute('aria-pressed')) !== 'true') await selector.click()
      await expect(page.getByRole('button', { name: 'Losfahren', exact: true })).toBeEnabled()
      await expect(main).toHaveAttribute('data-world', 'idle')
      if (!(await preview(page, id, light))) continue
      await expect
        .poll(() =>
          film.evaluate(
            (v: HTMLVideoElement) =>
              !v.paused &&
              v.currentTime > 0.15 &&
              v.videoWidth === 1600 &&
              v.videoHeight === 900 &&
              v.muted &&
              v.loop,
          ),
        )
        .toBe(true)
      await expect(page.locator('video.route-film')).toHaveCount(1)
    }
    await page.getByRole('button', { name: button, exact: true }).click()
  }
  expect(loads).toEqual([])
  expect(await page.evaluate(() => (window as unknown as { contexts: string[] }).contexts)).toEqual([])
})

test('lets a new rider set personal Zone 2 limits and keep the guide switched off', async ({ page }) => {
  await page.goto('/')
  await enter(page)
  const toggle = page.getByRole('switch', { name: 'Zone 2 anzeigen' })
  await expect(toggle).not.toBeChecked()
  await toggle.click()
  const form = page.getByRole('dialog', { name: 'Einstellungen' })
  await expect(form.getByRole('switch', { name: 'Zone 2 anzeigen' })).toBeChecked()
  const lower = form.getByLabel('Untergrenze', { exact: true })
  const upper = form.getByLabel('Obergrenze', { exact: true })
  await expect(lower).toHaveValue('')
  await expect(upper).toHaveValue('')
  await lower.fill('142')
  await upper.fill('122')
  const save = form.getByRole('button', { name: 'Speichern' })
  await save.click()
  await expect(form.getByRole('alert')).toBeVisible()
  await lower.fill('110')
  await upper.fill('130')
  await save.click()
  await expect(form).not.toBeVisible()
  await expect(toggle).toBeChecked()
  await expect(page.locator('.home-zone')).toContainText('110–130 bpm')
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await page.reload()
  await enter(page)
  await expect(toggle).not.toBeChecked()
  await toggle.click()
  await expect(toggle).toBeChecked()
  await expect(form).not.toBeVisible()
})
test('keeps the poster under reduced motion and when video is unavailable', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/scenes/*-day.mp4', (route) => route.abort())
  await page.goto('/')
  await enter(page)
  const film = page.locator('.scene[data-current] .route-film')
  if (available('city-day.mp4')) await expect(film).not.toHaveAttribute('src', /.+/)
  else await expect(film).toHaveCount(0)
  await expect(page.locator('.scene[data-current] img')).toHaveCSS('opacity', '1')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  if (await preview(page, 'city'))
    await expect.poll(() => film.evaluate((v: HTMLVideoElement) => v.error !== null)).toBe(true)
  await expect(page.locator('.scene[data-current] img')).toHaveCSS('opacity', '1')
  await expect(page.getByRole('button', { name: 'Losfahren', exact: true })).toBeEnabled()
})

test('keeps the riding scene underneath quick selections and opens the course now shown', async ({
  page,
}) => {
  await page.goto('/')
  await enter(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const start = button('Losfahren')
  const main = page.locator('main')
  // When entering Paderborn directly, the Rhine is also its neighbour on the right.
  // It must remain full width until the Paderborn image covers it.
  await page.evaluate(() => {
    const city = document.querySelector<HTMLElement>('.scene[data-route="city"]')!
    const sample = () => {
      if (!city.hasAttribute('data-current')) return
      const { left, right } = city.getBoundingClientRect()
      if (left > 0 || right < innerWidth / 2) city.dataset.offscreen = 'true'
      requestAnimationFrame(sample)
    }
    sample()
  })
  await button('Paderborner Seentour').click()
  await expect(page.locator('.scene[data-route=seentour]')).toHaveAttribute('data-current', 'true')
  await expect(page.locator('.scene[data-offscreen]')).toHaveCount(0)

  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await preview(page, 'long')
  await expect(start).toBeEnabled()

  await button('Löricker Runde').click()
  await expect(button('Löricker Runde')).toHaveAttribute('aria-pressed', 'true')
  await button('Große Rheinschleife').click()
  await expect(start).toBeEnabled()
  await preview(page, 'long')

  await button('Havelrunde').click()
  await expect(button('Havelrunde')).toHaveAttribute('aria-pressed', 'true')
  await button('Strecke').click()
  const map = page.getByRole('dialog', { name: 'Strecken' })
  await expect(map.getByRole('radio', { name: 'Havelrunde' })).toBeChecked()
  await page.keyboard.press('Escape')
  const playing = await preview(page, 'havel')
  await expect(page.locator('video.route-film')).toHaveCount(playing ? 1 : 0)
  await expect(main).toHaveAttribute('data-world', 'idle')
})
