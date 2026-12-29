import { Box3, Mesh, Ray, Triangle, Vector3, type SkinnedMesh } from 'three'
import { describe, expect, it } from 'vitest'
import { createRider } from './index'

const style = {
  jersey: '#ff4523',
  bike: '#f5efdf',
  skin: '#bd7855',
  helmet: '#1c2028',
  build: 'regular',
  wheels: 'aero',
} as const

// Measure both sides of each solid, including hidden end faces. All dimensions
// here are in mm and independent of the constants used to assemble the bike.
function section(mesh: Mesh, origin: Vector3, direction: Vector3) {
  const {
    index,
    attributes: { position },
  } = mesh.geometry
  const ray = new Ray(origin.multiplyScalar(0.001), direction)
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3(),
    hit = new Vector3()
  const distances = new Set<number>()
  for (let i = 0; i < index!.count; i += 3) {
    a.fromBufferAttribute(position, index!.getX(i))
    b.fromBufferAttribute(position, index!.getX(i + 1))
    c.fromBufferAttribute(position, index!.getX(i + 2))
    if (ray.intersectTriangle(a, b, c, false, hit))
      distances.add(Math.round(hit.dot(direction) * 10000) / 10)
  }
  return [...distances].sort((a, b) => a - b)
}

describe('pedal assembly', () => {
  it('seats both shafts inside the crank arms and the spindles inside the pedal bodies', () => {
    const rider = createRider(style)
    const crank = rider.root.getObjectByName('Cranks, pedals and chainrings') as Mesh
    for (const s of [-1, 1]) {
      const across = (y: number, z: number) => section(crank, new Vector3(0, y, z), new Vector3(s, 0, 0))
      const hub = across(1, 2).filter((x) => x > 50)
      expect(hub).toContain(67)
      expect(hub[0]).toBeLessThan(62)
      expect(hub.at(-1)).toBeGreaterThan(67)
      const z = -s * 172.5
      for (const offset of [-5, 5]) {
        // Arm walls, spindle start, inner sleeve, spindle end, outer sleeve.
        expect(across(0.1, z + offset)).toEqual([68, 76, 84, 125, 148, 151])
      }
      expect(across(0.1, z - s * 8)).toEqual([68, 84, 125, 151])
      const shoe = rider.root.getObjectByName(s < 0 ? 'Left shoe' : 'Right shoe')!
      const sole = shoe.getObjectByName('Carbon outsole') as Mesh
      expect(section(sole, new Vector3(-30, 8, 0), new Vector3(1, 0, 0))).toEqual([-26, 26])
      for (const x of [-11, 11]) {
        const bottom = section(sole, new Vector3(x, 0, 0), new Vector3(0, 1, 0))[0]
        const top = section(crank, new Vector3(s * (138 + x), 0, z), new Vector3(0, 1, 0)).at(-1)
        expect(bottom).toBe(7)
        expect(top).toBe(9)
      }
    }
    rider.dispose()
  })

  it('keeps both shoes outside the arms and releases the left cleat before swinging away', () => {
    const rider = createRider({ ...style, athlete: 'woman', build: 'strong', wheels: 'classic' })
    const crank = rider.root.getObjectByName('Crank')!
    for (const s of [-1, 1]) {
      const shoe = rider.root.getObjectByName(s < 0 ? 'Left shoe' : 'Right shoe')!
      const point = new Vector3()
      // Include the last contact before the plate clears the pedal.
      for (const grounded of [0, 0.04, 0.07, 0.094, 0.1, 0.12, 0.14, 0.17, 0.22, 0.35, 0.44]) {
        const phase = Math.PI / 6
        rider.seek({ seconds: 1, along: 0, phase }, 0, 0, 0, 0, 0, 0, grounded)
        rider.root.updateMatrixWorld()
        const local = crank.matrixWorld.clone().invert().multiply(shoe.matrixWorld)
        let inner = Infinity
        for (const mesh of shoe.children as Mesh[]) {
          const { position } = mesh.geometry.attributes
          for (let j = 0; j < position.count; j++) {
            point.fromBufferAttribute(position, j).applyMatrix4(mesh.matrix).applyMatrix4(local)
            inner = Math.min(inner, s * point.x)
          }
        }
        expect(inner).toBeGreaterThan(0.086)
        const center = point.setFromMatrixPosition(local)
        if (s > 0 || grounded === 0)
          expect(center.distanceTo(new Vector3(s * 0.138, 0, -s * 0.1725))).toBeLessThan(1e-6)
        else if (grounded <= 0.094) expect(Math.abs(center.x + 0.138)).toBeLessThan(0.002)
        else if (grounded === 0.17) expect(Math.hypot(center.y, center.z - 0.1725)).toBeCloseTo(0.014, 6)
      }
    }
    rider.dispose()
  })

  it('can backpedal past the loaded calf, including on tiptoe', () => {
    const rider = createRider({ ...style, build: 'strong' })
    const crank = rider.root.getObjectByName('Crank')!
    const calf = rider.root.getObjectByName('Left leg skin') as Mesh
    const {
      index,
      attributes: { position },
    } = calf.geometry
    const points = Array.from({ length: position.count }, () => new Vector3())
    const pedal = new Box3(new Vector3(-0.151, -0.009, 0.1635), new Vector3(-0.125, 0.009, 0.1815))
    const face = new Triangle()
    // The knee opens late, so include the last part of the way down.
    const poses = [0, 0.05, 0.17].flatMap((drink) => [0.76, 0.84, 0.92, 1].map((g) => [drink, g, 0]))
    // Setting off before the crank is ready, the foot falls behind and takes the calf along.
    for (const [grounded, behind] of [
      [0.94, 0.005],
      [0.79, 0.076],
      [0.71, 0.087],
    ])
      poses.push([0, grounded, behind])
    for (const [drink, grounded, behind] of poses) {
      for (let deg = 90; deg <= 150; deg += 5) {
        rider.seek(
          { seconds: 0, along: 0, phase: (deg * Math.PI) / 180 },
          0,
          0,
          0,
          0,
          0,
          drink,
          grounded,
          behind,
        )
        rider.root.updateMatrixWorld()
        const local = crank.matrixWorld.clone().invert().multiply(calf.matrixWorld)
        points.forEach((v, i) => calf.getVertexPosition(i, v).applyMatrix4(local))
        let hits = 0
        for (let i = 0; i < index!.count; i += 3) {
          face.setFromPointsAndIndices(points, index!.getX(i), index!.getX(i + 1), index!.getX(i + 2))
          if (pedal.intersectsTriangle(face)) hits++
        }
        expect(hits).toBe(0)
      }
    }
    rider.dispose()
  })

  it('keeps the right knee clear of the lower handlebar at every crank angle during a stop', () => {
    const rider = createRider({ ...style, athlete: 'woman', build: 'strong' })
    const bars = rider.root.getObjectByName('Contact points and cages') as Mesh
    const leg = rider.root.getObjectByName('Right leg skin') as Mesh
    // Locate the end of the bar in the bike's frame, just outside the end plug.
    const end = section(bars, new Vector3(220, 749, -390), new Vector3(0, 0, -1))
    expect(end[0]).toBe(407)
    const tip = new Vector3(0.215, 0.749, -end[0] / 1000)
    const points = Array.from({ length: leg.geometry.attributes.position.count }, () => new Vector3())
    const index = leg.geometry.index!
    const face = new Triangle(),
      nearest = new Vector3()
    let gap = Infinity
    for (let deg = 0; deg < 360; deg += 5) {
      for (const grounded of [0.55, 0.6, 0.65, 0.69, 0.72, 0.8, 1]) {
        rider.seek({ seconds: 1, along: 0, phase: (deg * Math.PI) / 180 }, 0, 0, 0, 0, 0, 0, grounded)
        rider.root.updateMatrixWorld()
        const local = bars.matrixWorld.clone().invert().multiply(leg.matrixWorld)
        points.forEach((v, i) => leg.getVertexPosition(i, v).applyMatrix4(local))
        for (let i = 0; i < index.count; i += 3) {
          face.setFromPointsAndIndices(points, index.getX(i), index.getX(i + 1), index.getX(i + 2))
          face.closestPointToPoint(tip, nearest)
          gap = Math.min(gap, nearest.distanceTo(tip))
        }
      }
    }
    rider.dispose()
    expect(gap).toBeGreaterThan(0.01585)
  })

  /** Angle between the left thigh and shin as seen from the front, in degrees. */
  function leftKnee(rider: ReturnType<typeof createRider>) {
    const [, hip, knee] = (rider.root.getObjectByName('Left leg') as SkinnedMesh).skeleton.bones
    const ankle = new Vector3()
    const tilt = (a: Vector3, b: Vector3) => Math.atan2(a.x - b.x, a.y - b.y)
    return (grounded: number, phase: number, drink = 0) => {
      rider.seek({ seconds: 1, along: 0, phase }, 0, 0, 0, 0, 0, drink, grounded)
      ankle.set(0, -0.433, 0).applyQuaternion(knee.quaternion).add(knee.position)
      return (Math.abs(tilt(hip.position, knee.position) - tilt(knee.position, ankle)) * 180) / Math.PI
    }
  }

  it('keeps the planted leg in line when the crank is ready for take-off', () => {
    const rider = createRider(style)
    const bend = leftKnee(rider)
    const landing = bend(0.7, 0.45),
      resting = bend(1, 0.45)
    rider.dispose()
    expect(landing).toBeLessThan(10)
    expect(resting).toBeLessThan(5)
  })

  it.each(['man', 'woman'] as const)(
    'never lets the left knee flare on the way down, wherever the crank stopped · %s',
    (athlete) => {
      for (const build of ['slim', 'regular', 'strong'] as const) {
        const rider = createRider({ ...style, athlete, build })
        const bend = leftKnee(rider)
        // Standing up, partly off the saddle, and on tiptoe with the bottle.
        for (const [drink, limit] of [
          [0, 18],
          [0.05, 20],
          [0.3, 20],
        ]) {
          let worst = 0
          for (let deg = 0; deg < 360; deg += 10)
            for (let g = 0.4; g < 1.01; g += 0.05)
              worst = Math.max(worst, bend(g, (deg * Math.PI) / 180, drink))
          expect(worst).toBeLessThan(limit)
        }
        rider.dispose()
      }
    },
  )
})
