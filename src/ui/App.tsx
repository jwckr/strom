import { scenes } from './routeMedia'
import { t } from '../i18n'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { UnknownWorkout, type Workout } from '../training/session'
import type { Activity, Entry, Source } from '../storage/journal'
import { availableRecordings, recentRecording, RecordingBusy } from '../storage/ownership'
import { circuits } from '../world/course'
import { run } from '../training/runtime'
import { rideSound } from '../training/sound'
import { wattTarget } from '../training/wattTarget'
import { Hud, type Panel } from './Hud'
import { CourseSheet } from './Map'
import { Settings, cameraOrder, cameraText } from './Settings'
import { Devices } from './Devices'
import { Wardrobe } from './Wardrobe'
import type { TryOn } from './fitting'
import { fittingStudio } from './studioKeeper'
import { Finish, History } from './History'
import { LiveRide } from './LiveRide'
import Scene, { type LoadState, type SceneHandle, type SceneStats } from './Scene'
import { review, type Review } from '../training/replay'
import { Replay } from './Replay'
import { downloadBlob } from './download'
import { Home } from './Home'
import { DriveSafety } from './PowerPanel'
import { PHASE_GUARD_MS, TrainingPage } from './TrainingPage'
import { usualPace } from './goals'
import { adjustWatts, stepKey, trainerArrow } from './wattAdjust'
import { RoomProvider } from './RideRoom'
import { Together } from './Together'

// Sliders, number fields and switches must never swallow the trainer's stop key.
function editsText(element: EventTarget | null) {
  if (!(element instanceof HTMLElement)) return false
  if (element.isContentEditable || element instanceof HTMLTextAreaElement) return true
  return (
    element instanceof HTMLInputElement &&
    !['numeric', 'decimal'].includes(element.inputMode) &&
    ['text', 'search', 'email', 'tel', 'url', 'password'].includes(element.type)
  )
}

/** Solid pages of the main menu. The start page behind them is not to be seen. */
const solid = (panel: Panel) =>
  panel === 'routes' || panel === 'planner' || panel === 'history' || panel === 'wardrobe'

