import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { takes } from './timeline.mjs'
import { checkFilm, checkPlayback } from './check.mjs'
import { readClip } from './loop.mjs'

const [out, playback, ...runs] = process.argv.slice(2)
assert.equal(
  runs.length,
  2 * takes.length,
  'Supply wide and tall CAPTURE:APPROACH pairs for each scene in shot order',
)
const media = join(out, 'media')
const proofs = join(out, 'samples')
const report = join(out, 'evidence')
const files = await readdir(media)
assert.equal(files.length, 2 * takes.length)
const lights = {},
  tracks = {},
  results = {}
await mkdir(proofs)
const decoded = join(out, 'decoded')
await mkdir(decoded)
for (const name of await readdir(playback)) {
  if (name.endsWith('.jpg')) await copyFile(join(playback, name), join(decoded, name))
}
await mkdir(report)
await mkdir(join(out, 'posters'))
const review = JSON.parse(await readFile(join(playback, 'playback.json'), 'utf8'))
for (const name of ['gpu.jsonl', 'playback.json']) {
  await copyFile(join(playback, name), join(report, 'review-' + name))
}
for (const [i, shot] of takes.entries()) {
  for (const format of ['wide', 'tall']) {
    const name = shot.id + '-' + format
    const clip = await readClip(runs[2 * i + Number(format === 'tall')])
    assert.equal(clip.name, name)
    const { source, approach, maxDegrees, lights: frames } = clip
    await copyFile(join(source, '..', 'gpu.jsonl'), join(report, name + '-gpu.jsonl'))
    await copyFile(join(approach, '..', 'gpu.jsonl'), join(report, name + '-lead-gpu.jsonl'))
    const metrics = checkFilm(join(media, name + '.mp4'), format)
    checkPlayback(review[name])
    results[name] = { ...metrics, maxDegrees }
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-n',
      '-threads',
      '1',
      '-filter_threads',
      '1',
      '-i',
      join(media, name + '.mp4'),
      '-frames:v',
      '1',
      '-vf',
      'scale=in_color_matrix=bt709:out_color_matrix=bt601:flags=accurate_rnd+full_chroma_int',
      '-threads',
      '1',
      '-c:v',
      'libwebp',
      '-quality',
      '93',
      join(out, 'posters', name + '.webp'),
    ])
    console.log(name, results[name])
    if (format === 'wide') {
      tracks[shot.id] = frames
      lights[shot.id] = frames[0]
    } else {
      assert.deepEqual(frames, tracks[shot.id])
    }
    await copyFile(join(source, 'capture.json'), join(report, name + '.json'))
    await copyFile(join(approach, 'capture.json'), join(report, name + '-lead.json'))
    for (const frame of ['000', '150', '300', '449']) {
      await copyFile(join(source, 'proof-' + frame + '.jpg'), join(proofs, name + '-' + frame + '.jpg'))
    }
  }
}

await writeFile(join(out, 'lights.json'), JSON.stringify(lights))
await writeFile(join(out, 'motion-lights.json'), JSON.stringify(tracks))
await writeFile(join(report, 'summary.json'), JSON.stringify({ takes, results }, null, 2) + '\n')
await mkdir(join(out, 'motion'))
for (const name of await readdir(import.meta.dirname)) {
  if (/\.(mjs|sh|md)$/.test(name))
    await copyFile(join(import.meta.dirname, name), join(out, 'motion', name))
}
const hashes = []
for (const entry of (await readdir(out, { recursive: true, withFileTypes: true })).filter((e) =>
  e.isFile(),
)) {
  const path = join(entry.parentPath, entry.name)
  const hash = createHash('sha256')
    .update(await readFile(path))
    .digest('hex')
  hashes.push(hash + '  ' + relative(out, path))
}
await writeFile(join(out, 'SHA256SUMS'), hashes.sort().join('\n') + '\n', { flag: 'wx' })
