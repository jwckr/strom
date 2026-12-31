import { walkSections } from './trackClearance'
import { createPeople, type Pedestrian } from '../promenade-people'
import { Path } from '../world/path'
import type { Field } from './field'
import { walks as paths, waiting } from './streets.json'
import { benches, walks } from './sites.json'

/** One person per measured path. A path stays in its own clearance envelope
 * through both turns. A seated figure uses the same local axis as the bench. */
export function walkers(ground: Field['ground']): Pedestrian[] {
  const people = [...walks, ...paths].map((row, index): Pedestrian => {
    const nodes = []
    for (let i = 0; i < row.length; i += 2) nodes.push({ x: row[i] / 10, z: row[i + 1] / 10, y: 0 })
    const path = walkSections(new Path(nodes, false)).map(({ x, z }) => ({
      x,
      z,
      y: ground(x, z) + 0.054,
    }))
    // Grading the shoulder and cutting channels into the final terrain can
    // leave a short steep bank on an otherwise level surveyed walk.
    let start = 0,
      end = 0,
      first = 0
    for (let i = 1; i < path.length; i++) {
      if (Math.abs(path[i].y - path[i - 1].y) > 0.18) first = i
      if (i - first > end - start) {
        start = first
        end = i
      }
    }
    return {
      ...path[start],
      heading: 0,
      action: index % 5 === 1 ? 'run' : 'walk',
      path: path.slice(start + 1, end + 1),
    }
  })
  for (const [index, [a, b, heading]] of benches.entries()) {
    if (index % 3) continue
    const x = a / 10,
      z = b / 10
    people.push({ x, z, y: ground(x, z) + 0.045, heading, action: 'sit' })
  }
  for (const [a, b, heading] of waiting) {
    const x = a / 10,
      z = b / 10
    people.push({ x, z, heading, y: ground(x, z) + 0.05, action: 'stand' })
  }
  return people
}

export function townspeople(ground: Field['ground']) {
  const people = createPeople(walkers(ground))
  people.root.name = 'Grafenberg · Spaziergänger'
  return people
}
