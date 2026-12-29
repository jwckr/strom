// The same home camera as the app. A fixed travelling speed lets the films cut
// between an uphill market square and a downhill road without changing tempo.
import { createWorld } from '../src/world/renderer'
import { exposure, pupil } from '../tools/stammfilm/exposure.mjs'
import { fps } from '../tools/welcome/routes.mjs'
import { tireRadius } from '../src/rider/bicycle'

// Integer turns over the 24 s loop keep both pedals and spokes in phase
// during the dissolve. Scenery and people still run on real seconds.
const loopSeconds = 24
const speedMps = (92 * 2 * Math.PI * tireRadius) / loopSeconds
const rpm = (34 * 60) / loopSeconds
const samples = 4
const shutter = 0.32

export async function shoot({ route, light, from, clock, frames, size, rider }) {
  // "from" is the first visible frame. The opening frames go into the tail.
  const lead = frames - loopSeconds * fps
  const canvas = document.querySelector('canvas')
  const world = await createWorld(canvas, { route, light, camera: 'chase', quality: 'high', rider })
  let blend,
    gl,
    sub = 0
  // The recorder adds this hook to its in-memory bundle only. Keep the
  // right-hand framing and shift each sample by a fraction of a pixel.
  window.filmCamera = (_, camera, renderer) => {
    gl ??= renderer.getContext()
    blend ??= exposure(renderer, size.width, size.height, samples)
    const { fullWidth, fullHeight, offsetX, offsetY, width, height } = camera.view
    const [, , dx, dy] = pupil(sub, samples, 0)
    camera.setViewOffset(fullWidth, fullHeight, offsetX + dx, offsetY + dy, width, height)
  }
  function draw(t) {
    const seconds = clock + t
    world.draw(
      (100 + t) * 1000,
      {
        distanceM: from + speedMps * t,
        speedMps,
        cadenceRpm: rpm,
        worldSeconds: seconds,
        effort: 0.6,
        moving: true,
        playback: { seconds, along: 7 + speedMps * t, phase: 1.16 + (Math.PI * rpm * t) / 30, cut: 0 },
      },
      'home',
      0,
      true,
    )
  }
  try {
    for (let i = -30; i < 0; i++) {
      draw((i - lead) / fps)
      if (i % 7 === 0) await new Promise((resolve) => requestAnimationFrame(resolve))
    }
    for (let i = 0; i < frames; i++) {
      for (sub = 0; sub < samples; sub++) {
        draw((i - lead + shutter * ((sub + 0.5) / samples - 0.5)) / fps)
        blend.sample(sub)
      }
      if (gl.isContextLost() || gl.getError()) throw Error('WebGL-Aufnahme fehlgeschlagen')
      if (canvas.width !== size.width || canvas.height !== size.height)
        throw Error('Unerwartete Größe der 3D-Szene ' + world.stats.resolution)
      await window.saveFrame(canvas.toDataURL('image/jpeg', 0.98).split(',')[1])
    }
    return { first: from, last: from + speedMps * loopSeconds, speedMps, rpm, fps, samples }
  } finally {
    blend?.dispose()
    world.dispose()
    delete window.filmCamera
  }
}
