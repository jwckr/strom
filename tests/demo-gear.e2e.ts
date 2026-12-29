import { expect, test } from '@playwright/test'

test.use({ hasTouch: true })

test('schaltet in der freien Havel-Probe per Klick, Touch und Tastatur, ohne die Watt zu ändern', async ({
  page,
}) => {
  test.setTimeout(110_000)
  await page.addInitScript(() => {
    localStorage.setItem('strom.settings.1', JSON.stringify({ route: 'havel', sound: false }))
    localStorage.setItem('strom.starts.1', JSON.stringify({ havel: 10600 }))
  })
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Probefahrt').click()
  await expect(page.locator('main')).toHaveAttribute('data-world', 'ready', { timeout: 65_000 })
  const power = page.getByRole('group', { name: 'Simulierte Leistung' }).locator('b')
  const mode = page.locator('.demo-mode')
  const gear = mode.locator('b')
  await expect(page.locator('.mini-map .map-art')).toHaveAttribute(
    'aria-label',
    'Streckenkarte · Havelrunde',
  )
  await expect(power).toHaveText('130')
  await page.evaluate(() => document.fonts.ready)
  await button('10 Watt mehr').click()
  await expect(power).toHaveText('140')
  await expect(mode).toHaveAccessibleName('Demo-Watt · Zur Gangwahl wechseln')
  await mode.click()
  await expect(gear).toHaveText('Gang 7')
  await button('Leichter schalten').tap()
  await expect(gear).toHaveText('Gang 6')
  await page.keyboard.press('ArrowRight')
  await expect(gear).toHaveText('Gang 7')
  for (let i = 0; i < 7; i++) await page.keyboard.press('+')
  await expect(gear).toHaveText('Gang 13')
  await expect(button('Schwerer schalten')).toBeDisabled()
  await expect(power).toHaveText('140')

  for (const [width, height] of [
    [1440, 900],
    [1024, 768],
    [768, 1024],
  ]) {
    await page.setViewportSize({ width, height })
    const fits = () =>
      mode.evaluate((el) => {
        const area = el.getBoundingClientRect()
        const pause = document.querySelector('.transport-switch')!.getBoundingClientRect()
        const buttons = [...el.parentElement!.querySelectorAll('button')]
        return (
          area.bottom <= innerHeight &&
          el.scrollWidth <= el.clientWidth &&
          Math.abs(pause.left + pause.width / 2 - innerWidth / 2) < 1 &&
          buttons.every((b) => {
            const r = b.getBoundingClientRect()
            return (
              r.width >= 44 &&
              r.height >= 44 &&
              b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
            )
          })
        )
      })
    await expect.poll(fits, { message: width + '×' + height }).toBe(true)
  }

  await page.keyboard.press('0')
  await expect(power).toHaveText('0')
  await page.keyboard.press('ArrowUp')
  await expect(power).toHaveText('10')
  await mode.tap()
  await button('10 Watt weniger').tap()
  await expect(power).toHaveText('0')
  await page.keyboard.press('g')
  await expect(gear).toHaveText('Gang 13')
  await button('Pause').click()
  await expect(mode).toHaveCount(0)
  await page.keyboard.press('ArrowLeft')
  await button('Weiterfahren').click()
  await expect(gear).toHaveText('Gang 13')
  await page.keyboard.press('ArrowLeft')
  await expect(gear).toHaveText('Gang 12')
  await mode.press('Enter')
  await expect(button('10 Watt weniger')).toBeDisabled()
})
