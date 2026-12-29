import { test, expect } from '@playwright/test'
import { enter } from './start'

test('switches page and discards an unsaved kit even if the studio is still arriving', async ({
  page,
}) => {
  test.setTimeout(80000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let arrivals = 0
  await page.route(/\/assets\/(?:Studio|studio\.worker)-[^/]+\.js(?:\?.*)?$/, async (route) => {
    arrivals++
    await gate
    await route.continue()
  })
  const menu = page.getByRole('navigation', { name: 'Hauptmenü' }).last()
  const switchTo = (name: string) => menu.getByRole('button', { name, exact: true }).click()
  const choice = (name: string) => page.getByRole('button', { name, exact: true })
  const studio = page.locator('dialog[open] .fit-photo canvas[data-ready]')
  const main = page.locator('main')
  try {
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    await enter(page)
    await switchTo('Umkleide')
    await choice('Gelbes Trikot').click()
    await expect.poll(() => arrivals).toBeGreaterThan(0)
    await expect(studio).toHaveCount(0)
    await switchTo('Dashboard')
    await switchTo('Umkleide')
    await expect(choice('Einfarbig')).toHaveAttribute('aria-pressed', 'true')
    await switchTo('Strecke')
    await expect(menu.locator('[aria-current]')).toHaveText('Strecke')
  } finally {
    release()
  }
  await expect(main).toHaveAttribute('data-world', 'idle')
  await switchTo('Umkleide')
  await expect(studio).toBeVisible({ timeout: 20000 })
  await expect(page.locator('dialog[open]')).toHaveCount(1)
  await expect(choice('Einfarbig')).toHaveAttribute('aria-pressed', 'true')
  await choice('Gelbes Trikot').click()
  await choice('Anziehen').click()
  await expect(main).toHaveAttribute('data-view', 'home')
  await switchTo('Umkleide')
  await expect(studio).toBeVisible({ timeout: 20000 })
  await expect(choice('Gelbes Trikot')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(main).toHaveAttribute('data-world', 'idle')
  expect(errors).toEqual([])
})
