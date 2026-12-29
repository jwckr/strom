import { test, expect, type Page } from '@playwright/test'
import { enter } from './start'

// A steady screen hides a flash of the start page. Read computed styles
// on the first layout after opening the new dialog, before animations finish.
async function firstFrame(page: Page, name: string, selector: string) {
  await page.evaluate((selector) => {
    delete document.documentElement.dataset.entry
    const observer = new MutationObserver(() => {
      const view = document.querySelector(selector)
      if (!view) return
      observer.disconnect()
      const profile = view.querySelector('.data-lanes')
      const value = {
        home: getComputedStyle(document.querySelector('.home')!).opacity,
        header: getComputedStyle(view.querySelector('.menu-bar')!).opacity,
        visible: getComputedStyle(view).opacity,
        protected:
          !view.matches('.fitting') ||
          !profile?.hasAttribute('data-morphing') ||
          getComputedStyle(profile).maskImage !== 'none',
      }
      document.documentElement.dataset.entry = JSON.stringify(value)
    })
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['open'],
    })
  }, selector)
  const source = (await page.locator('dialog[open]').count())
    ? page.locator('dialog[open]')
    : page.locator('.home')
  await source.getByRole('button', { name, exact: true }).click()
  await page.locator(selector).waitFor()
  const state = JSON.parse((await page.locator('html').getAttribute('data-entry'))!)
  expect(state).toEqual({ home: '0', header: '1', visible: '1', protected: true })
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 744 })
  await page.goto('/')
  await enter(page)
})

test('the first kit frame keeps the header and clears the previous headline', async ({ page }) => {
  await firstFrame(page, 'Umkleide', '.fitting[open]')
  const lanes = page.locator('.fitting .data-lanes')
  await expect(lanes).not.toHaveAttribute('data-morphing')
  await expect(lanes).toHaveCSS('mask-image', 'none')
  await page.keyboard.press('Escape')
  await expect(page.locator('.home')).toHaveCSS('opacity', '1')
})

test('route and dashboard share the same header without flashing the start page', async ({ page }) => {
  await page.getByRole('button', { name: 'Strecke', exact: true }).click()
  await expect(page.locator('.route-page .menu-bar')).toHaveCSS('opacity', '1')
  await firstFrame(page, 'Dashboard', '.dash[open]')
  await firstFrame(page, 'Strecke', '.route-page[open]')
  await firstFrame(page, 'Umkleide', '.fitting[open]')
  await firstFrame(page, 'Dashboard', '.dash[open]')
  await page.locator('.dash[open]').getByRole('button', { name: 'Fahren', exact: true }).click()
  await expect(page.locator('.home')).toHaveCSS('opacity', '1')
})
