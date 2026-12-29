import { Mesh, ShaderLib, Vector3, type MeshStandardMaterial } from 'three'
import { afterAll, describe, expect, it } from 'vitest'
import {
  chain,
  chainLinks,
  chainring,
  clarity,
  cogMarks,
  glint,
  jockeyMarks,
  lowerLink,
  plate,
  ringLinks,
  runLinks,
  upperLink,
} from './drive'
import { createRider, type RiderStyle } from './index'
import { turnCrank } from './halt'

const tau = 2 * Math.PI
const style: RiderStyle = {
  jersey: '#ff4523',
  bike: '#f5efdf',
  skin: '#bd7855',
  helmet: '#1c2028',
  build: 'regular',
  wheels: 'aero',
}
type Uniforms = Record<string, { value: unknown }>

function parts(rider: ReturnType<typeof createRider>) {
  const mesh = rider.root.getObjectByName('Rear mech, cassette and chain') as Mesh<
    Mesh['geometry'],
    MeshStandardMaterial
  >
  const { uniforms, vertexShader, fragmentShader } = ShaderLib.standard
  const shader = { uniforms: { ...uniforms } as Uniforms, vertexShader, fragmentShader }
  mesh.material.onBeforeCompile(shader as never, {} as never)
  return {
    mesh,
    shader,
    turn: () => shader.uniforms.driveTurn.value as number,
    clear: () => [...(shader.uniforms.driveClear.value as number[])],
    crank: () => rider.root.getObjectByName('Crank')!.rotation.x,
    wheel: () => rider.root.getObjectByName('Rear wheel')!.rotation.x,
  }
}

const riders = (['man', 'woman'] as const).map((athlete) => {
  const rider = createRider({ ...style, athlete })
  return { athlete, rider, ...parts(rider) }
})
afterAll(() => riders.forEach(({ rider }) => rider.dispose()))
const { rider, mesh, shader, turn, clear, crank, wheel } = riders[0]

/** Vertices of one kind: position, centre of the tube and place along the chain. */
function marked(kind: number) {
  const { position, driveMark, driveCentre } = mesh.geometry.attributes
  return Array.from({ length: position.count }, (_, i) => i)
    .filter((i) => driveMark.getX(i) === kind)
    .map((i) => ({
      at: driveMark.getY(i),
      point: new Vector3().fromBufferAttribute(position, i),
      centre: new Vector3().fromBufferAttribute(driveCentre, i),
    }))
}

