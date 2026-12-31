import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { journal } from './journal'
import { trainingRig } from './trainingRig'

const sizes = [
  [350, 320],
  [375, 320],
  [320, 365],
  [320, 320],
  [320, 375],
  [320, 430],
  [320, 445],
  [320, 480],
  [320, 500],
  [320, 568],
  [352, 600],
  [360, 568],
  [375, 390],
  [390, 844],
  [400, 844],
  [421, 844],
  [470, 844],
  [414, 375],
  [445, 340],
  [469, 375],
  [469, 445],
  [470, 320],
  [480, 520],
  [480, 360],
  [540, 350],
  [568, 320],
  [667, 375],
  [680, 320],
  [680, 375],
  [680, 770],
  [690, 570],
  [922, 542],
  [960, 421],
  [1024, 568],
  [844, 390],
]

for (const resume of [false, true])
  test(
    'menu fits with live pulse, a pulse plan and ' + (resume ? 'a prior ride' : 'no prior ride'),
    async ({ page }) => {
      const rig = await trainingRig(page)
      if (resume) {
        // Exercise the real checkpoint but avoid loading a whole city for a layout check.
        await page.addInitScript(() => {
          HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
            apply(target, node, args) {
              if (String(args[0]).includes('webgl')) return null
              return Reflect.apply(target, node, args)
            },
          })
        })
      }
      const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto('/')
      if (resume) {
        await click('Probefahrt')
        await expect(page.locator('main')).toHaveAttribute('data-phase', 'riding')
        await expect(page.getByRole('group', { name: 'Fahrzeit' }).locator('b')).not.toHaveText(
          '00:00:00',
        )
        await click('Pause')
        await expect.poll(async () => (await journal(page))[1].length).toBeGreaterThan(0)
        await page.reload()
        await expect(page.locator('.open-workout')).toBeVisible()
      }
      await page.evaluate(() => document.fonts.ready)
      const intro = existsSync(join(process.env.STROM_DIST || 'dist', 'scenes/auftakt.mp4'))
      if (resume && intro) {
        // Replay the low marker at the harbour, then resize while motion is enabled.
        await page.setViewportSize({ width: 469, height: 375 })
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await page.waitForFunction(
          () => document.querySelector<HTMLVideoElement>('.welcome-film')!.readyState >= 1,
        )
        await page.locator('.welcome-film').evaluate((v: HTMLVideoElement) => {
          v.pause()
          v.currentTime = 6.26
        })
        const label = page.locator('.city[data-on] .place b[data-on]')
        await expect(label).toHaveText('Medienhafen')
        await label.locator('..').evaluate((el) => el.getAnimations().forEach((a) => a.finish()))
        await page.setViewportSize({ width: 320, height: 320 })
        await expect(page.locator('.city[data-on] svg')).toHaveCSS('visibility', 'hidden')
        const gap = await label.evaluate((el) => {
          // Sample the start of the transition, even on a slow rendering machine.
          for (const a of el.parentElement!.getAnimations()) {
            if (a instanceof CSSTransition && a.transitionProperty === 'transform') a.currentTime = 0
          }
          return (
            document.querySelector('.welcome-row')!.getBoundingClientRect().top -
            el.getBoundingClientRect().bottom
          )
        })
        expect(gap).toBeGreaterThanOrEqual(3)
        // The text should return with the dot, without starting a 0.8 s pan
        // from the top of a map that was hidden on a small phone.
        await label.locator('..').evaluate((el) => el.getAnimations().forEach((a) => a.finish()))
        await page.setViewportSize({ width: 1440, height: 900 })
        await expect(page.locator('.city[data-on] svg')).toHaveCSS('visibility', 'visible')
        const separation = await label.evaluate((el) => {
          const place = el.parentElement!
          const city = place.parentElement!
          const dot = city.querySelector('g')!
          const animations = city
            .getAnimations({ subtree: true })
            .filter((a) => a instanceof CSSTransition)
          const samples = [0, 200, 400, 800].map((t) => {
            for (const a of animations) a.currentTime = t
            return place.getBoundingClientRect().top - dot.getScreenCTM()!.f
          })
          return Math.max(...samples.map(Math.abs))
        })
        expect(separation).toBeLessThan(35)
        await page.emulateMedia({ reducedMotion: 'reduce' })
      }
      for (const [width, height] of [
        [320, 320],
        [320, 500],
        [375, 445],
        [469, 375],
        [470, 320],
        [667, 375],
        [844, 390],
        [1024, 446],
        [1024, 568],
      ]) {
        await page.setViewportSize({ width, height })
        if (!intro) {
          await expect(page.locator('.welcome-film, .city[data-on]')).toHaveCount(0)
          await expect(
            page.getByRole('button', { name: 'Workout starten', exact: true }),
          ).toBeInViewport()
          continue
        }
        await expect.soft
          .poll(
            () =>
              page.locator('.city[data-on]').evaluate((city) => {
                const logo = document.querySelector('.welcome-mark')!.getBoundingClientRect()
                const buttons = document.querySelector('.welcome-row')!.getBoundingClientRect()
                return [...city.querySelectorAll('svg, .place span, .place b[data-on]')].every(
                  (item) => {
                    const r = item.getBoundingClientRect()
                    return (
                      !r.width ||
                      (r.top >= logo.bottom + 3 && r.bottom + 3 <= buttons.top && r.right <= innerWidth)
                    )
                  },
                )
              }),
            { message: 'Intro ' + width + '×' + height, timeout: 2000 },
          )
          .toBe(true)
      }
      await page.setViewportSize({ width: 1280, height: 800 })
      await rig.update({ pulse: 124 })
      await click('Workout starten')
      const home = page.locator('.home')
      await click('Hardware verbinden')
      const heart = page.getByRole('region', { name: 'Pulssensor' })
      await heart.getByRole('button', { name: 'Verbinden', exact: true }).click()
      await expect(heart.locator('.sensor-data')).toContainText('124 bpm')
      await page.keyboard.press('Escape')
      await click('Große Rheinschleife')
      await expect(home.locator('.route-shapes button[aria-pressed=true]')).toHaveAttribute(
        'aria-label',
        'Große Rheinschleife',
      )
      await expect(page.locator('.home[data-moving]')).toHaveCount(0)
      await click('Trainingsziel')
      await page
        .getByRole('group', { name: 'Zielmodus' })
        .getByRole('button', { name: 'Puls', exact: true })
        .click()
      for (const [field, value] of Object.entries({ min: '120', max: '140', start: '120' }))
        await page.locator('.plan-number input[name="' + field + '"]').fill(value)
      await click('Plan übernehmen')
      await expect(home.locator('.plan-opener')).toHaveText('120–140 bpm')
      await page.evaluate(() => document.fonts.ready)
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height })
        await expect(home.locator('.home-pulse')).toHaveText('124 bpm')
        await expect.soft
          .poll(
            () =>
              home.evaluate((root) => {
                const rect = (selector: string) => root.querySelector(selector)!.getBoundingClientRect()
                const action = root.querySelector<HTMLElement>('.wish-open span')!
                const heading = rect('.start-copy h1')
                const row = rect('.route-shapes')
                const body = rect('.start-copy')
                const goals = rect('.goal-row')
                const actions = [...root.querySelectorAll('.go-row button')].map((el) =>
                  el.getBoundingClientRect(),
                )
                const nav = rect('nav')
                const facts = rect('.facts')
                const location = rect('.facts button')
                const summary = rect('.facts p')
                return {
                  clickable: [
                    ...root.querySelectorAll(
                      '.route-shapes button, nav button, .menu-tools button, .go-row button',
                    ),
                  ].every((button) => {
                    const rect = button.getBoundingClientRect()
                    if (!rect.width || !rect.height) return !button.closest('.route-shapes')
                    return [0.2, 0.5, 0.8].every((y) =>
                      button.contains(
                        document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height * y),
                      ),
                    )
                  }),
                  separate:
                    row.bottom + 3 <= body.top &&
                    nav.bottom + 3 <= body.top &&
                    (row.top >= nav.bottom + 3 || row.left >= nav.right + 3),
                  plan: !action.getClientRects().length || action.scrollWidth <= action.clientWidth + 1,
                  title: heading.top >= body.top - 1 && heading.right <= innerWidth,
                  controls:
                    summary.right <= facts.right + 1 &&
                    location.right <= facts.right + 1 &&
                    actions.every(
                      (button) =>
                        (button.top >= facts.bottom - 1 || button.left >= facts.right + 2) &&
                        button.bottom <= goals.top &&
                        button.left >= 0 &&
                        button.right <=
                          (root.hasAttribute('data-narrow') ? innerWidth : innerWidth * 0.75) + 0.1,
                    ) &&
                    rect('.home-zone').right <= innerWidth,
                }
              }),
            { timeout: 2000, message: 'Home ' + width + '×' + height },
          )
          .toEqual({ clickable: true, separate: true, plan: true, title: true, controls: true })
      }
      const buttons = home.locator('.route-shapes')
      for (const name of [
        'Havelrunde',
        'Grafenberger Bergrunde',
        'Haxterberg und Almetal',
        'Paderborner Seentour',
        'Große Rheinschleife',
      ]) {
        const button = buttons.getByRole('button', { name, exact: true })
        await button.click({ timeout: 2600 })
        await expect(button).toHaveAttribute('aria-pressed', 'true')
        await expect(page.locator('.home[data-moving]')).toHaveCount(0)
      }
    },
  )

