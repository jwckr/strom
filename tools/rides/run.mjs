// Isolate a stable production render build from the live development checkout.
// All browser requests are answered locally. No server, personal profile or BLE radio.
import { renderStudio } from './render-studio.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { coverageSettings } from './coverage.mjs'
import { canopyPlugin } from './canopy-plugin.mjs'
const env = process.env
const canopy = env.CANOPY === '1'
const dir = env.STROM_REPORT ?? join(homedir(), '.cache/strom-review/ride-' + Date.now())
const stations = env.STATIONS?.trim().split(/[ ,]+/).map(Number)
if (stations?.some((distance) => !Number.isFinite(distance) || distance < 0))
  throw Error('STATIONS expects a list of metres')
const stationTime = env.STATION_TIME === undefined ? undefined : Number(env.STATION_TIME)
if (
  stationTime !== undefined &&
  (!env.STATION_TIME.trim() || !stations || !Number.isFinite(stationTime) || stationTime < 0)
)
  throw Error('STATION_TIME requires STATIONS and a non-negative time in seconds')
const renderSamples = Number(env.RENDER_SAMPLES ?? 0)
if (
  !Number.isInteger(renderSamples) ||
  renderSamples < 0 ||
  renderSamples > 300 ||
  (renderSamples && !stations)
)
  throw Error('RENDER_SAMPLES requires STATIONS and an integer from 0 to 300')
const software = env.SOFTWARE === '1'
const profiling = env.STROM_PROFILE === '1'
if (software && !stations) throw Error('Use SOFTWARE only for stills, not for FPS measurements')
if (profiling && stations) throw Error('Use STROM_PROFILE only for moving rides')
const options = {
  stations,
  stationTime,
  renderSamples,
  advance: Number(env.STEP ?? 0.1),
  camera: env.CAMERA ?? 'chase',
  quality: env.QUALITY ?? 'auto',
  light: env.LIGHT ?? 'day',
  from: Number(env.FROM ?? 0),
  until: Number(env.UNTIL ?? 0),
  shotSpacing: Number(env.SHOTS ?? 110),
  kit: env.KIT ?? 'rhein',
  athlete: env.ATHLETE ?? 'woman',
  watts: Number(env.WATTS ?? 177),
  readback: env.READBACK !== '0',
  sight: env.SIGHT === '1',
}
Object.assign(options, coverageSettings(env, options))
if (options.sight && (stations || options.camera === 'cockpit' || options.quality === 'eco'))
  throw Error('SIGHT needs a moving ride with an external camera and auto or high quality')
if (!(options.advance >= 0 && options.advance <= 0.25 && options.watts >= 50 && options.watts <= 900))
  throw Error('STEP or WATTS out of range')
const viewport = { width: Number(env.WIDTH ?? 1440), height: Number(env.HEIGHT ?? 820) }
const deviceScaleFactor = Number(env.DPR ?? 2)
const allCourses = ['city', 'north', 'long', 'grafenberg', 'havel', 'haxterberg', 'seentour']
const courses = env.COURSES?.trim().split(/\s+/) ?? allCourses
if (courses.some((id) => !allCourses.includes(id))) throw Error('Unknown course')
if (
  canopy &&
  (stations ||
    software ||
    profiling ||
    options.sight ||
    options.marks.length ||
    options.reviewHz ||
    viewport.width !== 1280 ||
    viewport.height !== 720 ||
    deviceScaleFactor !== 1)
)
  throw Error('CANOPY uses the GPU, WIDTH=1280 HEIGHT=720 DPR=1 and its own camera path')
console.log(dir)
await mkdir(dir, { recursive: true })
const { browser, url, open } = await renderStudio(
  canopy ? 'tools/rides/canopy.mjs' : 'tools/rides/lap.mjs',
  { plugins: canopy ? [canopyPlugin] : [], minify: !profiling },
)
try {
  for (const route of courses) {
    const { page, errors, missing } = await open(
      viewport,
      deviceScaleFactor,
      stationTime === undefined ? undefined : options.light,
    )
    await page.exposeFunction('saveShot', async (at, url) => {
      await writeFile(
        join(dir, route + '-' + String(at).padStart(5, '0') + (stations ? '.png' : '.jpg')),
        Buffer.from(url.split(',')[1], 'base64'),
      )
    })
    await page.goto('http://localhost/')
    const sampler = profiling ? await page.context().newCDPSession(page) : null
    let origin
    if (sampler) {
      await sampler.send('Performance.enable')
      const { metrics } = await sampler.send('Performance.getMetrics')
      origin = metrics.find((counter) => counter.name === 'NavigationStart')?.value
      await sampler.send('Profiler.enable')
      await sampler.send('Profiler.setSamplingInterval', { interval: 800 })
      await sampler.send('Profiler.start')
    }
    const result = await page.evaluate(async ({ url, settings }) => (await import(url)).lap(settings), {
      url,
      settings: canopy ? { route } : { ...options, route },
    })
    if (sampler) {
      const { profile } = await sampler.send('Profiler.stop')
      await sampler.detach()
      await writeFile(join(dir, route + '.cpuprofile'), JSON.stringify(profile))
      result.cpu = { origin, start: profile.startTime, end: profile.endTime }
    }
    const log = {
      options,
      viewport,
      deviceScaleFactor,
      version: browser.version(),
      ...result,
      missing,
      errors,
    }
    await writeFile(join(dir, route + '.json'), JSON.stringify(log, null, 2))
    const { all, fps, end, unexpected } = result
    console.log(
      JSON.stringify({
        route,
        all,
        fps,
        end,
        unexpected: unexpected.length,
        clipped: result.sight?.clipped,
        blocked: result.sight?.blocked,
        canopy: result.canopy,
        errors: errors.length,
        missing,
      }),
    )
    if (errors.length || missing.length || unexpected.some((f) => f.avg < 10 || f.contrast < 2))
      process.exitCode = 1
    await page.close()
  }
} finally {
  await browser.close()
}
