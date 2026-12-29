import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { checkPlayback } from './check.mjs'
import { readClip } from './loop.mjs'
import { renderStudio } from '../../rides/render-studio.mjs'

const [directory, ...runs] = process.argv.slice(2)
const studio = await renderStudio('tools/entdecken/motion/replay.mjs')
const report = {}
try {
  for (const run of runs) {
    const { name, format, lights } = await readClip(run)
    const viewport = format === 'wide' ? { width: 1152, height: 480 } : { width: 720, height: 720 }
    const { page, errors, missing } = await studio.open(viewport)
    try {
      await page.goto('http://localhost/')
      await page.evaluate(() => {
        const input = document.createElement('input')
        input.type = 'file'
        document.body.append(input)
      })
      await page.locator('input').setInputFiles(join(directory, name + '.mp4'))
      const { samples, ...stats } = await page.evaluate(
        async ({ url, track }) => (await import(url)).play(track),
        { url: studio.url, track: lights },
      )
      if (errors.length || missing.length) throw Error([...errors, ...missing].join('\n'))
      console.log(name, stats)
      if (stats.duration !== 15 || stats.last < 445 || samples.length !== 8)
        throw Error('Incomplete playback')
      report[name] = stats
      for (const { i, jpeg } of samples)
        await writeFile(
          join(process.env.OUT, name + '-' + String(i).padStart(3, '0') + '.jpg'),
          Buffer.from(jpeg, 'base64'),
        )
    } finally {
      await page.close()
    }
  }
  await writeFile(join(process.env.OUT, 'playback.json'), JSON.stringify(report, null, 2))
  for (const [name, stats] of Object.entries(report)) {
    try {
      checkPlayback(stats)
    } catch (error) {
      throw new Error(name + ': ' + error.message, { cause: error })
    }
  }
} finally {
  await studio.browser.close()
}
