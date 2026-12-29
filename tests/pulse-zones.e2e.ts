import { test, expect, type Page } from '@playwright/test'
import { enter, linkTrainer } from './start'
import { trainingRig } from './trainingRig'

const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()

/** The strip in the cockpit: whether everything stays on the visible glass, and how wide it is. */
const strip = (page: Page) =>
  page.locator('.ride-sensors').evaluate((bar) => {
    const box = bar.getBoundingClientRect()
    const lanes = parseFloat(getComputedStyle(bar, '::after').width)
    const slope = new DOMMatrix(getComputedStyle(bar, '::before').transform).c
    const items = [...bar.querySelectorAll('.cadence > *, .pulse > *, .pulse-target > *')]
    const rects = items.map((item) => item.getBoundingClientRect())
    return {
      width: Math.round(box.width),
      inside: rects.every((r) => {
        const incline = slope * ((r.top + r.bottom) / 2 - (box.top + box.bottom) / 2)
        return r.left >= box.left + incline && r.right <= box.right - lanes + incline
      }),
      apart: rects.every(
        (r, i) => !i || rects[i - 1].right <= r.left + 1 || rects[i - 1].bottom <= r.top + 1,
      ),
      window: box.left >= 0 && box.right <= innerWidth,
    }
  })

test('own zones are saved on their own and show next to the live pulse of a watt workout', async ({
  page,
}) => {
  test.setTimeout(150_000)
  const errors: Error[] = []
  page.on('pageerror', (e) => errors.push(e))
  const rig = await trainingRig(page)
  const profile = () => page.evaluate(() => JSON.parse(localStorage.getItem('strom.settings.1') ?? '{}'))
  const settings = page.getByRole('dialog', { name: 'Einstellungen' })
  const limit = (zone: number, side: string) => settings.getByLabel(`Zone ${zone}, ${side}`)
  await page.goto('/')
  await enter(page)
  await click(page, 'Einstellungen')
  await settings.getByLabel('Untergrenze', { exact: true }).fill('120')
  await settings.getByLabel('Obergrenze', { exact: true }).fill('139')
  await click(page, 'Alle Pulszonen')
  await expect(limit(2, 'Untergrenze')).toHaveValue('120')
  const size = page.viewportSize()!
  const small = [
    [1024, 680],
    [690, 570],
    [390, 844],
    [320, 568],
  ]
  for (const [width, height] of [[1440, 900], ...small]) {
    await page.setViewportSize({ width, height })
    await expect
      .soft(page.getByRole('button', { name: 'Vorschlag ansehen' }), width + ' px')
      .toBeInViewport({ ratio: 0.99 })
    for (const zone of [1, 2, 3, 4, 5])
      await expect.soft(limit(zone, 'Obergrenze'), width + ' px').toBeInViewport({ ratio: 0.99 })
  }
  await page.setViewportSize(size)

  // An overlap is refused in place, with the focus on the first field to change.
  await limit(3, 'Untergrenze').fill('139')
  await limit(3, 'Obergrenze').fill('154')
  await click(page, 'Speichern')
  await expect(settings.getByRole('alert')).toContainText('frühestens bei 140 bpm')
  await expect(limit(2, 'Obergrenze')).toBeFocused()
  expect(await profile()).not.toHaveProperty('pulseBands')
  await limit(3, 'Untergrenze').fill('140')

  // A suggestion is only text until it is taken over, and only saved with the form.
  for (const [width, height] of small) {
    await page.setViewportSize({ width, height })
    await click(page, 'Vorschlag ansehen')
    for (const name of ['In die Felder übernehmen', 'Verwerfen'])
      await expect
        .soft(page.getByRole('button', { name, exact: true }), name + ' ' + width + ' px')
        .toBeInViewport({ ratio: 0.99 })
    await click(page, 'Verwerfen')
  }
  await page.setViewportSize(size)
  await click(page, 'Vorschlag ansehen')
  await expect(settings.getByRole('group', { name: 'Vorschlag' })).toContainText('Z1 100–119')
  await expect(limit(1, 'Untergrenze')).toHaveValue('')
  await click(page, 'In die Felder übernehmen')
  await expect(limit(1, 'Untergrenze')).toHaveValue('100')
  expect(await profile()).not.toHaveProperty('pulseBands')
  for (const side of ['Untergrenze', 'Obergrenze']) await limit(5, side).fill('')
  await click(page, 'Speichern')
  await expect(settings).toHaveCount(0)
  expect(await profile()).toMatchObject({
    pulseTarget: { min: 120, max: 139 },
    pulseBands: { 1: { min: 100, max: 119 }, 3: { min: 140, max: 154 }, 4: { min: 155, max: 174 } },
  })
  expect((await profile()).pulseBands).not.toHaveProperty('5')
  await page.reload()

  await linkTrainer(page)
  await page
    .getByRole('region', { name: 'Pulssensor' })
    .getByRole('button', { name: 'Verbinden', exact: true })
    .click()
  await page.getByRole('dialog').getByRole('button', { name: 'Losfahren', exact: true }).click()
  await expect(page.locator('main')).toHaveAttribute('data-world', 'ready', { timeout: 65_000 })
  await click(page, 'Trainingsziel')
  const plan = page.getByRole('dialog', { name: 'Trainingsziel' })
  await plan.getByRole('button', { name: 'Watt', exact: true }).click()
  await plan.locator('input[name="power"]').fill('120')
  await click(page, 'Plan starten')
  await page.keyboard.press('Escape')
  const sensors = page.locator('.ride-sensors')
  const zone = (n: number) => sensors.getByRole('img', { name: 'Aktuell in Zone ' + n, exact: true })
  await expect(zone(2)).toHaveText('Z2')
  await expect(sensors).not.toContainText(/Zone 2|Pulsziel/)

  await rig.update({ cadence: 88 })
  await expect(sensors).toContainText('88 rpm')
  for (const [width, height] of [
    [1440, 830],
    [1024, 680],
    [844, 390],
    [640, 360],
    [390, 844],
    [320, 568],
  ]) {
    await page.setViewportSize({ width, height })
    await rig.update({ pulse: 148 })
    await expect(zone(3)).toBeVisible()
    const inZone = await strip(page)
    expect.soft(inZone, width + ' px').toMatchObject({ inside: true, apart: true, window: true })
    // Above the last zone there is none. The strip must not jump then.
    await rig.update({ pulse: 180 })
    await expect(sensors).toContainText('180 bpm')
    await expect(sensors.locator('.pulse-band')).toHaveCount(0)
    expect.soft((await strip(page)).width, width + ' px').toBe(inZone.width)
  }
  await page.setViewportSize({ width: 1440, height: 830 })
  await rig.update({ pulse: 148 })
  await expect(zone(3)).toBeVisible()

  // The zone 2 switch hides every zone but not the pulse. The limits of the ride stay locked.
  await click(page, 'Einstellungen')
  await expect(settings).toContainText('Deine Pulszonen')
  await expect(settings.getByLabel(/^Zone \d, /)).toHaveCount(0)
  await settings.getByRole('switch').first().click()
  await click(page, 'Fertig')
  await expect(sensors).toContainText('148 bpm')
  await expect(sensors.locator('.pulse-band')).toHaveCount(0)
  expect(await rig.writes()).toEqual([])
  expect(errors).toEqual([])
})
