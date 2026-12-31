import { useEffect, useReducer } from 'react'
import { localMap } from '../cartography/layers'
import type { Circuit } from '../world/course'

type Atlas = Circuit['atlas']
type Layer = ReturnType<typeof localMap>
const empty = localMap({ shared: [], near: [], overview: [] })
const maps: Partial<Record<Atlas, Promise<void>>> = {}
const ready: Partial<Record<Atlas, Layer>> = {}

const layers = {
  berlin: () => import('../cartography/berlin'),
  duesseldorf: () => import('../cartography'),
  paderborn: () => import('../cartography/paderborn'),
  grafenberg: () => import('../cartography/grafenberg'),
} satisfies Record<Atlas, () => Promise<{ cartography: Layer }>>

// Düsseldorf has separate west and east atlases in the same coordinate system.
// Never show stale tiles when switching between routes. Route, bridges and marker remain interactive during a slow or failed import.
export function useCartography(atlas: Atlas) {
  const [, refresh] = useReducer((n: number) => n + 1, 0)
  const data = ready[atlas]
  useEffect(() => {
    if (data) return
    let alive = true
    const load = () => {
      const job = (maps[atlas] ??= layers[atlas]()
        .then((module) => {
          ready[atlas] = module.cartography
        })
        .catch(() => {
          delete maps[atlas]
        }))
      void job.then(() => {
        if (alive && ready[atlas]) refresh()
      })
    }
    load()
    window.addEventListener('online', load)
    return () => {
      alive = false
      window.removeEventListener('online', load)
    }
  }, [atlas, data])
  return data ?? empty
}

export const berlinLabels: [string, number, number][] = [
  ['Grunewald', -1600, 370],
  ['Messe', 1500, -1420],
  ['Heerstraße', 669, -1987],
  ['Eichkamp', 965, -529],
  ['Schildhorn', -3732, -578],
  ['Teufelsberg', -480, -860],
  ['Grunewaldturm', -3617, 1314],
  ['Lindwerder', -3964, 2487],
  ['Wannsee', -6183, 7661],
  ['Pichelsdorf', -3464, -2333],
  ['Westend', 385, -2595],
  ['Schlachtensee', -2438, 5735],
  ['Nikolassee', -3521, 7094],
  ['Pichelsberg', -1939, -2273],
  ['Hundekehlesee', 595, 857],
  ['Grunewaldsee', 828, 2167],
  ['Teufelssee', -1114, -128],
  ['Große Steinlanke', -4406, 4252],
  ['Havelchaussee', -3030, 1860],
  ['Siedlung Heerstraße', 727, -1626],
  ['Krumme Lanke', -584, 5180],
  ['Gatow', -4744, 485],
  ['Stößensee', -2589, -2041],
  ['Postfenn', -1169, -1157],
]
