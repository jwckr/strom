// node --test tools/welcome/recording.test.mjs
// Sends numbered pictures through the encoder of the recording and through cut.mjs, then reads the
// numbers back from the film. Needs FFmpeg but neither a browser nor a graphics card.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { after, test } from 'node:test'
import { capturePoint, choose, encoder, fps, inspectClip } from './recording.mjs'
import { FADE, SECONDS, shots } from './shots.mjs'

const cache = resolve('.cache')
mkdirSync(cache, { recursive: true })
const work = mkdtempSync(join(cache, 'auftakt-test-'))
after(() => rmSync(work, { recursive: true }))

const width = 16,
  height = 9
const count = Math.round(SECONDS * fps),
  fade = Math.round(FADE * fps),
  step = count - fade
// The upper left block is white, the next ones hold a number of the shot (4 bits) and the picture (8).
const bits = 13
const code = (shot, picture) => (1 << 12) | (shot << 8) | picture
const ff = (args, options) =>
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-threads', '1', '-filter_threads', '1', ...args], {
    maxBuffer: 2 ** 28,
    ...options,
  })

test('the camera has exactly one place to enter the renderer', () => {
  const file = resolve('src/world/renderer.ts')
  const code = readFileSync(file, 'utf8')
  assert.match(capturePoint.transform(code, file), /canvas\.height\)\n {4}window\.filmCamera\(/)
  assert.equal(capturePoint.transform(code, resolve('src/world/sky.ts')), undefined)
  assert.throws(() => capturePoint.transform('', file))
})

test('only known shots are recorded, in the order of the film', () => {
  assert.equal(choose(['--all']).length, 8)
  assert.deepEqual(
    choose(['heuss', 'altstadt']).map((s) => s.id),
    ['altstadt', 'heuss'],
  )
  assert.throws(() => choose([]))
  assert.throws(() => choose(['heuss', 'unbekannt']))
})

test('every picture of the cut film comes from the right thirtieth of the right shot', async () => {
  for (const [index, shot] of shots.entries()) {
    const raw = Buffer.alloc(width * height * count)
    for (let i = 0; i < count; i++)
      for (let b = 0; b < bits; b++)
        if (code(index, i) & (1 << (bits - 1 - b))) raw[i * width * height + b] = 255
    const jpegs = ff(
      [
        ...[
          '-f',
          'rawvideo',
          '-pix_fmt',
          'gray',
          '-s',
          `${width}x${height}`,
          '-r',
          String(fps),
          '-i',
          '-',
        ],
        ...['-vf', 'scale=640:360:flags=neighbor,format=yuvj420p', '-q:v', '3', '-f', 'mjpeg', '-'],
      ],
      { input: raw },
    )
    const file = join(work, shot.id + '.mp4')
    const film = encoder(file)
    let pictures = 0
    for (let from = 0; from < jpegs.length; pictures++) {
      const next = jpegs.indexOf(Buffer.from([0xff, 0xd8, 0xff]), from + 3)
      const to = next < 0 ? jpegs.length : next
      await film.write(jpegs.subarray(from, to))
      from = to
    }
    await film.finish()
    assert.equal(pictures, count)
    inspectClip(file, { width: 640, height: 360 })
  }
  execFileSync(process.execPath, ['tools/welcome/cut.mjs', work, work], {
    env: { ...process.env, TMPDIR: work },
    stdio: 'inherit',
  })
  const film = ff([
    ...['-i', join(work, 'auftakt.mp4'), '-vf', `scale=${width}:${height}:flags=area`],
    ...['-f', 'rawvideo', '-pix_fmt', 'gray', '-'],
  ])
  const size = width * height
  assert.equal(film.length, shots.length * step * size)
  for (let n = 0; n < film.length / size; n++) {
    const index = Math.floor(n / step)
    const picture = fade + (n % step)
    const row = film.subarray(n * size, n * size + bits)
    const now = code(index, picture)
    // The last 21 pictures of a part dissolve into the first 21 of the next shot.
    const into = picture - step
    const then = into >= 0 ? code((index + 1) % shots.length, into) : now
    for (let b = 0; b < bits; b++) {
      const bit = 1 << (bits - 1 - b)
      const [a, z] = [now & bit, then & bit].map(Boolean)
      const where = `Bild ${n}, ${shots[index].id} ${picture}, Feld ${b}: ${row[b]}`
      if (a === z) assert.ok(a ? row[b] > 215 : row[b] < 40, where)
      else if (into === 0) assert.ok(a ? row[b] > 215 : row[b] < 40, where)
      else if (Math.abs(into - fade / 2) > 3)
        // Away from the middle of the dissolve the stronger of the two shots shows.
        assert.equal(row[b] > 127, into < fade / 2 ? a : z, where)
    }
  }
})
