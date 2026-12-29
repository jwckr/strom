import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import * as checks from './check.mjs'
import { checkTiming, fastStart, checkCapture } from './check.mjs'
import { graph, loopLights, weight } from './loop.mjs'
import { takes, count, lead, motion, fps } from './timeline.mjs'
import { shots } from '../shots.mjs'

for (const shot of takes)
  test(shot.id + ' advances the course and the scene clock on the same timeline', () => {
    const reference = shots.find((s) => s.id === shot.id)
    assert.equal(shot.route, reference.route)
    assert.equal(shot.light, reference.light)
    const start = motion(shot, 0)
    const end = motion(shot, count)
    assert.equal(count, 450)
    assert.equal(end.playback.seconds, 15)
    assert.equal(end.worldSeconds - start.worldSeconds, 15)
    assert(Math.abs((end.playback.phase - start.playback.phase) / (2 * Math.PI) - 19) < 1e-10)

    for (let i = 0; i < count; i++) {
      const current = motion(shot, i)
      assert.equal(current.distanceM, shot.distanceM + i / 4)
      assert.equal(current.playback.seconds, i / 30)
    }
  })

test('faststart checks the order of top-level MP4 atoms', () => {
  const header = Buffer.from([0, 0, 0, 8])
  const moov = Buffer.concat([header, Buffer.from('moov')])
  const body = Buffer.concat([Buffer.from([0, 0, 0, 12]), Buffer.from('mdatmoov')])
  assert.equal(fastStart(Buffer.concat([moov, body])), true)
  assert.equal(fastStart(Buffer.concat([body, moov])), false)
  assert.equal(fastStart(Buffer.alloc(12)), false)
})

test('accept reordered B frames, reject dropped or repeated timestamps and audio', () => {
  const packets = Array.from({ length: count }, (_, i) => ({ pts: 512 * i, duration: 512 })).reverse()
  const streams = [
    {
      codec_name: 'h264',
      pix_fmt: 'yuv420p',
      color_range: 'tv',
      color_primaries: 'bt709',
      color_space: 'bt709',
      color_transfer: 'iec61966-2-1',
      width: 2304,
      height: 960,
      avg_frame_rate: fps + '/1',
      duration: '15.000',
      time_base: '1/15360',
    },
  ]
  const check = () => checkTiming({ streams, packets }, 'wide')
  assert.doesNotThrow(check)
  for (const field of ['color_transfer', 'color_range', 'color_primaries', 'color_space']) {
    const expected = streams[0][field]
    streams[0][field] = 'unknown'
    assert.throws(check, new RegExp(field))
    streams[0][field] = expected
  }
  streams.push({ codec_name: 'aac' })
  assert.throws(check)
  streams.pop()
  packets[3].pts = packets[2].pts
  assert.throws(check)
  packets.pop()
  assert.throws(check)
})

test('flag depth hits and discontinuities even for a single frame', () => {
  const shot = takes[0]
  const lighting = {
    lamp: [0, 0, 0],
    lampDirection: [0, 0, 0],
    direction: [0, 1, 0],
    sun: [1, 1, 1],
    sky: [1, 1, 1],
    ground: [1, 1, 1],
    tail: 0,
    exposure: 1,
  }
  const frames = Array.from({ length: count }, (_, i) => ({
    i,
    rotation: [0, 0, 0, 1],
    lighting,
    blocked: 0,
  }))
  const check = () => checkCapture({ shot, format: 'wide', frames }, shot, 'wide')
  assert.equal(check(), 0)
  frames[103].blocked = 1
  assert.throws(check, /103/)
  frames[103].blocked = 0
  frames[103].rotation = [0, 1, 0, 0]
  assert.throws(check, /Camera/)
})

test('reject a repeated moving frame even after compression changes a few pixels', () => {
  const valid = [1.73, 1.97, 1.86, 2.03, 1.76, 1.99, 1.7, 2.01, 1.89]
  assert.equal(checks.checkMotion(valid).duplicates, 0)
  assert.equal(checks.checkMotion(valid.map((d) => d / 50)).duplicates, 0)
  for (const i of [0, 4, 8]) {
    const repeated = valid.slice()
    repeated[i] = 0.128
    assert.throws(() => checks.checkMotion(repeated), new RegExp('frame ' + (i + 1)))
    repeated[i] = 0
    assert.throws(() => checks.checkMotion(repeated), new RegExp('frame ' + (i + 1)))
  }
})

test('playback needs enough actual callbacks, not just decoded frames', () => {
  const good = { duration: 15, decoded: 450, last: 449, callbacks: 447, dropped: 2, largestGap: 2 }
  assert.doesNotThrow(() => checks.checkPlayback(good))
  for (const bad of [
    { duration: 14 },
    { decoded: 440 },
    { last: 445 },
    { callbacks: 380 },
    { dropped: 17 },
    { largestGap: 5 },
    { dropped: undefined },
    { callbacks: 451 },
  ])
    assert.throws(() => checks.checkPlayback({ ...good, ...bad }))
})

