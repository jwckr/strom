import { expect, test, type Page } from '@playwright/test'
import { enter, linkTrainer } from './start'
import { trainingRig } from './trainingRig'

const button = (page: Page, name: string) =>
  page.getByRole('button', {
    name:
      name === 'Strecke planen'
        ? /^Strecke planen\b/
        : name === 'Startpunkt wählen'
          ? /^Startpunkt wählen\b/
          : name,
    exact: true,
  })
const current = (page: Page) =>
  page.evaluate(() => {
    const { route, targetKm, targetMinutes } = JSON.parse(
      localStorage.getItem('strom.settings.1') ?? '{}',
    )
    return { route, targetKm, targetMinutes }
  })

test('plan around a ride time, edit the start, then accept the exact wish', async ({ page }) => {
  await page.goto('/')
  await enter(page)
  const before = await current(page)
  const dialog = page.getByRole('dialog', { name: 'Strecke planen' })
  await button(page, 'Strecke planen').click()
  const minutes = dialog.getByRole('textbox', { name: 'Minuten' })
  await minutes.fill('45')
  await expect(dialog.getByRole('radio', { name: 'Rheinrunde' })).toBeChecked()
  await expect(dialog.getByRole('status')).toContainText('18 km')
  await expect(dialog.getByRole('status')).toContainText('knapp 2 Runden')
  // At the default pace 110 minutes are closer to two Grafenberg laps,
  // while one more minute puts two Havel laps ahead.
  await minutes.fill('110')
  await expect(dialog.getByRole('radio', { name: 'Grafenberger Bergrunde' })).toBeChecked()
  await expect(dialog.getByRole('status')).toContainText('44 km')
  await minutes.fill('111')
  await expect(dialog.getByRole('radio', { name: 'Havelrunde' })).toBeChecked()
  await button(page, 'Startpunkt wählen').click()
  await dialog.getByRole('radio', { name: /Fähre Lindwerder/ }).click()
  await expect(dialog.getByTestId('route-place')).toHaveText('Fähre Lindwerder')
  await minutes.fill('45')
  await expect(dialog.getByRole('radio', { name: 'Havelrunde' })).toBeChecked()
  expect(await current(page)).toEqual(before)
  await button(page, 'Übernehmen').click()
  await expect(dialog).toBeHidden()
  expect(await current(page)).toEqual({ route: 'havel', targetMinutes: 45, targetKm: 0 })
  await expect(button(page, 'Start: Fähre Lindwerder')).toBeVisible()
  await button(page, 'Strecke planen').click()
  await expect(dialog.getByTestId('route-place')).toHaveText('Fähre Lindwerder')
  await minutes.fill('50')
  await expect(dialog.getByTestId('route-place')).toHaveText('Fähre Lindwerder')
  await button(page, 'Distanz').click()
  await expect(dialog.getByTestId('route-place')).toHaveText('Fähre Lindwerder')
  await button(page, 'Fahrzeit').click()
  await minutes.fill('45')
  await button(page, 'Vorschlag').click()
  await expect(dialog.getByRole('radio', { name: 'Rheinrunde' })).toBeChecked()
  await page.keyboard.press('Escape')
  expect(await current(page)).toEqual({ route: 'havel', targetMinutes: 45, targetKm: 0 })
  await expect(button(page, 'Start: Fähre Lindwerder')).toBeVisible()
})

test('plan a precise distance from the map, cancel edits and keep the selected distance', async ({
  page,
}) => {
  await page.goto('/')
  await enter(page)
  await button(page, 'Strecke').click()
  await page
    .getByRole('dialog', { name: 'Strecken' })
    .getByRole('button', { name: 'Strecke planen' })
    .click()
  const dialog = page.getByRole('dialog', { name: 'Strecke planen' })
  await button(page, 'Distanz').click()
  const field = dialog.getByRole('textbox', { name: 'Kilometer' })
  for (const invalid of ['', '-1', '1,2.4', '501', '0', '1e2']) {
    await field.fill(invalid)
    await expect(button(page, 'Übernehmen')).toBeDisabled()
    await expect(field).toHaveAttribute('aria-invalid', 'true')
  }
  await field.fill('36,9')
  await expect(dialog.getByRole('radio', { name: 'Große Rheinschleife' })).toBeChecked()
  await expect(dialog.getByRole('status')).toContainText('knapp 1 Runde')
  await expect(dialog.locator('.route-labels')).toContainText('Start / Ziel')
  await field.fill('20.5')
  await expect(dialog.locator('.route-labels .route-finish b')).toBeVisible()
  const start = dialog.getByRole('slider')
  await start.press('Home')
  await start.press('PageUp')
  await expect(start).toHaveAttribute('aria-valuenow', '1000')
  await expect(dialog.getByTestId('route-place')).toContainText(/vor |hinter /)
  await field.fill('36,9')
  await button(page, 'Vorschlag').click()
  await field.press('Enter')
  expect(await current(page)).toEqual({ route: 'long', targetMinutes: 0, targetKm: 36.9 })
  await button(page, 'Strecke planen').click()
  await dialog.getByRole('textbox', { name: 'Kilometer' }).fill('55')
  await dialog.getByRole('button', { name: 'Fahren', exact: true }).click()
  await expect(dialog).toBeHidden()
  expect(await current(page)).toEqual({ route: 'long', targetMinutes: 0, targetKm: 36.9 })
  await button(page, 'Ziel entfernen').click()
  expect(await current(page)).toEqual({ route: 'long', targetMinutes: 0, targetKm: 0 })
})

