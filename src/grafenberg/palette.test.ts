import { BufferGeometry, Float32BufferAttribute } from 'three'
import { expect, it } from 'vitest'
import { palette } from './palette'

it('matches paint around a corner, separating roofs and houses that touch at a point', () => {
  const geometry = new BufferGeometry()
  const corners = [
    [0, 0, 0],
    [4, 0, 0],
    [4, 3, 0],
    [4, 0, -3],
    [0, 3, 0],
    [0, 4, -2],
    [-2, 0, 1],
    [-1, 4, 0],
  ]
  const faces = [
    [0, 1, 2],
    [2, 1, 3],
    [0, 2, 4],
    [4, 2, 5],
    [0, 6, 7],
  ]
  geometry.setAttribute(
    'position',
    new Float32BufferAttribute(
      faces.flatMap((f) => f.flatMap((i) => corners[i])),
      3,
    ),
  )
  geometry.computeVertexNormals()
  geometry.setAttribute(
    'uv',
    new Float32BufferAttribute(
      faces.flatMap((_, i) => [i * 0.2, 0, i * 0.2 + 0.18, 0, i * 0.2 + 0.18, 1]),
      2,
    ),
  )
  const pixels = new Uint8ClampedArray(100 * 100 * 4)
  const paints = [
    [223, 208, 186],
    [90, 63, 61],
    [223, 208, 186],
    [180, 85, 68],
    [120, 128, 148],
  ]
  for (let i = 0; i < 10000; i++) pixels.set(paints[Math.floor((i % 100) / 20)], 4 * i)
  const colour = palette(geometry, pixels, 100)
  expect(colour(0)).toEqual(colour(3))
  expect(colour(0)?.red).toBeGreaterThan(205)
  expect(colour(9)?.green).toBeCloseTo(85)
  expect(colour(12)?.blue).toBeCloseTo(148)
  geometry.dispose()
})
