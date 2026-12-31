import { overpasses } from '../paderborn/lake-crossings.json' with { type: 'json' }
import { havelViews, wittlaer759, type Circuit } from './course'
import { clamp, offset, wrap, type Section } from './path'

export type CameraView = 'chase' | 'side' | 'cockpit' | 'wide'

/** One profile for the game and geometric clearance checks. Ease in and out
 * over tens of metres so neither the eye nor the apparent heading jumps. */
function squeeze(s: number, from: number, through: number, blend = 62) {
  const t = clamp(1 - Math.max(from - s, s - through, 0) / blend, 0, 1)
  return t * t * (3 - 2 * t)
}

export function leftClearance(course: Circuit, metres: number) {
  const s = wrap(metres, course.length)
  // The lane between the houses behind the market is only 3.6 m wide.
  if (course.id === 'haxterberg') return 2.12 - 0.7 * squeeze(s, 664, 678)
  if (course.id === 'grafenberg') return 2.4
  if (course.id === 'seentour') return 2.12
  if (course.id === 'havel' || course.id === 'long') {
    // Stay on the rider's side of both rails, including the ramps. An eye
    // above the upper bar can still look through the lower bars at the wheels.
    let bridge = 0
    for (const span of course.geography.spans)
      bridge = Math.max(bridge, squeeze(s, span.from - 12, span.to + 12))
    if (course.id === 'havel') return 2.38 - 0.81 * bridge
    return (
      2.8 -
      Math.max(
        1.5 * bridge,
        0.36 * squeeze(s, 27950, 28180),
        1.4 * squeeze(s, wittlaer759 - 95, wittlaer759 + 142),
      )
    )
  }
  const north = course.id === 'north'
  const bridge = Math.max(squeeze(s, 2225, 3550), squeeze(s, north ? 9470 : 5540, north ? 10950 : 6920))
  const trees = north ? squeeze(s, 7840, 7940) : 0
  return 2.8 - 1.14 * Math.max(bridge, trees)
}

export type MenuCamera = { angle: number; height: number; fov: number; shift: number }

/** The menu frames the bike in the open part of the window. Seentour
 * passes its shores on the left. Widen the shot for the tall corner towers. */
export function homeCamera(
  course: Circuit,
  p: Section,
  s: number,
  narrow: boolean,
  elapsed: number,
  reduced: boolean,
  shot?: MenuCamera,
) {
  const theta =
    (reduced ? 0 : Math.sin(elapsed * 0.21) * 0.052) + (shot?.angle ?? (course.quayside(s) ? 0.7 : 0.45))
  const radius = narrow ? 5.15 : 3.85
  const side = clamp(radius * Math.sin(theta), -1.65, leftClearance(course, s))
  const lakes = course.id === 'seentour'
  const palace = lakes ? squeeze(wrap(s, course.length), 21435, 21580, 65) : 0
  const height = narrow ? 1.32 : lakes ? 1.32 - 0.28 * palace : (shot?.height ?? 1.04)
  return {
    eye: offset(p, lakes ? side : -side, height, -Math.sqrt(radius * radius - side * side)),
    target: offset(p, 0, 0.81 + 0.68 * palace, 0.04),
    fov: narrow ? 52 : (shot?.fov ?? 42.8 + 9.2 * palace),
  }
}

