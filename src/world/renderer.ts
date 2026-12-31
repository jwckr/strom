import * as THREE from 'three'
import type { CompanionMotion } from '../ausfahrt'
import { createCompanion } from './companion'
import { createRider, type RiderStyle } from '../rider'
import { LiveHalt, pausedAtRest } from '../rider/halt'
import { createSky, type LightMode, type Quality } from './sky'
import { circuits, type RouteId } from './course'
import { createRiverLife } from '../riverlife'
import { createBirds } from '../schwingen'
import { createWater } from './water'
import { clamp, offset, type XYZ } from './path'
import { photoCamera, type Orbit } from './photoCamera'
import { bendAt, orientRider } from './cornering'
import { createFilm } from './film'
import { needsCanvasAA } from './film/display'
import { autoLimit, displayLimit, FramePacing } from './framePacing'
import { TrackingShot } from './trackingShot'
import { initialMaps } from './initialMaps'
import type { FinishPlace, FinishPlan } from '../training/finishPosition'
import type { FinishScene, InstallFinish } from './finishScene'
import { assembly, type BuildStage } from './assembly'
import { lamplight } from './lamplight'
import { homeCamera, rideCamera, type CameraView, type MenuCamera } from './rideCamera'

export interface Stage {
  readonly sidePass?: number
  clearView?(eye: XYZ, own: XYZ, finishOnly?: boolean): void
  /** Optional draw variants not visible until the rider reaches the stage. */
  warmup?(): THREE.Object3D[]
  root: THREE.Object3D
  lamps?: readonly { x: number; y: number; z: number }[]
  pendants?: readonly { x: number; y: number; z: number }[]
  /** High lights whose lenses are rendered by the bridge itself. */
  lampPositions?: readonly { x: number; y: number; z: number }[]
  /** One xyz, linear RGB tuple per reflected lens. Moving sources reuse this array. */
  reflectionLights?: Float32Array
  /** Counts changes of their brightness that the mirror must follow at rest. */
  readonly reflectionRevision?: number
  setDusk?(enabled: boolean): void
  update(x: number, z: number, timeSeconds: number, distanceM?: number, motion?: Motion): void
  dispose(): void
}

export type { CameraView }
export interface WorldOptions {
  showFinish?: boolean
  route: RouteId
  light: LightMode
  quality: Quality
  camera: CameraView
  scenicCamera?: boolean
  /** Optional framing for a recorded menu shot. The vertical offset is a fraction of the frame. */
  menuCamera?: MenuCamera
  rider: RiderStyle
}
export interface Motion {
  companion?: CompanionMotion | null
  worldSeconds?: number
  tramStation?: number
  rideSeconds?: number
  finish?: FinishPlace | null
  distanceM: number
  speedMps: number
  cadenceRpm: number
  effort: number
  moving: boolean
  drinkPhase?: number
  /** Only the live ride sets this. An absent value must never read as zero power. */
  stance?: { ready: boolean; powerW?: number }
  playback?: {
    seconds: number
    along: number
    phase: number
    cut: number
    orbit?: Orbit
    grounded?: number
    behind?: number
    /** Radians the crank turns per 60 Hz frame on screen, 0 in a still picture. */
    crankStep?: number
  }
}
export interface WorldStats {
  fps: number
  p95: number
  maxMs: number
  over50: number
  calls: number
  triangles: number
  resolution: string
}
export const stock: RiderStyle = {
  jersey: '#ff4824',
  bike: '#f5efdf',
  helmet: '#1c2028',
  skin: '#bd7855',
  build: 'regular',
  wheels: 'aero',
}

function contactShadow() {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 256
  const ctx = canvas.getContext('2d')!
  ctx.scale(64, 128)
  const grad = ctx.createRadialGradient(1, 1, 0, 1, 1, 1)
  grad.addColorStop(0, 'rgba(9,8,7,.6)')
  grad.addColorStop(0.58, 'rgba(12,10,9,.27)')
  grad.addColorStop(1, 'rgba(12,10,9,0)')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 2, 2)
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(0.68, 2.4),
    new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(canvas),
      depthWrite: false,
      transparent: true,
      opacity: 0.8,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    }),
  )
  mesh.rotation.x = -Math.PI * 0.5
  mesh.position.y = 0.006
  return mesh
}

