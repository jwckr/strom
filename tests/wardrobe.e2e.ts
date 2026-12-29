import { test, expect } from '@playwright/test'
import { enter } from './start'

test('only builds a city on demand and can cancel the preview without losing the outfit', async ({
  page,
}) => {
  const errors: Error[] = []
  page.on('pageerror', (e) => errors.push(e))
  const main = page.locator('main')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const studio = page.locator('.fit-photo canvas')
  const terrain: string[] = []
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/terrain/rhine.bin', async (route) => {
    terrain.push(route.request().url())
    await gate
    await route.continue()
  })
  await page.goto('/')
  await enter(page)
  await button('Umkleide').click()
  await button('Düsseldorf 1288').click()
  await expect(studio).toHaveAttribute('data-ready', 'true', { timeout: 15000 })
  await expect(main).toHaveAttribute('data-world', 'idle')
  expect(terrain).toEqual([])
  try {
    await button('Auf der Strecke').click()
    await expect.poll(() => terrain.length).toBe(1)
    await expect(main).toHaveAttribute('data-world', 'loading')
    await expect(studio).toBeVisible()
    await button('Gelbes Trikot').click()
    await button('Streckenvorschau abbrechen').click()
    await expect(main).toHaveAttribute('data-world', 'idle')
    await expect(button('Gelbes Trikot')).toHaveAttribute('aria-pressed', 'true')
    await expect(studio).toBeVisible()
  } finally {
    release()
  }
  await button('Auf der Strecke').click()
  await expect(main).toHaveAttribute('data-world', 'ready', { timeout: 45000 })
  await expect(studio).toBeHidden()
  await button('Studio').click()
  await expect(main).toHaveAttribute('data-world', 'idle')
  await expect(studio).toBeVisible()
  await expect(button('Gelbes Trikot')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(main).toHaveAttribute('data-view', 'home')
  await expect(main).toHaveAttribute('data-phase', 'ready')
  expect(errors).toEqual([])
})

test('previews a club print, preserves zeroes and keeps it separate from a plain jersey', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const style = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('strom.settings.1') ?? '{}').rider)
  const sign = page.getByRole('textbox', { name: 'Schriftzug' })
  const number = page.getByRole('textbox', { name: 'Rückennummer' })
  await page.goto('/')
  await enter(page)
  await expect(page.locator('main')).toHaveAttribute('data-scene', 'ready', { timeout: 30000 })
  await click('Umkleide')
  await click('Trikotfarbe Rosé')
  await click('Selbst gestalten')
  await expect(number).toHaveValue('759')
  await sign.fill('')
  await sign.pressSequentially('flott  am ')
  await sign.pressSequentially('rhein')
  await expect(sign).toHaveValue('FLOTT AM RHE')
  await sign.fill('Düsseldorf')
  await number.fill('00-759')
  await click('Trikotfarbe Karminrot')
  await click('Akzentfarbe Elfenbein')
  await expect(page.locator('.lane-options [aria-pressed="true"] canvas')).toHaveAttribute(
    'data-ready',
    'true',
  )
  await click('Einfarbig')
  await expect(page.getByRole('button', { name: 'Trikotfarbe Rosé' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await click('Mein Trikot')
  await click('Auf der Strecke')
  await expect(page.locator('main')).toHaveAttribute('data-view', 'fitting')
  await expect(page.locator('main')).toHaveAttribute('data-world', 'ready', { timeout: 45_000 })
  await click('Anziehen')
  const saved = await style()
  expect(saved).toMatchObject({
    kit: 'club',
    jersey: '#e9acc4',
    clubColor: '#ce153c',
    trimColor: '#f5efdf',
    callsign: 'DÜSSELDORF',
    raceNumber: '0075',
  })
  await page.reload()
  await enter(page)
  await click('Umkleide')
  await expect(sign).toHaveValue('DÜSSELDORF')
  await expect(number).toHaveValue('0075')
  await page.setViewportSize({ width: 320, height: 568 })
  await sign.fill('')
  await number.fill('')
  for (const part of [page.locator('.fitting .lane-copy'), page.locator('.fitting .lane-button')])
    await expect(part).toBeInViewport({ ratio: 0.98 })
  await page.keyboard.press('Escape')
  expect(await style()).toEqual(saved)
  expect(errors).toEqual([])
})

test('jersey, ride preview and discard stay separate from the persisted bike', async ({ page }) => {
  const errors: Error[] = []
  page.on('pageerror', (e) => errors.push(e))
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const style = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('strom.settings.1') ?? '{}').rider)
  await page.goto('/')
  await enter(page)
  await expect(page.locator('main')).toHaveAttribute('data-scene', 'ready', { timeout: 30000 })
  const initial = await style()
  await click('Umkleide')
  await click('Düsseldorf 1288')
  await click('Auf der Strecke')
  await expect(page.locator('main')).toHaveAttribute('data-view', 'fitting')
  await expect(page.locator('main')).toHaveAttribute('data-world', 'ready', { timeout: 45_000 })
  await click('Rücken')
  await click('Vergrößern')
  await click('Studio')
  await page.keyboard.press('Escape')
  expect(await style()).toEqual(initial)
  await click('Umkleide')
  await click('Düsseldorf 1288')
  await click('Anziehen')
  await expect(page.locator('main')).toHaveAttribute('data-view', 'home')
  expect((await style()).kit).toBe('rhein')
  await page.reload()
  await enter(page)
  await click('Umkleide')
  await expect(page.getByRole('button', { name: 'Düsseldorf 1288', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await click('Ausrüstung zurücksetzen')
  await click('Anziehen')
  expect((await style()).kit).toBe('solid')
  expect(errors).toEqual([])
})

test('both figures keep their equipment in the previews, on the road and after a reload', async ({
  page,
}) => {
  const errors: Error[] = []
  page.on('pageerror', (e) => errors.push(e))
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const click = (name: string) => button(name).click()
  const profile = () => page.evaluate(() => JSON.parse(localStorage.getItem('strom.settings.1') ?? '{}'))
  await page.goto('/')
  await enter(page)
  await expect(page.locator('main')).toHaveAttribute('data-scene', 'ready', { timeout: 30000 })
  await click('Umkleide')
  await click('Gelbes Trikot')
  await click('Figur')
  await click('Fahrerin')
  await expect(button('Mittel')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.fitting .lane-note')).toContainText('Fahrerin · Mittlere Statur · Hautton')
  await click('Schmal')
  await expect(page.locator('.fitting .lane-note')).toContainText('Fahrerin · Schmale Statur')
  await click('Trinken ansehen')
  await click('Auf der Strecke')
  await expect(page.locator('main')).toHaveAttribute('data-view', 'fitting')
  await expect(page.locator('main')).toHaveAttribute('data-world', 'ready', { timeout: 45_000 })
  await click('Trinken ansehen')
  await click('Anziehen')
  expect((await profile()).rider).toMatchObject({ athlete: 'woman', kit: 'leader', build: 'slim' })
  await page.reload()
  await enter(page)
  await click('Umkleide')
  await click('Figur')
  await expect(button('Fahrerin')).toHaveAttribute('aria-pressed', 'true')
  await click('Fahrer')
  await click('Anziehen')
  expect((await profile()).rider).toMatchObject({ athlete: 'man', kit: 'leader', build: 'slim' })
  expect(errors).toEqual([])
})
