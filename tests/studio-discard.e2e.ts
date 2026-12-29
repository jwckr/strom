import { test, expect } from '@playwright/test'
import { enter } from './start'

test('discarding an outfit leaves the saved rider ready on a quick return', async ({ page }) => {
  test.setTimeout(50000)
  await page.goto('/')
  await enter(page)
  const nav = page.getByRole('navigation', { name: 'Hauptmenü' }).last()
  const go = (name: string) => nav.getByRole('button', { name, exact: true }).click()
  const ready = '.fit-photo canvas[data-ready]'
  await go('Umkleide')
  await expect(page.locator(ready)).toBeVisible({ timeout: 18000 })
  await expect(page.locator('.fitting [data-ready][data-kit]')).toHaveCount(7, { timeout: 16000 })
  const yellow = page.getByRole('button', { name: 'Gelbes Trikot', exact: true })
  await yellow.click()
  // Let the debounced edit reach the model before discarding it.
  await page.waitForTimeout(500)
  await expect(yellow).toHaveAttribute('aria-pressed', 'true')
  await go('Strecke')
  await expect(page.locator('dialog[open] .fit-photo')).toHaveCount(0)
  const ticks = await page.evaluateHandle((selector) => {
    let blank = 0,
      frame = 0
    const sample = () => {
      if (document.querySelector('dialog[open] .fit-photo')) {
        if (document.querySelector('dialog[open] ' + selector)) return
        blank++
      }
      frame = requestAnimationFrame(sample)
    }
    sample()
    return () => {
      cancelAnimationFrame(frame)
      return blank
    }
  }, ready)
  await go('Umkleide')
  await expect(page.locator(ready)).toBeVisible({ timeout: 15000 })
  await expect(yellow).toHaveAttribute('aria-pressed', 'false')
  // An extra menu frame may precede the canvas. Do not spend the
  // transition rebuilding the same rider, even with a slow display.
  expect(await ticks.evaluate((read) => read())).toBeLessThanOrEqual(3)
  await ticks.dispose()
})
