import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pupil, focusLens } from './exposure.mjs'
import { shots, fps } from './shots.mjs'
import { PerspectiveCamera, Vector3 } from 'three'

test('every take has distinct name, complete frames, and shutter intervals do not overlap', () => {
  assert.equal(new Set(shots.map((s) => s.id)).size, shots.length)
  for (const s of shots) {
    assert.ok(s.seconds >= 10 && s.seconds <= 14 && Number.isInteger(s.seconds * fps))
    assert.ok(s.shutter > 0 && s.shutter <= 1)
    assert.ok(s.samples >= 2 && s.samples % 2 === 0)
    assert.equal(s.start.length, 7)
    assert.equal(s.end.length, 7)
  }
})

test('pupil stays centred on the rider across all samples', () => {
  for (const s of shots) {
    for (const [a, b, c, x, y, fov, h] of [s.start, s.end]) {
      const w = 2560,
        d = 1440
      const aim = new Vector3(0, h, 0)
      let dx = 0,
        dy = 0
      for (let i = 0; i < s.samples; i++) {
        const [hx, hy, jx, jy] = pupil(i, s.samples, s.radius)
        assert.ok(Math.hypot(hx, hy) <= s.radius)
        dx += jx
        dy += jy
        const cam = new PerspectiveCamera(fov, w / d)
        cam.position.set(b, c, -a)
        cam.lookAt(aim)
        focusLens(
          cam,
          cam.position.distanceTo(aim),
          { width: w, height: d, x, y, fov },
          i,
          s.samples,
          s.radius,
        )
        cam.updateMatrixWorld()
        const projected = aim.clone().project(cam)
        assert.ok(Math.abs(((projected.x + 1) * w) / 2 - w * x + jx) < 1e-8)
        assert.ok(Math.abs(((1 - projected.y) * d) / 2 - d * y + jy) < 1e-8)
      }
      assert.equal(dx, 0)
      assert.equal(dy, 0)
    }
  }
})
