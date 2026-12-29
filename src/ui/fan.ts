/** How long the side actions stay after a touch, and at the start of every stretch of riding. */
export const holdMs = 6000
/** A double tap must not reveal an action and trigger it in the same gesture. */
export const settleMs = 400

type Press = { pointerType: string }
type Tap = { detail: number; stopPropagation: () => void; preventDefault: () => void }

/** Side actions of the ride control. They unfold for a mouse, keyboard focus or a tap. What a finger
 * has not seen yet, it cannot trigger: the first tap on a folded action only unfolds. Finishing never
 * folds, so it only waits for the moment in which the whole control has just appeared. */
export class Fan {
  private hovered = false
  private focused = false
  private held = false
  private steady = false
  private since = -Infinity
  /** Whether the current touch may trigger a side action. Decided when the finger comes down. */
  private touch?: boolean
  /** The same for an action that is always visible. */
  private seen = false
  private readonly shown: number
  private timer?: ReturnType<typeof setTimeout>
  private readonly listeners = new Set<() => void>()

  constructor(private readonly now: () => number = () => performance.now()) {
    this.shown = now()
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  readonly isOpen = () => this.steady || this.hovered || this.focused || this.held

  private change(update: () => void) {
    const before = this.isOpen()
    update()
    if (this.isOpen() === before) return
    if (!before) this.since = this.now()
    this.listeners.forEach((listener) => listener())
  }

  /** A pause keeps everything unfolded. Riding on shows it for a moment, then becomes quiet. */
  setPaused(paused: boolean) {
    if (!paused) this.hold()
    this.change(() => (this.steady = paused))
  }
  hover(event: Press, over: boolean) {
    // A finger also enters and leaves. Only a mouse can rest here without pressing.
    if (event.pointerType === 'mouse') this.change(() => (this.hovered = over))
  }
  focus(visible: boolean) {
    this.change(() => (this.focused = visible))
  }
  hold() {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.release(), holdMs)
    this.change(() => (this.held = true))
  }
  release() {
    clearTimeout(this.timer)
    this.change(() => (this.held = false))
  }
  press(event: Press) {
    this.seen = this.now() - this.shown >= settleMs
    this.touch =
      event.pointerType === 'mouse'
        ? undefined
        : this.steady || (this.isOpen() && this.now() - this.since >= settleMs)
  }
  cancel() {
    this.touch = undefined
  }
  /** Runs before the buttons see the click. The main button always works at once. */
  click(event: Tap, main: boolean, visible = false) {
    const allowed = this.touch
    this.touch = undefined
    // Keyboard and assistive technology click without a preceding press.
    if (allowed === undefined || event.detail === 0) return
    this.hold()
    if (allowed || main || (visible && this.seen)) return
    event.preventDefault()
    event.stopPropagation()
  }
}
