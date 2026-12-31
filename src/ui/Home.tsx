import { scenes } from './routeMedia'
import { t } from '../i18n'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { circuits, type RouteId } from '../world/course'
import type { Workout } from '../training/session'
import { chooseLight, lightChoice } from '../training/daylight'
import type { Entry, Source } from '../storage/journal'
import type { Panel } from './Hud'
import { IconButton, Switch } from './shared'
import { expectedWatts } from '../training/plannedTraining'
import { MenuBar } from './MenuBar'
import { goalLabel, plannedSeconds } from './trainingEditor'
import {
  ArrowRight,
  MapTrifold,
  X,
  Target,
  Bicycle,
  CaretDown,
  Bluetooth,
  BluetoothConnected,
  Clock,
  GearSix,
  Heart,
  ArrowsOutSimple,
  ArrowsInSimple,
  Play,
  SpinnerGap,
  Sun,
  SunHorizon,
  MoonStars,
} from './icons'
import { km, elapsed, routeLines } from './format'
import { LanePainter, lean, measure, track, type Light } from './lanes'
import { Curtain, neighbour, routeOrder } from './curtain'
import { settle, useMenuReturn } from './menuReturn'
import { GoalLanes, goalEdge } from './GoalLanes'
import { coursePoint, placeText } from '../training/routeSuggestion'
import { noGoal, readGoal, type Goal } from './goals'
import { RouteLine } from './RouteLine'
import { RoomButton } from './RideRoom'
import { WelcomeFilm, WelcomeMap, RouteFilm } from './Welcome'
import './home.css'

type HomeProps = {
  ride: Workout
  open: (panel: Panel) => void
  /** The very first page: the film, the mark and the ways to begin. */
  welcome: boolean
  setWelcome: (on: boolean) => void
  begin: (source: Source) => void
  backdrop: boolean
  pauseFilm: boolean
  /** False if the introduction could not be played. */
  film: boolean
  withoutFilm: () => void
  ready: boolean
  full: boolean
  expand: () => void
  pair: (thenStart: boolean) => void
  /** The rider reaches for another route. A start that still waits for the trainer is off. */
  rerouting: () => void
  note: string
  /** Kilometres per minute of earlier rides. */
  pace: number
  recovery?: Entry
  recover: (ride: Entry) => void
}
const lights = {
  day: { label: t('Tageslicht', 'Daylight'), next: 'sunset', symbol: Sun },
  sunset: { label: t('Abendlicht', 'Evening light'), next: 'dusk', symbol: SunHorizon },
  dusk: { label: t('Blaue Stunde', 'Blue hour'), next: 'auto', symbol: MoonStars },
  auto: { label: t('Automatisch', 'Automatic'), next: 'day', symbol: Clock },
} as const

// Keep all three bends beyond the goal ticks even in a half-width laptop window.
function homeSize() {
  const size = measure(innerWidth, innerHeight)
  // A low landscape screen needs both columns for the route and start controls.
  if (size.height <= 445) return { ...size, narrow: true, u: 0.6 }
  if (!size.narrow) size.u = Math.min(size.u, size.width / 1320)
  return size
}

