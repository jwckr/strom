import { Raycaster } from 'three'
import { expect, it } from 'vitest'
import { createRider } from '../rider'
import { shared } from './Studio'

// Contact points and cages share one draw call. Use real intersections, including
// the edge of the caliper, where a coarse estimate by height picks the bottle.
it.each(['aero', 'classic'] as const)(
  'picks the brake, rear bottle and tape on the %s bike',
  (wheels) => {
    const rider = createRider({
      jersey: '#ff4824',
      bike: '#f5efdf',
      skin: '#bd7855',
      helmet: '#1c2028',
      build: 'regular',
      wheels,
    })
    try {
      rider.update(0, 6.6, 73, 0.32)
      rider.root.updateMatrixWorld(true)
      const mesh = rider.root.getObjectByName('Contact points and cages')!
      for (const [part, z0, z1, y0, y1] of [
        ['bike', -0.52, -0.39, 0.33, 0.47],
        ['bottle', -0.3, 0.2, 0.35, 0.7],
        ['tape', -0.58, -0.4, 0.74, 0.88],
      ] as const) {
        for (const side of [-1, 1]) {
          // Stop at the near grip so a ray through the drops cannot hit the stem.
          const ray = new Raycaster(undefined, undefined, 0, part === 'tape' ? 1.84 : Infinity)
          ray.ray.direction.set(-side, 0, 0)
          const hits = []
          for (let i = 0; i < 9; i++)
            for (let j = 0; j < 9; j++) {
              ray.ray.origin.set(side * 2, y0 + ((y1 - y0) * j) / 8, z0 + ((z1 - z0) * i) / 8)
              const hit = ray.intersectObject(mesh)[0]
              if (hit) hits.push(shared(hit))
            }
          expect(hits.length, `${part} from side ${side}`).toBeGreaterThan(2)
          expect(new Set(hits)).toEqual(new Set([part]))
        }
      }
    } finally {
      rider.dispose()
    }
  },
  30000,
)
