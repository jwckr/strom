import { expect, it } from 'vitest'
import { sceneLibrary, stills } from './routeMedia'
import type { RouteId } from '../world/course'

const ids = Object.keys(stills) as RouteId[]
const lights = ['day', 'sunset', 'dusk'] as const
const posters = ids.flatMap((id) =>
  lights.flatMap((light) => [
    id + '-' + light + '.jpg',
    stills[id][light].file + '.webp',
    id + '-' + light + '.mp4',
  ]),
)

it('uses the film and its first frame, preserving the original stills in reports', () => {
  const full = sceneLibrary([])
  expect(full.intro).toBe('/scenes/auftakt.mp4')
  expect(full.introPoster).toBe('/scenes/auftakt.webp')
  for (const id of ids) {
    for (const light of lights) {
      expect(full.cover(id, light)).toBe('/scenes/' + id + '-' + light + '.jpg')
      expect(full.film(id, light)).toBe('/scenes/' + id + '-' + light + '.mp4')
      expect(full.picture(id, light)).toBe('/scenes/' + stills[id][light].file + '.webp')
    }
  }
  expect(full.report('city')).toBe('/scenes/burg-abend.webp')
  expect(full.report('haxterberg')).toBe('/scenes/haxterberg-sunset.webp')
})

it('only skips absent media on a partially upgraded installation', () => {
  const partial = sceneLibrary([
    'haxterberg-day.mp4',
    'haxterberg-day.jpg',
    'haxterberg-sunset.webp',
    'auftakt.webp',
  ])
  expect(partial.introPoster).toBeUndefined()
  expect(partial.film('havel', 'day')).toBe('/scenes/havel-day.mp4')
  expect(partial.film('haxterberg', 'day')).toBeUndefined()
  expect(partial.film('haxterberg', 'dusk')).toBe('/scenes/haxterberg-dusk.mp4')
  expect(partial.picture('haxterberg', 'day')).toBe('/scenes/haxterberg-day.webp')
  expect(partial.report('haxterberg')).toBe('/scenes/haxterberg-sunset.jpg')
})

it('provides a distinct local illustration for every route and light in a bare checkout', () => {
  const bare = sceneLibrary(['auftakt.mp4', 'auftakt.webp', ...posters])
  const pictures = new Set<string>()
  expect(bare.intro).toBeUndefined()
  for (const id of ids) {
    for (const light of lights) {
      expect(bare.film(id, light)).toBeUndefined()
      const picture = bare.picture(id, light)
      expect(picture).toMatch(/^data:image\/svg\+xml,/)
      expect(decodeURIComponent(picture)).not.toMatch(/NaN|undefined|Infinity|<image|<script/)
      pictures.add(picture)
    }
    expect(pictures.has(bare.report(id))).toBe(true)
  }
  expect(pictures.size).toBe(ids.length * lights.length)
})
