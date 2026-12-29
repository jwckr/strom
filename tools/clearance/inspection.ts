import { InstancedMesh, Mesh, type Object3D } from 'three'
import type { Circuit } from '../../src/world/course'
import { Path } from '../../src/world/path'
import { rideCamera } from '../../src/world/rideCamera'
import { passages } from './passages'
import { lateralRoom } from './room'

export const rider = { left: 0.85, right: 0.85, floor: 0.09, height: 2.2 }

type Hit = { name: string; metres: number[] }

function intervals({ name, metres }: Hit, spacing: number) {
  const runs: number[][] = []
  for (const m of metres) {
    const prev = runs.at(-1)
    if (!prev || m > prev[1] + spacing) runs.push([m, m])
    else prev[1] = m
  }
  return name + ' @ ' + runs.map(([a, b]) => (a === b ? a : a + '–' + b)).join(', ') + ' m'
}

function cameras(course: Circuit) {
  // Interpolate the eyes every two rider metres, sweep full edges including the seam.
  const n = Math.ceil(course.length / 2)
  const stations = Array.from({ length: n }, (_, i) => (i * course.length) / n)
  return (['side', 'wide', 'chase', 'cockpit'] as const).map((view) => {
    const path = new Path(stations.map((s) => rideCamera(course, s, view).eye))
    const lookup = new Map(stations.map((s, i) => [Math.round(path.distances[i]), Math.round(s)]))
    if (lookup.size !== n) throw new Error('Ambiguous camera station for ' + view)
    const inspect = passages(path, { left: 0.18, right: 0.18, floor: -0.18, height: 0.18 })
    let centre: ReturnType<typeof passages> | undefined
    return (root: Object3D, include: (mesh: Mesh) => boolean) => {
      const hits = inspect(root, include)
      if (!hits.length) return []
      // Separate a near miss of the camera from geometry on the eye path.
      centre ??= passages(path, { left: 0.001, right: 0.001, floor: -0.001, height: 0.001 })
      const describe = (hit: Hit) =>
        intervals({ ...hit, metres: hit.metres.map((m) => lookup.get(m)!) }, 2)
      return [
        ...hits.map((hit) => view + ' ±18 cm ' + describe(hit)),
        ...centre(root, include).map((hit) => view + ' ±1 mm ' + describe(hit)),
      ]
    }
  })
}

// Preserve the course metres and all changes of grade, including the closing edge.
// Recomputing distances from the new chords would shift hits further along the lap.
function ridingLine(course: Circuit) {
  const distances: number[] = []
  for (let i = 0; i < course.points.length; i++) {
    const from = course.distances[i]
    const length = course.distances[i + 1] - from
    const steps = Math.ceil(length / 0.5)
    for (let j = 0; j < steps; j++) distances.push(from + (j * length) / steps)
  }
  const points = distances.map((s) => course.ride(s, 3.8))
  distances.push(course.length)
  return { points, distances }
}

export function inspection(course: Circuit, measureOrbit = false) {
  const room = measureOrbit ? lateralRoom(course) : undefined
  const line = ridingLine(course)
  const inspect = passages(course, rider)
  const ridden = passages(line, rider)
  // A hillside can swallow the entire rider. Ground above helmet height
  // is a defect too. Bridge decks are checked separately at rider height.
  const ground = passages(course, { ...rider, height: 200 })
  const riddenGround = passages(line, { ...rider, height: 200 })
  // Upper bound from trees/material.ts at 30 m height and 1.16 horizontal
  // scale: 30 * 1.16² * (0.0026 * 1.42 + 0.0007) < 0.18 m. Allow vertical
  // flutter plus grade. This is an advisory bound, not a simultaneous pose.
  const gust = passages(course, { left: 1.03, right: 1.03, floor: 0.05, height: 2.24 })
  const wind: string[] = []
  const views = cameras(course)
  const body: string[] = []
  const camera: string[] = []
  const totals: Record<string, number> = {}
  function scan(
    root: Object3D,
    options: {
      include?: (mesh: Mesh) => boolean
      terrain?: boolean
      label?: string
      foliage?: boolean
    } = {},
  ) {
    const { include = () => true, terrain, label = root.name } = options
    // All static index prefixes and instances, even when culled at the start.
    let triangles = 0
    root.traverse((node) => {
      if (!(node instanceof Mesh) || !include(node)) return
      const n = node.geometry.index?.count ?? node.geometry.attributes.position.count
      triangles += (n / 3) * (node instanceof InstancedMesh ? node.count : 1)
    })
    if (!triangles) throw new Error('Empty geometry: ' + label)
    totals[label] = (totals[label] ?? 0) + triangles
    const prefix = root instanceof Mesh && root.name === label ? '' : label + ' / '
    const hits = (terrain ? ground : inspect)(root, include)
    if (room) room.observe(root, include, options.foliage)
    for (const hit of hits) body.push(prefix + intervals(hit, 5))
    for (const hit of (terrain ? riddenGround : ridden)(root, include))
      body.push(prefix + 'ride ' + intervals(hit, 1))
    if (options.foliage) for (const hit of gust(root, include)) wind.push(prefix + intervals(hit, 5))
    for (const view of views) for (const hit of view(root, include)) camera.push(prefix + hit)
  }
  return { scan, body, camera, wind, totals, room }
}
