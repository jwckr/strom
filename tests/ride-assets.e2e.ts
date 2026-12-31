import { expect, test } from '@playwright/test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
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
    'the local tour shows the five route maps with the installed media at ' + width,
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
      await expect(choices).toHaveCount(5)
      if (!installed('panorama/rider.webp') && !installed('panorama/lights.json'))
        await expect(page.locator('.stage')).toHaveClass(/empty/)
      if (
        !installed('scenes/auftakt.mp4') &&
        !installed('scenes/auftakt.webp') &&
        !installed('panorama/fahrt.mp4')
      )
        await expect(page.locator('.cinema')).toBeHidden()
      for (const choice of await choices.all()) {
        await choice.click()
        await expect(page.locator('.selected h3')).toHaveText(
          (await choice.locator('strong').textContent())!,
        )
        await expect(page.locator('.cover .trace path')).toHaveAttribute('d', /^M/)
      }
      if (!installed('scenes/haxterberg-day.jpg') && !installed('scenes/haxterberg-day.mp4')) {
        await expect(page.locator('.cover')).toHaveClass(/map-only/)
        await expect(page.locator('.route-film-toggle')).toBeHidden()
        await expect(page.locator('.cover img')).toBeHidden()
      }
      await expect(page.locator('.early')).toContainText('experimentell')
      expect([...errors]).toEqual([])
    },
  )
}
