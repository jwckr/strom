import { useEffect, useState } from 'react'
import { t } from '../i18n'
import { FIRST_TARGET_LIMIT_W } from '../sensors'
import { approvalMinimum, expectedWatts, hasOwnWatts } from '../training/plannedTraining'
import { personalBands } from '../training/pulseBands'
import type { Workout } from '../training/session'
import type { DriveRefusal } from '../training/trainerDrive'
import type { Plan } from '../workout'
import { ArrowRight, Heartbeat, Lightning, SlidersHorizontal } from './icons'
import { forecastSource } from './forecastText'
import { easyPulseLimit, firstPower, outlineForTrainer } from './planSetup'
import { reasonText, refusalText } from './PowerPanel'
import { TrainingOutline } from './QuickChoices'
import { draftPlan, goalLabel, within } from './trainingEditor'

export type StartOptions = {
  plan: Plan
  ready: boolean
  edit: () => void
  sensors: () => void
}

/** The preview does not acquire control. The real trainer must already be known,
 * the scene ready, and the click and the current pulse valid again at handoff. */
export function ProgramStart({
  ride,
  start,
  done,
  locked,
}: {
  ride: Workout
  start: StartOptions
  done: () => void
  locked: boolean
}) {
  const { plan, ready } = start
  const { drive } = ride
  const trainer = ride.devices.trainer
  const radio = trainer?.powerControl
  const [cap, setCap] = useState(() => String(ride.plannedLimit ?? ''))
  const [failure, setFailure] = useState<DriveRefusal>()
  const goal = plan.main.goal
  const pulse = goal.kind === 'pulse'
  const bands = personalBands(ride.profile)
  const zone = pulse && ride.plannedChoice?.band
  const forecast = ride.plannedForecast
  const [, refresh] = useState(0)
  useEffect(() => {
    // There may be no packets at all when a heart rate sensor goes silent.
    if (!pulse) return
    const id = setInterval(() => refresh((i) => i + 1), 500)
    return () => clearInterval(id)
  }, [pulse])
  const inspect = ready && !!radio && !drive.releasing
  useEffect(() => {
    if (inspect) void drive.inspect()
  }, [drive, inspect, radio])
  const { support } = drive
  const range = support?.supported ? support.range : undefined
  const max = range && Math.min(FIRST_TARGET_LIMIT_W, range.maxW)
  const min = range && approvalMinimum(range, pulse)
  const valid = min != null && max != null && within(cap, min, max)
  const first = range && valid ? firstPower(plan, +cap, range) : undefined
  const pulseIssue = ride.pulseRefusal(plan)
  function blockReason() {
    if (!drive.releasing && drive.needsReconnect) return refusalText['needs-reconnect']
    if (!ready) return t('Strecke nicht vollständig geladen.', 'Course not fully loaded.')
    if (!radio?.authorizeWorkout) return refusalText.unsupported
    if (drive.releasing) return refusalText['release-pending']
    if ((plan.warmup ?? plan.main).goal.kind === 'free') return refusalText['free-phase']
    if (drive.checking || !support) return t('Rolle wird geprüft …', 'Checking trainer …')
    if (!support.supported) return reasonText[support.reason]
    if (min != null && max != null && min > max) return refusalText['invalid-limits']
    if (!valid) return t('Wattgrenze', 'Power limit') + ' · ' + min + '–' + max + ' W'
    if (first === undefined) return refusalText['coarse-device']
    if (pulseIssue) return refusalText[pulseIssue]
  }
  const unavailable = blockReason()
  const live = ride.pulse
  const canApprove = !locked && !unavailable && first !== undefined
  return (
    <div className="plan-sheet program-start">
      <p className="plan-eyebrow">
        <Lightning weight="fill" aria-hidden="true" />
        {trainer?.name}
        {pulse && (
          <span>
            <Heartbeat aria-hidden="true" weight="bold" /> {pulseIssue === 'no-pulse' ? '–' : live} bpm
          </span>
        )}
      </p>
      <div className="program-title">
        <h2>{zone ? 'Zone ' + zone : goalLabel(goal)}</h2>
        {zone && <b>{goalLabel(goal)}</b>}
      </div>
      <TrainingOutline
        draft={range && valid ? outlineForTrainer(plan, +cap, range) : draftPlan(plan)}
        first={first}
        expected={
          forecast && expectedWatts(forecast, within(cap, 1, FIRST_TARGET_LIMIT_W) ? +cap : undefined)
        }
      />
      {pulse && (forecast || !hasOwnWatts(ride.plannedChoice!)) && (
        <p className="program-source">{forecastSource(forecast)}</p>
      )}
      <div className="program-settings">
        <div className="program-first">
          <span>{t('Erste Vorgabe', 'First target')}</span>
          <strong>{first ?? '–'} W</strong>
        </div>
        <label className="plan-field">
          <span>{t('Obergrenze', 'Upper limit')}</span>
          <span className="plan-number">
            <input
              value={cap}
              inputMode="numeric"
              autoComplete="off"
              maxLength={4}
              aria-label={t('Obergrenze in Watt', 'Upper limit in watts')}
              aria-invalid={(!!range && !valid) || undefined}
              onChange={(e) => {
                const value = e.target.value
                ride.setPlannedLimit(
                  plan,
                  within(value, 1, FIRST_TARGET_LIMIT_W) ? Number(value) : undefined,
                )
                setCap(value)
                setFailure(undefined)
              }}
            />
            <small>W</small>
          </span>
        </label>
        <button type="button" className="plan-text" onClick={start.edit}>
          <SlidersHorizontal weight="bold" />
          {t('Anpassen', 'Customize')}
        </button>
      </div>
      {(unavailable || failure) && (
        <div className="plan-links">
          <p role="status" className="training-note">
            {unavailable || (failure && refusalText[failure])}
          </p>
          {(drive.needsReconnect || pulseIssue === 'no-pulse') && (
            <button className="plan-text" type="button" onClick={start.sensors}>
              {t('Sensoren', 'Sensors')} <ArrowRight />
            </button>
          )}
          {support && !support.supported && !drive.checking && (
            <button type="button" className="plan-text" onClick={() => void drive.inspect()}>
              {t('Erneut prüfen', 'Check again')}
            </button>
          )}
        </div>
      )}
      <div className="plan-actions">
        <button
          className="lane-button"
          type="button"
          disabled={!canApprove}
          onClick={(event) => {
            if (event.detail > 1 || !event.nativeEvent.isTrusted || !canApprove || !radio) return
            const refusal = ride.start('trainer', {
              event: event.nativeEvent,
              plan,
              radio,
              maxW: +cap,
              easyMaxBpm: easyPulseLimit(bands, plan),
            })
            if (refusal) setFailure(refusal)
            else done()
          }}
        >
          {t('Freigeben & fahren', 'Approve & ride')}
          <ArrowRight weight="bold" />
        </button>
        <button
          className="plan-text"
          type="button"
          onClick={(event) => {
            if (event.detail > 1 || !event.nativeEvent.isTrusted) return
            ride.start('trainer')
            done()
          }}
        >
          {t('Ohne Regelung fahren', 'Ride without control')}
        </button>
      </div>
    </div>
  )
}
