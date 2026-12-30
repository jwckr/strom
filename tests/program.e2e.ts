import { readFile } from 'node:fs/promises'
import { test, expect, type Page } from '@playwright/test'
import { enter, linkTrainer } from './start'
import { trainingRig } from './trainingRig'
import { journal } from './journal'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const approve = (page: Page) => button(page, 'Freigeben & fahren')
const stop = (page: Page) => button(page, 'Rollensteuerung ausschalten')
async function snapshot(page: Page, name: string) {
  if (process.env.URBAN_OUT)
    await page.screenshot({ path: process.env.URBAN_OUT + '/start-' + name + '.png' })
}

async function startPlan(page: Page, initial = 104, readOnly = false, short: boolean | 'open' = false) {
  const rig = await preparePlan(page, initial, readOnly, short)
  await depart(page, rig)
  return rig
}

async function preparePlan(
  page: Page,
  initial = 104,
  readOnly = false,
  short: boolean | 'open' = false,
  stepW = 5,
) {
  const rig = await trainingRig(page, readOnly, stepW)
  await page.addInitScript(() =>
    localStorage.setItem(
      'strom.settings.1',
      JSON.stringify({
        quality: 'eco',
        zoneGuide: true,
        pulseTarget: { min: 132, max: 147 },
        pulseBands: {
          1: { min: 103, max: 131 },
          3: { min: 148, max: 156 },
          4: { min: 157, max: 174 },
          5: { min: 175, max: 190 },
        },
      }),
    ),
  )
  await page.goto('/')
  await rig.update({ power: 0, pulse: initial })
  await enter(page)
  await button(page, 'Trainingsziel').click()
  await page
    .getByRole('group', { name: 'Zielmodus' })
    .getByRole('button', { name: 'Puls', exact: true })
    .click()
  await expect(button(page, 'Zone 2 · 132–147 bpm')).toHaveAttribute('aria-pressed', 'true')
  await button(page, 'Zone 3 · 148–156 bpm').click()
  await button(page, 'Zone 2 · 132–147 bpm').click()
  await button(page, '45 min').click()
  await expect(page.locator('.phase-main')).toContainText('35 min')
  await snapshot(page, 'wahl')
  if (short) {
    await button(page, 'Anpassen').click()
    for (const phase of ['warmup', 'main', 'cooldown'])
      await page
        .locator('input[name=' + phase + ']')
        .fill(phase === 'main' && short === 'open' ? '' : '1')
  }
  await button(page, 'Plan übernehmen').click()
  await linkTrainer(page)
  return rig
}

async function depart(page: Page, rig: Awaited<ReturnType<typeof trainingRig>>, scene = 'ready') {
  await page
    .getByRole('region', { name: 'Pulssensor' })
    .getByRole('button', { name: 'Verbinden', exact: true })
    .click()
  await page.getByRole('dialog').getByRole('button', { name: 'Losfahren', exact: true }).click()
  await expectStartDialog(page, rig, scene)
}

async function expectStartDialog(
  page: Page,
  rig: Awaited<ReturnType<typeof trainingRig>>,
  scene = 'ready',
) {
  await expect(page.locator('main')).toHaveAttribute('data-world', scene, { timeout: 65_000 })
  await expect(page.getByRole('dialog', { name: 'Trainingsstart' })).toBeVisible()
  expect(await rig.writes()).toEqual([])
}

