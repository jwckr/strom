import { test, expect, type Page } from '@playwright/test'
import routes from '../entdecken/routes.json' with { type: 'json' }

test.skip(process.env.STROM_FILM !== '1', 'Uses the separate, verified city film edition.')

const playing = (page: Page) =>
  page.locator('video').evaluateAll((videos: HTMLVideoElement[]) =>
    videos
      .filter((v) => !v.paused && !v.ended)
      .map((v) => new URL(v.currentSrc || v.src).pathname.split('/').pop())
      .sort(),
  )

async function videoIsMoving(page: Page, selector: string, file: string, folder = '/panorama/') {
  const shot = page.locator(selector)
  await expect(shot).toHaveAttribute('src', folder + file)
  await expect.poll(() => playing(page), { timeout: 10000 }).toEqual([file])
  await expect(shot).toBeVisible()
  await expect(shot).toHaveJSProperty('muted', file !== 'strom.mp4')
  // Sample the decoded road, not just currentTime (it can advance on a black video).
  await expect
    .poll(
      () =>
        shot.evaluate(async (v: HTMLVideoElement) => {
          if (v.readyState < 2 || v.paused) return false
          const canvas = document.createElement('canvas')
          canvas.width = 52
          canvas.height = 32
          const ctx = canvas.getContext('2d', { willReadFrequently: true })!
          const sample = () => {
            ctx.drawImage(v, 0, 0, 52, 32)
            return ctx.getImageData(0, 0, 52, 32).data
          }
          const before = sample()
          const time = v.currentTime
          await new Promise((resolve) => setTimeout(resolve, 240))
          const after = sample()
          return (
            Math.abs(v.currentTime - time) > 0.05 &&
            after.some((n, i) => i % 4 !== 3 && Math.abs(n - before[i]) > 25)
          )
        }),
      { timeout: 10000 },
    )
    .toBe(true)
}

test('the first road moves under one rider and each wipe releases both invisible decoders', async ({
  page,
}) => {
  const movies = new Set<string>()
  page.on('request', (r) => {
    if (r.url().endsWith('.mp4')) movies.add(new URL(r.url()).pathname)
  })
  await page.goto('/entdecken/')
  await expect(page.locator('.cyclist.live')).toBeVisible()
  const actor = page.locator('.cyclist canvas')
  const box = await actor.boundingBox()
  await videoIsMoving(page, '.plate video', 'rhein-wide.mp4')
  expect([...movies]).toEqual(['/panorama/rhein-wide.mp4'])
  await page.evaluate(() => scrollTo(0, innerHeight * 0.5))
  await expect.poll(() => playing(page)).toEqual(['grunewald-wide.mp4', 'rhein-wide.mp4'])
  await expect(page.locator('.plate video')).toHaveCount(2)
  expect(await actor.boundingBox()).toEqual(box)
  await page.evaluate(() => scrollTo(0, innerHeight))
  await expect(page.locator('.plate video')).toHaveCount(1)
  await videoIsMoving(page, '.plate video', 'grunewald-wide.mp4')
  await page.locator('.motion').click()
  await expect.poll(() => playing(page)).toEqual([])
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('.place span')).toHaveText('Stößensee')
  await expect(page.locator('.plate video')).toHaveCount(0)
  await page.locator('.motion').click()
  await videoIsMoving(page, '.plate video', 'grunewald-tall.mp4')
  await page.evaluate(() => scrollTo(0, innerHeight * 3))
  await videoIsMoving(page, '.plate video', 'messedamm-tall.mp4')
  await page.locator('.next').click()
  await expect(page.locator('#story-title')).toBeFocused()
  await expect(page.locator('#story-title')).toBeInViewport()
  await videoIsMoving(page, '.feature', 'fahrt.mp4')
})

