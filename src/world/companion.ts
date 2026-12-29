import { Group, Mesh, MeshDepthMaterial, type Material, type MeshBasicMaterial, type Scene } from 'three'
import type { CompanionMotion, CompanionStyle } from '../ausfahrt'
import { SNAP_M } from '../ausfahrt/follow'
import { startRider, type createRider } from '../rider'
import { nextGrounded, TOUCHDOWN } from '../rider/halt'
import type { Pattern } from './companion.worker'
import { bendAt, orientRider } from './cornering'
import type { Circuit } from './course'
import type { lamplight } from './lamplight'
import { partnerLane, partnerLaneReady, partnerView, preparePartnerLane } from './partnerLane'
import { clamp, offset, type Section, type XYZ } from './path'
import { dissolve } from './riderView'

const RANGE = { prepare: 200, far: 132, clear: 98, detail: 28 }
// Follow eases to a stop asymptotically. Below this speed less than 5 mm
// remain, and under a millimetre by the time the shoe reaches the road.
const SETTLED_MPS = 0.01
const ENTER_MS = 320
const PART_MS = 2
const detail = new Set([
  'Fittings',
  'Rear mech, cassette and chain',
  'Rotor and hardware',
  'Fingertips',
  'Carbon outsole',
  'Helmet liner and retention system',
  'Straps and eyewear',
])

/** Wheel angle follows actual progress, including the gradual corrections between
 * messages. Crank speed and posture are visual estimates only. */
export class CompanionPedals {
  readonly halt = { seconds: 0, metres: 0, grounded: 0, speedMps: 0, gradePercent: 0, atRest: true }
  private time = 0
  private distance?: number
  jump = false
  cadence = 0
  private pace = 0

  step(now: number, motion: CompanionMotion, gradePercent: number) {
    const speed = motion.moving ? motion.speedMps : 0
    const delta = motion.distanceM - (this.distance ?? motion.distanceM)
    this.jump = this.distance === undefined || delta < 0 || delta >= SNAP_M
    const dt = this.jump ? 0 : Math.max(0, now - this.time) / 1000
    this.time = now
    this.distance = motion.distanceM
    const { halt } = this
    halt.seconds = dt
    halt.metres = this.jump ? 0 : delta
    // A delayed pause can still be catching up. Keep the wheels and the
    // support leg on the displayed odometer, without inventing pedal strokes.
    const roll = dt > 0 ? halt.metres / dt : 0
    // Even a positive speed can lag far behind the actual motion as a
    // batch arrives. The planted leg may trail by at most one stride.
    halt.speedMps = Math.max(speed, roll > SETTLED_MPS ? roll : 0)
    halt.gradePercent = gradePercent
    halt.atRest = !halt.speedMps
    halt.grounded = this.jump ? (speed ? 0 : 1) : nextGrounded(halt.grounded, dt, halt)
    if (this.jump) this.cadence = 0
    // Messages arrive in steps. Compare to a trailing speed, not a frame derivative.
    if (this.jump || !speed || dt > 1) this.pace = speed
    const slowing = this.pace - speed
    this.pace += (speed - this.pace) * (1 - Math.exp(-dt * 2))
    const coast = slowing > 0.13 || (gradePercent < -2 && speed > 8) || speed > 15
    const target = coast ? 0 : Math.min((speed * 60) / 2.6, 58 + 3 * speed, 105)
    this.cadence += (target - this.cadence) * (1 - Math.exp(-dt * (coast ? 14 : 8)))
    if (!speed || this.cadence < 0.1) this.cadence = 0
    return speed || halt.speedMps
  }
}

type Lamps = ReturnType<typeof lamplight>
type Contact = Mesh<Mesh['geometry'], MeshBasicMaterial>

