import { createWorld } from '../../src/world/renderer'
import { circuits } from '../../src/world/course'
import { offset } from '../../src/world/path'
import { kit } from '../../entdecken/frame'
import { focusLens, exposure } from './exposure.mjs'
import { fps } from './shots.mjs'

// A weighted chord filters the sharp changes in tangent at survey points,
// but the focus stays on the actual rider, including the grade of the road.
function compose(camera, path, s, shot, t, width, height, i, samples) {
  const u = t / shot.seconds
  const w = u + 0.45 * u * (1 - u) * (2 * u - 1)
  const [ahead, right, up, x, y, fov, aim] = shot.start.map((v, i) => v + w * (shot.end[i] - v))
  const p = path.at(s, 4)
  let dx = 0,
    dz = 0
  for (let i = -12; i <= 12; i++) {
    const q = path.at(s + i, 6)
    const weight = Math.exp(-0.018 * i * i)
    dx += q.dx * weight
    dz += q.dz * weight
  }
  const norm = Math.hypot(dx, dz)
  const eye = offset(
    { ...p, dx: dx / norm, dz: dz / norm },
    right,
    up + (ahead * path.grade(s)) / 100,
    ahead,
  )
  camera.position.set(eye.x, eye.y, eye.z)
  camera.lookAt(p.x, p.y + aim, p.z)
  focusLens(
    camera,
    Math.hypot(p.x - eye.x, p.y + aim - eye.y, p.z - eye.z),
    { width, height, x, y, fov },
    i,
    samples,
    shot.radius,
  )
}

export async function shoot(shot, indices, samples) {
  const { route, light, from, speed, clock, rpm, effort, finish } = shot
  const path = circuits[route]
  const canvas = document.querySelector('canvas')
  const world = await createWorld(canvas, {
    route,
    light,
    camera: 'chase',
    quality: 'high',
    rider: kit,
    finishPlan: finish ? { startM: finish - 1000, targetKm: 1, targetMinutes: 0 } : undefined,
  })
  let time = 0,
    sub = 0,
    blend,
    gl
  window.compose = (camera, renderer) => {
    gl ??= renderer.getContext()
    if (samples > 1) blend ??= exposure(renderer, canvas.width, canvas.height, samples)
    compose(camera, path, from + speed * time, shot, time, canvas.width, canvas.height, sub, samples)
  }
  function draw(t) {
    time = t
    const seconds = clock + t
    world.draw(
      (100 + t) * 1000,
      {
        distanceM: from + speed * t,
        speedMps: speed,
        worldSeconds: seconds,
        rideSeconds: seconds,
        cadenceRpm: rpm,
        effort,
        moving: true,
        finish: finish ? { line: finish, since: 0 } : undefined,
        playback: { seconds, along: 7 + speed * t, phase: 1.16 + (Math.PI * rpm * t) / 30, cut: 0 },
      },
      'ride',
      0,
      true,
    )
  }
  try {
    for (let i = -5; i < 0; i++) {
      draw(i / fps)
      await new Promise((resolve) => requestAnimationFrame(resolve))
    }
    for (const i of indices) {
      for (sub = 0; sub < samples; sub++) {
        draw((i + shot.shutter * ((sub + 0.5) / samples - 0.5)) / fps)
        blend?.sample(sub)
      }
      if (gl.isContextLost() || gl.getError()) throw Error('WebGL-Aufnahme fehlgeschlagen')
      if (canvas.width !== innerWidth || canvas.height !== innerHeight)
        throw Error(world.stats.resolution)
      const url = samples > 1 ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.94)
      await window.save(i, url.split(',')[1])
    }
    return { stats: world.stats, kit }
  } finally {
    blend?.dispose()
    world.dispose()
  }
}
