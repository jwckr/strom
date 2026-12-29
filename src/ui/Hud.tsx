import { t } from '../i18n'
import { StartActions } from './StartActions'
import { TargetLink } from './TrainingPage'
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { Highlight, Workout } from '../training/session'
import { wattTarget } from '../training/wattTarget'
import { DemoControl } from './DemoControl'
import { WattControl } from './WattControl'
import { bandAt, personalBands } from '../training/pulseBands'
import {
  ArrowRight,
  ArrowUpRight,
  Bluetooth,
  BluetoothConnected,
  Camera,
  ChartLineUp,
  Check,
  FlagCheckered,
  GearSix,
  Heart,
  Lightning,
  Pause,
  Play,
  SpinnerGap,
  SpeakerHigh,
  SpeakerSlash,
  Mountains,
  Timer,
  X,
  ArrowsOutSimple,
  ArrowsInSimple,
  ArrowsClockwise,
  Speedometer,
  Path,
} from './icons'
import { IconButton, Logo } from './shared'
import { RideMessages, rideNotice } from './RideMessages'
import { distance, elapsed, fixed, rideDistance, num } from './format'
import { RoomButton } from './RideRoom'
import { MiniMap, RideLocation } from './Map'
import './hud-sensors.css'
import './pulse-bands.css'
import { Fan } from './fan'
import './ride-actions.css'

export type Panel =
  | 'settings'
  | 'wardrobe'
  | 'devices'
  | 'together'
  | 'routes'
  | 'planner'
  | 'history'
  | 'training'
  | 'finish'
  | 'result'
  | null
type Open = (name: Panel) => void

/** An automatic change of the target power that the trainer has confirmed.
 * Pass it only then, with a new id each time, and drop it once the ride pauses or ends:
 * the notice hides itself, but a Hud mounted again would show a change it still receives. */
export type TargetChange = { id: number; watts: number; previousWatts: number }

function Metric({
  icon,
  label,
  value,
  unit,
  kind,
}: {
  icon: ReactNode
  label: string
  value: string
  unit?: string
  kind: 'speed' | 'distance' | 'time' | 'ascent'
}) {
  return (
    <div className={'metric ' + kind} role="group" aria-label={label}>
      <span className="metric-label">
        {icon}
        {label}
      </span>
      <span className="reading">
        <b>{value}</b>
        {unit && <small>{unit}</small>}
      </span>
    </div>
  )
}

function Sensors({ ride, open }: { ride: Workout; open: Open }) {
  // The animation can derive a pedalling rate even when no sensor reported one.
  if (ride.source === 'demo') return null
  const cadence = ride.signalsNow.cadenceRpm
  const pulse = ride.pulse
  if (pulse === undefined && cadence === undefined) return null
  const target = ride.pulseTarget
  // A resumed ride keeps the zone 2 it was recorded with, so that zone and goal never disagree.
  const bands = personalBands({
    pulseBands: ride.profile.pulseBands,
    pulseTarget: ride.session?.session.pulseZone?.target ?? ride.profile.pulseTarget,
  })
  // With nothing but zone 2, its own cell already says whether the pulse is inside.
  const compared = target && !ride.drive.programmed && Object.keys(bands).length === 1
  const zoned =
    pulse !== undefined && ride.profile.zoneGuide && !compared && Object.keys(bands).length > 0
  const band = zoned ? bandAt(bands, pulse) : undefined
  const cells = [cadence, pulse, target].filter((cell) => cell !== undefined).length
  return (
    <button
      type="button"
      className="ride-sensors"
      data-cells={cells}
      onClick={() => open('devices')}
      title={t('Sensoren öffnen', 'Open sensors')}
    >
      {cadence !== undefined && (
        <span className="cadence">
          <ArrowsClockwise weight="bold" aria-hidden="true" />
          <b>{num(cadence)}</b> <small>rpm</small>
        </span>
      )}
      {pulse !== undefined && (
        <span className="pulse" data-zoned={zoned || undefined}>
          <Heart weight="fill" aria-hidden="true" />
          <b>{num(pulse)}</b> <small>bpm</small>
          {band && (
            <>
              {' '}
              <span
                className="pulse-band"
                role="img"
                aria-label={t('Aktuell in Zone ', 'Currently in zone ') + band}
              >
                Z{band}
              </span>
            </>
          )}
        </span>
      )}
      {pulse !== undefined && target && (
        <span className="pulse-target">
          <span>
            <strong>{ride.drive.programmed ? t('Pulsziel', 'Heart rate goal') : 'Zone 2'}</strong>{' '}
            {target.min}–{target.max} bpm
          </span>{' '}
          {pulse < target.min ? (
            <strong>
              {num(target.min - pulse)} {t('darunter', 'below')}
            </strong>
          ) : pulse > target.max ? (
            <strong>
              {num(pulse - target.max)} {t('darüber', 'above')}
            </strong>
          ) : (
            <strong className="in-range">
              <Check weight="bold" aria-hidden="true" /> {t('Im Bereich', 'In range')}
            </strong>
          )}
        </span>
      )}
    </button>
  )
}

