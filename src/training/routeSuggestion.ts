import { t } from '../i18n'
import { circuits, type Circuit, type Region, type RouteId } from '../world/course'
import { wrap } from '../world/path'
import { routeStops, sectionStarts } from '../world/stops'

/** What the rider asks for. The other value is estimated from the usual pace. */
export type RideWish = { minutes: number } | { km: number }

export interface SuggestionOptions {
  /** Usual kilometres per minute, the same value as on the home page. */
  pace: number
  /** Only courses of this city. */
  region?: Region
  /** Choices made by hand. They stay as they are and also outrank `region`. */
  keep?: { route: RouteId; startM?: number }
}

/** A position on the course, named after the nearest place of the start picker. */
export interface CoursePoint {
  /** Metres from the start line, always within one lap. */
  at: number
  name: string
  /** Signed metres in riding direction. Negative means just before the place. */
  offsetM: number
}

export interface RouteSuggestion {
  route: RouteId
  start: CoursePoint
  finish: CoursePoint
  /** The exact wish, ready for the profile once the rider confirms. */
  goal: { targetMinutes: number; targetKm: number }
  minutes: number
  km: number
  /** For a time wish, the distance and with it the finish are estimates. */
  estimated: 'minutes' | 'km'
  /** Laps ridden to the line. A goal that ends any metres before the line does not count the last one. */
  fullLaps: number
  /** Metres beyond the full laps, never negative. */
  restM: number
  /** Metres missing to one more full lap if the goal ends just short of it, otherwise 0.
   * After 8950 m of a 9150 m lap: fullLaps 0, restM 8950, shortM 200. */
  shortM: number
  ascentM: number
}

/** The limits of the profile. It would drop a larger goal. */
const most = { minutes: 720, km: 500 }
/** Up to here, a ride is planned as whole laps from the start line, on either side of the line.
 * A distance wish is exact, so it always uses `min`. The distance of a time wish is only an estimate,
 * so its window grows with it: 540 m at 18 km and 1320 m at 44 km. */
const nearLap = { min: 250, share: 0.03, max: 1500 }
/** A finish this close to a named place is clear enough. More climbing then decides on the start. */
const nearPlaceM = 100
/** Climbing per kilometre that earns the full share, about that of the Havelrunde. */
const hilly = 7
const weights = { wholeLaps: 0.5, newRoads: 0.35, climbing: 0.15 }
/** A wish for whole laps outranks new roads and climbing elsewhere. Half of the bonus is left at the
 * edge of the window and fades to zero over the next `fadeM` metres. On the wide window of
 * a time wish, a metre changes less of the bonus. The bonus is larger there, so that the course with
 * the closest line still leads.
 * The bonus is full up to `allLaps` laps. Then it shrinks by the same step with every lap, down to
 * nothing at `noLaps`: six laps keep 80 percent, nine laps 20. New roads take over gradually. */
const lapWish = { km: 0.75, minutes: 1.75, fadeM: 250, allLaps: 5, noLaps: 10 }
/** Laps times a decimal length miss the line by rounding. This is not a missing metre. */
const roundingM = 1e-6

/** What every suggestion needs of a course. The courses never change, so it is read only once. */
function survey(course: Circuit) {
  const { points } = course
  /** Metres climbed from the start line up to each point, and up to the line again at the end. */
  const climbs = new Float64Array(points.length + 1)
  points.forEach((p, i) => {
    climbs[i + 1] = climbs[i] + Math.max(0, points[(i + 1) % points.length].y - p.y)
  })
  return { stops: routeStops(course), starts: sectionStarts(course).map((s) => s.at), climbs }
}
const surveys = new Map<Circuit, ReturnType<typeof survey>>()
function surveyed(course: Circuit) {
  let known = surveys.get(course)
  if (!known) surveys.set(course, (known = survey(course)))
  return known
}

/** Names a position after the nearest place of the start picker. Metres may span several laps. */
export function coursePoint(course: Circuit, metres: number): CoursePoint {
  const { length } = course
  // A position within the lap stays untouched. Even a rounding error would put it before its place.
  const at = metres >= 0 && metres < length ? metres : wrap(metres, length)
  const near = surveyed(course).stops.map((s) => {
    const apart = at - s.at
    const offsetM = Math.abs(apart) <= length / 2 ? apart : apart - Math.sign(apart) * length
    return Math.abs(offsetM) < roundingM
      ? { at: s.at, name: s.name, offsetM: 0 }
      : { at, name: s.name, offsetM }
  })
  return near.reduce((best, p) => (Math.abs(p.offsetM) < Math.abs(best.offsetM) ? p : best))
}

