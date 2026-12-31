import { createField } from '../../src/paderborn/field'
import { createLevel, streetLights } from '../../src/paderborn/life'
import { streetLights as hillLights } from '../../src/grafenberg/road'
import { lippesee } from '../../src/lippesee'
import { streetLights as lakeLights } from '../../src/paderborn/lakeRoad'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as T from 'three'
import { vi } from 'vitest'
import { country } from '../../src/world/country'
import type { Circuit } from '../../src/world/course'
import { havel } from '../../src/world/havel'
import { kinds } from '../../src/world/lamplight'
import type { Stage } from '../../src/world/renderer'
import { urban } from '../../src/world/urban'
import type { Lamp } from './model'

vi.mock('../../src/trees/atlas', async (original) => ({
  ...(await original<typeof import('../../src/trees/atlas')>()),
  paintAtlas: () => new T.Texture(),
}))
vi.mock('../../src/grunewald/brushes', async (original) => ({
  ...(await original<typeof import('../../src/grunewald/brushes')>()),
  brush: () => ({}),
}))
vi.mock('../../src/grunewald/atlas', async (original) => ({
  ...(await original<typeof import('../../src/grunewald/atlas')>()),
  atlas: async () => new T.Texture(),
}))

// Only artwork is stubbed. The loaders place every lamp as in the app, on the
// surveyed relief with STROM_ASSETS and on the fallback terrain without it.
const assets = process.env.STROM_ASSETS
function load(course: Circuit): Promise<Stage[]> {
  vi.spyOn(T.TextureLoader.prototype, 'load').mockImplementation(() => new T.Texture<HTMLImageElement>())
  vi.spyOn(T.ImageLoader.prototype, 'loadAsync').mockResolvedValue({} as HTMLImageElement)
  const context = new Proxy(
    {},
    { get: (_, key) => (key === 'getImageData' ? () => ({ data: [] }) : () => {}) },
  )
  if (course.downtownRhine)
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) })
  vi.stubGlobal('Path2D', class {})
  vi.stubGlobal('createImageBitmap', async () => ({ width: 4096, height: 4096, close() {} }))
  vi.stubGlobal('fetch', async (path: string) =>
    assets
      ? new Response(new Uint8Array(await readFile(join(assets, path))))
      : new Response(null, { status: 404 }),
  )
  if (course.id === 'haxterberg')
    return Promise.resolve([streetLights(course, createLevel(course, createField(course)))])
  if (course.id === 'grafenberg') return Promise.resolve([hillLights(course)])
  if (course.id === 'seentour') return Promise.resolve([lakeLights(course), lippesee(course)])
  return course.id === 'havel' ? havel(course) : course.id === 'long' ? country(course) : urban(course)
}

/** All light sources of a course, placed by the loaders of the app. */
export async function lampsOf(course: Circuit) {
  const stages = await load(course)
  const list = (key: 'lamps' | 'lampPositions' | 'pendants', kind: Lamp['kind']): Lamp[] =>
    stages.flatMap((s) => s[key] ?? []).map(({ x, y, z }) => ({ x, y, z, kind }))
  const street = list('lamps', kinds.street)
  const pendants = list('pendants', kinds.pendant).filter((_, i) => i % 5 === 0)
  const high = list('lampPositions', kinds.high)
  for (const stage of stages) stage.dispose()
  return { street, pendants, high }
}
