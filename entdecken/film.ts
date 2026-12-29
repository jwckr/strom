import type { Format } from './frame'
import { scenes } from './scenes'

export const framesPerSecond = 30
export const cycleFrames = 450
const duration = cycleFrames / framesPerSecond

/** Choose the equivalent crank position nearest to the last frame. A change of
 * scene must never rewind a leg to the start pose. 15 s contain 19 revolutions. */
export function nextBeat(previous: number, current: number) {
  const turn = duration / 19
  const difference = current - previous
  return current - Math.round(difference / turn) * turn
}

/** Each camera has its own decoder. On a wipe the next one may be a few
 * frames behind. Keep the current pedal angle through the handoff and close
 * the phase gap gradually. A stuck decoder never drives the rider's legs. */
export function rideClock() {
  let prior: { source: object; time: number } | undefined
  let elapsed = 0
  return (source: object, time: number) => {
    if (!prior || source !== prior.source) {
      prior = { source, time }
      return elapsed
    }
    const distance = time - prior.time
    prior.time = time
    const dt = distance < -duration / 2 ? distance + duration : distance
    if (dt <= 0) return elapsed
    const progress = elapsed + Math.min(dt, 0.1)
    const error = nextBeat(progress, time) - progress
    const limit = Math.min(dt, 0.1) * 0.16
    elapsed = progress + Math.min(limit, Math.max(-limit, error))
    return elapsed
  }
}

export function lightFrame(seconds: number) {
  return Math.min(cycleFrames - 1, Math.max(0, Math.floor(seconds * framesPerSecond + 0.0001)))
}

type Reel = {
  video: HTMLVideoElement
  url: string
  shown: boolean
  playing: boolean
  time: number
  callback?: number
  fallback?: number
}

/** Only the visible plates need decoders. The webp remains under each video
 * through metadata, seeking and decode. No prefetch of the other city or crop. */
export function roads(refresh: () => void) {
  const reels = new Map<number, Reel>()
  const failed = new Set<string>()
  const live = (id: number, reel: Reel) => reels.get(id) === reel

  function stop(reel: Reel) {
    reel.playing = false
    if (reel.callback !== undefined) {
      reel.video.cancelVideoFrameCallback(reel.callback)
      reel.callback = undefined
    }
    if (reel.fallback !== undefined) {
      cancelAnimationFrame(reel.fallback)
      reel.fallback = undefined
    }
    reel.video.pause()
  }

  function remove(id: number, reel: Reel) {
    reels.delete(id)
    stop(reel)
    const v = reel.video
    v.onerror = null
    v.removeAttribute('src')
    v.load()
    v.remove()
  }

  // Every film opens on its own still, which is already on screen. Starting at
  // the rider's clock instead would jump the road by up to 112 m in full view.
  // rideClock closes the remaining gap between the pedals and the new film.
  function add(id: number, plate: HTMLElement, url: string) {
    const video = document.createElement('video')
    const reel: Reel = { video, url, playing: false, shown: false, time: 0 }
    reels.set(id, reel)
    video.playsInline = true
    video.loop = video.muted = video.defaultMuted = true
    video.disablePictureInPicture = true
    video.disableRemotePlayback = true
    video.tabIndex = -1
    video.style.visibility = 'hidden'
    video.onerror = () => {
      if (!live(id, reel)) return
      failed.add(url)
      remove(id, reel)
      refresh()
    }
    video.src = url
    plate.append(video)
    return reel
  }

  function play(id: number, reel: Reel) {
    const v = reel.video
    reel.playing = true
    const show = (time: number) => {
      // Chromium can present frame zero of a loop while seeking is still true.
      if (!live(id, reel) || !reel.playing) return
      if (!reel.shown) {
        v.style.visibility = ''
        reel.shown = true
      }
      reel.time = time
      refresh()
    }
    if (typeof v.requestVideoFrameCallback === 'function') {
      const frame: VideoFrameRequestCallback = (_, data) => {
        if (!reel.playing || !live(id, reel)) return
        show(data.mediaTime)
        reel.callback = v.requestVideoFrameCallback(frame)
      }
      reel.callback = v.requestVideoFrameCallback(frame)
    } else {
      // timeupdate alone can drop to four notifications per second.
      const frame = () => {
        if (!reel.playing || !live(id, reel)) return
        // currentTime may jump before the pixels in browsers without rVFC.
        if (!v.seeking && v.readyState >= 2 && (!reel.shown || v.currentTime !== reel.time))
          show(v.currentTime)
        reel.fallback = requestAnimationFrame(frame)
      }
      reel.fallback = requestAnimationFrame(frame)
    }
    void v.play().catch(() => {
      // A quick scroll, focus change or pause also rejects a pending play().
      if (!live(id, reel) || !reel.playing || !v.paused) return
      failed.add(reel.url)
      remove(id, reel)
      refresh()
    })
  }

  return {
    select(
      ids: number[],
      format: Format,
      plates: { plate: HTMLElement; img: HTMLImageElement }[],
      running: boolean,
    ) {
      for (const [id, reel] of reels) {
        if (!ids.includes(id) || !reel.url.endsWith('-' + format + '.mp4')) remove(id, reel)
        else if (!running && reel.playing) stop(reel)
      }
      for (const id of ids) {
        const { plate, img } = plates[id]
        const url = '/panorama/' + scenes[id].id + '-' + format + '.mp4'
        const reel = reels.get(id) ?? (running && !failed.has(url) ? add(id, plate, url) : undefined)
        if (!reel) continue
        // Both picture and movie use exactly the same camera projection.
        for (const k of ['width', 'height', 'left', 'top'] as const) {
          if (reel.video.style[k] !== img.style[k]) reel.video.style[k] = img.style[k]
        }
        if (running && !reel.playing && !failed.has(url)) play(id, reel)
      }
    },
    ready(id: number) {
      const reel = reels.get(id)
      return reel?.shown ? reel : undefined
    },
    failed(id: number, format: Format) {
      return failed.has('/panorama/' + scenes[id].id + '-' + format + '.mp4')
    },
    time(id: number) {
      const reel = reels.get(id)
      if (reel?.shown) return reel.time
    },
    pause() {
      for (const reel of reels.values()) if (reel.playing) stop(reel)
    },
    retry() {
      failed.clear()
    },
    clear() {
      for (const [id, reel] of reels) remove(id, reel)
    },
  }
}