for (const language of ['de', 'en']) {
  test('keeps all seven routes clear of neighbouring controls in ' + language, async ({ page }) => {
    const english = language === 'en'
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.addInitScript((lang) => localStorage.setItem('strom-sprache', lang), language)
    await page.goto('/')
    const click = (name: string) => page.getByRole('button', { name, exact: true }).last().click()
    await click(english ? 'Start workout' : 'Workout starten')
    await page.evaluate(() => document.fonts.ready)
    for (const name of ['', english ? 'Route' : 'Strecke', 'Dashboard']) {
      if (name) await click(name)
      const row = page.locator((name ? 'dialog[open]' : '.home') + ' .route-shapes')
      const role = name && name !== 'Dashboard' ? 'radio' : 'button'
      await expect(row.getByRole(role)).toHaveCount(7)
      for (const route of ['Grafenberger Bergrunde', 'Paderborner Seentour'])
        await expect(row.getByRole(role, { name: route, exact: true })).toBeVisible()
      for (const width of [320, 390, 680, 820, 900, 910, 940, 961, 1024, 1060, 1220, 1280, 1440, 1920]) {
        await page.setViewportSize({ width, height: width < 900 ? 760 : Math.min(width, 1080) })
        await expect
          .poll(
            () =>
              row.evaluate((el) => {
                const neighbour = el
                  .parentElement!.querySelector('.next-route, .route-hint, .data-tools')
                  ?.getBoundingClientRect()
                return [...el.querySelectorAll('button')]
                  .filter((button) => {
                    const r = button.getBoundingClientRect()
                    return (
                      r.left < 0 ||
                      r.right > innerWidth ||
                      (neighbour &&
                        r.right > neighbour.left &&
                        r.bottom > neighbour.top &&
                        r.top < neighbour.bottom) ||
                      !button.contains(
                        document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2),
                      )
                    )
                  })
                  .map((button) => button.getAttribute('aria-label'))
              }),
            { message: (name || 'Home') + ' at ' + width + ' px' },
          )
          .toEqual([])
      }
      if (name) await page.keyboard.press('Escape')
    }
  })
}
