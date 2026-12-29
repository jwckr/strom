// node tools/welcome/record.mjs <empty folder> clips|stills --all|<shot> …
// Records the opening shots from the real scene. Start it with aufnahme.sh, see Aufnahme.md.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { parseIndex } from '../../scripts/assets.mjs'
import { renderStudio } from '../rides/render-studio.mjs'
import { capturePoint, choose, encoder, fps, inspectClip, viewport } from './recording.mjs'

const [out, mode, ...ids] = process.argv.slice(2)
if (!out || !['clips', 'stills'].includes(mode))
  throw Error('Aufruf: record.mjs <Ordner> clips|stills --all|<Einstellung> …')
const wanted = choose(ids)
const clips = mode === 'clips'
const size = clips ? viewport : { width: 960, height: 540 }
const folder = join(out, mode)
await mkdir(folder, { recursive: true })

const known = new Map(
  parseIndex(await readFile('scripts/assets.sha256', 'utf8')).map((f) => [f.name, f.sha256]),
)
async function verify(names) {
  const root = resolve(process.env.STROM_ASSETS ?? 'public')
  for (const name of names) {
    const sha256 = createHash('sha256')
      .update(await readFile(join(root, name)))
      .digest('hex')
    if (known.get(name) !== sha256) throw Error('Abweichende Datei im Datenpaket: ' + name)
  }
}
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const source = {
  commit: git('rev-parse', 'HEAD'),
  changed: git('status', '--porcelain').split('\n').filter(Boolean),
}

const studio = await renderStudio('tools/welcome/stage.ts', { plugins: [capturePoint] })
try {
  for (const shot of wanted) {
    const started = Date.now()
    const { page, errors, missing } = await studio.open(size, 1, shot.light)
    const loaded = new Set()
    const open = new Map()
    let quiet = Date.now()
    const asset = (request) => {
      const { origin, pathname } = new URL(request.url())
      const name = decodeURIComponent(pathname).slice(1)
      return origin === 'http://localhost' && name.includes('/') && !name.endsWith('.js') && name
    }
    page.on('request', (request) => {
      const name = asset(request)
      if (!name) return
      loaded.add(name)
      open.set(request, name)
    })
    const settle = (request) => {
      if (open.delete(request)) quiet = Date.now()
    }
    page.on('requestfailed', settle)
    page.on('requestfinished', settle)
    const check = () => {
      if (errors.length || missing.length) throw Error([...errors, ...missing].join('\n'))
    }
    try {
      const count = Math.round(shot.seconds * fps)
      const indices = clips
        ? Array.from({ length: count }, (_, i) => i)
        : [0, 0.5, 1].map((share) => Math.round(share * (count - 1)))
      const file = join(folder, shot.id + '.mp4')
      const pending = join(folder, 'pending-' + shot.id + '.mp4')
      const film = clips && encoder(pending)
      let next = 0
      await page.exposeFunction('saveFrame', async (index, jpeg) => {
        if (index !== indices[next++]) throw Error('Reihenfolge der Bilder')
        const data = Buffer.from(jpeg, 'base64')
        if (film) await film.write(data)
        else
          await writeFile(join(folder, `${shot.id}-${String(index).padStart(3, '0')}.jpg`), data, {
            flag: 'wx',
          })
        if (next % fps === 0) console.log(shot.id, next, 'von', indices.length)
      })
      await page.goto('http://localhost/')
      const stage = await page.evaluateHandle(
        async ({ url, shot }) => (await import(url)).openStage(shot),
        { url: studio.url, shot },
      )
      // Skies and distant buildings may arrive after the world has opened.
      const deadline = Date.now() + 60_000
      while (open.size > 0 || Date.now() - quiet < 1500) {
        if (Date.now() > deadline) throw Error('Die Szene lädt noch: ' + [...open.values()].join(', '))
        await wait(100)
      }
      check()
      const stats = await stage.evaluate(
        (stage, [i, q]) => stage.record(i, q),
        [indices, clips ? 0.97 : 0.9],
      )
      check()
      if (next !== indices.length) throw Error('Unvollständige Aufnahme')
      const inputs = [...loaded].sort()
      if (!inputs.includes(`materials/${shot.light === 'day' ? 'sky' : 'sunset'}.hdr`))
        throw Error('Himmel fehlt')
      await verify(inputs)
      if (film) {
        await film.finish()
        inspectClip(pending)
        await rename(pending, file)
      }
      const seconds = Math.round((Date.now() - started) / 1000)
      await writeFile(
        join(folder, shot.id + '.json'),
        JSON.stringify(
          { shot, ...size, fps, source, browser: studio.browser.version(), inputs, seconds },
          null,
          2,
        ) + '\n',
        { flag: 'wx' },
      )
      console.log(shot.id, 'fertig in', seconds, 's', JSON.stringify(stats))
    } finally {
      await page.close()
    }
  }
} finally {
  await studio.browser.close()
}
