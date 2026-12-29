import { expect, test } from '@playwright/test'

// The full place and offset should stay legible on a tablet, including with another goal active.
for (const language of ['de', 'en']) {
  test(
    'keeps the finish visible beside the training controls on tablets – ' + language,
    async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.addInitScript((lang) => {
        localStorage.setItem('strom-sprache', lang)
        localStorage.setItem(
          'strom.settings.1',
          JSON.stringify({
            route: 'havel',
            targetKm: 11.1,
            pulseTarget: { min: 132, max: 147 },
          }),
        )
      }, language)
      await page.goto('/')
      await page
        .getByRole('button', {
          name: language === 'de' ? 'Workout starten' : 'Start workout',
          exact: true,
        })
        .click()
      const planner = page.locator('.goal-row .wish-open')
      const caption = planner.locator('span')
      await expect(caption).toHaveText(/Grunewaldturm/)
      await page.evaluate(() => document.fonts.ready)
      for (const [width, height] of [
        [1024, 600],
        [768, 1024],
        [1024, 768],
        [1440, 900],
      ]) {
        await page.setViewportSize({ width, height })
        await expect
          .poll(
            () =>
              caption.evaluate((s) => {
                const rect = s.getBoundingClientRect()
                const controls = [...s.closest('.goal-row')!.querySelectorAll('button')]
                return {
                  fullText:
                    rect.width > 0 &&
                    s.scrollWidth <= s.clientWidth + 1 &&
                    s.scrollHeight <= s.clientHeight + 1,
                  unreachable: controls
                    .filter((e) => {
                      const r = e.getBoundingClientRect()
                      return (
                        r.width > 0 &&
                        (r.left < 0 ||
                          r.right > innerWidth ||
                          !e.contains(
                            document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2),
                          ))
                      )
                    })
                    .map((e) => e.title || e.ariaLabel || e.innerText),
                }
              }),
            { message: width + ' × ' + height, timeout: 2500 },
          )
          .toEqual({ fullText: true, unreachable: [] })
      }
      await planner.focus()
      await page.keyboard.press('Enter')
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toBeHidden()
      await expect(planner).toBeFocused()
      await expect(caption).toHaveText(/Grunewaldturm/)
      await page.locator('.goal-row .wish-clear').click()
      await expect(planner).toBeFocused()
      await expect(caption).toHaveText(language === 'de' ? 'Strecke planen' : 'Plan route')
    },
  )
}
