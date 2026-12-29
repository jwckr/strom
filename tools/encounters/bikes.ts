import { Box3, Mesh, MeshStandardMaterial, Vector3 } from 'three'
import { createModel } from '../../src/cycling-life/model'
import { createTraffic, type Cyclist, type Ground, type Style } from '../../src/cycling-life/traffic'
import { createRider } from '../../src/rider'
import type { Circuit } from '../../src/world/course'
import { bankAngle, bendAt, MAX_BANK } from '../../src/world/cornering'
import { segments } from '../../src/world/fallback/segments'
import { clamp, horizontal, wrap, type Section } from '../../src/world/path'

export const player = { left: 0.6, right: 0.75, length: 1.1, height: 2.2, floor: -0.15 }

function makeRider(athlete: 'woman' | 'man') {
  return createRider({
    athlete,
    build: 'strong',
    wheels: 'aero',
    jersey: '#ff4824',
    bike: '#f5efdf',
    helmet: '#1c2028',
    skin: '#bd7855',
  })
}

// The renderer rolls the bike up to 0.23 rad. Pitch in YXZ does not change
// its lateral projection. Bound every intermediate roll without combining
// the width of the bars with the height of the helmet.
export function athlete() {
  const v = new Vector3()
  let left = 0,
    right = 0,
    length = 0,
    height = 0
  for (const sex of ['woman', 'man'] as const) {
    const rider = makeRider(sex)
    try {
      for (let frame = 0; frame < 48; frame++) {
        // One sprint revolution, then a bottle reach, sip and return.
        rider.update(1 / 24, 12, 90, 1, Math.max(0, frame - 16) / 32)
        rider.root.updateMatrixWorld(true)
        rider.root.traverse((mesh) => {
          if (!(mesh instanceof Mesh)) return
          for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
            mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld)
            const lean = Math.abs(v.y) * Math.sin(MAX_BANK)
            left = Math.max(left, Math.max(0, -v.x) + lean)
            right = Math.max(right, Math.max(0, v.x) + lean)
            length = Math.max(length, Math.abs(v.z))
            height = Math.max(height, v.y)
          }
        })
      }
    } finally {
      rider.dispose()
    }
  }
  return { left, right, length, height }
}

function bicycle(style: Style) {
  const material = new MeshStandardMaterial()
  const model = createModel(style, material)
  const bounds = new Box3()
  try {
    for (let i = 0; i < 32; i++) {
      const pose = {
        style,
        x: 0,
        y: 0,
        z: 0,
        pitch: 0,
        yaw: 0,
        roll: 0,
        seed: 0,
        station: 0,
        travel: i * 0.36,
        greeting: style === 'road' ? (i % 3) / 2 : 0,
      }
      model.pose(pose, 1, i)
      model.mesh.updateMatrixWorld(true)
      bounds.expandByObject(model.mesh, true)
    }
    return bounds.expandByScalar(0.015)
  } finally {
    model.dispose()
    material.dispose()
  }
}

export function fleet() {
  return {
    road: bicycle('road'),
    commuter: bicycle('commuter'),
    courier: bicycle('courier'),
    gravel: bicycle('gravel'),
    market: bicycle('market'),
  }
}

// Conservative horizontal support in either direction of travel. Include
// pitch and roll, then rotate onto the rider's axes. A yaw difference of
// pi leaves both projections unchanged. This covers overtaking on the same
// line even though the current schedule sends oncoming bicycles only.
export function footprint(a: Cyclist, box: Box3) {
  const x = Math.max(-box.min.x, box.max.x),
    z = Math.max(-box.min.z, box.max.z)
  const roll = Math.abs(Math.sin(a.roll)),
    pitch = Math.abs(Math.sin(a.pitch))
  const y = box.max.y + x * roll
  return {
    a,
    sin: Math.sin(a.yaw),
    cos: Math.cos(a.yaw),
    width: x + box.max.y * roll,
    length: z + y * pitch,
    bottom: a.y + box.min.y - x * roll - z * pitch,
    top: a.y + y + z * pitch,
  }
}

export function separation(p: Section, bike: ReturnType<typeof footprint>) {
  const { a, sin, cos, width, length } = bike
  const u = a.x - p.x,
    v = a.z - p.z
  const across = p.dx * v - p.dz * u
  const along = p.dx * u + p.dz * v
  const c = Math.abs(p.dx * sin + p.dz * cos)
  const s = Math.abs(p.dx * cos - p.dz * sin)
  // 25 cm longitudinal reserve for half-steps on BOTH paths.
  return Math.max(
    Math.abs(across) - (across < 0 ? player.left : player.right) - c * width - s * length,
    Math.abs(along) - player.length - 0.25 - s * width - c * length,
    bike.bottom - p.y - player.height,
    p.y + player.floor - bike.top,
  )
}