test('the planned part of a lap crosses zero on both the map and elevation', async ({ page }) => {
  await page.goto('/')
  await enter(page)
  await button(page, 'Strecke planen').click()
  const planner = page.getByRole('dialog', { name: 'Strecke planen' })
  await button(page, 'Distanz').click()
  const field = planner.getByRole('textbox', { name: 'Kilometer' })
  await field.fill('2,5')
  const slider = planner.getByRole('slider')
  await slider.press('End')
  await slider.press('PageDown')
  await expect(planner.locator('.route-leg path')).toHaveCount(3)
  await expect(planner.locator('#route-ridden rect')).toHaveCount(2)
  await field.fill('100')
  await expect(planner.locator('.route-leg')).toHaveCount(0)
  await expect(planner.locator('#route-ridden')).toHaveCount(0)
})

test('the planner stays readable in short, narrow and desktop windows', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await enter(page)
  await page.evaluate(() => document.fonts.ready)
  await button(page, 'Strecke planen').click()
  const planner = page.getByRole('dialog', { name: 'Strecke planen' })
  await button(page, 'Distanz').click()
  await planner.getByRole('textbox', { name: 'Kilometer' }).fill('36,9')
  for (const [width, height] of [
    [1440, 855],
    [1280, 640],
    [844, 390],
    [390, 844],
    [375, 667],
    [320, 568],
  ]) {
    await page.setViewportSize({ width, height })
    await expect
      .poll(
        () =>
          planner.evaluate((p) => {
            const box = (q: string) => p.querySelector(q)!.getBoundingClientRect()
            const action = box('.route-go .lane-button')
            const places = box('.wish-places')
            const nav = box('.menu-bar nav')
            const list = box('.route-shapes')
            const start = box('.route-labels .route-start b')
            const problems = []
            if (action.bottom > box('.route-scrub').top + 1 || action.top < places.bottom - 1)
              problems.push('apply')
            if (list.top < nav.bottom - 1) problems.push('nav')
            if (
              start.top < 0 ||
              start.left < 0 ||
              start.right > innerWidth ||
              (start.top < list.bottom && start.left < list.right && start.right > list.left)
            )
              problems.push('marker')
            return problems
          }),
        { message: `planner at ${width} × ${height}`, timeout: 1600 },
      )
      .toEqual([])
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await planner.getByRole('textbox', { name: 'Kilometer' }).fill('20,5')
  await planner.getByRole('radio', { name: 'Havelrunde' }).click()
  await button(page, 'Startpunkt wählen').click()
  await planner.getByRole('radio', { name: /Blick zum Grunewaldturm/ }).click()
  const labels = planner.locator('.route-labels .route-start b')
  await expect(labels).toHaveCount(2)
  await expect
    .poll(() =>
      labels.evaluateAll(([a, b]) => {
        const x = a.getBoundingClientRect(),
          y = b.getBoundingClientRect()
        return (
          x.width > 0 &&
          y.width > 0 &&
          (x.top >= y.bottom || x.bottom <= y.top || x.left >= y.right || x.right <= y.left)
        )
      }),
    )
    .toBe(true)
  await button(page, 'Übernehmen').click()
  await expect(page.getByRole('slider', { name: 'Ziel in Kilometern' })).toHaveAttribute(
    'aria-valuenow',
    '20.5',
  )
})

test('take a manual map selection into the planner and keep keyboard focus', async ({ page }) => {
  await page.goto('/')
  await enter(page)
  await button(page, 'Strecke').click()
  const sheet = page.getByRole('dialog', { name: 'Strecken' })
  await sheet.getByRole('radio', { name: 'Havelrunde' }).click()
  const slider = sheet.getByRole('slider')
  await slider.press('Home')
  await slider.press('PageUp')
  const launch = sheet.getByRole('button', { name: 'Strecke planen' })
  await launch.press('Enter')
  const planner = page.getByRole('dialog', { name: 'Strecke planen' })
  const minutes = planner.getByRole('textbox', { name: 'Minuten' })
  await expect(planner.getByRole('radio', { name: 'Havelrunde' })).toBeChecked()
  await expect(minutes).toBeFocused()
  await minutes.fill('46')
  await expect(planner.getByRole('slider')).toHaveAttribute('aria-valuenow', '1000')
  await button(page, 'Startpunkt wählen').press('Enter')
  await planner.getByRole('radio', { name: /Fähre Lindwerder/ }).press('Enter')
  await expect(button(page, 'Startpunkt wählen')).toBeFocused()
  await planner.getByRole('radio', { name: 'Havelrunde' }).click()
  await expect(planner.getByTestId('route-place')).toHaveText('Fähre Lindwerder')
})

