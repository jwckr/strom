import { describe, expect, it } from 'vitest'
import { PerspectiveCamera, Vector3 } from 'three'
import { lean, measure } from './lanes'
import { floor } from './LaneControls'
import { studioLayout } from './studioLayout'

describe('studio framing', () => {
  it.each([
    [320, 480, true, true],
    [508, 780, true, false],
    [568, 320, false, true],
    [665, 410, false, false],
    [680, 768, false, false],
    [720, 380, false, true],
    [860, 435, false, true],
    [1280, 744, false, false],
    [1440, 900, false, false],
  ] as const)('leaves room for rider and controls at %i × %i', (width, height, stacked, textOnly) => {
    const size = measure(width, height)
    const shelf = floor(size).top
    const layout = studioLayout(size, shelf)
    expect(layout.stacked).toBe(stacked)
    expect(layout.textOnly).toBe(textOnly)
    const { copy, controlsBottom, frame } = layout
    expect(height - copy.bottom).toBeLessThan(shelf - (textOnly ? 0 : 116) * size.u)
    if (stacked) {
      expect(frame.y + frame.height / 2).toBeLessThanOrEqual(height - controlsBottom - 39)
      expect(frame.x).toBe(width / 2)
    } else {
      expect(frame.x - frame.width / 2).toBeGreaterThan(width / 2)
      expect(frame.y + frame.height / 2).toBeLessThan(shelf + 45 * size.u)
    }
  })
  it('keeps the bicycle inside the far plane even as the window shrinks', () => {
    let max = 0
    for (const w of [132, 320, 568, 665, 679, 680, 704, 1040, 1290, 1720])
      for (let h = 145; h <= 1300; h += 13) {
        const size = measure(w, h)
        const { frame } = studioLayout(size, floor(size).top)
        max = Math.max(max, (3.15 * h) / frame.height, (3.3 * h) / frame.width)
      }
    expect(max).toBeLessThan(22)
  })
})

/** In a straight-on view the wheels can look clear even when the rear tyre runs through the
 * last shirt on the way round. Use the actual perspective, down to the height of the hub. */
it.each([
  [1080, 595],
  [1120, 630],
  [1280, 744],
  [1440, 900],
  [1520, 694],
  [1600, 1120],
  [1920, 1080],
] as const)('keeps the wheels beside the jersey rack while turning at %i × %i', (width, height) => {
  const size = measure(width, height)
  const shelf = floor(size).top
  const { frame, compact, hanger } = studioLayout(size, shelf)
  expect(compact).toBe(false)
  const distance = Math.max((3.15 * height) / frame.height, (3.3 * height) / frame.width)
  const camera = new PerspectiveCamera(33, 1, 0.04, 24)
  camera.setViewOffset(width, height, width / 2 - frame.x, height / 2 - frame.y, width, height)
  camera.position.set(0, 0.775 + 0.274, distance)
  camera.lookAt(0, 0.775, 0)
  camera.updateMatrixWorld()
  // 7 choices. Include hover magnification and offset of the last hanger.
  const right = (250 + 62 * lean + 15) * size.u + 7 * hanger
  const top = shelf - 107 * size.u
  const p = new Vector3()
  let nearest = Infinity
  for (let i = 0; i < 64; i++) {
    const turn = (i * Math.PI) / 64
    // The front tyre traces the same arc half a turn later.
    for (let j = 0; j < 64; j++) {
      const a = (j * Math.PI) / 32
      const reach = 0.502 + 0.34 * Math.cos(a)
      p.set(-reach * Math.sin(turn), 0.34 + 0.34 * Math.sin(a), reach * Math.cos(turn)).project(camera)
      const x = ((p.x + 1) * width) / 2
      const y = ((1 - p.y) * height) / 2
      nearest = Math.min(nearest, Math.max(x - right, top - y), shelf - y, x)
    }
  }
  expect(nearest).toBeGreaterThan(7 * size.u)
})