export function Home(props: HomeProps) {
  const { ride, welcome, setWelcome, ready, full, expand, pair, note, pace } = props
  const { recovery, recover, film, withoutFilm, rerouting } = props
  const { profile, course } = ride
  const page = useRef<HTMLElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const copy = useRef<HTMLDivElement>(null)
  const training = useRef<HTMLButtonElement>(null)
  const planner = useRef<HTMLButtonElement>(null)
  const [size, setSize] = useState(homeSize)
  const [picked, pick] = useState<RouteId | null>(null)
  const [draft, setDraft] = useState<Goal | null>(null)
  /** Between two routes nothing may start, or it would start on the old one. */
  const [switching, setSwitching] = useState(false)
  const painter = useRef<LanePainter | null>(null)
  const curtain = useRef<Curtain | null>(null)
  const [seconds, follow] = useState(0)
  const latest = useRef(ride)
  latest.current = ride
  const reroute = useRef(rerouting)
  reroute.current = rerouting
  const shine = useRef<Light | null>(null)
  const lanesNow = () => ({
    painter: painter.current!,
    shape: curtain.current!.shape,
    light: shine.current,
  })

  // Move the background films and the lane markings on the same animation clock.
  useLayoutEffect(() => {
    const el = page.current!
    const lanes = new LanePainter(canvas.current!)
    const stage = new Curtain(el, lanes, latest.current.course.id, latest.current.light, {
      move(f, dir, to) {
        const near = f < 0.5
        pick(near ? null : to)
        const text = copy.current
        if (!text) return
        const away = near ? f : f - 1
        text.style.transform = f ? `translateX(${-away * dir * 260}px)` : ''
        text.style.opacity = f ? String(Math.max(0, 1 - Math.abs(away) * 2.6)) : ''
        el.toggleAttribute('data-moving', f > 0)
      },
      busy(on) {
        setSwitching(on)
        if (!on) return
        reroute.current()
        settle(lanesNow())
      },
      arrive(id) {
        pick(null)
        latest.current.updateProfile({ route: id })
      },
    })
    painter.current = lanes
    curtain.current = stage
    return () => {
      stage.dispose()
      lanes.stop()
    }
  }, [])
  useEffect(() => {
    const fit = () => setSize(homeSize())
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])
  useLayoutEffect(() => {
    painter.current!.resize(size.width, size.height)
    curtain.current!.resize(size)
    painter.current!.show(curtain.current!.shape, null, 0)
  }, [size])
  const greeted = useRef(false)
  useLayoutEffect(() => {
    curtain.current!.peek(!welcome, greeted.current)
    greeted.current = welcome
  }, [welcome])
  useLayoutEffect(() => curtain.current!.setRoute(course.id), [course.id])
  useLayoutEffect(() => curtain.current!.setLight(ride.light), [ride.light])
  // The automatic light follows the clock on arrival and on return to the window, never on a timer.
  useEffect(() => {
    const look = () => {
      if (!document.hidden) ride.readClock()
    }
    look()
    document.addEventListener('visibilitychange', look)
    return () => document.removeEventListener('visibilitychange', look)
  }, [ride, welcome])

  const shown = picked ? circuits[picked] : course
  const next = circuits[neighbour(shown.id, 1)]
  const goal = draft ?? profile
  const edge = goalEdge(goal, course, pace, size, profile)
  shine.current = edge === undefined ? null : { from: -500, to: edge, base: track(size).middle }
  useEffect(() => painter.current!.shine(shine.current), [edge, size])
  const away = props.pauseFilm ? 'page' : props.backdrop ? 'glass' : ''
  useMenuReturn(page, canvas, away, welcome, lanesNow)
  const aim = readGoal(goal, course, pace)
  const planned = ride.plannedWorkout?.main.goal
  const zone = ride.plannedChoice?.band
  const planSeconds = ride.plannedWorkout ? plannedSeconds(ride.plannedWorkout) : undefined
  const mode = planned
    ? (zone ? 'Zone ' + zone : goalLabel(planned)) +
      (zone && planSeconds ? ' · ' + Math.round(planSeconds / 60) + ' min' : '')
    : t('Freie Fahrt', 'Free ride')
  const forecast = ride.plannedForecast
  const expected = forecast && ' · ≈ ' + expectedWatts(forecast, ride.plannedLimit) + ' W'
  const removePlan = t('Trainingsplan entfernen', 'Remove training plan')
  const startM = ride.plannedStart(shown.id)
  const startName = placeText(coursePoint(shown, startM))
  const finish = aim.kind && placeText(coursePoint(shown, startM + aim.km * 1000))

  const destination = finish
    ? (aim.kind === 'minutes' ? t('Ziel ≈ ', 'Finish ≈ ') : t('Ziel · ', 'Finish · ')) + finish
    : ''
  const planLabel = destination
    ? t('Strecke planen · ', 'Plan route · ') + destination
    : t('Strecke planen', 'Plan route')
  const open = (panel: Panel) => {
    curtain.current!.finish()
    props.open(panel)
  }
  const choose = (id: RouteId) => curtain.current!.go(id)
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented || e.repeat) return
      if (document.querySelector('dialog[open]')) return
      const idle = !(e.target instanceof HTMLElement) || e.target === document.body
      if (welcome) {
        if (e.key !== 'Enter' || !idle) return
        setWelcome(false)
      } else if (e.key === 'Escape') setWelcome(true)
      else if (e.key === 'ArrowRight') curtain.current!.advance(1)
      else if (e.key === 'ArrowLeft') curtain.current!.advance(-1)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [welcome, setWelcome])

  const pull = useRef<{ id: number; x: number; since: number; moved: number } | null>(null)
  // Escape takes the area away under the pointer. No event of the gesture arrives after that.
  useLayoutEffect(() => {
    if (!welcome) return
    pull.current = null
    curtain.current!.cancel()
  }, [welcome])
  const lost = (e: PointerEvent) => {
    if (pull.current?.id !== e.pointerId) return
    pull.current = null
    curtain.current!.cancel()
  }
  const drag = {
    onPointerDown(e: PointerEvent<HTMLDivElement>) {
      if (e.button || !e.isPrimary) return
      pull.current = { id: e.pointerId, x: e.clientX, since: performance.now(), moved: 0 }
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    onPointerMove(e: PointerEvent<HTMLDivElement>) {
      const p = pull.current
      if (p?.id !== e.pointerId) return
      p.moved = (p.x - e.clientX) / (size.width * 0.62)
      if (Math.abs(p.x - e.clientX) > 5) curtain.current!.drag(p.moved)
    },
    onPointerUp(e: PointerEvent<HTMLDivElement>) {
      const p = pull.current
      if (p?.id !== e.pointerId) return
      pull.current = null
      curtain.current!.release((p.moved / Math.max(1, performance.now() - p.since)) * 260)
    },
    onPointerCancel: lost,
    onLostPointerCapture: lost,
  }

  const { u, width, height, narrow } = size
  const { top } = track(size)
  const words = routeLines(shown.title)
  const longest = Math.max(...words.map((w) => w.length))
  const heading = narrow
    ? Math.min(92 * u, (width - 56 * u) / (longest * 0.49))
    : Math.min((words.length > 1 ? 112 : 136) * u, (670 * u) / (longest * 0.475), height * 0.17)
  const connected = !!ride.devices.trainer
  const pulse = ride.pulse
  const heart = !!ride.devices.heart || pulse !== undefined
  const heartLabel =
    pulse === undefined
      ? t('Pulssensor verbunden, warte auf Puls', 'Heart rate sensor connected, waiting for heart rate')
      : t('Puls ', 'Heart rate ') + pulse + ' bpm'
  const devicesLabel = connected
    ? t('Hardware verbunden, Geräte verwalten', 'Hardware connected, manage devices')
    : heart
      ? t('Rolle verbinden, Geräte verwalten', 'Connect trainer, manage devices')
      : t('Hardware verbinden', 'Connect hardware')
  const searching = !connected && ride.pairing.trainer
  const light = lights[lightChoice(profile)]
  const LightIcon = light.symbol
  // The name of the next route runs along the slanted edge.
  const slot = 150 * u + height * lean * 0.28
  const foot = height - 60 * u
  const along = width - 78 * u + (height / 2 - foot) * lean - (width - slot)
  const lines = useMemo(() => routeOrder.map((id) => circuits[id]), [])
  const hardware = (
    <button
      className="hardware"
      data-linked={connected || undefined}
      aria-label={devicesLabel}
      aria-description={heart ? heartLabel : undefined}
      onClick={() => open('devices')}
    >
      {connected ? (
        <BluetoothConnected weight="bold" />
      ) : searching ? (
        <SpinnerGap className="spin" />
      ) : (
        <Bluetooth weight="bold" />
      )}
      <span>
        {heart
          ? connected
            ? t('Rolle', 'Trainer')
            : t('Rolle verbinden', 'Connect trainer')
          : connected
            ? t('Hardware verbunden', 'Hardware connected')
            : t('Hardware verbinden', 'Connect hardware')}
      </span>
      {heart && (
        <b
          role="img"
          aria-label={heartLabel}
          title={heartLabel}
          className="home-pulse"
          data-live={pulse !== undefined || undefined}
        >
          <Heart weight={pulse === undefined ? 'regular' : 'fill'} />
          {pulse ?? '–'} bpm
        </b>
      )}
    </button>
  )
  const trial = (
    <button
      className="trial"
      title={t(
        'Ohne Hardware mit simulierter Leistung fahren',
        'Ride with simulated power, without hardware',
      )}
      disabled={!ready || searching || switching}
      onClick={() => props.begin('demo')}
    >
      {ready ? <Play weight="fill" /> : <SpinnerGap className="spin" />}
      <span>{t('Probefahrt', 'Demo ride')}</span>
    </button>
  )
  const fullscreen = (
    <IconButton
      className={welcome ? 'welcome-fullscreen' : ''}
      label={full ? t('Vollbild beenden', 'Exit full screen') : t('Vollbild', 'Full screen')}
      onClick={expand}
    >
      {full ? <ArrowsInSimple /> : <ArrowsOutSimple />}
    </IconButton>
  )
  const resumeLabel =
    recovery &&
    `${recovery.source === 'demo' ? t('Probefahrt fortsetzen', 'Resume demo ride') : t('Fahrt fortsetzen', 'Resume ride')} · ${elapsed(recovery.state.frame.seconds)}`
  const unfinished = recovery && (
    <button
      className="open-workout"
      aria-label={resumeLabel}
      title={resumeLabel}
      onClick={() => recover(recovery)}
    >
      <Clock />
      <span className="resume-full">{resumeLabel}</span>
      <span className="resume-short">
        {t('Weiter ·', 'Continue ·')} {elapsed(recovery.state.frame.seconds)}
      </span>
      <ArrowRight />
    </button>
  )
  return (
    <section
      ref={page}
      className="home"
      aria-label={t('Startseite', 'Start page')}
      data-page={welcome ? 'welcome' : 'start'}
      data-narrow={narrow || undefined}
      data-backdrop={props.backdrop || undefined}
      data-away={away || undefined}
      style={{ '--u': u + 'px' } as React.CSSProperties}
    >
      <div className="scenes" aria-hidden="true">
        {routeOrder.map((id) => {
          const video = scenes.film(id, ride.light)
          return (
            <div key={id} data-route={id} data-current={id === course.id || undefined} className="scene">
              <div>
                <div className="take">
                  <img alt="" draggable={false} />
                  {video &&
                    (!welcome || !film || props.backdrop) &&
                    (course.id === id || picked === id) && (
                      <RouteFilm key={ride.light} src={video} paused={props.pauseFilm} />
                    )}
                </div>
                <i />
              </div>
            </div>
          )
        })}
      </div>
      {film && (
        <WelcomeFilm
          playing={welcome && !props.backdrop && !props.pauseFilm}
          // Keep the last intro frame for the fade, but give its decoder a
          // rest before the next course starts a second route film.
          fade={!switching && !props.backdrop && !props.pauseFilm}
          tell={follow}
          missing={withoutFilm}
        />
      )}
      <div className="veil" aria-hidden="true" />
      <canvas ref={canvas} className="lanes" aria-hidden="true" />
      <div className="welcome-mark" aria-hidden={!welcome}>
        <img src="/strom-marke.svg" alt="" />
        <strong>STROM</strong>
      </div>
      {film && <WelcomeMap seconds={seconds} size={size} resume={!!recovery} />}
      {welcome ? (
        <>
          {fullscreen}
          <div className="welcome-row">
            {unfinished}
            <RoomButton place="welcome" open={() => open('together')} />
            <div>
              <button className="lane-button" onClick={() => setWelcome(false)}>
                <span>{t('Workout starten', 'Start workout')}</span>
              </button>
              {hardware}
              {trial}
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="brow" aria-hidden="true" />
          <div className="pull" {...drag} />
          <MenuBar
            page="home"
            open={open}
            logo={() => setWelcome(true)}
            logoLabel={t('Strom, zur Startseite', 'Strom, to the start page')}
          >
            <RoomButton place="home" open={() => open('together')} />
            <button
              className="light"
              title={t('Licht ändern: ', 'Change light: ') + lights[light.next].label}
              onClick={() => ride.updateProfile(chooseLight(light.next))}
            >
              <LightIcon />
              <span>{light.label}</span>
            </button>
            {hardware}
            <IconButton label={t('Einstellungen', 'Settings')} onClick={() => open('settings')}>
              <GearSix />
            </IconButton>
            {fullscreen}
          </MenuBar>
          <div className="route-shapes" role="group" aria-label={t('Strecke wählen', 'Choose route')}>
            {lines.map((c) => (
              <button
                key={c.id}
                onClick={() => (c === shown && !switching ? open('routes') : choose(c.id))}
                aria-pressed={c === shown}
                aria-label={c.title}
                title={c.cityName + ' · ' + c.title}
              >
                <RouteLine course={c} />
                <span>{c.title}</span>
              </button>
            ))}
          </div>
          {!narrow && (
            <button
              className="next-route"
              aria-label={t('Nächste Strecke: ', 'Next route: ') + next.title}
              style={{ width: slot }}
              onClick={() => choose(next.id)}
            >
              <span
                style={{
                  transform: `translate(${along}px,${foot}px) rotate(-75.426deg) translateY(-50%)`,
                }}
              >
                <b>{next.title}</b>
                <i>{km(next.length)} km</i>
              </span>
            </button>
          )}
          <div className="start-copy" ref={copy} style={{ bottom: height - top + 86 * u }}>
            <h1 style={{ '--route-size': heading + 'px' } as React.CSSProperties}>
              {words.map((w) => (
                <span key={w}>{w} </span>
              ))}
            </h1>
            <div className="facts">
              <p>
                <span>{shown.cityName}</span> <b>{km(shown.length)}</b> km{' '}
                <b>{Math.round(shown.ascent)}</b> {t('hm', 'm')}
              </p>
              <button
                title={
                  startName + t(' · Startpunkt auf der Karte wählen', ' · choose start point on the map')
                }
                onClick={() => open('routes')}
              >
                <span>
                  {t('Start:', 'Start:')} {startName}
                </span>
              </button>
            </div>
            <div className="go-row">
              <button
                className="lane-button"
                title={
                  connected
                    ? undefined
                    : t('Verbindet zuerst deine Rolle', 'Connects your trainer first')
                }
                disabled={switching || (connected ? !ready : searching)}
                onClick={() => (connected ? props.begin('trainer') : pair(true))}
              >
                <span>
                  {searching ? t('Suche Rolle', 'Looking for trainer') : t('Losfahren', 'Start riding')}
                </span>
              </button>
              {unfinished}
            </div>
          </div>
          <div
            className="goal-row"
            data-aim={aim.kind || undefined}
            style={{ top: top - 60 * u, right: narrow || !aim.kind ? undefined : slot }}
          >
            <button
              type="button"
              className="wish-open"
              ref={planner}
              aria-label={planLabel}
              title={planLabel}
              data-plan-switch=""
              onClick={() => open('planner')}
            >
              <MapTrifold weight="bold" />
              <span>{destination || t('Strecke planen', 'Plan route')}</span>
            </button>
            {aim.kind && (
              <button
                className="wish-clear"
                title={t('Ziel entfernen', 'Remove goal')}
                aria-label={t('Ziel entfernen', 'Remove goal')}
                onClick={() => {
                  ride.updateProfile(noGoal)
                  planner.current?.focus({ preventScroll: true })
                }}
              >
                <X weight="bold" />
              </button>
            )}
            <button
              type="button"
              className="plan-opener"
              ref={training}
              aria-description={mode + (expected ?? '')}
              data-pulse={planned?.kind === 'pulse' || undefined}
              aria-label={t('Trainingsziel', 'Training goal')}
              title={t('Trainingsziel festlegen (T)', 'Set training goal (T)')}
              onClick={() => open('training')}
            >
              {planned ? <Target weight="bold" /> : <Bicycle weight="bold" />}
              <span>
                {mode}
                {expected && <span className="plan-expected">{expected}</span>}
              </span>
              {!planned && <CaretDown className="plan-caret" weight="bold" aria-hidden="true" />}
            </button>
            {planned && (
              <button
                type="button"
                className="wish-clear"
                aria-label={removePlan}
                title={removePlan}
                onClick={() => {
                  // The route, start point and distance are independent of the training plan.
                  if (ride.plan()) training.current?.focus({ preventScroll: true })
                }}
              >
                <X weight="bold" />
              </button>
            )}
            {planned ? (
              planned.kind === 'pulse' && (
                <div className="home-zone">
                  <Switch
                    label={t('Pulsziel anzeigen', 'Show heart rate goal')}
                    value={profile.zoneGuide}
                    change={(zoneGuide) => ride.updateProfile({ zoneGuide })}
                  />
                  <button
                    type="button"
                    className="quiet"
                    title={t('Pulsziel ändern', 'Change heart rate goal')}
                    onClick={() => open('training')}
                  >
                    {t('Pulsziel', 'Heart rate goal')}
                  </button>
                </div>
              )
            ) : (
              <div className="home-zone">
                <Switch
                  label={t('Zone 2 anzeigen', 'Show zone 2')}
                  value={!!profile.pulseTarget && profile.zoneGuide}
                  change={(zoneGuide) => {
                    ride.updateProfile({ zoneGuide })
                    if (zoneGuide && !profile.pulseTarget) open('settings')
                  }}
                />
                <button
                  className="quiet"
                  title={t('Pulsgrenzen für Zone 2 einstellen', 'Set heart rate limits for zone 2')}
                  onClick={() => open('settings')}
                >
                  Zone 2
                  {!narrow && (
                    <span>
                      {profile.pulseTarget
                        ? profile.pulseTarget.min + '–' + profile.pulseTarget.max + ' bpm'
                        : t('Einrichten', 'Set up')}
                    </span>
                  )}
                </button>
              </div>
            )}
          </div>
          <GoalLanes
            course={course}
            goal={goal}
            pace={pace}
            size={size}
            preview={setDraft}
            commit={(g) => ride.updateProfile(g)}
          />
        </>
      )}
      {note && (
        <div className="notice" role="status">
          {note}
        </div>
      )}
    </section>
  )
}