test('clicking the suggested course pins it until Vorschlag is selected', async ({ page }) => {
  await page.goto('/')
  await enter(page)
  await button(page, 'Strecke planen').click()
  const planner = page.getByRole('dialog', { name: 'Strecke planen' })
  const city = planner.getByRole('radio', { name: 'Rheinrunde' })
  await city.click()
  await planner.getByRole('textbox', { name: 'Minuten' }).fill('110')
  await expect(city).toBeChecked()
  await button(page, 'Vorschlag').click()
  await expect(planner.getByRole('radio', { name: 'Grafenberger Bergrunde' })).toBeChecked()
})

test('accepting an existing pair of targets preserves both settings', async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      'strom.settings.1',
      JSON.stringify({ route: 'havel', targetMinutes: 60, targetKm: 30 }),
    ),
  )
  await page.goto('/')
  await enter(page)
  await button(page, 'Strecke planen').click()
  const planner = page.getByRole('dialog', { name: 'Strecke planen' })
  await expect(planner.getByRole('textbox', { name: 'Minuten' })).toHaveValue('60')
  await button(page, 'Übernehmen').click()
  expect(await current(page)).toEqual({ route: 'havel', targetMinutes: 60, targetKm: 30 })
  await expect(button(page, 'Strecke planen')).toHaveAccessibleName(/Ziel/)
})

async function planHavel(page: Page) {
  await page.goto('/')
  await enter(page)
  await button(page, 'Strecke planen').click()
  const planner = page.getByRole('dialog', { name: 'Strecke planen' })
  await planner.getByRole('textbox', { name: 'Minuten' }).fill('52')
  await planner.getByRole('radio', { name: 'Havelrunde' }).click()
  await button(page, 'Startpunkt wählen').click()
  await planner.getByRole('radio', { name: /Fähre Lindwerder/ }).click()
  await button(page, 'Übernehmen').click()
  await expect(button(page, 'Start: Fähre Lindwerder')).toBeVisible()
}

test('reloading keeps the confirmed course, start and goal without saving a draft', async ({ page }) => {
  await planHavel(page)
  await button(page, 'Strecke planen').click()
  await page.getByRole('dialog', { name: 'Strecke planen' }).getByRole('slider').press('Home')
  await expect(page.getByTestId('route-place')).not.toHaveText('Fähre Lindwerder')
  await page.reload()
  await enter(page)
  await expect(button(page, 'Start: Fähre Lindwerder')).toBeVisible()
  expect(await current(page)).toEqual({ route: 'havel', targetMinutes: 52, targetKm: 0 })
  await button(page, 'Strecke planen').click()
  await expect(page.getByTestId('route-place')).toHaveText('Fähre Lindwerder')
})

test('backing out before the first watt leaves the ride plan in place', async ({ page }) => {
  test.setTimeout(80000)
  const rig = await trainingRig(page)
  await planHavel(page)
  await rig.update({ power: 0 })
  await linkTrainer(page)
  await page.getByRole('dialog').getByRole('button', { name: 'Losfahren', exact: true }).click()
  await expect(page.locator('main')).toHaveAttribute('data-phase', 'waiting', { timeout: 65000 })
  await button(page, 'Abbrechen').click()
  await expect(button(page, 'Start: Fähre Lindwerder')).toBeVisible()
  expect(await current(page)).toEqual({ route: 'havel', targetMinutes: 52, targetKm: 0 })
  expect(await rig.writes()).toEqual([])
})

test('compare courses without losing a stored or manually chosen start', async ({ page }) => {
  await planHavel(page)
  await button(page, 'Strecke').click()
  const map = page.getByRole('dialog', { name: 'Strecken' })
  await map.getByRole('radio', { name: 'Rheinrunde' }).click()
  await button(page, 'Hier starten').click()
  await button(page, 'Strecke planen').click()
  const planner = page.getByRole('dialog', { name: 'Strecke planen' })
  const havel = planner.getByRole('radio', { name: 'Havelrunde' })
  await havel.click()
  await expect(planner.getByTestId('route-place')).toHaveText('Fähre Lindwerder', { timeout: 1250 })
  await expect(button(page, 'Startpunkt wählen')).toHaveAccessibleName(/Fähre Lindwerder/)
  await planner.getByRole('slider').press('Home')
  await planner.getByRole('slider').press('PageUp')
  await planner.getByRole('radio', { name: 'Rheinrunde' }).click()
  await havel.click()
  await expect(planner.getByRole('slider')).toHaveAttribute('aria-valuenow', '1000')
  await button(page, 'Übernehmen').click()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('strom.starts.1')!).havel)).toBe(1000)
})

