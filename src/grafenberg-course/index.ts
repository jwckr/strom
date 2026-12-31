import { Path, type XYZ } from '../world/path'
import ponds from '../grafenberg/ponds.json' with { type: 'json' }
import survey from './route.json' with { type: 'json' }

// The JSON stores one absolute position followed by millimetre increments.
// Sum integers first, including the vertical component on long gradients.
let x = 0,
  z = 0,
  y = 0
export const route = survey.deltas.map(([east, south, rise]) => {
  x += east
  z += south
  y += rise
  return { x: x / 1000, z: z / 1000, y: y / 1000 }
})
const path = new Path(route)

export const segments = [
  { name: 'ARAG-Tower', index: 0 },
  { name: 'Hansaplatz', index: 169 },
  { name: 'Zoopark', index: 341 },
  { name: 'Graf-Recke-Straße', index: 503 },
  { name: 'Nördliche Düssel', index: 813 },
  { name: 'Staufenplatz', index: 977 },
  { name: 'Ernst-Poensgen-Allee', index: 1183 },
  { name: 'Fahneburgstraße', index: 1334 },
  { name: 'Rennbahnstraße', index: 1595 },
  { name: 'Galopprennbahn', index: 1672 },
  { name: 'Wildpark', index: 1852 },
  { name: 'Benderstraße', index: 2107 },
  { name: 'Gerresheim', index: 2428 },
  { name: 'Gerricusplatz', index: 2461 },
  { name: 'Pillebach', index: 2514 },
  { name: 'Gräulinger Straße', index: 2582 },
  { name: 'Bergische Landstraße', index: 2820 },
  { name: 'Knittkuhler Straße', index: 3518 },
  { name: 'Knittkuhl', index: 3800 },
  { name: 'Grütersaaper Weg', index: 3958 },
  { name: 'Wolfsaap', index: 4153 },
  { name: 'Dachsbergweg', index: 4482 },
  { name: 'Rather Waldstadion', index: 4975 },
  { name: 'Boskampweg', index: 5071 },
  { name: 'Mörsenbroicher Weg', index: 5386 },
]
export const landmarks = segments.map(({ name, index }) => ({ name, point: route[index] }))

// Descriptive crossing names. There is no continuous Rhine axis in this circuit.
const names = ['Innere Nördliche Düssel', 'Nördliche Düssel', 'Pillebach am Toni-Kryn-Weg']
export const spans = survey.decks.map(([a, b], i) => ({
  name: names[i],
  from: path.distances[a],
  to: path.distances[b],
}))
export const bridges = survey.decks.map(([a, b], i) => ({
  name: names[i],
  points: route.slice(a, b + 1),
  pylons: [] as XYZ[],
}))
export const eastBank: XYZ[] = []
export const westBank: XYZ[] = []
export const basins = ponds.water.flatMap(({ rings, level }) =>
  rings.map((coords) => {
    const bank: XYZ[] = []
    for (let i = 0; i < coords.length; i += 2)
      bank.push({ x: coords[i] / 10, y: level / 10, z: coords[i + 1] / 10 })
    return bank
  }),
)

const surfaces = survey.surfaces
  .map(([index, kind]) => ({
    from: path.distances[index],
    kind: (['asphalt', 'paving', 'gravel'] as const)[kind],
  }))
  .reverse()
export const surfaceAt = (station: number) => surfaces.find(({ from }) => from <= station)!.kind
