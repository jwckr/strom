import { t } from '../i18n'
import { useEffect, useState } from 'react'
import { controlLog, type SensorConnection } from '../sensors'
import type { Workout } from '../training/session'
import { signalWindowMs } from '../training/signal'
import { downloadBlob } from './download'
import { fixed, num } from './format'
import { trainerClaims, type FeatureAnswer } from './trainerClaims'

function SignalChart({ ride }: { ride: Workout }) {
  const { dots, max, lastMs, limited } = ride.trainerTrace
  const top = Math.max(10, Math.ceil(max / 5) * 5)
  const missing = ride.deviceReading('trainer').powerW === undefined
  return (
    <div className="trace-live">
      <div className="trace-caption">
        <span>{t('Leistung · letzte 15 s', 'Power · last 15 s')}</span>
        <b>{dots.length ? 'Max. ' + num(max) + ' W' : '–'}</b>
      </div>
      <svg
        viewBox="0 0 300 52"
        role="img"
        aria-label={
          dots.length
            ? (limited ? t('Mindestens ', 'At least ') : '') +
              dots.length +
              t(
                ' Leistungsmesswerte in den letzten 15 Sekunden, maximal ',
                ' power readings in the last 15 seconds, at most ',
              ) +
              num(max) +
              t(' Watt', ' watts')
            : t(
                'Keine Leistungsmesswerte in den letzten 15 Sekunden',
                'No power readings in the last 15 seconds',
              )
        }
      >
        <path d="M0 3H300M0 26H300M0 49H300" stroke="currentColor" opacity=".23" fill="none" />
        {Array.from({ length: 14 }, (_, i) => (
          <path key={i} d={'M' + (i + 1) * 20 + ' 45v4'} stroke="currentColor" opacity=".55" />
        ))}
        {dots.map(({ age, watts }, i) => {
          const x = 298 - (296 * age) / signalWindowMs
          const y = 49 - (46 * watts) / top
          return (
            <path
              key={i}
              d={'M' + x + ' 49V' + y + 'm0 1.25v-2.5'}
              stroke="var(--lime)"
              opacity={i === 0 && !missing ? 1 : 0.67}
              strokeWidth={2.2}
              strokeLinecap="round"
              fill="none"
            />
          )
        })}
      </svg>
      <div className="trace-caption">
        <span>
          {dots.length
            ? (limited ? '≥ ' : '') +
              dots.length +
              (dots.length === 1 ? t(' Messwert', ' reading') : t(' Messwerte', ' readings'))
            : t('Kein Wattwert', 'No power reading')}
        </span>
        <span>
          {lastMs === undefined
            ? t('Warte auf die Rolle', 'Waiting for the trainer')
            : lastMs < 1000
              ? t('Gerade empfangen', 'Just received')
              : lastMs > 60_000
                ? t('Seit über 1 min still', 'Silent for over 1 min')
                : t('Zuletzt vor ', 'Last reading ago: ') + fixed(lastMs / 1000) + ' s'}
        </span>
      </div>
    </div>
  )
}

/** Outlives the link in the memory of the page, so it can still be saved after a reconnect. */
export function ControlLog({ canStart = false }: { canStart?: boolean }) {
  const [guard, setGuard] = useState(false)
  useEffect(() => {
    if (!guard) return
    const id = window.setTimeout(() => setGuard(false), 650)
    return () => window.clearTimeout(id)
  }, [guard])
  const button = (text: string, act: () => void) => (
    <button
      type="button"
      className="scan-all"
      key={text}
      disabled={guard}
      onClick={(event) => {
        if (event.detail > 1) return
        act()
        // The next action appears under the finger. A second tap after
        // Stop must never discard the only copy of the log.
        if (act !== save) setGuard(true)
      }}
    >
      {text}
    </button>
  )
  const { recording, filled } = controlLog
  if (!canStart && !recording && !filled) return null
  // No date in the name or the text.
  const save = () =>
    downloadBlob(
      new Blob([controlLog.text()], { type: 'text/plain;charset=utf-8' }),
      t('Strom-Rollenprotokoll.txt', 'Strom-trainer-log.txt'),
    )
  return (
    <div className="scan-options">
      {recording || filled
        ? button(t('Protokoll speichern', 'Save log'), save)
        : button(t('Protokoll starten', 'Start log'), controlLog.start)}
      {recording
        ? button(t('Protokoll beenden', 'Stop log'), controlLog.stop)
        : filled && button(t('Protokoll verwerfen', 'Discard log'), controlLog.clear)}
    </div>
  )
}

function Details({ ride, device }: { ride: Workout; device: SensorConnection }) {
  const [answer, setAnswer] = useState<FeatureAnswer>()
  const features = answer?.device === device ? answer.features : undefined
  const { cadenceRpm } = ride.deviceReading('trainer')
  useEffect(() => {
    let active = true
    const read = device.readFeatures
    if (read)
      void read().then(
        (features) => {
          if (active) setAnswer({ device, features })
        },
        () => {
          if (active) setAnswer({ device })
        },
      )
    return () => {
      active = false
    }
  }, [device])
  return (
    <>
      <SignalChart ride={ride} />
      <p>
        {cadenceRpm !== undefined
          ? t('Die Rolle sendet eine Trittfrequenz.', 'The trainer sends a cadence.')
          : features?.cadence
            ? t(
                'Die Rolle unterstützt laut Geräteangabe die Trittfrequenz. Aktuell kommt kein Kurbelwert an.',
                'According to the device, the trainer supports cadence. No crank reading is arriving right now.',
              )
            : t(
                'Aktuell kommt keine Trittfrequenz von der Rolle.',
                'No cadence is coming from the trainer right now.',
              )}
        {ride.deviceReading('cadence').cadenceRpm !== undefined
          ? t(' Strom verwendet den separaten Kurbelsensor.', ' Strom uses the separate crank sensor.')
          : cadenceRpm === undefined
            ? t(
                ' Strom schätzt nur die Pedalbewegung im Bild.',
                ' Strom only estimates the pedalling on screen.',
              )
            : ''}
      </p>
      <p className="trainer-claims" role="status">
        {trainerClaims(device, answer)}
      </p>
      <ControlLog canStart={!!device.powerControl} />
    </>
  )
}

export function SignalCheck({ ride, device }: { ride: Workout; device: SensorConnection }) {
  const [open, setOpen] = useState(false)
  return (
    <details className="signal-check" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{t('Signal prüfen', 'Check signal')}</summary>
      {open && <Details ride={ride} device={device} />}
    </details>
  )
}
