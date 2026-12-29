import type { RiderStyle } from '../rider'
import { focusAt, opening, pictureId, sameOutfit, type Kit, type Picture } from './fitting'
import type { Spot, View } from './Studio'
import type { Answer, Call, Order } from './studio.worker'
import workerUrl from './studio.worker?worker&url'

export type Photo = Picture & { canvas: HTMLCanvasElement }
/** What the page changes during a visit. The size comes from the canvas itself. */
type Pose = Pick<View, 'place' | 'angle' | 'zoom' | 'focus' | 'playing' | 'visible'>
type Link = {
  /** The studio draws straight onto the canvas of the page. Otherwise it sends finished pictures. */
  direct: boolean
  send(...call: Call): void
  dispose(): void
}

/** More pixels than this cost more than they show. */
const PIXELS = 2350000
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const complete = (pose: Partial<Pose>): pose is Pose =>
  !!pose.place && pose.angle !== undefined && pose.zoom !== undefined

// One thumbnail per kit, also for the next visit. A new print replaces its predecessor, so
// discarded names do not accumulate.
const catalog = new Map<Kit, { id: string; image: HTMLCanvasElement }>()
function hang({ canvas, kit }: Photo) {
  const ctx = canvas.getContext('2d')!
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(catalog.get(kit)!.image, 0, 0, canvas.width, canvas.height)
  canvas.dataset.ready = 'true'
}

/** The page side of the studio: its canvas, and what the page wants to see there. */
export class Stage {
  /** Counts visits and pauses. A picture from an earlier one is not shown. */
  private visit = 0
  private present = false
  private size?: { width: number; height: number }
  private pose: Partial<Pose> = {}
  private view?: View
  /** The view that the picture on the canvas shows, while it waits for the next visit. */
  private spare?: string
  private expected?: string
  private frame = 0
  private wanted = new Map<Kit, Photo>()
  private questions = new Map<number, (spot?: Spot) => void>()
  private asked = 0
  private observer = new ResizeObserver(([{ contentRect }]) => {
    this.size = contentRect
    this.show()
  })

  constructor(
    private canvas: HTMLCanvasElement,
    private worn: RiderStyle,
    private link: Link,
  ) {
    canvas.setAttribute('aria-hidden', 'true')
  }

  /** Hangs the canvas into the page. A finished studio shows the rider in the very next frame. */
  enter(host: HTMLElement) {
    this.visit++
    this.present = true
    this.pose = {}
    this.view = this.size = undefined
    host.append(this.canvas)
    // The size arrives before the frame is painted, and with it the first view.
    this.observer.observe(this.canvas)
    document.addEventListener('visibilitychange', this.show)
  }
  /** Waits outside the page, dressed as the rider really is. */
  park(worn: RiderStyle) {
    this.leave()
    this.visit++
    this.worn = worn
    this.spare = this.expected = undefined
    let next: View | undefined
    if (this.view && !this.link.direct) {
      const { angle, zoom } = opening(worn)
      const still = calm()
      const focus = focusAt(zoom)
      next = { ...this.view, angle, zoom, focus, playing: !still, visible: true, calm: still }
      this.expected = JSON.stringify(next)
    }
    this.link.send('park', this.visit, worn, next)
  }
  style(next: RiderStyle) {
    if (!this.present || sameOutfit(next, this.worn)) return
    this.worn = next
    this.spare = undefined
    // Behind the preview on the route nobody draws. The old picture must not come back.
    if (this.pose.visible === false) delete this.canvas.dataset.ready
    this.link.send('style', this.visit, next)
  }
  /** All changes within one frame of the page become one message. */
  look(change: Partial<Pose>) {
    Object.assign(this.pose, change)
    if (this.present) this.frame ||= requestAnimationFrame(this.show)
  }
  drink() {
    this.link.send('drink', this.visit)
  }
  /** Hangs the pictures that exist already and returns the others. */
  pictures(items: Photo[]) {
    return items.filter((item) => {
      // Invalidate immediately, even when undo has returned to a cached thumbnail.
      const id = pictureId(item)
      const pending = this.wanted.get(item.kit)
      if (pending && pictureId(pending) !== id) this.wanted.delete(item.kit)
      if (catalog.get(item.kit)?.id !== id) return true
      hang(item)
      return false
    })
  }
  photos(items: Photo[]) {
    this.wanted = new Map(items.map((item) => [item.kit, item]))
    this.link.send(
      'photos',
      this.visit,
      items.map(({ kit, style }) => ({ kit, style })),
    )
  }
  /** The part under a point of the window. */
  pick(x: number, y: number) {
    if (!this.present) return Promise.resolve(undefined)
    const { left, top, width, height } = this.canvas.getBoundingClientRect()
    const question = this.asked++
    return new Promise<Spot | undefined>((answer) => {
      this.questions.set(question, answer)
      this.link.send(
        'pick',
        this.visit,
        question,
        ((x - left) / width) * 2 - 1,
        1 - ((y - top) / height) * 2,
      )
    })
  }
  dispose() {
    this.leave()
    this.link.dispose()
    // The page may still hold this stage until the next one is there.
    this.link.send = () => {}
  }

