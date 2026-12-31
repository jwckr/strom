import { Vector3 } from 'three'
import type { Ground } from '../../src/cycling-life/traffic'
import { walkers } from '../../src/grafenberg/people'
import { layout } from '../../src/north-walks/layout'
import { tailor } from '../../src/promenade-people/model'
import { createMotion, groupSpeeds, type Pedestrian } from '../../src/promenade-people/motion'
import { createRig } from '../../src/promenade-people/rig'
import { dress } from '../../src/promenade-people/wardrobe'
import { cast } from '../../src/supporters/groups'
import type { Circuit } from '../../src/world/course'
import type { XYZ } from '../../src/world/path'
import { createQuay } from '../../src/world/quay'
import type { Sweep } from './sweep'

const radius = 1.05

// Check the budget on the animated near models, including bags, shoes and
// cups. Yaw does not affect a radius. The path sweep below uses the whole
// budget everywhere, including between samples and during both pivots.
function reach(people: Pedestrian[]) {
  const outfits = people.map(dress)
  const speeds = groupSpeeds(
    people,
    outfits.map((o) => o.speed),
  )
  const models = [0, 1, 2, 3].map((style) => tailor(2, style))
  const pose = createRig(),
    v = new Vector3(),
    other = new Vector3()
  let max = 0,
    top = 0
  try {
    for (const [i, p] of people.entries()) {
      const look = outfits[i]
      const geometry = models[look.style]
      const points = geometry.attributes.position,
        joints = geometry.attributes.figureJoints
      const sample = createMotion(p, speeds[i])
      const trip = sample(0).trip
      const times = [0, 1.3, 3.1]
      if (trip) {
        const end = trip.duration
        times.push(end, end + 0.57, end + 1.14, 2 * end + 1.71)
        for (let j = 0; j < 8; j++) times.push(end / 2 + (j * look.stride) / (8 * trip.speed))
      }
      for (const t of times) {
        const matrices = pose(look, sample(t), t)
        for (let k = 0; k < points.count; k++) {
          const m = matrices[joints.getX(k)]
          if (!m.elements[15]) continue
          v.fromBufferAttribute(points, k).applyMatrix4(m)
          const mix = joints.getZ(k)
          if (mix)
            v.lerp(other.fromBufferAttribute(points, k).applyMatrix4(matrices[joints.getY(k)]), mix)
          max = Math.max(max, (v.x * look.width) ** 2 + (v.z * look.height) ** 2)
          top = Math.max(top, v.y * look.height)
        }
      }
    }
  } finally {
    for (const g of models) g.dispose()
  }
  return { reach: Math.sqrt(max), top }
}

export function people(course: Circuit, ground: Ground, test: Sweep) {
  const quay = course.downtownRhine ? createQuay(course) : undefined
  const visitors =
    course.id === 'grafenberg'
      ? walkers(ground)
      : (quay?.people ?? layout(course.geography, ground).people)
  const counts = { walk: 0, run: 0, sit: 0, stand: 0, fans: 0, waiting: 0 }
  try {
    for (const [index, person] of visitors.entries()) {
      counts[person.action]++
      let previous: XYZ = person
      for (const point of person.path?.length ? person.path : [person]) {
        test.walk(person.action + ' ' + index, previous, point, radius, 2.2)
        previous = point
      }
    }
    if (course.id === 'long') {
      // Prop radii checked on posed vertices in supporters/index.test.ts.
      for (const [index, fan] of cast(course.points).entries()) {
        counts.fans++
        if (fan.start.action === 'stand') counts.waiting++
        const a = fan.start,
          b = fan.end
        test.walk(
          'Fan ' + index,
          { ...a, y: ground(a.x, a.z) },
          { ...b, y: ground(b.x, b.z) },
          fan.kit === 'classic' ? 1.86 : 0.92,
          3.2,
        )
      }
    }
    return { counts, radius, ...reach(visitors) }
  } finally {
    quay?.dispose()
  }
}
