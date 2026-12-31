import type { Profile } from '../training/profile'
import type { RouteId } from '../world/course'
import { postcard } from './postcard'

type Light = Profile['light']

export type Still = { file: string; x: number; y: number; zoom: number }
export const still = (file: string, x: number, y: number, zoom: number): Still => ({ file, x, y, zoom })
/** Rendered views from the asset package. x and y are the rider's place in the picture. */
export const stills: Record<RouteId, Record<Profile['light'], Still>> = {
  city: {
    day: still('burg-tag', 0.537, 0.72, 1.2),
    sunset: still('burg-abend', 0.479, 0.72, 1.2),
    dusk: still('spurt', 0.48, 0.57, 1.12),
  },
  long: {
    day: still('kaiserswerth', 0.4, 0.5, 1.15),
    sunset: still('ilverich', 0.46, 0.54, 1.25),
    dusk: still('uerdingen-nacht', 0.52, 0.57, 1.7),
  },
  north: {
    day: still('hafen', 0.537, 0.68, 1.2),
    sunset: still('heuss', 0.53, 0.555, 1.8),
    dusk: still('ausklang', 0.62, 0.5, 1.1),
  },
  haxterberg: {
    day: still('haxterberg-day', 0.707, 0.493, 1.075),
    sunset: still('haxterberg-sunset', 0.707, 0.493, 1.075),
    dusk: still('haxterberg-dusk', 0.707, 0.493, 1.075),
  },
  grafenberg: {
    day: still('grafenberg-day', 0.707, 0.493, 1.075),
    sunset: still('grafenberg-sunset', 0.707, 0.493, 1.075),
    dusk: still('grafenberg-dusk', 0.707, 0.493, 1.075),
  },
  seentour: {
    day: still('seentour-day', 0.701, 0.452, 1.075),
    sunset: still('seentour-sunset', 0.701, 0.452, 1.075),
    dusk: still('seentour-dusk', 0.707, 0.651, 1.075),
  },
  havel: {
    day: still('grunewaldturm', 0.52, 0.7, 1.2),
    sunset: still('steinlanke', 0.537, 0.555, 1.6),
    dusk: still('heerstrasse', 0.495, 0.72, 1.25),
  },
}
const reportLight = {
  city: 'sunset',
  long: 'day',
  north: 'sunset',
  haxterberg: 'sunset',
  grafenberg: 'sunset',
  seentour: 'sunset',
  havel: 'sunset',
} as const

export function sceneLibrary(absent: readonly string[]) {
  const missing = new Set(absent)
  const url = (file: string) => (missing.has(file) ? undefined : '/scenes/' + file)
  const photo = (id: RouteId, light: Light) => url(stills[id][light].file + '.webp')
  const cover = (id: RouteId, light: Light) => url(id + '-' + light + '.jpg')
  const picture = (id: RouteId, light: Light) =>
    photo(id, light) ?? cover(id, light) ?? postcard(id, light)
  return {
    intro: url('auftakt.mp4'),
    introPoster: url('auftakt.webp'),
    film: (id: RouteId, light: Light) => url(id + '-' + light + '.mp4'),
    photo,
    cover,
    picture,
    report: (id: RouteId) => picture(id, reportLight[id]),
  }
}

export const scenes = sceneLibrary(import.meta.env.STROM_MISSING_SCENES ?? [])
