import { test, expect, vi } from 'vitest'
import { roads } from '../../entdecken/film'

test('a presented first frame survives the loop seek; the clock fallback waits for real pixels', () => {
  let videoFrame: VideoFrameRequestCallback
  let next: FrameRequestCallback
  const video = {
    style: {},
    seeking: false,
    readyState: 2,
    currentTime: 449 / 30,
    play: async () => {},
    pause: () => {},
    requestVideoFrameCallback: (frame: VideoFrameRequestCallback) => {
      videoFrame = frame
      return 0
    },
    cancelVideoFrameCallback: () => {},
  }
  vi.stubGlobal('document', { createElement: () => video })
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
    next = fn
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', () => {})
  const plates = [{ plate: { append: () => {} }, img: { style: {} } }] as unknown as Parameters<
    ReturnType<typeof roads>['select']
  >[2]
  try {
    const films = roads(() => {})
    films.select([0], 'wide', plates, true)
    const present = (mediaTime: number) => videoFrame(0, { mediaTime } as VideoFrameCallbackMetadata)
    // A real presented frame takes precedence over a delayed seeking flag.
    video.seeking = true
    present(0)
    expect.soft(films.time(0)).toBe(0)
    video.seeking = false
    present(449 / 30)
    expect(films.time(0)).toBeCloseTo(449 / 30)
    video.seeking = true
    video.currentTime = 0
    present(0)
    expect.soft(films.time(0)).toBe(0)
    films.pause()
    video.seeking = false
    video.currentTime = 449 / 30
    Reflect.deleteProperty(video, 'requestVideoFrameCallback')
    films.select([0], 'wide', plates, true)
    next!(0)
    video.seeking = true
    video.currentTime = 0
    next!(1)
    expect(films.time(0)).toBeCloseTo(449 / 30)
    video.seeking = false
    next!(2)
    expect(films.time(0)).toBe(0)
    films.pause()
  } finally {
    vi.unstubAllGlobals()
  }
})
