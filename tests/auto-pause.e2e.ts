import { expect, test } from '@playwright/test'
import { enter, linkTrainer } from './start'
import { trainingRig } from './trainingRig'
import { journal } from './journal'

test('coast to a stop, restart by pedalling and finish without waking the ride', async ({ page }) => {
  test.setTimeout(115_000)
  const errors: Error[] = []
  page.on('pageerror', (err) => errors.push(err))
  const rig = await trainingRig(page)
  const app = page.locator('main')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const atRest = page.getByText('Automatische Pause · Zum Fortsetzen treten', { exact: true })
  await page.goto('/')
  await rig.update({ power: 0 })
  await enter(page)
  await linkTrainer(page)
  await page.getByRole('dialog').getByRole('button', { name: 'Losfahren', exact: true }).click()
  await expect(app).toHaveAttribute('data-world', 'ready', { timeout: 65_000 })
  await expect(app).toHaveAttribute('data-phase', 'waiting')
  await expect(atRest).toHaveCount(0)

  async function push() {
    await rig.update({ power: 1 })
    await expect(app).toHaveAttribute('data-phase', 'riding')
    await rig.update({ power: 0 })
    await expect(atRest).toBeVisible({ timeout: 15_000 })
    await expect(button('Beenden')).toBeVisible()
    await expect(app).toHaveAttribute('data-phase', 'waiting')
  }
  await push()
  await expect.poll(async () => (await journal(page))[0][0]?.state.frame.speedMps).toBe(0)
  const first = (await journal(page))[0][0].state.frame
  expect(first.distanceM).toBeGreaterThan(0)
  // Two real seconds with 10 more BLE packets should add only to pause time.
  await page.waitForTimeout(2000)
  await expect(atRest).toBeVisible()
  await push()
  await button('Beenden').click()
  await rig.update({ power: 90 })
  await expect(button('Fahrt speichern')).toBeVisible()
  await expect(app).toHaveAttribute('data-phase', 'paused')
  await button('Fahrt speichern').click()
  await expect.poll(async () => (await journal(page))[0][0]?.status).toBe('saved')
  const [[entry]] = await journal(page)
  expect(entry.pauses).toHaveLength(1)
  expect(entry.pauses[0].at).toBeCloseTo(first.seconds, 4)
  expect(entry.pauses[0].duration).toBeGreaterThanOrEqual(1.95)
  expect(entry.state.frame.distanceM).toBeGreaterThan(first.distanceM)
  expect(entry.state.frame.speedMps).toBe(0)
  expect(await rig.writes()).toEqual([])
  expect(errors).toEqual([])
})