function mount(rider: ReturnType<typeof createRider>, lamps: Lamps, contact: Contact) {
  const bike = new Group()
  bike.name = 'Begleitrad'
  const shadow = contact.clone()
  shadow.material = contact.material.clone()
  bike.add(shadow, rider.root)
  const lights = lamps.attachCompanion(bike)
  const amount = { value: 0 }
  const depth = new MeshDepthMaterial()
  dissolve(depth, amount)
  const materials = new Set<Material>()
  const small: Mesh[] = []
  const meshes: Mesh[] = []
  rider.root.traverse((node) => {
    if (!(node instanceof Mesh)) return
    if (detail.has(node.name)) small.push(node)
    materials.add(node.material)
    meshes.push(node)
    node.visible = false
    node.customDepthMaterial = depth
  })
  for (const material of materials) dissolve(material, amount)
  // compileAsync can still stall for hundreds of milliseconds on the first
  // draw (no parallel compiler, depth shaders, uploads). Submit a single mesh
  // per frame with zero coverage in both passes, even behind the camera.
  let uploaded = 0
  let arrival: number | undefined
  let right: number | undefined
  return {
    warm(scene: Scene) {
      if (uploaded > meshes.length) return false
      if (uploaded) {
        const last = meshes[uploaded - 1]
        last.visible = false
        last.frustumCulled = true
      }
      const next = meshes[uploaded++]
      if (!next) {
        rider.root.removeFromParent()
        for (const mesh of meshes) mesh.visible = true
        bike.add(rider.root)
        return false
      }
      if (rider.root.parent !== scene) scene.add(rider.root)
      next.visible = true
      next.frustumCulled = false
      return true
    },
    show(
      scene: Scene,
      course: Circuit,
      now: number,
      motion: CompanionMotion,
      p: Section,
      q: Section,
      eye: XYZ,
      range: number,
      height: number,
      pedals: CompanionPedals,
    ) {
      arrival ??= now
      const { halt, cadence } = pedals
      // Correction metres rotate the wheels and release a planted foot. They
      // are not riding speed: using them to lean or swing the leg can throw
      // the shoe through the road or beyond the reach of the shin.
      const grade = halt.gradePercent
      const lifted = clamp((TOUCHDOWN - halt.grounded) / 0.4, 0, 1)
      const speed = motion.moving ? motion.speedMps * lifted * lifted * (3 - 2 * lifted) : 0
      const lane = partnerLane(
        course,
        p.distance,
        motion.distanceM,
        halt.speedMps,
        pedals.jump ? undefined : right,
        halt.grounded >= TOUCHDOWN ? 0 : halt.metres,
      )
      right = lane.right
      const opacity =
        motion.opacity *
        lane.opacity *
        partnerView(eye, p, q, lane.right) *
        clamp((RANGE.far - range) / (RANGE.far - RANGE.clear), 0, 1) *
        clamp((now - arrival) / ENTER_MS, 0, 1)
      if (opacity <= 0) {
        this.hide()
        return
      }
      const at = offset(q, lane.right)
      const bend = speed ? bendAt(course, motion.distanceM) : 0
      bike.position.set(at.x, at.y, at.z)
      orientRider(bike.rotation, q, grade, bend, speed)
      rider.update(
        halt.seconds,
        speed,
        cadence,
        cadence / 120,
        0,
        bend,
        bike.rotation.z,
        halt.grounded,
        halt.metres,
        false,
      )
      amount.value = opacity
      shadow.material.opacity = contact.material.opacity * opacity
      for (const mesh of small) mesh.visible = range < RANGE.detail
      if (!bike.parent) scene.add(bike, lights.root)
      lights.update(q, height, opacity)
    },
    hide(outOfRange = false) {
      if (outOfRange) right = undefined
      bike.removeFromParent()
      lights.root.removeFromParent()
    },
    dispose() {
      this.hide()
      lights.dispose()
      depth.dispose()
      shadow.material.dispose()
      rider.dispose()
    },
  }
}

/** Exists only while a valid live position is being supplied. No scene nodes,
 * worker or model for solo rides. The contact geometry and map stay with the world. */
export function createCompanion(
  course: Circuit,
  style: CompanionStyle,
  scene: Scene,
  lamps: Lamps,
  contact: Contact,
) {
  const pedals = new CompanionPedals()
  let worker: Worker | undefined
  let build: ReturnType<typeof startRider> | undefined
  let mounted: ReturnType<typeof mount> | undefined
  let disposed = false
  function begin() {
    // Drop private fields even if a structurally compatible local style is passed.
    const kit = { ...style, callsign: undefined, raceNumber: undefined }
    function assemble(pattern?: Pattern) {
      if (disposed || build || mounted) return
      worker?.terminate()
      worker = undefined
      preparePartnerLane(course, pattern?.lane)
      build = startRider(kit, pattern?.print)
    }
    try {
      worker = new Worker(new URL('./companion.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = ({ data }: MessageEvent<Pattern>) => assemble(data)
      worker.onmessageerror = () => assemble()
      worker.onerror = (event) => {
        event.preventDefault()
        assemble()
      }
      worker.postMessage({ route: partnerLaneReady(course) ? undefined : course.id, style: kit })
    } catch {
      // As for the sky, retain a local path for browsers blocking worker creation.
      assemble()
    }
  }
  return {
    matches(next: CompanionStyle) {
      return style === next || JSON.stringify(style) === JSON.stringify(next)
    },
    update(now: number, motion: CompanionMotion, own: Section, eye: XYZ, height: number) {
      const q = course.ride(motion.distanceM, 3.8)
      // Use physical proximity so the return leg on the shared dike counts.
      const range = Math.hypot(q.x - eye.x, q.y - eye.y, q.z - eye.z)
      // Track corrections even during assembly, occlusion and re-entry.
      const grade = range < RANGE.far ? course.grade(motion.distanceM) : 0
      pedals.step(now, motion, grade)
      if (mounted?.warm(scene)) return
      if (range > RANGE.prepare) {
        mounted?.hide(true)
        return
      }
      if (!mounted && !worker && !build) begin()
      if (build) {
        const until = performance.now() + PART_MS
        do {
          const rider = build.step()
          if (rider) {
            build = undefined
            mounted = mount(rider, lamps, contact)
            return
          }
        } while (performance.now() < until)
      }
      if (range >= RANGE.far) mounted?.hide(true)
      else mounted?.show(scene, course, now, motion, own, q, eye, range, height, pedals)
    },
    dispose() {
      disposed = true
      worker?.terminate()
      build?.dispose()
      mounted?.dispose()
    },
  }
}
