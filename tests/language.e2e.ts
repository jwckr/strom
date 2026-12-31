import { expect, test, type Page } from '@playwright/test'

// Words that only occur in German. Names of places, courses and the map credit stay as they are.
const german =
  /\b(und|oder|nicht|ist|mit|für|ohne|deine?|dein|der|die|das|wird|Fahrt|Fahrzeit|Strecke|Rolle|Leistung|Puls|Tempo|Ziel|Zurück|Umkleide|Einstellungen|Beenden|Losfahren|Trikot|Speichern|Fertig|Abbrechen|Schließen|Watt)\b/

/** Visible text and accessible names of the page, so that icon buttons count as well. */
async function readable(page: Page) {
  return page.evaluate(() => {
    const parts = [document.body.innerText]
    for (const e of document.querySelectorAll('[aria-label],[title],[placeholder],[aria-valuetext]'))
      for (const name of ['aria-label', 'title', 'placeholder', 'aria-valuetext'])
        parts.push(e.getAttribute(name) ?? '')
    return parts.join('\n')
  })
}
async function expectEnglish(page: Page) {
  // Keep the official route name in both languages, including its conjunction.
  const text = (await readable(page)).replaceAll('Haxterberg und Almetal', '')
  const left = text.split('\n').filter((line) => german.test(line))
  expect(left).toEqual([])
}

test('switches to English in the settings and keeps it, with every page translated', async ({
  page,
}) => {
  const errors: Error[] = []
  page.on('pageerror', (error) => errors.push(error))
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await button('Workout starten').click()
  await button('Einstellungen').click()
  await page.getByRole('radio', { name: 'Bedienung' }).or(button('Bedienung')).first().click()
  const demo = (label: string) => page.getByRole('group', { name: label, exact: true }).locator('kbd')
  await expect(demo('Probefahrt')).toHaveText(['↑ / ↓', 'G', '← / →', '0'])
  await expect(demo('Fahrt')).toContainText(['+ / −'])
  await button('English').click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(button('Start workout')).toBeVisible()
  await expectEnglish(page)

  await button('Start workout').click()
  await expect(button('Plan route')).toBeVisible()
  await expect(button('Haxterberg und Almetal')).toBeVisible()
  await expect(button('Grafenberger Bergrunde')).toBeVisible()
  await expect(button('Paderborner Seentour')).toBeVisible()
  await expectEnglish(page)
  for (const name of ['Route', 'Dashboard', 'Kit room']) {
    await button(name).click()
    await expect(page.locator('dialog[open]')).toBeVisible()
    await page.waitForTimeout(500)
    await expectEnglish(page)
    await page.keyboard.press('Escape')
    await expect(page.locator('dialog[open]')).toHaveCount(0)
  }
  await button('Settings').click()
  for (const name of ['Display', 'Sound', 'Controls', 'Training']) {
    await page.getByRole('radio', { name }).or(button(name)).last().click()
    if (name === 'Controls') {
      await expect(demo('Demo ride')).toHaveText(['↑ / ↓', 'G', '← / →', '0'])
      await expect(demo('Ride')).toContainText(['+ / −'])
    }
    await expectEnglish(page)
  }
  await page.keyboard.press('Escape')
  await button('Connect hardware').click()
  await expectEnglish(page)

  await page.reload()
  await expect(button('Start workout')).toBeVisible()
  expect(errors).toEqual([])
})

test('the kit room offers the same choices in English', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('strom-sprache', 'en'))
  await page.goto('/')
  await page.getByRole('button', { name: 'Start workout', exact: true }).click()
  await page.getByRole('button', { name: 'Kit room', exact: true }).click()
  // The tabs use German words as keys. Without them the lanes would stay empty.
  await expect(page.getByRole('button', { name: 'Yellow jersey', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Jersey colour Lime', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Rider', exact: true }).click()
  const builds = page.getByRole('group', { name: 'Build', exact: true })
  await expect(builds.getByRole('button')).toHaveText(['Slim', 'Medium', 'Broad'])
  await expect(builds.getByRole('button', { pressed: true })).toHaveText('Medium')
  await expect(page.locator('.fitting .lane-note')).toContainText(
    'Male rider · Medium build · Skin tone',
  )
  await builds.getByRole('button', { name: 'Broad' }).click()
  await expect(page.locator('.fitting .lane-note')).toContainText('Male rider · Broad build')
})

test('keeps the complete shortcut list visible in portrait and landscape', async ({ page }) => {
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Workout starten').click()
  await button('Einstellungen').click()
  await button('Bedienung').click()
  const rows = page.locator('dialog[open] ul.lane-options')
  await expect(rows.locator('kbd')).toHaveCount(18)
  await expect(rows.first().locator('kbd')).toContainText(['←↓ / →↑', '+ / −'])
  for (const [width, height] of [
    [768, 1024],
    [962, 740],
    [1024, 600],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height })
    const clipped = () =>
      rows.evaluateAll((lists) =>
        lists
          .filter((list) => {
            if (list.scrollWidth > list.clientWidth + 2 || list.hasAttribute('data-after')) return true
            const rect = list.getBoundingClientRect()
            if (Math.abs(rect.right - innerWidth) > 1 || rect.bottom > innerHeight) return true
            return [...list.children].some((item) => {
              const label = document.createRange()
              label.selectNodeContents(item)
              const line = label.getBoundingClientRect()
              return line.top < rect.top - 1 || line.bottom > rect.bottom + 1 || line.right >= innerWidth
            })
          })
          .map((row) => row.textContent),
      )
    await expect.poll(clipped, { message: `Shortcuts at ${width} × ${height}` }).toEqual([])
  }
})
