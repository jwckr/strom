#!/usr/bin/env node
// Nimmt die Filme der Produktseite auf. Gleiche Kamera wie im Startmenü, aber größer, länger und mit
// einer Ausrüstung in allen Szenen. Unter Linux mit der gemeinsamen GPU-Sperre ausführen:
// Die Filme rheinrunde (Medienhafen, „bogen“) und sonne stammen aus dem gemeinsamen Aufnahmekatalog.
// python3 tools/rides/gpu_job.py --wait 5400 --seconds 900 <Protokoll> node produkt/aufnahmen.mjs <Ordner> rheinufer
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, renameSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { renderStudio } from '../tools/rides/render-studio.mjs'
import { fps, loop } from '../tools/welcome/routes.mjs'
import { kit as rider } from '../entdecken/frame.ts'

const size = { width: 2560, height: 1440 }
const seconds = 24.8 // 0,8 s davon gehen in die Überblendung der Schleife.
const szene = (route, light, from, clock, watts) => ({ route, light, from, clock, watts })
export const szenen = {
  rheinufer: szene('city', 'day', 48, 146, 169),
  'fahrt-havel': szene('havel', 'day', 8720, 227, 182),
  'fahrt-paderborn': szene('haxterberg', 'sunset', 8636, 142, 184), // Schloß Hamborn
  'fahrt-abend': szene('city', 'dusk', 8530, 298, 173),
  rheinschleife: szene('long', 'sunset', 28252, 218, 189),
  loericker: szene('north', 'day', 2830, 170, 187),
  havelrunde: szene('havel', 'sunset', 13426, 183, 181),
  haxterberg: szene('haxterberg', 'day', 582, 156, 188), // Markt und Gaukirche
}

const [ordner, ...namen] = process.argv.slice(2)
if (!ordner || !namen.length || namen.some((n) => !szenen[n]))
  throw Error('Aufruf: node produkt/aufnahmen.mjs <Ordner> <' + Object.keys(szenen).join('|') + '> …')
const ausgabe = resolve(ordner)
mkdirSync(ausgabe, { recursive: true })

const studio = await renderStudio('tools/welcome/drive.mjs')
try {
  for (const name of namen) {
    const ziel = join(ausgabe, name + '.mp4')
    if (existsSync(ziel)) throw Error('Schon vorhanden – ' + ziel)
    const frames = Math.round(seconds * fps)
    const { page, errors, missing } = await studio.open(size, 1, szenen[name].light)
    // Straight into the encoder. A folder of single frames would fill memory and disk for no benefit.
    const temp = join(ausgabe, `.${name}.mp4`)
    const args = ['-v', 'error', '-y', '-f', 'mjpeg', '-framerate', String(fps), '-i', 'pipe:0']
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
    const fertig = once(ff, 'close')
    let weg
    try {
      await page.exposeFunction('saveFrame', async (data) => {
        if (!ff.stdin.write(Buffer.from(data, 'base64'))) await once(ff.stdin, 'drain')
      })
      await page.goto('http://localhost/')
      const shot = { ...szenen[name], frames, size, rider, athlete: rider.athlete, kit: rider.kit }
      weg = await page.evaluate(async ({ url, shot }) => (await import(url)).shoot(shot), {
        url: studio.url,
        shot,
      })
      if (missing.length || errors.length) throw Error([...missing, ...errors].join('\n'))
    } finally {
      ff.stdin.end()
      await page.close()
    }
    const [code] = await fertig
    if (code) throw Error('ffmpeg endete mit ' + code)
    renameSync(temp, ziel)
    console.log(name, JSON.stringify(weg))
  }
} finally {
  await studio.browser.close()
}