test('compare a map draft with another course before opening the planner', async ({ page }) => {
  await page.goto('/')
  await enter(page)
  await button(page, 'Strecke').click()
  const map = page.getByRole('dialog', { name: 'Strecken' })
  await map.getByRole('radio', { name: 'Havelrunde' }).click()
  await map.getByRole('slider').press('Home')
  await map.getByRole('slider').press('PageUp')
  await map.getByRole('radio', { name: 'Rheinrunde' }).click()
  await map.getByRole('button', { name: 'Strecke planen' }).click()
  const planner = page.getByRole('dialog', { name: 'Strecke planen' })
  await planner.getByRole('radio', { name: 'Havelrunde' }).click()
  await expect(planner.getByRole('slider')).toHaveAttribute('aria-valuenow', '1000', { timeout: 1250 })
  await button(page, 'Planung schließen').click()
  expect(await page.evaluate(() => localStorage.getItem('strom.starts.1'))).toBeNull()
})

test('compare preserves an explicit start at zero even without a goal', async ({ page }) => {
  await page.goto('/')
  await enter(page)
  await button(page, 'Strecke').click()
  const map = page.getByRole('dialog', { name: 'Strecken' })
  await map.getByRole('radio', { name: 'Havelrunde' }).click()
  await map.getByRole('slider').press('Home')
  await button(page, 'Hier starten').click()
  await button(page, 'Strecke planen').click()
  const planner = page.getByRole('dialog', { name: 'Strecke planen' })
  await expect(planner.getByRole('radio', { name: 'Havelrunde' })).toBeChecked({ timeout: 1250 })
  await expect(planner.getByRole('slider')).toHaveAttribute('aria-valuenow', '0')
  await button(page, 'Vorschlag').click()
  await expect(planner.getByRole('radio', { name: 'Rheinrunde' })).toBeChecked()
})

test('compare both targets without converting either one', async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      'strom.settings.1',
      JSON.stringify({ route: 'havel', targetMinutes: 60, targetKm: 30 }),
    ),
  )
  await page.goto('/')
  await enter(page)
  await button(page, 'Strecke planen').click()
  const planner = page.getByRole('dialog', { name: 'Strecke planen' })
  await button(page, 'Distanz').click()
  await expect(planner.getByRole('textbox', { name: 'Kilometer' })).toHaveValue('30', { timeout: 1250 })
  await planner.getByRole('textbox', { name: 'Kilometer' }).fill('34,6')
  await button(page, 'Fahrzeit').click()
  await expect(planner.getByRole('textbox', { name: 'Minuten' })).toHaveValue('60')
  await planner.getByRole('textbox', { name: 'Minuten' }).fill('52')
  await button(page, 'Distanz').click()
  await expect(planner.getByRole('textbox', { name: 'Kilometer' })).toHaveValue('34,6')
  await button(page, 'Übernehmen').click()
  expect(await current(page)).toEqual({ route: 'havel', targetMinutes: 52, targetKm: 34.6 })
})

test('compare a double click opening and accepting the planner at the same coordinates', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.goto('/')
  await enter(page)
  await button(page, 'Strecke').click()
  const map = page.getByRole('dialog', { name: 'Strecken' })
  const launcher = map.getByRole('button', { name: 'Strecke planen' })
  const box = await launcher.boundingBox()
  await launcher.dblclick({ position: { x: box!.width - 16, y: box!.height / 2 } })
  const planner = page.getByRole('dialog', { name: 'Strecke planen' })
  await expect(planner).toBeVisible({ timeout: 1250 })
  await planner.getByRole('textbox', { name: 'Minuten' }).fill('45')
  await button(page, 'Übernehmen').dblclick()
  await expect(planner).toBeHidden({ timeout: 1250 })
  expect(await current(page)).toMatchObject({ targetMinutes: 45 })
})

