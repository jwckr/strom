// node produkt/video-test.mjs <staged site>
import { chromium, expect, webkit } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const browser = process.env.WEBKIT
  ? await webkit.launch()
  : await chromium.launch({ channel: 'chrome', args: ['--disable-gpu'] })
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    reducedMotion: 'reduce',
  })
  await page.route(/^https?:/, (route) => route.abort())
  const media = []
  page.on('request', (r) => {
    if (r.url().endsWith('.mp4')) media.push(r.url())
  })
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play
    let tapped = false
    window.starts = 0
    addEventListener(
      'pointerdown',
      (e) => {
        if (e.isTrusted && e.target.closest('.stage .play')) tapped = true
      },
      true,
    )
    HTMLMediaElement.prototype.play = function () {
      window.starts++
      if (!tapped) return Promise.reject(new DOMException('Blocked', 'NotAllowedError'))
      return play.call(this)
    }
  })
  const url = pathToFileURL(resolve(process.argv[2], 'index.html')).href
  await page.goto(url)
  const scroll = () =>
    page.evaluate(async () => {
      for (let i = 0; i < 12; i++) {
        scrollBy({ top: 3, behavior: 'instant' })
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
      }
    })
  const starts = () => page.evaluate(() => window.starts)
  await scroll()
  expect(await starts()).toBe(0)
  expect(media).toEqual([])

  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect.poll(starts).toBeGreaterThan(0)
  await scroll()
  expect(await starts()).toBe(1)
  const scene = page.locator('.scene').first()
  const button = page.locator('.stage .play:visible')
  await expect(button).toHaveAccessibleName('Play video')
  await page.locator('#sprache').click()
  await expect(button).toHaveAccessibleName('Video abspielen')
  await expect(button).toBeInViewport()
  await button.tap({ timeout: 5000 })
  const playing = (video) =>
    expect.poll(() => video.evaluate((v) => !v.paused && v.currentTime > 0.1)).toBe(true)
  await playing(scene.locator('video'))
  expect(await starts()).toBe(2)

  await page.evaluate(() => dispatchEvent(new Event('pagehide')))
  await expect(page.locator('video[src]')).toHaveCount(0)
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
  await playing(scene.locator('video'))

  const past = async (video) => {
    await playing(video)
    await video.evaluate((v) =>
      scrollBy({ top: v.getBoundingClientRect().bottom + 20, behavior: 'instant' }),
    )
    await expect(video).not.toBeInViewport()
    await expect.poll(() => video.evaluate((v) => v.paused && !v.hasAttribute('src'))).toBe(true)
  }
  await page.locator('.ride').evaluate((el) => el.scrollIntoView({ block: 'end', behavior: 'instant' }))
  await past(page.locator('.scene video').last())
  const city = page.locator('#city video')
  await city.evaluate((v) => v.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await past(city)

  await page.setViewportSize({ width: 820, height: 1180 })
  await city.evaluate((v) => v.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await playing(city)
  await expect(page.locator('video[src]')).toHaveCount(2)
  await expect(page.locator('.scene video[src]')).toHaveCount(0)

  // Both new cards fit side by side and are wide enough for their desktop streams.
  await page.setViewportSize({ width: 1680, height: 900 })
  await page
    .locator('#grafenberg')
    .evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  for (const id of ['grafenberg', 'seentour']) {
    const video = page.locator('#' + id + ' video')
    await playing(video)
    await expect(video).toHaveAttribute('src', 'medien/' + id + '.mp4')
    expect(await video.evaluate((v) => [v.videoWidth, v.videoHeight])).toEqual([1920, 1080])
  }
  await expect(page.locator('video[src]')).toHaveCount(2)

  // A missing desktop file should fall back once, then actually play.
  await page.setViewportSize({ width: 1440, height: 900 })
  await scene.locator('video').evaluate((v) => {
    v.dataset.src = 'medien/missing.mp4'
    scrollTo({ top: 0, behavior: 'instant' })
  })
  await playing(scene.locator('video'))
  await expect(scene.locator('video')).toHaveAttribute('src', 'medien/rheinufer-klein.mp4')

  // WebKit can fire playing before the first frame and never report waiting again.
  const slow = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await slow.clock.install()
  await slow.addInitScript(() => {
    window.streams = []
    HTMLMediaElement.prototype.play = function () {
      window.streams.push(this.getAttribute('src'))
      this.dispatchEvent(new Event(window.streams.length === 1 ? 'playing' : 'waiting'))
      return Promise.resolve()
    }
  })
  await slow.goto(url)
  const first = slow.locator('.scene video').first()
  await expect(first).toHaveAttribute('src', 'medien/rheinufer.mp4')
  await slow.clock.fastForward(7500)
  await expect(first).toHaveAttribute('src', 'medien/rheinufer-klein.mp4')
  await slow.clock.fastForward(15000)
  await expect(first).toHaveAttribute('src', 'medien/rheinufer-klein.mp4')
  expect(await slow.evaluate(() => window.streams)).toEqual([
    'medien/rheinufer.mp4',
    'medien/rheinufer-klein.mp4',
  ])
} finally {
  await browser.close()
}
