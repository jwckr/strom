import { chromium } from '@playwright/test'
import { graphicsArgs } from '../tools/rides/graphics.mjs'
import { kit } from '../entdecken/frame.ts'
import { mkdirSync } from 'node:fs'
import { giveWay } from '../tools/rides/courtesy.mjs'
import { join } from 'node:path'
// Only the isolated local test app on 5189. Each language starts with a new profile and demo data.
const base = 'http://localhost:5189/'
const root = process.argv[2]
if (!root) throw Error('node produkt/bilder.mjs <new output directory>')
const site = await fetch(base, { method: 'HEAD', redirect: 'error' })
if (!site.ok || site.headers.get('x-strom') !== 'local-v1')
  throw Error('Start node scripts/start.mjs --test-app first')
mkdirSync(root)
await giveWay()
const browser = await chromium.launch({
  channel: process.env.CHROME ?? 'chrome',
  headless: true,
  args: graphicsArgs(['--enable-gpu', '--mute-audio']),
})
try {
  for (const lang of ['en', 'de']) {
    const out = join(root, lang)
    mkdirSync(out)
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      locale: lang,
      timezoneId: 'Europe/Berlin',
    })
    await context.addInitScript(
      ({ kit, lang }) => {
        localStorage.setItem('strom-sprache', lang)
        localStorage.setItem(
          'strom.settings.1',
          JSON.stringify({
            rider: kit,
            quality: 'high',
            light: 'day',
            sound: false,
            scenicCamera: false,
          }),
        )
      },
      { kit, lang },
    )
    const p = await context.newPage()
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('response', (r) => {
      if (r.status() >= 400) errors.push([r.status(), r.url()].join(' '))
    })
    const click = async (de, en) =>
      p.getByRole('button', { name: lang === 'de' ? de : en, exact: true }).click({ timeout: 15000 })
    const snap = async (n) => {
      await p.mouse.move(1, 1)
      await p.evaluate(() => document.fonts.ready)
      await p.screenshot({ path: join(out, n + '.png') })
      console.log(lang, n)
    }
    const press = async (which, times) => {
      for (let i = 0; i < times; i++) await p.keyboard.press(which)
    }
    try {
      await p.goto(base)
      await click('Workout starten', 'Start workout')
      await click('Umkleide', 'Kit room')
      await p.locator('.fit-photo canvas[data-ready]').waitFor({ timeout: 35000 })
      await p
        .locator('.fitting [data-ready][data-kit]')
        .nth(6)
        .waitFor({ state: 'attached', timeout: 45000 })
      await p.waitForTimeout(1400)
      await snap('umkleide')
      await p.goto(base)
      await click('Probefahrt', 'Demo ride')
      await p.locator('main[data-world=ready][data-phase=riding]').waitFor({ timeout: 65000 })
      await p.waitForTimeout(3500)
      await press('ArrowUp', 3)
      await p.waitForTimeout(11800)
      await snap('cockpit')
      // Vary demo power before opening the chart so it shows a ride in progress.
      await press('ArrowUp', 3)
      await p.waitForTimeout(8000)
      await press('ArrowDown', 8)
      await p.waitForTimeout(7200)
      await press('ArrowUp', 5)
      await p.waitForTimeout(6800)
      await press('ArrowUp', 4)
      await p.waitForTimeout(7800)
      await press('ArrowDown', 2)
      await p.waitForTimeout(2700)
      await click('Live-Statistik', 'Live statistics')
      await p.locator('.live-sheet').waitFor({ timeout: 10000 })
      await p.waitForTimeout(1100)
      await snap('live')
      if (errors.length) throw Error(errors.join('\n'))
    } catch (e) {
      console.error(e.message)
      await snap('failure')
      throw e
    } finally {
      await context.close()
    }
  }
} finally {
  await browser.close()
}
