import { test, expect, type Page } from '@playwright/test'

async function verifyRow(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height })
  const values = await page.locator('.ride-bottom').evaluate((row) => {
    const rect = (selector: string) => row.querySelector(selector)!.getBoundingClientRect()
    const mid = (r: DOMRect) => r.top + r.height / 2
    const location = rect('.location'),
      tools = rect('.tools')
    const pause = rect('.transport-switch'),
      finish = rect('.transport-finish')
    const goal = row.querySelector('.goal-note')?.getBoundingClientRect()
    const demo = row.querySelector('.demo-input')?.getBoundingClientRect()
    return {
      clearance: tools.left - finish.right,
      leftClearance: (demo ?? pause).left - location.right,
      location: mid(location),
      pause: mid(pause),
      tools: mid(tools),
      finish: mid(finish),
      demo: demo && mid(demo),
      demoFits: !demo || (demo.left >= 0 && demo.right < pause.left),
      x: pause.left + pause.width / 2,
      icons: [...row.querySelectorAll('.tools button')].map((i) => mid(i.getBoundingClientRect())),
      goalClears: !goal || goal.bottom <= pause.top,
      onScreen: tools.right <= innerWidth && pause.bottom <= innerHeight,
    }
  })
  const horizontal = (width >= 800 || height <= 520) && width >= 640
  const label = width + '×' + height + ' ' + JSON.stringify(values)
  expect(Math.abs(values.location - values.tools), label).toBeLessThan(1)
  if (horizontal) {
    expect(Math.abs(values.pause - values.tools), label).toBeLessThan(1)
    expect(values.clearance, label).toBeGreaterThan(0)
    expect(values.leftClearance, label).toBeGreaterThan(0)
  }
  for (const y of [values.demo, values.finish])
    if (y !== undefined) expect(Math.abs(y - values.pause), label).toBeLessThan(1)
  for (const y of values.icons) expect(Math.abs(y - values.tools), label).toBeLessThan(1)
  expect(Math.abs(values.x - width / 2), label).toBeLessThan(1)
  expect(values.demoFits, label).toBe(true)
  expect(values.goalClears, label).toBe(true)
  expect(values.onScreen, label).toBe(true)
}

for (const goal of [false, true])
  test(
    'shares one optical axis across the ride controls' + (goal ? ' with a goal' : ' without a goal'),
    async ({ page }) => {
      test.setTimeout(110_000)
      if (goal)
        await page.addInitScript(() =>
          localStorage.setItem('strom.settings.1', JSON.stringify({ targetMinutes: 45 })),
        )
      await page.goto('/')
      await page.getByRole('button', { name: 'Probefahrt', exact: true }).click()
      await expect(page.locator('main')).toHaveAttribute('data-world', 'ready', { timeout: 65_000 })
      const pause = page.locator('.transport-switch')
      await expect(pause).toHaveAttribute('aria-label', 'Pause')
      await expect(page.locator('.goal-note')).toHaveCount(goal ? 1 : 0)
      await pause.hover()
      await expect(page.locator('.fan')).toHaveAttribute('data-open', 'true')
      await page.evaluate(() => document.fonts.ready)
      for (const [w, h] of [
        [1440, 830],
        [1280, 643],
        [1512, 875],
        [1920, 1080],
        [1024, 650],
        [834, 550],
        [844, 390],
        [800, 521],
        [640, 360],
        [390, 844],
        [376, 812],
        [320, 568],
      ])
        await verifyRow(page, w, h)
      await page.setViewportSize({ width: 1440, height: 830 })
      await page.mouse.click(10, 369)
      await expect(page.locator('.fan')).not.toHaveAttribute('data-open', 'true')
      await verifyRow(page, 1440, 830)
      await pause.click()
      await expect(pause).toHaveAttribute('aria-label', 'Weiterfahren')
      for (const [w, h] of [
        [1440, 830],
        [1280, 643],
        [844, 390],
        [800, 521],
        [640, 360],
        [390, 844],
        [320, 568],
      ])
        await verifyRow(page, w, h)
    },
  )
