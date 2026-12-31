import { expect, test, type Page } from '@playwright/test'
import { RideEngine } from '../src/ride'
import type { Entry } from '../src/storage/journal'
import { circuits } from '../src/world/course'
import { guidedPacing, storeWorkout, type Plan } from '../src/workout'
import { rig as control } from '../src/workout/testing'
import { insertRide, journal } from './journal'
import { enter, linkTrainer } from './start'
import { trainingRig } from './trainingRig'

const zone = { min: 130, max: 145 }
const day = 86_400_000
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
async function snapshot(page: Page, name: string) {
  if (!process.env.URBAN_OUT) return
  // Page transitions and the lanes come to rest first.
  await page.waitForTimeout(2500)
  await page.screenshot({ path: process.env.URBAN_OUT + '/prognose-' + name + '.png' })
}

/** A synthetic zone 2 ride of 45 minutes. Watts and pulse settle, then the pulse drifts slightly. */
function recorded(id: string, days: number, watts: number, bpm: number, forecastW?: number) {
  const plan: Plan = {
    warmup: { goal: { kind: 'power', watts }, seconds: 300 },
    main: { goal: { kind: 'pulse', ...zone, startWatts: watts, pacing: guidedPacing }, seconds: 2100 },
    cooldown: { goal: { kind: 'power', watts: 55 }, seconds: 300 },
  }
  const course = control(plan, { heartRateBpm: bpm })
  course.ride(2700, 1)
  const engine = new RideEngine({ weightKg: 75, bikeKg: 8, ftp: 200 }, (m) => circuits.city.gradeAt(m))
  for (let s = 1; s <= 2700; s++) {
    const level = s < 300 ? 0.6 + (0.4 * s) / 300 : s > 2400 ? 0.5 : 1
    const powerW = Math.round(watts * level + ((s * 7) % 5) - 2)
    const heartRateBpm = Math.round(95 + (bpm - 95) * (1 - Math.exp(-s / 150)) + s / 1500)
    engine.advance(1, { powerW, heartRateBpm })
  }
  const startedAt = Date.now() - days * day
  const entry: Entry = {
    id,
    route: 'city',
    startM: 0,
    calibrated: true,
    source: 'trainer',
    startedAt,
    updatedAt: startedAt + 2_700_000,
    targetMinutes: 0,
    pauses: [],
    status: 'saved',
    revision: 1,
    workout: storeWorkout(course.state),
    ...(forecastW && { forecastW }),
    state: engine.snapshot(engine.samples.length),
  }
  return { entry, samples: engine.samples }
}

async function open(page: Page) {
  const rig = await trainingRig(page)
  await page.addInitScript(
    (pulseTarget) =>
      localStorage.setItem('strom.settings.1', JSON.stringify({ quality: 'eco', pulseTarget })),
    zone,
  )
  await page.goto('/')
  await expect(page.locator('main')).toHaveAttribute('data-scene', 'ready', { timeout: 40_000 })
  return rig
}

async function choosePulse(page: Page) {
  await button(page, 'Trainingsziel').click()
  await page
    .getByRole('group', { name: 'Zielmodus' })
    .getByRole('button', { name: 'Puls', exact: true })
    .click()
}

