import { expect, test, type Page } from '@playwright/test'
import { journal } from './journal'
import { enter, linkTrainer } from './start'
import { trainingRig } from './trainingRig'

const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()
const less = (page: Page) => page.getByRole('button', { name: '1 Watt weniger', exact: true })
const more = (page: Page) => page.getByRole('button', { name: '1 Watt mehr', exact: true })
const figures = (page: Page) => page.locator('.watt-control > span')
type Rig = Awaited<ReturnType<typeof trainingRig>>
const targets = async (rig: Rig) =>
  (await rig.writes()).filter(([op]) => op === 5).map(([, low, high]) => low + high * 256)

/** Rides on the road with a main part of 20 minutes at 120 W and control up to `cap`. */
async function ride(page: Page, stepW: number, cap: string) {
  const rig = await trainingRig(page, false, stepW)
  await page.goto('/')
  await linkTrainer(page)
  await page.getByRole('dialog').getByRole('button', { name: 'Losfahren', exact: true }).click()
  await expect(page.locator('main')).toHaveAttribute('data-world', 'ready', { timeout: 65_000 })
  await expect(page.locator('main')).toHaveAttribute('data-phase', 'riding')
  await click(page, 'Trainingsziel')
  await page
    .getByRole('group', { name: 'Zielmodus' })
    .getByRole('button', { name: 'Watt', exact: true })
    .click()
  for (const [field, value] of Object.entries({
    power: '120',
    main: '20',
    cooldown: '5',
    cooldownW: '60',
  }))
    await page.locator('.plan-number input[name="' + field + '"]').fill(value)
  await click(page, 'Plan starten')
  // A goal alone neither shows the control nor lets the keys through.
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.keyboard.press('+')
  await expect(more(page)).toHaveCount(0)
  expect(await rig.writes()).toEqual([])
  await click(page, 'Trainingsziel')
  await page.getByRole('textbox', { name: 'Obergrenze in Watt' }).fill(cap)
  await page.locator('.enable-drive').click()
  await expect(page.locator('.target-link')).toContainText('Soll 120 W')
  await expect(figures(page)).toHaveText('120 W')
  await rig.update({ power: 120 })
  return rig
}

test('one watt by key and button reaches the trainer without another permission', async ({ page }) => {
  test.setTimeout(150_000)
  const errors: Error[] = []
  page.on('pageerror', (error) => errors.push(error))
  const rig = await ride(page, 1, '123')
  const activated = (await rig.writes()).filter(([op]) => op !== 5)
  const reaches = async (...expected: number[]) => {
    await expect.poll(() => targets(rig)).toEqual(expected)
    await expect(figures(page)).toHaveText(expected.at(-1) + ' W')
  }
  await page.keyboard.press('+')
  await reaches(120, 121)
  // The figure shows although no pointer is near.
  await expect(page.locator('.fan')).toHaveAttribute('data-open', 'true')
  await page.keyboard.press('NumpadAdd')
  await reaches(120, 121, 122)
  await page.keyboard.press('NumpadSubtract')
  await reaches(120, 121, 122, 121)
  await more(page).click()
  await reaches(120, 121, 122, 121, 122)
  // Holding a key down is still one step. The focused button must not add another one.
  await page.keyboard.down('+')
  await page.keyboard.down('+')
  await page.keyboard.down('+')
  await page.keyboard.up('+')
  await reaches(120, 121, 122, 121, 122, 123)
  await expect(more(page)).toBeDisabled()
  await expect(more(page)).toHaveAttribute('title', 'Deine Obergrenze: 123 W')
  await page.keyboard.press('+')
  await expect(page.locator('.ride-messages .ride-notice')).toContainText('Deine Obergrenze: 123 W')
  await less(page).focus()
  await page.keyboard.down('Enter')
  await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  await reaches(120, 121, 122, 121, 122, 123, 122)
  // These belong to the browser.
  await page.keyboard.press('Control+Minus')
  await page.keyboard.press('Control+NumpadAdd')
  await page.waitForTimeout(400)
  await reaches(120, 121, 122, 121, 122, 123, 122)

  // Other pages keep their own keys, with and without a text field.
  await click(page, 'Einstellungen')
  await page.keyboard.press('-')
  await page.keyboard.press('Escape')
  await click(page, 'Trainingsziel')
  await click(page, 'Ziel ändern')
  const field = page.locator('.plan-number input[name="power"]')
  await field.focus()
  await page.keyboard.press('NumpadSubtract')
  await expect(field).toHaveValue(/-/)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await reaches(120, 121, 122, 121, 122, 123, 122)
  expect((await rig.writes()).filter(([op]) => op !== 5)).toEqual(activated)

  // A pause ends the control. The keys must not bring it back.
  await click(page, 'Pause')
  await expect.poll(async () => (await rig.writes()).at(-1)).toEqual([1])
  const released = await rig.writes()
  await page.keyboard.press('+')
  await click(page, 'Weiterfahren')
  await expect(page.locator('main')).toHaveAttribute('data-phase', 'riding')
  await page.keyboard.press('+')
  await expect(more(page)).toHaveCount(0)
  await page.waitForTimeout(400)
  expect(await rig.writes()).toEqual(released)

  await click(page, 'Beenden')
  await click(page, 'Fahrt speichern')
  await expect.poll(async () => (await journal(page))[0][0]?.status).toBe('saved')
  const [[entry]] = await journal(page)
  const main = entry.workout!.sections.filter(({ phase }) => phase === 'main')
  // Fine adjustments stay inside one timed section. The recording retains the final target.
  expect(main.map(({ goal }) => goal.kind === 'power' && goal.watts)).toEqual([122])
  for (const { from, seconds } of main) expect(from + seconds!).toBeCloseTo(main[0].from + 1200, 6)
  expect(errors).toEqual([])
})

