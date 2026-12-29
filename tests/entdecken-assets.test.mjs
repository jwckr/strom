import { describe, it, expect } from 'vitest'
import { readFile } from 'node:fs/promises'
import { filmIndex } from '../tools/entdecken/build.mjs'
import { parseIndex } from '../scripts/assets.mjs'
const contents = await readFile(new URL('../tools/entdecken/film.sha256', import.meta.url), 'utf8')
const base = await readFile(new URL('../scripts/assets.sha256', import.meta.url), 'utf8')
const anchor = contents.split('\n')[0]
describe('standalone city film edition', () => {
  it('keeps eight moving plates and their posters separate from the app download', () => {
    const media = filmIndex(contents)
    expect(media).toHaveLength(36)
    expect(media.filter((row) => row.name.endsWith('.mp4'))).toHaveLength(14)
    expect(media.filter((row) => /-(wide|tall)\.webp$/.test(row.name))).toHaveLength(8)
    expect(media.filter((row) => /studio-.*-en\.webp$/.test(row.name))).toHaveLength(3)
    const shipped = parseIndex(base).filter((row) => row.name.startsWith('panorama/'))
    expect(shipped).toHaveLength(10)
    expect(shipped.every((row) => media.some((r) => row.name === 'panorama/' + r.name))).toBe(true)
  })
  it.each([
    '../strom.mp4',
    'Sonne.mp4',
    '../panorama/rider.webp',
    'strecke-city.mp4.old',
    'private-wide.mp4',
    'fahrt.json',
    'studio-trikot-us.webp',
    'file:///strom.mp4',
  ])('rejects unknown asset %s', (name) => {
    expect(() => filmIndex(contents.replace(anchor, anchor.slice(0, 66) + name))).toThrow()
  })
  it('requires all unique names with SHA256 digests', () => {
    expect(() => filmIndex(contents.slice(anchor.length + 1))).toThrow()
    expect(() => filmIndex(contents + anchor)).toThrow()
    expect(() => filmIndex('!' + contents.slice(1))).toThrow()
    expect(() => filmIndex(contents.replace('fahrt.mp4', 'strom.mp4'))).toThrow()
  })
})
