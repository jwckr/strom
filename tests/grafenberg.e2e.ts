import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { circuits } from '../src/world/course'
import { expect, test } from '@playwright/test'
import { captureError } from '../tools/rides/diagnostics.mjs'
import { journal } from './journal'
import { enter, startAt, tryRoute } from './start'

const title = 'Grafenberger Bergrunde'

test('picks the climb on the Düsseldorf map, climbs, saves and replays the ride', async ({ page }) => {
  test.setTimeout(135_000)
  const errors: string[] = []
  const model = 'grafenberg/ufer.bin'
  const packaged = existsSync(join(process.env.STROM_DIST || 'dist', model))
  let requested = false
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/' + model) requested = true
  })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (item) => captureError(errors, item))
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const main = page.locator('main')
  const ready = async () => {
    await expect(main).toHaveAttribute('data-world', 'ready', { timeout: 45_000 })
    await expect(page.locator('canvas.world')).toHaveAttribute('aria-label', '3D-Fahrt · ' + title)
  }
  await page.goto('/')
  await enter(page)
  await button(title).click()
  await expect(page).toHaveTitle('Strom — Düsseldorf')
  await expect(button(title)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.scene[data-current] img')).toHaveCSS('opacity', '1')
  await expect(main).toHaveAttribute('data-world', 'idle')
  await button('Strecke').click()
  const plan = page.getByRole('dialog', { name: 'Strecken' })
  await expect(plan.getByRole('img', { name: 'Streckenkarte · ' + title })).toBeVisible()
  await expect(plan.getByTestId('route-place')).toContainText('ARAG-Tower')
  // Keep the new two-line title, the place picker and the elevation strip apart.
  const desktop = page.viewportSize()!
  for (const [width, height] of [
    [900, 1025],
    [320, 568],
    [680, 320],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height })
    await expect(button('Hier starten')).toBeInViewport({ ratio: 1 })
    await expect(button('Alle Orte')).toBeInViewport({ ratio: 1 })
    await expect
      .poll(() =>
        plan.evaluate((root) => {
          const box = (selector: string) => root.querySelector(selector)!.getBoundingClientRect()
          return box('.route-go').bottom <= box('.route-scrub').top
        }),
      )
      .toBe(true)
  }
  await startAt(page, /^Fahneburgstraße /)
  await page.setViewportSize(desktop)
  await tryRoute(page)
  await ready()
  expect(requested).toBe(packaged)
  await expect(main).toHaveAttribute('data-phase', 'riding')
  await expect(page.locator('.location')).toContainText('Fahneburgstraße')
  await expect(page.getByRole('img', { name: 'Anstieg · Côte de Grafenberg' })).toBeVisible()
  await expect(page.locator('.mini-map .map-art')).toHaveAttribute(
    'aria-label',
    'Streckenkarte · ' + title,
  )
  await expect.poll(async () => (await journal(page))[1].length, { timeout: 18_000 }).toBeGreaterThan(0)
  await button('Beenden').click()
  await button('Fahrt speichern').click()
  await expect(button('3D-Rückblick')).toBeVisible()
  const [[entry], chunks] = await journal(page)
  expect(entry).toMatchObject({ route: 'grafenberg', source: 'demo', status: 'saved' })
  const climbStart = circuits.grafenberg.splits.find((s) => s.name === 'Fahneburgstraße')!.at
  expect(entry.startM).toBeCloseTo(climbStart, 1)
  expect(chunks[0].samples[0].gradePercent).toBeGreaterThan(0)
  await button('3D-Rückblick').click()
  await ready()
  await button('Zur Auswertung').click()
  await button('Fahren').click()
  await page.reload()
  await expect(page).toHaveTitle('Strom — Düsseldorf')
  await enter(page)
  await button('Strecke').click()
  // A finished demo consumes its planned start. A fresh choice survives a reload.
  await expect(plan.getByTestId('route-place')).toContainText('ARAG-Tower')
  await startAt(page, /^Gerresheim /)
  await expect(button(title)).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await enter(page)
  await button('Strecke').click()
  await expect(plan.getByTestId('route-place')).toContainText('Gerresheim')
  expect((await journal(page))[0][0]).toMatchObject({ route: 'grafenberg', startM: entry.startM })
  expect(errors).toEqual([])
})