export default function App({ ride }: { ride: Workout }) {
  useSyncExternalStore(ride.subscribe, ride.getRevision)
  const scene = useRef<SceneHandle>(null)
  const savingPhoto = useRef(false)
  const [recap, showReplay] = useState<Review>()
  const city = recap ? circuits[recap.options.route].cityName : ride.course.cityName
  useEffect(() => {
    document.title = 'Strom — ' + city
  }, [city])
  const home =
    !recap && !ride.session && !(import.meta.env.DEV && new URLSearchParams(location.search).has('ride'))
  const [panel, setPanel] = useState<Panel>(null)
  /** Keep one header when switching main menu pages. Leave translucent dialogs over the home scene. */
  const [passing, pass] = useState(false)
  // Only the start of the app opens on the welcome page. After a ride, the ride page follows.
  const [welcome, setWelcome] = useState(true)
  const [film, setFilm] = useState(!!scenes.intro)
  useEffect(() => {
    if (ride.session) setWelcome(false)
  }, [ride.session])
  const [pace, setPace] = useState(usualPace)
  // Opening any menu or replay supersedes a pending cockpit action, even if closed again.
  const navigation = useRef(0)
  const planSwitch = useRef<{
    time: number
    x: number
    y: number
    layer: Panel | 'places'
    radius: number
  } | null>(null)
  const keyboardPlan = useRef(false)
  const touchPlan = useRef(false)
  const spacePress = useRef(-Infinity)
  useLayoutEffect(() => {
    // The map and home open the same editor. Keep the software keyboard closed for taps.
    if (panel === 'planner' && keyboardPlan.current)
      document
        .querySelector<HTMLInputElement>('dialog[open] .wish-number input')
        ?.focus({ preventScroll: true })
    keyboardPlan.current = false
  }, [panel])
  const reroutes = useRef(0)
  /** The world keeps moving behind these pages. */
  const live = panel === 'history' && !!ride.session
  const seeThrough =
    live ||
    panel === 'training' ||
    panel === 'settings' ||
    panel === 'devices' ||
    panel === 'together' ||
    panel === 'finish'
  const [preview, tryOn] = useState<TryOn | null>(null)
  // The menu plays a film and the fitting studio has its own small renderer.
  // Only an explicit on-road preview needs to build the city from here.
  const [starting, setStarting] = useState<Source | null>(null)
  const standby = home && !starting && !preview
  const [load, setLoad] = useState<LoadState>('loading')
  // The city needs the graphics memory of a fitting room that is only kept for the way back.
  useEffect(() => {
    if (!standby) fittingStudio.release()
  }, [standby])
  useEffect(() => () => fittingStudio.release(), [])
  // An in-flight Bluetooth chooser can outlive a WebGL context. Check the
  // current world at the time pairing finishes, not at the original click.
  const sceneReady = useRef(false)
  const onLoad = useCallback((state: LoadState) => {
    sceneReady.current = state !== 'loading'
    setLoad(state)
  }, [])
  const [stats, report] = useState<SceneStats | null>(null)
  const [current, details] = useState<Activity>()
  const [openRide, found] = useState<Entry>()
  const pendingRecovery = useRef<number | null>(null)
  const [historySource, setSource] = useState<Source>('trainer')
  const [fullscreen, expand] = useState(!!document.fullscreenElement)
  const [message, setMessage] = useState('')
  const timeout = useRef<number>(0)
  const open = (p: Panel) => {
    if (p === 'wardrobe' && ride.session) return
    navigation.current++
    if (p !== 'wardrobe') tryOn(null)
    if (p !== 'result') details(undefined)
    if (p === 'history') setSource(ride.source ?? 'trainer')
    if (p !== panel) pass(!ride.session && solid(p) && (panel === null || solid(panel)))
    setPanel(p)
  }
  const close = () => open(null)
  const flash = useCallback((text: string) => {
    clearTimeout(timeout.current)
    setMessage(text)
    timeout.current = window.setTimeout(() => setMessage(''), 2600)
  }, [])
  const begin = useCallback(
    (source: Source) => {
      if (ride.session || (source === 'trainer' && !ride.devices.trainer)) return
      ride.readClock()
      navigation.current++
      setPanel(null)
      // Escape during setup returns to the screen that launched the demo.
      // A completed start switches the page through ride.session above.
      if (source === 'trainer') setWelcome(false)
      onLoad('loading')
      setStarting(source)
    },
    [ride, onLoad],
  )
  const trainer = ride.devices.trainer
  const program =
    starting === 'trainer' && trainer && load !== 'loading' ? ride.plannedWorkout : undefined
  useEffect(() => {
    if (!starting || load === 'loading' || program) return
    setStarting(null)
    // Initialisation is not part of a workout. The device may have disappeared in the meantime.
    if (starting === 'trainer' && !ride.devices.trainer) {
      setPanel('devices')
      return
    }
    ride.start(starting)
  }, [starting, load, ride, program, trainer])
  useEffect(() => {
    if (standby) onLoad('loading')
  }, [standby, onLoad])
  const photo = useCallback(async () => {
    if (savingPhoto.current) return
    savingPhoto.current = true
    try {
      const label = recap?.options.route ?? ride.course.id
      const at = recap?.playback.point().motion.distanceM ?? ride.distance
      const image = await scene.current?.photo()
      if (!image?.size)
        return flash(t('Die 3D-Ansicht ist noch nicht bereit.', 'The 3D view is not ready yet.'))
      const stamp = new Date().toISOString().slice(0, 19).replaceAll(':', '-')
      downloadBlob(image, 'Strom-' + label + '-' + Math.round(at) + 'm-' + stamp + '.png')
      flash(t('Streckenfoto · PNG erstellt', 'Photo · PNG created'))
    } catch {
      flash(t('Das Streckenfoto konnte nicht erstellt werden.', 'The photo could not be created.'))
    } finally {
      savingPhoto.current = false
    }
  }, [recap, ride, flash])
  const lookBack = useCallback(
    (activity?: Activity, start = 0) => {
      if (ride.session && (activity || ride.phase !== 'paused')) return
      const item = activity ?? ride.currentActivity()
      if (!item || !(item.entry.state.frame.seconds > 0)) return
      const from = activity ? start : item.entry.state.frame.seconds - 15
      try {
        showReplay(review(item, ride.scenery, from))
        navigation.current++
      } catch {
        if (activity) return false
        flash(
          t('Keine vollständigen Fahrdaten für den Rückblick.', 'No complete ride data for the replay.'),
        )
        return false
      }
      setMessage('')
    },
    [ride, flash],
  )
  useEffect(() => {
    const off = run(ride)
    const stop = rideSound(ride)
    const change = () => expand(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', change)
    return () => {
      navigation.current++
      off()
      stop()
      clearTimeout(timeout.current)
      document.removeEventListener('fullscreenchange', change)
    }
  }, [ride])
  useEffect(() => {
    if (ride.session || panel) return
    let request = 0
    const refresh = () => {
      const sequence = ++request
      void ride.journal
        .list()
        .then(availableRecordings)
        .then((rs) => {
          if (request !== sequence) return
          found(recentRecording(rs))
          const own = rs.filter((e) => e.source === 'trainer' && e.status === 'saved')
          const minutes = own.reduce((sum, e) => sum + e.state.frame.seconds, 0) / 60
          const km = own.reduce((sum, e) => sum + e.state.frame.distanceM, 0) / 1000
          if (minutes >= 10 && km > 1) setPace(Math.max(0.15, Math.min(1, km / minutes)))
        })
        .catch(() => {
          if (sequence === request)
            flash(t('Lokales Speichern ist nicht verfügbar.', 'Local storage is not available.'))
        })
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      request++
      window.removeEventListener('focus', refresh)
    }
  }, [ride, ride.session, panel, flash])
  // Before the start screen opens, never while its numbers are being read. A ride that just ended counts.
  const { plannedWorkout } = ride
  useEffect(() => {
    if (ride.session || starting || panel === 'training') return
    const controller = new AbortController()
    void ride.refreshForecast(controller.signal)
    return () => controller.abort()
  }, [ride, ride.session, starting, panel, plannedWorkout])
  const fullscreenSwitch = useCallback(() => {
    const promise = document.fullscreenElement
      ? document.exitFullscreen?.()
      : document.documentElement.requestFullscreen?.()
    if (!promise) flash(t('Vollbild ist hier nicht verfügbar.', 'Full screen is not available here.'))
    else
      void promise.catch(() =>
        flash(t('Vollbild ist hier nicht verfügbar.', 'Full screen is not available here.')),
      )
  }, [flash])
  const camera = useCallback(() => {
    const next = cameraOrder[(cameraOrder.indexOf(ride.profile.camera) + 1) % cameraOrder.length]
    ride.updateProfile({ camera: next })
    flash(t('Kamera · ', 'Camera · ') + cameraText[next] + t(' · Foto mit P', ' · photo with P'))
  }, [ride, flash])
  const pair = useCallback(
    async (thenStart = false) => {
      const active = ride.session
      const screen = navigation.current
      const route = reroutes.current
      const retry =
        ride.phase === 'paused' && ride.source === 'trainer' && ride.previousDevice('trainer')
      const paired = await (retry ? ride.reconnect('trainer') : ride.pair('trainer'))
      if (active !== ride.session || screen !== navigation.current || document.hidden) return
      if (!paired) setPanel('devices')
      else if (ride.devices.trainer) {
        if (sceneReady.current && ride.phase === 'paused' && ride.source === 'trainer') ride.resume()
        else if (thenStart && route === reroutes.current && !ride.session) begin('trainer')
        else flash(t('Hardware verbunden · ', 'Hardware connected · ') + ride.devices.trainer.protocol)
      }
    },
    [ride, flash, begin],
  )
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (starting) {
        if (e.key === 'Escape') setStarting(null)
        return
      }
      if (e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return
      // The stop key also works over reports and in the trainer picker.
      if (e.key.toLowerCase() === 'x' && ride.drive.enabled && !editsText(e.target)) {
        e.preventDefault()
        ride.releaseControl()
        setMessage('')
        return
      }
      if (panel || recap) return
      if (
        e.target instanceof HTMLElement &&
        e.target.matches('input,select,textarea,[contenteditable=true]')
      )
        return
      if (e.repeat && e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
      const hint = e.isTrusted && !e.shiftKey && trainerArrow(ride, e)
      if (hint) {
        flash(hint)
        e.preventDefault()
        return
      }
      const step = stepKey(e)
      if (step) {
        if (ride.demoGear !== undefined) {
          ride.shiftDemo(step)
          e.preventDefault()
          return
        }
        if (!wattTarget(ride)) return
        const problem = adjustWatts(ride, step)
        if (problem) flash(problem)
        e.preventDefault()
        return
      }
      switch (e.key.toLowerCase()) {
        case ' ':
          if (!ride.session) return
          if (e.target instanceof HTMLButtonElement && e.target.matches(':focus-visible')) {
            if (e.target.matches('.phase-advance, .cut-drive')) spacePress.current = e.timeStamp
            return
          }
          // The button can be gone after the first press. A double press must not pause the ride.
          if (e.timeStamp - spacePress.current < PHASE_GUARD_MS) break
          if (ride.running || ride.autoPaused) ride.pause()
          else if (ride.session.conflict) open('finish')
          else if (ride.phase === 'paused' && sceneReady.current) ride.resume()
          break
        case 'f':
          fullscreenSwitch()
          break
        case 'c':
          camera()
          break
        case 'p':
          void photo()
          break
        case 'r':
          if (ride.phase !== 'paused') return
          lookBack()
          break
        case 't':
          if (!ride.session) setWelcome(false)
          open('training')
          break
        case 'd':
          if (!ride.running) return
          if (!ride.drinkNow() && ride.frame.speedMps < 1)
            flash(t('Trinken während der Fahrt', 'Drink while riding'))
          break
        case 's':
          ride.updateProfile({ sound: !ride.profile.sound })
          flash(ride.profile.sound ? t('Ton an', 'Sound on') : t('Ton aus', 'Sound off'))
          break
        case 'h':
          ride.updateProfile({ display: ride.profile.display === 'minimal' ? 'full' : 'minimal' })
          break
        case 'm':
          open('routes')
          break
        case 'g':
          if (!ride.canShiftDemo) return
          ride.toggleDemoGear()
          break
        case 'arrowleft':
        case 'arrowright':
          if (ride.demoGear === undefined) return
          ride.shiftDemo(e.key === 'ArrowRight' ? 1 : -1)
          break
        case '0':
          if (!ride.canShiftDemo) return
          ride.setDemoPower(0)
          break
        case 'arrowup':
        case 'arrowdown':
          if (ride.source !== 'demo') return
          ride.setDemoPower(ride.demoPower + (e.key === 'ArrowUp' ? 10 : -10))
          break
        default:
          return
      }
      e.preventDefault()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [ride, panel, recap, fullscreenSwitch, camera, flash, photo, lookBack, starting])
  function recover(entry: Entry) {
    if (pendingRecovery.current === navigation.current) return
    const screen = ++navigation.current
    pendingRecovery.current = screen
    void ride
      .reopen(entry.id, () => screen === navigation.current)
      .then((resumed) => {
        if (screen !== navigation.current || resumed) return
        found(undefined)
        flash(t('Diese Fahrt wurde bereits beendet.', 'This ride has already been finished.'))
      })
      .catch((e) => {
        if (screen !== navigation.current) return
        if (e instanceof RecordingBusy) found(undefined)
        flash(
          e instanceof UnknownWorkout || e instanceof RecordingBusy
            ? e.message
            : t('Die Fahrt konnte nicht geladen werden.', 'The ride could not be loaded.'),
        )
      })
      .finally(() => {
        if (pendingRecovery.current === screen) pendingRecovery.current = null
      })
  }
  // A second tap can land on a slider or button that was covered by the planner.
  // Sliders respond to pointerdown, before the click. Keyboard clicks have detail 0.
  function guardPlanSwitch(event: React.MouseEvent) {
    const click = event.type === 'click'
    const last = planSwitch.current
    // Picking a place uncovers the map without changing panels.
    const switcher = event.target instanceof Element && event.target.closest('[data-plan-switch]')
    const layer = switcher && switcher.getAttribute('data-plan-switch') === 'places' ? 'places' : panel
    if (!click)
      touchPlan.current = 'pointerType' in event.nativeEvent && event.nativeEvent.pointerType === 'touch'
    const { timeStamp: time, clientX: x, clientY: y } = event
    if (
      (!click || event.detail) &&
      last &&
      last.layer !== layer &&
      time - last.time < 450 &&
      Math.hypot(x - last.x, y - last.y) < last.radius
    ) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (click) {
      keyboardPlan.current = !!switcher && !event.detail
      planSwitch.current =
        switcher && event.detail ? { time, x, y, layer, radius: touchPlan.current ? 42 : 12 } : null
    }
  }
  const content = (
    <main
      onPointerDownCapture={guardPlanSwitch}
      onClickCapture={guardPlanSwitch}
      onKeyDownCapture={(e) => {
        if (
          e.repeat &&
          e.key === 'Enter' &&
          e.target instanceof Element &&
          e.target.closest('[data-plan-switch]')
        )
          e.preventDefault()
      }}
      data-view={preview ? 'fitting' : home && !starting ? 'home' : 'ride'}
      className="app"
      data-scene={standby ? 'ready' : load}
      data-world={standby ? 'idle' : load}
      data-phase={ride.phase}
      data-passing={(passing && home) || undefined}
    >
      <Scene
        ref={scene}
        review={recap}
        home={home && !starting}
        standby={standby}
        ride={ride}
        onLoad={onLoad}
        load={load}
        frozen={!!program || (!recap && !!panel && !seeThrough)}
        stats={report}
        preview={preview}
      />
      {program ? (
        <TrainingPage
          ride={ride}
          close={() => setStarting(null)}
          start={{
            plan: program,
            ready: load === 'ready',
            edit: () => {
              setStarting(null)
              open('training')
            },
            sensors: () => {
              setStarting(null)
              open('devices')
            },
          }}
        />
      ) : starting ? null : recap ? (
        <Replay
          review={recap}
          change={showReplay}
          close={() => showReplay(undefined)}
          photo={photo}
          ready={load === 'ready'}
          message={message}
          full={fullscreen}
          expand={fullscreenSwitch}
        />
      ) : home ? (
        <Home
          ride={ride}
          ready={standby || load !== 'loading'}
          begin={begin}
          backdrop={seeThrough}
          pauseFilm={!!panel && !seeThrough}
          open={open}
          welcome={welcome}
          film={film}
          withoutFilm={() => setFilm(false)}
          setWelcome={setWelcome}
          full={fullscreen}
          expand={fullscreenSwitch}
          pair={(go) => void pair(go)}
          rerouting={() => reroutes.current++}
          pace={pace}
          note={message || ride.warning}
          recovery={openRide}
          recover={recover}
        />
      ) : (
        <Hud
          ride={ride}
          targetChange={ride.drive.targetChange}
          open={open}
          ready={load !== 'loading'}
          camera={camera}
          lookBack={lookBack}
          fullscreen={fullscreen}
          toggleFullscreen={fullscreenSwitch}
          pair={() => void pair()}
          message={message}
          tell={flash}
        />
      )}
      {panel === 'together' && <Together ride={ride} close={close} />}
      {panel === 'training' && <TrainingPage ride={ride} close={close} />}
      {(panel === 'routes' || panel === 'planner') && (
        <CourseSheet ride={ride} close={close} open={open} planning={panel === 'planner'} pace={pace} />
      )}
      {panel === 'settings' && <Settings ride={ride} close={close} stats={stats} />}
      {panel === 'devices' && (
        <Devices
          ride={ride}
          ready={standby || load !== 'loading'}
          begin={() => begin('trainer')}
          close={close}
        />
      )}
      {panel === 'wardrobe' && (
        <Wardrobe
          ride={ride}
          close={close}
          open={ride.session ? undefined : open}
          tryOn={tryOn}
          road={preview ? load : 'studio'}
        />
      )}
      {panel === 'finish' && (
        <Finish
          ride={ride}
          close={close}
          saved={(activity) => {
            details(activity)
            open('result')
          }}
        />
      )}
      {live && <LiveRide ride={ride} close={close} />}
      {((panel === 'history' && !live) || panel === 'result') && (
        <History
          ride={ride}
          close={close}
          open={ride.session ? undefined : open}
          initialSource={historySource}
          initial={panel === 'result' ? current : undefined}
          review={lookBack}
          hidden={!!recap}
        />
      )}
      <DriveSafety ride={ride} menuOpen={!!panel && panel !== 'training'} />
    </main>
  )
  return <RoomProvider ride={ride}>{content}</RoomProvider>
}
