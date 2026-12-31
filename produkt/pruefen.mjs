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
const rides = [
  ['grafenberg', 'grafenberg'],
  ['seentour', 'seentour'],
  ['city', 'rheinrunde'],
  ['long', 'rheinschleife'],
  ['north', 'loericker'],
  ['havel', 'havelrunde'],
  ['haxterberg', 'haxterberg'],
]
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
// A seek can ask for the entire rest of a film. Keep each Playwright reply small
// while the browser is switching between two scenes or resuming playback.
const maxRangeBytes = 2 * 1024 * 1024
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
  const start = Number(slice[1])
  const requestedEnd = slice[2] ? Number(slice[2]) + 1 : data.length
  const end = Math.min(requestedEnd, data.length, start + maxRangeBytes)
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
    [820, 1180, 'de', false],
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
      const de = l === 'de'
      assert.equal(
        await page.locator('#strecken h2 span:visible').textContent(),
        de ? 'Drei Städte, sieben Runden' : 'Three cities, seven loops',
      )
      assert.ok(
        (await page.locator('meta[name=description]').getAttribute('content')).includes(
          de ? 'Sieben' : 'Seven',
        ),
      )
      assert.deepEqual(
        await page.locator('.route').evaluateAll((nodes) => nodes.map((el) => el.id)),
        rides.map(([id]) => id),
      )
      const maps = await page
        .locator('.route svg path')
        .evaluateAll((paths) => paths.map((p) => p.getAttribute('d')))
      assert.equal(new Set(maps).size, rides.length)
      for (const d of maps) assert.match(d, /^M[\d. L]+Z$/)
      assert.match(await page.locator('.scene video').first().getAttribute('aria-label'), /Düsseldorf/i)
      assert.deepEqual(
        await page
          .locator('.place strong')
          .evaluateAll((towns) => towns.map((town) => town.textContent)),
        ['Berlin', 'Düsseldorf', 'Paderborn'],
      )
      assert.match(await page.locator('.wide').getAttribute('aria-label'), /promenade/i)
      assert.equal(await page.locator('.wide').getAttribute('data-poster'), 'medien/sonne.jpg')
      assert.equal(await page.locator('.route .new').count(), 2)
      for (const [id, title, km, ascent, pr] of [
        ['grafenberg', 'Grafenberger Bergrunde', '22.0', 165, 3],
        ['seentour', 'Paderborner Seentour', '25.9', 66, 2],
        ['haxterberg', 'Haxterberg und Almetal', '24.5', 248, 1],
      ]) {
        const card = page.locator('#' + id)
        assert.equal(await card.locator('h3').textContent(), title)
        assert.deepEqual(await card.locator('b').allInnerTexts(), [
          (de ? km.replace('.', ',') : km) + ' km',
          ascent + ' m ↑',
        ])
        assert.match(await card.locator('.credit').innerText(), /David/)
        assert.equal(
          await card.locator('.credit').getAttribute('href'),
          'https://github.com/jwckr/strom/pull/' + pr,
        )
        if (id !== 'haxterberg') {
          assert.equal(
            await card.locator('.new span:visible').textContent(),
            de ? 'Neu in 0.1.4' : 'New in 0.1.4',
          )
          const label = await card.locator('video').getAttribute('aria-label')
          assert.match(label, de ? /^(Auf der|Fahrt am)/ : /^(Climbing|Riding)/)
        }
      }
      const releases = 'https://github.com/jwckr/strom/releases'
      const dmg = `${releases}/download/v${version}/Strom-${version}.dmg`
      assert.equal(await page.locator('#download').getAttribute('href'), dmg)
      assert.equal(await page.locator('#laden a[href$=".sha256"]').getAttribute('href'), dmg + '.sha256')
      assert.equal(
        await page.locator('#laden a[href*="/tag/"]').getAttribute('href'),
        `${releases}/tag/v${version}`,
      )
    }
    await checkLayout(lang)
    const button = page.locator('#sprache')
    await button.click()
    await checkLayout(lang === 'de' ? 'en' : 'de')
    await button.click()
    const shots = new Set()
    const snap = async (part) => {
      assert.ok(!shots.has(part), 'Duplicate screenshot at ' + width + ': ' + part)
      shots.add(part)
      await page.screenshot({ path: join(report, width + '-' + part + '.jpg'), quality: 90 })
    }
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
      const small = await video.evaluate((v) => v.clientWidth <= 760)
      assert.ok(playing[0] >= (small ? 1280 : 1920), name + ' at ' + width)
      assert.equal(playing[0] * 9, playing[1] * 16)
      assert.equal(await video.evaluate((v) => v.playbackRate), 1)
      if (!small) assert.ok([name + '.mp4', name + '-gross.mp4'].includes(playing[2]))
      if (small) assert.equal(playing[2], name + '-klein.mp4')
      console.log(width, ...playing.slice(0, 3))
    }
    // The wipe reveals the new city from the right. Both films must keep playing.
    const opening = ['rheinufer', 'fahrt-havel', 'fahrt-abend', 'fahrt-paderborn']
    const scenes = page.locator('.scene')
    assert.equal(await scenes.first().locator('.lead h1').count(), 1)
    assert.deepEqual(
      await scenes.locator('video').evaluateAll((clips) => clips.map((v) => v.getAttribute('poster'))),
      opening.map((name) => 'medien/' + name + '.jpg'),
    )
    // The rider’s back and rear tyre sit at 71% and 83% in the 16:9 source.
    // After object-fit crops a portrait viewport both should stay on screen.
    const crops = await scenes.locator('video').evaluateAll((clips) =>
      clips.map((v) => {
        const { width, height } = v.getBoundingClientRect()
        const frame = Math.max(width, (height * 16) / 9)
        const left = ((width - frame) * parseFloat(getComputedStyle(v).objectPosition)) / 100
        return [0.71, 0.83].map((x) => (left + x * frame) / width)
      }),
    )
    for (const [back, tyre] of crops) {
      assert.ok(back > 0.55 && tyre < 1, JSON.stringify({ width, back, tyre }))
      assert.ok(Math.abs(back - crops[0][0]) < 0.001)
    }
    const scroll = async (position) => {
      await page.evaluate(async (p) => {
        const road = document.querySelector('.ride')
        const stage = document.querySelector('.stage')
        const n = road.querySelectorAll('.scene').length
        const top = ((road.offsetHeight - stage.clientHeight) * p) / (n - 1 + 0.35)
        scrollTo({ top, behavior: 'instant' })
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      }, position)
    }
    const checkWipe = async (i) => {
      await scroll(i - 0.35)
      await verify(opening[i - 1])
      await verify(opening[i])
      const state = await scenes.nth(i).evaluate((scene) => {
        const { clipPath, visibility } = getComputedStyle(scene)
        const edge = document.querySelector('.edge path:nth-child(2)')
        // Check the centre stripe of the diagonal wipe.
        const first = edge.getPointAtLength(0)
        const last = edge.getPointAtLength(edge.getTotalLength() * 0.5)
        return { clipPath, visibility, x: (first.x + last.x) / 2 }
      })
      assert.equal(state.visibility, 'visible')
      assert.match(state.clipPath, /^polygon/)
      assert.ok(Math.abs(state.x - 50) < 3, JSON.stringify(state))
      await snap('wipe-' + i)
    }
    await verify(opening[0])
    await snap('start')
    for (let i = 1; i < opening.length; i++) {
      await checkWipe(i)
      await scroll(i + 0.12)
      await verify(opening[i])
      await snap(['start', 'berlin', 'abend', 'schloss'][i])
    }
    // Returning to the start must reactivate the same clips.
    for (let i = opening.length - 1; i > 0; i--) {
      await scroll(i - 0.85)
      await verify(opening[i - 1])
      assert.equal(await scenes.nth(i).evaluate((scene) => getComputedStyle(scene).visibility), 'hidden')
    }
    for (const [id, name] of rides) {
      await move('#' + id)
      const base = 'medien/' + name
      assert.deepEqual(
        await page
          .locator('#' + id + ' video')
          .evaluate(({ dataset: d }) => [d.poster, d.kleinSrc, d.src, d.grossSrc]),
        [base + '.jpg', base + '-klein.mp4', base + '.mp4', base + '-gross.mp4'],
      )
      await verify(name)
      await snap(id === 'haxterberg' ? 'markt' : id)
    }
    await move('.shot')
    await page.locator('.shot img').evaluate((img) => img.decode())
    await snap('cockpit')
    await move('.wide')
    await verify('sonne')
    await snap('sonne')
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
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await scroll(0)
      await verify(opening[0])
    }
    await page.close()
    files.clear()
  }
  console.log(assets.size, 'public files referenced')
  assert.deepEqual([...errors], [])
} finally {
  await browser.close()
}
