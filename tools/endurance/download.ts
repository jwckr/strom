import assert from 'node:assert/strict'
import { resolveObjectURL } from 'node:buffer'
import { vi } from 'vitest'
import type { Activity } from '../../src/storage/journal'
import { activitySeries } from '../../src/training/analysis'
import { download } from '../../src/ui/History'

// Exercise the same Blob and link as the History and emergency export buttons.
// Node resolves the object URL in memory. No files or browser profile involved.
export async function capture(activity: Activity, type: 'csv' | 'tcx') {
  const { entry } = activity
  const prefix = entry.source === 'demo' ? 'Strom-Probe-' : 'Strom-'
  const stamp = new Date(entry.startedAt).toISOString().slice(0, 19).replaceAll(':', '-')
  const link = { href: '', download: '', click: vi.fn() }
  vi.stubGlobal('document', {
    createElement(tag: string) {
      assert.equal(tag, 'a')
      return link
    },
  })
  download(activity, type)
  assert.equal(link.click.mock.calls.length, 1)
  assert.equal(link.download, prefix + stamp + '.' + type)
  const blob = resolveObjectURL(link.href)
  assert.ok(blob)
  assert.equal(blob.type, type === 'csv' ? 'text/csv;charset=utf-8' : 'application/vnd.garmin.tcx+xml')
  const text = await blob.text()
  assert.doesNotMatch(text, /NaN|Infinity|undefined|<Position>/)
  assert.ok(!text.includes(entry.id))
  return { text, href: link.href }
}

export async function verifyDownloads(activity: Activity) {
  const csv = await capture(activity, 'csv')
  const tcx = await capture(activity, 'tcx')
  vi.advanceTimersByTime(4000)
  assert.equal(resolveObjectURL(csv.href), undefined)
  assert.equal(resolveObjectURL(tcx.href), undefined)

  const { entry } = activity
  const { frame } = entry.state
  const series = activitySeries(activity)
  const xml = tcx.text
  assert.ok(xml.includes(entry.source === 'demo' ? 'Demo (simulierte Werte)' : '– Trainer.'))
  assert.ok(xml.includes(`<TotalTimeSeconds>${frame.seconds}</TotalTimeSeconds>`))
  assert.ok(xml.includes(`<DistanceMeters>${frame.distanceM}</DistanceMeters>`))
  assert.equal(xml.match(/<Track>/g)?.length, 1 + entry.pauses.length)
  const points: string[] = []
  for (const [, point] of xml.matchAll(/<Trackpoint>(.*?)<\/Trackpoint>/gs)) {
    if (point.includes('<ns3:Watts>')) points.push(point)
    else assert.doesNotMatch(point, /Cadence|HeartRateBpm|ns3:Speed/)
  }
  assert.equal(points.length, series.length)

  const rows = csv.text.trimEnd().split('\r\n')
  const header = rows.shift()!
  assert.match(header, /^source,event,timestamp_utc,active_s,elapsed_s,duration_s,power_w,/)
  const withSpeed = series.some((s) => s.trainerSpeedKmh !== undefined)
  assert.equal(header.endsWith(',trainer_speed_kmh'), withSpeed)
  assert.equal(header.split(',').length, withSpeed ? 15 : 14)
  assert.equal(rows.length, series.length + entry.pauses.length)
  let pausedMs = 0,
    breaks = 0,
    i = 0,
    previous = 0
  for (const row of rows) {
    const [source, event, utc, active, elapsed, duration, ...data] = row.split(',')
    assert.equal(source, entry.source)
    assert.equal(data.length, withSpeed ? 9 : 8)
    assert.equal(Number(elapsed), Number(active) + pausedMs / 1000)
    // Date.parse truncates to milliseconds. The files retain the fractional
    // part of the second when the bike stops between two display updates.
    assert.match(utc, /\.\d{3}(?:\d{3})?Z$/)
    const us = (Date.parse(utc) - entry.startedAt) * 1000 + Number(utc.slice(23, -1))
    assert.equal(us, Math.round(1e6 * Number(elapsed)))
    if (event === 'pause') {
      const pause = entry.pauses[breaks++]
      assert.deepEqual(pause, { at: Number(active), duration: Number(duration) })
      assert.ok(data.every((field) => field === ''))
      pausedMs += Math.round(1000 * pause.duration)
      continue
    }

    assert.equal(event, 'sample')
    const sample = series[i]
    const point = points[i++]
    assert.equal(Number(active), sample.seconds)
    const finalPart = i === series.length && entry.state.partial
    assert.equal(Number(duration), finalPart ? finalPart.seconds : 1)
    // Subtracting two large timestamps loses precision in a partial second.
    assert.ok(Math.abs(previous + Number(duration) - sample.seconds) <= Number.EPSILON * sample.seconds)
    previous = sample.seconds
    const { powerW, cadenceRpm, heartRateBpm, distanceM, speedMps, gradePercent, ascentM, workKj } =
      sample
    assert.equal(
      data.join(','),
      [
        powerW,
        cadenceRpm,
        heartRateBpm,
        distanceM,
        speedMps,
        gradePercent,
        ascentM,
        workKj,
        ...(withSpeed ? [sample.trainerSpeedKmh] : []),
      ].join(','),
    )
    assert.ok(point.includes(`<Time>${utc}</Time>`))
    assert.ok(point.includes(`<ns3:Watts>${Math.round(powerW)}</ns3:Watts>`))
    assert.ok(point.includes(`<ns3:Speed>${speedMps}</ns3:Speed>`))
    assert.ok(point.includes(`<DistanceMeters>${distanceM}</DistanceMeters>`))
    assert.equal(point.match(/<Cadence>(\d+)<\/Cadence>/)?.[1], rounded(cadenceRpm))
    assert.equal(point.match(/<HeartRateBpm><Value>(\d+)<\/Value>/)?.[1], rounded(heartRateBpm))
  }
  assert.equal(i, series.length)
  assert.equal(breaks, entry.pauses.length)
}

const rounded = (n: number | undefined) => (n === undefined ? undefined : String(Math.round(n)))
