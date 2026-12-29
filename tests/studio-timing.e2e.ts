import { expect, test } from '@playwright/test'
import { enter } from './start'

// Opt-in like the film measurement in menu-motion.e2e.ts. Exercise the same
// transitions on real hardware, including a cold start and three returns.
if (process.env.STROM_MENU_STATS === '1') {
  test.use({
    viewport: { width: 1280, height: 744 },
    deviceScaleFactor: 2,
    reducedMotion: 'no-preference',
  })
  test('compares kit room entry with the other main menu pages', async ({ page }, info) => {
    if (process.env.SOFTWARE === '1') throw Error('Use hardware rendering for this comparison')
    const results = []
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('/')
    await enter(page)
    await expect(page.locator('.scene[data-current] [data-playing]')).toBeVisible()
    await page.waitForTimeout(1400)
    const nav = page.getByRole('navigation', { name: 'Hauptmenü' }).last()
    const targets = [
      'Umkleide',
      'Fahren',
      'Strecke',
      'Dashboard',
      'Umkleide',
      'Dashboard',
      'Strecke',
      'Umkleide',
      'Fahren',
      'Umkleide',
    ]
    for (const to of targets) {
      const current = nav.locator('[aria-current]')
      const from = await current.innerText()
      const button = nav.getByRole('button', { name: to, exact: true })
      const report = await button.evaluateHandle((target) => {
        // Consecutive rAF timestamps can hide an expensive callback. Measure when
        // JS actually regains control, starting inside the original click.
        const holder: { result?: Promise<{ times: number[]; ready: number | null }> } = {}
        target.addEventListener(
          'click',
          () => {
            const start = performance.now()
            const times = [0]
            let ready: number | null = null
            holder.result = new Promise((resolve) => {
              const frame = () => {
                const t = performance.now() - start
                times.push(t)
                if (
                  ready === null &&
                  document.querySelector('dialog[open] .fit-photo canvas[data-ready]')
                )
                  ready = t
                if (t < 2200) requestAnimationFrame(frame)
                else resolve({ times, ready })
              }
              requestAnimationFrame(frame)
            })
          },
          { capture: true, once: true },
        )
        return holder
      })
      await button.click()
      const sample = await report.evaluate((holder) => holder.result)
      await report.dispose()
      if (!sample) throw Error('Menu click did not reach the instrumented button')
      const { times, ready } = sample
      const gaps = times.slice(1).map((t, i) => t - times[i])
      const row = {
        from,
        to,
        ready: ready === null ? null : Math.round(ready),
        first350: times.filter((t) => t > 0 && t <= 350).length,
        longest: Math.round(Math.max(...gaps)),
        stalls: gaps.filter((t) => t >= 50).length,
      }
      console.log('Menüwechsel', JSON.stringify(row))
      results.push({ ...row, times })
      await expect(current).toHaveText(to)
      await expect(page.locator('main')).toHaveAttribute('data-world', 'idle')
      if (to === 'Umkleide') {
        await expect(page.locator('dialog[open] .fit-photo canvas[data-ready]')).toBeVisible()
      }
    }
    await info.attach('menu-transitions.json', {
      body: JSON.stringify(results),
      contentType: 'application/json',
    })
    expect(errors).toEqual([])
  })
}