  /** Whether the next picture belongs to this visit or pause. */
  expects(visit: number) {
    return visit === this.visit
  }
  /** The canvas holds a new picture of the rider. */
  drawn() {
    if (!this.present) this.spare = this.expected
    // A worker frame from just before leaving may still arrive behind the route.
    else if (this.pose.visible !== false) this.canvas.dataset.ready = 'true'
  }
  photo(kit: Kit, id: string, picture: HTMLCanvasElement | OffscreenCanvas | ImageBitmap) {
    const item = this.wanted.get(kit)
    if (!item || pictureId(item) !== id) return
    this.wanted.delete(kit)
    const image = document.createElement('canvas')
    image.width = picture.width
    image.height = picture.height
    image.getContext('2d')!.drawImage(picture, 0, 0)
    catalog.set(kit, { id, image })
    hang(item)
  }
  spot(question: number, spot?: Spot) {
    this.questions.get(question)?.(spot)
    this.questions.delete(question)
  }

  private show = () => {
    cancelAnimationFrame(this.frame)
    this.frame = 0
    const { size, pose, canvas } = this
    if (!this.present || !size?.width || !size.height || !complete(pose)) return
    const { width, height } = size
    const { place, angle, zoom, focus, playing } = pose
    const ratio = Math.min(1.7, devicePixelRatio, Math.sqrt(PIXELS / (width * height)))
    const visible = pose.visible && !document.hidden
    // `park` keeps this order of the fields for the comparison with the waiting picture.
    const view = { width, height, ratio, place, angle, zoom, focus, playing, visible, calm: calm() }
    const text = JSON.stringify(view)
    const first = !this.view
    if (!first && text === JSON.stringify(this.view)) return
    this.view = view
    // A rider who is there at once fades in together with the page, any other one alone.
    if (first) canvas.style.transition = 'none'
    if (first && this.spare === text) canvas.dataset.ready = 'true'
    this.spare = undefined
    this.link.send('view', this.visit, view)
    if (first && !canvas.dataset.ready) canvas.style.transition = ''
  }
  private leave() {
    this.present = false
    this.observer.disconnect()
    document.removeEventListener('visibilitychange', this.show)
    cancelAnimationFrame(this.frame)
    this.frame = 0
    this.wanted.clear()
    for (const answer of this.questions.values()) answer()
    this.questions.clear()
    this.canvas.remove()
    delete this.canvas.dataset.ready
  }
}

/** Set once the browser has shown that it cannot draw the studio in a worker. */
let onPage =
  typeof Worker === 'undefined' ||
  typeof OffscreenCanvas === 'undefined' ||
  !('transferToImageBitmap' in OffscreenCanvas.prototype) ||
  typeof ImageBitmapRenderingContext === 'undefined'

