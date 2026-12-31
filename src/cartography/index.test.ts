import { cartography as grafenberg } from './grafenberg'
import { cartography as paderborn } from './paderborn'
import { statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { cartography } from './index'
import { cartography as berlin } from './berlin'

// Intersect the actual SVG subpaths with a north-south line. This also lets us
// test evenodd fills and holes in Node without a DOM or a reference rendering.
function crossings(d: string, x: number) {
  const hits: number[] = []
  for (const part of d.split('M').slice(1)) {
    const [x0, z0, ...steps] = part.match(/-?\d+/g)!.map(Number)
    let px = x0
    let pz = z0
    function segment(qx: number, qz: number) {
      if ((px <= x && x < qx) || (qx <= x && x < px)) {
        hits.push(pz + ((x - px) * (qz - pz)) / (qx - px))
      }
      px = qx
      pz = qz
    }
    for (let i = 0; i < steps.length; i += 2) segment(px + steps[i], pz + steps[i + 1])
    if (part.endsWith('Z')) segment(x0, z0)
  }
  return hits
}

function filled(d: string, x: number, z: number) {
  return crossings(d, x).filter((hit) => hit > z).length % 2 === 1
}

const near = (x: number, z: number) => cartography(x - 800, z - 800, x + 800, z + 800, 'near')
const large = cartography(-12300, -16200, 3700, -200, 'overview')
const length = (paths: typeof large) => Object.values(paths).join('').length

describe('Berlin · Grunewald cartography', () => {
  for (const zoom of ['near', 'overview'] as const) {
    it('keeps the island of Lindwerder, Havel and the Messe separate at ' + zoom, () => {
      const { water, urban, woods, rail, major } = berlin(-7100, -5350, 5350, 9250, zoom)
      expect(filled(water, -3964, 2487)).toBe(false)
      expect(filled(woods, -3964, 2487)).toBe(true)
      expect(filled(water, -3900, 2620)).toBe(true)
      expect(filled(water, -4000, 1255)).toBe(true)
      expect(filled(woods, -2312, 650)).toBe(true)
      expect(filled(urban, 1273, -1254)).toBe(true)
      expect(rail).toContain('M')
      expect(major).toContain('M')
    })
  }
  it('limits detail to the view and never mixes local coordinate frames', () => {
    const tile = berlin(-4700, 1850, -3000, 3100, 'near')
    expect(filled(tile.water, -3900, 2620)).toBe(true)
    expect(length(tile)).toBeLessThan(length(berlin(-7100, -5350, 5350, 9250, 'near')) / 2)
    expect(length(berlin(10000, 10000, 11000, 11000, 'near'))).toBe(0)
    expect(berlin(-800, -800, 800, 800, 'near')).not.toEqual(near(0, 0))
    expect(statSync(new URL('./havel.json', import.meta.url)).size).toBeLessThan(400 * 1024)
  })
})

describe('Düsseldorf – Uerdingen cartography', () => {
  it('encodes complete integer pairs and closes every area in both datasets', () => {
    for (const detail of ['near', 'overview'] as const) {
      const map = cartography(-14000, -17500, 5000, 3500, detail)
      for (const [layer, d] of Object.entries(map)) {
        const area = ['parks', 'woods', 'water', 'urban'].includes(layer)
        const valid = d
          .split('M')
          .slice(1)
          .every((part) => {
            if (!/^-?\d+ -?\d+l-?\d+(?:[ -]\d+)+Z?$/.test(part)) return false
            const count = part.match(/-?\d+/g)!.length
            return count % 2 === 0 && count >= (area ? 6 : 4) && part.endsWith('Z') === area
          })
        expect(d.startsWith('M') && valid, layer).toBe(true)
      }
    }
  })

  it('places roads and rails on the bridge axes in course metres', () => {
    const bridges = [
      [near(-545, 855).major, -545, 855],
      [near(-158, -180).minor, -158, -180],
      [near(-158, -180).rail, -158, -180],
      [near(-682, -1951).major, -682, -1951],
      [large.major, -4480, -5323],
      [large.local, -7460, -12695],
      [large.major, -7750, -13306],
    ] as const
    for (const [d, x, z] of bridges) {
      expect(crossings(d, x).some((hit) => Math.abs(hit - z) < 20)).toBe(true)
    }
  })

  it('includes the harbour basins, omits the Rhine and preserves the Schwanenspiegel island', () => {
    const city = near(-400, 1300)
    expect(filled(city.water, -1100, 1450)).toBe(true)
    expect(filled(city.water, 250, 1285)).toBe(true)
    expect(filled(city.water, 268, 1285)).toBe(false)
    const island = cartography(267, 1284, 269, 1286, 'near')
    expect(crossings(island.water, 268).length).toBeGreaterThanOrEqual(4)
    expect(filled(near(0, 0).water, -110, 0)).toBe(false)
    for (const map of [near(-6250, -11700), large]) {
      expect(filled(map.water, -7000, -12300)).toBe(true)
      expect(filled(map.water, -5500, -11000)).toBe(true)
    }
    expect(filled(large.water, -7750, -13306)).toBe(false)
  })

  it('bounds path sizes and keeps local streets in the city overview', () => {
    const city = cartography(-3600, -3100, 1400, 1900, 'overview')
    expect(Object.values(city).every((d) => d.startsWith('M'))).toBe(true)
    expect(length(near(0, 0))).toBeLessThan(length(city))
    expect(length(large)).toBeLessThan(length(cartography(-12300, -16200, 3700, -200, 'near')) / 2)
    expect(statSync(new URL('./map.json', import.meta.url)).size).toBeLessThan(650 * 1024)
  })

  it('returns empty strings for empty, invalid or distant windows', () => {
    expect(length(cartography(-500, 0, 500, 0, 'near'))).toBe(0)
    expect(length(near(NaN, 0))).toBe(0)
    expect(length(near(20000, 0))).toBe(0)
  })
})

describe('Grafenberg cartography', () => {
  it.each(['near', 'overview'] as const)('keeps Zooteich, Düssel and Aaper Wald at %s scale', (zoom) => {
    const { water, woods } = grafenberg(-3500, -8800, 12000, 4900, zoom)
    expect(filled(water, 2411, -1312)).toBe(true) // Zooteich
    expect(filled(water, 3335, -1227)).toBe(true) // Nördliche Düssel
    expect(filled(woods, 4480, -3630)).toBe(true) // Aaper Wald
    expect(filled(water, 2131, -2217)).toBe(false) // Tower
  })
})

describe('Paderborn cartography', () => {
  it.each(['near', 'overview'] as const)(
    'keeps the lake shores and the island at Schloss Neuhaus at %s scale',
    (zoom) => {
      const { water } = paderborn(-7300, -6350, 5500, 10700, zoom)
      expect(filled(water, -1170, -1959)).toBe(true) // Fischteiche
      expect(filled(water, -1314, -1804)).toBe(true)
      expect(filled(water, -1293, -1852)).toBe(false) // Island
      expect(filled(water, -2695, -2468)).toBe(true) // Moat
      expect(filled(water, -2732, -2464)).toBe(false) // Schloss Neuhaus
      expect(filled(water, -3887, -3896)).toBe(true) // Open reach
      expect(filled(water, -5324, -3878)).toBe(false) // Lippesee island
    },
  )
})
