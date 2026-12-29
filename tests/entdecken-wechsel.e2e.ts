import { test, expect } from '@playwright/test'

test('the arrow at the last scene leaves a reader inside the article', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/entdecken/')
  await expect(page.locator('.cyclist.live')).toBeVisible()
  await page.evaluate(() => scrollTo(0, innerHeight * 3 + 480))
  await expect(page.locator('nav b')).toHaveText('04')
  const y = await page.evaluate(() => scrollY)
  await page.keyboard.press('ArrowRight')
  expect(await page.evaluate(() => scrollY)).toBe(y)
})

test('the visible cyclist can take playback back from a preview', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1460 })
  await page.goto('/entdecken/')
  await expect(page.locator('.cyclist.live')).toBeVisible()
  await page.evaluate(() => scrollTo(0, innerHeight * 3.5))
  const motion = page.locator('.motion')
  await expect(motion).toBeInViewport()
  await expect
    .poll(() => page.locator('video.feature').evaluate((v: HTMLVideoElement) => !v.paused))
    .toBe(true)
  await expect(motion).toHaveAccessibleName('Animation abspielen')
  await motion.click()
  await expect(motion).toHaveAccessibleName('Animation anhalten')
  await expect
    .poll(() => page.locator('video.feature').evaluate((v: HTMLVideoElement) => v.paused))
    .toBe(true)
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(1460 * 3)
  await motion.click()
  await expect(motion).toHaveAccessibleName('Animation abspielen')
})

test('rotating with a pending image keeps the previous projection and a rendered rider', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1260, height: 720 })
  let send!: () => void
  const gate = new Promise<void>((resolve) => {
    send = resolve
  })
  let pending = 0
  await page.route('**/panorama/*-tall.webp', async (route) => {
    pending++
    await gate
    await route.continue()
  })
  const plate = page.locator('.plate:visible img').first()
  const ratio = () =>
    plate.evaluate((img) => img.getBoundingClientRect().width / img.getBoundingClientRect().height)
  try {
    await page.goto('/entdecken/')
    await expect(page.locator('.cyclist.live')).toBeVisible()
    await expect.poll(ratio).toBeCloseTo(2.4)
    await page.setViewportSize({ width: 524, height: 824 })
    await expect.poll(() => pending).toBeGreaterThan(0)
    await page.evaluate(
      () => new Promise<void>((end) => requestAnimationFrame(() => requestAnimationFrame(() => end()))),
    )
    expect(await ratio()).toBeCloseTo(2.4)
    await expect(page.locator('.cyclist.live canvas')).toBeVisible()
  } finally {
    send()
  }
  await expect.poll(ratio).toBeCloseTo(1)
  await expect(page.locator('.cyclist.live canvas')).toBeVisible()
  await expect(page.locator('.motion')).toHaveAccessibleName('Animation abspielen')
})

test('a new city keeps the road it opened with when its film starts', async ({ page }) => {
  test.skip(process.env.STROM_FILM !== '1', 'Only the film edition has moving cities.')
  await page.goto('/entdecken/')
  const time = () =>
    page
      .locator('.plate video')
      .evaluateAll((v: HTMLVideoElement[]) => (v.length === 1 ? v[0].currentTime : 0))
  await expect.poll(time, { timeout: 10000 }).toBeGreaterThan(3)
  // Read the first picture the visitor gets to see, not the requested time.
  const first = page.evaluate(
    () =>
      new Promise<number>((done) => {
        new MutationObserver((_, watcher) => {
          const film = document.querySelector<HTMLVideoElement>('.plate video[src*=grunewald]')
          if (!film) return
          watcher.disconnect()
          const frame: VideoFrameRequestCallback = (_, data) =>
            film.style.visibility === 'hidden'
              ? void film.requestVideoFrameCallback(frame)
              : done(data.mediaTime)
          film.requestVideoFrameCallback(frame)
        }).observe(document.querySelector('.plates')!, { childList: true, subtree: true })
      }),
  )
  await page.locator('.next').click()
  expect(await first).toBeLessThan(0.3)
})
