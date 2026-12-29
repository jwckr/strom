import { test, expect, type Page } from '@playwright/test'
import { enter } from './start'

const picture = (page: Page, kit: string) =>
  page
    .locator('.fitting canvas[data-kit="' + kit + '"][data-ready]')
    .evaluate((c) => (c as HTMLCanvasElement).toDataURL())

test('an unfinished photograph cannot overwrite a colour the rider returned to', async ({ page }) => {
  test.setTimeout(50000)
  await page.goto('/')
  await enter(page)
  await page.getByRole('button', { name: 'Umkleide', exact: true }).click()
  await expect(page.locator('.fitting [data-ready][data-kit]')).toHaveCount(7, { timeout: 20000 })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const pink = 'Trikotfarbe Rosé',
    red = 'Trikotfarbe Karminrot'
  const first = await picture(page, 'solid')
  await button(pink).click()
  await expect.poll(async () => (await picture(page, 'solid')) !== first).toBe(true)
  const rose = await picture(page, 'solid')
  await button(red).click()
  await expect.poll(async () => (await picture(page, 'solid')) !== rose).toBe(true)
  const saved = await picture(page, 'solid')
  // Undo the choice at different stages of making the thumbnail, including
  // a frame after assigning the material and a frame after starting the draw.
  for (const ms of [75, 120, 165]) {
    await page.evaluate(
      ({ pink, red, ms }) =>
        new Promise<void>((done) => {
          const select = (name: string) =>
            document
              .querySelector<HTMLButtonElement>('.fitting button[aria-label="' + name + '"]')!
              .click()
          select(pink)
          setTimeout(() => {
            select(red)
            done()
          }, ms)
        }),
      { pink, red, ms },
    )
    // An immediate check reads the old, still correct canvas. Give the
    // previously requested frame time to arrive before checking again.
    await page.evaluate(async () => {
      for (let i = 0; i < 24; i++) await new Promise(requestAnimationFrame)
    })
    expect((await picture(page, 'solid')) === saved, 'colour after undo at ' + ms + ' ms').toBe(true)
  }
})

test('the route planner keeps the header after leaving the studio', async ({ page }) => {
  await page.goto('/')
  await enter(page)
  await page.getByRole('button', { name: 'Umkleide', exact: true }).click()
  await page.locator('.fitting[open]').getByRole('button', { name: 'Strecke', exact: true }).click()
  const routes = page.getByRole('dialog', { name: 'Strecken', exact: true })
  await routes.getByRole('button', { name: 'Strecke planen', exact: true }).click()
  const state = await page.locator('.route-page.planning[open]').evaluate((view) => ({
    home: getComputedStyle(document.querySelector('.home')!).opacity,
    dialog: getComputedStyle(view).opacity,
    header: getComputedStyle(view.querySelector('.menu-bar')!).opacity,
  }))
  expect(state).toEqual({ home: '0', dialog: '1', header: '1' })
})