for (const state of ['goal', 'map', 'pin', 'reset'] as const) {
  test('retain the start on return after ' + state, async ({ page }) => {
    if (state === 'goal' || state === 'reset') {
      await page.addInitScript((reset) => {
        if (reset) localStorage.setItem('strom.starts.1', JSON.stringify({ city: 5000 }))
        localStorage.setItem(
          'strom.settings.1',
          JSON.stringify(
            reset ? { route: 'city', targetMinutes: 45 } : { route: 'havel', targetMinutes: 52 },
          ),
        )
      }, state === 'reset')
    }
    await page.goto('/')
    await enter(page)
    if (state === 'map') {
      await button(page, 'Strecke').click()
      const map = page.getByRole('dialog', { name: 'Strecken' })
      await map.getByRole('radio', { name: 'Havelrunde' }).click()
      await map.getByRole('button', { name: 'Strecke planen' }).click()
    } else await button(page, 'Strecke planen').click()
    const planner = page.getByRole('dialog', { name: 'Strecke planen' })
    const river = planner.getByRole('radio', { name: 'Rheinrunde' })
    const havel = planner.getByRole('radio', { name: 'Havelrunde' })
    const north = planner.getByRole('radio', { name: 'Löricker Runde' })
    const start = planner.getByRole('slider')
    if (state === 'map') await planner.getByRole('textbox', { name: 'Minuten' }).fill('45')
    if (state === 'pin') {
      await river.click()
      await planner.getByRole('textbox', { name: 'Minuten' }).fill('60')
    }
    if (state === 'reset') {
      await expect(start).toHaveAttribute('aria-valuenow', '5000')
      await button(page, 'Vorschlag').click()
    }
    await expect(start).toHaveAttribute('aria-valuenow', '0')
    const onHavel = state === 'goal' || state === 'map'
    await (onHavel ? river : north).click()
    await (onHavel ? havel : river).click()
    await expect(start).toHaveAttribute('aria-valuenow', '0', { timeout: 1250 })
    await button(page, 'Übernehmen').click()
    expect(
      await page.evaluate(() => JSON.parse(localStorage.getItem('strom.starts.1') ?? '{}')),
    ).toMatchObject(onHavel ? { havel: 0 } : { city: 0 })
  })
}

async function doubleTap(page: Page, touch = false) {
  await page.setViewportSize({ width: 844, height: 390 })
  await page.goto('/')
  await enter(page)
  const lanes = await page
    .locator('.goal-lane')
    .evaluateAll((nodes) => nodes.map((el) => el.getBoundingClientRect().toJSON()))
  await button(page, 'Strecke planen').click()
  const planner = page.getByRole('dialog', { name: 'Strecke planen' })
  await planner.getByRole('textbox', { name: 'Minuten' }).fill('52')
  const go = button(page, 'Übernehmen')
  const pos = (await go.boundingBox())!
  const overlap = lanes
    .map((l) => ({
      x: (Math.max(pos.x, l.left) + Math.min(pos.x + pos.width, l.right)) / 2,
      y: (Math.max(pos.y, l.top) + Math.min(pos.y + pos.height, l.bottom)) / 2,
    }))
    .find(
      (p) =>
        p.x > pos.x + 12 &&
        p.x < pos.x + pos.width - 12 &&
        p.y > pos.y + 1 &&
        p.y < pos.y + pos.height - 1,
    )
  expect(overlap).toBeDefined()
  const { x, y } = overlap!
  if (touch) {
    const offset = x + 21 < pos.x + pos.width ? 20 : -20
    expect(x + offset).toBeGreaterThan(pos.x)
    await page.touchscreen.tap(x + offset, y)
    await page.touchscreen.tap(x, y)
  } else await go.dblclick({ position: { x: x - pos.x, y: y - pos.y } })
  await expect(planner).toBeHidden({ timeout: 1500 })
  expect(await current(page)).toMatchObject({ targetMinutes: 52, targetKm: 0 })
}
test('retain the start and goal after a double tap above a home slider in landscape', async ({ page }) =>
  doubleTap(page))
test.describe('touch planner', () => {
  test.use({ hasTouch: true })
  test('an offset second tap does not change the target on the slider', async ({ page }) =>
    doubleTap(page, true))
})

test('propose a fresh start for the new duration after comparing courses', async ({ page }) => {
  await page.goto('/')
  await enter(page)
  await button(page, 'Strecke planen').click()
  const plan = page.getByRole('dialog', { name: 'Strecke planen' })
  const start = plan.getByRole('slider')
  const minutes = plan.getByRole('textbox', { name: 'Minuten' })
  await expect(minutes).toHaveValue('45')
  await expect(start).toHaveAttribute('aria-valuenow', '0')
  await plan.getByRole('radio', { name: 'Havelrunde' }).click()
  await minutes.fill('20')
  await plan.getByRole('radio', { name: 'Rheinrunde' }).click()
  await expect(start).toHaveAttribute('aria-valuenow', '3641', { timeout: 1250 })
})