describe('chain drive', () => {
  it('marks every vertex and closes the chain on a whole number of links and glints', () => {
    const { position, driveMark, driveCentre } = mesh.geometry.attributes
    expect(driveMark.count).toBe(position.count)
    expect(driveCentre.count).toBe(position.count)
    for (const { array } of [driveMark, driveCentre]) expect(array.every(Number.isFinite)).toBe(true)
    const tube = marked(chain)
    const ends = [tube[0], tube.at(-1)!]
    expect(ends[0].centre.distanceTo(ends[1].centre)).toBeLessThan(1e-6)
    expect(ends[1].at - ends[0].at).toBe(chainLinks)
    // A replay only knows the angle of the crank. Nothing may jump as it wraps.
    for (const n of [chainLinks, chainring]) expect(n % glint).toBe(0)
    for (const { around, perTurn } of [cogMarks, jockeyMarks])
      expect(Number.isInteger(around) && Number.isInteger(perTurn)).toBe(true)
  })

  it('moves the chain with the teeth of the ring, the cog and both jockeys', () => {
    const pitch = (tau * 0.102) / chainring
    const rows = marked(chain).filter((_, i) => i % 6 === 0)
    const speeds: { z: number; y: number; error: number }[] = []
    // 54 points of the path. Its caps follow.
    for (let i = 1; i < 54; i++) {
      const [a, b] = [rows[i - 1], rows[i]]
      expect(b.at).toBeGreaterThan(a.at)
      const error = a.centre.distanceTo(b.centre) / (b.at - a.at) / pitch - 1
      speeds.push({ z: b.centre.z, y: b.centre.y, error })
    }
    // Only the short run inside the cage absorbs the rounding to whole links.
    const odd = speeds.filter(({ error }) => Math.abs(error) > 0.01)
    expect(odd).toHaveLength(1)
    expect(odd[0].z).toBeGreaterThan(0.48)
    expect(odd[0].y).toBeLessThan(0.24)
    expect(Math.abs(cogMarks.perTurn / cogMarks.around / (102 / 44) - 1)).toBeLessThan(0.01)
    expect(Math.abs(jockeyMarks.perTurn / jockeyMarks.around / (102 / 24.5) - 1)).toBeLessThan(0.025)
    expect(ringLinks / chainring).toBeCloseTo(0.5)
  })

  it.each([
    ['upper', upperLink],
    ['lower', lowerLink],
  ] as const)('carries the links of the %s run along the chain without leaving it', (_, kind) => {
    const links = marked(kind)
    expect(links).toHaveLength(runLinks * 26)
    const runs = shader.uniforms.driveRuns.value as Vector3[]
    const run = runs[kind === upperLink ? 0 : 1]
    const path = marked(chain)
    const [a, b] = [links[0], links.at(-1)!]
    expect(b.at - a.at).toBeCloseTo(runLinks - 1 + plate, 4)
    // The way of one link in space is one link along the chain, so the colours stay on it.
    for (const { at, centre } of links)
      expect(centre.distanceTo(a.centre.clone().addScaledVector(run, at - a.at))).toBeLessThan(1e-6)
    // Half a link beyond either end it still overlaps the arc.
    for (const end of [a.centre.clone().addScaledVector(run, -0.5), b.centre]) {
      let best = Infinity
      for (let i = 6; i < 54 * 6; i += 6) {
        const [p, q] = [path[i - 6].centre, path[i].centre]
        const way = q.clone().sub(p)
        const t = Math.min(1, Math.max(0, end.clone().sub(p).dot(way) / way.lengthSq()))
        best = Math.min(best, end.distanceTo(p.clone().addScaledVector(way, t)))
      }
      expect(best).toBeLessThan(0.001)
    }
  })

  it.each(riders.map((r) => [r.athlete, r] as const))(
    'follows the crank of the %s, not the wheel',
    (_, r) => {
      const start = r.wheel()
      r.rider.update(1, 11, 0, 0)
      expect(r.wheel()).not.toBeCloseTo(start)
      expect(r.turn()).toBe(0)
      r.rider.update(0.1, 11, 90, 0.5)
      expect(r.turn()).toBeCloseTo(0.15)
      expect(r.crank()).toBeCloseTo(-0.15 * tau)
      // Paused, then freewheeling again.
      r.rider.update(0, 0, 0, 0)
      r.rider.update(0.4, 9, 0, 0)
      expect(r.turn()).toBeCloseTo(0.15)
      expect(r.clear()).toEqual([1, 1, 1, 1])
    },
  )

  it('shows the same drive for the same instant of a replay, in any order', () => {
    const at = (phase: number) => ({ seconds: 3, along: 20, phase })
    const seen = (phase: number, cadence: number, grounded = 0) => {
      rider.seek(at(phase), grounded ? 0 : 8, cadence, 0.4, 0, 0, 0, grounded)
      return [turn(), ...clear()]
    }
    const first = [seen(1, 85), seen(5, 40), seen(2, 0, 1)]
    expect([seen(2, 0, 1), seen(5, 40), seen(1, 85)]).toEqual(first.reverse())
    // One whole turn moves all patterns by whole marks.
    const [end] = seen(tau - 1e-6, 85)
    const [begin] = seen(0, 85)
    for (const n of [chainring, chainring / glint, cogMarks.perTurn, jockeyMarks.perTurn])
      expect(Math.abs(n * (end - begin) - n)).toBeLessThan(1e-4)
  })

  it('turns back with the free crank at a stop and lies still once the foot stands', () => {
    const live = createRider(style)
    const drive = parts(live)
    live.update(0.5, 6, 60, 0.3)
    let last = 0.5,
      back = 0
    for (let i = 0; i < 180; i++) {
      live.update(1 / 60, 0, 0, 0, 0, 0, 0, Math.min(1, i / 114))
      expect(drive.turn()).toBeCloseTo((((-drive.crank() / tau) % 1) + 1) % 1, 9)
      const step = ((drive.turn() - last + 1.5) % 1) - 0.5
      expect(step).toBeLessThan(1e-9)
      // The fast part of the way back is blurred like pedalling.
      if (step * chainring * 2 < -0.5) expect(drive.clear()[0]).toBeLessThan(0.05)
      back += step
      last = drive.turn()
    }
    expect(back).toBeLessThan(-0.1)
    expect(drive.clear()[0]).toBeCloseTo(1, 2)
    live.dispose()
  })

  it('never shows a pattern that seems to run backwards at 30 or 60 frames per second', () => {
    const patterns = [chainring, chainring / glint, cogMarks.perTurn, jockeyMarks.perTurn]
    for (let rpm = 0; rpm <= 220; rpm++) {
      const step = turnCrank(0, 1 / 60, rpm, 8, 0)
      patterns.forEach((perTurn) => {
        const cycles = (rpm / 60 / 30) * perTurn
        const clear = clarity(perTurn, step)
        if (cycles >= 0.48) expect(clear).toBe(0)
        expect(clarity(perTurn, -step)).toBe(clear)
      })
      // Up to a hard sprint something still travels along the chain.
      if (rpm <= 120) expect(clarity(patterns[1], step)).toBeGreaterThan(0.6)
      if (rpm <= 85) expect(clarity(patterns[2], step)).toBeGreaterThan(0.6)
    }
    expect(clarity(chainring, 0)).toBe(1)
  })

  it('patches the standard shader in both stages and stays in one mesh and shadow', () => {
    expect(shader.vertexShader).toContain('vDrive = driveMark;')
    expect(shader.fragmentShader).toContain('driveStripes(link,')
    expect(mesh.castShadow && mesh.receiveShadow).toBe(true)
    expect(mesh.material.customProgramCacheKey()).toBe('rider-drive')
    // Two riders share the program but not their crank angle.
    riders[1].rider.seek({ seconds: 0, along: 0, phase: 1 }, 8, 80, 0.3, 0, 0)
    rider.seek({ seconds: 0, along: 0, phase: 2 }, 8, 80, 0.3, 0, 0)
    expect(riders[1].turn()).toBeCloseTo(1 / tau)
    expect(turn()).toBeCloseTo(2 / tau)
    expect(crank()).toBeCloseTo(-2)
    expect(wheel()).toBeCloseTo(0)
  })
})
