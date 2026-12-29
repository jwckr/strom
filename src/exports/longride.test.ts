import { execFileSync } from 'node:child_process'
import 'fake-indexeddb/auto'
import { afterEach, expect, it, vi } from 'vitest'
import { parseIndoorBikeData } from '../sensors/measurements'
import { Journal, type Activity } from '../storage/journal'
import { defaults } from '../training/profile'
import { Workout } from '../training/session'
import { toCsv, toTcx } from './index'

// Entirely synthetic. The clock counts tenths of a millisecond, like performance.now()
// in Chrome, and starts late enough for its readings to be inexact binary fractions.
const epoch = Date.parse('2026-06-17T22:30:00.337Z')
afterEach(() => vi.restoreAllMocks())

function clock(origin = 1234567) {
  const time = { ticks: origin, now: () => time.ticks / 10 }
  vi.spyOn(Date, 'now').mockImplementation(() => epoch + Math.floor((time.ticks - origin) / 10))
  return time
}

// Speed and power only (flags 0x0040), followed by ten undeclared vendor bytes.
function roller(watts: number, kmh: number) {
  const packet = new DataView(new ArrayBuffer(16))
  packet.setUint16(0, 0x40, true)
  packet.setUint16(2, Math.round(kmh * 100), true)
  packet.setInt16(4, watts, true)
  for (const [i, byte] of [172, 0, 0, 0, 0, 0, 28, 0, 232, 3].entries()) packet.setUint8(6 + i, byte)
  return parseIndoorBikeData(packet, 'VANRYSEL-HT')!
}

// Read the files back without any code or intermediate value of the exporter.
function readCsv(bytes: Uint8Array) {
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  const [head, ...lines] = text.split('\r\n')
  expect(lines.pop()).toBe('')
  const columns = head.split(',')
  return lines.map((line) => {
    const cells = line.split(',')
    expect(cells).toHaveLength(columns.length)
    return Object.fromEntries(columns.map((key, i) => [key, cells[i]]))
  })
}

type Node = { name: string; text: string; children: Node[] }
function readXml(bytes: Uint8Array) {
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  const root: Node = { name: '', text: '', children: [] }
  const open = [root]
  for (const [, tag, chars] of text.replace(/^<\?xml[^>]*\?>/, '').matchAll(/<([^>]+)>|([^<]+)/g)) {
    const parent = open.at(-1)!
    if (chars !== undefined) parent.text += chars
    else if (tag.startsWith('/')) expect(open.pop()!.name).toBe(tag.slice(1))
    else {
      const node = { name: tag.split(' ')[0], text: '', children: [] }
      parent.children.push(node)
      open.push(node)
    }
  }
  expect(open).toEqual([root])
  return root
}
const all = (node: Node, name: string): Node[] =>
  node.children.flatMap((child) => [...(child.name === name ? [child] : []), ...all(child, name)])
const value = (node: Node, name: string) => all(node, name)[0]?.text

const encode = (text: string) => new TextEncoder().encode(text)
const read = (activity: Activity) => {
  const rows = readCsv(encode(toCsv(activity)))
  const xml = readXml(encode(toTcx(activity)))
  const tracks = all(xml, 'Track').map((track) => all(track, 'Trackpoint'))
  return { rows, samples: rows.filter((row) => row.event === 'sample'), xml, tracks }
}
const rounded = (cell: string) => (cell === '' ? undefined : String(Math.round(Number(cell))))

function expectIncreasingTimes(tracks: Node[][]) {
  for (const track of tracks) {
    // Both three and six decimals occur, so pad them before comparing as text.
    const times = track.map((point) => value(point, 'Time').slice(0, -1).padEnd(26, '0'))
    expect(times.filter((time, i) => i > 0 && time <= times[i - 1])).toEqual([])
  }
}

