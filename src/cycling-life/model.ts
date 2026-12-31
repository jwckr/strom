import { Bone, MeshStandardMaterial, Skeleton, SkinnedMesh, Sphere, Vector3 } from 'three'
import { clamp } from '../world/path'
import {
  arm,
  axle,
  crankY,
  crankZ,
  fit,
  Form,
  Joint,
  legX,
  sides,
  tau,
  type Fit,
  type Point,
} from './form'
import { bicycle, headlight } from './bicycle'
import { ankleY, ankleZ, armFit, rider } from './rider'
import type { Cyclist, Style } from './traffic'

function skeleton(mesh: SkinnedMesh, f: Fit) {
  const bones: Bone[] = []
  function add(joint: Joint, name: string, point: Point, parent?: Joint) {
    const bone = new Bone()
    bone.name = name
    bone.position.set(...point)
    const anchor = parent === undefined ? mesh : bones[parent]
    anchor.add(bone)
    bones[joint] = bone
  }
  add(Joint.frame, 'frame', [0, 0, 0])
  add(Joint.front, 'front', [0, axle, -f.reach])
  add(Joint.rear, 'rear', [0, axle, f.reach])
  add(Joint.crank, 'crank', [0, crankY, crankZ])
  add(Joint.torso, 'torso', f.hip)
  add(Joint.head, 'head', [0, f.neck[1] - f.hipY, f.neck[2] - f.hipZ], Joint.torso)
  for (const s of sides) {
    const i = s === 1 ? Joint.rightHip : Joint.leftHip
    const name = s === 1 ? 'right ' : 'left '
    add(i, name + 'hip', [s * legX, f.hipY, f.hipZ])
    add(i + 1, name + 'knee', [0, -f.length, 0], i)
    add(i + 2, name + 'ankle', [0, -f.length, 0], i + 1)
    add(i + 3, name + 'pedal', [s * legX, s * arm, 0], Joint.crank)
  }
  const { elbow, grip } = armFit(f, -1)
  add(Joint.forearm, 'left forearm', elbow)
  add(
    Joint.fingers,
    'left fingers',
    [grip[0] - elbow[0], grip[1] - elbow[1] - 0.006, grip[2] - elbow[2] - 0.04],
    Joint.forearm,
  )
  mesh.bind(new Skeleton(bones))
  return bones
}

// Both leg segments are equally long. Solve in the pedalling plane,
// accounting for ankle pitch about the spindle, not the heel.
function pedal(bones: Bone[], f: Fit, phase: number) {
  bones[Joint.crank].rotation.x = -phase
  for (const s of sides) {
    const i = s === 1 ? Joint.rightHip : Joint.leftHip
    const pitch = -0.119 - 0.151 * s * Math.sin(phase - 0.54)
    const y = crankY + s * arm * Math.cos(phase) + ankleY * Math.cos(pitch) - ankleZ * Math.sin(pitch)
    const z = crankZ - s * arm * Math.sin(phase) + ankleZ * Math.cos(pitch) + ankleY * Math.sin(pitch)
    const dy = f.hipY - y,
      dz = f.hipZ - z
    const alpha = Math.atan2(dz, dy)
    const bend = Math.acos(Math.min(1, Math.hypot(dy, dz) / (2 * f.length)))
    bones[i].rotation.x = alpha + bend
    bones[i + 1].rotation.x = -2 * bend
    bones[i + 2].rotation.x = pitch - alpha + bend
    bones[i + 3].rotation.x = phase + pitch
  }
}

export function createModel(style: Style, material: MeshStandardMaterial, withLight = false) {
  const f = fit(style)
  const levels = ([0, 1, 2] as const).map((detail) => {
    const g = new Form(detail)
    bicycle(g, f)
    rider(g, f)
    const day = g.indexCount
    if (withLight) headlight(g, f)
    const { geometry, dress } = g.build(f)
    return {
      geometry,
      dress,
      light(on: boolean) {
        geometry.setDrawRange(0, on ? geometry.index!.count : day)
      },
    }
  })
  const distant = material.clone()
  distant.alphaHash = true
  // Expose the near material when the lighting pass traverses the scene.
  // Far riders are beyond the local lights and use the fading copy.
  const mesh = new SkinnedMesh(levels[0].geometry, material)
  mesh.name = 'Rheinradweg · ' + style
  mesh.visible = false
  mesh.receiveShadow = true
  mesh.boundingSphere = new Sphere(new Vector3(0, 0.92, 0), 1.32)
  const bones = skeleton(mesh, f)

  let active = levels[0]
  let dusk = false
  function setDusk(enabled: boolean) {
    dusk = enabled
    for (const level of levels) level.light(enabled)
  }
  if (withLight) {
    setDusk(false)
    mesh.onBeforeShadow = () => active.light(false)
    mesh.onAfterShadow = () => active.light(dusk)
  }

  function pose(a: Cyclist, distance: number, time: number) {
    const level = distance < 18 ? 2 : distance < 51 ? 1 : 0
    active = levels[level]
    active.dress(Math.floor(a.seed / 10) % f.kits.length)
    mesh.geometry = active.geometry
    mesh.material = level ? material : distant
    distant.opacity = clamp((126 - distance) / 22, 0, 1)
    mesh.castShadow = distance < 32
    mesh.visible = true
    const spin = a.seed - a.travel / axle
    const phase =
      a.seed + (tau * a.travel) / (f.market ? 4.47 : f.commuter ? 4.97 : f.gravel ? 5.39 : 5.86)
    bones[Joint.front].rotation.x = spin
    bones[Joint.rear].rotation.x = spin
    pedal(bones, f, phase)
    bones[Joint.forearm].rotation.set(0.68 * a.greeting, 0.24 * a.greeting, 0)
    bones[Joint.fingers].rotation.x = 1.88 * a.greeting
    const sway = Math.sin(phase + 0.3)
    const glance = clamp((12 - distance) / 8, 0, 1)
    bones[Joint.torso].rotation.set(0.009 * Math.cos(phase * 2), 0.016 * Math.cos(phase), 0.033 * sway)
    bones[Joint.head].rotation.set(
      (f.sport ? -0.17 : -0.05) + 0.017 * Math.cos(phase * 2) - 0.075 * glance,
      0.052 * Math.sin(time + a.seed) + glance * (f.sport ? 0.12 : 0.29),
      -0.019 * sway,
    )
    mesh.position.set(a.x, a.y + 0.006, a.z)
    mesh.rotation.set(a.pitch, a.yaw, a.roll - 0.011 * sway, 'YXZ')
  }

  return {
    mesh,
    distant,
    pose,
    setDusk,
    dispose() {
      for (const level of levels) level.geometry.dispose()
      mesh.skeleton.dispose()
      distant.dispose()
    },
  }
}