test('the product tour plays only the visible preview, pauses in the theatre and changes routes', async ({
  page,
}) => {
  await page.goto('/entdecken/')
  await page.locator('.discover').click()
  await expect(page.locator('#story-title')).toBeInViewport()
  await videoIsMoving(page, '.feature', 'fahrt.mp4')
  const main = page.locator('.theatre video')
  await expect(main).not.toHaveAttribute('src')
  await page.locator('.watch').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await videoIsMoving(page, '.theatre video', 'strom.mp4')
  // An actual decoded audio stream, not just an unmuted <video> element.
  await expect
    .poll(
      () =>
        main.evaluate((element: HTMLVideoElement) => {
          const stream = (element as HTMLVideoElement & { captureStream(): MediaStream }).captureStream()
          const live = stream.getAudioTracks().some((track) => track.readyState === 'live')
          stream.getTracks().forEach((track) => track.stop())
          return live
        }),
      { timeout: 3000 },
    )
    .toBe(true)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page.locator('.watch')).toBeFocused()
  await expect(main).not.toHaveAttribute('src')
  await expect(main).toHaveJSProperty('paused', true)
  await videoIsMoving(page, '.feature', 'fahrt.mp4')
  await page.locator('.feature-toggle').click()
  await expect.poll(() => playing(page)).toEqual([])
  await page.locator('.intro .arrow').click()
  for (const { id, km, rise, name, d } of routes) {
    const row = page.locator('.courses button').filter({ hasText: name })
    await row.click()
    await expect(row).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.selected h3')).toHaveText(name)
    await expect(page.locator('.km')).toHaveText(km.replace('.', ','))
    await expect(page.locator('.up')).toHaveText(String(rise))
    await expect(page.locator('.trace path')).toHaveAttribute('d', d)
    const fromApp = ['haxterberg', 'grafenberg', 'seentour'].includes(id)
    const folder = fromApp ? '/scenes/' : '/panorama/'
    const stem = fromApp ? id + (id === 'seentour' ? '-sunset' : '-day') : 'strecke-' + id
    await expect(page.locator('.cover img')).toHaveAttribute(
      'src',
      folder + stem + (fromApp ? '.jpg' : '.webp'),
    )
    await videoIsMoving(page, '.route-film', stem + '.mp4', folder)
  }
  await page.locator('.route-film-toggle').click()
  await page.locator('.courses button').first().click()
  await expect.poll(() => playing(page)).toEqual([])
  await expect(page.locator('.route-film')).not.toHaveAttribute('src')
  await page.locator('.back').click()
  await videoIsMoving(page, '.plate video', 'rhein-wide.mp4')
})

test('reduced motion loads no movies until requested, language and selections survive a switch', async ({
  page,
}) => {
  const requested: string[] = []
  page.on('request', (r) => {
    if (r.url().endsWith('.mp4')) requested.push(r.url())
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/entdecken/')
  await page.locator('.locale').click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.locator('.route')).toContainText('9.15 km')
  await page.locator('.discover').click()
  await expect(page.locator('#routes-title')).toHaveText('The routes')
  await page.locator('.intro .arrow').click()
  const first = page.locator('.courses button').first()
  await first.focus()
  await first.press('ArrowLeft')
  await expect(page.locator('.courses button').last()).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.km')).toHaveText('25.88')
  await expect(page.locator('.facts')).toContainText('m elevation gain')
  const choices = page.locator('.training-options button')
  for (const [index, name] of ['fahrt', 'trikot', 'rueckblick'].entries()) {
    await choices.nth(index).click()
    await expect(page.locator('.training-options p:visible')).toHaveCount(1)
    await expect(page.locator('.proof img')).toHaveAttribute(
      'src',
      '/panorama/studio-' + name + '-en.webp',
    )
    await expect
      .poll(() => page.locator('.proof img').evaluate((n: HTMLImageElement) => n.naturalWidth))
      .toBeGreaterThan(1000)
  }
  const switchLanguage = page.locator('.locale')
  await switchLanguage.click()
  await expect(page.locator('.proof img')).toHaveAttribute('src', '/panorama/studio-rueckblick.webp')
  await expect(choices.last()).toHaveAttribute('aria-expanded', 'true')
  await switchLanguage.click()
  await expect(page.locator('.proof img')).toHaveAttribute('src', '/panorama/studio-rueckblick-en.webp')
  await expect(page.locator('.km')).toHaveText('25.88')
  expect(requested).toEqual([])
  await page.locator('.route-film-toggle').click()
  await videoIsMoving(page, '.route-film', 'seentour-sunset.mp4', '/scenes/')
  await page.locator('.back').click()
  await expect.poll(() => playing(page)).toEqual([])
  await page.reload()
  await expect(page.locator('.open')).toHaveAccessibleName('Open app')
  await page.locator('.locale').click()
  await expect(page.locator('.stage .open')).toHaveAccessibleName('App öffnen')
  expect(await page.evaluate(() => localStorage.getItem('strom-sprache'))).toBe('de')
})

test('bad clips keep the poster, route and launch usable without spinning the legs', async ({
  page,
}) => {
  const failures: string[] = []
  page.on('pageerror', (err) => failures.push(err.message))
  // The last three previews come from the ride pack even in the film edition.
  await page.route(/\/(?:panorama|scenes)\/[^/]+\.mp4$/, (r) => r.fulfill({ status: 404 }))
  await page.goto('/entdecken/')
  await expect(page.locator('.cyclist.live')).toBeVisible()
  await expect(page.locator('.plate video')).toHaveCount(0)
  await expect(page.locator('.plate:not([hidden]) img')).toBeVisible()
  await page.locator('.discover').click()
  await expect(page.locator('.feature-toggle')).toBeHidden()
  await page.locator('.watch').click()
  await expect(page.locator('.watch')).toBeHidden()
  await expect(page.locator('dialog')).toBeHidden()
  await page.locator('.intro .arrow').click()
  for (const name of [
    'Havelrunde',
    'Haxterberg und Almetal',
    'Grafenberger Bergrunde',
    'Paderborner Seentour',
  ]) {
    await page.locator('.courses button').filter({ hasText: name }).click()
    await expect(page.locator('.route-film-toggle')).toBeHidden()
    await expect(page.locator('.cover img')).toBeVisible()
    await expect(page.locator('.selected h3')).toHaveText(name)
  }
  await expect(page.locator('.invitation a')).toHaveAttribute('href', '/')
  expect(failures).toEqual([])
})

test('cold starts render the rider first, tolerate a missing video frame API and release playback on hide', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(HTMLVideoElement.prototype, 'requestVideoFrameCallback', { value: undefined })
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      if (this.closest('.plate'))
        this.dataset.riderReady = String(!!document.querySelector('.cyclist.live'))
      return play.call(this)
    }
  })
  await page.goto('/entdecken/')
  await videoIsMoving(page, '.plate video', 'rhein-wide.mp4')
  await expect(page.locator('.plate video')).toHaveAttribute('data-rider-ready', 'true')
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(() => playing(page)).toEqual([])
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await videoIsMoving(page, '.plate video', 'rhein-wide.mp4')
})