function TargetNotice({ watts, previousWatts }: TargetChange) {
  const [visible, setVisible] = useState(true)
  useEffect(() => {
    const timer = setTimeout(() => setVisible(false), 6000)
    return () => clearTimeout(timer)
  }, [])
  const target = Math.round(watts)
  const previous = Math.round(previousWatts)
  // Also rejects NaN: only a real, visible difference is worth a glance.
  if (!visible || !(target > previous || target < previous)) return null
  const raised = target > previous
  return (
    <div className={'target-change' + (raised ? '' : ' lowered')}>
      <span role="img" aria-label={raised ? t('Erhöht', 'Raised') : t('Gesenkt', 'Lowered')}>
        <ArrowUpRight weight="bold" aria-hidden="true" />
      </span>{' '}
      {t('Ziel', 'Goal')} <b>{target}</b> <small>W</small>
    </div>
  )
}

function Goals({ ride, finish }: { ride: Workout; finish?: Highlight }) {
  const { targetKm, targetMinutes } = ride.profile
  if (!ride.session || (!targetKm && !targetMinutes)) return null
  const metres = targetKm * 1000 - ride.frame.distanceM
  const seconds = targetMinutes * 60 - ride.frame.seconds
  const showDistance = targetKm > 0 && (!finish || metres > 0)
  const showTime = targetMinutes > 0 && (!finish || seconds > 0)
  // Keep the row in place if a simultaneous 5 km mark has the whole message.
  // Only announce the finish. The remaining counter can change every second.
  return (
    <div className="goal-note">
      {finish && !finish.km ? (
        <span className="goal-arrival" key={finish.id} role="status">
          {finish.title} <b>{finish.subtitle}</b>
        </span>
      ) : (
        (showDistance || showTime) && <FlagCheckered aria-hidden="true" />
      )}
      {showDistance && (
        <span>
          {metres <= 0
            ? t('Distanzziel erreicht', 'Distance goal reached')
            : distance(Math.ceil(metres)) + t(' bis zum Ziel', ' to the finish')}
        </span>
      )}
      {showTime && (
        <span>
          {seconds <= 0
            ? t('Zeitziel erreicht', 'Time goal reached')
            : elapsed(Math.ceil(seconds)) + t(' übrig', ' left')}
        </span>
      )}
    </div>
  )
}

function Instruments({
  ride,
  open,
  targetChange,
}: {
  ride: Workout
  open: Open
  targetChange?: TargetChange
}) {
  const { frame } = ride
  const watts = num(ride.watts)
  return (
    <section className="instruments" aria-label={t('Live-Daten', 'Live data')}>
      <div className="primary-metrics">
        <div
          className={'metric watts' + (watts.length > 3 ? ' large' : '')}
          role="group"
          aria-label={
            ride.source === 'demo' ? t('Simulierte Leistung', 'Simulated power') : t('Leistung', 'Power')
          }
        >
          <b>{watts}</b>
          <small>
            <Lightning weight="fill" />W
          </small>
        </div>
        <Metric
          label={t('Tempo', 'Speed')}
          icon={<Speedometer />}
          value={fixed(frame.speedMps * 3.6)}
          unit="km/h"
          kind="speed"
        />
        <Metric
          label={t('Distanz', 'Distance')}
          icon={<Path />}
          {...rideDistance(frame.distanceM)}
          kind="distance"
        />
        <Metric
          label={t('Anstieg', 'Climb')}
          icon={<Mountains />}
          value={num(frame.ascentM)}
          unit={t('hm', 'm')}
          kind="ascent"
        />
        <Metric
          label={t('Fahrzeit', 'Ride time')}
          icon={<Timer />}
          value={elapsed(frame.seconds, true)}
          kind="time"
        />
      </div>
      <Sensors ride={ride} open={open} />
      <div role="status" aria-atomic="true" className="target-announcer">
        {targetChange && <TargetNotice key={targetChange.id} {...targetChange} />}
      </div>
    </section>
  )
}