// A fixed player at the entrance lets each bicycle traverse its entire
// approach. Pair every pose with ALL rider positions in that activation
// window, independent of speed or pauses. The reverse pass on the shared
// dike may be just 62 cm away but cannot activate this same bicycle.
export function encounters(course: Circuit, ground: Ground, models: ReturnType<typeof fleet>) {
  const sample = createTraffic(course, ground)
  const nearby = segments(course.points, 4)
  const frames = new Map<number, Section[]>()
  function riders(i: number) {
    let line = frames.get(i)
    if (!line) {
      const start = course.distances[i],
        span = course.distances[i + 1] - start
      const steps = Math.ceil(span / 0.2)
      line = Array.from({ length: steps + 1 }, (_, j) => course.ride(start + (span * j) / steps, 3.8))
      frames.set(i, line)
    }
    return line
  }
  let events = 0,
    count = 0,
    seconds = 0,
    poses = 0
  const checked = new Set<number>()
  const previous = new Map<number, Cyclist>()
  const closest = { gap: Infinity, rider: 0, station: 0, style: '', time: 0 }
  function compare(a: Cyclist, entry: number, time: number) {
    poses++
    const last = previous.get(a.seed)
    if (last && horizontal(last, a) > 0.25) throw new Error('Cyclist jumped at ' + a.station)
    previous.set(a.seed, a)
    const bike = footprint(a, models[a.style])
    for (const e of nearby(a.x, a.z)) {
      if (course.distances[e.index] > entry + 160 || course.distances[e.index + 1] < entry - 2) continue
      const x = a.x - e.a.x,
        z = a.z - e.a.z
      const t = clamp((x * e.dx + z * e.dz) * e.inv, 0, 1)
      if ((x - t * e.dx) ** 2 + (z - t * e.dz) ** 2 > 4 ** 2) continue
      for (const p of riders(e.index)) {
        if (p.distance < entry - 2 || p.distance > entry + 160) continue
        const gap = separation(p, bike)
        if (!Number.isFinite(gap)) throw new Error('Invalid pose at ' + a.station)
        if (Math.abs(p.distance - a.station) < 0.2) checked.add(a.seed)
        if (gap < closest.gap)
          Object.assign(closest, { gap, rider: p.distance, station: a.station, style: a.style, time })
      }
    }
  }
  for (let entry = 0; entry < course.length; entry++) {
    const p = course.at(entry)
    const bikes = sample(p.x, p.z, seconds)
    if (!bikes.length) continue
    events++
    count += bikes.length
    for (let i = 0; ; i++) {
      // Sample at ride frequency. On the descent from the tower a rider
      // already covers 26 cm in 1/40 second before allowing for corners.
      const time = i / 60
      const active = sample(p.x, p.z, seconds + time)
      if (!active.length) break
      if (time > 60) throw new Error('Cyclists did not pass at ' + entry)
      for (const a of active) compare(a, entry, time)
    }
    seconds += 61
  }
  return { events, count, checked: checked.size, poses, closest }
}

type Frame = { p: Section; a: Cyclist; time: number }

// Replay the closest pass in the player's yaw frame. Measure
// skinned vertices, not bind-pose boxes or the painted contact shadows.
function replay(course: Circuit, speed: number, frames: Frame[]) {
  if (!frames.length) throw new Error('Empty replay')
  const rider = makeRider('man')
  const material = new MeshStandardMaterial()
  const model = createModel(frames[0].a.style, material)
  let lateral = Infinity,
    last = 0
  try {
    for (const { p, a, time } of frames) {
      const bend = bendAt(course, p.distance)
      rider.root.rotation.set(Math.atan(course.grade(p.distance) / 100), 0, bankAngle(bend, speed), 'YXZ')
      rider.update(time - last, speed, 90, 1, 0, bend)
      last = time
      rider.root.updateMatrixWorld(true)
      const me = new Box3().setFromObject(rider.root, true)
      const u = a.x - p.x,
        v = a.z - p.z
      model.pose(
        {
          ...a,
          x: p.dx * v - p.dz * u,
          y: a.y - p.y,
          z: -p.dx * u - p.dz * v,
          yaw: a.yaw - Math.atan2(-p.dx, -p.dz),
        },
        horizontal(a, p),
        time,
      )
      model.mesh.updateMatrixWorld(true)
      const other = new Box3().setFromObject(model.mesh, true)
      lateral = Math.min(lateral, Math.max(me.min.x - other.max.x, other.min.x - me.max.x))
    }
    return lateral
  } finally {
    model.dispose()
    material.dispose()
    rider.dispose()
  }
}

// Cross the timing line on the bike. Each seed must actually change sides,
// including the second member of a pair. Count the next lap's first pass too.
export function lap(course: Circuit, ground: Ground, models: ReturnType<typeof fleet>, speed: number) {
  const sample = createTraffic(course, ground)
  const ahead = new Set<number>()
  const frames: Frame[] = []
  let closest: Frame | undefined
  let passes = 0,
    gap = Infinity
  for (let frame = 0; ; frame++) {
    const time = frame / 20,
      s = speed * time
    if (s > course.length + 140) break
    const p = course.ride(s, 3.8)
    for (const a of sample(p.x, p.z, time)) {
      const along = a.station - wrap(s, course.length)
      if (Math.abs(along) < 3) frames.push({ p, a, time })
      if (along > 0) ahead.add(a.seed)
      else if (ahead.delete(a.seed)) passes++
      const margin = separation(p, footprint(a, models[a.style]))
      if (margin < gap) {
        gap = margin
        closest = { p, a, time }
      }
    }
  }
  if (!closest) throw new Error('No passing bicycles')
  const { p, a, time } = closest
  return {
    passes,
    gap,
    rider: p.distance,
    station: a.station,
    style: a.style,
    lateral: replay(
      course,
      speed,
      frames.filter((f) => f.a.seed === a.seed && Math.abs(time - f.time) < 2),
    ),
  }
}
