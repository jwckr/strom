import { test, expect, type Page } from '@playwright/test'
import { enter } from './start'

// A loaded WebGL canvas can still be empty if the camera has backed past
// its far plane. Sample the displayed jersey AND the white bike frame.
async function outfit(page: Page) {
  const shot = await page.screenshot({ scale: 'css' })
  return page.evaluate(async (data) => {
    const photo = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob())
    const canvas = new OffscreenCanvas(photo.width, photo.height)
    const context = canvas.getContext('2d')!
    context.drawImage(photo, 0, 0)
    photo.close()
    const { width: w, height: h } = canvas
    const pixels = context.getImageData(0, 0, w, h).data
    const box = (sel: string) => document.querySelector('.fitting ' + sel)!.getBoundingClientRect()
    const knob = box('.fit-view'),
      menu = box('.menu-bar'),
      copy = box('.lane-copy'),
      shelf = box('.lane-row')
    const stacked = knob.top > h * 0.33 && knob.bottom <= copy.top + 1
    const fromX = stacked ? 0 : Math.round(copy.right)
    const fromY = Math.ceil(stacked ? menu.bottom : knob.bottom)
    const toY = Math.floor(stacked ? knob.top : shelf.top - 8)
    let orange = 0,
      white = 0
    for (let y = fromY; y < toY; y++)
      for (let x = fromX; x < w; x++) {
        const i = 4 * (y * w + x)
        const r = pixels[i],
          g = pixels[i + 1],
          b = pixels[i + 2]
        if (r > 160 && r > 1.8 * g && r > 2 * b) orange++
        if (r > 185 && g > 185 && b > 185) white++
      }
    return { standalone: knob.top >= menu.bottom - 1 && copy.top >= menu.bottom - 1, orange, white }
  }, shot.toString('base64'))
}

test('small windows keep the jersey and bike clear of the controls', async ({ page }) => {
  test.setTimeout(65000)
  await page.goto('/')
  await enter(page)
  await page.getByRole('button', { name: 'Umkleide', exact: true }).click()
  await expect(page.locator('.fit-photo canvas[data-ready]')).toBeVisible({ timeout: 20000 })
  await expect(page.locator('.fitting [data-ready][data-kit]')).toHaveCount(7, { timeout: 20000 })
  for (const [width, height] of [
    [680, 768],
    [508, 780],
    [320, 568],
    [1280, 744],
    [1440, 900],
    [820, 1180],
    [860, 435],
    [665, 410],
  ]) {
    await page.setViewportSize({ width, height })
    await expect
      .poll(
        async () => {
          const { standalone, orange, white } = await outfit(page)
          return standalone && orange >= 70 && white >= 14
        },
        { message: width + ' × ' + height, timeout: 4000 },
      )
      .toBe(true)
  }
})

// Transparent space around the shirts can intercept input even when a
// button is visible. Verify the browser's hit test on both sets of controls.
async function blockedControls(page: Page) {
  return page.locator('.fitting :is(.lane-copy,.fit-view) :is(input,button)').evaluateAll((elements) => {
    const bottom = document.querySelector('.fitting .lane-row')!.getBoundingClientRect().top
    const visible = elements.filter((el) => el.getClientRects().length)
    const blocked = visible.filter((el) => {
      const r = el.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      if (
        !el.contains(hit) ||
        r.left < -1 ||
        r.right > innerWidth + 1 ||
        r.top < -1 ||
        r.bottom > bottom + 1
      )
        return true
      return visible.some((other) => {
        if (other === el) return false
        const b = other.getBoundingClientRect()
        return (
          Math.min(r.right, b.right) - Math.max(r.left, b.left) > 1 &&
          Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top) > 1
        )
      })
    })
    return visible.length
      ? blocked.map((el) => el.getAttribute('aria-label') || el.textContent || el.tagName)
      : ['no controls']
  })
}

for (const en of [false, true])
  test(
    'print and rider controls are reachable in small windows (' + (en ? 'en' : 'de') + ')',
    async ({ page }) => {
      test.setTimeout(60000)
      if (en) await page.addInitScript(() => localStorage.setItem('strom-sprache', 'en'))
      await page.setViewportSize({ width: 1280, height: 744 })
      await page.goto('/')
      const click = (de: string, eng: string) =>
        page.getByRole('button', { name: en ? eng : de, exact: true }).click()
      await click('Workout starten', 'Start workout')
      await click('Umkleide', 'Kit room')
      await expect(page.locator('.fit-photo canvas[data-ready]')).toBeVisible({ timeout: 20000 })
      const check = async () => {
        for (const [width, height] of [
          [320, 480],
          [568, 320],
          [680, 768],
          [665, 410],
          [860, 435],
        ]) {
          await page.setViewportSize({ width, height })
          await expect.poll(() => blockedControls(page), { message: width + ' × ' + height }).toEqual([])
        }
      }
      await click('Selbst gestalten', 'Design your own')
      await page.getByLabel(en ? 'Lettering' : 'Schriftzug', { exact: true }).fill('STROM AM TOR')
      await page.getByLabel(en ? 'Race number' : 'Rückennummer', { exact: true }).fill('007')
      await page.keyboard.press('Tab')
      await check()
      await page.setViewportSize({ width: 1280, height: 744 })
      await click('Figur', 'Rider')
      await click('Fahrerin', 'Female rider')
      await click('Kräftig', 'Broad')
      await check()
    },
  )