test('portrait previews hand playback over without masking a manual pause', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1460 })
  await page.goto('/entdecken/')
  // Both controls must be visible before the click. Otherwise Playwright scrolls
  // the route to the centre, where it is already playing by the time we click.
  await page
    .locator('.cinema')
    .evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }))
  await expect(page.locator('.route-film-toggle')).toBeInViewport({ ratio: 1 })
  await expect(page.locator('.feature-toggle')).toBeInViewport({ ratio: 1 })
  await videoIsMoving(page, '.feature', 'fahrt.mp4')
  await expect(page.locator('.route-film-toggle')).toHaveAccessibleName('Streckenfilm abspielen')
  await expect(page.locator('.feature-toggle')).toHaveAccessibleName('Vorschau anhalten')
  await page.locator('.route-film-toggle').click()
  await videoIsMoving(page, '.route-film', 'strecke-city.mp4')
  await expect(page.locator('.feature-toggle')).toHaveAccessibleName('Vorschau abspielen')
  await page.locator('.route-film-toggle').click()
  await expect.poll(() => playing(page)).toEqual([])
  await page.locator('.feature-toggle').click()
  await videoIsMoving(page, '.feature', 'fahrt.mp4')
})

test('the route outline and choices are usable if one poster is unavailable', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/panorama/strecke-city.webp', (r) => r.fulfill({ status: 404 }))
  await page.route('**/panorama/studio-fahrt.webp', (r) => r.fulfill({ status: 404 }))
  await page.goto('/entdecken/')
  await page.locator('.intro .arrow').click()
  await expect(page.locator('.cover img')).toBeHidden()
  await expect(page.locator('.trace')).toBeVisible()
  await page.locator('.courses button').nth(1).click()
  await expect(page.locator('.cover img')).toBeVisible()
  await expect
    .poll(() => page.locator('.cover img').evaluate((n: HTMLImageElement) => n.naturalWidth))
    .toBeGreaterThan(1000)
  await page.locator('.training-options').scrollIntoViewIfNeeded()
  await expect(page.locator('.proof img')).toBeHidden()
  await page.locator('.training-options button').nth(1).click()
  await expect(page.locator('.proof img')).toBeVisible()
})
