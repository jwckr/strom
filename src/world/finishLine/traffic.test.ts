import { Box2, SkinnedMesh, Vector2, Vector3 } from 'three'
import { assert, expect, it } from 'vitest'
import { createCyclingLife } from '../../cycling-life'
import { circuits } from '../course'
import { body, gather } from '../finishCrowd/sites'
import { finishGeometry } from './model'
import { placement, slip } from './placement'
import { surveyed, terrain } from './terrain.fixture'

const course = circuits.long

// Independent of the survey boxes. Project all the animated vertices and the
// complete mast meshes into a common frame at the fork, including the base plates.
for (const kind of ['Rückfall', 'DGM1'] as const)
  it.skipIf(kind === 'DGM1' && !surveyed(course))(
    `keeps both flags and the audience clear of the last oncoming bicycle on ${kind}`,
    { timeout: 30_000 },
    async () => {
      const ground = await terrain(course, kind)
      const life = createCyclingLife(course, ground)
      const model = finishGeometry()
      const lap = course.length
      const origin = course.ride(lap, 3.8)
      const point = new Vector2()
      const project = (p: { x: number; z: number }) =>
        point.set(
          (p.z - origin.z) * origin.dx - (p.x - origin.x) * origin.dz,
          (p.z - origin.z) * origin.dz + (p.x - origin.x) * origin.dx,
        )
      try {
        life.update(origin.x, origin.z, 0, lap)
        const v = new Vector3()
        // The player stops at the seam. The commuter rides right up to the
        // despawn threshold. Keep the end point and fractional goals on both sides.
        for (const relative of [
          1,
          0,
          -0.00001,
          -0.04,
          ...Array.from({ length: 64 }, (_, k) => -(k + 1) / 4),
        ]) {
          const time = (98 - relative) / 5.7
          life.update(origin.x, origin.z, time, lap)
          life.root.updateMatrixWorld(true)
          const bike = life.root.children.find(
            (m): m is SkinnedMesh => m.visible && m instanceof SkinnedMesh,
          )
          expect(life.root.visible).toBe(true)
          assert.isDefined(bike)
          const bounds = new Box2()
          for (let i = 0; i < bike.geometry.attributes.position.count; i++)
            bounds.expandByPoint(project(bike.getVertexPosition(i, v).applyMatrix4(bike.matrixWorld)))
          expect(bounds.isEmpty()).toBe(false)
          for (const shift of [-slip, 0, slip]) {
            const at = lap + relative + shift
            const f = placement(course, at, ground)
            expect(f.masts.map((m) => m.side)).toEqual([-1, 1])
            for (const mast of f.masts) {
              model.write(course, { ...f, masts: [mast] })
              const { position } = model.geometry.attributes
              const flag = new Box2()
              for (let i = 0; i < model.triangles.masts * 2; i++)
                flag.expandByPoint(project(v.fromBufferAttribute(position, i)))
              expect(flag.isEmpty()).toBe(false)
              expect(bounds.intersectsBox(flag), `goal ${at}, t=${time}`).toBe(false)
            }
            const spectators = gather(course, at, ground)
            expect(spectators.length).toBeGreaterThan(0)
            for (const p of spectators)
              expect(bounds.distanceToPoint(project(p))).toBeGreaterThan(body.reach)
          }
        }
      } finally {
        model.geometry.dispose()
        life.dispose()
      }
    },
  )
