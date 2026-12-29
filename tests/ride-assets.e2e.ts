import { expect, test } from '@playwright/test'
import { enter, tryRoute } from './start'

// Run with a bare checkout as well as either pack. A successful ride alone
// would miss requests for optional data that was absent at build time.
for (const title of [
  'Rheinrunde',
  'Große Rheinschleife',
  'Löricker Runde',
  'Havelrunde',
  'Haxterberg und Almetal',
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
