import { devices, expect, test, type Page } from '@playwright/test'
import { windTo } from './rideState'
import { linkTrainer } from './start'
import { trainingRig } from './trainingRig'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const riding = (page: Page) => expect(page.locator('main')).toHaveAttribute('data-phase', 'riding')

// The last four are what a 1440 × 900 screen leaves at 200 % and 300 %, and small phones.
const sizes = [
  [1920, 1080],
  [1440, 900],
  [1024, 650],
  [800, 521],
  [720, 450],
  [600, 360],
  [480, 300],
  [390, 844],
  [320, 568],
] as const

/** Every message keeps clear of the readings above, of the rider's goals and of the controls below. */
async function clear(page: Page, message: string) {
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    await page.evaluate(
      () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
    )
    const found = await page.evaluate((message) => {
      // Layout boxes: the entrance moves the message sideways for a moment.
      const box = document.querySelector<HTMLElement>(message)
      if (!box) return null
      const m = box.getBoundingClientRect()
      const others = ['.instruments', '.ride-sensors', '.identity > *', '.mini-map', '.location']
      others.push('.goal-note', '.transport-switch', '.transport-finish', '.tools')
      const hit = others.filter((s) =>
        [...document.querySelectorAll(s)].some((el) => {
          const r = el.getBoundingClientRect()
          return r.left < m.right && r.right > m.left && r.top < m.bottom && r.bottom > m.top
        }),
      )
      const strip = document.querySelector('.ride-sensors')!.getBoundingClientRect()
      const low = (s: string) => document.querySelector(s)!.getBoundingClientRect().bottom
      const below = Math.max(low('.transport-switch'), low('.transport-finish')) - innerHeight
      return { hit, below, gap: m.top - strip.bottom, left: m.left, right: innerWidth - m.right }
    }, message)
    const where = message + ' at ' + width + ' × ' + height + ' ' + JSON.stringify(found)
    expect.soft(found?.hit, where).toEqual([])
    expect.soft(found?.below, where).toBeLessThanOrEqual(0)
    expect.soft(found?.gap, where).toBeGreaterThanOrEqual(4)
    expect.soft(Math.min(found?.left ?? -1, found?.right ?? -1), where).toBeGreaterThanOrEqual(-17)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
}

test('mark, lap and pause stand clear of pulse, goals and controls in every window', async ({
  page,
}) => {
  test.setTimeout(150_000)
  const rig = await trainingRig(page)
  await page.addInitScript(() =>
    localStorage.setItem(
      'strom.settings.1',
      JSON.stringify({
        quality: 'eco',
        targetKm: 40,
        targetMinutes: 90,
        pulseTarget: { min: 125, max: 145 },
      }),
    ),
  )
  await page.goto('/')
  await linkTrainer(page)
  await page
    .getByRole('region', { name: 'Pulssensor' })
    .getByRole('button', { name: 'Verbinden', exact: true })
    .click()
  await rig.update({ power: 210, pulse: 134, cadence: 88 })
  await page.getByRole('dialog').getByRole('button', { name: 'Losfahren', exact: true }).click()
  await expect(page.locator('main')).toHaveAttribute('data-world', 'ready', { timeout: 65_000 })
  await riding(page)
  await page.evaluate(() => document.fonts.ready)

  await windTo(page, 5000)
  const mark = page.locator('.kilometre-mark')
  await expect(mark).toContainText('5 km')
  await clear(page, '.kilometre-mark')
  // The mark is bigger than any reading but the watts, and shares no box with the running goals.
  await windTo(page, 10_000)
  await expect(mark).toContainText('10 km')
  const size = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
  expect(await size('.kilometre-mark > b')).toBeGreaterThan(2 * (await size('.ride-sensors b')))
  await expect(page.locator('.goal-note')).toContainText('bis zum Ziel')

  await windTo(page, 2 * 9150)
  await expect(page.locator('.ride-cheer')).toContainText('Runde 2 geschafft', { timeout: 20_000 })
  await clear(page, '.ride-cheer')

  await button(page, 'Pause').click()
  const pause = page.locator('.ride-notice')
  await expect(pause).toContainText('Pause')
  await clear(page, '.ride-notice')
  await expect(pause.getByRole('button', { name: 'Rückblick' })).toBeVisible()
  // Lettering on the scene instead of a glass box.
  const box = await pause.evaluate((el) => {
    const { backgroundColor, backgroundImage, backdropFilter, boxShadow } = getComputedStyle(el)
    return { backgroundColor, backgroundImage, backdropFilter, boxShadow }
  })
  expect(box).toEqual({
    backgroundColor: 'rgba(0, 0, 0, 0)',
    backgroundImage: 'none',
    backdropFilter: 'none',
    boxShadow: 'none',
  })
})

test('finishing is named beside the pause and works with finger, keys and mouse', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000)
  const context = await browser.newContext({
    ...devices['Desktop Chrome'],
    baseURL,
    viewport: { width: 844, height: 390 },
    hasTouch: true,
  })
  const page = await context.newPage()
  await page.addInitScript(() =>
    localStorage.setItem('strom.settings.1', JSON.stringify({ quality: 'eco' })),
  )
  await page.goto('/')
  await button(page, 'Probefahrt').click()
  await expect(page.locator('main')).toHaveAttribute('data-world', 'ready', { timeout: 65_000 })
  await riding(page)
  const finish = button(page, 'Beenden')
  const dialog = page.getByRole('dialog', { name: 'Fahrt beenden?' })
  await page.mouse.move(420, 200)
  await expect(page.locator('.fan')).not.toHaveAttribute('data-open', 'true', { timeout: 9_000 })
  await expect(finish.locator('span')).toHaveCSS('opacity', '1')
  expect(
    await finish.evaluate((el) => [
      getComputedStyle(el, '::before').content,
      getComputedStyle(el, '::after').content,
    ]),
  ).toEqual(['none', 'none'])

  await finish.tap()
  await expect(dialog).toBeVisible()
  await expect(page.locator('main')).toHaveAttribute('data-phase', 'paused')
  await button(page, 'Abbrechen').click()
  await button(page, 'Weiterfahren').click()
  await riding(page)

  await page.locator('.transport-switch').focus()
  await page.keyboard.press('Tab')
  await expect(finish).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(button(page, 'Weiterfahren')).toBeFocused()
  await page.keyboard.press('Space')
  await riding(page)

  await finish.click()
  await expect(dialog).toBeVisible()
  await context.close()
})
