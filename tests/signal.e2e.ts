import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { journal } from './journal'
import { enter, linkTrainer } from './start'

// A deliberately tiny hand-driven load. The ten trailing manufacturer bytes
// have no cadence flag, even though several of them look plausible as rpm.
test('checks a low-power trainer signal before recording and distinguishes zero from silence', async ({
  page,
}) => {
  test.setTimeout(80000)
  const errors: Error[] = []
  page.on('pageerror', (e) => errors.push(e))
  await page.addInitScript(() => {
    let watts = 3,
      hundredths = 203,
      emit = true,
      featureRequests = 0
    const device = Object.assign(new EventTarget(), { name: 'VANRYSEL-HT-Simulation' })
    const bike = Object.assign(new EventTarget(), {
      value: new DataView(new ArrayBuffer(16)),
      async startNotifications() {
        const timer = window.setInterval(() => {
          if (!server.connected) return window.clearInterval(timer)
          if (!emit) return
          bike.value = new DataView(
            Uint8Array.from([
              0x40,
              0,
              hundredths & 255,
              hundredths >> 8,
              watts,
              0,
              180,
              0,
              0,
              0,
              0,
              28,
              0,
              232,
              3,
              0,
            ]).buffer,
          )
          bike.dispatchEvent(new Event('characteristicvaluechanged'))
        }, 250)
      },
    })
    const server = {
      connected: false,
      async connect() {
        this.connected = true
        return this
      },
      disconnect() {
        this.connected = false
        device.dispatchEvent(new Event('gattserverdisconnected'))
      },
      async getPrimaryService(uuid: number) {
        if (uuid !== 0x1826) throw Error('Only FTMS')
        return {
          async getCharacteristic(id: number) {
            if (id === 0x2ad2) return bike
            if (id !== 0x2acc) throw Error('No control point')
            featureRequests++
            return {
              readValue: async () => new DataView(Uint8Array.from([0, 64, 0, 0, 0, 0, 0, 0]).buffer),
            }
          },
        }
      },
    }
    Object.defineProperty(navigator, 'bluetooth', {
      value: {
        getAvailability: async () => true,
        requestDevice: async () => Object.assign(device, { gatt: server }),
      },
      configurable: true,
    })
    window.addEventListener('hand-test', (e) => {
      const state = (e as CustomEvent<string>).detail
      if (state === 'halt') {
        watts = 0
        hundredths = 0
      }
      if (state === 'turn') {
        watts = 7
        hundredths = 523
      }
      emit = state !== 'silent'
    })
    Object.defineProperty(window, 'ftmsReads', { get: () => featureRequests })
  })
  const pulse = async (state: string) =>
    page.evaluate(
      (state) => window.dispatchEvent(new CustomEvent('hand-test', { detail: state })),
      state,
    )
  const reads = () => page.evaluate(() => Reflect.get(window, 'ftmsReads'))
  await page.goto('/')
  await linkTrainer(page)
  const trainer = page.getByRole('region', { name: 'Smarttrainer' })
  const values = trainer.locator('.sensor-data')
  await expect(values).toContainText('3 W')
  await expect(values).not.toContainText('rpm')
  expect(await reads()).toEqual(0)
  await trainer.getByText('Signal prüfen').click()
  await expect(trainer.getByText(/weder Steigung noch Zielleistung/)).toBeVisible()
  await expect(trainer.getByText(/Aktuell kommt keine Trittfrequenz/)).toBeVisible()
  await expect(trainer.getByText('Max. 3 W')).toBeVisible()
  await page.getByText(/Pedalbewegung · /).click()
  const gear = page.locator('.drive-settings .fine')
  await expect(gear).toContainText('Animation ≈ 5 rpm')
  await pulse('turn')
  await expect(gear).toContainText('Animation ≈ 14 rpm')
  await expect(trainer.getByText('Max. 7 W')).toBeVisible()
  await pulse('halt')
  await expect(values).toContainText('0 W')
  await expect(gear).toContainText('Animation ≈ 0 rpm')
  await pulse('silent')
  await expect(values).toContainText('– W', { timeout: 9000 })
  await expect(trainer.getByText('Max. 7 W')).toBeVisible()
  await expect(gear).not.toContainText('Animation ≈')
  await pulse('turn')
  await expect(values).toContainText('7 W')
  expect(await reads()).toEqual(1)
  await expect(page.locator('main')).toHaveAttribute('data-phase', 'ready')
  expect(await journal(page)).toEqual([[], []])
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Losfahren' }).click()
  const time = page.getByRole('group', { name: 'Fahrzeit' }).locator('b')
  const seconds = async () => Number((await time.innerText()).split(':').at(-1))
  await expect.poll(seconds, { timeout: 14000 }).toBeGreaterThanOrEqual(2)
  await expect(page.getByRole('group', { name: 'Distanz', exact: true }).locator('small')).toHaveText(
    'm',
  )
  await pulse('halt')
  const coast = await seconds()
  await expect.poll(seconds, { timeout: 14000 }).toBeGreaterThanOrEqual(coast + 3)
  await click('Beenden')
  await click('Fahrt speichern')
  const metrics = page.locator('.report .dash-metrics')
  await expect(metrics.locator('div').filter({ hasText: 'Distanz' }).locator('dd')).toHaveText(
    /^[\d,]+ m$/,
  )
  await expect(metrics.locator('div').filter({ hasText: 'Arbeit' }).locator('dd')).toHaveText(/^\d+ J$/)
  await click('Tempo')
  await expect(page.getByRole('button', { name: 'Kadenz', exact: true })).toHaveCount(0)
  const chart = page.getByRole('slider', { name: 'Tempo auf der Strecke und an der Rolle' })
  await expect(chart.locator('path[stroke-dasharray="6 6"]')).toHaveCount(1)
  await expect(page.locator('.trainer-speed')).toContainText('Rolle · Ø')
  await chart.press('Home')
  await expect(page.locator('.trainer-speed')).toContainText('Rolle · 5,2 km/h')
  await expect(chart).toHaveAttribute('aria-valuetext', /Strecke .+ · Rolle 5,2 km\/h/)
  await chart.press('Enter')
  await expect(page.locator('.report-replay')).toContainText('3D ab')
  await chart.press('End')
  await expect(page.locator('.trainer-speed')).toContainText('Rolle · 0,0 km/h')
  const [file] = await Promise.all([page.waitForEvent('download'), click('CSV')])
  const rows = (await readFile(await file.path(), 'utf8'))
    .trimEnd()
    .split(/\r?\n/)
    .map((line) => line.split(','))
  expect(rows[0].at(-1)).toBe('trainer_speed_kmh')
  expect(rows[1].at(-1)).toBe('5.23')
  expect(rows.at(-1)?.at(-1)).toBe('0')
  expect(rows.slice(1).every((row) => row[7] === '')).toBe(true)
  await page.reload()
  await enter(page)
  await click('Dashboard')
  await page.locator('.dash-row').first().click()
  await click('Tempo')
  await expect(chart).toBeVisible()
  expect(errors).toEqual([])
})