test('open with the keyboard and keep the planner closed while Enter is held', async ({ page }) => {
  await page.goto('/')
  await enter(page)
  const open = button(page, 'Strecke planen')
  await open.focus()
  await page.keyboard.press('Enter')
  const plan = page.getByRole('dialog', { name: 'Strecke planen' })
  const minutes = plan.getByRole('textbox', { name: 'Minuten' })
  await expect(plan).toBeVisible()
  await expect.soft(minutes).toBeFocused({ timeout: 1250 })
  await minutes.fill('52')
  await page.keyboard.down('Enter')
  await expect(plan).toBeHidden({ timeout: 1250 })
  await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  await expect(plan).toBeHidden({ timeout: 1250 })
  expect(await current(page)).toMatchObject({ targetMinutes: 52 })
  await open.focus()
  await page.keyboard.press('Enter')
  await button(page, 'Übernehmen').focus()
  await page.keyboard.down('Enter')
  await expect(plan).toBeHidden({ timeout: 1250 })
  await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  await expect(plan).toBeHidden({ timeout: 1250 })
})

test('a joint time and distance wish always marks the exact distance', async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      'strom.settings.1',
      JSON.stringify({ route: 'city', targetMinutes: 10, targetKm: 5 }),
    ),
  )
  await page.goto('/')
  await enter(page)
  await button(page, 'Strecke planen').click()
  const view = page.getByRole('dialog', { name: 'Strecke planen' })
  const pin = view.locator('.route-finish')
  await expect(view.locator('.wish-result b')).toHaveText('5 km')
  await expect(pin.locator('b')).toHaveText('Ziel')
  const at = await pin.getAttribute('style')
  const goal = await view.locator('.wish-places div strong').textContent()
  await view.getByRole('textbox', { name: 'Minuten' }).fill('18')
  await expect(pin).toHaveAttribute('style', at!)
  await button(page, 'Distanz').click()
  await expect(view.locator('.wish-result b')).toHaveText('18 min')
  await expect(pin).toHaveAttribute('style', at!)
  await expect(view.locator('.wish-places div strong')).toHaveText(goal!)
  await view.getByRole('textbox', { name: 'Kilometer' }).fill('6')
  await expect(pin).not.toHaveAttribute('style', at!)
  await button(page, 'Fahrzeit').click()
  await expect(view.locator('.wish-result b')).toHaveText('6 km')
  await button(page, 'Übernehmen').click()
  expect(await current(page)).toEqual({ route: 'city', targetMinutes: 18, targetKm: 6 })
})

for (const [at, km, screens] of [
  [
    5800,
    0.6,
    [
      [1080, 690],
      [1200, 720],
    ],
  ],
  [
    1538,
    0.1,
    [
      [320, 568],
      [320, 599],
      [390, 844],
    ],
  ],
] as const) {
  test('a short target stays visible away from the course picker at ' + at, async ({ page }) => {
    await page.addInitScript(
      ({ at, km }) => {
        localStorage.setItem('strom.starts.1', JSON.stringify({ city: at }))
        localStorage.setItem(
          'strom.settings.1',
          JSON.stringify({ route: 'city', targetKm: km, targetMinutes: 0 }),
        )
      },
      { at, km },
    )
    await page.goto('/')
    await enter(page)
    await button(page, 'Strecke planen').click()
    const dialog = page.getByRole('dialog', { name: 'Strecke planen' })
    await expect(dialog.getByRole('textbox', { name: 'Kilometer' })).toBeVisible()
    for (const [width, height] of screens) {
      await page.setViewportSize({ width, height })
      await expect
        .poll(() =>
          dialog.evaluate((el) => {
            const choices = el.querySelector('.route-shapes')!.getBoundingClientRect()
            const flags = [...el.querySelectorAll('.route-labels .route-start b')].filter(
              (flag) => flag.getClientRects().length,
            )
            if (!flags.some((flag) => flag.querySelector('svg'))) return 'no goal'
            for (const flag of flags) {
              const r = flag.getBoundingClientRect()
              if (r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight)
                return 'clipped'
              if (
                r.left < choices.right &&
                r.right > choices.left &&
                r.top < choices.bottom &&
                r.bottom > choices.top
              )
                return 'overlap'
            }
            return 'clear'
          }),
        )
        .toBe('clear')
      const combined = dialog.locator('.route-flag-beside')
      if (width === 320) await expect(combined).toContainText('100 m')
      await expect(dialog.locator('.route-labels')).not.toContainText('Start / Ziel')
    }
    await button(page, 'Übernehmen').click()
    await expect(dialog).toBeHidden()
    expect(await current(page)).toMatchObject({ route: 'city', targetKm: km })
  })
}

