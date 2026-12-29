import { depthCheck } from './depth.mjs'
import { frame, kit, placement } from '../../../entdecken/frame'
import { mount } from '../../../entdecken/rider'
import { createWorld } from '../../../src/world/renderer'
import { motion } from './timeline.mjs'

const shadowLayer = 1

export async function setup(shot, format, first = 0) {
  const canvas = document.querySelector('canvas')
  const { route, light } = shot
  const world = await createWorld(canvas, { route, light, camera: 'chase', quality: 'high', rider: kit })
  const foreground = document.createElement('canvas')
  const overlay = mount(foreground)
  const { rider: box } = placement(innerWidth, innerHeight)
  overlay.resize(box.width, box.height, 2)
  const proof = document.createElement('canvas')
  proof.width = innerWidth
  proof.height = innerHeight
  const ctx = proof.getContext('2d')
  let initialized = false
  const checkDepth = depthCheck(box)
  let lighting, rotation, blocked
  window.compose = (camera, bike, scene, renderer, sky, rider, lamps, contact) => {
    window.inspectDepth = (texture) => {
      blocked = checkDepth(renderer, texture, camera, bike)
    }
    frame(camera, format)
    camera.position.applyQuaternion(bike.quaternion).add(bike.position)
    camera.quaternion.premultiply(bike.quaternion)
    const inverse = bike.quaternion.clone().invert()
    const sun = scene.children.find((c) => c.isDirectionalLight)
    const fill = scene.children.find((c) => c.isHemisphereLight)
    if (!initialized) {
      // Three uses the shadow camera mask if it includes a non-default layer.
      sun.shadow.camera.layers.enable(shadowLayer)
      rider.root.traverse((node) => node.layers.set(shadowLayer))
      contact.material.depthTest = false
      for (const wheel of ['Rear wheel', 'Front wheel']) {
        const patch = contact.clone()
        patch.position.z = rider.root.getObjectByName(wheel).position.z
        patch.scale.set(0.19, 0.14, 1)
        bike.add(patch)
      }
      initialized = true
    }
    if (light === 'dusk') lamps.root.geometry.drawRange.count -= 2
    rotation = bike.quaternion.toArray()
    lighting = {
      lamp: lamps.lampRider.value.toArray(),
      lampDirection: lamps.lampDirection.value.clone().applyQuaternion(inverse).toArray(),
      direction: sky.direction.clone().applyQuaternion(inverse).toArray(),
      sun: sun.color.toArray().map((c) => c * sun.intensity),
      sky: fill.color.toArray().map((c) => c * fill.intensity),
      ground: fill.groundColor.toArray().map((c) => c * fill.intensity),
      exposure: renderer.toneMappingExposure,
      tail: Number(light === 'dusk'),
    }
  }
  function draw(i, station) {
    const m = motion(shot, i)
    if (station !== undefined) m.distanceM = station
    world.draw(100000 + m.playback.seconds * 1000, m, 'ride')
    if (canvas.width !== innerWidth || canvas.height !== innerHeight) throw Error(world.stats.resolution)
    return m.playback.seconds
  }
  for (let i = 0; i < 5; i++) {
    draw(first)
    await new Promise((resolve) => requestAnimationFrame(resolve))
  }
  // Keep the fine cables and signs in the opening shot at maximum quality.
  const quality = shot.id === 'rhein' ? 1 : 0.98
  window.capture = (i, check, draft, station) => {
    const seconds = draw(i, station)
    let sample
    const plate = draft ? undefined : canvas.toDataURL('image/jpeg', quality).split(',')[1]
    if (check) {
      overlay.light(lighting, lighting, 0)
      overlay.draw(seconds)
      ctx.drawImage(canvas, 0, 0)
      ctx.drawImage(foreground, box.left, box.top, box.width, box.height)
      sample = proof.toDataURL('image/jpeg', 0.96).split(',')[1]
    }
    return { sample, plate, rotation, lighting, blocked }
  }
}
