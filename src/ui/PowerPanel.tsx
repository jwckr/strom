import { t } from '../i18n'
import { useEffect, useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { FIRST_TARGET_LIMIT_W, type ReadOnlyReason } from '../sensors'
import type { Workout } from '../training/session'
import { approvalMinimum } from '../training/plannedTraining'
import type { DriveRefusal } from '../training/trainerDrive'
import type { Hold, OffReason, WorkoutView } from '../workout'
import { proposalLimit, within } from './trainingEditor'
import { Lightning, Stop, WarningCircle } from './icons'

export const refusalText: Record<DriveRefusal, string> = {
  'shift-pending': t('Warte, bis die Rolle bereit ist.', 'Wait until the trainer is ready.'),
  'pulse-ceiling': t(
    'Puls an der Obergrenze oder darüber · Keine Erhöhung',
    'Heart rate at or above the limit · No increase',
  ),
  'not-riding': t('Zum Einschalten die Fahrt fortsetzen.', 'Continue the ride to turn it on.'),
  'already-active': t('Die Rolle wird bereits gesteuert.', 'The trainer is already being controlled.'),
  unsupported: t('Diese Rolle liefert nur Messwerte.', 'This trainer only sends readings.'),
  'needs-reconnect': t('Trenne und verbinde die Rolle neu.', 'Disconnect and reconnect the trainer.'),
  'not-engaged': t('Die Steuerung ist bereits aus.', 'Control is already off.'),
  'no-cooldown': t('Kein Cooldown geplant.', 'No cooldown planned.'),
  'no-power': t(
    'Tritt weiter, bis die Rolle Leistung meldet.',
    'Keep pedalling until the trainer reports power.',
  ),
  'no-pulse': t('Für die Regelung fehlt ein aktueller Puls.', 'Control needs a current heart rate.'),
  'above-zone': t(
    'Dein Puls liegt über dem Ziel. Die Steuerung bleibt aus.',
    'Your heart rate is above the goal. Control stays off.',
  ),
  stale: t('Warte auf aktuelle Messwerte.', 'Waiting for current readings.'),
  disconnected: t('Verbinde zuerst deine Rolle.', 'Connect your trainer first.'),
  'free-phase': t(
    'In diesem Abschnitt fährst du ohne Wattvorgabe.',
    'This section has no power target.',
  ),
  'release-pending': t(
    'Die Rolle hat die Rückgabe noch nicht bestätigt.',
    'The trainer has not confirmed the release yet.',
  ),
  'coarse-device': t(
    'Die Wattstufen der Rolle sind für diese Regelung zu groß.',
    'The trainer’s power steps are too coarse for this control.',
  ),
  'invalid-limits': t(
    'Prüfe die Obergrenze und den Wattbereich deiner Rolle.',
    'Check the upper limit and your trainer’s power range.',
  ),
  'invalid-plan': t('Prüfe die Angaben für diesen Abschnitt.', 'Check the values for this section.'),
  'too-many-changes': t(
    'Für diese Fahrt sind keine weiteren Zielwechsel möglich.',
    'No more goal changes are possible in this ride.',
  ),
  'wrong-phase': t('Das Ziel passt nicht zu diesem Abschnitt.', 'The goal does not fit this section.'),
  finished: t('Dieser Abschnitt ist vorbei.', 'This section is over.'),
  outdated: t(
    'Der Abschnitt hat gewechselt. Prüfe das neue Ziel.',
    'The section has changed. Check the new goal.',
  ),
}
export const reasonText: Record<ReadOnlyReason, string> = {
  'not-declared': t(
    'Die Rolle bietet keine Wattsteuerung an.',
    'The trainer does not offer power control.',
  ),
  'no-power-range': t(
    'Die Rolle meldet keinen verlässlichen Wattbereich.',
    'The trainer does not report a reliable power range.',
  ),
  'no-control-point': t(
    'Die Verbindung überträgt nur Messwerte.',
    'The connection only transmits readings.',
  ),
  'no-status': t(
    'Die Rolle bestätigt ihren Steuerungsstatus nicht.',
    'The trainer does not confirm its control status.',
  ),
  'no-answer': t(
    'Die Rolle hat die Abfrage nicht beantwortet.',
    'The trainer did not answer the request.',
  ),
  disconnected: t('Die Verbindung zur Rolle ist beendet.', 'The connection to the trainer has ended.'),
}
const stopped: Partial<Record<OffReason, string>> = {
  paused: t('Nach der Pause neu freigeben.', 'Allow control again after the pause.'),
  restored: t('Nach dem Wiederherstellen neu freigeben.', 'Allow control again after restoring.'),
  disconnected: t('Die Rolle war getrennt.', 'The trainer was disconnected.'),
  'device-ended': t('Die Rolle hat die Steuerung beendet.', 'The trainer ended control.'),
  'power-stale': t('Keine aktuellen Wattwerte.', 'No current power readings.'),
  'pulse-lost': t('Kein aktueller Puls.', 'No current heart rate.'),
  'device-refused': t('Die Rolle hat die Vorgabe abgelehnt.', 'The trainer rejected the target.'),
  'device-silent': t('Antwort der Rolle fehlt.', 'No answer from the trainer.'),
  'clock-gap': t('Die Fahrt war unterbrochen.', 'The ride was interrupted.'),
  standstill: t('Die Pedale standen still.', 'The pedals stood still.'),
  stall: t('Die Leistung lag anhaltend unter der Vorgabe.', 'Power stayed below the target.'),
  'limit-too-low': t(
    'Die Wattgrenze ist für diese Vorgabe zu niedrig.',
    'The power limit is too low for this target.',
  ),
}
const holdText: Record<Hold, string> = {
  'pulse-stale': t('Puls veraltet · keine Erhöhung', 'Heart rate outdated · no increase'),
  'pulse-missing': t('Puls fehlt · keine Erhöhung', 'No heart rate · no increase'),
  'above-zone': t('Puls über dem Ziel', 'Heart rate above the goal'),
  'not-pedalling': t('Keine Tretleistung · keine Erhöhung', 'Not pedalling · no increase'),
  unanswered: t('Warte auf Bestätigung', 'Waiting for confirmation'),
  'not-following': t(
    'Leistung unter der Vorgabe · keine Erhöhung',
    'Power below the target · no increase',
  ),
  'at-limit': t('Wattgrenze erreicht', 'Power limit reached'),
}

export function driveStatus(view: WorkoutView, ended?: Workout['drive']['waitEnded']) {
  if (!view.control.on) {
    if (ended === 'expired') return t('Freigabe abgelaufen', 'Approval expired')
    if (ended === 'no-pulse') return stopped['pulse-lost']
    if (ended === 'above-zone') return holdText['above-zone']
    return stopped[ended ?? view.control.reason]
  }
  if (view.requested.answer === 'pending') return t('Rolle bestätigt noch', 'Trainer still confirming')
  if (view.hold) return holdText[view.hold]
  if (view.recovery === 'in-zone') return t('Puls im Ziel', 'Heart rate on target')
  if (view.recovery === 'ramp') return t('Sanfter Einstieg', 'Easing back in')
  if (view.limitedBy === 'earlier-request')
    return t('Auf vorherige Vorgabe begrenzt', 'Limited to the previous target')
  if (view.limitedBy) return t('Auf Wattgrenze begrenzt', 'Limited to the power limit')
  return undefined
}

export function pendingLabel(ride: Workout) {
  const pulse = ride.drive.pendingPulse
  if (pulse === 'above-zone') return holdText['above-zone']
  if (pulse === 'no-pulse') return t('Warte auf Puls', 'Waiting for heart rate')
  return ride.drive.pending === 'pedal'
    ? t('Zum Start treten', 'Pedal to start')
    : t('Zum Fortsetzen treten', 'Pedal to resume')
}

export function StopDrive({ ride }: { ride: Workout }) {
  return (
    <button
      type="button"
      className="cut-drive"
      aria-label={t('Rollensteuerung ausschalten', 'Turn off trainer control')}
      title={t('Rollensteuerung ausschalten (X)', 'Turn off trainer control (X)')}
      onClick={() => ride.releaseControl()}
    >
      <Stop weight="fill" aria-hidden="true" />
      {t('Regelung stoppen', 'Stop control')}
    </button>
  )
}

/** The live switch is deliberately separate from saving a goal or pairing a trainer.
 * The native click, section, limit and the actual offered watts travel together, synchronously. */
export function PowerPanel({
  ride,
  view,
  close,
  locked,
}: {
  ride: Workout
  view: WorkoutView
  close: () => void
  locked: boolean
}) {
  const radio = ride.devices.trainer?.powerControl
  const drive = ride.drive
  const [cap, setCap] = useState(() => proposalLimit(view.goal))
  const [refusal, setRefusal] = useState<DriveRefusal>()
  const demo = ride.source === 'demo'
  const controls = view.goal.kind !== 'free' && !demo
  const readyToRead = !!radio && controls && !drive.enabled && !drive.releasing
  useEffect(() => {
    if (readyToRead) void drive.inspect()
  }, [drive, radio, readyToRead])
  if (drive.pending)
    return (
      <section className="power-panel" aria-label={t('Rollensteuerung', 'Trainer control')}>
        <h3>{pendingLabel(ride)}</h3>
        <p className="regulator-line">
          {t('Freigabe bis', 'Approved up to')} {drive.approvedLimit} W
        </p>
        <StopDrive ride={ride} />
      </section>
    )
  if (!controls) return null
  const support = drive.support
  if (view.control.on) {
    return (
      <section className="power-panel" aria-label={t('Rollensteuerung', 'Trainer control')}>
        <h3>
          {drive.starting
            ? t('Rolle verbindet', 'Trainer connecting')
            : t('Rolle aktiv', 'Trainer active')}
        </h3>
        <p className="regulator-line">
          <b>
            {view.confirmed?.watts != null
              ? view.confirmed.watts + t(' W bestätigt', ' W confirmed')
              : t('Noch keine Bestätigung', 'Not confirmed yet')}
          </b>{' '}
          {t('· Grenze', '· limit')} {view.control.acceptedMaxWatts} W
        </p>
        {driveStatus(view, drive.waitEnded) && (
          <p className="training-note">{driveStatus(view, drive.waitEnded)}</p>
        )}
        <StopDrive ride={ride} />
      </section>
    )
  }
  if (drive.releasing)
    return (
      <p className="training-note" role="status">
        {t('Steuerung wird beendet …', 'Ending control …')}
      </p>
    )
  if (!radio || !drive.available)
    return (
      <p className="training-note">
        {ride.devices.trainer
          ? t('Rolle · Nur Messwerte', 'Trainer · readings only')
          : t('Rolle nicht verbunden', 'Trainer not connected')}
      </p>
    )
  if (drive.needsReconnect)
    return (
      <p className="training-note" role="status">
        {refusalText['needs-reconnect']}
      </p>
    )
  if (!support || drive.checking)
    return (
      <p className="training-note" role="status">
        {t('Wattbereich der Rolle wird gelesen …', 'Reading the trainer’s power range …')}
      </p>
    )
  if (!support.supported)
    return (
      <div className="training-note">
        <p>{reasonText[support.reason]}</p>
        <button className="plan-text" type="button" onClick={() => void drive.inspect()}>
          {t('Erneut prüfen', 'Check again')}
        </button>
      </div>
    )
  const { maxW, stepW } = support.range
  const max = Math.min(maxW, FIRST_TARGET_LIMIT_W)
  const min = approvalMinimum(
    support.range,
    view.goal.kind === 'pulse' || view.nextGoal?.kind === 'pulse',
  )
  if (min > max)
    return (
      <p className="training-note" role="status">
        {refusalText['invalid-limits']}
      </p>
    )
  const offer = within(cap, min, max) ? drive.offer(view.section, +cap, ride.timeMs) : undefined
  const pending = offer && 'watts' in offer ? offer.watts : undefined
  const error = offer && 'refused' in offer ? offer.refused : undefined
  const nextW =
    view.nextGoal?.kind === 'pulse'
      ? view.nextGoal.startWatts
      : view.nextGoal?.kind === 'power'
        ? view.nextGoal.watts
        : undefined
  return (
    <section className="power-panel" aria-label={t('Rollensteuerung', 'Trainer control')}>
      <h3>{t('Rolle steuern', 'Control trainer')}</h3>
      <div className="plan-entry">
        <label className="plan-field">
          <span>{t('Obergrenze', 'Upper limit')}</span>
          <span className="plan-number">
            <input
              value={cap}
              title={min + '–' + max + ' W · ' + stepW + t('-W-Schritte', ' W steps')}
              inputMode="numeric"
              autoComplete="off"
              maxLength={4}
              aria-label={t('Obergrenze in Watt', 'Upper limit in watts')}
              placeholder="–"
              onChange={(e) => {
                setCap(e.target.value)
                setRefusal(undefined)
              }}
            />
            <small>W</small>
          </span>
        </label>
      </div>
      {nextW != null && pending !== undefined && nextW > +cap && (
        <p className="training-note" role="status">
          {t('Nächster Abschnitt ·', 'Next section ·')} {cap} {t('statt', 'instead of')} {nextW}{' '}
          {t('W maximal', 'W at most')}
        </p>
      )}
      <button
        className="lane-button enable-drive"
        type="button"
        disabled={pending === undefined || locked}
        onClick={(event) => {
          if (pending === undefined || locked || event.detail > 1) return
          const result = ride.takeControl(event.nativeEvent, view.section, +cap, pending)
          setRefusal(result)
          if (!result) close()
        }}
      >
        <Lightning weight="fill" />
        {pending === undefined
          ? t('Rolle einschalten', 'Turn on trainer control')
          : t('Mit ', 'Control at ') + pending + t(' W regeln', ' W')}
      </button>
      {pending === undefined ? (
        <p className="training-note" role="status">
          {error
            ? refusalText[error]
            : cap
              ? t('Ganze Zahl von ', 'Whole number from ') + min + t(' bis ', ' to ') + max + ' W'
              : t('Wattgrenze eingeben', 'Enter a power limit')}
        </p>
      ) : (
        refusal && (
          <p className="training-note" role="status">
            {t('Bitte erneut bestätigen.', 'Please confirm again.')}
          </p>
        )
      )}
    </section>
  )
}

/** Keep an unconfirmed return visible across the trainer picker, recap and other top-layer dialogs.
 * On the road it joins the other messages below the cockpit instead of covering the watts. */
function MotorAlert({ ride }: { ride: Workout }) {
  const [host, setHost] = useState<Element | null>(null)
  useLayoutEffect(() => {
    const sync = () => {
      const dialog = Array.from(document.querySelectorAll('dialog[open]')).at(-1)
      setHost(
        dialog?.querySelector('.finish-alerts') ??
          dialog?.querySelector('.menu-bar') ??
          dialog ??
          document.querySelector('.ride-alerts, .home .menu-bar') ??
          document.body,
      )
    }
    const changes = new MutationObserver(sync)
    changes.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['open'],
    })
    sync()
    return () => changes.disconnect()
  }, [])
  if (!host) return null
  const drive = ride.drive
  const targets = drive.uncertainTargets
  const active = drive.enabled
  const showStop = active && !!host.closest('dialog:not(.training-page)')
  const blocked = drive.needsReconnect && !drive.releasing
  const message = blocked ? drive.earlierWarning : drive.error || drive.earlierWarning
  const warning = targets.length > 0 || (!active && (message || blocked))
  if (!showStop && !warning && !drive.releasing) return null
  const waiting =
    drive.releasing && !targets.some((target) => target.connected)
      ? t('Warte auf die Rolle …', 'Waiting for the trainer …')
      : undefined
  // A failed handback can also come with a residual target. Show the risk and one next
  // step together, even if the link went away after that answer. Never direct the rider
  // to reconnect a new trainer for an earlier trainer's target.
  const reconnect =
    (blocked || drive.handback === 'stopped' || drive.handback === 'unconfirmed') &&
    targets.some((target) => target.latest)
  return createPortal(
    <aside className="motor-alert" data-urgent={!!warning || undefined}>
      {warning ? (
        <div className="motor-warning" role="alert">
          <WarningCircle weight="fill" aria-hidden="true" />
          <div>
            {targets.map(({ latest, connected, watts }, i) => {
              const value = (
                <strong>
                  {watts}
                  {'\u00a0'}W
                </strong>
              )
              if (latest && !connected && reconnect)
                return (
                  <p key={i}>
                    {t('Rolle getrennt.', 'Trainer disconnected.')} {value}{' '}
                    {t('könnten noch anliegen.', 'may still be set.')}
                  </p>
                )
              const trainer =
                latest === undefined
                  ? t('Eine zuvor gesteuerte Rolle', 'A trainer controlled earlier')
                  : latest
                    ? t('Die Rolle', 'The trainer')
                    : t('Eine andere Rolle', 'Another trainer')
              return (
                <p key={i}>
                  {trainer} {t('kann noch auf', 'may still be set to')} {value}
                  {t(' stehen.', '.')}
                </p>
              )
            })}
            {targets.length > 0 && (
              <p className="motor-advice">
                {reconnect
                  ? t(
                      'Widerstand prüfen und Rolle neu verbinden.',
                      'Check resistance and reconnect the trainer.',
                    )
                  : t('Prüfe den Widerstand.', 'Check the resistance.')}
              </p>
            )}
            {waiting && <p role="status">{waiting}</p>}
            {!reconnect && message && <p>{message}</p>}
            {!reconnect && blocked && <p>{refusalText['needs-reconnect']}</p>}
          </div>
        </div>
      ) : waiting ? (
        <span role="status">{waiting}</span>
      ) : null}
      {showStop && <StopDrive ride={ride} />}
    </aside>,
    host,
  )
}
export function DriveSafety({ ride, menuOpen }: { ride: Workout; menuOpen: boolean }) {
  const drive = ride.drive
  return drive.releasing ||
    drive.needsReconnect ||
    drive.uncertainW != null ||
    drive.error ||
    drive.earlierWarning ||
    (menuOpen && drive.enabled) ? (
    <MotorAlert ride={ride} />
  ) : null
}