export function rideCamera(
  course: Circuit,
  s: number,
  view: CameraView,
  reduced = false,
  at?: Section,
  passage = 0,
) {
  const wide = view === 'wide',
    side = view === 'side',
    pov = view === 'cockpit'
  const room = side ? leftClearance(course, s) : 0
  const over = side ? -room : wide ? -0.4 : pov ? 0 : -0.58
  const d = pov ? -0.28 : wide ? 7.4 : side ? 3.85 : 5.24
  const height = pov ? 1.57 : wide ? 3.36 : side ? 1.38 : 1.88
  const ahead = pov ? 15 : side ? 0.6 : wide ? 4.8 : 3.35
  const aimHeight = pov ? 1.08 : side ? 1.04 : wide ? 1.42 : 1.33
  const fov = pov ? 65 : side ? 45 : wide ? 57 : 49.5

  if (side && !reduced && passage) {
    // Swing along an arc so the rider keeps the same apparent size.
    const left = room - (room - 0.55) * passage
    const radius2 = d * d + room * room
    const back = Math.sqrt(radius2 - left * left)
    // Rotate the look-ahead by the same angle in the road's local frame.
    // A fixed target makes even a stationary bike slide across the screen.
    const cos = (d * back + room * left) / radius2
    const sin = (room * back - d * left) / radius2
    return {
      eye: offset(course.ride(s - back, 5), -left, height),
      target: offset(
        course.ride(s + ahead, 5),
        0.45 * cos - ahead * sin,
        aimHeight,
        0.45 * sin + ahead * (cos - 1),
      ),
      fov,
    }
  }

  if (course.id === 'seentour' && wide) {
    // Drop the high camera before the lower bridges and keep it
    // down until the rear of the camera rig has cleared the last beam.
    const rel = wrap(s, course.length)
    let under = 0
    for (const { at, width, name } of overpasses) {
      if (name.startsWith('B 1') || name === 'A 33 Süd') continue
      under = Math.max(under, squeeze(rel, at - width, at + width + d, 40))
    }
    if (under)
      return {
        eye: offset(course.ride(s - d, 5), over, height - 1.13 * under),
        target: offset(course.ride(s + ahead, 5), 0.45, aimHeight),
        fov,
      }
  }

  if (course.id === 'seentour' && !reduced && !pov && !side) {
    const rel = wrap(s, course.length)
    const palace = squeeze(rel, 21479, 21572, 53)
    const harbour = squeeze(rel, 15595, 15990, 90)
    const shore = squeeze(rel, 16942, 17140, 85) + squeeze(rel, 23635, 23840, 66)
    const right =
      squeeze(rel, 5640, 5830, 82) + squeeze(rel, 9400, 9470, 66) + squeeze(rel, 13920, 14032, 63)
    const pan = palace + 0.81 * harbour + 0.69 * shore - 0.62 * right
    if (pan) {
      return {
        eye: offset(
          course.ride(s - d, 5),
          over + pan * (wide ? 2.45 : 2.18),
          height + 0.39 * Math.abs(pan),
        ),
        target: offset(
          course.ride(s + ahead, 5),
          0.45 - pan * (wide ? 4.7 : 3.4),
          aimHeight + 0.36 * palace,
        ),
        fov: fov + 5.2 * Math.abs(pan),
      }
    }
  }

  if (course.id === 'haxterberg' && !reduced && !pov && !side) {
    const look = squeeze(wrap(s, course.length), 4844, 4884, 69)
    if (look) {
      return {
        eye: offset(course.ride(s - d, 5), over + 2.4 * look, height + 0.6 * look),
        target: offset(
          course.ride(s + ahead, 5),
          0.45 - (wide ? 3.3 : 2.4) * look,
          aimHeight + 0.12 * look,
        ),
        fov: fov + 3 * look,
      }
    }
  }

  if (course.id === 'grafenberg' && !reduced && !pov && !side) {
    // All the way back to neutral before each sharp turn and the finish.
    const at = wrap(s, course.length)
    const pond = squeeze(at, 1496, 1550, 60)
    const church = squeeze(at, 9310, 9352, 44)
    const wind = squeeze(at, 16012, 16100, 104)
    const wings = squeeze(at, 16363, 16521, 100)
    const office = squeeze(at, 21819, 21843, 46)
    const glance = pond + church + wind + wings + office
    if (glance) {
      const shift = -pond * 0.84 + church * 0.39 + wind * 1.12 + wings * 1.49 + office * 1.08
      return {
        eye: offset(course.ride(s - d, 5), over + shift, height + 0.12 * glance),
        target: offset(
          course.ride(s + ahead, 5),
          0.45 - shift * (wide ? 1.49 : 0.87),
          aimHeight + church * 0.63 + office * 1.77 + 0.17 * (wind + wings),
        ),
        fov: fov + 3 * glance + office * 11 + church * 2.7,
      }
    }
  }

  if (course.id === 'havel' && !reduced && !pov && !side) {
    const rel = wrap(s, course.length)
    // Brief glances over the lake, across the Messe and towards the
    // terminus. Keep both wheels in frame and the eye over the asphalt.
    const ferry = squeeze(rel, havelViews.lindwerder - 21, havelViews.lindwerder + 17, 74)
    const sail = squeeze(rel, havelViews.marina - 8, havelViews.marina + 14, 83)
    const radio = squeeze(rel, havelViews.radio - 18, havelViews.radio + 57, 91)
    const portal = squeeze(rel, havelViews.fair - 28, havelViews.fair + 20, 92)
    const stop = squeeze(rel, havelViews.terminus - 7, havelViews.terminus + 3, 34)
    const lake = ferry + sail
    const skyline = radio + portal
    const glance = lake + skyline + stop
    if (glance) {
      const shift = ferry * 2.19 + sail * 1.77 + radio * 1.95 + portal * 2.58 - stop * 1.74
      return {
        eye: offset(course.ride(s - d, 5), over + shift, height + 0.21 * lake + 0.06 * glance),
        target: offset(
          course.ride(s + ahead, 5),
          0.45 - shift * (wide ? 1.45 : 1.03),
          aimHeight + 0.14 * lake + 0.28 * skyline,
        ),
        fov: fov + 2.2 * glance,
      }
    }
    // The top of the tower is some fifty metres above the road. Look
    // through the trees on approach, before it slips behind the rider.
    const hill = squeeze(rel, havelViews.tower - 11, havelViews.tower + 29, 105)
    const truss = squeeze(rel, havelViews.truss - 4, havelViews.truss + 7, 52)
    const blend = hill + truss
    if (blend) {
      return {
        eye: offset(course.ride(s - d, 5), over + 1.54 * hill + 0.38 * truss, height - 0.12 * blend),
        target: offset(
          course.ride(s + ahead, 5),
          0.45 - 2.27 * hill - 1.11 * truss,
          aimHeight + 0.56 * hill + 0.91 * truss,
        ),
        fov: fov + 2.7 * hill + 3.1 * truss,
      }
    }
  }

  if (course.downtownRhine && !reduced && !pov && !side) {
    // The path winds around the marina. Rise over the rail and let the view
    // settle before the next bend. Keep following the road's actual curvature.
    const rel = wrap(s, course.length)
    const entry = squeeze(rel, 1543, 1550, 40)
    const basin = squeeze(rel, 1632, 1658, 41)
    const blend = entry + basin
    if (blend) {
      const shift = entry * 1.32 - basin * 2.46
      return {
        eye: offset(course.ride(s - d, 5), over - shift, height + blend * (wide ? 0.56 : 1.23)),
        target: offset(course.ride(s + ahead, 5), 0.45 + shift * 0.6, aimHeight + blend * 0.06),
        fov: fov + blend * (wide ? 1 : 3.2),
      }
    }
    // Glance left through the gap between the plane trees. The sweep
    // stays over the lane and finishes before the lower promenade begins.
    const kiosk = squeeze(course.length - rel, 685, 704, 46)
    if (kiosk) {
      return {
        eye: offset(course.ride(s - d, 5), over + 1.98 * kiosk, height + 0.14 * kiosk),
        target: offset(course.ride(s + ahead, 5), 0.45 - 2.03 * kiosk, aimHeight + 0.025 * kiosk),
        fov: fov + 1.2 * kiosk,
      }
    }
  }

  if (course.id === 'long' && !reduced && !pov && !side) {
    const rel = wrap(s, course.length)
    const outward = rel < 5000
    const sign = Math.abs(rel - wittlaer759) < 120
    const centre = sign ? wittlaer759 - 0.8 : outward ? 1885 : 33410
    const blend = squeeze(rel, centre, centre, sign ? 34 : outward ? 217 : 280)
    if (blend > 0) {
      const p = at ?? course.ride(s, 3.8)
      const angle = (sign ? -0.38 : outward ? 0.96 : -0.42) * blend
      const reach = d - blend * 1.35
      const distance = ahead * (1 - blend) + 0.62 * blend
      const normalEye = offset(course.ride(s - d, 5), over, height)
      const normalTarget = offset(course.ride(s + ahead, 5), 0.45, aimHeight)
      // Preserve curvature through both ends of the stadium pan.
      const draped = offset(p, over, height, -d)
      const onAxis = offset(p, 0.45, aimHeight, ahead)
      const eye = offset(
        p,
        over * (1 - blend) - reach * Math.sin(angle),
        height + blend * 0.25,
        -reach * Math.cos(angle),
      )
      const target = offset(
        p,
        0.45 * (1 - blend) + Math.sin(angle) * distance,
        aimHeight * (1 - blend) + 1.24 * blend,
        Math.cos(angle) * distance,
      )
      for (const axis of ['x', 'y', 'z'] as const) {
        eye[axis] += (normalEye[axis] - draped[axis]) * (1 - blend)
        target[axis] += (normalTarget[axis] - onAxis[axis]) * (1 - blend)
      }
      return { eye, target, fov }
    }
  }
  return {
    eye: offset(course.ride(s - d, 5), over, height),
    target: offset(course.ride(s + ahead, 5), pov ? 0 : 0.45, aimHeight),
    fov,
  }
}
