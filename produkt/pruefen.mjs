// Exercise a staged copy of GitHub Pages in a clean browser. No network, server or saved profile.
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { readFile, mkdir, stat } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { graphicsArgs } from '../tools/rides/graphics.mjs'
import { giveWay } from '../tools/rides/courtesy.mjs'

const [input, output] = process.argv.slice(2)
if (!input || !output) throw Error('node produkt/pruefen.mjs <site> <new report directory>')
const site = resolve(input)
const report = resolve(output)
await mkdir(report)
const { version } = JSON.parse(await readFile(new URL('download.json', import.meta.url), 'utf8'))
const prefix = 'https://strom.test/strom/'
const errors = new Set()
const types = {
  mp4: 'video/mp4',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  woff2: 'font/woff2',
}
const html = await readFile(join(site, 'index.html'), 'utf8')
const assets = new Set([...html.matchAll(/medien\/([\w.-]+)/g)].map(([, name]) => name))
for (const name of assets) assert.ok((await stat(join(site, 'medien', name))).size > 0, name)
assert.ok((await stat(join(site, '.nojekyll'))).isFile())
const files = new Map()
const requests = new Set()
async function serve(route) {
  const req = route.request()
  const url = new URL(req.url())
  const key = basename(url.pathname)
  if (url.origin + url.pathname === prefix)
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html })
  if (url.origin + url.pathname !== prefix + 'medien/' + key || !assets.has(key)) {
    errors.add('Unexpected request: ' + url.pathname)
    return route.abort()
  }
  requests.add(key)
  const file = join(site, 'medien', key)
  const contentType = types[key.split('.').pop()]
  const slice = req.headers().range?.match(/^bytes=(\d+)-(\d*)$/)
  if (!slice) return route.fulfill({ path: file, contentType })
  if (!files.has(key)) files.set(key, await readFile(file))
  const data = files.get(key)
  const start = Number(slice[1]),
    end = Math.min(slice[2] ? +slice[2] + 1 : data.length, data.length)
  if (start >= end)
    return route.fulfill({ status: 416, headers: { 'Content-Range': 'bytes */' + data.length } })
  return route.fulfill({
    status: 206,
    contentType,
    headers: {
      'Accept-Ranges': 'bytes',
      'Content-Range': 'bytes ' + start + '-' + (end - 1) + '/' + data.length,
    },
    body: data.subarray(start, end),
  })
}
await giveWay()
const browser = await chromium.launch({
  channel: process.env.CHROME ?? 'chrome',
  args: graphicsArgs(['--enable-gpu', '--mute-audio']),
})
try {
  for (const [width, height, lang, reduce] of [
    [1440, 900, 'en', false],
    [390, 844, 'de', false],
    [320, 568, 'de', true],
    [768, 1024, 'en', true],
    [1280, 720, 'de', true],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      reducedMotion: reduce ? 'reduce' : 'no-preference',
      serviceWorkers: 'block',
    })
    requests.clear()
    page.on('pageerror', (err) => errors.add(err.message))
    page.on('response', (r) => {
      if (r.status() >= 400 && r.status() !== 416) errors.add(r.status() + ' ' + r.url())
    })
    await page.route('**/*', serve)
    await page.goto(prefix + (lang === 'de' ? '?de' : ''), { waitUntil: 'domcontentloaded' })
    await page.evaluate(() => document.fonts.ready)
    const checkLayout = async (l) => {
      assert.equal(await page.locator('html').getAttribute('lang'), l)
      const overflow = await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            'h1,h2,h3,nav,.go,.credit,.place,.route p,.lead,.route>div,.split p,li',
          ),
        ]
          .filter((el) => {
            const b = el.getBoundingClientRect()
            // The skewed stripes extend into the reserved margin. Measure the visible label separately.
            if (el.matches('.go')) {
              const label = el.querySelector('span[lang="' + document.documentElement.lang + '"]')
              const t = label.getBoundingClientRect()
              return (
                b.left < 8 ||
                b.right + 38 > innerWidth + 2 ||
                !t.width ||
                t.left < b.left ||
                t.right > b.right
              )
            }
            return (
              b.width &&
              (b.left < -2 ||
                b.right > innerWidth + 2 ||
                (el.scrollWidth > el.clientWidth + 3 && el.clientWidth > 0))
            )
          })
          .map((el) => el.className + ' / ' + el.textContent.slice(0, 32)),
      )
      for (const el of overflow) errors.add([width, l, 'overflow', el].join(' '))
      assert.equal(await page.locator('.route').count(), 5)
      const note = (await page.locator('#haxterberg').innerText()).replace(/\s+/g, ' ')
      assert.ok(
        note.includes((l === 'de' ? '24,5' : '24.5') + ' km') &&
          note.includes('248 m') &&
          note.includes('David'),
        note,
      )
      assert.equal(
        await page.locator('.credit').getAttribute('href'),
        'https://github.com/jwckr/strom/pull/1',
      )
      assert.equal(
        await page.locator('#download').getAttribute('href'),
        'https://github.com/jwckr/strom/releases/download/v' + version + '/Strom-' + version + '.dmg',
      )
    }
    await checkLayout(lang)
    const button = page.locator('#sprache')
    await button.click()
    await checkLayout(lang === 'de' ? 'en' : 'de')
    await button.click()
    const snap = async (part) =>
      page.screenshot({ path: join(report, width + '-' + part + '.jpg'), quality: 90 })
    const move = async (selector) => {
      await page
        .locator(selector)
        .evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
      await page.waitForTimeout(300)
    }
    const verify = async (name) => {
      const video = page.locator('video[poster="medien/' + name + '.jpg"]')
      await video.evaluate(async (el) => {
        const img = new Image()
        img.src = el.poster
        await img.decode()
      })
      if (reduce) {
        assert.equal(await video.evaluate((v) => v.paused), true)
        return
      }
      await page.waitForFunction(
        (n) => {
          const v = document.querySelector('video[poster="medien/' + n + '.jpg"]')
          return !v.paused && v.readyState >= 2 && v.currentTime > 0.15
        },
        name,
        { timeout: 25000 },
      )
      const playing = await video.evaluate((v) => [
        v.videoWidth,
        v.videoHeight,
        v.currentSrc.split('/').pop(),
        v.muted,
        v.loop,
      ])
      assert.equal(playing[3] && playing[4], true)
      assert.ok(playing[0] >= 1280)
      if (width <= 760) assert.equal(playing[2], name + '-klein.mp4')
      console.log(width, ...playing.slice(0, 3))
    }
    await verify('rheinufer')
    await snap('start')
    await page.evaluate(() => {
      const road = document.querySelector('.ride'),
        stage = document.querySelector('.stage')
      const n = road.querySelectorAll('.scene').length
      const top = ((road.offsetHeight - stage.clientHeight) * 2.12) / (n - 1 + 0.35)
      scrollTo({ top, behavior: 'instant' })
    })
    await page.waitForTimeout(400)
    await verify('fahrt-paderborn')
    await snap('schloss')
    await move('#haxterberg')
    await verify('haxterberg')
    await snap('markt')
    await move('#city')
    await snap('pair')
    await move('.shot')
    await page.locator('.shot img').evaluate((img) => img.decode())
    await snap('cockpit')
    await move('#laden')
    await snap('download')
    if (reduce) {
      assert.equal(await page.locator('video').evaluateAll((v) => v.filter((x) => !x.paused).length), 0)
      assert.deepEqual(
        [...requests].filter((name) => name.endsWith('.mp4')),
        [],
      )
    } else {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.waitForFunction(() => [...document.querySelectorAll('video')].every((v) => v.paused))
    }
    await page.close()
    files.clear()
  }
  console.log(assets.size, 'public files referenced')
  assert.deepEqual([...errors], [])
} finally {
  await browser.close()
}