test('shifts in the same pulse zone after a delayed reset and stays off after X', async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
      apply(target, node, args) {
        if (String(args[0]).includes('webgl')) return null
        return Reflect.apply(target, node, args)
      },
    })
  })
  const rig = await preparePlan(page, 136)
  await depart(page, rig, 'fallback')
  await button(page, 'Ohne Regelung fahren').click()
  await rig.update({ power: 90 })
  await expect(page.locator('main')).toHaveAttribute('data-phase', 'riding')
  await page.keyboard.press('t')
  await button(page, 'Hauptteil starten').click()
  const enable = async () => {
    const cap = page.getByRole('textbox', { name: 'Obergrenze in Watt' })
    await cap.fill('110')
    await cap.press('ArrowLeft')
    await page.locator('.enable-drive').click()
  }
  await enable()
  await expect.poll(rig.writes, { intervals: [30] }).toEqual([[0], [1], [0]])
  await rig.report(1)
  const link = page.locator('.target-link')
  await expect(link).toContainText('Soll 75 W')
  // Once a target exists even a single new reset must turn control off.
  await rig.report(1)
  const alert = page.locator('.ride-alerts .motor-alert')
  await expect(alert).toContainText('Die Rolle meldet einen Reset.')
  await expect(link).toContainText('Regelung aus')
  expect(await alert.evaluate((el) => getComputedStyle(el, '::before').content)).toBe('none')
  await snapshot(page, 'reset')
  await page.keyboard.press('t')
  await enable()
  await expect(link).toContainText('Soll 75 W')
  await expect(alert).toHaveCount(0)
  const before = await rig.writes()
  await page.keyboard.press('t')
  await expect(page.locator('.phase-body h2')).toHaveText('132–147 bpm')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Shift+ArrowUp')
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' })))
  expect(await rig.writes()).toEqual(before)
  await page.keyboard.press('ArrowRight')
  await expect.poll(async () => (await rig.writes()).at(-1)).toEqual([5, 80, 0])
  await expect(link).toContainText('Soll 80 W')
  await page.keyboard.press('ArrowLeft')
  await expect(link).toContainText('Soll 75 W')
  await page.keyboard.press('x')
  await expect.poll(async () => (await rig.writes()).slice(-2)).toEqual([[5, 5, 0], [1]])
  await expect(link).toContainText('Regelung aus')
  const stopped = await rig.writes()
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.ride-notice')).toContainText('Regelung aus')
  expect(await rig.writes()).toEqual(stopped)

  // X also cancels the very next activation while the trainer's status is outstanding.
  await page.keyboard.press('t')
  await enable()
  await expect.poll(async () => (await rig.writes()).slice(stopped.length)).toEqual([[0], [1], [0]])
  await page.keyboard.press('x')
  await expect.poll(async () => (await rig.writes()).slice(stopped.length)).toEqual([[0], [1], [0], [1]])
  await expect(link).toContainText('Regelung aus')
  await expect(page.locator('main')).toHaveAttribute('data-phase', 'riding')
})

test('advances one phase directly on the road and guards the next tap without disabling stop', async ({
  page,
}) => {
  test.setTimeout(110_000)
  const rig = await startPlan(page)
  const part = button(page, 'Zum Hauptteil')
  const cool = button(page, 'Zum Cooldown')
  const link = page.locator('.target-link')
  await approve(page).click()
  await expect(part).toHaveCount(0)
  await rig.update({ power: 45 })
  await expect(link).toContainText('Soll 45 W')
  await expect(part).toBeEnabled({ timeout: 4000 })
  for (const [width, height] of [
    [1440, 900],
    [768, 1024],
    [1024, 600],
  ]) {
    await page.setViewportSize({ width, height })
    await part.click({ trial: true })
    await stop(page).click({ trial: true })
    await expect
      .poll(async () =>
        page.locator('.ride-target').evaluate((el) => {
          const rect = (selector: string) => el.querySelector(selector)!.getBoundingClientRect()
          const stop = rect('.cut-drive'),
            next = rect('.phase-advance')
          return stop.bottom <= next.top && next.left >= 0 && next.bottom < innerHeight * 0.75
        }),
      )
      .toBe(true)
  }
  await snapshot(page, 'wechsel')
  const center = await part.boundingBox()
  expect(center).toBeTruthy()
  await page.mouse.dblclick(center!.x + center!.width / 2, center!.y + center!.height / 2)
  await expect(link).toContainText('Hauptteil')
  await expect(cool).toBeDisabled()
  await expect(stop(page)).toBeEnabled()
  await expect(cool).toBeEnabled()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(link).toContainText('Hauptteil')
  await rig.update({ power: 55, pulse: 136 })
  await snapshot(page, 'wechsel-mitte')
  await cool.press('Enter')
  await expect(link).toContainText('Cooldown')
  await expect(page.locator('.ride-target .phase-advance')).toHaveCount(0)
  await expect(stop(page)).toBeEnabled()
  await page.keyboard.press('x')
  await expect.poll(async () => (await rig.writes()).at(-1)).toEqual([1])
  await button(page, 'Beenden').click()
  await button(page, 'Fahrt speichern').click()
  await expect.poll(async () => (await journal(page))[0][0]?.status).toBe('saved')
  const [[entry]] = await journal(page)
  expect(entry.workout?.sections.map(({ phase }) => phase)).toEqual(['warmup', 'main', 'cooldown'])
  expect((await rig.writes()).filter(([op]) => op === 7)).toHaveLength(1)
})