export async function createWorld(
  canvas: HTMLCanvasElement,
  initial: WorldOptions & { finishPlan?: FinishPlan },
  signal?: AbortSignal,
  onStage?: (stage: BuildStage) => void,
) {
  signal?.throwIfAborted()
  const step = assembly(signal, onStage)
  const course = circuits[initial.route]
  const geography = course.geography
  let options = initial
  const ungraded = import.meta.env.DEV && new URLSearchParams(location.search).has('direct')
  const antialias = needsCanvasAA(initial.quality, ungraded)
  const renderer = new THREE.WebGLRenderer({
    canvas,
    powerPreference: 'high-performance',
    antialias,
    alpha: false,
  })
  renderer.info.autoReset = false
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.outputColorSpace = THREE.SRGBColorSpace
  const camera = new THREE.PerspectiveCamera(51, 1, 0.12, 4250)
  const scene = new THREE.Scene()
  const maps = initialMaps(renderer.extensions.has('WEBGL_compressed_texture_astc'))
  const sky = createSky(scene, renderer, initial.light, maps.manager)
  // The Alme and the ponds above the Rhine have their own surface elevations.
  const water =
    course.region === 'paderborn' || course.id === 'grafenberg' ? undefined : createWater(sky.direction)
  scene.userData.riverBanks = geography
  const stages: Stage[] = []
  let finish: FinishScene | undefined
  try {
    await step('terrain')
    const plan = initial.finishPlan
    let installFinish: InstallFinish | undefined
    if (plan && (plan.targetKm || plan.targetMinutes)) {
      const { createFinishScene } = await import('./finishScene')
      signal?.throwIfAborted()
      installFinish = (ground, faces) => {
        finish = createFinishScene(course, ground, faces, plan, initial.showFinish !== false)
        return finish
      }
    }
    bendAt(course, 0) // Prepare the periodic lean profile before the first pedal stroke.
    if (course.id === 'seentour') {
      const { seentour } = await import('./seentour')
      stages.push(
        ...(await seentour(
          course,
          maps.manager,
          step,
          installFinish,
          sky.direction,
          () => options.quality,
          signal,
        )),
      )
    } else if (course.id === 'haxterberg') {
      const { paderborn } = await import('./paderborn')
      stages.push(...(await paderborn(course, maps.manager, step, installFinish, signal)))
    } else if (course.id === 'grafenberg') {
      const { grafenberg } = await import('./grafenberg')
      stages.push(...(await grafenberg(course, maps.manager, step, installFinish, signal)))
    } else if (course.id === 'havel') {
      const { havel } = await import('./havel')
      stages.push(...(await havel(course, signal, step, installFinish)))
    } else if (course.id === 'long') {
      const { country } = await import('./country')
      stages.push(...(await country(course, signal, step, installFinish)))
    } else {
      const { urban } = await import('./urban')
      stages.push(...(await urban(course, maps.manager, signal, step, installFinish)))
    }
    signal?.throwIfAborted()
    if (course.region === 'duesseldorf' && course.id !== 'grafenberg') {
      stages.push(createRiverLife(geography))
      stages.push(createBirds(course))
    }
    await maps.ready(signal)
    await step('rider')
  } catch (err) {
    for (const part of stages) part.dispose()
    water?.dispose()
    sky.dispose()
    releaseRenderer()
    throw err
  }
  const bike = new THREE.Group()
  const film = createFilm(renderer, { direct: ungraded })
  function releaseRenderer() {
    maps.manager.abort()
    renderer.dispose()
    // Let Chrome retire the old default framebuffer immediately. Never lose
    // the context on a live canvas, e.g. a React effect being restarted.
    if (!canvas.isConnected && !renderer.getContext().isContextLost()) renderer.forceContextLoss()
  }
  let rider = createRider(initial.rider)
  const contact = contactShadow()
  bike.add(contact, rider.root)
  const traffic = stages.find((stage) => stage.clearView)
  const lamps = lamplight(stages, bike)
  let companion: ReturnType<typeof createCompanion> | undefined
  water?.setLights(stages)
  if (water) scene.add(water.root)
  scene.add(bike, lamps.root, ...stages.map((m) => m.root))
  function setDusk(enabled: boolean) {
    lamps.setDusk(enabled)
    water?.setDusk(enabled)
    for (const stage of stages) stage.setDusk?.(enabled)
  }
  setDusk(initial.light === 'dusk')
  const pacing = new FramePacing()
  let viewWidth = 0,
    viewHeight = 0
  let cameraReady = false
  let sideGuard: number | undefined
  const tracking = new TrackingShot()
  let last = 0,
    elapsed = 0,
    previousWork = 0,
    wasRiding = false,
    wasThrottled = false
  let spin = 0
  const halt = new LiveHalt()
  const stats: WorldStats = { ...pacing.stats, calls: 0, triangles: 0, resolution: '' }

  // Writing canvas.width clears WebGL's presented buffer. Defer every resize
  // (including automatic scaling) until we can replace it in the same frame.
  let dirty = true
  function resize() {
    dirty = false
    const width = canvas.clientWidth || window.innerWidth,
      height = canvas.clientHeight || window.innerHeight
    const resized = viewWidth !== width || viewHeight !== height
    // This may change the automatic scale, so do it before reading that.
    if (resized) pacing.changeDisplay(width, height, devicePixelRatio)
    const dpi = options.quality === 'eco' ? 0.82 : options.quality === 'high' ? 1.5 : pacing.scale
    const ratio = Math.min(dpi, displayLimit(width, height, devicePixelRatio))
    // The controller avoids tiny steps itself. Draw exactly the level it reports,
    // also when the last step up to the display limit is small.
    if (!resized && ratio === renderer.getPixelRatio()) return
    viewWidth = width
    viewHeight = height
    renderer.setDrawingBufferSize(width, height, ratio)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    stats.resolution = canvas.width + ' × ' + canvas.height
  }
  const observer = new ResizeObserver(() => {
    dirty = true
  })
  observer.observe(canvas)
  function skipSuspension() {
    last = 0
    pacing.restart()
    cameraReady = false
  }
  document.addEventListener('visibilitychange', skipSuspension)

  function setOptions(next: WorldOptions) {
    if (JSON.stringify(next.rider) !== JSON.stringify(options.rider)) {
      rider.dispose()
      rider = createRider(next.rider)
      bike.add(rider.root)
      lamps.attachRider(rider.root)
    }
    if (options.light !== next.light) {
      sky.change(next.light)
      setDusk(next.light === 'dusk')
    }
    if (options.showFinish === false && next.showFinish !== false) finish?.prepare()
    if (options.camera !== next.camera) cameraReady = false
    if (options.quality !== next.quality) {
      dirty = true
      pacing.restart()
    }
    options = next
  }

  let lastCut: number | undefined
  let previousDistance = -999,
    previousMode = '',
    menuBlend = 0,
    lastMenuWidth = 0
  const reduceMotion =
    typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
  function draw(
    now: number,
    motion: Motion,
    view: 'ride' | 'home' | { angle: number; zoom: number; width: number; focus: number } = 'ride',
    menuWidth = 0,
    throttled = false,
  ) {
    const started = performance.now()
    if (dirty) resize()
    const fitting = typeof view === 'object' ? view : null
    const mode = typeof view === 'string' ? view : 'fitting'
    const home = mode === 'home'
    const viewChanged = previousMode !== mode || throttled !== wasThrottled
    const transition = viewChanged || wasRiding !== motion.moving
    if (viewChanged || now - last > 230 || motion.playback?.cut !== lastCut) cameraReady = false
    lastCut = motion.playback?.cut
    if (transition) {
      previousMode = mode
      wasRiding = motion.moving
      wasThrottled = throttled
      pacing.restart()
    }
    const interval = last && !transition ? now - last : 0
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0
    elapsed += dt
    last = now
    const s = motion.distanceM
    const p = course.ride(s, 3.8)
    const front = course.at(s + 4, 4)
    const grade = course.grade(s)
    const spinTarget = motion.moving ? motion.cadenceRpm : 0
    // Let the drivetrain disengage quickly while the wheels keep rolling.
    if (!motion.playback) {
      spin += (spinTarget - spin) * (1 - Math.exp(-dt * (spinTarget > 0 ? 9 : 22)))
      if (!motion.moving || (spinTarget === 0 && spin < 0.1)) spin = 0
    }
    const speed = motion.moving ? motion.speedMps : 0
    const bend = speed > 0 ? bendAt(course, s) : 0
    bike.position.set(p.x, p.y, p.z)
    orientRider(bike.rotation, p, grade, bend, speed)
    const orbit = motion.playback?.orbit
    bike.visible = home || !!fitting || !!orbit || options.camera !== 'cockpit'
    if (motion.playback)
      rider.seek(
        motion.playback,
        speed,
        spinTarget,
        motion.effort,
        bend,
        bike.rotation.z,
        motion.drinkPhase,
        motion.playback.grounded,
        motion.playback.behind,
        motion.playback.crankStep,
      )
    else {
      const riding = mode === 'ride' && motion.stance
      const atRest = pausedAtRest(motion)
      halt.step(now, s, speed, riding ? { ...riding, gradePercent: grade, atRest } : undefined)
      rider.update(
        halt.seconds,
        speed,
        spin,
        motion.effort,
        motion.drinkPhase,
        bend,
        bike.rotation.z,
        halt.grounded,
        halt.metres,
        false,
      )
    }
    finish?.select(
      mode === 'ride' && options.showFinish !== false ? (motion.finish ?? null) : null,
      motion.rideSeconds ?? 0,
    )
    let passage = 0
    for (const part of stages) {
      part.update(p.x, p.z, motion.worldSeconds ?? elapsed, s, motion)
      passage = Math.max(passage, part.sidePass ?? 0)
    }
    const reduced = reduceMotion || options.scenicCamera === false
    const framing = orbit
      ? photoCamera(course, s, p, orbit, camera.aspect)
      : rideCamera(course, s, options.camera, reduced, p, passage)
    let { eye, target } = framing
    const narrow = camera.aspect < 0.87 || viewWidth < 680
    let fieldOfView = framing.fov + (!orbit && camera.aspect < 1 ? 8 : 0)
    if (fitting) {
      // Keep the side view inside the narrowest cycle path, even next to bridge railings.
      const radius = Math.max(3.35, (2.45 * viewHeight) / (fitting.width || viewWidth)) / fitting.zoom
      const over = clamp(-radius * Math.sin(fitting.angle), -1.32, 1.32)
      const behind = Math.cos(fitting.angle) * radius
      eye = offset(p, over, fitting.focus + 0.32, -behind)
      target = offset(p, 0, fitting.focus, 0)
      fieldOfView = 40
    } else if (home) {
      const shot = homeCamera(course, p, s, narrow, elapsed, reduceMotion, options.menuCamera)
      eye = shot.eye
      target = shot.target
      fieldOfView = shot.fov
    }
    // Traffic keeps moving at a stop. A change of pedalling state must not
    // snap an ongoing avoidance pan to its target on the next frame.
    const side = mode === 'ride' && options.camera === 'side' && !orbit
    const passing = side && !reduced && passage > 0
    const jump = !cameraReady || (transition && !passing) || Math.abs(s - previousDistance) > 6
    tracking.move(eye, target, p, dt, jump, !!(orbit || fitting))
    camera.position.copy(tracking.position)
    // A group can keep the pan active for many seconds. Guard only the
    // swing from the fixed shot, using the same clock as the camera.
    if (side && reduced) sideGuard = TrackingShot.settleSeconds
    else if (!passing || jump) sideGuard = undefined
    else if (sideGuard !== undefined) sideGuard = Math.max(0, sideGuard - dt)
    if (orbit || fitting || sideGuard !== undefined)
      traffic?.clearView?.(camera.position, p, sideGuard === 0)
    if (menuWidth > 0) lastMenuWidth = menuWidth
    const reveal = menuWidth > 0 ? 1 : 0
    const blend = reduceMotion || jump ? 1 : 1 - Math.exp(-dt * 16)
    menuBlend += (reveal - menuBlend) * blend
    if (Math.abs(reveal - menuBlend) < 0.001) menuBlend = reveal
    const shift = Math.min(viewWidth * 0.32, lastMenuWidth / 2)
    if (menuBlend > 0 && home && !narrow) {
      // Preserve a whole bicycle in the open part of the window, even on smaller laptops.
      const railFov = clamp(
        (2 * Math.atan((0.54 * viewHeight) / Math.max(270, viewWidth - lastMenuWidth)) * 180) / Math.PI,
        fieldOfView,
        62,
      )
      fieldOfView += (railFov - fieldOfView) * menuBlend
    }
    camera.fov =
      mode === 'ride' && !orbit && options.camera !== 'cockpit'
        ? tracking.ridingFov(fieldOfView, p, grade, camera.aspect)
        : fieldOfView
    if (home)
      camera.setViewOffset(
        viewWidth,
        viewHeight,
        (narrow ? -viewWidth * 0.06 : -viewWidth * 0.207) * (1 - menuBlend) + shift * menuBlend,
        narrow ? viewHeight * 0.155 : viewHeight * (options.menuCamera?.shift ?? 0.071),
        viewWidth,
        viewHeight,
      )
    else if (fitting && fitting.width) {
      camera.setViewOffset(
        viewWidth,
        viewHeight,
        (viewWidth - fitting.width) * 0.5,
        0,
        viewWidth,
        viewHeight,
      )
    } else if (menuBlend > 0) {
      camera.setViewOffset(viewWidth, viewHeight, shift * menuBlend, 0, viewWidth, viewHeight)
    } else if (camera.view?.enabled) camera.clearViewOffset()
    camera.updateProjectionMatrix()
    camera.lookAt(tracking.aim)
    cameraReady = true
    previousDistance = s
    sky.update(front.x, front.y, front.z)
    water?.update(
      motion.playback?.seconds ?? elapsed,
      options.quality === 'high' ? 1 : options.quality === 'eco' ? 5 : 3,
    )
    lamps.update(p, grade, canvas.height)
    const other = mode === 'ride' && !motion.playback ? motion.companion : null
    if (companion && (!other || !companion.matches(other.style))) {
      companion.dispose()
      companion = undefined
    }
    if (other) {
      companion ??= createCompanion(course, other.style, scene, lamps, contact)
      companion.update(now, other, p, camera.position, canvas.height)
    }
    renderer.info.reset()
    if (ungraded) renderer.render(scene, camera)
    else film.draw(scene, camera, options.quality, options.light !== 'day', home)
    stats.calls = renderer.info.render.calls
    stats.triangles = renderer.info.render.triangles
    if (!throttled && interval > 0) {
      const auto = options.quality === 'auto' && motion.moving && mode === 'ride'
      if (
        pacing.record(
          interval,
          previousWork,
          auto ? autoLimit(viewWidth, viewHeight, devicePixelRatio) : 0,
        )
      )
        dirty = true
      Object.assign(stats, pacing.stats)
    }
    previousWork = performance.now() - started
  }
  function dispose() {
    document.removeEventListener('visibilitychange', skipSuspension)
    observer.disconnect()
    companion?.dispose()
    rider.dispose()
    lamps.dispose()
    contact.geometry.dispose()
    contact.material.map?.dispose()
    contact.material.dispose()
    for (const part of stages) part.dispose()
    water?.dispose()
    film.dispose()
    sky.dispose()
    releaseRenderer()
  }
  try {
    await step('light')
    const variants = stages.flatMap((stage) => stage.warmup?.() ?? [])
    await film.prepare(scene, camera, ungraded ? 'eco' : initial.quality, variants, signal)
    await step('view')
  } catch (error) {
    dispose()
    throw error
  }
  return {
    draw,
    setOptions,
    stats,
    dispose,
    get dirty() {
      return dirty
    },
  }
}
