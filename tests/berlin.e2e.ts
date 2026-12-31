import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureError } from '../tools/rides/diagnostics.mjs'
import { journal } from './journal'
import { enter, startAt, tryRoute } from './start'

test('previews Berlin without loading its 3D world, rides the Willi and replays it from Düsseldorf', async ({
  page,
}) => {
  test.setTimeout(155_000)
  const errors: string[] = []
  const downloads = new Set<string>()
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('console', (item) => captureError(errors, item))
  page.on('request', (req) => downloads.add(new URL(req.url()).pathname))
  const main = page.locator('main')
  const ready = async (label: string) => {
    await expect(main).toHaveAttribute('data-scene', 'ready', { timeout: 45_000 })
    await expect(page.locator('canvas.world')).toHaveCount(1)
    await expect(page.locator('canvas.world')).toHaveAttribute('aria-label', '3D-Fahrt · ' + label)
  }
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const click = (name: string) => button(name).click()
  const plan = page.getByRole('dialog', { name: 'Strecken' })
  const stop = (name: RegExp) => plan.getByRole('radio', { name })
  const place = plan.getByTestId('route-place')
  const pack = '/havel-terrain/grunewald-v1.bin'
  await page.goto('/')
  await ready('Rheinrunde')
  await enter(page)
  await click('Strecke')
  await stop(/^Havelrunde/).click()
  await expect(plan.getByRole('img', { name: 'Streckenkarte · Havelrunde' })).toBeVisible()
  await expect(plan.getByText('© OpenStreetMap contributors')).toBeVisible()
  await expect(plan.getByRole('radiogroup', { name: 'Strecke wählen' }).getByRole('radio')).toHaveCount(
    7,
  )
  await click('Alle Orte')
  await stop(/^Fähre Lindwerder /).click()
  await expect(place).toHaveText('Start: Fähre Lindwerder')
  await stop(/^Rheinrunde/).click()
  await stop(/^Jachthafen /).click()
  await stop(/^Havelrunde/).click()
  await expect(stop(/^Fähre Lindwerder /)).toBeChecked()
  const original = page.viewportSize()!
  for (const [width, height] of [
    [390, 844],
    [360, 675],
    [1056, 660],
  ]) {
    await page.setViewportSize({ width, height })
    await expect(stop(/^Fähre Lindwerder /)).toBeInViewport({ ratio: 0.97 })
    await expect(plan.getByRole('button', { name: 'Hier starten' })).toBeInViewport({ ratio: 0.97 })
  }
  await page.setViewportSize(original)
  await click('Orte schließen')
  await page.keyboard.press('Escape')
  expect(downloads.has(pack)).toBe(false)
  await expect(page).toHaveTitle('Strom — Düsseldorf')
  await expect(button('Rheinrunde')).toHaveAttribute('aria-pressed', 'true')
  await click('Havelrunde')
  await expect(page).toHaveTitle('Strom — Berlin')
  await ready('Havelrunde')
  expect(downloads.has(pack)).toBe(false)
  expect(downloads.has('/havelstadt/stadt.bin')).toBe(false)
  await click('Strecke')
  await startAt(page, /^Blick zum Grunewaldturm /)
  await tryRoute(page)
  await expect(main).toHaveAttribute('data-world', 'ready', { timeout: 45_000 })
  for (const asset of [pack, '/havelstadt/stadt.bin'])
    expect(downloads.has(asset)).toBe(existsSync(join(process.env.STROM_DIST || 'dist', asset)))
  await expect(main).toHaveAttribute('data-phase', 'riding')
  await expect(page.locator('.location')).toContainText('Willi')
  await expect(page.locator('.climb-note')).toContainText('hm übrig')
  await expect(page.getByRole('img', { name: 'Anstieg · Willi' })).toBeVisible()
  await expect(page.locator('.mini-map .map-art')).toHaveAttribute(
    'aria-label',
    'Streckenkarte · Havelrunde',
  )
  await expect.poll(async () => (await journal(page))[1].length, { timeout: 18_000 }).toBeGreaterThan(0)
  await click('Beenden')
  await click('Fahrt speichern')
  await expect(button('3D-Rückblick')).toBeVisible()
  const saved = await journal(page)
  const [[entry], chunks] = saved
  expect(entry).toMatchObject({ route: 'havel', source: 'demo', status: 'saved', startM: 11184 })
  expect(entry.state.frame.ascentM).toBeGreaterThan(0)
  expect(chunks[0].samples[0].gradePercent).toBeGreaterThan(4)
  expect(chunks[0].samples[0].gradePercent).toBeLessThan(6)
  await click('Fahren')
  await page.reload()
  await ready('Havelrunde')
  await enter(page)
  await click('Rheinrunde')
  await ready('Rheinrunde')
  await click('Dashboard')
  await click('Probefahrten')
  await page
    .getByRole('group', { name: 'Strecke filtern' })
    .getByRole('button', { name: 'Havelrunde' })
    .click()
  await expect(page.locator('.dash-row')).toHaveCount(1)
  await page.locator('.dash-row').first().click()
  await click('3D-Rückblick')
  await expect(page).toHaveTitle('Strom — Berlin')
  await ready('Havelrunde')
  await click('Zur Auswertung')
  await expect(page).toHaveTitle('Strom — Düsseldorf')
  await click('Fahren')
  await ready('Rheinrunde')
  expect(await journal(page)).toEqual(saved)
  expect(errors).toEqual([])
})
