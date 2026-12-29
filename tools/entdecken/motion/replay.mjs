import { placement } from '../../../entdecken/frame'
import { mount } from '../../../entdecken/rider'

// Exercise Chrome's MP4 decoder and the actual transparent foreground together.
// The only time source here is the decoded video's presentation timestamp.
export async function play(track) {
  const film = document.createElement('video')
  film.muted = true
  film.playsInline = true
  film.src = URL.createObjectURL(document.querySelector('input').files[0])
  const foreground = document.querySelector('canvas')
  const { rider: box } = placement(innerWidth, innerHeight)
  film.style.cssText = 'display:block;width:100vw;height:100vh'
  foreground.style.cssText = `position:absolute;left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px`
  foreground.before(film)
  const rider = mount(foreground)
  rider.resize(box.width, box.height, 2)
  // Compile the actual kit before the video clock starts. Keep RGB readback
  // and JPEG compression outside playback, including on the sample frames.
  rider.light(track[0], track[0], 0)
  for (let n = 0; n < 3; n++) {
    rider.draw(0)
    await new Promise((resolve) => requestAnimationFrame(resolve))
  }
  let largestGap = 0,
    gapAt = 0
  let last = -1,
    callbacks = 0
  const samples = []
  const ended = new Promise((resolve, reject) => {
    film.onended = resolve
    film.onerror = () => reject(Error(film.error.message))
    const tick = (_, frame) => {
      try {
        const i = Math.round(frame.mediaTime * 30)
        if (i <= last) throw Error('Non-monotonic presentation')
        const light = track[i]
        rider.light(light, light, 0)
        rider.draw(frame.mediaTime)
        if (i - last > largestGap) {
          largestGap = i - last
          gapAt = i
        }
        if (Math.floor(i / 60) > Math.floor(last / 60)) {
          const canvas = document.createElement('canvas')
          canvas.width = innerWidth
          canvas.height = innerHeight
          const ctx = canvas.getContext('2d')
          ctx.drawImage(film, 0, 0, innerWidth, innerHeight)
          ctx.drawImage(foreground, box.left, box.top, box.width, box.height)
          samples.push({ i, canvas })
        }
        last = i
        callbacks++
        film.requestVideoFrameCallback(tick)
      } catch (error) {
        reject(error)
      }
    }
    film.requestVideoFrameCallback(tick)
  })
  try {
    await Promise.all([ended, film.play()])
    const quality = film.getVideoPlaybackQuality()
    return {
      duration: film.duration,
      decoded: quality.totalVideoFrames,
      dropped: quality.droppedVideoFrames,
      callbacks,
      last,
      largestGap,
      gapAt,
      samples: samples.map(({ i, canvas }) => ({
        i,
        jpeg: canvas.toDataURL('image/jpeg', 0.94).split(',')[1],
      })),
    }
  } finally {
    rider.dispose()
    URL.revokeObjectURL(film.src)
  }
}
