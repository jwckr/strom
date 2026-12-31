#!/usr/bin/env node
// Nimmt die Filme der Produktseite auf. Gleiche Kamera wie im Startmenü, aber größer, länger und mit
// einer Ausrüstung in allen Szenen. Unter Linux mit der gemeinsamen GPU-Sperre ausführen:
// Den Schlussfilm an der Rheinuferpromenade liefert tools/stammfilm.
// python3 tools/rides/gpu_job.py --wait 5400 --seconds 900 <Protokoll> node produkt/aufnahmen.mjs <Ordner> rheinufer
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, renameSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { renderStudio } from '../tools/rides/render-studio.mjs'
import { fps, loop } from '../tools/welcome/routes.mjs'
import { capturePoint } from '../tools/welcome/recording.mjs'
import { parseIndex } from '../scripts/asset-id.mjs'
import { createHash } from 'node:crypto'
import { kit as rider } from '../entdecken/frame.ts'

const size = { width: 2560, height: 1440 }
const seconds = 24.8 // 0,8 s davon gehen in die Überblendung der Schleife.
const szene = (route, light, from, clock) => ({ route, light, from, clock })
export const szenen = {
  rheinufer: szene('city', 'sunset', 1249, 146),
  'fahrt-havel': szene('havel', 'day', 8726, 227),
  'fahrt-abend': szene('city', 'dusk', 8344, 291.2),
  'fahrt-paderborn': szene('haxterberg', 'sunset', 8643, 142),
  // Auch die Aufwärmbilder liegen hinter dem Auslöser für Gegenverkehr bei 6400–6438 m.
  grafenberg: szene('grafenberg', 'day', 6456, 146),
  seentour: szene('seentour', 'day', 23675, 156),
  rheinrunde: szene('city', 'sunset', 1535, 140.3),
  rheinschleife: szene('long', 'sunset', 28226, 214.2),
  loericker: szene('north', 'day', 2836, 170),
  havelrunde: szene('havel', 'sunset', 13436, 183),
  haxterberg: szene('haxterberg', 'day', 585, 156),
}

const [ordner, ...namen] = process.argv.slice(2)
if (!ordner || !namen.length || namen.some((n) => !Object.hasOwn(szenen, n)))
  throw Error('Aufruf: node produkt/aufnahmen.mjs <Ordner> <' + Object.keys(szenen).join('|') + '> …')
const ausgabe = resolve(ordner)
mkdirSync(ausgabe, { recursive: true })

const assets = resolve(process.env.STROM_ASSETS ?? 'public')
const manifest = new Map(
  parseIndex(readFileSync('scripts/assets.sha256', 'utf8')).map((file) => [file.name, file.sha256]),
)
const studio = await renderStudio('produkt/fahrt.mjs', { plugins: [capturePoint] })
try {
  for (const name of namen) {
    const ziel = join(ausgabe, name + '.mp4')
    if (
      [ziel, join(ausgabe, '.' + name + '.mp4'), join(ausgabe, name + '.json')].some((file) =>
        existsSync(file),
      )
    )
      throw Error('Schon vorhanden – ' + ziel)
    const frames = Math.round(seconds * fps)
    const { page, errors, missing } = await studio.open(size, 1, szenen[name].light)
    const inputs = new Set()
    page.on('response', (res) => {
      const file = new URL(res.url()).pathname.slice(1)
      if (file.includes('/') && !file.endsWith('.js')) inputs.add(file)
    })
    // Straight into the encoder. A folder of single frames would fill memory and disk for no benefit.
    const temp = join(ausgabe, `.${name}.mp4`)
    const args = [
      '-v',
      'error',
      '-xerror',
      '-n',
      '-threads',
      '2',
      '-filter_complex_threads',
      '2',
      '-f',
      'mjpeg',
      '-framerate',
      String(fps),
      '-i',
      'pipe:0',
    ]
    const kodieren = [
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '13',
      '-threads',
      '3',
      '-g',
      '30',
    ]
    const filter = [
      '-filter_complex',
      loop(frames).filter,
      '-map',
      '[out]',
      '-an',
      '-movflags',
      '+faststart',
    ]
    const ff = spawn('ffmpeg', [...args, ...filter, ...kodieren, temp], {
      stdio: ['pipe', 'inherit', 'inherit'],
    })
    const fertig = once(ff, 'close').then(([code]) => {
      if (code !== 0) throw Error('ffmpeg endete mit ' + code)
    })
    fertig.catch(() => {})
    ff.stdin.on('error', () => {})
    let weg
    let count = 0
    try {
      await page.exposeFunction('saveFrame', async (data) => {
        if (!ff.stdin.write(Buffer.from(data, 'base64')))
          await Promise.race([once(ff.stdin, 'drain'), fertig])
        if (++count % 120 === 0) console.log(name, count, '/', frames)
      })
      await page.goto('http://localhost/')
      const shot = { ...szenen[name], frames, size, rider }
      weg = await page.evaluate(async ({ url, shot }) => (await import(url)).shoot(shot), {
        url: studio.url,
        shot,
      })
      if (count !== frames) throw Error('Unvollständige Aufnahme: ' + count)
      if (missing.length || errors.length) throw Error([...missing, ...errors].join('\n'))
    } finally {
      ff.stdin.end()
      await page.close()
    }
    await fertig
    const files = {}
    for (const input of [...inputs].sort()) {
      const hash = createHash('sha256')
        .update(readFileSync(join(assets, input)))
        .digest('hex')
      if (manifest.get(input) !== hash) throw Error('Unerwartete Daten für ' + input)
      files[input] = hash
    }
    const terrain = {
      havel: 'havelstadt/stadt.bin',
      long: 'nordstadt/stadt.bin',
      haxterberg: 'paderborn/stadt.bin',
      grafenberg: 'grafenberg/ufer.bin',
      seentour: 'paderborn/seentour.bin',
      city: 'facades/ufer.bin',
      north: 'terrain/north.bin',
    }
    if (!files[terrain[szenen[name].route]]) throw Error('Unvollständige Szene: ' + name)
    const recipe = { ...szenen[name], ...weg, ...size, frames: loop(frames).count, files }
    writeFileSync(join(ausgabe, name + '.json'), JSON.stringify(recipe, null, 2) + '\n', { flag: 'wx' })
    renameSync(temp, ziel)
    console.log(name, JSON.stringify(weg))
  }
} finally {
  await studio.browser.close()
}
