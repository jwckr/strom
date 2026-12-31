// Full production app with a simulated FTMS trainer, normal wall clock and disposable storage.
import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
import { mkdir, readFile, realpath, writeFile, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { checkFirstEncounter } from './encounter.mjs'
import { inspectRide, testRig } from './trainer.mjs'
import { drawnFrames, locateIntervals, monitorBoot } from './timing.mjs'
import { captureError } from './diagnostics.mjs'
import { giveWay } from './courtesy.mjs'
import { graphicsArgs } from './graphics.mjs'
import { checkTrackpoints } from './trackpoints.mjs'

const { env } = process
if (env.SOFTWARE === '1')
  throw Error('Use SOFTWARE only for stills and functional tests, not for FPS measurements')
const origin = 'http://localhost:5190'
const build = await realpath(resolve(env.STROM_DIST ?? 'dist'))
const html = await readFile(join(build, 'index.html'))
const version = createHash('sha256').update(html).digest('hex').slice(0, 12)
const report = resolve(env.STROM_REPORT ?? join(homedir(), '.cache/strom-review/app-' + Date.now()))
const goals = {
  city: 9150,
  north: 13230,
  long: 36905,
  havel: 22131,
  haxterberg: 24528,
  grafenberg: 22042,
  seentour: 25876,
}
const routes = env.COURSES?.trim().split(/\s+/) ?? Object.keys(goals)
const watts = Number(env.WATTS ?? 177)
const until = Number(env.UNTIL ?? 0)
// All distances except the route offset count from the first pedal stroke.
const startM = Number(env.START_M ?? 0)
const targetKm = Number(env.TARGET_M ?? 0) / 1000
const targetMinutes = Number(env.TARGET_MINUTES ?? 0)
assert.ok(Number.isFinite(startM) && startM >= 0, 'START_M must be a non-negative course position')
assert.ok(targetKm >= 0 && targetKm <= 500, 'TARGET_M must lie between 0 and 500000')
assert.ok(targetMinutes >= 0 && targetMinutes <= 720, 'TARGET_MINUTES must lie between 0 and 720')
const band = env.PULSE === 'band'
const dropBand = env.BAND_DROP === '1'
if (dropBand && !band) throw Error('BAND_DROP requires PULSE=band')
const pairBeforeLoad = env.BOOT_PAIR === '1' || band
assert.ok(Number.isFinite(until) && until >= 0 && watts >= 80 && watts <= 900)
for (const route of routes) assert(Object.hasOwn(goals, route))
await giveWay()
await mkdir(report, { recursive: true })
console.log(JSON.stringify({ version, report, routes }))
const browser = await chromium.launch({
  channel: env.CHROME ?? 'chrome',
  headless: true,
  args: [
    ...graphicsArgs(),
    '--mute-audio',
    '--enable-precise-memory-info',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
  ],
})

async function ride(route) {
  const pulse = env.PULSE === undefined ? route !== 'city' : env.PULSE !== '0'
  const combined = pulse && !band
  const finish = until || goals[route] + 8
  const viewport = { width: Number(env.WIDTH ?? 1440), height: Number(env.HEIGHT ?? 820) }
  const profile = {
    route,
    ...(targetKm || targetMinutes
      ? { targetKm, targetMinutes, showFinish: env.SHOW_FINISH !== '0' }
      : {}),
    light: env.LIGHT ?? (route === 'north' ? 'sunset' : 'day'),
    quality: env.QUALITY ?? 'auto',
    camera: env.CAMERA ?? 'chase',
    sound: true,
    pulseTarget: { min: 125, max: 135 },
    zoneGuide: true,
    rider: {
      athlete: env.ATHLETE ?? (route === 'city' ? 'man' : 'woman'),
      kit: env.KIT ?? (route === 'north' ? 'leader' : 'rhein'),
    },
  }
  const page = await browser.newPage({
    viewport,
    deviceScaleFactor: Number(env.DPR ?? 2),
    acceptDownloads: true,
  })
  const errors = []
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const sensor = page.getByRole('region', { name: 'Pulssensor' })
  async function connectBand(name) {
    await sensor.getByRole('button', { name, exact: true }).click()
    await sensor.getByRole('status').filter({ hasText: 'Live' }).waitFor()
    await sensor
      .locator('.sensor-data b')
      .filter({ hasText: /^\d+ bpm$/ })
      .waitFor()
  }
  const file = (suffix) => join(report, route + suffix)
  page.setDefaultTimeout(20000)
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('console', (item) => captureError(errors, item))
  await page.route('**/*', async (r) => {
    const url = new URL(r.request().url())
    if (url.origin !== origin) return r.abort()
    if (url.pathname === '/') return r.fulfill({ contentType: 'text/html', body: html })
    if (url.pathname === '/local/ble/available') {
      return r.fulfill({ headers: { 'x-strom': 'local-v1' }, json: { enabled: false } })
    }
    if (url.pathname.startsWith('/local/ble/')) return r.fulfill({ status: 503 })
    try {
      const path = await realpath(join(build, decodeURIComponent(url.pathname)))
      if (!path.startsWith(build + sep) || !(await stat(path)).isFile()) throw Error('not in build')
      return await r.fulfill({ path })
    } catch {
      errors.push('Missing ' + url.pathname)
      return r.fulfill({ status: 404 })
    }
  })
  const checkSkinning = env.CHECK_SKINNING === '1'
  await page.addInitScript(testRig, { profile, pulse: combined, band, watts, startM, checkSkinning })
  if (pairBeforeLoad) await page.addInitScript(monitorBoot)
  const checkpoints = []
  const start = Date.now()
  try {
    await page.goto(origin)
    async function checkSignal() {
      if (!pairBeforeLoad) return
      await click('Hardware verbinden')
      const trainer = page.getByRole('region', { name: 'Smarttrainer' })
      await trainer.getByRole('button', { name: 'Verbinden', exact: true }).click()
      await trainer
        .locator('.sensor-data b')
        .filter({ hasText: /^\d+ W$/ })
        .waitFor()
      if (band) await connectBand('Verbinden')
    }
    await page.locator('main[data-world="idle"]').waitFor()
    await checkSignal()
    if (pairBeforeLoad) {
      await page.getByRole('dialog').getByRole('button', { name: 'Losfahren', exact: true }).click()
    } else {
      await click('Workout starten')
      await click('Losfahren')
    }
    await page.locator('main[data-world="ready"]').waitFor({ timeout: 45000 })
    const ready = Date.now() - start
    const boot = pairBeforeLoad ? await page.evaluate(() => window.stromBoot) : undefined
    if (boot) {
      assert.ok(boot.firstWatts >= boot.connect && boot.connect > 0)
      assert.equal(boot.prematureStart, false)
      assert.ok(boot.requested >= boot.firstWatts && boot.ready >= boot.requested)
    }
    const device = await page.locator('canvas.world').evaluate((node) => {
      const gl = node.getContext('webgl2')
      const ext = gl.getExtension('WEBGL_debug_renderer_info')
      return gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)
    })
    await page.locator('main[data-phase="riding"]').waitFor()
    const begin = Date.now()
    if (band) await page.locator('.ride-sensors').filter({ hasText: '125–135 bpm' }).waitFor()
    console.log(JSON.stringify({ route, profile, pulse, finish, ready, device, boot }))
    let last = 0,
      stale = 0,
      logAt = 0,
      disconnected = false,
      gap
    while (last < finish) {
      await delay(until && until < 200 ? 1250 : 5000)
      const mark = await page.evaluate(inspectRide)
      assert.equal(mark.scene, 'ready')
      assert.equal(mark.phase, 'riding')
      if (errors.length) throw Error(errors.join('\n'))
      if (!mark.frame || mark.frame.distanceM <= last) {
        if (++stale > 5) throw Error('No active recording for ' + stale + ' checks')
        continue
      }
      stale = 0
      assert.equal(mark.route, route)
      assert.equal(mark.startM, startM, 'Unconfirmed start on ' + route)
      assert.equal(mark.status, 'open')
      assert.equal(mark.source, 'trainer')
      assert.ok(mark.packets > 0 && mark.drawn > 0)
      last = mark.frame.distanceM
      checkpoints.push(mark)
      if (last >= logAt) {
        console.log(
          JSON.stringify({
            route,
            at: Math.round(last),
            seconds: Math.round(mark.frame.seconds),
            frames: mark.drawn,
            chunks: mark.chunks,
            heap: mark.heapMB,
            packets: mark.packets,
          }),
        )
        logAt += 500
      }
      if (!disconnected && env.DROP === '1' && last > finish * 0.32 && last < finish) {
        await page.evaluate(() => window.dispatchEvent(new Event('simulate-disconnect')))
        await page.locator('main[data-phase="paused"]').waitFor()
        await delay(1450)
        const clock = page.getByRole('group', { name: 'Fahrzeit' }).locator('b')
        const stopped = await clock.innerText()
        await click('Neu verbinden')
        await page.locator('main[data-phase="waiting"]').waitFor()
        await page.waitForFunction(() => window.stromTest.zeroPackets >= 5, null, { timeout: 10000 })
        assert.equal(await clock.innerText(), stopped, 'Stationary readings started the clock')
        assert.equal(await page.locator('main').getAttribute('data-phase'), 'waiting')
        await page.evaluate(() => window.dispatchEvent(new Event('simulate-pedalling')))
        await page.locator('main[data-phase="riding"]').waitFor()
        disconnected = true
      }
      if (dropBand && !gap && last >= finish * 0.55 && last < finish) {
        const clock = page.getByRole('group', { name: 'Fahrzeit' }).locator('b')
        const active = async () =>
          (await clock.innerText()).split(':').reduce((n, t) => n * 60 + Number(t), 0)
        await page.evaluate(() => window.dispatchEvent(new Event('simulate-band-disconnect')))
        await page.locator('.ride-sensors').waitFor({ state: 'detached' })
        const from = await active()
        await delay(3500)
        const through = await active()
        assert.ok(through >= from + 3, 'The trainer must keep the clock going without the band')
        gap = { from, through }
        await click('Sensoren')
        await connectBand('WHOOP-Test erneut verbinden')
        await click('Fertig')
        await page.locator('.ride-sensors').filter({ hasText: '125–135 bpm' }).waitFor()
      }
    }
    await click('Beenden')
    const duration = (Date.now() - begin) / 1000
    await click('Fahrt speichern')
    await page.locator('.report-status').filter({ hasText: 'Fahrt gespeichert' }).waitFor()
    const saved = await page.evaluate(inspectRide)
    const metrics = await page.evaluate(drawnFrames)
    assert.equal(
      metrics.windows.reduce((n, w) => n + w.frames, 0),
      metrics.intervals,
    )
    if (checkSkinning) checkFirstEncounter(metrics)
    assert.equal(saved.status, 'saved')
    assert.equal(saved.startM, startM)
    if (targetKm || targetMinutes) {
      assert.equal(saved.targetKm, targetKm)
      assert.equal(saved.targetMinutes, targetMinutes)
      if (!profile.showFinish) assert.ok(checkpoints.every((c) => !c.finishVisible))
      if (profile.showFinish && targetKm >= 0.1 && targetKm * 1000 < goals[route] - 1)
        assert.ok(
          checkpoints.some((c) => c.finishVisible),
          'Missing finish flag before the target',
        )
    }
    assert.ok(saved.frame.distanceM >= finish && metrics.drawn > 0)
    assert.equal(metrics.lost, 0)
    assert.equal(metrics.choices, 1, 'Reconnection opened the device chooser')
    assert.equal(metrics.connections, disconnected ? 2 : 1)
    assert.equal(metrics.dropouts, disconnected ? 1 : 0)
    if (env.DROP === '1') assert.ok(disconnected, 'Too short to exercise requested disconnect')
    assert.equal(saved.pulseZone.measuredSeconds > 0, pulse)
    if (band) {
      assert.equal(metrics.band.choices, 1)
      assert.equal(metrics.band.connections, dropBand ? 2 : 1)
      assert.equal(metrics.band.dropouts, dropBand ? 1 : 0)
      assert.ok(metrics.band.packets > 0)
      if (dropBand) assert.ok(gap, 'Too short to exercise requested band disconnect')
      assert.equal(saved.frame.cadenceRpm, undefined)
    }
    assert.equal(saved.pauses.length, disconnected ? 1 : 0)
    if (disconnected) assert.ok(saved.pauses[0].duration >= 2.5)
    assert.ok(
      Math.abs(saved.frame.seconds + saved.pauses.reduce((t, p) => t + p.duration, 0) - duration) < 2,
    )
    const downloads = {}
    let samples
    for (const name of ['CSV', 'TCX']) {
      const [download] = await Promise.all([page.waitForEvent('download'), click(name)])
      const body = await readFile(await download.path(), 'utf8')
      assert.ok(!body.includes('NaN') && !body.includes('undefined'))
      if (name === 'CSV') {
        assert.ok(body.split(/\r?\n/, 1)[0].endsWith(',trainer_speed_kmh'))
        const rows = body
          .trim()
          .split(/\r?\n/)
          .slice(1)
          .map((s) => s.split(','))
          .filter((s) => s[1] === 'sample')
        assert.ok(
          rows.every(
            (r) =>
              r[0] === 'trainer' &&
              Number(r[6]) > 0 &&
              Boolean(r[7]) === combined &&
              (band ? !r[8] || (Number(r[8]) >= 120 && Number(r[8]) <= 142) : Boolean(r[8]) === pulse) &&
              Number(r[14]) >= 26.89 &&
              Number(r[14]) <= 32.91,
          ),
        )
        if (band) {
          const beats = rows.filter((r) => r[8]).length
          // Boundary seconds can be partially covered. The zone accumulator
          // keeps their measured duration, the CSV needs a full sample.
          assert.ok(Math.abs(beats - saved.pulseZone.measuredSeconds) <= (gap ? 4 : 1.01))
          if (gap) {
            const silent = rows.filter(
              (r) => Number(r[3]) >= gap.from + 2 && Number(r[3]) <= gap.through,
            )
            assert.ok(silent.length >= 2 && silent.every((r) => !r[8]), 'Pulse bridged the disconnect')
            assert.ok(rows.some((r) => Number(r[3]) < gap.from && r[8]))
            assert.ok(rows.some((r) => Number(r[3]) > gap.through && r[8]))
          }
          downloads.pulseSamples = beats
        }
        assert.ok(Math.abs(Number(rows.at(-1)[9]) - saved.frame.distanceM) < 0.001)
        assert.ok(Math.abs(rows.length - saved.frame.seconds) < 1.001)
        locateIntervals(metrics, rows)
        downloads.csv = rows.length
        samples = rows
      } else {
        const result = await page.evaluate(checkTrackpoints, { xml: body, samples })
        downloads.tcx = result.tcx
        downloads.matched = result.matched
        assert.equal(result.matched, downloads.csv)
        if (band) {
          assert.ok(!body.includes('<Cadence>'))
          assert.equal(result.pulse, downloads.pulseSamples)
        }
      }
    }
    await page.reload()
    await click('Workout starten')
    await click('Dashboard')
    await page.locator('.dash-row').first().waitFor()
    assert.equal(await page.locator('.dash-row').count(), 1)
    await page.locator('.dash-row').first().click()
    await page.locator('.report').waitFor()
    const loaded = await page.evaluate(inspectRide)
    assert.equal(loaded.frame.distanceM, saved.frame.distanceM)
    assert.equal(loaded.startM, saved.startM)
    assert.equal(loaded.targetKm, saved.targetKm)
    assert.equal(loaded.targetMinutes, saved.targetMinutes)
    assert.equal(loaded.chunks, saved.chunks)
    assert.deepEqual(loaded.pulseZone, saved.pulseZone)
    await click('Tempo')
    await page.getByRole('slider', { name: 'Tempo auf der Strecke und an der Rolle' }).waitFor()
    assert.match(await page.locator('.trainer-speed').innerText(), /Rolle · Ø [23]\d,\d km\/h/)
    const ascents = []
    if (route === 'seentour') {
      // PB 1 has no timed climb, so the report must omit this tab.
      assert.equal(await page.getByRole('button', { name: 'Anstiege', exact: true }).count(), 0)
    } else if (finish >= goals[route]) {
      await click('Anstiege')
      const climbs = page.locator('.ride-sections')
      const rows = climbs.locator('.report-climbs li')
      await rows.first().waitFor()
      const expected = route === 'havel' ? 5 : route === 'haxterberg' ? 3 : 2
      const laps = Math.floor(saved.frame.distanceM / goals[route])
      // A custom start can divide one climb into two incomplete parts.
      assert.ok((await rows.count()) >= expected * laps - (startM ? 1 : 0))
      if (!startM && saved.frame.distanceM <= goals[route] + 800)
        assert.equal(await rows.count(), expected)
      for (const row of await rows.all()) {
        const choice = row.getByRole('button')
        if ((await choice.getAttribute('aria-pressed')) !== 'true') await choice.click()
        const active = await choice.locator('b').innerText()
        const name = (await choice.innerText()).replace(active, '').trim()
        const facts = await climbs.locator('.section-facts p').first().innerText()
        const value = Number(/Ø (\d+) W/.exec(facts)?.[1])
        assert.ok(Math.abs(value - watts) <= 27, 'Implausible ascent power ' + value)
        await page.getByRole('button', { name: /^3D-Rückblick · / }).waitFor()
        ascents.push({ name, active, watts: value })
      }
    }
    assert.deepEqual(errors, [])
    const summary = {
      route,
      version,
      browser: browser.version(),
      device,
      viewport,
      profile,
      startM,
      pulse,
      band,
      gap,
      watts,
      finish,
      ready,
      boot,
      duration,
      metrics,
      saved,
      downloads,
      ascents,
      errors,
    }
    await writeFile(file('.json'), JSON.stringify({ ...summary, checkpoints }, null, 2))
    const { windows, missed, sizes, ...summaryFrames } = metrics
    console.log(JSON.stringify({ route, finish, metrics: summaryFrames, downloads, complete: true }))
  } catch (err) {
    await writeFile(
      file('-failure.json'),
      JSON.stringify(
        {
          error: String(err),
          errors,
          checkpoints,
          ...(checkSkinning &&
            (await page
              .evaluate(() => {
                const { skinning, skinDraws } = window.stromTest ?? {}
                return { skinning, skinDraws }
              })
              .catch(() => null))),
          body: await page
            .locator('body')
            .innerText({ timeout: 1500 })
            .catch(() => null),
        },
        null,
        2,
      ),
    )
    await page.screenshot({ path: file('-failure.png'), timeout: 2500 }).catch(() => {})
    throw err
  } finally {
    await page.close()
  }
}
try {
  for (const route of routes) await ride(route)
} finally {
  await browser.close()
}