function Actions({
  ride,
  open,
  ready,
  pair,
  tell,
}: {
  ride: Workout
  open: Open
  ready: boolean
  pair: () => void
  tell?: (text: string) => void
}) {
  const { phase } = ride
  if (phase === 'ready') return <StartActions ride={ride} ready={ready} pair={pair} />
  if (phase === 'waiting' && !ride.autoPaused)
    return (
      <div className="action-dock">
        <div className="action-status" role="status">
          <ArrowsClockwise weight="bold" aria-hidden="true" />
          {ride.frame.seconds > 0
            ? t('Zum Fortsetzen treten', 'Pedal to continue')
            : t('Zum Start lostreten', 'Pedal to start')}
        </div>
        <button type="button" className="transport-finish" onClick={() => ride.pause()}>
          <X weight="bold" aria-hidden="true" />
          {ride.frame.seconds > 0 ? t('Zur Pause', 'To the pause') : t('Abbrechen', 'Cancel')}
        </button>
      </div>
    )
  if (phase === 'saving')
    return (
      <div className="action-dock">
        <div className="action-status" role="status">
          <SpinnerGap className="spin" aria-hidden="true" />
          {ride.session?.discarding ? t('Verwerfen…', 'Discard…') : t('Speichern…', 'Saving…')}
        </div>
      </div>
    )
  if (ride.session?.conflict)
    return (
      <div className="transport paused">
        <button type="button" className="transport-finish" onClick={() => open('finish')}>
          <FlagCheckered weight="fill" />
          {t('Lokale Kopie', 'Local copy')}
        </button>
      </div>
    )
  return <Transport ride={ride} open={open} ready={ready} pair={pair} tell={tell} />
}

/** While riding, pause and finish show. The power buttons keep their place and their hit area, so that
 * nothing moves under the pointer when they unfold. */
function Transport({
  ride,
  open,
  ready,
  pair,
  tell,
}: {
  ride: Workout
  open: Open
  ready: boolean
  pair: () => void
  tell?: (text: string) => void
}) {
  const paused = ride.phase === 'paused'
  const [fan] = useState(() => new Fan())
  const unfolded = useSyncExternalStore(fan.subscribe, fan.isOpen, fan.isOpen)
  const area = useRef<HTMLDivElement>(null)
  const playPause = useRef<HTMLButtonElement>(null)
  const keepOpen = paused || ride.autoPaused || ride.demoGear !== undefined
  useEffect(() => fan.setPaused(keepOpen), [fan, keepOpen])
  const target = wattTarget(ride)
  const wish = target?.watts
  // Show the figure after every step, also for the keys.
  useEffect(() => {
    if (wish !== undefined) fan.hold()
  }, [fan, wish])
  // Chromium may disable the focused +/- button without sending blur.
  useEffect(() => {
    const focused = document.activeElement
    if (!area.current?.contains(focused) || focused?.matches(':disabled')) fan.focus(false)
  }, [fan, paused, ride.demoPower, ride.demoGear, wish, ready, ride.pairing.trainer])
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (!area.current?.contains(event.target as Node)) fan.release()
    }
    document.addEventListener('pointerdown', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      fan.release()
    }
  }, [fan])
  const reconnect = paused && ride.source === 'trainer' && !ride.devices.trainer
  const demo = ride.source === 'demo'
  const progress = (ride.frame.distanceM % ride.course.length) / ride.course.length
  const verb = reconnect
    ? t('Neu verbinden', 'Reconnect')
    : paused
      ? t('Weiterfahren', 'Ride on')
      : t('Pause', 'Pause')
  return (
    <div
      ref={area}
      className={'transport fan' + (paused ? ' paused' : '')}
      data-open={keepOpen || unfolded || undefined}
      onPointerEnter={(event) => fan.hover(event, true)}
      onPointerLeave={(event) => fan.hover(event, false)}
      onPointerDownCapture={(event) => fan.press(event)}
      onPointerCancel={() => fan.cancel()}
      onClickCapture={(event) =>
        fan.click(
          event,
          !!(event.target as Element).closest('.transport-switch'),
          !!(event.target as Element).closest('.transport-finish'),
        )
      }
      onFocus={(event) => fan.focus(event.target.matches(':focus-visible'))}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) fan.focus(false)
      }}
    >
      {demo && !paused ? (
        <DemoControl ride={ride} />
      ) : target ? (
        <WattControl ride={ride} target={target} tell={tell} />
      ) : (
        <span className="transport-name" aria-hidden="true">
          {verb}
        </span>
      )}
      <button
        type="button"
        className="transport-switch"
        ref={playPause}
        disabled={reconnect ? ride.pairing.trainer : paused && !ready}
        aria-label={verb}
        title={
          (reconnect && ride.previousDevice('trainer')) ||
          verb + ' · ' + Math.floor(progress * 100) + t(' % der Runde', ' % of the lap')
        }
        onClick={() => {
          if (reconnect) void pair()
          else if (paused) ride.resume()
          else ride.pause()
        }}
      >
        <svg className="lap-ring" viewBox="0 0 64 64" aria-hidden="true">
          <circle cx="32" cy="32" r="30" />
          <circle cx="32" cy="32" r="30" pathLength="100" strokeDasharray={100 * progress + ' 100'} />
        </svg>
        <span>
          {reconnect ? (
            <Bluetooth weight="bold" />
          ) : paused ? (
            <Play weight="fill" />
          ) : (
            <Pause weight="fill" />
          )}
        </span>
      </button>
      <button
        type="button"
        className="transport-finish"
        onClick={() => {
          if (ride.running || ride.autoPaused) ride.pause()
          // The dialog restores focus here. Space after Escape should resume, not reopen Finish.
          playPause.current?.focus({ preventScroll: true })
          open('finish')
        }}
      >
        <span>
          <FlagCheckered weight="fill" />
          {t('Beenden', 'Finish')}
        </span>
      </button>
    </div>
  )
}

