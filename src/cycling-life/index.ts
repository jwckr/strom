import { Group, MeshDepthMaterial, MeshStandardMaterial } from 'three'
import type { Circuit } from '../world/course'
import { clamp, type XYZ } from '../world/path'
import { dissolve, riderView } from '../world/riderView'
import { createModel } from './model'
import { contactShadow } from './shadow'
import { createTraffic, type Cyclist, type Ground, type Style } from './traffic'

// Oncoming riders cross the image much faster than a training partner. Keep
// the mask local to the pass so other road users remain in the photograph.
const clearance = { half: 0.94, height: 1.94, hidden: 0.59, clear: 1, stretch: 2.4 }

function trafficModel(style: Style, withLight: boolean) {
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.72 })
  material.userData.roadLight = 'figure'
  const model = createModel(style, material, withLight)
  if (withLight) {
    // Only the lens has HDR vertex colours. Keep its white independent of
    // scene lighting, including on the alpha-hashed copy beyond 51 m.
    for (const m of [material, model.distant]) {
      m.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          if (diffuseColor.r > 1.5) {
            totalEmissiveRadiance = diffuseColor.rgb;
            diffuseColor.rgb = vec3(0.);
          }`,
        )
      }
    }
  }
  // Two bicycles can pass independently. Share the shader, not its coverage.
  const coverage = { value: 1 }
  const depth = new MeshDepthMaterial()
  dissolve(material, coverage)
  dissolve(depth, coverage)
  model.mesh.customDepthMaterial = depth
  return {
    ...model,
    coverage,
    masked: false,
    dispose() {
      model.dispose()
      material.dispose()
      depth.dispose()
    },
  }
}

export function createCyclingLife(course: Circuit, ground: Ground) {
  const root = new Group()
  root.name = 'Rheinradweg · Gegenverkehr'
  root.visible = false
  const sample = createTraffic(course, ground)
  let riders: readonly Cyclist[] = []
  const withLight = course.id === 'grafenberg'
  const models = {
    market: trafficModel('market', withLight),
    commuter: trafficModel('commuter', withLight),
    courier: trafficModel('courier', withLight),
    gravel: trafficModel('gravel', withLight),
    road: trafficModel('road', withLight),
  }
  const fleet = Object.values(models)
  const shadow = contactShadow()
  root.add(...fleet.map((m) => m.mesh), shadow.mesh)
  let disposed = false
  let passage = 0,
    lastTime = -Infinity

  // Lightweight draw proxies share the rider's real buffers and skeleton.
  // Do not advance traffic, show the group or mutate a pending encounter.
  function warmup() {
    const far = models.market.mesh.clone(false)
    const close = models.commuter.mesh.clone(false)
    far.material = models.market.distant
    close.castShadow = true
    close.customDepthMaterial = models.commuter.mesh.customDepthMaterial
    close.onBeforeShadow = models.commuter.mesh.onBeforeShadow
    close.onAfterShadow = models.commuter.mesh.onAfterShadow
    for (const bike of [far, close]) {
      bike.visible = true
      bike.frustumCulled = false
      bike.position.z = -4
    }
    return [far, close, shadow.mesh]
  }

  function update(x: number, z: number, timeSeconds: number, distanceM?: number) {
    if (disposed) return
    riders = sample(x, z, timeSeconds, distanceM)
    // Close in before a wheel can cross the sightline. Keep room behind
    // the bike for the camera, including the second member of a pair.
    let nearest = Infinity
    for (const { adjacentGap } of riders) {
      if (adjacentGap !== undefined && adjacentGap >= -7) nearest = Math.min(nearest, adjacentGap)
    }
    const dt = timeSeconds - lastTime
    // Turning the aim with the eye sweeps a larger angle. Allow time on both
    // sides of the encounter, keeping the full retreat from +8 to −7 m.
    passage = Math.max(clamp((60 - nearest) / 52, 0, 1), dt >= 0 ? passage - dt / 3.1 : 0)
    lastTime = timeSeconds
    root.visible = !!riders.length
    if (!root.visible) return
    for (const model of fleet) {
      model.masked = model.coverage.value < 1
      model.coverage.value = 1
      model.mesh.visible = false
    }
    shadow.mesh.count = 0
    for (const rider of riders) {
      const distance = Math.hypot(rider.x - x, rider.z - z)
      models[rider.style].pose(rider, distance, timeSeconds)
      if (distance < 51) shadow.add(rider)
    }
    shadow.mesh.visible = shadow.mesh.count > 0
    if (shadow.mesh.visible) shadow.mesh.instanceMatrix.needsUpdate = true
  }

  // Called after update, once the smoothed camera position is known. A frozen
  // replay can change its angle without advancing the simulation.
  function clearView(eye: XYZ, own: XYZ, finishOnly = false) {
    if (disposed || !root.visible) return
    let redraw = false
    for (const rider of riders) {
      const model = models[rider.style]
      // Once the camera is back on its path, let an existing fade finish
      // at its own pace. Never begin a fade for the next rider in a group.
      if (finishOnly && !model.masked) continue
      if (Math.hypot(rider.x - own.x, rider.z - own.z) > 10) continue
      const line = { ...rider, dx: Math.sin(rider.yaw), dz: Math.cos(rider.yaw) }
      const amount = riderView(eye, own, line, 0, clearance)
      redraw ||= model.coverage.value !== amount
      model.coverage.value = amount
      model.mesh.visible = amount > 0
    }
    if (!redraw) return
    shadow.mesh.count = 0
    for (const rider of riders) {
      const amount = models[rider.style].coverage.value
      if (amount > 0 && Math.hypot(rider.x - own.x, rider.z - own.z) < 51) shadow.add(rider, amount)
    }
    shadow.mesh.visible = shadow.mesh.count > 0
    if (shadow.mesh.visible) shadow.mesh.instanceMatrix.needsUpdate = true
  }

  function dispose() {
    if (disposed) return
    disposed = true
    root.removeFromParent()
    root.clear()
    for (const model of fleet) model.dispose()
    shadow.dispose()
  }

  return {
    root,
    warmup,
    setDusk(enabled: boolean) {
      if (withLight) for (const model of fleet) model.setDusk(enabled)
    },
    update,
    clearView,
    dispose,
    get sidePass() {
      return passage * passage * (3 - 2 * passage)
    },
  }
}
