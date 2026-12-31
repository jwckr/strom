import * as seentour from '../paderborn-course/seentour'
import * as paderborn from '../paderborn-course'
import * as grafenberg from '../grafenberg-course'
import * as berlin from '../havel-course'
import * as northern from '../long-course'
import {
  bridges,
  eastBank,
  landmarks,
  route,
  segments,
  westBank,
  northRoute,
  northSegments,
  type Point,
} from '../course'
import { quaySections } from '../quayside/sections'
import { quayProfile } from '../terrain/quay'
import { cornerSpeed } from './cornerSpeed'
import { offset, Path, wrap } from './path'

export const riverEast = new Path(eastBank, false)
export const riverWest = new Path(westBank, false)
export type RouteId = 'city' | 'north' | 'long' | 'havel' | 'haxterberg' | 'grafenberg' | 'seentour'
export const regionTitles = {
  duesseldorf: 'Düsseldorf',
  berlin: 'Berlin',
  paderborn: 'Paderborn',
} as const
export type Region = keyof typeof regionTitles
type Span = { name: string; from: number; to: number }
export const wittlaer759 = 24526
export const arenaSpot = 1872
export const havelViews = {
  lindwerder: 9795,
  tower: 11184,
  marina: 14410,
  truss: 15532,
  radio: 19520,
  fair: 20212,
  terminus: 22092,
} as const
/** The speed limit of a ride that began `startM` along the course. */
export function limitFrom({ limitAt }: Circuit, startM: number) {
  return limitAt && ((distance: number) => limitAt(startM + distance))
}

export class Circuit extends Path {
  readonly geography
  get region(): Region {
    if (this.id === 'haxterberg' || this.id === 'seentour') return 'paderborn'
    return this.id === 'havel' ? 'berlin' : 'duesseldorf'
  }
  get atlas() {
    return this.id === 'grafenberg' ? 'grafenberg' : this.region
  }
  get cityName() {
    return regionTitles[this.region]
  }
  get downtownRhine() {
    return this.id === 'city' || this.id === 'north'
  }
  readonly splits
  readonly ascent
  constructor(
    readonly id: RouteId,
    readonly title: string,
    points: Point[],
    names: typeof segments,
  ) {
    super(points)
    if (id === 'seentour') this.geography = seentour
    else if (id === 'haxterberg') this.geography = paderborn
    else if (id === 'grafenberg') this.geography = grafenberg
    else if (id === 'havel') this.geography = berlin
    else if (id === 'long') this.geography = northern
    else {
      this.geography = {
        bridges,
        eastBank,
        westBank,
        landmarks,
        route: points,
        lowerQuay: quaySections(this).sections.map((p) => offset(p, -quayProfile(p.z).offset)),
        spans: [] as Span[],
        basins: [] as Point[][],
      }
    }
    this.splits = names.map((s) => ({ ...s, at: this.distances[s.index] }))
    this.ascent = points.reduce(
      (total, p, i) => total + Math.max(0, points[(i + 1) % points.length].y - p.y),
      0,
    )
  }
  gradeAt = (distance: number) => this.grade(distance)

  private corners?: (distance: number) => number
  /** Keep the original four loops unchanged so saved rides replay at their recorded speed. */
  get limitAt() {
    if (this.id === 'haxterberg' || this.id === 'grafenberg' || this.id === 'seentour')
      this.corners ??= cornerSpeed(this)
    return this.corners
  }

  progress(distance: number) {
    const pos = wrap(distance, this.length)
    const next = this.splits.findIndex((s) => s.at > pos)
    const current = next < 0 ? this.splits.length - 1 : next - 1
    return {
      lap: 1 + Math.floor(distance / this.length),
      pos,
      percent: (100 * pos) / this.length,
      segment: this.splits[current].name,
      next: this.splits[next < 0 ? 0 : next].name,
      remaining: (next < 0 ? this.length : this.splits[next].at) - pos,
    }
  }

  viaduct(distance: number) {
    const d = wrap(distance, this.length)
    if (!this.downtownRhine) return this.geography.spans.some((span) => d >= span.from && d <= span.to)
    return (d > 2225 && d < 3525) || (d > (this.id === 'north' ? 9520 : 5590) && d < this.length - 2275)
  }

  quayside(distance: number) {
    if (!this.downtownRhine) return false
    const d = wrap(distance, this.length)
    return d < 1040 || d > this.length - 1130
  }

  werft(distance: number) {
    if (!this.downtownRhine) return false
    const d = wrap(distance, this.length)
    return d < 772 || d > this.length - 578
  }
}
export const rhineCircuits = {
  city: new Circuit('city', 'Rheinrunde', route, segments),
  long: new Circuit('long', 'Große Rheinschleife', northern.route, northern.segments),
  north: new Circuit('north', 'Löricker Runde', northRoute, northSegments),
}
export const circuits = {
  ...rhineCircuits,
  grafenberg: new Circuit('grafenberg', 'Grafenberger Bergrunde', grafenberg.route, grafenberg.segments),
  havel: new Circuit('havel', 'Havelrunde', berlin.route, berlin.segments),
  haxterberg: new Circuit('haxterberg', 'Haxterberg und Almetal', paderborn.route, paderborn.segments),
  seentour: new Circuit('seentour', 'Paderborner Seentour', seentour.route, seentour.segments),
} satisfies Record<RouteId, Circuit>
