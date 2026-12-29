import { Box3, Group, Mesh, SkinnedMesh } from 'three'
import type { Material, Skeleton } from 'three'
import { bicycle, tireRadius } from './bicycle'
import { Surface, Z, sides, smooth, tau, v } from './geometry'
import { finishes } from './finishes'
import { head } from './head'
import { lean, torso } from './kit'
import { arm, leg } from './limbs'
import { besideBottle, followRoad, haltStages, shownCadence, turnCrank } from './halt'
import { drinking, drinkPosture, drinkProgress, swallow } from './drink'
import { FRAME_S } from './timing'

export { DRINK_DURATION_S } from './timing'
export { LiveHalt, groundedAt, nextGrounded, trailAt, turnCrank, type HaltInput } from './halt'

// Astride the top tube, clear of the saddle nose, in metres above the road.
const astride = v(-.048,.946,-.036)
const tilt = .055
const upright = -.46
// Stay centred on the saddle to clear the top tube. Lean until the toes reach the road.
const perchDrop = .026
const perchTilt = .18

export interface RiderStyle {
  athlete?: 'woman' | 'man'
  jersey: string
  kit?: 'solid' | 'rhein' | 'leader' | 'tide' | 'alpine' | 'violet' | 'club'
  clubColor?: string
  trimColor?: string
  callsign?: string
  raceNumber?: string
  bib?: string
  socks?: string
  shoes?: string
  gloves?: string
  tape?: string
  bottle?: string
  bike: string
  skin: string
  helmet: string
  build: 'slim' | 'regular' | 'strong'
  wheels: 'aero' | 'classic'
}

/** Metres, Y up. Root placement and heading (-Z forward) belong to the caller. */
export function createRider(style: RiderStyle) {
  const build = startRider(style)
  for (;;) {
    const rider = build.step()
    if (rider) return rider
  }
}

type Artwork = Uint8Array<ArrayBuffer>
/** Somebody else draws the jersey print meanwhile. The rider asks for it when the torso is next. */
export type PrintSource = {
  waiting(style: RiderStyle): boolean
  take(style: RiderStyle): Artwork | undefined
}

/** Late arrivals build one part per turn. The partial rig owns its materials
 * (including any reference to the shared jersey atlas) from the first mesh. */
export function startRider(style: RiderStyle, print?: Artwork | PrintSource) {
  const root = new Group()
  const parts = assemble(root, style, print)
  return {
    root,
    step() {
      const part = parts.next()
      if (part.done) return part.value
    },
    dispose: () => release(root),
  }
}

