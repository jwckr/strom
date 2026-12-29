import { expect, test, type Page } from '@playwright/test'

const film = process.env.STROM_FILM === '1'
const folder = film ? '/panorama/' : '/scenes/'
const ending = film ? '.webp' : '.jpg'
const names = film
  ? ['strecke-city', 'strecke-north', 'strecke-long', 'strecke-havel']
  : ['city-day', 'north-sunset', 'long-dusk', 'havel-day']
const cover = (p: Page) => p.locator('.cover img')
const movie = (p: Page) => p.locator('.route-film')
const toggle = (p: Page) => p.locator('.route-film-toggle')
const course = (p: Page, i: number) => p.locator('.courses button').nth(i)
const proof = (p: Page) => p.locator('.proof img')
const choice = (p: Page, i: number) => p.locator('.training-options button').nth(i)

/** Hold matching requests until the test lets them go, in any order. */
async function hold(page: Page, pattern: RegExp) {
  const waiting = new Map<string, () => void>()
  await page.route(pattern, async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop()!
    await new Promise<void>((go) => waiting.set(name, go))
    // The page may have dropped the request in the meantime.
    await route.continue().catch(() => {})
  })
  return {
    asked: (name: string) => expect.poll(() => waiting.has(name)).toBe(true),
    release: (name: string) => waiting.get(name)?.(),
  }
}

async function open(page: Page, selector = '.atlas', still = true) {
  if (still) await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/entdecken/')
  await page.locator(selector).evaluate((n) => n.scrollIntoView({ block: 'start', behavior: 'instant' }))
}

async function shows(page: Page, image: ReturnType<typeof cover>, file: string) {
  await expect(image).toBeVisible()
  await expect(image).toHaveJSProperty('currentSrc', new URL(file, page.url()).href)
  expect(await image.evaluate((n: HTMLImageElement) => n.naturalWidth)).toBeGreaterThan(1000)
}

for (const width of [390, 1440])
  test(`the whole rider of the Rheinrunde is in the picture at ${width} pixels`, async ({ page }) => {
    test.skip(film, 'The film edition has its own picture of this route.')
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await open(page)
    await shows(page, cover(page), '/scenes/city-day.jpg')
    for (const picture of [cover(page), movie(page)]) {
      const [left, right] = await picture.evaluate((n) => {
        const { width, height } = n.getBoundingClientRect()
        // The still and the clip are both 16:9. Handlebar and rear wheel reach
        // from 61 to 84.5 percent of the full width over the whole clip.
        const full = Math.max(width, (height * 16) / 9)
        const shift = (parseFloat(getComputedStyle(n).objectPosition) / 100) * (width - full)
        return [(0.61 * full + shift) / width, (0.845 * full + shift) / width]
      })
      expect(left).toBeGreaterThan(0.4)
      expect(right).toBeLessThan(0.96)
    }
  })

test('a slow route never appears under the photograph of another one', async ({ page }) => {
  await open(page)
  await shows(page, cover(page), folder + names[0] + ending)
  const slow = await hold(page, new RegExp(`/(?:${names.slice(1).join('|')})\\.(?:webp|jpg)$`))
  // Two quick changes. The first answer arrives last.
  await course(page, 1).click()
  await expect(page.locator('.selected h3')).toHaveText('Löricker Runde')
  await expect(cover(page)).toBeHidden()
  await slow.asked(names[1] + ending)
  await course(page, 3).click()
  await expect(page.locator('.selected h3')).toHaveText('Havelrunde')
  await expect(page.locator('.trace')).toBeVisible()
  await expect(cover(page)).toBeHidden()
  await slow.asked(names[3] + ending)
  await page.locator('.locale').click()
  await expect(page.locator('.selected p')).toContainText('Climb through Grunewald')
  await expect(cover(page)).toBeHidden()
  slow.release(names[3] + ending)
  await shows(page, cover(page), folder + names[3] + ending)
  slow.release(names[1] + ending)
  await page.waitForTimeout(250)
  await shows(page, cover(page), folder + names[3] + ending)
})

test('a picture seen before returns at once and without another request', async ({ page }) => {
  await open(page)
  await shows(page, cover(page), folder + names[0] + ending)
  await course(page, 3).click()
  await shows(page, cover(page), folder + names[3] + ending)
  const requests: string[] = []
  page.on('request', (r) => requests.push(new URL(r.url()).pathname))
  const session = await page.context().newCDPSession(page)
  await session.send('HeapProfiler.collectGarbage')
  for (const i of [0, 3, 0]) {
    // Read in the same task as the click, before the browser can paint.
    const visibility = await course(page, i).evaluate((n: HTMLButtonElement) => {
      n.click()
      return getComputedStyle(document.querySelector('.cover img')!).visibility
    })
    expect(visibility).toBe('visible')
    await shows(page, cover(page), folder + names[i] + ending)
  }
  expect(requests).toEqual([])
})

test('a missing picture leaves the outline, and the next route recovers', async ({ page }) => {
  await page.route('**' + folder + names[3] + ending, (r) => r.fulfill({ status: 404 }))
  await open(page)
  await shows(page, cover(page), folder + names[0] + ending)
  await course(page, 3).click()
  await expect(cover(page)).toHaveAttribute('hidden', '')
  await expect(page.locator('.trace')).toBeVisible()
  await page.locator('.locale').click()
  await expect(cover(page)).toBeHidden()
  await course(page, 0).click()
  await shows(page, cover(page), folder + names[0] + ending)
})

