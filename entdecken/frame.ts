import type { PerspectiveCamera } from 'three'
import type { RiderStyle } from '../src/rider'

// The same club kit as the welcome film.
export const kit: RiderStyle = {
  athlete: 'woman',
  kit: 'club',
  jersey: '#14201d',
  clubColor: '#c3fc50',
  trimColor: '#c3fc50',
  callsign: 'STROM',
  raceNumber: '26',
  helmet: '#c3fc50',
  bike: '#101514',
  tape: '#c3fc50',
  socks: '#c3fc50',
  skin: '#bd7855',
  build: 'regular',
  wheels: 'aero',
}
export const rpm = 76
export const speed = 7.5
export const effort = 0.47

export function pose(seconds: number) {
  return { seconds, along: seconds * speed, phase: 1.16 + (seconds * rpm * Math.PI) / 30 }
}

export const formats = {
  wide: { width: 2688, height: 1120, x: 0.707, y: 0.429, fov: 42.8 },
  tall: { width: 1440, height: 1440, x: 0.5, y: 0.54, fov: 60 },
}
export type Format = keyof typeof formats

export function frame(camera: PerspectiveCamera, format: Format) {
  const { width, height, x, y, fov } = formats[format]
  camera.position.set(-2.17, 1.04, 3.18)
  camera.up.set(0, 1, 0)
  camera.lookAt(0, 0.81, -0.04)
  camera.fov = fov
  camera.setViewOffset(width, height, (0.5 - x) * width, (0.5 - y) * height, width, height)
}

// A small, transparent crop around the optical axis. Its projection is
// independent of both the screen ratio and the rider's current pose.
export const crop = { width: 0.48, height: 0.72 }
export function frameRider(camera: PerspectiveCamera) {
  frame(camera, 'wide')
  const { width: w, height: h } = formats.wide
  camera.setViewOffset(
    w,
    h,
    (w - h * crop.width) / 2,
    (h * (1 - crop.height)) / 2,
    h * crop.width,
    h * crop.height,
  )
}

const focal = (fov: number) => 0.5 / Math.tan((fov * Math.PI) / 360)

export function placement(
  width: number,
  height: number,
  format: Format = width / height <= 1.12 ? 'tall' : 'wide',
) {
  const f = formats[format]
  const h = Math.min(1.22 * height, 2.45 * width, Math.max(height, (width * f.height) / f.width))
  const w = (h * f.width) / f.height
  const x = width * f.x
  const y = height * f.y
  const scale = (h * focal(f.fov)) / focal(formats.wide.fov)
  return {
    format,
    scene: { left: x - w * f.x, top: y - h * f.y, width: w, height: h },
    rider: {
      left: x - (scale * crop.width) / 2,
      top: y - (scale * crop.height) / 2,
      width: scale * crop.width,
      height: scale * crop.height,
    },
  }
}
