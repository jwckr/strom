import { postcard } from './postcard'
import { circuits, type RouteId } from '../world/course'
import type { Profile } from '../training/profile'
import { curtainRest, ease, lean, mix, partly, reached, startLanes, stillMotion, track } from './lanes'
import type { Drawn, LanePainter, Size } from './lanes'
import { scenes, stills } from './routeMedia'

export const routeOrder: readonly RouteId[] = Object.values(circuits).map((course) => course.id)
export const neighbour = (id: RouteId, by: 1 | -1) =>
  routeOrder[(routeOrder.indexOf(id) + by + routeOrder.length) % routeOrder.length]

type Swipe = {
  to: RouteId
  dir: 1 | -1
  f: number
  run?: { from: number; to: 0 | 1; since: number; ms: number }
}
const filmFrame = { x: 0.707, y: 0.493, zoom: 1.075 }
type Scene = {
  box: HTMLElement
  image: HTMLImageElement
  take: HTMLElement
  shade: HTMLElement
  photo?: typeof filmFrame
  requested?: string
}
const opening = 1150

type Written = 'transform' | 'width' | 'height' | 'opacity' | 'zIndex'
const written = new WeakMap<HTMLElement, Partial<Record<Written, string>>>()
/** Most values stay the same from frame to frame. Only the others reach the page. */
function put(el: HTMLElement, name: Written, value: string) {
  let known = written.get(el)
  if (!known) written.set(el, (known = {}))
  if (known[name] === value) return
  known[name] = value
  el.style[name] = value
}

/** The upcoming route peeks out behind the lanes. Its poster and film travel as one. */
export class Curtain {
  private scenes = new Map<RouteId, Scene>()
  private size: Size | null = null
  private swipe: Swipe | null = null
  private peeking = false
  private entered = -Infinity
  /** The opening counts from its first frame, not from the work that builds the page. */
  private fresh = false
  private rest: ReturnType<typeof startLanes> | null = null