test('a double space on a phase change keeps the ride moving and X still stops the trainer', async ({
  page,
}) => {
  test.setTimeout(110_000)
  const rig = await startPlan(page)
  await approve(page).click()
  await rig.update({ power: 45 })
  const main = button(page, 'Zum Hauptteil')
  await expect(main).toBeEnabled()
  await page.keyboard.press('Tab')
  await main.focus()
  await page.keyboard.press('Space')
  await page.keyboard.press('Space')
  await expect(page.locator('.target-link')).toContainText('Hauptteil')
  await expect(page.locator('main')).toHaveAttribute('data-phase', 'riding')
  await expect(stop(page)).toBeVisible()
  await page.keyboard.press('x')
  await expect.poll(async () => (await rig.writes()).at(-1)).toEqual([1])
})

test.describe('phase changes by touch', () => {
  test.use({ hasTouch: true, viewport: { width: 768, height: 1024 } })
  test('an open main part can switch to a timed cooldown without moving Stop into the second tap', async ({
    page,
  }) => {
    test.setTimeout(110_000)
    const rig = await startPlan(page, 104, false, 'open')
    await approve(page).tap()
    await rig.update({ power: 45 })
    const main = button(page, 'Zum Hauptteil')
    await expect(main).toBeEnabled()
    await main.tap()
    const cool = button(page, 'Zum Cooldown')
    await expect(cool).toBeEnabled()
    await expect(page.locator('.interval-line')).toBeHidden()
    await expect(page.getByLabel('Zeit im Hauptteil')).toBeVisible()
    await rig.update({ power: 55, pulse: 136, targetDelay: 350 })
    const area = (await cool.boundingBox())!
    const x = area.x + area.width / 2
    const y = area.y + area.height / 2
    const before = await stop(page).boundingBox()
    await page.touchscreen.tap(x, y)
    await page.waitForTimeout(140)
    await expect(page.locator('.target-link')).toContainText('Cooldown')
    await expect(page.locator('.interval-line')).toBeVisible()
    const after = await stop(page).boundingBox()
    expect(Math.abs(after!.y - before!.y)).toBeLessThan(1)
    expect(after!.y + after!.height).toBeLessThan(area.y)
    await page.touchscreen.tap(x, y)
    await expect(stop(page)).toBeVisible()
    await expect(page.locator('main')).toHaveAttribute('data-phase', 'riding')
    await stop(page).tap()
    await expect.poll(async () => (await rig.writes()).at(-1)).toEqual([1])
    expect((await rig.writes()).filter(([op]) => op === 7)).toHaveLength(1)
  })

  test('a second tap cannot jump into cooldown or block an immediate stop', async ({ page }) => {
    test.setTimeout(110_000)
    const rig = await startPlan(page)
    await approve(page).tap()
    await rig.update({ power: 45 })
    const main = button(page, 'Zum Hauptteil')
    await expect(main).toBeEnabled()
    // Keep the command in flight across the second tap. The stop button must never
    // slide under the first finger when the short confirmation text appears.
    await rig.update({ targetDelay: 350 })
    const area = (await main.boundingBox())!
    const { x, y } = { x: area.x + area.width / 2, y: area.y + area.height / 4 }
    await page.touchscreen.tap(x, y)
    await page.waitForTimeout(140)
    await page.touchscreen.tap(x, y)
    await expect(button(page, 'Zum Cooldown')).toBeDisabled()
    await expect(stop(page)).toBeVisible()
    await expect(page.locator('.target-link')).toContainText('Hauptteil')
    await stop(page).tap()
    await expect.poll(async () => (await rig.writes()).at(-1)).toEqual([1])
    await expect(page.locator('.target-link')).toContainText('Regelung aus')
    expect((await rig.writes()).filter(([op]) => op === 7)).toHaveLength(1)
  })
})

