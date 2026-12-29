import type { Page } from '@playwright/test'

/** In-browser FTMS rig. The page never sees the computer's Bluetooth adapter.
 * A target and an actual measurement are separate: an ERG trainer may be asked
 * for 120 W while its last packet still reports only 90 W. Cadence is optional.
 * `stepW` is the grid of its targets. Anything in between is refused. */
export async function trainingRig(page: Page, readOnly = false, stepW = 5) {
  const options = { readOnly, stepW }
  await page.addInitScript(({ readOnly, stepW }) => {
    if (!localStorage.getItem('strom.settings.1'))
      localStorage.setItem('strom.settings.1', JSON.stringify({ quality: 'eco' }))
    const writes: number[][] = []
    const calls: number[] = []
    let power = 90,
      pulse = 127,
      cadence = 0
    let duringReset: number[] | undefined
    let granted = false,
      rejectReset = false,
      resetDelay = 15,
      targetDelay = 15
    const bytes = (...a: number[]) => new DataView(new Uint8Array(a).buffer)
    class Characteristic extends EventTarget {
      value = bytes()
      listening = false
      constructor(
        public properties: { write?: boolean; indicate?: boolean; notify?: boolean } = {},
        private payload: number[] = [],
      ) {
        super()
      }
      async readValue() {
        return bytes(...this.payload)
      }
      async startNotifications() {
        this.listening = true
        return this
      }
      async stopNotifications() {
        this.listening = false
        return this
      }
      send(...message: number[]) {
        if (!this.listening) return
        this.value = bytes(...message)
        this.dispatchEvent(new Event('characteristicvaluechanged'))
      }
    }
    const bike = new Characteristic({ notify: true })
    const heart = new Characteristic({ notify: true })
    const status = new Characteristic({ notify: true })
    const point = Object.assign(new Characteristic({ indicate: true, write: true }), {
      async writeValueWithResponse(value: Uint8Array) {
        const [op] = value
        writes.push(Array.from(value))
        if (!point.listening || !status.listening) throw Error('Missing subscription')
        let answer = 1
        if (op === 0) granted = true
        else if (!granted) answer = 5
        else if (op === 1) {
          if (duringReset) {
            status.send(...duringReset)
            duringReset = undefined
          }
          if (rejectReset) answer = 4
          else granted = false
        } else if (op === 5) {
          const w = new DataView(value.buffer, value.byteOffset, value.byteLength).getInt16(1, true)
          if (w < 5 || w > 600 || (w - 5) % stepW) answer = 3
        } else if (op !== 7 && op !== 8) answer = 2
        setTimeout(
          () => point.send(0x80, op, answer),
          op === 1 ? resetDelay : op === 5 ? targetDelay : 15,
        )
      },
    })
    function peripheral(name: string, service: number, characteristics: Map<number, Characteristic>) {
      const device = Object.assign(new EventTarget(), { name, id: name })
      return Object.assign(device, {
        gatt: {
          connected: false,
          async connect() {
            this.connected = true
            return this
          },
          disconnect() {
            this.connected = false
            if (service === 0x1826) granted = false
            for (const c of characteristics.values()) c.listening = false
            device.dispatchEvent(new Event('gattserverdisconnected'))
          },
          async getPrimaryService(uuid: number) {
            if (uuid !== service) throw new DOMException('No service', 'NotFoundError')
            return {
              async getCharacteristic(id: number) {
                calls.push(id)
                const c = characteristics.get(id)
                if (!c) throw new DOMException('No characteristic', 'NotFoundError')
                return c
              },
            }
          },
        },
      })
    }
    const trainer = peripheral(
      'VANRYSEL-HT-Test',
      0x1826,
      new Map([
        [0x2ad2, bike],
        [0x2ada, status],
        [0x2ad9, point],
        [0x2acc, new Characteristic({}, [2, 64, 0, 0, readOnly ? 0 : 8, 0, 0, 0])],
        [0x2ad8, new Characteristic({}, [5, 0, 88, 2, stepW, 0])],
      ]),
    )
    const belt = peripheral('WHOOP-Test', 0x180d, new Map([[0x2a37, heart]]))
    Object.defineProperty(navigator, 'bluetooth', {
      value: {
        getAvailability: async () => true,
        async requestDevice(options: RequestDeviceOptions) {
          if (!navigator.userActivation.isActive) throw Error('No user gesture')
          const wanted = 'filters' in options && String(options.filters[0]?.services)
          if (wanted === String(0x1826)) return trainer
          if (wanted === String(0x180d)) return belt
          throw Error('Wrong filter')
        },
      },
    })
    window.setInterval(() => {
      if (trainer.gatt.connected) {
        const crank = cadence ? [(cadence * 2) & 255, (cadence * 2) >> 8] : []
        bike.send(cadence ? 0x44 : 0x40, 0, 0xc4, 9, ...crank, power & 255, power >> 8)
      }
      if (belt.gatt.connected && pulse) heart.send(0, pulse)
    }, 200)
    Object.defineProperty(window, 'rig', {
      value: {
        calls,
        writes,
        report: (...message: number[]) => status.send(...message),
        update(patch: {
          power?: number
          pulse?: number
          cadence?: number
          rejectReset?: boolean
          resetDelay?: number
          targetDelay?: number
          duringReset?: number[]
          drop?: 'bike' | 'heart'
        }) {
          power = patch.power ?? power
          cadence = patch.cadence ?? cadence
          pulse = patch.pulse ?? pulse
          rejectReset = patch.rejectReset ?? rejectReset
          resetDelay = patch.resetDelay ?? resetDelay
          targetDelay = patch.targetDelay ?? targetDelay
          duringReset = patch.duringReset ?? duringReset
          if (patch.drop === 'bike') trainer.gatt.disconnect()
          if (patch.drop === 'heart') belt.gatt.disconnect()
        },
      },
    })
  }, options)
  return {
    writes: (): Promise<number[][]> => page.evaluate(() => Reflect.get(window, 'rig').writes),
    report: (...message: number[]) =>
      page.evaluate((data) => Reflect.get(window, 'rig').report(...data), message),
    calls: (): Promise<number[]> => page.evaluate(() => Reflect.get(window, 'rig').calls),
    update: (patch: {
      power?: number
      pulse?: number
      cadence?: number
      rejectReset?: boolean
      resetDelay?: number
      targetDelay?: number
      duringReset?: number[]
      drop?: 'bike' | 'heart'
    }) => page.evaluate((input) => Reflect.get(window, 'rig').update(input), patch),
  }
}
