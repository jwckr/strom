import { t } from '../i18n'
import { macScan, offersMacScan, type ScanState } from '../sensors/mac'
import { useEffect, useLayoutEffect, useMemo, useState, useRef, type CSSProperties } from 'react'
import type { Device, Workout } from '../training/session'
import { SpinnerGap, WarningCircle } from './icons'
import { ControlLog, SignalCheck } from './SignalCheck'
import { PulseCheck, WhoopSetup } from './PulseSetup'
import { num, fixed } from './format'
import { development } from '../training/cadence'
import { RideBar } from './RideBar'
import { straight } from './LaneControls'
import { useLanePage } from './lanePage'
import './data-page.css'
import './lane-page.css'

function Drivetrain({ ride }: { ride: Workout }) {
  const p = ride.profile
  const [values, setValues] = useState({
    frontTeeth: String(p.frontTeeth),
    rearTeeth: String(p.rearTeeth),
    wheelMm: String(p.wheelMm),
  })
  const fields = [
    ['frontTeeth', t('Kettenblatt', 'Chainring'), 20, 70, 'Z'],
    ['rearTeeth', t('Ritzel', 'Sprocket'), 9, 60, 'Z'],
    ['wheelMm', t('Radumfang', 'Wheel circumference'), 1200, 2650, 'mm'],
  ] as const
  const speed = ride.signalsNow.speedKmh
  return (
    <details className="drive-settings">
      <summary>
        {t('Pedalbewegung ·', 'Pedalling ·')} {p.frontTeeth} × {p.rearTeeth}
      </summary>
      <p>
        {t(
          'Ohne Trittfrequenzsensor schätzt Strom die Bewegung aus Tempo und Gang. Die Schätzung steuert nur die Beine im Spiel.',
          'Without a cadence sensor, Strom estimates the movement from speed and gear. The estimate only drives the legs in the game.',
        )}
      </p>
      <div className="lane-fields">
        {fields.map(([key, title, min, max, unit]) => (
          <label key={key}>
            {title}
            <input
              type="number"
              aria-label={title}
              min={min}
              max={max}
              step="1"
              value={values[key]}
              onChange={(e) => setValues({ ...values, [key]: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
              onBlur={() => {
                const next = Number(values[key])
                if (!Number.isInteger(next) || next < min || next > max) {
                  setValues({ ...values, [key]: String(p[key]) })
                } else if (p[key] !== next) ride.updateProfile({ [key]: next })
              }}
            />
            {unit}
          </label>
        ))}
      </div>
      <p className="fine">
        {fixed(development(p), 2)} {t('m pro Kurbelumdrehung', 'm per crank turn')}
        {ride.devices.trainer &&
          ride.signalsNow.cadenceRpm === undefined &&
          ride.signalsNow.powerW !== undefined && (
            <>
              {' '}
              · Animation ≈ {num(ride.trainerPedaling)} rpm{' '}
              {speed === undefined
                ? t('(virtuelles Tempo)', '(virtual speed)')
                : t('(Rollentempo)', '(trainer speed)')}
            </>
          )}
      </p>
    </details>
  )
}

const devices = {
  trainer: {
    title: t('Smarttrainer', 'Smart trainer'),
    protocol: t('FTMS oder Cycling Power', 'FTMS or Cycling Power'),
  },
  heart: { title: t('Pulssensor', 'Heart rate sensor'), protocol: 'Bluetooth Heart Rate' },
  cadence: {
    title: t('Trittfrequenz', 'Cadence'),
    protocol: t('Kurbelsensor, optional', 'Crank sensor, optional'),
  },
}

type PeripheralProps = { ride: Workout; kind: Device; mac: boolean; lane: number }
function Peripheral({ ride, kind, mac, lane }: PeripheralProps) {
  const [results, setResults] = useState<ScanState>()
  const active = useRef<ReturnType<typeof macScan> | null>(null)
  useEffect(
    () => () => {
      active.current?.cancel()
      active.current = null
    },
    [],
  )
  function scan() {
    if (kind === 'cadence') return
    const next = macScan(kind, setResults)
    active.current = next
    void ride.pair(kind, next.open).finally(() => {
      if (active.current === next) {
        setResults(undefined)
        active.current = null
      }
    })
  }
  const d = ride.devices[kind],
    pairing = ride.pairing[kind]
  const previous = ride.previousDevice(kind)
  const failure = ride.errors[kind]
  const trainer = kind === 'trainer'
  const signals = ride.deviceReading(kind)
  const { title, protocol } = devices[kind]
  return (
    <section className="device" aria-label={title}>
      <div className={'device-lane lane-row lane-' + lane} data-on={!!d || undefined}>
        <i className="lane-lit" />
        <b className="lane-name" id={'device-' + kind}>
          {title}
        </b>
        <span
          className={
            'device-value' + (d ? ' sensor-data' : '') + (kind === 'heart' ? ' pulse-value' : '')
          }
        >
          {!d ? (
            protocol
          ) : trainer ? (
            <>
              <b>{num(signals.powerW)} W</b>
              {signals.cadenceRpm !== undefined && <span>{num(signals.cadenceRpm)} rpm</span>}
              {signals.speedKmh !== undefined && <span>{fixed(signals.speedKmh)} km/h</span>}
            </>
          ) : kind === 'cadence' ? (
            <b>
              {signals.cadenceRpm === undefined
                ? t('Warte auf Kurbelumdrehung', 'Waiting for a crank turn')
                : num(signals.cadenceRpm) + ' rpm'}
            </b>
          ) : (
            <>
              {signals.heartRateBpm !== undefined && <b>{num(signals.heartRateBpm)} bpm</b>}
              <span role="status">
                {signals.heartRateBpm === undefined
                  ? t('Verbunden · warte auf frische Werte', 'Connected · waiting for fresh readings')
                  : 'Live'}
              </span>
            </>
          )}
        </span>
        {d ? (
          <button
            type="button"
            className="device-link"
            aria-describedby={'device-' + kind}
            onClick={() => void ride.unpair(kind)}
          >
            {t('Trennen', 'Disconnect')}
          </button>
        ) : (
          <button
            type="button"
            className="device-link"
            aria-describedby={'device-' + kind}
            disabled={pairing}
            onClick={() => void ride.pair(kind)}
          >
            {pairing && <SpinnerGap className="spin" />}
            {pairing ? t('Suche…', 'Searching…') : t('Verbinden', 'Connect')}
          </button>
        )}
      </div>
      {d && (
        <p className="device-name">
          {d.name} · {d.protocol}
        </p>
      )}
      {d && kind === 'heart' && <PulseCheck live={signals.heartRateBpm !== undefined} />}
      {d && trainer && <SignalCheck ride={ride} device={d} />}
      {!d && (kind === 'heart' || (!pairing && (trainer || mac || previous))) && (
        <div className="scan-options">
          {previous && !pairing && (
            <button
              type="button"
              className="scan-all recent-device"
              onClick={() => void ride.reconnect(kind)}
            >
              {previous} {t('erneut verbinden', 'reconnect')}
            </button>
          )}
          {trainer && (
            <button type="button" className="scan-all" onClick={() => void ride.pair(kind, 'all')}>
              {t('Alle Bluetooth-Geräte anzeigen', 'Show all Bluetooth devices')}
            </button>
          )}
          {mac && !pairing && (
            <button
              type="button"
              className="scan-all"
              onClick={scan}
              aria-label={
                trainer
                  ? t('Mac-Suche', 'Mac search')
                  : t('Mac-Suche für Pulssensor', 'Mac search for heart rate sensor')
              }
            >
              {t('Mac-Suche', 'Mac search')}
            </button>
          )}
          {kind === 'heart' && <WhoopSetup ride={ride} mac={mac} />}
        </div>
      )}
      {trainer && !d && <ControlLog />}
      {results && !d && (
        <div className="scan-result">
          <p role="status">
            {results.stage === 'permission'
              ? t(
                  'Bestätige die Bluetooth-Freigabe in macOS, falls sie erscheint.',
                  'Confirm the Bluetooth permission in macOS if it appears.',
                )
              : results.stage === 'connecting'
                ? t('Verbindung wird aufgebaut…', 'Connecting…')
                : results.count > 0
                  ? t('Mac empfängt Bluetooth · ', 'Mac receives Bluetooth · ') +
                    results.count +
                    ' ' +
                    (results.count === 1 ? t('Gerät', 'device') : t('Geräte', 'devices')) +
                    t(' in der Nähe', ' nearby')
                  : t(
                      'Der Mac sucht nach Bluetooth-Signalen…',
                      'The Mac is looking for Bluetooth signals…',
                    )}
          </p>
          {results.stage === 'search' && results.count > 0 && !results.devices.length && (
            <p>
              {t('Noch kein passender', 'No matching')}{' '}
              {trainer ? 'Trainer' : t('Pulssensor', 'Heart rate sensor')} {t('gefunden.', 'found.')}
            </p>
          )}
          {results.devices.map((device) => (
            <button
              type="button"
              className="scan-choice"
              key={device.id}
              disabled={results.stage !== 'search'}
              onClick={() => void active.current?.select(device.id)}
            >
              <span>{device.name}</span> <b>{t('Verbinden', 'Connect')}</b>
            </button>
          ))}
          <button type="button" className="scan-all" onClick={() => active.current?.cancel()}>
            {t('Suche abbrechen', 'Cancel search')}
          </button>
        </div>
      )}
      {failure && (
        <div className="callout error" role="alert">
          <WarningCircle />
          <p>{failure}</p>
        </div>
      )}
    </section>
  )
}

export function Devices({
  ride,
  close,
  ready,
  begin,
}: {
  ride: Workout
  close: () => void
  ready: boolean
  begin: () => void
}) {
  const { page, canvas, painter, size } = useLanePage()
  const { u, width, height, narrow } = size
  const list = useRef<HTMLDivElement>(null)
  const thick = (narrow ? 48 : 46) * u
  // The lanes follow the rows, which grow with their details and scroll on small windows.
  const track = useMemo(() => ({ end: narrow ? width + 80 : 900 * u, thick }), [narrow, width, u, thick])
  useLayoutEffect(() => {
    const lanes = painter.current!,
      box = list.current!
    lanes.resize(width, height)
    let last = ''
    const follow = (ms: number) => {
      const tops = Array.from(
        box.querySelectorAll('.device-lane'),
        (row) => row.getBoundingClientRect().top,
      )
      const now = tops.map(Math.round).join()
      if (now === last) return
      last = now
      const { top, bottom } = box.getBoundingClientRect()
      const scrolls = box.scrollHeight > box.clientHeight + 1
      canvas.current!.style.clipPath = scrolls ? `inset(${top}px 0 ${height - bottom}px 0)` : ''
      lanes.show(straight(tops, track.thick, track.end), { from: -9e4, to: -9e4, base: height }, ms)
    }
    follow(850)
    const rows = new ResizeObserver(() => follow(0))
    rows.observe(box.firstElementChild!)
    const scroll = () => follow(0)
    box.addEventListener('scroll', scroll, { passive: true })
    return () => {
      rows.disconnect()
      box.removeEventListener('scroll', scroll)
    }
  }, [painter, canvas, width, height, track])
  const [mac, enableMac] = useState(false)
  useEffect(() => {
    void offersMacScan().then(enableMac)
  }, [])
  const [unavailable, setUnavailable] = useState(!navigator.bluetooth?.requestDevice)
  useEffect(() => {
    const bt = navigator.bluetooth
    if (!bt?.getAvailability) return
    const check = () =>
      void bt
        .getAvailability()
        .then((ok) => setUnavailable(!ok))
        .catch(() => {})
    check()
    window.addEventListener('focus', check)
    return () => window.removeEventListener('focus', check)
  }, [])
  return (
    <dialog
      ref={page}
      className="data-page lane-page hardware-page"
      aria-label="Hardware"
      data-narrow={narrow || undefined}
      style={{ '--u': u + 'px' } as CSSProperties}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
    >
      <div className="lane-veil" aria-hidden="true" />
      <canvas ref={canvas} className="data-lanes" aria-hidden="true" />
      <RideBar ride={ride} close={close} title="Hardware" />
      <div className="hardware-scroll" ref={list}>
        <div>
          <h1>Hardware</h1>
          {unavailable ? (
            <p role="status" className="lane-note error">
              {t(
                'Chrome meldet kein verfügbares Bluetooth. Prüfe unter Systemeinstellungen → Datenschutz & Sicherheit → Bluetooth, ob Google Chrome zugelassen ist.',
                'Chrome reports no available Bluetooth. Check under System Settings → Privacy & Security → Bluetooth whether Google Chrome is allowed.',
              )}
            </p>
          ) : (
            <p className="lane-note">
              {ride.devices.trainer
                ? t(
                    'Verbundene Geräte leuchten. Du kannst losfahren.',
                    'Connected devices light up. You can start riding.',
                  )
                : t(
                    'Verbinde zuerst deine Rolle. Puls und Trittfrequenz sind optional.',
                    'Connect your trainer first. Heart rate and cadence are optional.',
                  )}
            </p>
          )}
          <Peripheral ride={ride} mac={mac} kind="trainer" lane={0} />
          <Peripheral ride={ride} mac={mac} kind="heart" lane={1} />
          <Peripheral ride={ride} mac={false} kind="cadence" lane={2} />
          <div className="device-more">
            {!ride.devices.trainer && (
              <details className="instructions">
                <summary>{t('Die Liste bleibt leer?', 'Is the list still empty?')}</summary>
                <p>
                  {t(
                    'Prüfe, ob die Statusleuchte der Rolle an ist. Trenne die Rolle von anderen Trainings-Apps, auch auf dem Handy, und tritt kurz in die Pedale.',
                    'Check that the trainer’s status light is on. Disconnect the trainer from other training apps, also on your phone, and pedal briefly.',
                  )}
                </p>
                <p>
                  {t(
                    'Wähle „Alle Bluetooth-Geräte anzeigen“ und suche bei einer Van Rysel nach VANRYSEL-HT. Wähle nur ein Gerät aus, das du eindeutig zuordnen kannst.',
                    'Choose “Show all Bluetooth devices” and, for a Van Rysel, look for VANRYSEL-HT. Only select a device you can clearly identify.',
                  )}
                </p>
                <p>
                  {t(
                    'Falls gar keine Geräte erscheinen, erlaube Google Chrome auf dem Mac unter Systemeinstellungen → Datenschutz & Sicherheit → Bluetooth den Zugriff.',
                    'If no devices appear at all, allow Google Chrome access on your Mac under System Settings → Privacy & Security → Bluetooth.',
                  )}
                </p>
                {mac && (
                  <p>
                    {t(
                      'Mit „Mac-Suche“ kannst du direkt über macOS nach Fitnessgeräten suchen. Der lokale Helfer verbindet erst nach deiner Auswahl.',
                      'With “Mac search” you can look for fitness devices directly through macOS. The local helper only connects after you choose.',
                    )}
                  </p>
                )}
              </details>
            )}
            {ride.signalsNow.cadenceRpm === undefined && <Drivetrain ride={ride} />}
          </div>
          {(ride.drive.view?.control.on || ride.source === 'demo') && (
            <p className="device-name">
              {ride.drive.view?.control.on
                ? t('Regelung aktiv · X zum Stoppen', 'Control active · X to stop')
                : t('Probefahrt · Sensorwerte nur hier', 'Demo ride · sensor readings only here')}
            </p>
          )}
        </div>
      </div>
      <div className="lane-actions">
        {ride.devices.trainer && !ride.session ? (
          <button
            type="button"
            className="lane-button"
            disabled={!ready}
            title={
              ready ? undefined : t('Die Strecke wird noch geladen.', 'The route is still loading.')
            }
            aria-busy={!ready}
            onClick={begin}
          >
            {t('Losfahren', 'Start riding')}
          </button>
        ) : (
          <button type="button" className="lane-button" onClick={close}>
            {t('Fertig', 'Done')}
          </button>
        )}
      </div>
    </dialog>
  )
}