export function Hud({
  ride,
  open,
  ready,
  fullscreen,
  toggleFullscreen,
  camera,
  lookBack,
  pair,
  message,
  tell,
  targetChange,
}: {
  ride: Workout
  open: Open
  ready: boolean
  fullscreen: boolean
  toggleFullscreen: () => void
  camera: () => void
  lookBack: () => void
  pair: () => void
  message: string
  /** Shows a short text as the next `message`. */
  tell?: (text: string) => void
  targetChange?: TargetChange
}) {
  const demo = ride.source === 'demo'
  const connected = ride.devices.trainer && !demo
  const minimal = ride.profile.display === 'minimal' && ride.running
  const highlight = ride.currentHighlight
  const notice = rideNotice(ride, message)
  return (
    <div className="cockpit">
      <div className="ride-top">
        <div className="identity">
          <Logo />
          <button
            className={'connection' + (connected ? ' connected' : '')}
            aria-label={t('Sensoren', 'Sensors')}
            onClick={() => open('devices')}
          >
            {connected ? (
              <>
                <BluetoothConnected weight="bold" />
                {t('Verbunden', 'Connected')}
              </>
            ) : (
              <>
                <Bluetooth weight="bold" />
                {t('Sensoren', 'Sensors')}
              </>
            )}
          </button>
          {minimal && <RoomButton place="minimal" open={() => open('together')} />}
          {ride.session && <TargetLink ride={ride} edit={() => open('training')} tell={tell} />}
        </div>
        <Instruments ride={ride} open={open} targetChange={targetChange} />
        {!minimal && (
          <MiniMap ride={ride} open={() => open('routes')} together={() => open('together')} />
        )}
        <RideMessages ride={ride} message={message} lookBack={lookBack} />
      </div>
      <div className="ride-bottom">
        {minimal ? (
          <button className="show-more" onClick={() => ride.updateProfile({ display: 'full' })}>
            {t('Alle Anzeigen', 'All displays')} <ArrowRight />
          </button>
        ) : (
          <RideLocation ride={ride} open={() => open('routes')} />
        )}
        <div className="ride-actions">
          <Goals
            ride={ride}
            finish={highlight?.goal && (highlight.km || !notice) ? highlight : undefined}
          />
          <Actions ride={ride} open={open} ready={ready} pair={pair} tell={tell} />
        </div>
        <nav className="tools" aria-label={t('Fahrmenü', 'Ride menu')}>
          <IconButton label={t('Live-Statistik', 'Live statistics')} onClick={() => open('history')}>
            <ChartLineUp />
          </IconButton>
          <IconButton label={t('Kamera wechseln (C)', 'Switch camera (C)')} onClick={camera}>
            <Camera />
          </IconButton>
          <IconButton
            label={
              ride.profile.sound
                ? t('Ton ausschalten (S)', 'Turn sound off (S)')
                : t('Ton einschalten (S)', 'Turn sound on (S)')
            }
            onClick={() => ride.updateProfile({ sound: !ride.profile.sound })}
          >
            {ride.profile.sound ? <SpeakerHigh /> : <SpeakerSlash />}
          </IconButton>
          <IconButton label={t('Einstellungen', 'Settings')} onClick={() => open('settings')}>
            <GearSix />
          </IconButton>
          <IconButton
            label={
              fullscreen
                ? t('Vollbild beenden (F)', 'Exit full screen (F)')
                : t('Vollbild (F)', 'Full screen (F)')
            }
            onClick={toggleFullscreen}
          >
            {fullscreen ? <ArrowsInSimple /> : <ArrowsOutSimple />}
          </IconButton>
        </nav>
      </div>
    </div>
  )
}
