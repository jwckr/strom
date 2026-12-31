import { expect, it } from 'vitest'
import { parseIndex } from '../scripts/assets.mjs'
import { differences } from '../tools/welcome/check.mjs'
import { readFileSync } from 'node:fs'
import { circuits } from '../src/world/course'
import { previews, selection, loop, fps } from '../tools/welcome/routes.mjs'

it('covers every course and light once and ships a matched film and poster', () => {
  const files = (path) => parseIndex(readFileSync(path, 'utf8')).map(({ name }) => name)
  const pack = files('scripts/assets.sha256')
  expect(pack).toContain('paderborn/stadt.bin')
  expect(pack).toContain('paderborn/seentour.bin')
  expect(pack).toContain('grafenberg/ufer.bin')
  expect(pack).toContain('scenes/auftakt.mp4')
  expect(pack).toContain('scenes/auftakt.webp')
  const ids = Object.keys(circuits).flatMap((route) =>
    ['day', 'sunset', 'dusk'].map((light) => route + '-' + light),
  )
  expect(previews.map((shot) => shot.id).sort()).toEqual(ids.sort())
  for (const { id, route, from, frames, light } of previews) {
    expect(pack).toContain('scenes/' + id + '.jpg')
    expect(pack).toContain('scenes/' + id + '.mp4')
    if (route === 'haxterberg' || route === 'seentour' || route === 'grafenberg')
      expect(pack).toContain('scenes/' + id + '.webp')
    expect(from).toBeGreaterThanOrEqual(0)
    expect(from).toBeLessThan(circuits[route].length)
    expect(loop(frames).count / fps).toEqual(light === 'day' ? 15.2 : 13.2)
  }
})

it('only renders explicitly requested previews and never treats arbitrary input as a path', () => {
  expect(selection(['--all'])).toEqual(previews)
  expect(selection(['havel-dusk', 'city-sunset', 'havel-dusk']).map((c) => c.id)).toEqual([
    'havel-dusk',
    'city-sunset',
  ])
  expect(() => selection([])).toThrow()
  expect(() => selection(['--all', 'havel-day'])).toThrow()
  expect(() => selection(['../city-day'])).toThrow()
})

it('distinguishes a visible film cut from a bad loop seam or a mismatched poster', () => {
  const film = Uint8Array.of(10, 11, 12, 13, 12, 13, 20, 21, 19, 20)
  expect(differences(film, Uint8Array.of(14, 15))).toMatchObject({
    frames: 5,
    poster: 4,
    peakFrame: 3,
    max: 8,
    loop: 9,
    duplicates: 1,
  })
  expect(() => differences(film.subarray(1), Uint8Array.of(1, 2))).toThrow()
  expect(() => differences(film, new Uint8Array())).toThrow()
})
