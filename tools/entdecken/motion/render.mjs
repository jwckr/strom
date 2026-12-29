import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { renderStudio } from '../../rides/render-studio.mjs'
import { formats } from '../../../entdecken/frame.ts'
import { count, lead, takes } from './timeline.mjs'

const adapter = {
  name: 'strom-motion',
  enforce: 'pre',
  transform(code, id) {
    function inject(hook, value) {
      if (!code.includes(hook)) throw Error('Missing capture point: ' + hook)
      return code.replace(hook, value)
    }
    if (id.endsWith('/src/world/film/index.ts'))
      return inject(
        'quad.material = output',
        'window.inspectDepth(main.depthTexture)\n    quad.material = output',
      )
    if (id.endsWith('/src/world/lamplight.ts'))
      return inject('root: lit.mesh,', 'root: lit.mesh, ...own,')
    if (!id.endsWith('/src/world/renderer.ts')) return
    // Match upright pose in entdecken/rider.ts, including wheel speed.
    code = inject('const bend = speed > 0 ? bendAt(course, s) : 0', 'const bend = 0')
    const hook = 'lamps.update(p, grade, canvas.height)'
    return inject(
      hook,
      hook + '\n    window.compose(camera,bike,scene,renderer,sky,rider,lamps,contact)',
    )
  },
}
const out = process.env.OUT
const [mode, ...ids] = process.argv.slice(2)
if (
  !['survey', 'scout', 'render', 'render-wide', 'render-tall', 'lead'].includes(mode) ||
  !ids.length ||
  ids.some((id) => !takes.find((s) => s.id === id))
)
  throw Error('Expected survey|scout|render|lead and a scene id')
const survey = mode === 'survey'
// The approach ends with frame 0. That last image only proves the connection
// to the existing capture and never appears in the film.
const approach = mode === 'lead'
const first = approach ? -lead : 0
const last = approach ? 0 : count - 1
const draft = !approach && !mode.startsWith('render')
const selected = mode.startsWith('render-') ? [mode.slice(7)] : draft ? ['wide'] : Object.keys(formats)
const ranges = {
  grunewald: [
    [9700, 9910],
    [11100, 11300],
    [14320, 14490],
    [15420, 15590],
    [21990, 22160],
  ],
  messedamm: [
    [19440, 19640],
    [20100, 20480],
    [20580, 20820],
  ],
}
function stations(id) {
  return ranges[id].flatMap(([a, b]) => Array.from({ length: 1 + (b - a) / 10 }, (_, i) => a + i * 10))
}
const studio = await renderStudio('tools/entdecken/motion/drive.mjs', { plugins: [adapter] })
try {
  for (const id of ids) {
    const shot = takes.find((s) => s.id === id)
    for (const format of selected) {
      const name = id + '-' + format
      const dir = join(out, name)
      await mkdir(dir)
      const { width, height } = formats[format]
      const { page, errors, missing } = await studio.open(
        draft ? { width: 960, height: 400 } : { width, height },
        1,
        shot.light,
      )
      const frames = []
      try {
        await page.goto('http://localhost/')
        await page.evaluate(
          async ({ url, shot, format, first }) => (await import(url)).setup(shot, format, first),
          { url: studio.url, shot, format, first },
        )
        const points = survey ? stations(id) : null
        for (let i = first; i <= (points ? points.length - 1 : last); i++) {
          if (!survey && draft && i % 10 && i !== last) continue
          const { sample, plate, ...data } = await page.evaluate(
            (args) => window.capture(...args),
            [i, draft || i % (approach ? 5 : 30) === 0 || i === last, draft, points?.[i]],
          )
          if (errors.length || missing.length) throw Error([...errors, ...missing].join('\n'))
          const stem = String(points?.[i] ?? i - first).padStart(3, '0') + '.jpg'
          if (sample) await writeFile(join(dir, 'proof-' + stem), Buffer.from(sample, 'base64'))
          if (plate) await writeFile(join(dir, stem), Buffer.from(plate, 'base64'))
          frames.push({ i, station: points?.[i], ...data })
          if (i % 90 === 0) console.log(name, i, new Date().toISOString())
        }
        await writeFile(join(dir, 'capture.json'), JSON.stringify({ shot, format, frames }))
      } finally {
        await page.close()
      }
    }
  }
} finally {
  await studio.browser.close()
}
