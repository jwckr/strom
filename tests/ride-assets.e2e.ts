import { expect, test } from '@playwright/test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import routes from '../entdecken/routes.json' with { type: 'json' }
import { enter, tryRoute } from './start'

// Run with a bare checkout as well as either pack. A successful ride alone
// would miss requests for optional data that was absent at build time.
for (const title of [
  'Rheinrunde',
  'Große Rheinschleife',
  'Löricker Runde',
  'Havelrunde',
  'Haxterberg und Almetal',
  'Grafenberger Bergrunde',
  'Paderborner Seentour',
]) {
  test('starts without failed asset requests · ' + title, async ({ page }) => {
    test.setTimeout(100_000)
    const errors = new Set<string>()
    page.on('response', (response) => {
      if (response.status() >= 400)
        errors.add(response.status() + ' ' + new URL(response.url()).pathname)
    })
    page.on('pageerror', (error) => errors.add(error.message))
    await page.goto('/')
    await enter(page)
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const main = page.locator('main')
    if ((await button(title).getAttribute('aria-pressed')) !== 'true') await button(title).click()
    await tryRoute(page)
    await expect(main).toHaveAttribute('data-world', 'ready', { timeout: 60_000 })
    await expect(page.locator('canvas.world')).toHaveAttribute('aria-label', '3D-Fahrt · ' + title)
    await expect(main).toHaveAttribute('data-phase', 'riding')
    await expect(page.getByRole('group', { name: 'Fahrzeit' }).locator('b')).not.toHaveText('00:00:00')
    await button('Beenden').click()
    expect([...errors]).toEqual([])
  })
}

for (const width of [1440, 390]) {
  test(
    'the local tour shows the seven route maps with the installed media at ' + width,
    async ({ page }) => {
      const installed = (name: string) => existsSync(join(process.env.STROM_DIST ?? 'dist', name))
      const errors = new Set<string>()
      page.on('pageerror', (error) => errors.add(error.message))
      page.on('response', (response) => {
        if (response.status() >= 400) errors.add(new URL(response.url()).pathname)
      })
      await page.setViewportSize({ width, height: 844 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto('/entdecken/')
      const choices = page.locator('.courses button')
      await expect(choices).toHaveCount(7)
      if (!installed('panorama/rider.webp') && !installed('panorama/lights.json'))
        await expect(page.locator('.stage')).toHaveClass(/empty/)
      if (
        !installed('scenes/auftakt.mp4') &&
        !installed('scenes/auftakt.webp') &&
        !installed('panorama/fahrt.mp4')
      )
        await expect(page.locator('.cinema')).toBeHidden()
      const cover = page.locator('.cover')
      for (const [i, route] of routes.entries()) {
        const choice = choices.nth(i)
        await expect(choice).toContainText(route.name)
        await choice.click()
        await expect(page.locator('.selected h3')).toHaveText(route.name)
        await expect(page.locator('.selected .km')).toHaveText(route.km.replace('.', ','))
        await expect(page.locator('.selected .up')).toHaveText(String(route.rise))
        await expect(cover.locator('.trace path')).toHaveAttribute('d', route.d)
        const key = await cover.getAttribute('data-motif')
        if (
          !installed('scenes/' + key + '.jpg') &&
          !installed('scenes/' + key + '.mp4') &&
          !installed('panorama/' + key + '.webp')
        ) {
          await expect(cover).toHaveClass(/map-only/)
          await expect(cover.locator('.route-film-toggle')).toBeHidden()
          await expect(cover.locator('img')).toBeHidden()
        }
      }
      await page.locator('.locale').click()
      await expect(page.locator('.intro')).toContainText('Seven loops')
      await expect(page.locator('.selected p')).toContainText('Ride from Maspernplatz')
      await expect(page.locator('.selected .km')).toHaveText('25.88')
      await choices.last().press('ArrowLeft')
      await expect(page.locator('.selected p')).toContainText('Climb to the racecourse')
      await expect(page.locator('.selected .km')).toHaveText('22.04')
      await page.locator('.locale').click()
      await expect(page.locator('.selected p')).toContainText('Hinauf zur Galopprennbahn')
      await expect(page.locator('.early')).toContainText('experimentell')
      expect([...errors]).toEqual([])
    },
  )
}

test('a panorama outage leaves a static title and a working local app link', async ({ page }) => {
  const format = { width: 390, height: 844 }
  await page.setViewportSize(format)
  await page.route('**/panorama/*', (r) => r.fulfill({ status: 404 }))
  await page.goto('/entdecken/')
  await expect(page.locator('.caption')).toBeHidden()
  await expect(page.locator('.cyclist')).toBeHidden()
  await expect(page.locator('.stage footer button:visible')).toHaveCount(0)
  await expect(page.locator('.stage .locale')).toBeVisible()
  await expect(page.getByRole('heading', { name: /Strom Urban Indoor Cycling/i })).toBeVisible()
  expect(await page.evaluate(() => document.querySelector('.journey')!.clientHeight)).toBe(format.height)
  const open = page.getByRole('link', { name: 'App öffnen' })
  await expect(open).toHaveAttribute('href', '/')
  await page.keyboard.press('Tab')
  await expect(page.locator('.locale')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(open).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('region', { name: 'Startseite' })).toBeVisible()
})
