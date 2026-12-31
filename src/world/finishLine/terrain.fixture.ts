import { water } from '../../paderborn/lakes.json'
import { createField as createLakeField } from '../../paderborn/lakeField'
import lakes from '../../paderborn/lake-relief.json'
import { createField } from '../../paderborn/field'
import { createField as createHillField } from '../../grafenberg/field'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { vi } from 'vitest'
import { groundSampler as longSampler } from '../../fernrelief/field'
import { prepare } from '../../fernrelief/refine'
import { sections } from '../../havel-course'
import { fallback } from '../../havel-terrain/fallback'
import { load, sampler } from '../../havel-terrain/field'
import { fitRoad } from '../../havel-terrain/road'
import { groundSampler, loadField } from '../../terrain/field'
import { north, rhine } from '../../terrain/grid'
import { levelPromenade } from '../../terrain/promenade'
import { cutTerrace, onTerrace } from '../../golzheim/terrace'
import type { Circuit } from '../course'
import { relief } from '../fallback/relief'
import type { Ground } from './placement'

const assets = process.env.STROM_ASSETS ?? 'public'
const files = {
  city: ['terrain/rhine.bin'],
  north: ['terrain/north.bin'],
  long: ['0', '1', '2', '3', 'detail'].map((name) => `fernrelief/${name}.bin`),
  seentour: [],
  haxterberg: [], // Survey is included in the application.
  grafenberg: [], // Survey is included in the application.
  havel: ['havel-terrain/grunewald-v1.bin'],
}

// Same path and ground, different walls. Both models must leave the finish clear.
export function finishSurveys(course: Circuit) {
  return course.id === 'grafenberg' || course.id === 'seentour'
    ? [course.id, course.id + '-offline']
    : [course.id]
}

export const surveyed = (course: Circuit) => files[course.id].every((f) => existsSync(join(assets, f)))

/** The height sampler of the app without meshes and textures. Damaged data throws and never falls back. */
export async function terrain(course: Circuit, kind: 'DGM1' | 'Rückfall'): Promise<Ground> {
  if (course.id === 'seentour') return createLakeField(course, lakes, water).ground
  if (course.id === 'haxterberg') return createField(course).ground
  if (course.id === 'grafenberg') return createHillField(course).ground
  const { signal } = new AbortController()
  const route = {
    points: course.points,
    distances: course.distances,
    sections,
    spans: course.geography.spans,
  }
  if (kind === 'Rückfall') {
    if (course.id !== 'havel') return relief(course).ground
    const field = fallback(route)
    fitRoad(field, route)
    return sampler(field)
  }
  vi.stubGlobal(
    'fetch',
    async (path: string) => new Response(new Uint8Array(await readFile(join(assets, path)))),
  )
  try {
    if (course.id === 'long') return longSampler(await prepare([...course.points], signal))
    if (course.id === 'havel') {
      const field = await load(signal)
      fitRoad(field, route)
      return sampler(field)
    }
    const grid = course.id === 'north' ? north : rhine
    const { heights } = await loadField(grid, signal)
    levelPromenade(heights, grid, course.geography.route)
    cutTerrace(heights, grid, course.geography.route)
    return onTerrace(groundSampler(heights, grid), course.geography.route)
  } finally {
    vi.unstubAllGlobals()
  }
}
