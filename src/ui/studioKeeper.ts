import type { RiderStyle } from '../rider'
import { openStage, type Stage } from './stage'

/** How long a closed fitting room stays ready for the way back from another page. */
export const KEEP_MS = 60_000

type Guest = {
  look: () => RiderStyle
  ready: (stage: Stage) => void
  failed: () => void
  detached?: () => void
  retried?: boolean
}

/** Holds the one studio of the app. Building it takes a WebGL context, an environment, about thirty
 * programs and a rider. Between two visits the studio stands still, without frames and with a tiny
 * drawing buffer. */
export class StudioKeeper {
  private stage?: Stage
  private generation = 0
  private guest?: Guest
  private opening?: AbortController
  private wornWhileOpening?: RiderStyle
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(
    private open: (look: RiderStyle, lost: () => void, signal: AbortSignal) => Promise<Stage>,
  ) {}

  /** A studio that is still there arrives at once, in time for the first frame of the page. The
   * returned function ends the visit with the outfit the rider really wears. */
  enter(
    look: Guest['look'],
    ready: Guest['ready'],
    failed: Guest['failed'],
    detached?: Guest['detached'],
  ) {
    clearTimeout(this.timer)
    const guest: Guest = { look, ready, failed, detached }
    this.guest = guest
    this.wornWhileOpening = undefined
    if (this.stage) {
      const stage = this.stage
      ready(stage)
      stage.style(look())
    } else if (!this.opening) this.build(guest)
    return (worn: RiderStyle) => {
      // The next visit may already have begun.
      if (this.guest !== guest) return
      this.guest = undefined
      if (this.opening) this.wornWhileOpening = worn
      this.stage?.park(worn)
      this.timer = setTimeout(() => this.release(), KEEP_MS)
    }
  }

  /** Before a ride the graphics memory belongs to the city. An open fitting room keeps its studio. */
  release() {
    if (this.guest) return
    clearTimeout(this.timer)
    this.wornWhileOpening = undefined
    this.generation++
    this.opening?.abort()
    this.opening = undefined
    this.stage?.dispose()
    this.stage = undefined
  }

  private build(guest: Guest) {
    const generation = ++this.generation
    const lost = () => {
      // A late event from a retired canvas must never close its replacement.
      if (generation !== this.generation) return
      this.generation++
      this.opening?.abort()
      this.opening = undefined
      this.stage?.dispose()
      this.stage = undefined
      const { guest } = this
      if (!guest) return
      guest.detached?.()
      if (guest.retried) return guest.failed()
      guest.retried = true
      this.build(guest)
    }
    // Whoever comes while the studio is on its way gets this one.
    this.opening = new AbortController()
    const look = guest.look()
    this.open(look, lost, this.opening.signal).then(
      (stage) => {
        if (generation !== this.generation) return stage.dispose()
        this.opening = undefined
        const next = this.guest
        this.stage = stage
        // The worker can report back while the rider looks at another page.
        // Leave the context idle under the same deadline as a finished studio.
        if (!next) {
          stage.park(this.wornWhileOpening ?? look)
          this.wornWhileOpening = undefined
          return
        }
        next.ready(stage)
        const style = next.look()
        if (style !== look) stage.style(style)
      },
      () => {
        if (generation !== this.generation) return
        this.opening = undefined
        this.guest?.failed()
      },
    )
  }
}

export const fittingStudio = new StudioKeeper(openStage)
