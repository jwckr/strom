import {
  BoxGeometry,
  BufferGeometry,
  Float32BufferAttribute,
  Mesh,
  MeshBasicMaterial,
  Texture,
  TextureLoader,
} from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import * as northern from '../../src/long-course'
import { createNorthBridges } from '../../src/nordbruecken'
import { circuits } from '../../src/world/course'
import { createFallback } from '../../src/world/ground'
import { offset, Path } from '../../src/world/path'
import { inspection, rider } from './inspection'
import { passages } from './passages'
import { buried } from './profile'

afterEach(() => vi.restoreAllMocks())

it('detects a post inside the ridden bend but outside its survey chord', () => {
  const course = circuits.haxterberg
  const p = course.ride(9073.52, 3.8)
  const post = new Mesh(new BoxGeometry(0.02, 0.3, 0.02), new MeshBasicMaterial())
  post.name = 'Pfosten'
  try {
    const checks = inspection(course)
    post.position.copy(offset(p, 0.93, 1))
    checks.scan(post)
    expect(checks.body).toEqual([])
    post.position.copy(offset(p, 0.8, 1))
    expect(passages(course, rider)(post)).toEqual([])
    checks.scan(post)
    expect(checks.body.join()).toMatch(/Pfosten.*907[23]/)
  } finally {
    post.geometry.dispose()
    post.material.dispose()
  }
})

it('follows a 13% descent through the last 32 cm of the prism', () => {
  const path = new Path(
    [
      { x: 0, y: 1.3, z: 0 },
      { x: 10, y: 0, z: 0 },
    ],
    false,
  )
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute([0, 0, -0.1, 0, 0, 0.1, 0, -0.01, 0], 3))
  const mesh = new Mesh(geometry, new MeshBasicMaterial())
  const scan = passages(path, rider)
  try {
    mesh.position.set(10.31, rider.floor - 0.0402, 0)
    expect(scan(mesh)).toEqual([{ name: '', metres: [0] }])
    mesh.position.x = 10.33
    expect(scan(mesh)).toEqual([])
  } finally {
    geometry.dispose()
    mesh.material.dispose()
  }
})

it('actually crosses below the Flughafenbrücke on both legs, including when culled', () => {
  vi.spyOn(TextureLoader.prototype, 'load').mockImplementation(() => new Texture<HTMLImageElement>())
  const course = circuits.long
  const terrain = createFallback(course)
  const bridges = createNorthBridges(northern, terrain.ground)
  try {
    expect(passages(course, rider)(bridges.root)).toEqual([])
    const airport = bridges.root.getObjectByName('Flughafenbrücke')!
    // Raise the probe above the bottom chord. Neither the outbound nor
    // returning low road should disappear by projecting to a single XZ hit.
    const overhead = passages(course, { ...rider, height: 8 })(airport).flatMap((hit) => hit.metres)
    for (const { from, to } of northern.shared)
      expect(overhead.some((s) => from <= s && s <= to)).toBe(true)
  } finally {
    bridges.dispose()
    terrain.dispose()
  }
}, 15000)

it('locates both ends and the peak of a raised terrain triangle between nodes on a grade', () => {
  const path = new Path(
    [
      { x: 0, y: 0, z: 0 },
      { x: 8, y: 6, z: 0 },
    ],
    false,
  )
  const geometry = new BufferGeometry()
  // At z=0 the surface is at y=4 between x=2 and x=6.
  geometry.setAttribute('position', new Float32BufferAttribute([0, 2, -1, 8, 2, -1, 4, 2, 1], 3))
  const mesh = new Mesh(geometry)
  mesh.position.y = 2
  try {
    expect(buried(path, mesh, 1)).toEqual([{ from: 2.5, to: 5, peak: 2.5, height: 2.5 }])
  } finally {
    geometry.dispose()
  }
})
