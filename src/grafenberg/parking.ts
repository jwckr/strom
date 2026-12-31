import { Color, Group, InstancedBufferAttribute, InstancedMesh } from 'three'
import { cars, coachwork } from '../eichkamp/coachwork'
import { lacquer } from '../eichkamp/lacquer'
import { contactShadow, settle, suspension } from '../eichkamp/tyreContact'
import { disposeGroup } from '../world/geometry'
import { seeded } from '../world/path'
import type { Field } from './field'
import { parkingSites } from './parkingSites'

const close = 24,
  distant = 145,
  contact = 55
const colors = [0x454947, 0x293f55, 0xecdfd1, 0x1c2023, 0x91352e, 0x747573, 0xc0c1c4, 0x253132]

/** Fixed tyre contact on the same DGM and paved lots as the rest of the town.
 * Both bodywork levels share the measured poses, including the spring travel. */
export function parking(ground: Field['ground']) {
  const root = new Group()
  root.name = 'Grafenberg · Parkende Autos'
  const random = seeded(407)
  const level = (x: number, z: number) => ground(x, z) + 0.032
  const { m, dusk } = lacquer(false)
  const shadow = contactShadow(parkingSites.length)
  root.add(shadow)
  const places = parkingSites.map(([a, b, yaw]) => {
    const x = a / 10,
      z = b / 10
    const u = random(),
      model = u < 0.58 ? 0 : u < 0.93 ? 1 : 2
    const p = { x, z, y: level(x, z), dx: -Math.sin(yaw), dz: -Math.cos(yaw), distance: 0 }
    const pose = settle(p, level, level, cars[model], suspension())
    const color = new Color(colors[Math.floor(random() * colors.length)])
    return { x, z, model, pose, color }
  })
  const pools = cars.map((body, model) => {
    const capacity = Math.max(1, places.filter((p) => p.model === model).length)
    return [true, false].map((near) => {
      const g = coachwork(body)
      const { distantCount, shadowStart } = g.userData
      const travel = new InstancedBufferAttribute(new Float32Array(4 * capacity), 4)
      g.setAttribute('travel', travel)
      const mesh = new InstancedMesh(g, m, capacity)
      mesh.name = 'Grafenberg · ' + body.kind
      mesh.frustumCulled = false
      mesh.castShadow = near
      mesh.receiveShadow = true
      const range = () =>
        g.setDrawRange(near ? distantCount : 0, near ? shadowStart - distantCount : distantCount)
      range()
      mesh.onBeforeShadow = () => g.setDrawRange(shadowStart, g.index!.count - shadowStart)
      mesh.onAfterShadow = range
      root.add(mesh)
      return { mesh, travel }
    })
  })
  const groups = pools.flat()
  let lastX = Infinity,
    lastZ = Infinity
  function update(x: number, z: number, all = false) {
    if (Math.hypot(x - lastX, z - lastZ) < 3) return
    for (const { mesh } of groups) mesh.count = 0
    shadow.count = 0
    for (const car of places) {
      const d = all ? 0 : Math.hypot(car.x - x, car.z - z)
      if (d > distant) continue
      const { mesh, travel } = pools[car.model][d < close ? 0 : 1]
      mesh.setColorAt(mesh.count, car.color)
      mesh.setMatrixAt(mesh.count, car.pose.matrix)
      car.pose.travel.toArray(travel.array, 4 * mesh.count++)
      if (d < contact) shadow.setMatrixAt(shadow.count++, car.pose.shadow)
    }
    for (const { mesh, travel } of groups) {
      mesh.visible = mesh.count > 0
      mesh.instanceMatrix.needsUpdate = travel.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    }
    shadow.visible = shadow.count > 0
    shadow.instanceMatrix.needsUpdate = true
    if (!all) {
      lastX = x
      lastZ = z
    }
  }
  // The static clearance and finish surveys scan the scene before its first update.
  update(0, 0, true)
  return {
    root,
    update: (x: number, z: number) => update(x, z),
    setDusk: (active: boolean) => {
      dusk.value = Number(active)
    },
    dispose() {
      disposeGroup(root)
    },
  }
}