// The coloured stripes extend past the button box. A crest can lift the label
// above the profile, even when the button itself clears the slider.
async function checkRouteSpace(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height })
  const sheet = page.locator('.route-page')
  await expect
    .poll(
      () =>
        sheet.evaluate((p) => {
          const box = (q: string) => p.querySelector(q)!.getBoundingClientRect()
          const issues = []
          if (box('.route-lanes').width !== innerWidth || box('.route-lanes').height !== innerHeight)
            issues.push('resize')
          const action = box('.route-go .lane-button')
          const slider = box('.route-scrub')
          const row = box('.route-shapes')
          const copy = p.querySelector('.route-copy')!
          if (copy.scrollHeight > copy.clientHeight + 1 || copy.scrollWidth > copy.clientWidth + 1)
            issues.push('scroll')
          if (action.bottom > slider.top + 1) issues.push('button')
          if (row.top < box('.menu-bar nav').bottom) issues.push('navigation')
          for (const mark of p.querySelectorAll('.route-from b, .route-to svg')) {
            const r = mark.getBoundingClientRect()
            if (
              r.top < action.bottom + 5 ||
              r.top < slider.top - 1 ||
              r.left < 0 ||
              r.right > innerWidth
            )
              issues.push('profile')
          }
          const distance = p.querySelector('.route-flag-beside')
          if (distance) {
            const start = document.createRange()
            start.selectNodeContents(distance.parentElement!.firstChild!)
            if (distance.getBoundingClientRect().left < start.getBoundingClientRect().right + 6)
              issues.push('distance')
          }
          const labels = [...p.querySelectorAll('.route-labels .route-start b')]
            .filter((el) => el.getClientRects().length)
            .map((el) => el.getBoundingClientRect())
          for (const r of labels) {
            if (r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > slider.top)
              issues.push('edge')
            for (const other of [row, ...labels]) {
              if (
                other !== r &&
                r.left < other.right &&
                r.right > other.left &&
                r.top < other.bottom &&
                r.bottom > other.top
              )
                issues.push('signs')
            }
            for (const pin of p.querySelectorAll('.route-labels .route-start')) {
              const { x, y } = pin.getBoundingClientRect()
              if (x > r.left - 10 && x < r.right + 10 && y > r.top - 10 && y < r.bottom + 10)
                issues.push('ring')
            }
          }
          return issues
        }),
      { message: 'Route at ' + width + ' × ' + height, timeout: 2200 },
    )
    .toEqual([])
}

test('Apply stays above the profile on a wide display, including the longest title', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await enter(page)
  await button(page, 'Strecke planen').click()
  const plan = page.getByRole('dialog', { name: 'Strecke planen' })
  await plan.getByRole('textbox', { name: 'Minuten' }).fill('52')
  await plan.getByRole('radio', { name: 'Haxterberg und Almetal' }).click()
  await page.evaluate(() => document.fonts.ready)
  for (const [width, height] of [
    [1366, 746],
    [1280, 768],
    [1536, 864],
    [1920, 1080],
  ])
    await checkRouteSpace(page, width, height)
})

test.describe('landscape planner touch area', () => {
  test.use({ hasTouch: true, viewport: { width: 1366, height: 746 } })
  test('a tap near the bottom of Apply confirms the ride instead of moving the start', async ({
    page,
  }) => {
    await page.goto('/')
    await enter(page)
    await button(page, 'Strecke planen').click()
    const plan = page.getByRole('dialog', { name: 'Strecke planen' })
    await plan.getByRole('textbox', { name: 'Minuten' }).fill('52')
    await plan.getByRole('radio', { name: 'Havelrunde' }).click()
    const start = await plan.getByRole('slider').getAttribute('aria-valuenow')
    const go = button(page, 'Übernehmen')
    await page.evaluate(() => document.fonts.ready)
    const { x, y, width, height } = (await go.boundingBox())!
    await page.touchscreen.tap(x + width / 2, y + height - 4)
    await expect(plan).toBeHidden({ timeout: 1500 })
    expect(await current(page)).toMatchObject({ route: 'havel', targetMinutes: 52 })
    const saved = await page.evaluate(
      () => JSON.parse(localStorage.getItem('strom.starts.1') ?? '{}').havel,
    )
    // The accessible slider reports whole metres, storage keeps the exact position.
    expect(String(Math.round(saved))).toBe(start)
  })
})

