// node tools/welcome/previews.mjs city-day havel-sunset
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, open, rm, rename } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { inspectFilm } from './check.mjs'
import { renderStudio } from '../rides/render-studio.mjs'
import { selection, fps, viewport, loop } from './routes.mjs'

const clips = selection(process.argv.slice(2))
const cache = process.env.STROM_FILM_OUTPUT || join(homedir(), '.cache/strom-review')
await mkdir(cache, { recursive: true })
const output = await mkdtemp(join(cache, 'streckenfilme-'))
console.log(output)
const ff = (...args) =>
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-threads', '1', ...args])
function finish(source, target, shot) {
  const { filter } = loop(shot.frames)
  ff(
    '-f',
    'mjpeg',
    '-framerate',
    String(fps),
    '-i',
    source,
    '-filter_complex_threads',
    '1',
    '-filter_complex',
    filter,
    '-map',
    '[out]',
    '-an',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-colorspace',
    'bt709',
    '-color_trc',
    'iec61966-2-1',
    '-color_primaries',
    'bt709',
    '-color_range',
    'tv',
    '-preset',
    'veryfast',
    '-crf',
    '21',
    '-maxrate',
    '7600k',
    '-bufsize',
    '5400k',
    '-threads',
    '2',
    '-g',
    '60',
    '-movflags',
    '+faststart',
    target,
  )
  const poster = join(output, shot.id + '.jpg')
  ff(
    '-i',
    target,
    '-frames:v',
    '1',
    '-vf',
    'scale=in_color_matrix=bt709:out_color_matrix=bt601:in_range=tv:out_range=pc',
    '-q:v',
    '3',
    poster,
  )
  return inspectFilm(target, poster, shot)
}

const studio = await renderStudio('tools/welcome/drive.mjs')
try {
  for (const shot of clips) {
    const source = join(output, 'frames.mjpg')
    const temp = join(output, 'pending.mp4')
    const { page, errors, missing } = await studio.open(viewport, 1, shot.light)
    const file = await open(source, 'wx')
    let progress
    try {
      await page.exposeFunction('saveFrame', (data) => file.writeFile(Buffer.from(data, 'base64')))
      await page.goto('http://localhost/')
      progress = await page.evaluate(async ({ url, shot }) => (await import(url)).shoot(shot), {
        url: studio.url,
        shot,
      })
      if (missing.length || errors.length) throw Error([...missing, ...errors].join('\n'))
    } finally {
      await file.close()
      await page.close()
    }
    const score = finish(source, temp, shot)
    await rename(temp, join(output, shot.id + '.mp4'))
    console.log(shot.id, progress, score)
    await rm(source)
  }
} finally {
  await studio.browser.close()
  await rm(join(output, 'frames.mjpg'), { force: true })
  await rm(join(output, 'pending.mp4'), { force: true })
}