test('saves a local trainer log after radio loss and clears it without a reconnect', async ({
  page,
}) => {
  test.setTimeout(110_000)
  const rig = await preparePlan(page)
  const trainer = page.getByRole('region', { name: 'Smarttrainer' })
  await trainer.getByText('Signal prüfen').click()
  await expect(button(page, 'Protokoll speichern')).toHaveCount(0)
  await button(page, 'Protokoll starten').click()
  await expect(button(page, 'Protokoll beenden')).toBeVisible()
  await depart(page, rig)
  await approve(page).click()
  await rig.update({ power: 47, pulse: 106 })
  await expect(page.locator('.target-link')).toContainText('Soll 45 W')
  await page.keyboard.press('x')
  await expect.poll(async () => (await rig.writes()).at(-1)).toEqual([1])
  const sent = await rig.writes()
  await rig.report(0x08, 110, 0)
  await expect(page.locator('.motor-alert')).toContainText('110 W')
  await rig.update({ drop: 'bike' })
  await page.locator('.ride-sensors').click()
  await expect(trainer.getByRole('button', { name: 'Verbinden', exact: true })).toBeVisible()
  await expect(button(page, 'Protokoll speichern')).toBeVisible()
  // A double tap on Stop must not immediately discard the only copy.
  await button(page, 'Protokoll beenden').dblclick()
  await expect(button(page, 'Protokoll verwerfen')).toBeEnabled()
  await snapshot(page, 'rollenprotokoll')
  const download = page.waitForEvent('download')
  await button(page, 'Protokoll speichern').click()
  const file = await download
  expect(file.suggestedFilename()).toBe('Strom-Rollenprotokoll.txt')
  const log = await readFile(await file.path(), 'utf8')
  expect(log).toContain('Zielleistung 45 W')
  expect(log).toMatch(
    /Antwort +Reset \(0x01\): OK[\s\S]*Status +Zielleistung 110 W[\s\S]*Verbindung beendet/,
  )
  expect(log).not.toMatch(/VANRYSEL|WHOOP|bpm|47 W|106 bpm|[0-9]{4}-[0-9]{2}-[0-9]{2}/i)
  await button(page, 'Protokoll verwerfen').click()
  await expect(button(page, 'Protokoll speichern')).toHaveCount(0)
  await expect(button(page, 'Protokoll starten')).toHaveCount(0)
  expect(await rig.writes()).toEqual(sent)
})

test('one approval takes a complete timed ride from warm-up to saved cooldown', async ({ page }) => {
  test.setTimeout(310_000)
  const faults: string[] = []
  page.on('pageerror', (err) => faults.push(err.message))
  const rig = await startPlan(page, 104, false, true)
  await approve(page).click()
  expect(await rig.writes()).toEqual([])
  await rig.update({ power: 45 })
  // Model a trainer which follows each requested load. Keep the heart rate below the main
  // band here so the ride must make a real adjustment, then ease out of it in steps.
  await page.evaluate(() => {
    const rig = Reflect.get(window, 'rig')
    window.setInterval(() => {
      const latest = (rig.writes as number[][]).filter(([op]) => op === 5).at(-1)
      if (latest) rig.update({ power: latest[1] + 256 * latest[2] })
    }, 100)
  })
  const commands = async () =>
    (await rig.writes()).filter(([op]) => op === 5).map(([, lo, hi]) => lo + (hi << 8))
  const link = page.locator('.target-link')
  await expect(link).toContainText('Soll 45 W')
  await expect(link).toContainText('Hauptteil', { timeout: 84000 })
  const warmup = await commands()
  await snapshot(page, 'hauptteil')
  await expect(link).toContainText('Cooldown', { timeout: 84000 })
  await snapshot(page, 'cooldown')
  await expect
    .poll(async () => (await rig.writes()).slice(-2), { timeout: 84000 })
    .toEqual([[5, 5, 0], [1]])
  await expect(stop(page)).toHaveCount(0)
  await button(page, 'Beenden').click()
  await button(page, 'Fahrt speichern').click()
  await expect.poll(async () => (await journal(page))[0][0]?.status).toBe('saved')
  const [[entry], chunks] = await journal(page)
  const targets = await commands()
  const peak = Math.max(...targets)
  const tail = targets.slice(targets.lastIndexOf(peak) + 1, -1)
  expect(warmup).toEqual([45, 55, 65, 75])
  expect(peak).toBeGreaterThan(75)
  expect(peak).toBeLessThanOrEqual(110)
  expect(tail.length).toBeGreaterThanOrEqual(3)
  expect(tail).toEqual([...tail].sort((a, b) => b - a))
  expect(tail.at(-1)).toBe(40)
  expect(entry.workout?.sections.map(({ phase, from }) => [phase, Math.round(from)])).toEqual([
    ['warmup', 0],
    ['main', 60],
    ['cooldown', 120],
    ['free', 180],
  ])
  expect(chunks.flatMap((c) => c.samples).length).toBeGreaterThanOrEqual(179)
  expect(faults).toEqual([])
})