it('reads back a stored ride of two and a half hours with dropouts, breaks and a restart', async () => {
  const time = clock()
  const journal = new Journal('strom-export-long')
  const attach = () => {
    const ride = new Workout(journal, defaults, time.now)
    ride.devices.trainer = { name: 'Synthetisch', protocol: 'FTMS', disconnect: async () => {} }
    return ride
  }
  let seed = 7
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  let ride = attach()
  ride.receive('trainer', roller(150, 27))
  ride.start('trainer')

  const breaks: { at: number; start: number; end: number }[] = []
  const blocks: { from: number; to: number; pulse: boolean; crank: boolean; coast: boolean }[] = []
  // Twelve full riding blocks plus one prolonged coast to a standstill.
  for (let block = 0; block < 13; block++) {
    const pulse = block % 4 !== 1
    const crank = block % 3 === 0
    const coast = block === 6
    const began = Date.now()
    const from = ride.frame.seconds
    const end = time.ticks + 7_500_000 + Math.round(10_000 * random())
    let packet = time.ticks
    let beat = time.ticks
    while (time.ticks < end) {
      if (time.ticks >= packet) {
        packet += 2500
        ride.receive('trainer', roller(coast ? 0 : 150 + Math.round(90 * random()), 27))
        if (crank) ride.receive('cadence', { cadenceRpm: coast ? 0 : 85.5 })
      }
      if (pulse && time.ticks >= beat) {
        beat += 10_000
        ride.receive('heart', { heartRateBpm: 130 + Math.round(15 * random()) })
      }
      time.ticks = Math.min(end, time.ticks + 1000 + Math.round(600 * random()))
      ride.tick()
    }
    blocks.push({ from, to: ride.frame.seconds, pulse, crank, coast })
    expect(ride.autoPaused).toBe(coast)
    if (block === 12) break
    // A manual pause while stopped continues the existing break. Its first
    // millisecond belongs to the stop, not the much later click.
    let start = Date.now()
    if (coast) {
      expect(ride.frame.speedMps).toBe(0)
      start = began + Math.round(1000 * (ride.frame.seconds - from))
      expect(Date.now() - start).toBeGreaterThan(600_000)
    }
    ride.pause()
    await ride.checkpoint()
    if (block === 5) {
      const [open] = await journal.list()
      ride = attach()
      ride.recover(await journal.load(open.id))
    }
    time.ticks += 50_000 + Math.round(900_000 * random())
    ride.receive('trainer', roller(150, 27))
    ride.resume()
    breaks.push({ at: ride.frame.seconds, start, end: Date.now() })
  }
  const finished = Date.now()
  const saved = (await ride.finish())!
  const loaded = await journal.load(saved.entry.id)
  const { frame } = loaded.entry.state
  const { rows, samples, xml, tracks } = read(loaded)

  // Number of seconds, their duration, and the last recorded metres.
  expect(frame.seconds).toBeGreaterThan(9000)
  expect(samples).toHaveLength(Math.ceil(frame.seconds))
  samples.forEach((row, i) => expect(Number(row.active_s)).toBe(Math.min(i + 1, frame.seconds)))
  expect(samples.reduce((sum, row) => sum + Number(row.duration_s), 0)).toBeCloseTo(frame.seconds, 6)
  expect(Number(samples.at(-1)!.virtual_distance_m)).toBe(frame.distanceM)
  expect(Number(value(tracks.at(-1)!.at(-1)!, 'DistanceMeters'))).toBe(frame.distanceM)
  expect(Number(value(xml, 'TotalTimeSeconds'))).toBe(frame.seconds)

  // Wall-clock time after twelve breaks, including the one across the restart.
  expect(Math.abs(Date.parse(samples.at(-1)!.timestamp_utc) - finished)).toBeLessThanOrEqual(1)
  const pauses = rows.filter((row) => row.event === 'pause')
  expect(pauses).toHaveLength(breaks.length)
  expect(tracks).toHaveLength(breaks.length + 1)
  breaks.forEach(({ at, start, end }, i) => {
    expect(Number(pauses[i].active_s)).toBe(at)
    expect(Math.abs(Date.parse(pauses[i].timestamp_utc) - start)).toBeLessThanOrEqual(1)
    expect(Math.abs(Date.parse(value(tracks[i].at(-1)!, 'Time')) - start)).toBeLessThanOrEqual(1)
    expect(Math.abs(Date.parse(value(tracks[i + 1][0], 'Time')) - end)).toBeLessThanOrEqual(1)
  })
  expectIncreasingTimes(tracks)

  // A lost sensor leaves a gap after its last value expires. A measured zero stays a zero.
  const points = tracks.flat().filter((point) => value(point, 'ns3:Watts') !== undefined)
  expect(points).toHaveLength(samples.length)
  for (const { from, to, pulse, crank, coast } of blocks) {
    const settled = samples.filter((row) => Number(row.active_s) > from + 9 && Number(row.active_s) < to)
    expect(settled.length).toBeGreaterThan(coast ? 0 : 700)
    expect(settled).toHaveLength(Math.ceil(to) - Math.floor(from + 9) - 1)
    expect(settled.every((row) => (row.heart_rate_bpm !== '') === pulse)).toBe(true)
    const expected = crank ? (coast ? '0' : '85.5') : ''
    expect(settled.every((row) => row.cadence_rpm === expected)).toBe(true)
    if (coast) expect(settled.every((row) => row.power_w === '0')).toBe(true)
  }
  samples.forEach((row, i) => {
    expect(value(points[i], 'Time')).toBe(row.timestamp_utc)
    expect(value(points[i], 'DistanceMeters')).toBe(row.virtual_distance_m)
    expect(value(points[i], 'ns3:Watts')).toBe(rounded(row.power_w))
    expect(value(points[i], 'Cadence')).toBe(rounded(row.cadence_rpm))
    expect(value(points[i], 'HeartRateBpm')).toBe(row.heart_rate_bpm === '' ? undefined : '')
    expect(value(points[i], 'Value')).toBe(rounded(row.heart_rate_bpm))
  })
  expect(value(xml, 'Notes')).toContain('Strom Urban Cycling – Trainer. Virtuelle Distanz')

  // Exporting another ride in between, or the same one again, changes nothing.
  const files = [toCsv(loaded), toTcx(loaded)]
  toTcx({ entry: { ...loaded.entry, source: 'demo', pauses: [] }, samples: loaded.samples.slice() })
  expect([toCsv(loaded), toTcx(loaded)]).toEqual(files)
  expect([toCsv(saved), toTcx(saved)]).toEqual(files)
  const schema = process.env.STROM_TCX_SCHEMA
  if (schema) {
    execFileSync('xmllint', ['--nonet', '--noout', '--schema', schema, '-'], {
      input: files[1],
      stdio: 'pipe',
    })
  }
}, 30_000)