test('says whether the trainer can simulate grade, and keeps unknown apart from no', async ({
  page,
}) => {
  const errors: Error[] = []
  page.on('pageerror', (e) => errors.push(e))
  await page.addInitScript(() => {
    // One new peripheral per pairing: the control bits it declares, silence, or no FTMS at all.
    const queue: (number[] | 'silent' | 'cps')[] = [[8, 32], 'cps', 'silent', [8, 0]]
    const requestDevice = async () => {
      const kind = queue.shift()
      if (!kind) throw Error('No further trainer')
      const device = Object.assign(new EventTarget(), { name: 'VANRYSEL-HT-Test' })
      const measurement = Object.assign(new EventTarget(), { startNotifications: async () => {} })
      const gatt = {
        connected: false,
        async connect() {
          this.connected = true
          return this
        },
        disconnect() {
          this.connected = false
          device.dispatchEvent(new Event('gattserverdisconnected'))
        },
        async getPrimaryService(uuid: number) {
          if (uuid !== (kind === 'cps' ? 0x1818 : 0x1826)) throw Error('Service missing')
          return {
            async getCharacteristic(id: number) {
              if (id === (kind === 'cps' ? 0x2a63 : 0x2ad2)) return measurement
              if (id !== 0x2acc || kind === 'cps') throw Error('Read only')
              return {
                readValue: () =>
                  kind === 'silent'
                    ? new Promise<DataView>(() => {})
                    : Promise.resolve(
                        new DataView(Uint8Array.from([0, 64, 0, 0, ...kind, 0, 0]).buffer),
                      ),
              }
            },
          }
        },
      }
      return Object.assign(device, { gatt })
    }
    Object.defineProperty(navigator, 'bluetooth', {
      value: { getAvailability: async () => true, requestDevice },
      configurable: true,
    })
    // Stand in for the local Mac helper without ever starting it.
    const network = window.fetch.bind(window)
    let modern = false
    let queries = 0
    let helper: ReadableStreamDefaultController<Uint8Array>
    const send = (event: object) =>
      helper.enqueue(new TextEncoder().encode(JSON.stringify(event) + '\n'))
    window.fetch = async (input, init) => {
      const path = String(input)
      if (!path.startsWith('/local/ble/')) return network(input, init)
      if (path.endsWith('/available'))
        return new Response('{"enabled":true}', { headers: { 'X-Strom': 'local-v1' } })
      if (path.endsWith('/select')) {
        send({ type: 'connected', name: 'Mac-Rolle', protocol: 'FTMS', featureQuery: modern })
        modern = true
        return new Response('{}')
      }
      if (path.endsWith('/features')) {
        return Response.json(++queries === 1 ? { bytes: [2, 64, 0, 0, 8, 32, 0, 0] } : {})
      }
      const body = new ReadableStream<Uint8Array>({ start: (controller) => void (helper = controller) })
      send({ type: 'session', session: 'test' })
      send({ type: 'state', state: 'poweredOn' })
      send({ type: 'device', id: 'mac-1', name: 'Mac-Rolle', services: [0x1826], rssi: -50 })
      return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson' } })
    }
  })
  await page.goto('/')
  await linkTrainer(page)
  const trainer = page.getByRole('region', { name: 'Smarttrainer' })
  const button = (name: string) => trainer.getByRole('button', { name, exact: true })
  const claim = trainer.getByRole('status')
  const check = () => trainer.getByText('Signal prüfen').click()

  await check()
  await expect(claim).toContainText('sind Steigung und Zielleistung steuerbar')

  // Same name, but this link only offers Cycling Power. The previous yes must be gone.
  await button('Trennen').click()
  await button('Verbinden').click()
  await check()
  await expect(claim).toContainText('ist unbekannt')
  await expect(claim).toContainText('(CPS)')
  await expect(claim).not.toContainText('steuerbar')

  // A lookup that never settles says so while it waits, then ends as unknown.
  await button('Trennen').click()
  await button('Verbinden').click()
  await check()
  await expect(claim).toContainText('liest gerade')
  await expect(claim).toContainText('Keine Antwort vom Gerät', { timeout: 9000 })

  await button('Trennen').click()
  await button('Verbinden').click()
  await check()
  await expect(claim).toContainText('nur die Zielleistung steuerbar, die Steigung nicht')

  await button('Trennen').click()
  await button('Mac-Suche').click()
  await trainer.getByRole('button', { name: /Mac-Rolle/ }).click()
  await check()
  await expect(claim).toContainText('ist unbekannt')
  await expect(claim).toContainText('in Chrome „Verbinden“')

  // New Mac helpers can read the trainer's declaration, but cannot take control.
  for (const result of [
    'unterstützt die Rolle Steigung und Zielleistung',
    'Steigung und Zielleistung unbekannt',
  ]) {
    await button('Trennen').click()
    await button('Mac-Suche').click()
    await trainer.getByRole('button', { name: /Mac-Rolle/ }).click()
    await check()
    await expect(claim).toContainText(result)
    await expect(claim).toContainText('Die Mac-Suche steuert die Rolle nicht.')
    await expect(trainer.getByRole('button', { name: 'Protokoll starten' })).toHaveCount(0)
  }
  expect(errors).toEqual([])
})