test('a lower limit survives the sensor detour, Escape and a language switch without granting control', async ({
  page,
}) => {
  test.setTimeout(110_000)
  const rig = await preparePlan(page)
  const cap = page.getByRole('textbox', { name: 'Obergrenze in Watt' })
  await page.getByRole('dialog').getByRole('button', { name: 'Losfahren', exact: true }).click()
  await expectStartDialog(page, rig)
  await expect(cap).toHaveValue('110')
  await expect(approve(page)).toBeDisabled()
  await cap.fill('90')
  await page.getByRole('dialog').getByRole('button', { name: 'Sensoren', exact: true }).click()
  await depart(page, rig)
  await expect(cap).toHaveValue('90')
  await expect(approve(page)).toBeEnabled()
  await cap.clear()
  await page.keyboard.press('Escape')
  await button(page, 'Losfahren').click()
  await expectStartDialog(page, rig)
  await expect(cap).toHaveValue('')
  await expect(approve(page)).toBeDisabled()
  await cap.fill('85')
  await page.keyboard.press('Escape')
  expect(await rig.writes()).toEqual([])
  await button(page, 'Einstellungen').click()
  await page.getByRole('radio', { name: 'Bedienung' }).or(button(page, 'Bedienung')).first().click()
  await button(page, 'English').click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await button(page, 'Start workout').click()
  await button(page, 'Training goal').click()
  await expect(button(page, 'Zone 2 · 132–147 bpm')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.phase-main')).toContainText('35 min')
  await button(page, 'Customize').click()
  await expect(page.locator('input[name=limit]')).toHaveValue('85')
  await expect(page.locator('main')).toHaveAttribute('data-phase', 'ready')
  expect(await rig.writes()).toEqual([])
})

test('editing the heart rate range on the road preserves the guided response pace on a 10 W grid', async ({
  page,
}) => {
  test.setTimeout(110_000)
  const rig = await preparePlan(page, 104, false, false, 10)
  await depart(page, rig)
  await approve(page).click()
  await rig.update({ power: 45, pulse: 136 })
  await expect(page.locator('.target-link')).toContainText('Soll 45 W')
  await button(page, 'Zum Hauptteil').click()
  await expect(page.locator('.target-link')).toContainText('Hauptteil')
  await rig.update({ power: 75, pulse: 136 })
  await button(page, 'Trainingsziel').click()
  await button(page, 'Ziel ändern').click()
  await page.locator('input[name=max]').fill('145')
  await button(page, 'Ziel an Rolle senden').click()
  await expect(page.locator('.phase-body h2')).toHaveText('132–145 bpm')
  await page.keyboard.press('Escape')
  await page.keyboard.press('x')
  await expect.poll(async () => (await rig.writes()).at(-1)).toEqual([1])
  await button(page, 'Beenden').click()
  await button(page, 'Fahrt speichern').click()
  await expect.poll(async () => (await journal(page))[0][0]?.status).toBe('saved')
  const [[entry]] = await journal(page)
  const main = entry.workout?.sections.filter((section) => section.phase === 'main')
  expect(main?.at(-1)?.goal).toMatchObject({
    kind: 'pulse',
    min: 132,
    max: 145,
    pacing: { stepUpWatts: 10, upSeconds: 30 },
  })
  expect((await rig.writes()).filter(([op]) => op === 7)).toHaveLength(1)
})

test('a single choice of zone and duration, then approval and two fresh strokes', async ({ page }) => {
  test.setTimeout(110_000)
  const rig = await startPlan(page)
  await expect(approve(page)).toBeEnabled()
  const cap = page.getByRole('textbox', { name: 'Obergrenze in Watt' })
  await expect(cap).toHaveValue('110')
  await expect(page.locator('.program-first')).toContainText('45 W')
  await snapshot(page, 'freigabe')
  await cap.fill('401')
  await expect(approve(page)).toBeDisabled()
  await cap.fill('43')
  await expect(page.locator('.program-first')).toContainText('40 W')
  await expect(page.locator('.training-outline')).not.toContainText('75 W')
  await cap.fill('105')
  await expect(approve(page)).toBeEnabled()
  // Synthetic clicks must not arm the device.
  await approve(page).evaluate((b: HTMLButtonElement) => b.click())
  await expect(page.locator('main')).toHaveAttribute('data-phase', 'ready')
  expect(await rig.writes()).toEqual([])
  await approve(page).click()
  await expect(page.locator('.target-link')).toContainText('Start 45 W')
  await expect(page.locator('.target-link')).not.toContainText('75 W')
  await expect(stop(page)).toBeVisible()
  await snapshot(page, 'bereit')
  expect(await rig.writes()).toEqual([])
  await rig.update({ power: 55 })
  await expect(page.locator('.target-link')).toContainText('Soll 45 W')
  expect(await rig.writes()).toEqual([[0], [1], [0], [7], [5, 45, 0]])
  await snapshot(page, 'fahrt')
  await page.keyboard.press('x')
  await expect.poll(async () => (await rig.writes()).slice(-2)).toEqual([[5, 5, 0], [1]])
  await expect(stop(page)).toHaveCount(0)
})

test('a late trainer target stays visible through the finish dialog and disconnection without writing', async ({
  page,
}) => {
  test.setTimeout(110_000)
  const rig = await startPlan(page)
  const alert = page.locator('.motor-alert')
  await approve(page).click()
  await rig.update({ power: 50 })
  await expect(page.locator('.target-link')).toContainText('Soll 45 W')
  await page.keyboard.press('x')
  await expect.poll(async () => (await rig.writes()).slice(-2)).toEqual([[5, 5, 0], [1]])
  await expect(alert).toHaveCount(0)
  const released = await rig.writes()
  await rig.report(0x08, 110, 0)
  await expect(alert).toContainText('110 W')
  await expect(alert).toContainText('Prüfe den Widerstand')
  await snapshot(page, 'nachlauf')
  await button(page, 'Beenden').click()
  await expect(page.locator('.finish .motor-alert')).toContainText('110 W')
  await button(page, 'Abbrechen').click()
  await expect(page.locator('.ride-alerts .motor-alert')).toContainText('110 W')
  await rig.update({ drop: 'bike' })
  await expect(alert).toContainText('110 W')
  expect(await rig.writes()).toEqual(released)
})

test('an intervention during Reset is visible even without a known watt figure', async ({ page }) => {
  test.setTimeout(110_000)
  const rig = await startPlan(page)
  await approve(page).click()
  await rig.update({ power: 50 })
  await expect(page.locator('.target-link')).toContainText('Soll 45 W')
  await rig.update({ duringReset: [0x03] })
  await stop(page).click()
  await expect.poll(async () => (await rig.writes()).slice(-2)).toEqual([[5, 5, 0], [1]])
  await expect(page.locator('.motor-alert')).toContainText('Prüfe den Widerstand')
  await expect(stop(page)).toHaveCount(0)
  await snapshot(page, 'eingriff')
})

test('a pulse gap at rest costs no approval and a second stop immediately aborts the restart', async ({
  page,
}) => {
  test.setTimeout(145_000)
  const rig = await startPlan(page)
  const link = page.locator('.target-link')
  await approve(page).click()
  await rig.update({ power: 50 })
  await expect(link).toContainText('Soll 45 W')
  await rig.update({ power: 0 })
  await expect(link).toContainText('Zum Fortsetzen treten', { timeout: 19_000 })
  await rig.update({ pulse: 0 })
  await expect(link).toContainText('Warte auf Puls', { timeout: 8200 })
  await rig.update({ pulse: 112, resetDelay: 650 })
  await expect(link).toContainText('Zum Fortsetzen treten')
  const count = (await rig.writes()).length
  await rig.update({ power: 58 })
  await expect
    .poll(async () => (await rig.writes()).slice(count), { intervals: [30] })
    .toEqual([[0], [1]])
  await rig.update({ power: 0 })
  await expect(page.locator('.motor-alert')).toHaveCount(0)
  await expect(link).toContainText('Zum Fortsetzen treten')
  expect((await rig.writes()).slice(count)).toEqual([[0], [1]])
  await rig.update({ resetDelay: 15, power: 60 })
  await expect.poll(async () => (await rig.writes()).slice(count + 2).at(-1)?.[0]).toBe(5)
  const target = (await rig.writes()).slice(count + 2).find(([op]) => op === 5)!
  expect(target[1]).toBeGreaterThan(0)
  expect(target[1]).toBeLessThan(45)
  await page.keyboard.press('x')
  await expect.poll(async () => (await rig.writes()).slice(-2)).toEqual([[5, 5, 0], [1]])
  await expect(stop(page)).toHaveCount(0)
})

test('stale or excessive pulse disallows approval and X cancels even before starting', async ({
  page,
}) => {
  test.setTimeout(110_000)
  const rig = await startPlan(page, 155)
  await expect(page.getByRole('status')).toContainText('über dem Ziel')
  await expect(approve(page)).toBeDisabled()
  await rig.update({ pulse: 118 })
  await expect(approve(page)).toBeEnabled()
  await rig.update({ pulse: 0 })
  await expect(approve(page)).toBeDisabled({ timeout: 8000 })
  await expect(page.getByRole('status')).toContainText('aktueller Puls')
  await rig.update({ pulse: 115 })
  await approve(page).click()
  await expect(stop(page)).toBeVisible()
  await button(page, 'Trainingsziel').click()
  const plan = page.getByRole('dialog', { name: 'Trainingsziel' })
  await expect(plan.locator('.cut-drive')).toBeVisible()
  await page.keyboard.press('x')
  await expect(plan.locator('.cut-drive')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await rig.update({ power: 80 })
  await expect(page.locator('main')).toHaveAttribute('data-phase', 'riding')
  await page.waitForTimeout(1000)
  expect(await rig.writes()).toEqual([])
  await expect(stop(page)).toHaveCount(0)
})

test('a read-only trainer can run the exact same plan without an approval', async ({ page }) => {
  test.setTimeout(110_000)
  const rig = await startPlan(page, 110, true)
  await expect(approve(page)).toBeDisabled()
  await expect(page.locator('.program-start [role="status"]')).toContainText(
    /keine Wattsteuerung|nur Messwerte/,
  )
  await button(page, 'Ohne Regelung fahren').click()
  await rig.update({ power: 65 })
  await expect(page.locator('main')).toHaveAttribute('data-phase', 'riding')
  await expect(page.locator('.target-link')).toContainText('Warm-up')
  await expect(page.locator('.target-link')).toContainText('Regelung aus')
  expect(await rig.writes()).toEqual([])
})

test('losing the trainer before approval returns to the hardware list', async ({ page }) => {
  test.setTimeout(100_000)
  const rig = await startPlan(page)
  await expect(approve(page)).toBeEnabled()
  await rig.update({ drop: 'bike' })
  await expect(page.getByRole('region', { name: 'Smarttrainer' })).toBeVisible()
  await expect(page.locator('main')).toHaveAttribute('data-phase', 'ready')
  await expect(approve(page)).toHaveCount(0)
  expect(await rig.writes()).toEqual([])
})

test('small screens keep the complete target and the two ride choices within reach', async ({
  page,
}) => {
  test.setTimeout(110_000)
  const rig = await startPlan(page)
  await expect(approve(page)).toBeEnabled()
  for (const [width, height] of [
    [1280, 720],
    [1024, 620],
    [720, 480],
    [390, 844],
    [320, 640],
  ]) {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(340)
    await snapshot(page, 'breite-' + width)
    for (const element of [
      approve(page),
      button(page, 'Ohne Regelung fahren'),
      page.locator('.program-title'),
      page.locator('.training-outline'),
      page.locator('.program-settings'),
    ]) {
      const { x, width: box } = (await element.boundingBox()) ?? { x: -1, width: -1 }
      expect(x).toBeGreaterThanOrEqual(0)
      expect(x + box).toBeLessThanOrEqual(width)
    }
    const overflow = await page.locator('.plan-scroll').evaluate((el) => el.scrollWidth - el.clientWidth)
    expect(overflow).toBeLessThanOrEqual(1)
  }
  await button(page, 'Anpassen').click()
  await expect(button(page, '45 min')).toHaveAttribute('aria-pressed', 'true')
  await button(page, 'Anpassen').click()
  await expect(page.locator('input[name=main]')).toHaveValue('35')
  await page.keyboard.press('Escape')
  expect(await rig.writes()).toEqual([])
})