// Active stretches in tenths of a millisecond. Together they reach a full second, but the
// summed clock differences miss it by a few picoseconds, too much for the engine to snap.
async function stretches(name: string, origin: number, ...lengths: number[]) {
  const time = clock(origin)
  const ride = new Workout(new Journal(name), defaults, time.now)
  ride.start('demo')
  for (const [i, length] of lengths.entries()) {
    if (i) {
      ride.pause()
      time.ticks += 80_003
      ride.resume()
    }
    const end = time.ticks + length
    while (time.ticks < end) {
      time.ticks = Math.min(end, time.ticks + 163)
      ride.tick()
    }
  }
  return (await ride.finish())!
}
it('adds no second measurement when a ride ends picoseconds after a full second', async () => {
  const activity = await stretches('strom-export-finish', 300_000_007, 41_239, 28_761)
  // Guard the premise: without this remainder the test would prove nothing.
  expect(activity.entry.state.partial!.seconds).toBeLessThan(1e-9)
  const { samples, tracks, xml } = read(activity)
  expect(samples.map((row) => row.active_s)).toEqual(['1', '2', '3', '4', '5', '6', '7'])
  expect(new Set(samples.map((row) => row.timestamp_utc)).size).toBe(7)
  expect(all(xml, 'ns3:Watts')).toHaveLength(7)
  expectIncreasingTimes(tracks)
  const last = Number(value(tracks.at(-1)!.at(-1)!, 'DistanceMeters'))
  expect(last).toBeCloseTo(activity.entry.state.frame.distanceM, 9)
})

it.each([
  ['after', 300_000_007],
  ['before', 302_469_141],
])('keeps the last second in front of a break that starts picoseconds %s it', async (side, origin) => {
  const activity = await stretches('strom-export-' + side, origin, 41_239, 28_761, 12_345)
  const { at, duration } = activity.entry.pauses[1]
  expect(Math.sign(at - 7)).toBe(side === 'after' ? 1 : -1)
  expect(Math.abs(at - 7)).toBeLessThan(1e-9)

  const { rows, samples, tracks } = read(activity)
  expect(samples.map((row) => Math.ceil(Number(row.active_s)))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
  const pause = rows.map((row) => row.event).lastIndexOf('pause')
  expect(rows[pause - 1]).toMatchObject({ event: 'sample', active_s: '7' })
  expect(rows[pause].timestamp_utc).toBe(rows[pause - 1].timestamp_utc)
  expect(Number(rows[pause].duration_s)).toBe(duration)
  for (const key of ['active_s', 'elapsed_s'])
    rows
      .slice(1)
      .forEach((row, i) => expect(Number(row[key])).toBeGreaterThanOrEqual(Number(rows[i][key])))

  // The measured point closes the track. Its distance is known again on resuming.
  expectIncreasingTimes(tracks)
  const closing = tracks.at(-2)!.at(-1)!
  expect(value(closing, 'ns3:Watts')).toBe('130')
  expect(value(tracks.at(-1)![0], 'DistanceMeters')).toBe(value(closing, 'DistanceMeters'))
})
