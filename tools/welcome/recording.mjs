// The parts of the recording that need neither a browser nor a graphics card.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { SECONDS, shots } from './shots.mjs'

export const fps = 30
export const viewport = { width: 2560, height: 1440 }

/** Hands the camera to stage.ts. Only the bundle of the recording changes, never the app. */
export const capturePoint = {
  name: 'strom-auftakt',
  enforce: 'pre',
  transform(code, id) {
    if (!id.endsWith('/src/world/renderer.ts')) return
    const hook = 'lamps.update(p, grade, canvas.height)'
    if (code.split(hook).length !== 2) throw Error('Ansatzpunkt der Kamera fehlt in renderer.ts')
    return code.replace(hook, hook + '\n    window.filmCamera(scene, camera, renderer)')
  },
}

export function choose(ids) {
  if (ids.length === 1 && ids[0] === '--all') return shots
  const unknown = ids.filter((id) => !shots.some((shot) => shot.id === id))
  if (!ids.length || unknown.length)
    throw Error(
      `Einstellung ${unknown.join(', ') || 'fehlt'}. Möglich: --all ${shots.map((s) => s.id).join(' ')}`,
    )
  return shots.filter((shot) => ids.includes(shot.id))
}

/** Takes JPEG pictures one after the other and writes the kind of clip that cut.mjs reads. */
export function encoder(file) {
  const ff = spawn(
    'ffmpeg',
    [
      ...['-nostdin', '-n', '-loglevel', 'error', '-threads', '1', '-filter_threads', '1'],
      ...['-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(fps), '-i', 'pipe:0'],
      // Canvas writes full-range BT.601 JPEG.
      ...[
        '-vf',
        'scale=in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709:flags=lanczos+accurate_rnd+full_chroma_int,format=yuv420p',
      ],
      ...['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '11', '-threads', '2'],
      ...['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', file],
    ],
    { stdio: ['pipe', 'inherit', 'inherit'] },
  )
  const closed = once(ff, 'close').then(([code]) => {
    if (code !== 0) throw Error('ffmpeg ' + code)
  })
  // Reported by the next write or by finish().
  closed.catch(() => {})
  ff.stdin.on('error', () => {})
  return {
    async write(jpeg) {
      if (ff.stdin.write(jpeg)) return
      await Promise.race([once(ff.stdin, 'drain'), closed])
    },
    finish() {
      ff.stdin.end()
      return closed
    },
  }
}

/** Every picture of a clip sits exactly on its thirtieth of a second. */
export function inspectClip(file, { width, height } = viewport) {
  const { streams, packets } = JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_packets', '-of', 'json', file], {
      maxBuffer: 2 ** 26,
    }),
  )
  assert.equal(streams.length, 1)
  const [v] = streams
  assert.deepEqual([v.codec_name, v.pix_fmt, v.width, v.height], ['h264', 'yuv420p', width, height])
  assert.deepEqual([v.r_frame_rate, v.avg_frame_rate], [fps + '/1', fps + '/1'])
  const [num, den] = v.time_base.split('/').map(Number)
  const tick = den / (num * fps)
  const times = packets.map((p) => p.pts).sort((a, b) => a - b)
  assert.equal(times.length, Math.round(SECONDS * fps), 'Bilder in ' + file)
  times.forEach((pts, i) => assert.equal(pts, i * tick, `Bild ${i} in ${file}`))
}
