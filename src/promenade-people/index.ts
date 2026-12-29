import { contacts } from '../supporters/contact'
import { Group, type Object3D } from 'three'
import { createBatches, capacity } from './batches'
import { createMotion, groupSpeeds, type Pedestrian } from './motion'
import { createRig } from './rig'
import { dress } from './wardrobe'
import type { Face } from '../portraits'

export type { Pedestrian } from './motion'

const range = 160

// Motion is a pure function of world time. Outside the padded path envelope
// an actor can skip all route sampling and still reappear in the right place.
function envelope(person: Pedestrian) {
  let left = person.x,
    right = person.x,
    near = person.z,
    far = person.z
  for (const p of person.path ?? []) {
    left = Math.min(left, p.x)
    right = Math.max(right, p.x)
    near = Math.min(near, p.z)
    far = Math.max(far, p.z)
  }
  return { left: left - range, right: right + range, near: near - range, far: far + range }
}

export function createPeople(
  people: Pedestrian[],
  faces?: Face[],
): {
  root: Group
  warmup(): Object3D[]
  update(x: number, z: number, timeSeconds: number): void
  dispose(): void
} {
  const root = new Group()
  root.name = 'Rheinwerft · Spaziergänger'
  const batches = createBatches(faces)
  // Sample the tangent plane at each pedestrian, including the elevated
  // treads at Burgplatz. No city terrain or raycasts are needed.
  let floor = 0,
    dx = 0,
    dz = 0
  const shade = contacts((x, z) => floor + x * dx + z * dz, capacity)
  shade.mesh.name = 'Rheinwerft · Bodenkontakt'
  shade.mesh.visible = false
  root.add(...batches.meshes, shade.mesh)
  let disposed = false
  const pose = createRig()
  const outfits = people.map(dress)
  const speeds = groupSpeeds(
    people,
    outfits.map((outfit) => outfit.speed),
  )
  const actors = people.map((person, index) => {
    const sample = createMotion(person, speeds[index])
    return { outfit: outfits[index], sample, state: sample(0), distance: 0, ...envelope(person) }
  })
  const visible: typeof actors = []

  function update(x: number, z: number, timeSeconds: number) {
    if (disposed) return
    visible.length = 0
    for (const actor of actors) {
      if (x < actor.left || x > actor.right || z < actor.near || z > actor.far) continue
      actor.state = actor.sample(timeSeconds)
      const state = actor.state
      actor.distance = (state.x - x) ** 2 + (state.z - z) ** 2
      if (actor.distance <= range ** 2) visible.push(actor)
    }
    visible.sort((a, b) => a.distance - b.distance)
    batches.reset()
    let close = 0
    let medium = 0
    for (let i = 0; i < Math.min(capacity, visible.length); i++) {
      const { state, distance, outfit } = visible[i]
      // The near cap bounds skinning and the optional eight portrait instances.
      let group = distance > 40 ** 2 ? 6 : 5
      if (distance <= 20 ** 2 && close < 8) {
        group = outfit.style
        close++
      } else if (distance <= 40 ** 2 && medium < 15) {
        group = 4
        medium++
      }
      const joints = pose(outfit, state, timeSeconds)
      batches.add(i, group, state, outfit, joints, timeSeconds)
      if (distance < 28 ** 2) {
        // The slope belongs to the route and does not turn with the body.
        const heading = state.trip?.heading ?? state.heading
        dx = -state.slope * Math.sin(heading)
        dz = -state.slope * Math.cos(heading)
        floor = state.y - state.x * dx - state.z * dz
        shade.add(state, outfit, joints, distance)
      }
    }
    batches.finish()
    shade.finish()
  }

  return {
    root,
    warmup: () => [...batches.meshes, shade.mesh],
    update,
    dispose() {
      if (disposed) return
      disposed = true
      root.removeFromParent()
      root.clear()
      batches.dispose()
      shade.dispose()
    },
  }
}