function* assemble(root: Group, style: RiderStyle, print?: Artwork | PrintSource) {
  const rig = new Group()
  root.name = 'Rider'
  root.add(rig)
  const surfaces = finishes()
  yield
  const { spin, bottle, bars } = yield* bicycle(rig,style,surfaces)
  yield
  const hips = new Group()
  if (print && 'take' in print) {
    while (print.waiting(style)) yield
    print = print.take(style)
  }
  const { upper, armhole, material, shirt } = torso(rig,style,false,print)
  yield
  const { helmet, moveBraid } = yield* head(rig,style,surfaces)
  yield
  const posture = drinkPosture(upper, helmet, shirt)
  const neck = new Surface()
  neck.tube([v(0,.52,0),v(0,.57,-.002),v(0,.613,-.003),v(0,.669,.026)],
    [.059,.055,.051,.054],style.skin,16,1.08)
  const neckMesh = neck.mesh(upper,'Neck',surfaces.skin)
  if (style.athlete === 'woman') neckMesh.scale.set(.89,1,.93)

  const standing = v()

  function pose(cadence: number, effort: number, phase = 0, time = 0, t = 0, sip = 0, curve = 0, bank = 0,
    halt = haltStages(0)) {
    const active = smooth(cadence/54)
    const sprint = smooth((effort-.58)/.42)*active*(1-smooth(t/.11))
    const sway = Math.sin(phase-.48)*active
    const rock = (.008+.043*sprint)*sway
    const lift = (.0027+.004*sprint)*Math.sin(2*phase-.6)*active
    const breath = Math.sin(time*(1.9+effort*1.6))
    rig.rotation.z = rock
    hips.position.set(.66*rock,1.04+.026*sprint+lift,.267-.024*sprint)
    hips.rotation.set(0,.021*sway,-.021*sway-rock*.42)
    upper.position.copy(hips.position)
    upper.rotation.set(lean-.021*effort+.005*breath,.018*sway,-.065*sway*sprint-.013*sway)
    helmet.rotation.set(-.187-.038*effort+.014*Math.sin(2*phase)*active,.033*Math.sin(.85*time),-.75*rock)
    // Look into the bend, keeping the eyes closer to the horizon. Give the
    // bottle action full control of the head before the hand leaves the bar.
    const looking = 1 - smooth(t / .08)
    helmet.rotation.y += Math.max(-.13, Math.min(.13, 3.6 * curve)) * looking
    helmet.rotation.z -= .45 * bank * looking
    if (halt.forward > 0 || halt.perch > 0) {
      const { forward, lower, upright: rise, perch } = halt
      // Lean the bike to the planted foot, then keep the body over it.
      rig.rotation.z += (tilt-rock)*lower
      rig.rotation.z += (perchTilt-rig.rotation.z)*perch
      hips.position.y -= perchDrop*perch
      standing.copy(astride).applyAxisAngle(Z,-rig.rotation.z)
      standing.x += .004*Math.sin(.63*time)
      hips.position.x += (standing.x-hips.position.x)*forward
      hips.position.z += (standing.z-hips.position.z)*forward
      hips.position.y += (standing.y-hips.position.y)*lower
      // Pelvis and jersey come up together and keep the waistband closed.
      const back = (upright-lean)*rise
      hips.rotation.x += back
      upper.rotation.x += back
      upper.rotation.z -= .6*tilt*lower+.4*perchTilt*perch
      upper.position.copy(hips.position)
      helmet.rotation.x += .16*rise
      helmet.rotation.z -= .8*tilt*lower+.4*perchTilt*perch
    }
    posture(t,sip)
    helmet.position.set(0,.702,.03).applyQuaternion(upper.quaternion).add(upper.position)
    moveBraid?.(upper,time,phase,active,sprint)
  }
  pose(0,0)
  yield
  const legs: ReturnType<typeof leg>[] = []
  for (const s of sides) {
    legs.push(leg(rig,s,style,hips,surfaces))
    yield
  }
  const left = arm(rig,-1,style,upper,armhole,material,surfaces)
  yield
  const right = arm(rig,1,style,upper,armhole,material,surfaces)

  const drink = drinking(bottle, helmet, right, bars)

  function display(time: number, rotation: number, phase: number, speedMps: number,
    cadenceRpm: number, effort: number, drinkPhase: number, curvature: number, bank: number, grounded: number, behind: number, step: number) {
    const bend = curvature * smooth(speedMps / 2)
    spin(rotation, phase, bend, step)
    const t = drinkProgress(drinkPhase), sip = swallow(drinkPhase)
    const halt = haltStages(grounded,besideBottle(t))
    pose(shownCadence(cadenceRpm,speedMps,grounded),Math.max(0,Math.min(1,effort)),phase,time,t,sip,bend,bank,halt)
    left.hand.hold(bars)
    drink(t,sip)
    for (const move of legs) move(phase,halt,rig.rotation.z,behind)
    left.move()
    right.move(smooth(t/.115))
  }
  /** The next step of the crank, also as the foot hooks it back at rest. */
  const nextStep = (phase: number, cadenceRpm: number, speedMps: number, grounded: number) =>
    turnCrank(phase,FRAME_S,cadenceRpm,speedMps,grounded)-phase
  // The animation's live clock stays intact while the rider scrubs through
  // a paused ride. Wheel and crank phases can be sought independently.
  let phase = 0, rotation = 0, time = 0
  const was = {grounded: 0, speedMps: 0}, trail = {behind: 0, drift: 0}
  /** `still` shows sharp chain links. A ride says false, as a frame can also take no
   * time while it moves. Its cadence falls to 0 in a pause. */
  function update(dtSeconds: number, speedMps: number, cadenceRpm: number, effort: number,
    drinkPhase = 0, curvature = 0, bank = root.rotation.z, grounded = 0, metres?: number,
    still = !(dtSeconds > 0)) {
    const dt = Math.max(0,dtSeconds)
    const rolled = metres ?? dt*speedMps
    time += dt
    if (grounded > 0) {
      // The clipped foot hooks the crank back for the next start. The other
      // one keeps to its spot on the road.
      // The way includes the start of a long frame, when the wheels were slower.
      const mean = metres === undefined || dt === 0 ? speedMps : Math.min(speedMps,metres/dt)
      phase = turnCrank(phase,dt,cadenceRpm,mean,grounded)%tau
      followRoad(trail,dt,was,{grounded,speedMps},metres)
      was.grounded = grounded
    } else {
      phase = (phase+dt*cadenceRpm*tau/60)%tau
      was.grounded = trail.behind = trail.drift = 0
    }
    was.speedMps = speedMps
    rotation = (rotation+rolled/tireRadius)%tau
    display(time,rotation,phase,speedMps,cadenceRpm,effort,drinkPhase,curvature,bank,grounded,trail.behind,
      still ? 0 : nextStep(phase,cadenceRpm,speedMps,grounded))
  }
  /** `step` is the way of the crank per 60 Hz frame on screen, 0 in a still picture. */
  function seek(at: {seconds: number; along: number; phase: number}, speedMps: number,
    cadenceRpm: number, effort: number, curvature: number, bank: number, drinkPhase = 0, grounded = 0, behind = 0,
    step = nextStep(at.phase,cadenceRpm,speedMps,grounded)) {
    display(at.seconds,(at.along/tireRadius)%tau,at.phase,speedMps,cadenceRpm,effort,drinkPhase,curvature,bank,grounded,behind,step)
  }
  return { root, update, seek, dispose: () => release(root) }
}

/** A floating jersey in metres, centred on the origin. View the back from +Z. */
export function createJerseyPreview(style: RiderStyle, print?: Artwork) {
  const root = new Group()
  root.name = 'Jersey preview'
  const { upper } = torso(root, style, true, print)
  const center = new Box3().setFromObject(upper).getCenter(v())
  upper.position.copy(center).negate()
  root.updateMatrixWorld()
  return { root, dispose: () => release(root) }
}

function release(root: Group) {
  root.removeFromParent()
  // The sleeve meshes and torso share one printed material.
  const disposed = new Set<Material>()
  const skeletons = new Set<Skeleton>()
  root.traverse((node) => {
    if (node instanceof SkinnedMesh) skeletons.add(node.skeleton)
    if (!(node instanceof Mesh)) return
    node.geometry.dispose()
    const { material } = node
    if (disposed.has(material)) return
    disposed.add(material)
    material.dispose()
  })
  for (const skeleton of skeletons) skeleton.dispose()
  root.clear()
}
