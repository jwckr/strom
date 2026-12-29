import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { expect, test, type Page } from '@playwright/test'
import { createServer, type ViteDevServer } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const shots = process.env.STROM_SHOTS
let server: ViteDevServer
test.beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    logLevel: 'error',
    plugins: [react()],
    cacheDir: '.cache/tablet-vite',
    publicDir: process.env.STROM_ASSETS ?? 'public',
    optimizeDeps: { entries: ['tests/tablet/index.html'] },
    server: { host: 'localhost', port: 5193, hmr: false, watch: null },
  })
  await server.listen()
})
test.afterAll(() => server?.close())

/** What a finger could not reach and what cannot be read, in the page that is open on top. */
function audit(page: Page) {
  return page.evaluate(() => {
    const dialog = [...document.querySelectorAll('dialog[open]')].at(-1)!
    const found = new Set<string>()
    const name = (e: Element) =>
      (e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 40) || e.className
    // Rows that scroll sideways on purpose fade out at their end. The header belongs to every page.
    const strip = '.section-row, .dash-film, .section-facts'
    const frame = (e: Element) => {
      const box = e.closest(strip)?.getBoundingClientRect()
      return box ? { left: box.left, right: box.right } : { left: 0, right: innerWidth }
    }
    for (const control of dialog.querySelectorAll('button, a')) {
      if (control.closest('.menu-bar') || !control.checkVisibility()) continue
      const box = control.getBoundingClientRect()
      const { left, right } = frame(control)
      const own = !control.closest(strip)
      if (own && (box.left < 0 || box.right > innerWidth || box.bottom > innerHeight))
        found.add(`outside: ${name(control)}`)
      if (control.closest('.dash-film')) continue
      for (const across of [0.04, 0.25, 0.5, 0.75, 0.96])
        for (const down of [0.12, 0.5, 0.88]) {
          const x = box.left + box.width * across
          const y = box.top + box.height * down
          if (x <= left || x >= right || y >= innerHeight) continue
          const hit = document.elementFromPoint(x, y)
          if (hit && !control.contains(hit))
            found.add(`covered: ${name(control)} by ${name(hit.closest('button, [role]') ?? hit)}`)
        }
    }
    const texts: { text: string; owner: Element; box: DOMRect }[] = []
    const walk = document.createTreeWalker(dialog, NodeFilter.SHOW_TEXT)
    while (walk.nextNode()) {
      const node = walk.currentNode
      const owner = node.parentElement!
      const text = node.textContent!.trim()
      if (!text || owner.closest('.hidden, .menu-bar, .dash-film, svg') || !owner.checkVisibility())
        continue
      const range = document.createRange()
      range.selectNodeContents(node)
      for (const line of range.getClientRects()) {
        const { left, right } = frame(owner)
        const from = Math.max(left, line.left)
        const to = Math.min(right, line.right)
        if (to - from < 1) continue
        if (!owner.closest(strip) && (line.left < 0 || line.right > innerWidth + 0.5))
          found.add(`cut off: ${text}`)
        // Line boxes are much taller than the letters.
        const box = new DOMRect(from, line.top + line.height * 0.17, to - from, line.height * 0.66)
        texts.push({ text, owner, box })
      }
    }
    texts.forEach((a, i) => {
      for (const b of texts.slice(i + 1)) {
        const wide = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left)
        const high = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top)
        if (a.owner !== b.owner && wide > 1 && high > 1) found.add(`text: ${a.text} on ${b.text}`)
      }
    })
    return [...found]
  })
}

const views = [
  { width: 768, height: 1024 },
  { width: 1024, height: 600 },
  { width: 1024, height: 768 },
  { width: 1180, height: 820 },
  { width: 1440, height: 900 },
]
for (const language of ['de', 'en'] as const)
  for (const viewport of views) {
    const label = `${viewport.width}x${viewport.height}-${language}`
    test.describe(label, () => {
      test.use({ viewport })
      const de = language === 'de'
      const open = async (page: Page, ride = '') => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.clock.setFixedTime(new Date(2026, 5, 18, 20))
        await page.addInitScript((l) => localStorage.setItem('strom-sprache', l), language)
        await page.goto(new URL('tests/tablet/index.html#' + ride, server.resolvedUrls!.local[0]).href)
        await page.locator('.dash-lanes, .dash-metrics').first().waitFor()
        await page.evaluate(() => document.fonts.ready)
      }
      const clear = async (page: Page, state: string) => {
        await page.mouse.move(2, 2)
        // The map loads later than the page. Upright windows hide it.
        if (state.startsWith('report'))
          await page.locator('.report-map svg').waitFor({ state: 'attached' })
        expect.soft(await audit(page), state).toEqual([])
        if (shots) await page.screenshot({ path: `${shots}/${label}-${state}.png` })
      }

      test('keeps the dashboard clear', async ({ page }) => {
        await open(page)
        const metrics = page.locator('.dash-metrics')
        const press = (text: string) =>
          metrics.getByRole('button', { name: text }).click({ timeout: 3000 })
        await clear(page, 'dash')
        await press(de ? 'Im Pulsziel' : 'In heart rate goal')
        await clear(page, 'dash-pulse')
        await press(de ? 'Kumuliert' : 'Cumulative')
        for (const choice of await page
          .locator('.data-tools .data-choice')
          .last()
          .locator('button')
          .all())
          await choice.click({ timeout: 3000 })
        await clear(page, 'dash-all')
      })

      test('keeps the ride report clear', async ({ page }) => {
        for (const ride of ['sections', 'zone', 'open']) {
          await open(page, ride)
          await clear(page, 'report-' + ride)
          if (ride === 'open') break
          for (let lane = 1; lane < 3; lane++) {
            await page.locator('.lane-value').nth(lane).click()
            await clear(page, `report-${ride}-lane${lane}`)
          }
          for (const kind of [1, 2]) {
            await page.locator('.section-kinds .data-choice button').nth(kind).click()
            await clear(page, `report-${ride}-kind${kind}`)
          }
          // A marked moment lengthens the 3D button and adds one more to the line above the lanes.
          await page.getByRole('slider').press('End')
          await page.getByRole('slider').press('Enter')
          await clear(page, `report-${ride}-marked`)
          await expect(page.getByRole('slider')).toBeFocused()
          await expect(page.locator('.lane-slider:focus-visible')).toHaveCSS('outline-style', 'none')
          await expect(page.locator('.lane-cursor')).toBeVisible()
          await expect(page.locator('.report-replay')).toHaveText(de ? /^3D ab / : /^3D from /)
          await page.locator('.report-replay').click({ timeout: 3000 })
        }
      })
    })
  }