test('own rides fill in the watts, and the next session is ready with the same training', async ({
  page,
}) => {
  test.setTimeout(110_000)
  const rig = await open(page)
  for (const [i, [watts, bpm]] of [
    [115, 136],
    [110, 135],
    [115, 137],
  ].entries()) {
    const { entry, samples } = recorded('ride-' + i, 3 + 4 * i, watts, bpm)
    await insertRide(page, entry, samples)
  }
  await rig.update({ power: 0, pulse: 104 })
  await enter(page)
  await choosePulse(page)
  await button(page, '45 min').click()
  const main = page.locator('.training-outline .phase-main')
  await expect(main).toContainText('≈ 115 W')
  await expect(page.locator('.plan-tuning')).toContainText('Max. 130 W')
  await expect(page.locator('.plan-tuning')).toContainText('Aus 3 Fahrten, zuletzt')
  await snapshot(page, 'plan')

  // A typed value wins until the rider asks for the suggestion again.
  await button(page, 'Anpassen').click()
  await page.locator('input[name=start]').fill('90')
  await expect(page.locator('.plan-tuning')).not.toContainText('Aus 3 Fahrten')
  await button(page, 'Vorschlag ≈ 115 W').click()
  await expect(page.locator('input[name=start]')).toHaveValue('115')
  await expect(page.locator('input[name=cooldownW]')).toHaveValue('60')
  await button(page, 'Plan übernehmen').click()
  await expect(page.locator('.plan-opener')).toHaveText('Zone 2 · 45 min · ≈ 115 W')

  await linkTrainer(page)
  await page
    .getByRole('region', { name: 'Pulssensor' })
    .getByRole('button', { name: 'Verbinden', exact: true })
    .click()
  await page.getByRole('dialog').getByRole('button', { name: 'Losfahren', exact: true }).click()
  const start = page.getByRole('dialog', { name: 'Trainingsstart' })
  await expect(start).toBeVisible({ timeout: 65_000 })
  await expect(start.locator('.phase-main')).toContainText('≈ 115 W')
  await expect(start.locator('.program-source')).toContainText('Aus 3 Fahrten, zuletzt')
  await expect(start.getByRole('textbox', { name: 'Obergrenze in Watt' })).toHaveValue('130')
  await snapshot(page, 'start')
  expect(await rig.writes()).toEqual([])
  await button(page, 'Freigeben & fahren').click()
  await rig.update({ power: 70 })
  await expect(page.locator('main')).toHaveAttribute('data-phase', 'riding')
  await page.waitForTimeout(1200)
  await button(page, 'Rollensteuerung ausschalten').click()
  await button(page, 'Beenden').click()
  await button(page, 'Fahrt speichern').click()
  await expect
    .poll(async () =>
      (await journal(page))[0].filter((e) => e.forecastW === 115 && e.status === 'saved'),
    )
    .toHaveLength(1)

  // A new browser session keeps the training, but neither the trainer nor a permission.
  await page.evaluate(() => sessionStorage.clear())
  await page.reload()
  await enter(page)
  await expect(page.locator('.plan-opener')).toHaveText('Zone 2 · 45 min · ≈ 115 W')
  await snapshot(page, 'startseite')
  await button(page, 'Trainingsziel').click()
  await expect(main).toContainText('≈ 115 W')
  await page.keyboard.press('Escape')
  await button(page, 'Trainingsplan entfernen').click()
  await page.reload()
  await enter(page)
  await expect(page.locator('.plan-opener')).toHaveText('Freie Fahrt')
  await choosePulse(page)
  await expect(page.locator('.phase-main')).toContainText('35 min')
})

test('says when no ride fits and compares the forecast after a ride', async ({ page }) => {
  await open(page)
  await enter(page)
  await choosePulse(page)
  await expect(page.locator('.plan-tuning')).toContainText(
    'Vorsichtiger Start. Für eine Prognose fehlen 10 ruhige Minuten nahe dieser Zone',
  )
  await expect(page.locator('.training-outline .phase-main')).toContainText('Start 75 W')
  await page.keyboard.press('Escape')
  const { entry, samples } = recorded('today', 0.1, 118, 137, 115)
  await insertRide(page, entry, samples)
  await button(page, 'Dashboard').click()
  await page.locator('.dash-row').first().click()
  const result = page.locator('.report-forecast')
  await expect(result).toHaveText(/^Hauptteil \d+ W bei 13\d bpm, erwartet ≈ 115 W$/)
  for (const [width, height] of [
    [390, 844],
    [1024, 768],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height })
    await expect(result).toBeInViewport({ ratio: 1 })
    await snapshot(page, 'auswertung-' + width)
  }
})
