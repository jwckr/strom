import { mapSound } from '../ambience/places'
import { demoGearing } from '../freeride/demo'
import { playCue } from '../ambience/cue'
import { createMix, volumes } from '../ambience/mix'
import { textures, type Textures } from '../ambience/textures'
import { localSoundscape } from '../ambience/recordings'
import type { Workout } from './session'

/** A mark crossed while the audio output is still opening may sound this much later. */
const cuePatienceS = 2
/** Longest time a click may keep the output open after the ride has stopped. */
const cueTailS = 0.4

/** One graph for the active, visible workout. No timer or graphics dependency. */
export function rideSound(ride: Workout): () => void {
  let context: AudioContext | undefined
  let worker: Worker | undefined
  let mix: ReturnType<typeof createMix> | undefined
  let failed = false
  let away = false
  let heard = ride.kilometreMark
  /** Scene time of a mark whose click is still due. */
  let due: number | undefined
  /** End of the latest click on the clock of the current context. */
  let cueEnd = 0
  /** False while the context still plays into the silent sink. */
  let audible = false
  let closeTail: (() => void) | undefined
  let useSilentSink = !!window.AudioContext && 'setSinkId' in AudioContext.prototype

  function stop() {
    closeTail?.()
    worker?.terminate()
    worker = undefined
    void context?.close().catch(() => {})
    context = undefined
    mix = undefined
  }

  /** Stop, but let a click that has just started finish its few hundredths of a second. */
  function ringOut() {
    const ctx = context
    if (!ctx) return
    const rest = cueEnd - ctx.currentTime
    if (!(rest > 0)) return stop()
    context = undefined
    stop()
    const wait = Math.min(cueTailS, rest + (ctx.outputLatency || 0))
    const timer = setTimeout(() => closeTail?.(), wait * 1000)
    closeTail = () => {
      closeTail = undefined
      clearTimeout(timer)
      void ctx.close().catch(() => {})
    }
  }

  function prepare(ctx: AudioContext) {
    const bank = localSoundscape()
    async function ready(data?: Textures) {
      const field = await bank
      if (ctx !== context || mix) return
      worker?.terminate()
      worker = undefined
      try {
        const tram = ride.session?.tram
        const locate = mapSound(ride.course, tram && ((_, seconds) => tram.at(seconds)))
        mix = createMix(ctx, ride.course, data ?? textures(), field, locate)
        change()
      } catch {
        failed = true
        stop()
      }
    }

    try {
      worker = new Worker(new URL('../ambience/textures.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = ({ data }: MessageEvent<Textures>) => ready(data)
      worker.onerror = worker.onmessageerror = (event: Event) => {
        event.preventDefault()
        ready()
      }
    } catch {
      ready()
    }
  }

  // The first default-output AudioContext can synchronously wait for the OS
  // audio device. Keep this wait off the first FTMS notification and RAF.
  // A silent context lets us build the graph while Chrome opens the default
  // output asynchronously. No device enumeration, selection or mic access.
  async function connect(ctx: AudioContext) {
    try {
      await (ctx as AudioContext & { setSinkId(id: string): Promise<void> }).setSinkId('')
      if (ctx !== context) return
      audible = true
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
      change()
    } catch {
      if (ctx !== context) return
      useSilentSink = false
      stop()
      change()
    }
  }

  function start() {
    if (useSilentSink) {
      try {
        const options = { sampleRate: 48000, sinkId: { type: 'none' } }
        context = new AudioContext(options)
      } catch {
        useSilentSink = false
      }
    }
    const ctx = (context ??= new AudioContext())
    cueEnd = 0
    audible = !useSilentSink
    ctx.onstatechange = () => {
      if (ctx === context) change()
    }
    prepare(ctx)
    if (useSilentSink) void connect(ctx)
  }

  function change() {
    const levels = volumes(ride.profile)
    const muted =
      away || document.hidden || !ride.profile.sound || (!levels.ambientVolume && !levels.bikeVolume)
    // Taken note of even while silent: unmuting later must not catch up on a mark.
    if (ride.kilometreMark > heard) due = ride.worldSeconds
    heard = ride.kilometreMark
    if (!ride.running || muted) {
      failed = false
      due = undefined
      if (muted) stop()
      else ringOut()
      return
    }
    if (!ride.profile.markCue || (due !== undefined && ride.worldSeconds - due > cuePatienceS))
      due = undefined
    if (failed || !window.AudioContext) return
    try {
      if (!context) {
        start()
        return
      }
      // A trainer can start a ride without a gesture. Don't queue events
      // against a frozen clock while autoplay is blocked.
      if (context.state !== 'running') return
      // The click needs the output, but not the textures of the surroundings.
      if (due !== undefined && audible) {
        due = undefined
        cueEnd = playCue(context, Math.max(levels.ambientVolume, levels.bikeVolume))
      }
      if (!mix) return
      const gear = ride.demoGear
      const { frontTeeth, rearTeeth, wheelMm } = gear === undefined ? ride.profile : demoGearing(gear)
      const { speedMps, powerW } = ride.frame
      mix({
        ...levels,
        frontTeeth,
        rearTeeth,
        wheelMm,
        seconds: ride.worldSeconds ?? ride.frame.seconds,
        speedMps,
        powerW: gear === undefined ? powerW : ride.demoPower,
        distance: ride.distance,
        cadenceRpm:
          gear === undefined ? (ride.frame.cadenceRpm ?? ride.motion.cadenceRpm) : ride.demoPedaling,
      })
    } catch {
      // Keep sensor integration alive if the platform refuses audio.
      failed = true
      stop()
    }
  }

  function unlock() {
    if (context?.state === 'suspended') void context.resume().catch(() => {})
  }
  function hide() {
    away = true
    change()
  }
  function show() {
    away = false
    change()
  }

  document.addEventListener('pointerdown', unlock)
  document.addEventListener('keydown', unlock)
  document.addEventListener('visibilitychange', change)
  window.addEventListener('pagehide', hide)
  window.addEventListener('pageshow', show)
  const unsub = ride.subscribe(change)
  change()
  return () => {
    unsub()
    stop()
    document.removeEventListener('pointerdown', unlock)
    document.removeEventListener('keydown', unlock)
    document.removeEventListener('visibilitychange', change)
    window.removeEventListener('pagehide', hide)
    window.removeEventListener('pageshow', show)
  }
}
