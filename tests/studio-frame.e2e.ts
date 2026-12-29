import { test, expect } from '@playwright/test'
import { enter } from './start'

// A correctly positioned steady frame used to conceal a brief, oversized rider
// in the middle of the controls. Sample the first frame the studio makes visible.
test('the first frame shows the saved jersey on the right, clear of the menu', async ({ page }) => {
  test.setTimeout(75000)
  await page.setViewportSize({ width: 1280, height: 744 })
  await page.goto('/')
  await enter(page)
  const nav = page.getByRole('navigation', { name: 'Hauptmenü' }).last()
  for (const entry of ['Fahren', 'Dashboard', 'Strecke', 'saved']) {
    if (entry === 'Strecke') {
      await page.getByRole('button', { name: 'Gelbes Trikot', exact: true }).click()
      await expect(page.getByRole('button', { name: 'Gelbes Trikot', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      )
    }
    if (entry === 'saved') {
      await page.getByRole('button', { name: 'Gelbes Trikot', exact: true }).click()
      await page.getByRole('button', { name: 'Anziehen', exact: true }).click()
      await expect(page.locator('main')).toHaveAttribute('data-view', 'home')
    } else if (entry !== 'Fahren') await nav.getByRole('button', { name: entry, exact: true }).click()
    const sample = await page.evaluateHandle(() => {
      const view = document.createElement('canvas')
      view.width = 160
      view.height = 90
      const ctx = view.getContext('2d', { willReadFrequently: true })!
      let first: { x: number; y: number; n: number; orange: number; yellow: number } | undefined
      // Read before WebGL may clear the drawing buffer. The initial profile
      // wears orange. The yellow jersey comes back only after we save it.
      const obs = new MutationObserver(() => {
        const canvas = document.querySelector<HTMLCanvasElement>(
          'dialog[open] .fit-photo canvas[data-ready]',
        )
        if (
          !canvas ||
          !canvas.width ||
          !canvas.height ||
          !canvas.checkVisibility({ visibilityProperty: true })
        )
          return
        ctx.clearRect(0, 0, view.width, view.height)
        ctx.drawImage(canvas, 0, 0, view.width, view.height)
        const data = ctx.getImageData(0, 0, view.width, view.height).data
        let x = 0,
          y = 0,
          n = 0,
          orange = 0,
          yellow = 0
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i],
            g = data[i + 1],
            b = data[i + 2]
          if (data[i + 3] < 120 || r < 120 || r < 1.44 * b || g > r * 1.12) continue
          if (r > 1.38 * g) orange++
          else if (g > r * 0.82 && g > b * 1.45) yellow++
          else continue
          n++
          x += (i / 4) % view.width
          y += Math.floor(i / (4 * view.width))
        }
        if (n < 9) return
        first = { x: x / (view.width * n), y: y / (view.height * n), n, orange, yellow }
        obs.disconnect()
      })
      obs.observe(document, { subtree: true, attributeFilter: ['data-ready'], childList: true })
      return { first: () => first, stop: () => obs.disconnect() }
    })
    await nav.getByRole('button', { name: 'Umkleide', exact: true }).click()
    try {
      await expect(page.locator('dialog[open] .fit-photo canvas[data-ready]')).toBeVisible({
        timeout: 20000,
      })
      await expect.poll(() => sample.evaluate((p) => p.first())).toBeDefined()
      const pose = await sample.evaluate((p) => p.first()!)
      // The centre of the default jersey sits at about 76% of this viewport.
      if (entry === 'saved') expect.soft(pose.yellow, entry).toBeGreaterThan(pose.n * 0.3)
      else expect.soft(pose.orange, entry).toBeGreaterThan(pose.yellow * 2)
      expect.soft(pose.x, entry).toBeGreaterThan(0.65)
      expect.soft(pose.x, entry).toBeLessThan(0.86)
      expect.soft(pose.y, entry).toBeGreaterThan(0.25)
      expect.soft(pose.y, entry).toBeLessThan(0.48)
    } finally {
      await sample.evaluate((p) => p.stop())
      await sample.dispose()
    }
  }
})
