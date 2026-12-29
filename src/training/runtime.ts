import type { Workout } from './session'

/** One monotonic simulation clock, independent from the graphics engine. */
export function run(ride: Workout) {
  // The rider still looks at the screen for the next pedal stroke during an automatic pause.
  const attended = () => ride.running || ride.autoPaused
  let animation: number | undefined,
    lock: WakeLockSentinel | undefined,
    acquiring = false,
    closed = false
  async function checkLock() {
    const needed = () => !closed && attended() && !document.hidden
    if (!needed()) {
      if (lock) void lock.release().catch(() => {})
      lock = undefined
    } else if (!lock && !acquiring && navigator.wakeLock) {
      acquiring = true
      try {
        const next = await navigator.wakeLock.request('screen')
        if (!needed()) await next.release()
        else {
          lock = next
          next.addEventListener(
            'release',
            () => {
              if (lock === next) lock = undefined
            },
            { once: true },
          )
        }
      } catch {
        /* Low-power mode and some browsers can refuse a wake lock. */
      } finally {
        acquiring = false
      }
    }
  }
  let running = ride.running
  let watching = attended()
  const unsubscribe = ride.subscribe(() => {
    if (ride.running !== running) {
      running = ride.running
      schedule()
    }
    if (attended() !== watching) {
      watching = attended()
      void checkLock()
    }
  })
  // Sensor packets advance the same clock themselves. Only a visible, moving
  // workout needs extra ticks at display frequency, never a menu or a pause.
  function schedule() {
    if (running && !closed && !document.hidden) {
      animation ??= requestAnimationFrame(step)
    } else if (animation !== undefined) {
      cancelAnimationFrame(animation)
      animation = undefined
    }
  }
  function step() {
    animation = undefined
    ride.tick()
    schedule()
  }
  function checkpoint() {
    // A background page can stop receiving animation frames. Its old permission
    // must not resume control later, even if sensor packets continue to arrive.
    ride.releaseControl('clock-gap')
    ride.tick()
    if (ride.running) void ride.checkpoint()
  }
  function visibility() {
    if (document.hidden) checkpoint()
    else ride.tick()
    schedule()
    void checkLock()
  }
  ride.tick()
  schedule()
  void checkLock()
  const timer = setInterval(() => {
    // Expire silent devices, retry outstanding writes and account for hidden time.
    if (!running || document.hidden) ride.tick()
    // Also covers a refused or withdrawn lock and a resume while one was being released.
    if (watching && !document.hidden) void checkLock()
  }, 400)
  window.addEventListener('pagehide', checkpoint)
  document.addEventListener('visibilitychange', visibility)
  return () => {
    closed = true
    unsubscribe()
    ride.releaseControl()
    clearInterval(timer)
    schedule()
    window.removeEventListener('pagehide', checkpoint)
    document.removeEventListener('visibilitychange', visibility)
    void checkLock()
  }
}
