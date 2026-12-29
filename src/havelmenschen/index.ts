import { DoubleSide, Group, Matrix4, MeshStandardMaterial, Vector3 } from 'three'
import type { Face } from '../portraits'
import { capacity, createBatches } from '../promenade-people/batches'
import { bone, cap, createRig, hair, neck, tail } from '../promenade-people/rig'
import { hound } from '../rheinpark/hound'
import { contacts } from '../supporters/contact'
import type { Circuit } from '../world/course'
import type { Stage } from '../world/renderer'
import { footing } from './footing'
import { planHavelPeople } from './plan'
import { portraitRange, range, walks } from './walks'

export { planHavelPeople, groundExclusions, treeExclusions, type Visitor } from './plan'

type Actor = ReturnType<typeof walks>[number]['actors'][number]

// A quick glance at a partner during a conversation. Turn the head around
// the rig's neck in posed space so glasses, visor and hair stay attached.
function attention() {
  const centre = new Vector3()
  const turn = new Matrix4(),
    back = new Matrix4()
  const parts = [bone.head, bone.glasses, cap, hair, tail]
  return (a: Actor, other: Actor | undefined, joints: Matrix4[], time: number) => {
    const { state, look, person } = a
    const interest = Math.sin(time * 0.84 + look.phase * 6.28)
    let yaw = 0,
      pitch = 0
    if (person.role === 'hound') pitch = -0.25 - interest * 0.24
    else if (person.role === 'map') pitch = -0.12 + interest * 0.1
    else if (other && !look.phone && person.role !== 'watch') {
      const dx = other.state.x - state.x,
        dz = other.state.z - state.z
      const side = Math.cos(state.heading) * dx - Math.sin(state.heading) * dz
      const angle = look.running ? 0.28 : 0.54
      yaw = -angle * Math.tanh(side * 2) * Math.max(0, interest) ** 2
    }
    if (!yaw && !pitch) return
    centre.set(0, neck, -0.033).applyMatrix4(joints[bone.head])
    if (pitch) turn.makeRotationX(pitch)
    else turn.makeRotationY(yaw)
    back.makeTranslation(-centre.x, -centre.y, -centre.z)
    turn.setPosition(centre).multiply(back)
    for (const joint of parts) joints[joint].premultiply(turn)
  }
}

export function createHavelPeople(
  course: Circuit,
  ground: (x: number, z: number) => number,
  faces?: Face[],
): Stage {
  const root = new Group()
  root.name = 'Havelrunde · Spaziergänge'
  const { people, dogs } = planHavelPeople(course, ground)
  const groups = walks(people)
  const batches = createBatches(faces)
  const pose = createRig()
  const look = attention()
  const feet = footing(ground)
  const shade = contacts(feet.floor, capacity)
  shade.mesh.name = 'Havelrunde · Bodenkontakt'
  root.add(...batches.meshes, shade.mesh)
  const coat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.94, side: DoubleSide })
  coat.userData.roadLight = 'figure'
  const hounds = dogs.map((site) => {
    const dog = hound(site, [], coat)
    dog.mesh.name = 'Krone · Schnüffelpause'
    dog.mesh.position.copy(site)
    dog.mesh.rotation.y = site.heading
    dog.mesh.receiveShadow = true
    root.add(dog.mesh)
    return dog
  })
  let disposed = false
  function update(x: number, z: number, seconds: number) {
    if (disposed) return
    let row = 0
    batches.reset()
    for (const g of groups) {
      if (x < g.left - range || x > g.right + range || z < g.top - range || z > g.bottom + range)
        continue
      for (const a of g.actors) {
        const p = a.sample(seconds)
        a.distanceSq = (p.x - x) ** 2 + (p.z - z) ** 2
      }
      for (const a of g.actors) {
        const { state, look: outfit, distanceSq: d } = a
        if (d > range ** 2) continue
        const batch = d <= portraitRange ** 2 ? outfit.style : d <= 40 ** 2 ? 4 : d <= 62 ** 2 ? 5 : 6
        const joints = pose(outfit, state, seconds)
        if (d < 40 ** 2) look(a, g.actors[a === g.actors[0] ? 1 : 0], joints, seconds)
        if (d < 28 ** 2) {
          feet.place(state, outfit, joints, seconds)
          shade.add(state, outfit, joints, d)
        }
        batches.add(row++, batch, state, outfit, joints, seconds)
      }
    }
    batches.finish()
    shade.finish()
    root.visible = row > 0
    for (const dog of hounds) {
      const { mesh } = dog
      const d = (mesh.position.x - x) ** 2 + (mesh.position.z - z) ** 2
      mesh.visible = d < 84 ** 2
      if (!mesh.visible) continue
      root.visible = true
      mesh.castShadow = d < 36 ** 2
      dog.pose(seconds)
    }
  }
  update(course.points[0].x, course.points[0].z, 0)
  return {
    root,
    // Each face uses a separate map. Even an empty stretch of forest
    // should prepare the first close-up and shoe shadows before riding.
    warmup: () => [...batches.meshes, shade.mesh],
    update,
    dispose() {
      if (disposed) return
      disposed = true
      root.removeFromParent()
      root.clear()
      batches.dispose()
      shade.dispose()
      for (const { mesh } of hounds) {
        mesh.skeleton.dispose()
        mesh.geometry.dispose()
      }
      coat.dispose()
    },
  }
}
