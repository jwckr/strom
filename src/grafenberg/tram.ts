import { Group, Matrix4, Quaternion, Vector3 } from 'three'
import { bridgeDusk } from '../bridges/dusk'
import { bridgeSurface } from '../bridges/surface'
import type { Circuit } from '../world/course'
import { offset, Path, type Section } from '../world/path'
import type { Stage } from '../world/renderer'
import type { Field } from './field'
import { axles, centres, tramCar } from './tramCar'
import { citybound, tramClock } from './tramMotion'

const visible = 1100,
  saloon = 320,
  shadow = 75
const head = 0.745

// Interpolate both running surfaces at the same plan station. The whole
// run is outside streetLife's road-edge transition, including the overhang.
function rails(points: Section[], { ground }: Field) {
  const paths = [-head, head].map((r) =>
    points.map((p) => {
      const { x, z } = offset(p, r)
      return new Vector3(x, ground(x, z) + 0.106 - 0.04, z)
    }),
  )
  const spacing = points[1].distance
  return (station: number, side: number, target: Vector3) => {
    const u = station / spacing,
      i = Math.floor(u)
    return target.lerpVectors(paths[side][i], paths[side][i + 1], u - i)
  }
}

export function tram(course: Circuit, field: Field): Stage {
  const points = citybound()
  const track = new Path(points, false)
  const rail = rails(points, field)
  const centre = track.position(track.length / 2)
  const root = new Group()
  root.name = 'Grafenberg · Straßenbahn'
  root.visible = false
  const surface = bridgeSurface()
  const { mesh, bones, show } = tramCar(surface)
  root.add(mesh)
  const dusk = bridgeDusk(root, surface)
  dusk.add(root, [...track.points])
  const clock = tramClock(course.length)
  const forward = new Vector3(),
    right = new Vector3(),
    up = new Vector3()
  const rotation = new Matrix4(),
    inverse = new Quaternion()
  const stations = [...centres, ...axles]
  const left = new Vector3(),
    rightHead = new Vector3()
  function middle(s: number, target: Vector3) {
    rail(s, 0, left)
    rail(s, 1, rightHead)
    return target.lerpVectors(left, rightHead, 0.5)
  }
  const first = new Vector3(),
    last = new Vector3()
  let lastStation = -1
  function pose(d: number) {
    if (d === lastStation) return
    lastStation = d
    middle(d, mesh.position)
    forward.subVectors(middle(d + 3, last), middle(d - 3, first)).normalize()
    right.set(-forward.z, 0, forward.x).normalize()
    up.crossVectors(right, forward)
    mesh.quaternion.setFromRotationMatrix(rotation.makeBasis(forward, up, right))
    inverse.copy(mesh.quaternion).invert()
    for (const [i, x] of stations.entries()) {
      const bone = bones[i]
      const s = d + x
      middle(s, bone.position).sub(mesh.position).applyQuaternion(inverse)
      if (i < centres.length) {
        // A rigid section spans six metres. Let the bellows take up yaw
        // and pitch without transmitting local rail crossfall to the roof.
        forward.subVectors(middle(s + 3, last), middle(s - 3, first)).normalize()
        right.set(-forward.z, 0, forward.x).normalize()
        up.crossVectors(right, forward)
      } else {
        right.subVectors(rightHead, left).normalize()
        forward.set(right.z, 0, -right.x).normalize()
        up.crossVectors(right, forward)
      }
      bone.quaternion.setFromRotationMatrix(rotation.makeBasis(forward, up, right)).premultiply(inverse)
    }
  }
  return {
    root,
    setDusk: dusk.setDusk,
    update(x, z, time, distance, motion) {
      root.visible = (x - centre.x) ** 2 + (z - centre.z) ** 2 < visible ** 2
      if (!root.visible) return
      pose(motion?.tramStation ?? clock(distance ?? course.project({ x, z }).distance, time).station)
      const range = (mesh.position.x - x) ** 2 + (mesh.position.z - z) ** 2
      mesh.castShadow = mesh.receiveShadow = range < shadow ** 2
      show(range < saloon ** 2)
    },
    dispose() {
      dusk.dispose()
      surface.dispose()
      mesh.geometry.dispose()
      mesh.skeleton.dispose()
      root.clear()
    },
  }
}
