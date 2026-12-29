import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { renderStudio } from '../rides/render-studio.mjs'
import { parseIndex } from '../../scripts/assets.mjs'
import { shots, fps, viewport } from './shots.mjs'
const out = process.env.OUT
const adapter = {
  name: 'strom-rail',
  enforce: 'pre',
  transform(code, id) {
    if (!id.endsWith('/src/world/renderer.ts')) return
    const hook = 'lamps.update(p, grade, canvas.height)'
    if (!code.includes(hook)) throw Error('Missing capture point')
    return code.replace(hook, hook + '\n    window.compose(camera,renderer)')
  },
}
const [mode, ...ids] = process.argv.slice(2)
if (!['draft', 'proof', 'master'].includes(mode) || !ids.length)
  throw Error('draft|proof|master + shot id')
const files = parseIndex(await readFile('scripts/assets.sha256', 'utf8'))
const sha = async (path) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
// Record the actual capture revision. The recipe below pins each loaded
// asset independently, so replacing unrelated menu clips cannot block it.
const source = git('rev-parse', 'HEAD')
git(
  'diff',
  '--exit-code',
  source,
  '--',
  'src',
  'entdecken/frame.ts',
  'tools/rides',
  'tools/stammfilm',
  'scripts/assets.mjs',
  'package-lock.json',
)
const studio = await renderStudio('tools/stammfilm/drive.mjs', { plugins: [adapter] })
try {
  for (const id of ids) {
    const shot = shots.find((s) => s.id === id)
    if (!shot) throw Error(id)
    const count = shot.seconds * fps
    const length = mode === 'master' ? count : mode === 'proof' ? 5 : 9
    const indices = Array.from({ length }, (_, i) => Math.round((i * (count - 1)) / (length - 1)))
    const samples = mode === 'draft' ? 1 : shot.samples
    const size = mode === 'draft' ? { width: 768, height: 432 } : viewport
    const { page, errors, missing } = await studio.open(size, 1, shot.light)
    try {
      console.log(id)
      const start = Date.now()
      const assets = new Set()
      page.on('response', (response) => {
        const path = new URL(response.url()).pathname.slice(1)
        if (path.includes('/') && !path.endsWith('.js')) assets.add(path)
      })
      let next = 0
      await page.exposeFunction('save', async (i, b64) => {
        if (i !== indices[next++]) throw Error('Frame order')
        const file = id + '-' + String(i).padStart(3, '0') + (samples === 1 ? '.jpg' : '.png')
        await writeFile(join(out, file), Buffer.from(b64, 'base64'), { flag: 'wx' })
        if (next % 30 === 0 || next === length) console.log(id, next, (Date.now() - start) / 1000)
      })
      await page.goto('http://localhost/')
      const result = await page.evaluate(
        async ({ url, shot, indices, samples }) => (await import(url)).shoot(shot, indices, samples),
        { url: studio.url, shot, indices, samples },
      )
      if (errors.length || missing.length || next !== length)
        throw Error([...errors, ...missing].join('\n') || 'Incomplete')
      const inputs = {}
      for (const name of [...assets].sort()) {
        const file = files.find((f) => f.name === name)
        if (!file || (await sha(join(process.env.STROM_ASSETS, name))) !== file.sha256)
          throw Error('Asset ' + name)
        inputs[name] = file.sha256
      }
      if (!inputs['materials/' + (shot.light === 'day' ? 'sky' : 'sunset') + '.hdr']) throw Error('HDR')
      const tools = {}
      for (const name of ['drive.mjs', 'render.mjs', 'exposure.mjs', 'shots.mjs'])
        tools[name] = await sha('tools/stammfilm/' + name)
      const recipe = {
        source,
        tools,
        mode,
        shot,
        ...size,
        fps,
        frames: length,
        samples,
        quality: 'high',
        kit: result.kit,
        browser: studio.browser.version(),
        inputs,
        credits: [
          '© OpenStreetMap contributors (ODbL) https://www.openstreetmap.org/copyright',
          shot.route === 'havel'
            ? 'Geoportal Berlin (DGM1, DOP20, LoD2, öffentliche Beleuchtung, DL-DE Zero 2.0)'
            : 'Geobasis NRW und Landeshauptstadt Düsseldorf (DL-DE Zero 2.0)',
          'Poly Haven (CC0)',
        ],
        cameraFields: ['aheadM', 'rightM', 'upM', 'screenX', 'screenY', 'verticalFovDeg', 'aimHeightM'],
      }
      await writeFile(join(out, id + '.json'), JSON.stringify(recipe, null, 2) + '\n', { flag: 'wx' })
      console.log(result.stats, Object.keys(inputs).length)
    } finally {
      await page.close()
    }
  }
} finally {
  await studio.browser.close()
}
