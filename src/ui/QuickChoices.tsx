import { useEffect, useState } from 'react'
import { t } from '../i18n'
import type { Workout } from '../training/session'
import { personalBands, pulseBandOrder, type PulseBand } from '../training/pulseBands'
import { pulseHistory } from '../training/pulseHistory'
import { easyStart } from '../workout/program'
import { Clock, Heartbeat, Lightning, SlidersHorizontal } from './icons'
import {
  applyHistory,
  chooseDuration,
  createSetup,
  editSetup,
  selectBand,
  type SetupField,
  type PlanSetup,
} from './planSetup'
import { phaseLabel, type PlanDraft } from './trainingEditor'

/** One draft per mode. Going back and forth must not throw away typed values or read
 * another ride after the history search has been cancelled. */
export function usePlanSetup(ride: Workout, kind: 'free' | 'power' | 'pulse') {
  const bands = personalBands(ride.profile)
  const [values, set] = useState(() => ({
    pulse: createSetup('pulse', bands, ride.plannedWorkout, ride.plannedLimit, ride.plannedChoice),
    power: createSetup('power', bands, ride.plannedWorkout, ride.plannedLimit, ride.plannedChoice),
  }))
  const [expanded, expand] = useState(false)
  const setup = kind === 'free' ? undefined : values[kind]
  const band = kind === 'pulse' && !setup?.keepWatts ? setup?.band : undefined
  const min = band && bands[band]?.min
  const max = band && bands[band]?.max
  useEffect(() => {
    if (!band || !min || !max) return
    const controller = new AbortController()
    void pulseHistory(ride.journal, { min, max }, controller.signal)
      .then((result) => {
        if (!result || controller.signal.aborted) return
        set((previous) => {
          if (previous.pulse.band !== band) return previous
          return { ...previous, pulse: applyHistory(previous.pulse, result) }
        })
      })
      .catch(() => {
        /* The local history is optional. The displayed starting values still work. */
      })
    return () => controller.abort()
  }, [ride, band, min, max])
  function adjust(change: (current: PlanSetup) => PlanSetup) {
    if (kind !== 'free') set((before) => ({ ...before, [kind]: change(before[kind]) }))
  }
  return {
    setup,
    bands,
    expanded,
    expand,
    pick(index: PulseBand) {
      const target = bands[index]
      if (target) adjust((s) => selectBand(s, index, target))
    },
    duration: (minutes: number) => adjust((s) => chooseDuration(s, minutes)),
    field: (key: SetupField, value: string) => adjust((s) => editSetup(s, key, value)),
  }
}

export function TrainingOutline({ draft, first }: { draft: PlanDraft; first?: number }) {
  const pulse = draft.kind === 'pulse'
  return (
    <section className="training-outline" aria-label={t('Trainingsabschnitte', 'Training sections')}>
      <div className="phase-track">
        {(['warmup', 'main', 'cooldown'] as const).map((key) => {
          const time = draft[key]
          const watts =
            key === 'main'
              ? pulse
                ? draft.start
                : draft.power
              : key === 'warmup'
                ? draft.warmupW
                : draft.cooldownW
          const omitted = key !== 'main' && !(+time > 0)
          const initial = first ?? easyStart(+watts)
          return (
            <div key={key} className={'phase-' + key} data-skip={omitted || undefined}>
              <span>{phaseLabel[key]}</span>
              <strong>{omitted ? '–' : +time > 0 ? time + ' min' : t('Offen', 'Open')}</strong>
              {!omitted && (
                <small>
                  {!watts
                    ? t('Frei', 'Free')
                    : key === 'main' && pulse
                      ? 'Start ' + watts + ' W'
                      : key === 'warmup' && pulse
                        ? (initial === +watts ? '' : initial + ' → ') + watts + ' W'
                        : key === 'cooldown'
                          ? '↘ ' + watts + ' W'
                          : watts + ' W'}
                </small>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}

export function QuickChoices({
  editor,
  more,
  onChange,
}: {
  editor: ReturnType<typeof usePlanSetup>
  more: boolean
  onChange: () => void
}) {
  const { setup, bands, pick, duration, expand, expanded } = editor
  if (!setup) return null
  const { draft, band, limit } = setup
  const total = Number(draft.main) + Number(draft.warmup) + Number(draft.cooldown)
  const pulse = draft.kind === 'pulse'
  const other = Number(draft.warmup) + Number(draft.cooldown)
  return (
    <>
      {pulse && !!Object.keys(bands).length && (
        <div
          className="choice-row pulse-choice"
          role="group"
          aria-label={t('Pulszone', 'Heart rate zone')}
        >
          <Heartbeat weight="bold" />
          {pulseBandOrder.map((index) => {
            const target = bands[index]
            return (
              target && (
                <button
                  type="button"
                  key={index}
                  aria-pressed={band === index}
                  aria-label={'Zone ' + index + ' · ' + target.min + '–' + target.max + ' bpm'}
                  onClick={() => {
                    pick(index)
                    onChange()
                  }}
                >
                  {'Z' + index}
                </button>
              )
            )
          })}
          <span className="choice-range">
            {draft.min && draft.max
              ? draft.min + '–' + draft.max + ' bpm'
              : t('Eigener Bereich', 'Custom range')}
          </span>
        </div>
      )}
      <div className="choice-row time-choice" role="group" aria-label={t('Gesamtdauer', 'Total time')}>
        <Clock weight="bold" />
        {[15, 30, 45, 60, 90].map((minutes) => (
          <button
            type="button"
            key={minutes}
            disabled={!(other < minutes)}
            onClick={() => {
              duration(minutes)
              onChange()
            }}
            aria-pressed={total === minutes && +draft.main > 0}
            aria-label={minutes + ' min'}
          >
            {minutes}
          </button>
        ))}
        <small>min</small>
      </div>
      {!more && <TrainingOutline draft={draft} />}
      <div className="plan-tuning">
        <button
          className="plan-text"
          aria-expanded={more}
          type="button"
          onClick={() => {
            expand(!expanded)
            onChange()
          }}
        >
          <SlidersHorizontal weight="bold" />
          {more ? t('Weniger', 'Less') : t('Anpassen', 'Customize')}
        </button>
        {!more && (
          <span>
            <Lightning weight="fill" />
            Max. {limit} W
          </span>
        )}
        {setup.rides && (
          <small>
            {setup.rides === 1
              ? t('Aus einer Fahrt', 'Based on one ride')
              : t('Aus ', 'Based on ') + setup.rides + t(' Fahrten', ' rides')}
          </small>
        )}
      </div>
    </>
  )
}