test('a coarse trainer shows the wish beside the confirmed target', async ({ page }) => {
  test.setTimeout(120_000)
  const rig = await ride(page, 5, '150')
  for (const wish of [121, 122, 123, 124]) {
    await page.keyboard.press('+')
    await expect(figures(page)).toHaveText(wish + ' WRolle 120 W')
    await expect(page.locator('.target-link')).toContainText('Rolle 120 W')
  }
  expect(await targets(rig)).toEqual([120])
  await page.keyboard.press('+')
  await expect(figures(page)).toHaveText('125 W')
  await expect(page.locator('.target-link')).toContainText('Soll 125 W')
  await page.keyboard.press('-')
  await expect(figures(page)).toHaveText('124 WRolle 120 W')
  expect(await targets(rig)).toEqual([120, 125, 120])

  let by = '-'
  for (const [width, height] of [
    [1440, 830],
    [1024, 650],
    [768, 1024],
    [1180, 820],
    [844, 390],
    [390, 844],
    [375, 667],
  ]) {
    await page.setViewportSize({ width, height })
    // Every step unfolds the control for a while.
    await page.keyboard.press((by = by === '+' ? '-' : '+'))
    const label = width + '×' + height
    const at = async (selector: string) => (await page.locator(selector).boundingBox())!
    const [group, pause] = [await at('.watt-control'), await at('.transport-switch')]
    expect(group.x, label).toBeGreaterThanOrEqual(0)
    expect(group.x + group.width, label).toBeLessThanOrEqual(pause.x)
    expect(Math.abs(pause.x + pause.width / 2 - width / 2), label).toBeLessThan(1)
    const middle = (box: typeof pause) => box.y + box.height / 2
    expect(Math.abs(middle(group) - middle(pause)), label).toBeLessThan(1)
    expect(group.y + group.height, label).toBeLessThanOrEqual(height)
    await expect(figures(page)).toHaveText(by === '+' ? '125 W' : '124 WRolle 120 W')
    const value = await at('.watt-control b')
    expect(Math.abs(middle(value) - middle(pause)), label).toBeLessThan(1)
    if (by === '-') {
      const confirmed = await at('.watt-control small')
      expect(confirmed.y, label).toBeGreaterThanOrEqual(value.y + value.height - 1)
      expect(confirmed.y + confirmed.height, label).toBeLessThanOrEqual(height)
    }
  }
})

test('a change inside one trainer step is a final target in the saved workout', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1024, height: 768 })
  const rig = await ride(page, 5, '150')
  // Keep the wish inside one 5 W step throughout, so the log has only one requested wattage.
  await page.waitForTimeout(1400)
  await page.keyboard.press('NumpadAdd')
  await page.keyboard.press('NumpadAdd')
  await expect(figures(page)).toHaveText('122 WRolle 120 W')
  expect(await targets(rig)).toEqual([120])
  await page.waitForTimeout(1200)
  await click(page, 'Beenden')
  await click(page, 'Fahrt speichern')
  await expect.poll(async () => (await journal(page))[0][0]?.status).toBe('saved')
  const [[entry]] = await journal(page)
  const main = entry.workout!.sections.filter(({ phase }) => phase === 'main')
  expect(main.map(({ goal }) => goal.kind === 'power' && goal.watts)).toEqual([122])
  await page.reload()
  await enter(page)
  await click(page, 'Dashboard')
  await page.locator('.dash-row').first().click()
  await click(page, 'Trainingsabschnitte')
  const goal = page.locator('.workout-row .workout-goal').filter({ hasText: '122 W' })
  await expect(goal).toHaveCount(1)
  await expect(goal).toContainText('zuletzt 122 W')
  await expect(page.locator('.workout-row').filter({ hasText: '122 W' })).not.toContainText(
    /W (über|unter) Soll|im Soll/,
  )
})

test('the demo keeps its ten watts and its own keys', async ({ page }) => {
  test.setTimeout(110_000)
  await page.goto('/')
  await page.getByRole('button', { name: 'Probefahrt', exact: true }).click()
  await expect(page.locator('main')).toHaveAttribute('data-world', 'ready', { timeout: 65_000 })
  const power = page.getByRole('group', { name: 'Simulierte Leistung', exact: true })
  await expect(power).toContainText('130')
  await page.keyboard.press('+')
  await page.keyboard.press('NumpadSubtract')
  await expect(power).toContainText('130')
  await page.keyboard.press('ArrowUp')
  await expect(power).toContainText('140')
  await expect(more(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: '10 Watt mehr', exact: true })).toBeVisible()
})