  constructor(
    stage: HTMLElement,
    private lanes: LanePainter,
    private current: RouteId,
    private light: Profile['light'],
    private events: {
      /** From the first pull until a route rests again. */
      busy: (on: boolean) => void
      move: (f: number, dir: 1 | -1, to: RouteId) => void
      arrive: (id: RouteId) => void
    },
  ) {
    for (const id of routeOrder) {
      const box = stage.querySelector<HTMLElement>(`[data-route="${id}"]`)!
      const image = box.querySelector('img')!
      this.scenes.set(id, {
        box,
        image,
        take: box.querySelector<HTMLElement>('.take')!,
        shade: box.querySelector('i')!,
      })
    }
    lanes.live = (now) => this.frame(now)
    this.pictures()
  }
  private pictures() {
    // The current route and its neighbour first. The others follow when they are needed.
    const wanted = new Set([this.current, neighbour(this.current, 1), this.swipe?.to])
    // Its neighbour is already visible at the right edge during the swipe.
    if (this.swipe?.dir === 1) wanted.add(neighbour(this.swipe.to, 1))
    for (const [id, scene] of this.scenes) {
      if (!wanted.has(id)) continue
      const cover = scenes.cover(id, this.light)
      const photo = scenes.photo(id, this.light)
      const original = stills[id][this.light]
      const src = cover ?? photo ?? postcard(id, this.light)
      if (scene.requested === src) continue
      scene.requested = src
      const light = this.light
      // Keep the previous crop until the replacement picture has actually loaded.
      scene.image.onload = () => {
        const loaded = scene.image.getAttribute('src')
        if (loaded !== cover) {
          scene.photo = loaded === photo ? original : filmFrame
          scene.box.dataset.photo = ''
        } else if (scene.photo) {
          scene.photo = undefined
          delete scene.box.dataset.photo
          put(scene.image, 'width', '')
          put(scene.image, 'height', '')
          put(scene.image, 'transform', '')
        }
        scene.box.classList.add('pictured')
        this.place()
      }
      scene.image.onerror = () => {
        if (cover && photo && scene.image.getAttribute('src') === cover) {
          scene.image.src = photo
          return
        }
        scene.image.onerror = null
        scene.image.src = postcard(id, light)
      }
      scene.image.src = src
    }
  }
  resize(size: Size) {
    this.size = size
    this.rest = startLanes(size, curtainRest(size))
    const wide = size.width + size.height * lean + 60
    for (const { box } of this.scenes.values()) put(box, 'width', wide + 'px')
    this.place()
  }
  get shape() {
    return this.rest!.bands
  }
  setLight(light: Profile['light']) {
    if (light === this.light) return
    this.light = light
    this.pictures()
    this.place()
  }
  /** Show or hide the next route. The first time, its picture arrives together with the lanes. */
  peek(on: boolean, animate: boolean) {
    if (on && !this.peeking) {
      this.fresh = animate && !stillMotion()
      this.entered = this.fresh ? performance.now() : -Infinity
    }
    this.peeking = on
    this.place()
    this.lanes.wake()
  }
  setRoute(id: RouteId) {
    if (id === this.current) return
    this.current = id
    this.swipe = null
    this.events.busy(false)
    this.pictures()
    this.place()
    this.lanes.wake()
  }
  /** Navigation must agree with the route name the rider is currently seeing. */
  finish() {
    if (!this.swipe) return
    if (this.swipe.f >= 0.5) return this.arrive()
    const { dir, to } = this.swipe
    this.swipe = null
    this.events.move(0, dir, to)
    this.place()
    this.events.busy(false)
    this.lanes.wake()
  }
  advance(dir: 1 | -1) {
    const target = this.swipe?.run?.to === 1 ? this.swipe.to : this.current
    this.go(neighbour(target, dir), dir)
  }
  go(to: RouteId, dir: 1 | -1 = 1) {
    if (to === this.current) {
      if (this.swipe && this.swipe.run?.to !== 0) this.settle(0)
      return
    }
    if (this.swipe?.to === to) {
      if (this.swipe.run?.to !== 1) this.settle(1)
      return
    }
    // A rapid second selection starts on the visible route. Advancing into
    // the previous course would otherwise put the current photo in two places:
    // behind the new one and in the sliver at its right, leaving a blank frame.
    this.finish()
    if (neighbour(to, 1) === this.current) dir = -1
    this.swipe = { to, dir, f: 0 }
    this.events.busy(true)
    this.pictures()
    if (stillMotion()) return this.arrive()
    this.swipe.run = { from: 0, to: 1, since: performance.now(), ms: 820 }
    this.lanes.wake()
  }
  /** Follow a pointer. Positive values pull in the next route. */
  drag(amount: number) {
    if (!amount) return
    const dir = amount > 0 ? 1 : -1
    if (this.swipe?.dir !== dir || this.swipe.run) {
      this.swipe = { to: neighbour(this.current, dir), dir, f: 0 }
      this.events.busy(true)
      this.pictures()
    }
    this.swipe.f = Math.min(1, Math.abs(amount))
    this.events.move(this.swipe.f, dir, this.swipe.to)
    this.place()
    this.lanes.wake()
  }
  release(speed: number) {
    const swipe = this.swipe
    if (swipe && !swipe.run) this.settle(swipe.f + Math.max(0, speed * swipe.dir) > 0.4 ? 1 : 0)
  }
  /** The gesture was taken away. The current route stays, however far it was pulled. */
  cancel() {
    if (this.swipe && !this.swipe.run) this.settle(0)
  }
  private settle(to: 0 | 1) {
    const swipe = this.swipe!
    swipe.run = { from: swipe.f, to, since: performance.now(), ms: 480 }
    this.lanes.wake()
  }
  private arrive() {
    const { to, dir } = this.swipe!
    this.swipe = null
    this.current = to
    this.pictures()
    this.events.move(0, dir, to)
    this.place()
    this.events.arrive(to)
    this.events.busy(false)
  }
  private frame(now: number): { sets: Drawn[]; more: boolean } | null {
    if (this.fresh) this.entered = now
    this.fresh = false
    const run = this.swipe?.run
    if (this.swipe && run) {
      const p = Math.min(1, Math.max(0, (now - run.since) / run.ms))
      this.swipe.f = mix(run.from, run.to, 1 - (1 - p) ** 3.2)
      this.events.move(this.swipe.f, this.swipe.dir, this.swipe.to)
      if (p === 1 && run.to) this.arrive()
      else if (p === 1) {
        this.swipe = null
        this.events.busy(false)
      }
    }
    // Once per frame and at its time, so the picture keeps to the lanes and also comes to rest.
    this.place(now)
    const { rest, size, swipe } = this
    if (!rest || !size) return null
    const drawn = Math.max(0, (now - this.entered) / opening)
    if (drawn < 1) return { sets: [partly(rest.bands, 1 - (1 - drawn) ** 2.6)], more: true }
    if (!swipe || swipe.dir < 0) return swipe?.run ? { sets: [partly(rest.bands, 1)], more: true } : null
    // The old lanes leave with the curtain. The next ones grow from the same lines afterwards.
    const { f } = swipe
    const old = startLanes(size, mix(curtainRest(size), (-size.height * lean) / 2 - 20, f))
    const sets = [partly(old.bands, 1)]
    if (f > 0.42) {
      const from = reached(rest.bands, old.turn)
      sets.unshift(partly(rest.bands, mix(from, 1, ease((f - 0.42) / 0.58))))
    }
    return { sets, more: !!swipe.run }
  }
  private place(now = performance.now()) {
    const { size, swipe, current } = this
    if (!size) return
    const { width, height, u, narrow } = size
    const half = (height * lean) / 2
    const off = -half - 20,
      out = width + half + 30 * u
    const f = swipe?.f ?? 0
    const next = neighbour(current, 1)
    const follower = swipe && swipe.dir > 0 ? neighbour(swipe.to, 1) : undefined
    const entry = Math.min(1, Math.max(0, (now - this.entered) / opening))
    const rest = mix(out, curtainRest(size), ease(entry))
    // The welcome page has no neighbouring route to cover the right edge.
    const right = this.peeking && !narrow ? Math.min(width, rest + 15 * u) : width
    for (const [id, scene] of this.scenes) {
      const { box, take, shade } = scene
      let edge = off,
        t = 1,
        layer = 0,
        shown = true
      if (swipe?.to === id) {
        layer = 2
        t = f
        edge = swipe.dir > 0 ? mix(rest, off, f) : mix(off, out, f) - (width + 2 * half + 60)
      } else if (follower === id) {
        layer = 3
        t = 0
        edge = mix(out, rest, f)
      } else if (id === current) shown = true
      else if (id === next && this.peeking && !narrow) {
        layer = 1
        t = 0
        edge = rest
      } else shown = false
      const fromRight = swipe?.to === id && swipe.dir < 0
      const film = crop(size, edge, t, fromRight, right)
      // The JPEG shares the film frame for the whole swipe. Only an older
      // photograph or a local illustration needs its own crop inside it.
      if (scene.photo) {
        const photo = crop(size, edge, t, fromRight, right, scene.photo)
        put(scene.image, 'width', photo.w + 'px')
        put(scene.image, 'height', photo.h + 'px')
        put(scene.image, 'transform', `translate3d(${photo.x - film.x}px,${photo.y - film.y}px,0)`)
      }
      if (box.dataset.shown !== String(shown)) box.dataset.shown = String(shown)
      put(box, 'zIndex', String(layer))
      put(box, 'transform', `translate3d(${edge}px,0,0) skewX(-14.574deg)`)
      put(shade, 'opacity', String(fromRight ? 0 : mix(0.34, 0, ease(t * 1.6))))
      put(take, 'width', film.w + 'px')
      put(take, 'height', film.h + 'px')
      put(take, 'transform', `translate3d(${film.x - edge}px,${film.y}px,0)`)
    }
  }
  dispose() {
    this.lanes.live = null
    for (const { image } of this.scenes.values()) image.onload = image.onerror = null
  }
}

function crop(
  size: Size,
  edge: number,
  t: number,
  fromRight: boolean,
  right: number,
  photo?: typeof filmFrame,
) {
  const { width, height, u, narrow } = size
  const focus = photo ?? filmFrame
  const w = Math.max((height * focus.zoom * 16) / 9, width * (photo ? 1.06 : 1.035))
  const h = (w * 9) / 16
  // The rear wheel meets the upper lane. Leave room for the curve at the right edge.
  const offset = !photo && !narrow ? track(size).top + 2 * u - 0.733 * h : height * 0.57 - focus.y * h
  const y = Math.max(height - h, Math.min(0, offset))
  const settled = narrow ? width / 2 : width - (photo ? 400 : 685) * u
  const full = Math.max((photo ? width : right) - w, Math.min(0, settled - focus.x * w))
  const x =
    t === 1 || fromRight
      ? full
      : Math.min(
          mix(width - 60 * u - (photo?.x ?? 0.43) * w, full, ease(t * 1.25)),
          edge - (height * lean) / 2,
        )
  return { x, y, w, h }
}
