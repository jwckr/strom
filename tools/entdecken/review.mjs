import { strict as assert } from 'node:assert'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { createServer } from 'vite'
import { launchReview } from '../rides/review.mjs'
import { captureError } from '../rides/diagnostics.mjs'

const out = process.env.OUT
const sample = process.argv.includes('--sample')
const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
await server.listen()
const url = server.resolvedUrls.local[0] + 'entdecken/'
console.log(url)
const errors = []
const stats = []
const browser = await launchReview({ channel: 'chrome', headless: true })
const shot = async (page, name) => page.screenshot({ path: join(out, name + '.png') })
async function ready(page) {
  await page.goto(url)
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all([...document.querySelectorAll('.stage img')].map((img) => img.decode()))
  })
}
async function go(page, value) {
  await page.evaluate(async (value) => {
    scrollTo({
      top: ((document.querySelector('.journey').offsetHeight - innerHeight) * value) / 3,
      behavior: 'instant',
    })
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  }, value)
}
async function inspect(name, width, height, deviceScaleFactor = 1) {
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor,
    reducedMotion: 'reduce',
  })
  page.on('console', (m) => captureError(errors, m))
  page.on('pageerror', (e) => errors.push(e.message))
  try {
    await ready(page)
    await page.waitForSelector('.cyclist.live')
    assert.ok(await page.getByRole('button', { name: 'Animation abspielen' }).isVisible())
    const canvas = page.locator('canvas')
    const initial = await canvas.boundingBox()
    const active = page.locator('[aria-current=step]')
    for (const n of [0, 0.5, 1, 1.5, 2, 2.5, 3, 1, 0]) {
      await go(page, n)
      assert.deepEqual(await canvas.boundingBox(), initial)
      assert.equal(
        await active.evaluate((el) => [...el.parentElement.children].indexOf(el)),
        Math.round(n),
      )
      if (Number.isInteger(n)) await shot(page, name + '-' + n)
    }
    await page.keyboard.press('ArrowRight')
    await page.waitForFunction(() => document.querySelector('h2').textContent === 'Berlin')
    await page.keyboard.press('ArrowLeft')
    await page.waitForFunction(() => document.querySelector('h2').textContent === 'Düsseldorf')
    await page.locator('.next').click()
    await page.waitForFunction(() => document.querySelector('h2').textContent === 'Berlin')
    await page.locator('nav button').last().click()
    await page.waitForFunction(() => document.querySelector('.label').textContent === 'Strom entdecken')
    await page.locator('.next').click()
    await page.waitForFunction(
      () => Math.abs(document.querySelector('#strom').getBoundingClientRect().top) < 2,
    )
    await page.locator('.back').click()
    await page.waitForFunction(() => scrollY === 0)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.getByRole('button', { name: 'Animation anhalten' }).click()
    await page.mouse.move(0, 0)
    const before = await canvas.screenshot()
    for (const n of [0.32, 0.5, 0.68, 1.45, 2.5, 2.2, 0]) {
      await go(page, n)
      assert.deepEqual(await canvas.boundingBox(), initial)
      if (!sample || n === 0.5 || n === 1.45) await shot(page, name + '-scroll-' + n)
    }
    assert.ok((await canvas.screenshot()).equals(before), 'Returned to the same paused image')
    const dimensions = await canvas.evaluate((c) => [c.width, c.height])
    assert.ok(dimensions[0] * dimensions[1] < 822000)
    if (!sample) {
      await page.getByRole('button', { name: 'Animation abspielen' }).click()
      await page.mouse.move(0, 0)
      await shot(page, name + '-pedal-a')
      // The bundled edition animates just the rider over still photographs.
      // Test the canvas in both editions, even when no video element exists.
      if (await page.locator('.plate:visible video').count())
        await page.waitForFunction(
          () => document.querySelector('.plate:not([hidden]) video')?.currentTime > 0.18,
        )
      const deadline = Date.now() + 5000
      while ((await canvas.screenshot()).equals(before))
        assert.ok(Date.now() < deadline, 'The pedals did not start moving')
      await shot(page, name + '-pedal-b')
      const pacing = await page.evaluate(async () => {
        const times = []
        for (let i = 0; i < 121; i++) {
          const time = await new Promise((resolve) => requestAnimationFrame(resolve))
          times.push(time)
          scrollTo(0, (i / 120) * (document.querySelector('.journey').offsetHeight - innerHeight))
        }
        const intervals = times
          .slice(1)
          .map((t, i) => t - times[i])
          .sort((a, b) => a - b)
        return {
          fps: Math.round(120000 / (times.at(-1) - times[0])),
          p95: intervals[113],
          max: intervals.at(-1),
        }
      })
      stats.push({ name, dimensions, initial, pacing })
      console.log(stats.at(-1))
      const whenHidden = await canvas.evaluate(async (canvas) => {
        const gl = canvas.getContext('webgl2')
        window.drawCount = 0
        for (const key of [
          'drawElements',
          'drawArrays',
          'drawArraysInstanced',
          'drawElementsInstanced',
        ]) {
          const draw = gl[key].bind(gl)
          gl[key] = (...args) => {
            window.drawCount++
            return draw(...args)
          }
        }
        // Verify the counter on the last visible frame before suspending the page.
        const until = performance.now() + 3000
        while (!window.drawCount && performance.now() < until)
          await new Promise((resolve) => requestAnimationFrame(resolve))
        Object.defineProperty(document, 'hidden', { value: true, configurable: true })
        document.dispatchEvent(new Event('visibilitychange'))
        return window.drawCount
      })
      assert.ok(whenHidden > 0, 'Visible cyclist issues draw calls')
      // Let Chrome composite the last submitted frame before comparing the two captures.
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      )
      const hidden = await canvas.screenshot()
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      )
      assert.ok(hidden.equals(await canvas.screenshot()), 'Hidden image remains unchanged')
      assert.equal(await page.evaluate(() => window.drawCount), whenHidden, 'No hidden draw calls')
      await page.evaluate(() => {
        delete document.hidden
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await page.waitForFunction((previous) => window.drawCount > previous, whenHidden)
      await canvas.evaluate((c) =>
        c.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext(),
      )
      await page.waitForSelector('.cyclist:not(.live)')
      await shot(page, name + '-loss')
    }
    assert.equal(new URL(await page.locator('.open').evaluate((a) => a.href)).pathname, '/')
  } finally {
    await page.close()
  }
}
try {
  await inspect('desktop', 1600, 900)
  await inspect('laptop', 1280, 800)
  await inspect('phone', 390, 844, sample ? 1 : 3)
  if (!sample) {
    const sizes = await browser.newPage({ reducedMotion: 'reduce' })
    sizes.on('pageerror', (e) => errors.push(e.message))
    await ready(sizes)
    await sizes.waitForSelector('.cyclist.live')
    for (const [width, height] of [
      [320, 568],
      [568, 320],
      [844, 390],
      [768, 1024],
      [1024, 768],
      [920, 900],
      [2560, 1080],
    ]) {
      await sizes.setViewportSize({ width, height })
      await go(sizes, 0)
      await sizes.evaluate(() =>
        Promise.all([...document.querySelectorAll('.stage img')].map((img) => img.decode())),
      )
      await shot(sizes, `size-${width}x${height}`)
    }
    await sizes.mouse.wheel(0, 720)
    await sizes.waitForFunction(() => document.querySelector('h2').textContent === 'Berlin')
    await sizes.locator('.open').click()
    await sizes.waitForURL(new URL('/', url).href)
    assert.equal(await sizes.locator('#root').count(), 1)
    await sizes.close()
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        return type === 'webgl2' ? null : original.call(this, type, ...args)
      }
    })
    await ready(page)
    await go(page, 1.5)
    assert.ok(await page.locator('.motion').isHidden())
    assert.ok(await page.locator('.cyclist img').isVisible())
    await shot(page, 'fallback')
    await page.close()
  }
  await writeFile(join(out, 'stats.json'), JSON.stringify({ stats, errors }, null, 2))
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