test('tablet planner keeps both rings and the summit flag clear of Apply', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await enter(page)
  await button(page, 'Strecke planen').click()
  const plan = page.getByRole('dialog', { name: 'Strecke planen' })
  await button(page, 'Distanz').click()
  await plan.getByRole('textbox').fill('20,5')
  await plan.getByRole('radio', { name: 'Havelrunde' }).click()
  await button(page, 'Startpunkt wählen').click()
  await plan.getByRole('radio', { name: /Blick zum Grunewaldturm/ }).click()
  await page.evaluate(() => document.fonts.ready)
  await expect(plan.locator('.route-from b svg')).toBeVisible()
  await expect(plan.locator('.route-labels .route-start')).toHaveCount(2)
  for (const [w, h] of [
    [768, 1024],
    [1024, 600],
    [1024, 768],
    [1280, 720],
    [1440, 900],
    [820, 1180],
  ])
    await checkRouteSpace(page, w, h)
  await expect(plan.getByRole('slider')).toHaveAttribute('aria-valuenow', '11184')
  const go = button(page, 'Übernehmen')
  const stripe = await go.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const edge = getComputedStyle(el, '::after')
    return { x: r.x + parseFloat(edge.left), width: parseFloat(edge.width), y: r.y + r.height / 2 }
  })
  // Hover moves the stripes. The inner one must not slide out from under the pointer.
  const inner = stripe.x + 3
  await go.hover()
  const hit = await go.evaluate(
    async (el, { x, y }) => {
      await new Promise(requestAnimationFrame)
      await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished))
      return document.elementFromPoint(x, y)?.closest('button') === el
    },
    { x: inner, y: stripe.y },
  )
  expect(hit).toBe(true)
  await page.mouse.dblclick(stripe.x + stripe.width * 0.8, stripe.y)
  await expect(plan).toBeHidden()
  expect(await current(page)).toEqual({ route: 'havel', targetKm: 20.5, targetMinutes: 0 })
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('strom.starts.1')!).havel)).toBe(
    11184,
  )
})

test('a second click after choosing a place cannot set a new start on the exposed map', async ({
  page,
}) => {
  await page.setViewportSize({ width: 768, height: 1024 })
  await page.goto('/')
  await enter(page)
  await button(page, 'Strecke planen').click()
  const plan = page.getByRole('dialog', { name: 'Strecke planen' })
  await button(page, 'Distanz').click()
  await plan.getByRole('textbox').fill('20,5')
  await plan.getByRole('radio', { name: 'Havelrunde' }).click()
  const toggle = button(page, 'Startpunkt wählen')
  await toggle.click()
  await plan.getByRole('radio', { name: /Blick zum Grunewaldturm/ }).dblclick()
  const start = plan.getByRole('slider')
  await expect(start).toHaveAttribute('aria-valuenow', '11184')
  await toggle.press('Enter')
  await expect(plan.getByRole('radio', { name: /Blick zum Grunewaldturm/ })).toBeFocused()
  const ferry = plan.getByRole('radio', { name: /Fähre Lindwerder/ })
  await ferry.focus()
  await page.keyboard.down('Enter')
  await expect(toggle).toBeFocused()
  await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(plan.getByTestId('route-place')).toHaveText('Fähre Lindwerder')
  await page.keyboard.press('Escape')
  await expect(plan).toBeHidden()
  expect(await page.evaluate(() => localStorage.getItem('strom.starts.1'))).toBeNull()
})

test.describe('tablet route selection', () => {
  test.use({ hasTouch: true })
  test('a short target and a near lap keep their exact starts and English labels', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('strom-sprache', 'en'))
    await page.setViewportSize({ width: 768, height: 1024 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await button(page, 'Start workout').tap()
    await button(page, 'Route').tap()
    const sheet = page.locator('.route-page')
    await sheet.getByRole('radio', { name: 'Haxterberg und Almetal' }).tap()
    await button(page, 'All places').tap()
    await sheet.getByRole('radio', { name: /Flugplatz Haxterberg/ }).tap()
    await page.keyboard.press('Escape')
    await checkRouteSpace(page, 768, 1024)
    const start = sheet.getByRole('slider')
    await expect(start).toHaveAttribute('aria-valuenow', '4767')
    await sheet.getByRole('button', { name: 'Plan route' }).tap()
    await button(page, 'Distance').tap()
    const field = sheet.getByRole('textbox', { name: 'Kilometres' })
    const flag = sheet.locator('.route-flag-beside')
    await field.fill('0.1')
    await expect(flag).toHaveText('100 m')
    await checkRouteSpace(page, 820, 1180)
    await field.fill('24.5')
    await expect(sheet.getByRole('status')).toContainText('almost 1 lap')
    await expect(flag).toHaveText('24.50 km')
    await checkRouteSpace(page, 1024, 600)
    await expect(start).toHaveAttribute('aria-valuenow', '4767')
    const go = (await button(page, 'Apply').boundingBox())!
    const x = go.x + go.width / 2,
      y = go.y + go.height / 2
    await page.touchscreen.tap(x, y)
    await page.touchscreen.tap(x + 18, y)
    await expect(sheet).toBeHidden()
    expect(await current(page)).toEqual({ route: 'haxterberg', targetKm: 24.5, targetMinutes: 0 })
    expect(
      await page.evaluate(() => JSON.parse(localStorage.getItem('strom.starts.1')!).haxterberg),
    ).toBeCloseTo(4766.84, 1)
    await page.getByRole('button', { name: /^Plan route/ }).tap()
    await expect(sheet.getByTestId('route-place')).toHaveText('Flugplatz Haxterberg')
    await expect(start).toHaveAttribute('aria-valuenow', '4767')
  })
})