/** The one wording for a start or finish: "Golzheim", "57 m vor Golzheim", "1,2 km hinter Leinpfad". */
export function placeText({ name, offsetM }: CoursePoint) {
  const metres = Math.round(Math.abs(offsetM))
  if (!metres) return name
  const apart =
    metres < 1000 ? metres + ' m' : (metres / 1000).toFixed(1).replace('.', t(',', '.')) + ' km'
  return apart + (offsetM < 0 ? t(' vor ', ' before ') : t(' hinter ', ' after ')) + name
}

/** Metres climbed from the start line, across any number of laps. */
function climbed(course: Circuit, metres: number) {
  const { distances, length, ascent } = course
  const { climbs } = surveyed(course)
  const at = wrap(metres, length)
  let low = 0
  let high = climbs.length - 1
  while (high - low > 1) {
    const mid = (low + high) >> 1
    if (distances[mid] <= at) low = mid
    else high = mid
  }
  const share = (at - distances[low]) / (distances[high] - distances[low])
  const laps = Math.round((metres - at) / length)
  return laps * ascent + climbs[low] + (climbs[high] - climbs[low]) * share
}

/** The window around the line for a ride of this length. */
function lapWindow(metres: number, timed: boolean) {
  return timed ? Math.min(nearLap.max, Math.max(nearLap.min, metres * nearLap.share)) : nearLap.min
}

/** From 1 for a wish for whole laps to 0 for a finish far from the line or for very many laps. */
function lapShare(laps: number, missing: number, windowM: number) {
  const { fadeM, allLaps, noLaps } = lapWish
  const near =
    missing <= windowM ? 1 - missing / windowM / 2 : Math.max(0, 1 - (missing - windowM) / fadeM) / 2
  return near * Math.min(1, Math.max(0, (noLaps - laps) / (noLaps - allLaps)))
}

function plan(course: Circuit, metres: number, timed: boolean, startM?: number) {
  const { length } = course
  const nearest = Math.max(1, Math.round(metres / length))
  const missing = Math.abs(metres - nearest * length)
  const windowM = lapWindow(metres, timed)
  const whole = missing <= windowM
  const from = (at: number) => ({
    start: coursePoint(course, at),
    finish: coursePoint(course, at + metres),
    ascentM: climbed(course, at + metres) - climbed(course, at),
  })
  const gap = (ride: ReturnType<typeof from>) => Math.abs(ride.finish.offsetM)
  // Whole laps begin at the start line. Otherwise start with a section and look for a finish near a place.
  const starts = startM !== undefined ? [startM] : whole ? [0] : surveyed(course).starts
  const ride = starts.map(from).reduce((best, next) => {
    if (gap(best) > nearPlaceM || gap(next) > nearPlaceM) return gap(next) < gap(best) ? next : best
    return next.ascentM > best.ascentM + 1e-6 ? next : best
  })
  const fullLaps = Math.floor((metres + roundingM) / length)
  const restM = Math.max(0, metres - fullLaps * length)
  const shortM = whole && fullLaps < nearest ? missing : 0
  const score =
    (timed ? lapWish.minutes : lapWish.km) * lapShare(nearest, missing, windowM) +
    weights.wholeLaps * Math.max(0, 1 - missing / metres) +
    weights.newRoads * Math.min(1, length / metres) +
    weights.climbing * Math.min(1, ride.ascentM / (metres / 1000) / hilly)
  // At 66.38 km five Lörick laps still fit, three Grafenberg laps no longer do.
  // For a distance goal, rank complete rides within the window together first.
  const fits = !timed && whole && nearest <= lapWish.allLaps
  return { ...ride, fullLaps, restM, shortM, score, fits }
}

/** One ride per course, best match first. Every ride follows its circuit in riding direction and
 * has exactly the requested length or time. Nothing is applied here. An impossible wish gives []. */
export function suggestRoutes(wish: RideWish, options: SuggestionOptions): RouteSuggestion[] {
  const { pace, region, keep } = options
  const timed = 'minutes' in wish
  const value = timed ? wish.minutes : wish.km
  if (!(value > 0 && value <= (timed ? most.minutes : most.km))) return []
  if (!(pace > 0 && Number.isFinite(pace))) return []
  if (keep?.startM !== undefined && !Number.isFinite(keep.startM)) return []

  const km = timed ? value * pace : value
  const courses = keep
    ? [circuits[keep.route]]
    : Object.values(circuits).filter((c) => !region || c.region === region)
  return courses
    .map((course) => ({ course, ...plan(course, km * 1000, timed, keep?.startM) }))
    .sort((a, b) => Number(b.fits) - Number(a.fits) || b.score - a.score)
    .map(({ course, score: _, fits: _fits, ...ride }) => ({
      route: course.id,
      ...ride,
      goal: { targetMinutes: timed ? value : 0, targetKm: timed ? 0 : value },
      minutes: timed ? value : km / pace,
      km,
      estimated: timed ? 'km' : 'minutes',
    }))
}
