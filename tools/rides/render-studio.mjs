// Shared production renderer for course inspection and menu films. Both build only
// the offline entry, without starting a server, touching real sensors or loading a profile.
import { chromium } from '@playwright/test'
import { build } from 'vite'
import { existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { captureError } from './diagnostics.mjs'
import { giveWay } from './courtesy.mjs'
import { graphicsArgs } from './graphics.mjs'

export async function renderStudio(entry, { plugins = [], minify = true } = {}) {
  const env = process.env
  const assets = resolve(env.STROM_ASSETS ?? 'public')
  const software = env.SOFTWARE === '1'
  if (!software) await giveWay()
  const built = await build({
    configFile: false,
    define: {
      'import.meta.env.STROM_GRAFENBERG_FRONTS': existsSync(join(assets, 'grafenberg/ufer.bin')),
      'import.meta.env.STROM_SIMPLE_SEENTOUR': !existsSync(join(assets, 'paderborn/seentour.bin')),
    },
    plugins,
    publicDir: false,
    logLevel: 'error',
    build: {
      write: false,
      target: 'es2022',
      lib: { entry, formats: ['es'] },
      modulePreload: false,
      minify,
    },
  })
  const bundle = [built].flat()[0].output
  const url = '/' + bundle.find((f) => f.isEntry).fileName
  const browser = await chromium.launch({
    channel: env.CHROME ?? (software ? undefined : 'chrome'),
    headless: true,
    args: [
      ...graphicsArgs(),
      '--mute-audio',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--disable-background-timer-throttling',
    ],
  })

  async function open(viewport, deviceScaleFactor = 1, fixedLight) {
    const errors = [],
      missing = []
    const page = await browser.newPage({ viewport, deviceScaleFactor, timezoneId: 'Europe/Berlin' })
    if (fixedLight !== undefined) {
      // The quay clock uses local civil time. Keep its hands still in paired
      // captures without freezing performance.now() or the animation loop.
      const hour = fixedLight === 'day' ? 13 : fixedLight === 'sunset' ? 19 : 20
      await page.clock.setFixedTime(new Date(Date.UTC(2026, 5, 21, hour, 24)))
    }
    page.on('pageerror', (err) => {
      errors.push(err.message)
      console.error(err.message)
    })
    page.on('console', (item) => {
      captureError(errors, item)
      if (item.type() !== 'debug') console.log(item.text().slice(0, 600))
    })
    await page.route('**/*', async (r) => {
      const address = new URL(r.request().url()),
        path = decodeURIComponent(address.pathname)
      if (address.origin !== 'http://localhost') return r.abort()
      if (path === '/')
        return r.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><meta charset=utf-8><title>Strom · Testfahrt</title><link rel="icon" href="data:,"><style>*{margin:0}canvas{width:100vw;height:100vh;display:block}</style><canvas></canvas>',
        })
      const f = bundle.find((f) => '/' + f.fileName === path)
      if (f) return r.fulfill({ contentType: 'text/javascript', body: f.code ?? f.source })
      if (/^\/(?:[a-z0-9_-]+\/)+[a-z0-9_.-]+\.(?:jpg|jpeg|webp|hdr|bin|csv|json|png)$/i.test(path)) {
        try {
          return await r.fulfill({ path: join(assets, path) })
        } catch {}
      }
      missing.push(path)
      return r.fulfill({ status: 404 })
    })
    return { page, errors, missing }
  }
  return { browser, url, open }
}