test('the approach leads into frame 0 at the same pedal position as the end of the film', () => {
  for (const shot of takes)
    for (let i = -lead; i < 0; i++) {
      const before = motion(shot, i)
      const end = motion(shot, i + count)
      assert.equal(before.distanceM, shot.distanceM + i / 4)
      assert(before.distanceM >= 0)
      assert(Math.abs(before.worldSeconds - shot.clock - i / fps) < 1e-9)
      const turns = (end.playback.phase - before.playback.phase) / (2 * Math.PI)
      assert(Math.abs(turns - 19) < 1e-10)
    }
})

test('the overlap starts and ends gently and only touches the last 20 frames', () => {
  const curve = Array.from({ length: count }, (_, i) => weight(i))
  assert(curve.slice(0, count - lead).every((w) => w === 0))
  const steps = [...curve, 1].slice(count - lead - 1).map((w, i, all) => w - all[i - 1])
  assert(steps.slice(1).every((d) => d > 0 && d < 0.075))
  assert(steps[1] < 0.01 && steps.at(-1) < 0.01)
})

test('the encoder blends exactly the intended pairs of frames with the same curve', () => {
  // 16 x 16 pixels with a running grey level. The colour planes are constant.
  const source = (length, y, u, v) =>
    `color=black:s=16x16:r=${fps}:d=${length / fps},format=yuv420p,geq=lum='${y}':cb=${u}:cr=${v}`
  const film = execFileSync(
    'ffmpeg',
    [
      ...['-v', 'error', '-f', 'lavfi', '-i', source(count, 'mod(N,50)', 100, 140)],
      ...['-f', 'lavfi', '-i', source(lead + 1, '200+N', 150, 90)],
      ...[
        '-filter_complex',
        graph('null'),
        '-map',
        '[film]',
        '-pix_fmt',
        'yuv420p',
        '-f',
        'rawvideo',
        '-',
      ],
    ],
    { maxBuffer: 1 << 24 },
  )
  assert.equal(film.length, 384 * count)
  for (let i = 0; i < count; i++) {
    const w = weight(i)
    const mix = (a, b) => Math.round(a + (b - a) * w)
    const wanted = [mix(i % 50, 200 + i - count + lead), mix(100, 150), mix(140, 90)]
    assert.deepEqual([film[384 * i], film[384 * i + 256], film[384 * i + 320]], wanted, 'frame ' + i)
  }
})

test('the light follows the picture and keeps the values the page accepts', () => {
  const light = (level, direction) => ({
    lamp: [level, 0, 0],
    lampDirection: [0, 1, 0],
    direction,
    sun: [level, level, level],
    sky: [1, 1, 1],
    ground: [1, 1, 1],
    exposure: level,
    tail: 1,
  })
  const ride = Array.from({ length: count }, () => light(1, [1, 0, 0]))
  const approach = Array.from({ length: lead + 1 }, () => light(3, [0, 1, 0]))
  const track = loopLights(ride, approach)
  assert.equal(track.length, count)
  for (const [i, l] of track.entries()) {
    if (i < count - lead) assert.equal(l, ride[i])
    assert(Math.abs(l.exposure - 1 - 2 * weight(i)) < 1e-12)
    assert(Math.abs(l.sun[1] - 1 - 2 * weight(i)) < 1e-12)
    assert(Math.abs(Math.hypot(...l.direction) - 1) < 1e-12)
    assert.equal(l.tail, 1)
  }
})

test('find a hard cut or a repeated frame around the end of the loop', () => {
  const steady = Array.from({ length: count }, (_, i) => 4 + Math.sin(i))
  assert.equal(checks.checkLoop(steady).seam, steady.at(-1))
  for (const [at, step] of [
    [count - 1, 38],
    [count - lead - 1, 38],
    [count - lead + 7, 38],
    [2, 38],
    [count - 1, 0.1],
    [0, 0.1],
  ]) {
    const broken = steady.slice()
    broken[at] = step
    assert.throws(() => checks.checkLoop(broken), new RegExp('after ' + at + ':'))
  }
})

test('the approach has to meet frame 0 with the same camera and light', () => {
  const shot = takes[0]
  const zero = [0, 0, 0]
  const lighting = {
    ...{ lamp: zero, lampDirection: zero, direction: [0, 1, 0], sun: [1, 1, 1] },
    ...{ sky: [1, 1, 1], ground: [1, 1, 1], tail: 0, exposure: 1 },
  }
  const frame = (i) => ({ i, rotation: [0, 0, 0, 1], lighting, blocked: 0 })
  const capture = { shot, format: 'wide', frames: [frame(0)] }
  const frames = Array.from({ length: lead + 1 }, (_, i) => frame(i - lead))
  const check = (list) => checks.checkApproach({ shot, format: 'wide', frames: list }, capture)
  assert.equal(check(frames), 0)
  assert.throws(() => check(frames.slice(1)))
  assert.throws(
    () => check(frames.with(lead, { ...frame(0), lighting: { ...lighting, exposure: 1.01 } })),
    /Light/,
  )
  assert.throws(() => check(frames.with(lead, { ...frame(0), rotation: [0, 0.001, 0, 1] })), /Camera/)
  assert.throws(() => check(frames.with(4, { ...frame(-16), blocked: 2 })), /-16/)
})
