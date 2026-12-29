export type XYZ = { x: number; y: number; z: number }
export type Section = XYZ & { dx: number; dz: number; distance: number }

export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const wrap = (n: number, length: number) => ((n % length) + length) % length
export const horizontal = (a: XYZ, b: XYZ) => Math.hypot(a.x - b.x, a.z - b.z)

export function seeded(state: number) {
  return () => {
    state = Math.imul(1664525, state) + 1013904223
    return (state >>> 0) / 4294967296
  }
}

/** Positive offset points to the rider's right, in east-up-south coordinates. */
export function offset(p: Section, right: number, up = 0, forward = 0): XYZ {
  return {
    x: p.x - p.dz * right + p.dx * forward,
    z: p.z + p.dx * right + p.dz * forward,
    y: p.y + up,
  }
}

export function tangent(a: XYZ, b: XYZ) {
  const d = horizontal(a,b) || 1
  return { dx: (b.x-a.x)/d, dz: (b.z-a.z)/d }
}

/** Largest gap between the built edge and the curve the wheels follow, in metres.
 * About one pixel beside the bike at 1080p. A whole edge in a tight bend misses by 5 to 7 cm. */
const ROAD_SAG = 0.005

type Station = Pick<Section, 'dx' | 'dz' | 'distance'>

/** Pieces for the road between two surveyed stations. One where it is straight. */
export function bendSteps(p: Station, q: Station, sag = ROAD_SAG) {
  const turn = Math.abs(Math.asin(clamp(p.dx * q.dz - p.dz * q.dx, -1, 1)))
  return Math.max(1, Math.ceil(Math.sqrt(((q.distance - p.distance) * turn) / 8 / sag)))
}

/** Arc-length lookup shared by the physics, camera, road mesh and HUD. */
export class Path {
  readonly length: number
  readonly distances: number[] = [0]
  private nodes: XYZ[]
  constructor(readonly points: readonly XYZ[], readonly closed = true) {
    if (points.length < 2) throw new RangeError('Pfad ohne Länge')
    this.nodes = closed ? [...points, points[0]] : [...points]
    for (let i=1;i<this.nodes.length;i++) {
      const prev = this.nodes[i-1], p = this.nodes[i]
      const d = Math.hypot(p.x-prev.x,p.y-prev.y,p.z-prev.z)
      this.distances.push(this.distances[i-1]+d)
    }
    this.length = this.distances[this.distances.length-1]
    if (!(this.length>0)) throw new RangeError('Pfad ohne Länge')
  }

  private edge(distance: number) {
    const d = this.closed ? wrap(distance,this.length) : clamp(distance,0,this.length)
    let low=0, high=this.nodes.length-1
    while (high-low>1) {
      const mid = (high+low)>>1
      if (this.distances[mid] <= d) low = mid
      else high = mid
    }
    const l=this.distances[high]-this.distances[low]
    const t=l>0 ? (d-this.distances[low])/l : 0
    return {i:low,t,a:this.nodes[low],b:this.nodes[high]}
  }

  position(distance: number): XYZ {
    const {t,a,b} = this.edge(distance)
    return {x:mix(a.x,b.x,t),y:mix(a.y,b.y,t),z:mix(a.z,b.z,t)}
  }

  /** The riding line: a smooth curve through the same surveyed points. The chords
   * between them turn by up to nine degrees at once in tight bends, which reads
   * as a sliding wheel. Stations, height, length and grade stay those of `position`,
   * so the physics, the road under the tyres and everything placed beside it agree. */
  private smooth(distance: number): XYZ {
    const {i, t, a, b} = this.edge(distance)
    const last = this.nodes.length-1
    const before = i>0 ? this.nodes[i-1] : this.closed ? this.nodes[last-1] : a
    const after = i+1<last ? this.nodes[i+2] : this.closed ? this.nodes[1] : b
    const l = this.distances[i+1]-this.distances[i]
    const back = i>0 ? this.distances[i]-this.distances[i-1] : this.closed ? this.distances[last]-this.distances[last-1] : 0
    const front = i+1<last ? this.distances[i+2]-this.distances[i+1] : this.closed ? this.distances[1] : 0
    const curve = (axis: 'x' | 'z') => {
      // Hermite cubic. Each tangent spans both neighbouring edges.
      const from = (b[axis]-before[axis])*l/(l+back), to = (after[axis]-a[axis])*l/(l+front)
      const d = b[axis]-a[axis]
      return a[axis]+t*(from+t*(3*d-2*from-to+t*(from+to-2*d)))
    }
    return {x:curve('x'),y:mix(a.y,b.y,t),z:curve('z')}
  }

  /** Where the bike and its cameras travel. Use `at` to build or place scenery. */
  ride(distance: number, span = 3): Section {
    return {...this.smooth(distance),...tangent(this.smooth(distance-span),this.smooth(distance+span)), distance}
  }

  at(distance: number, span = 3): Section {
    const a=this.position(distance-span), b=this.position(distance+span)
    return {...this.position(distance),...tangent(a,b), distance}
  }

  grade(distance: number) {
    // Smooth only over a bike-length scale so bridge crests keep their shape.
    const a=this.position(distance-5), b=this.position(distance+5)
    return ((b.y-a.y)*100) / Math.max(1,horizontal(a,b))
  }

  sections(spacing: number, span=3) {
    const n=Math.ceil(this.length/spacing)
    return Array.from({length:n+1},(_,i)=>this.at(this.length*i/n,span))
  }

  project(p: Pick<XYZ,'x'|'z'>) {
    let best = Infinity, at = 0
    for (let i=1;i<this.nodes.length;i++) {
      const a=this.nodes[i-1], b=this.nodes[i]
      const dx=b.x-a.x,dz=b.z-a.z
      const t=clamp(((p.x-a.x)*dx+(p.z-a.z)*dz)/(dx*dx+dz*dz||1),0,1)
      const dist=(a.x+t*dx-p.x)**2 + (a.z+t*dz-p.z)**2
      if (dist<best) {
        best=dist
        at=mix(this.distances[i-1],this.distances[i],t)
      }
    }
    return {distance:at,separation:Math.sqrt(best)}
  }
}
