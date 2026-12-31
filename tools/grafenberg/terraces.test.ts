import { writeFileSync } from 'node:fs'
import { it, vi } from 'vitest'
import { course, field } from '../../src/grafenberg/site.fixture'
import { distance } from '../../src/paderborn/vegetation/plan'

// Keep the generator independent of its own output.
vi.mock('../../src/grafenberg/terraces.json', () => ({ columns: [] }))
const target = process.env.STROM_TERRACES_OUT
it.skipIf(!target)('exports the original two-metre grid for the three strips', () => {
  const data = []
  const gap = distance(course, 30)
  for (const [x0, z0, x1, z1] of [
    [6120, -1940, 6440, -1830],
    [6320, -2060, 6490, -1960],
    [3860, -3820, 3970, -3640],
  ]) {
    for (let x = x0; x <= x1; x += 2)
      for (let z = z0; z <= z1; z += 2) data.push([x, z, field.ground(x, z), gap(x, z)])
  }
  writeFileSync(target!, JSON.stringify(data), { flag: 'wx' })
})