/** The usual studio. Shaders, uploads and the building of the rider can block their thread for more
 * than half a second. In a worker the page goes on meanwhile. */
function inWorker(look: RiderStyle, lost: () => void, signal: AbortSignal) {
  return new Promise<Stage | undefined>((done) => {
    const canvas = document.createElement('canvas')
    const screen = canvas.getContext('bitmaprenderer')
    if (!screen) return done(undefined)
    let worker: Worker
    try {
      worker = new Worker(workerUrl, { type: 'module' })
    } catch {
      return done(undefined)
    }
    let disposed = false
    const order = (message: Order) => {
      if (!disposed) worker.postMessage(message)
    }
    let stage: Stage | undefined
    const stopWaiting = () => {
      clearTimeout(timeout)
      signal.removeEventListener('abort', unable)
    }
    const dispose = () => {
      if (disposed) return
      disposed = true
      stopWaiting()
      worker.onmessage = worker.onmessageerror = worker.onerror = null
      worker.terminate()
    }
    const unable = () => {
      if (!stage) {
        dispose()
        return done(undefined)
      }
      // The next attempt takes place on the page.
      onPage = true
      lost()
    }
    // Only the handshake is timed. The first draw can legitimately take
    // longer on a cold GPU. A ride should never wait for a hung worker.
    const timeout = setTimeout(unable, 3000)
    signal.addEventListener('abort', unable, { once: true })
    worker.onmessageerror = unable
    worker.onerror = (event) => {
      event.preventDefault()
      unable()
    }
    worker.onmessage = ({ data }: MessageEvent<Answer>) => {
      switch (data[0]) {
        case 'open':
          stopWaiting()
          stage = new Stage(canvas, look, { direct: false, send: (...call) => order(call), dispose })
          return done(stage)
        case 'unable':
          return unable()
        case 'built':
          return void requestAnimationFrame(() => order(['shown']))
        case 'frame':
          if (stage!.expects(data[1])) {
            screen.transferFromImageBitmap(data[2])
            stage!.drawn()
          } else data[2].close()
          // Asks for more only after the page has painted, so that no pictures pile up.
          return void requestAnimationFrame(() => order(['shown']))
        case 'photo':
          stage!.photo(data[1], data[2], data[3])
          return data[3].close()
        case 'spot':
          return stage!.spot(data[1], data[2])
        case 'lost':
          return lost()
      }
    }
    order(['open', look])
  })
}

/** The same studio on the page, for browsers without WebGL in workers. */
async function onThePage(look: RiderStyle, lost: () => void, signal: AbortSignal) {
  const { openContext, studio } = await import('./Studio')
  signal.throwIfAborted()
  const canvas = document.createElement('canvas')
  openContext(canvas)
  // Three.js asks its first questions only after the page has shown a frame.
  await new Promise((done) => requestAnimationFrame(() => setTimeout(done)))
  signal.throwIfAborted()
  const core = studio(canvas, look, {
    free: () => true,
    built: () => {},
    frame: () => stage.drawn(),
    photo: (...picture) => stage.photo(...picture),
    spot: (...answer) => stage.spot(...answer),
    lost,
  })
  const stage: Stage = new Stage(canvas, look, {
    direct: true,
    send: (name, _visit, ...args) => (core[name] as (...args: unknown[]) => void)(...args),
    dispose: core.dispose,
  })
  return stage
}

export async function openStage(look: RiderStyle, lost: () => void, signal: AbortSignal) {
  if (!onPage) {
    const stage = await inWorker(look, lost, signal)
    if (stage) return stage
    signal.throwIfAborted()
    onPage = true
  }
  return onThePage(look, lost, signal)
}

let code: Promise<unknown> | undefined
/** Only the code. The pointer on the menu item asks for it, before the click. */
export function fetchStudio() {
  if (onPage) return import('./Studio')
  code ??= fetch(workerUrl).then(
    (response) => response.blob(),
    () => (code = undefined),
  )
  return code
}
