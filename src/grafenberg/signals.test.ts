import { DoubleSide, Group, Mesh, Raycaster, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { Batch } from '../messe/geometry'
import { kind, Part, streetMaterial } from '../paderborn/life/kit'
import { rideCamera } from '../world/rideCamera'
import { course, field } from './site.fixture'
import { greenWave, signal, type SignalHead } from './signals'
import { furniture } from './streets.json'

function signals() {
  const { material, setDusk } = streetMaterial()
  material.side = DoubleSide
  const root = new Group()
  const heads: SignalHead[] = []
  const posts = furniture
    .filter(([type]) => type === 4)
    .map(([, dx, dz, yaw]) => {
      const x = dx / 10,
        z = dz / 10
      const station = course.project({ x, z }).distance
      const p = new Part(new Batch(), x, field.ground(x, z) + 0.05, z, yaw)
      signal(heads, course, p, station)
      const mesh = new Mesh(p.batch.build().geometry, material)
      return { p, station, mesh }
    })
  const wave = greenWave(heads, root, material, course.length)
  function update(s: number, t = 0) {
    const { x, z } = course.ride(s)
    wave.update(x, z, t, s)
  }
  function at(s: number) {
    return posts.find(({ station }) => Math.round(station) === s)!
  }
  // Shoot at the actual discs, including the housing and all baffles.
  function visible(post: (typeof posts)[number], h: number, from?: Vector3, u = 0) {
    const eye = from ?? new Vector3(...post.p.point(u, h, -5))
    const target = new Vector3(...post.p.point(u, h, -0.275))
    const ray = new Raycaster(eye, target.sub(eye).normalize())
    const meshes = [post.mesh, ...root.children.filter((m) => m.visible)]
    const hit = ray.intersectObjects(meshes, false)[0]
    return (hit.object as Mesh).geometry.getAttribute('surface').getZ(hit.face!.a)
  }
  function lamps(target: number | (typeof posts)[number]) {
    const post = typeof target === 'number' ? at(target) : target
    return [3.18, 2.89, 2.6].map((h) => visible(post, h))
  }
  function dispose() {
    for (const { mesh } of posts) mesh.geometry.dispose()
    wave.dispose()
    material.dispose()
  }
  return { root, heads, posts, at, setDusk, update, visible, lamps, dispose }
}

it('keeps the existing sites, including the opposing and transverse heads, on the whole circuit', () => {
  const scene = signals()
  expect(scene.posts).toHaveLength(73)
  expect(scene.heads.map(({ station }) => Math.round(station))).toEqual([
    11, 39, 49, 152, 2593, 2654, 2679, 3260, 3330, 3758, 3827, 3859, 9989, 10693, 14450, 14494, 21766,
    21800, 21849, 21850, 21896,
  ])
  expect(scene.root.children).toHaveLength(14)
  let opposing = 0,
    transverse = 0
  for (const post of scene.posts) {
    scene.update(post.station - 34)
    const lamps = scene.lamps(post)
    const { p, mesh, station } = post
    const lane = course.at(station)
    const alignment = Math.sin(p.yaw) * lane.dx + Math.cos(p.yaw) * lane.dz
    // Do not turn any formerly red, transverse signal green.
    if (Math.abs(alignment) <= 0.72) expect(lamps).toEqual([kind.stop, 0, 0])
    if (scene.heads.some((head) => head.p === p)) {
      expect(alignment).toBeGreaterThan(0.72)
      expect(lamps).toEqual([0, 0, kind.go])
    } else {
      if (lamps[0] === kind.stop) {
        expect(lamps).toEqual([kind.stop, 0, 0])
        transverse++
      } else {
        expect(alignment).toBeLessThan(-0.72)
        expect(lamps).toEqual([0, 0, kind.go])
        opposing++
      }
      scene.update(station - 90)
      expect(scene.lamps(post)).toEqual(lamps)
    }
    // The existing railway clearance test reserves a 47 cm circle.
    const positions = mesh.geometry.getAttribute('position')
    let radius = 0
    for (let i = 0; i < positions.count; i++) {
      radius = Math.max(radius, Math.hypot(positions.getX(i) - p.x, positions.getZ(i) - p.z))
    }
    expect(radius).toBeLessThan(0.47)
  }
  expect({ opposing, transverse }).toEqual({ opposing: 21, transverse: 31 })
  // At both turns a second, nearly perpendicular head used to show green.
  for (const [main, cross] of [
    [2593, 2601],
    [10693, 10708],
  ]) {
    scene.update(main - 10)
    expect(scene.lamps(main)).toEqual([0, 0, kind.go])
    expect(scene.lamps(cross)).toEqual([kind.stop, 0, 0])
  }
  scene.dispose()
})

it('changes repeaters together, finishes red-amber at rest, and allows close starts and lap wrap', () => {
  const scene = signals()
  for (const dusk of [false, true]) {
    scene.setDusk(dusk)
    function check(s: number, t: number, expected: number[]) {
      scene.update(s, t)
      for (const mast of [3827, 3859]) expect(scene.lamps(mast)).toEqual(expected)
    }
    check(3757, 7, [kind.stop, 0, 0])
    check(3769, 8, [kind.stop, kind.stop, 0])
    check(3769, 8.99, [kind.stop, kind.stop, 0])
    check(3769, 9, [0, 0, kind.go])
    check(3864, 20, [0, 0, kind.go])
    check(3757, 22, [kind.stop, 0, 0])
    check(3815, 22, [0, 0, kind.go])
    scene.update(course.length - 60)
    expect(scene.lamps(11)).toEqual([kind.stop, 0, 0])
    scene.update(course.length - 15)
    expect(scene.lamps(11)).toEqual([0, 0, kind.go])
    scene.update(course.length + 2)
    expect(scene.lamps(11)).toEqual([0, 0, kind.go])
  }
  scene.dispose()
})

it('screens transverse red discs from ride cameras but keeps them lit along the crossing road', () => {
  const scene = signals()
  for (const [mast, station] of [
    [3545, 3534],
    [8728, 8717],
    [9199, 9189],
    [9992, 9981],
    [14475, 14464],
  ]) {
    const post = scene.at(mast)
    scene.update(station)
    expect(scene.lamps(mast)).toEqual([kind.stop, 0, 0])
    for (const view of ['chase', 'cockpit', 'wide'] as const) {
      const eye = new Vector3().copy(rideCamera(course, station, view).eye)
      for (const u of [-0.08, -0.04, 0, 0.04, 0.08])
        expect(scene.visible(post, 3.18, eye, u), [mast, view, u].join(' ')).toBe(kind.matt)
    }
  }
  for (const s of [3330, 3827, 10693, 14450]) {
    scene.update(s - 20)
    const eye = new Vector3().copy(rideCamera(course, s - 20, 'chase').eye)
    expect(scene.visible(scene.at(s), 2.6, eye)).toBe(kind.go)
  }
  scene.dispose()
})