test('a film that is still loading can be stopped and started from the keyboard', async ({ page }) => {
  const slow = await hold(page, new RegExp(`/${names[3]}\\.mp4$`))
  await open(page)
  await course(page, 3).click()
  await shows(page, cover(page), folder + names[3] + ending)
  await expect(toggle(page)).toHaveAccessibleName('Streckenfilm abspielen')
  await expect(toggle(page)).toHaveAttribute('aria-busy', 'false')
  await toggle(page).focus()
  await page.keyboard.press('Enter')
  await slow.asked(names[3] + '.mp4')
  await expect(toggle(page)).toHaveAccessibleName('Streckenfilm anhalten')
  await expect(toggle(page)).toHaveAttribute('aria-busy', 'true')
  await expect(movie(page)).toHaveCSS('opacity', '0')
  await expect(cover(page)).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(toggle(page)).toHaveAccessibleName('Streckenfilm abspielen')
  await expect(toggle(page)).toHaveAttribute('aria-busy', 'false')
  await expect(toggle(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(toggle(page)).toHaveAttribute('aria-busy', 'true')
  slow.release(names[3] + '.mp4')
  await expect(movie(page)).toHaveClass(/decoded/, { timeout: 10000 })
  await expect(toggle(page)).toHaveAttribute('aria-busy', 'false')
  await expect(toggle(page)).toHaveAccessibleName('Streckenfilm anhalten')
  await expect(page.locator('.cover .notice')).toBeEmpty()
})

test('a failed route film says so and keeps the keyboard in place', async ({ page }) => {
  await page.route(`**/${names[3]}.mp4`, (r) => r.fulfill({ status: 404 }))
  await open(page)
  await course(page, 3).click()
  await toggle(page).focus()
  await page.keyboard.press('Enter')
  const notice = page.locator('.cover .notice')
  await expect(notice).toHaveText('Film nicht verfügbar')
  await expect(notice).toBeFocused()
  await expect(toggle(page)).toBeHidden()
  await shows(page, cover(page), folder + names[3] + ending)
  await page.locator('.locale').click()
  await expect(notice).toHaveText('Film unavailable')
  await course(page, 0).click()
  await expect(notice).toBeEmpty()
  await expect(toggle(page)).toBeVisible()
})

test('a preview that fails by itself keeps its still without a message', async ({ page }) => {
  await page.route('**/*.mp4', (r) => r.fulfill({ status: 404 }))
  await open(page, '.atlas', false)
  await expect(toggle(page)).toBeHidden()
  await shows(page, cover(page), folder + names[0] + ending)
  await expect(page.locator('.cover .notice')).toBeEmpty()
})

test('the studio waits for the matching picture, also after a change of language', async ({ page }) => {
  test.skip(!film, 'Only the film edition has these pictures.')
  await open(page, '.training')
  await shows(page, proof(page), '/panorama/studio-fahrt.webp')
  const slow = await hold(page, /studio-(?:trikot|fahrt-en|trikot-en)\.webp$/)
  await choice(page, 1).click()
  await expect(proof(page)).toBeHidden()
  await page.locator('.locale').click()
  await expect(choice(page, 1)).toHaveText('In the kit room')
  await expect(proof(page)).toHaveAttribute('alt', 'A lime green jersey in the kit room')
  await expect(proof(page)).toBeHidden()
  await slow.asked('studio-trikot-en.webp')
  slow.release('studio-trikot.webp')
  slow.release('studio-trikot-en.webp')
  await shows(page, proof(page), '/panorama/studio-trikot-en.webp')
  await choice(page, 0).click()
  await expect(proof(page)).toBeHidden()
  await page.locator('.locale').click()
  await shows(page, proof(page), '/panorama/studio-fahrt.webp')
})

test('a failed main film returns to the preview button with a message', async ({ page }) => {
  test.skip(!film, 'Only the film edition has a main film.')
  await page.route('**/strom.mp4', (r) => r.abort())
  await open(page, '.cinema')
  await page.locator('.watch').focus()
  await page.keyboard.press('Enter')
  const notice = page.locator('.cinema .notice')
  await expect(notice).toHaveText('Film nicht verfügbar')
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page.locator('.watch')).toBeHidden()
  await expect(page.locator('.feature-toggle')).toBeFocused()
  await page.locator('.locale').click()
  await expect(notice).toHaveText('Film unavailable')
})

test('the message takes the focus if the preview is missing as well', async ({ page }) => {
  test.skip(!film, 'Only the film edition has a main film.')
  await page.route(/\/(?:strom|fahrt)\.mp4$/, (r) => r.abort())
  await open(page, '.cinema', false)
  await expect(page.locator('.feature-toggle')).toBeHidden()
  await expect(page.locator('.cinema .notice')).toBeEmpty()
  await page.locator('.watch').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.cinema .notice')).toBeFocused()
  await expect(page.locator('.cinema .notice')).toHaveText('Film nicht verfügbar')
})
