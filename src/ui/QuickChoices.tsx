import { useEffect, useState } from 'react'
import { t } from '../i18n'
import type { Workout } from '../training/session'
import { personalBands, pulseBandOrder, type PulseBand } from '../training/pulseBands'
import { expectedWatts, hasOwnWatts, validLimit } from '../training/plannedTraining'
import { pulseHistory, type PulseForecast } from '../training/pulseHistory'
import { validPulseTarget } from '../training/pulse'
import { signalBounds } from '../workout'
import { easyStart } from '../workout/program'
import { Clock, Heartbeat, Lightning, SlidersHorizontal } from './icons'
import {
  applyHistory,
  chooseDuration,
  createSetup,
  editSetup,
  repeatSetup,
  selectBand,
  takeSuggestion,
  type SetupField,
  type PlanSetup,
} from './planSetup'
import { forecastSource } from './forecastText'
import { phaseLabel, type PlanDraft } from './trainingEditor'

/** One draft per mode. Going back and forth must not throw away typed values or read
 * another ride after the history search has been cancelled. */
export function usePlanSetup(ride: Workout, kind: 'free' | 'power' | 'pulse') {
  const bands = personalBands(ride.profile)
  const [values, set] = useState(() => {
    const {
      plannedWorkout: plan,
      plannedLimit: limit,
      plannedChoice,
      plannedForecast,
      lastTraining,
    } = ride
    const open = (kind: 'pulse' | 'power') => {
      if (plan?.main.goal.kind !== kind) return repeatSetup(kind, bands, lastTraining)
      return ride.repeatsTraining && plannedChoice
        ? repeatSetup(kind, bands, { plan, limit, choice: plannedChoice, forecast: plannedForecast })
        : createSetup(kind, bands, plan, limit, plannedChoice, plannedForecast)
    }
    return { pulse: open('pulse'), power: open('power') }
  })
  /** What the rides say about the range on screen. `forecast` is absent if they say nothing. */
  const [found, setFound] = useState<{ range: string; forecast?: PulseForecast }>()
  const [expanded, expand] = useState(false)
  const setup = kind === 'free' ? undefined : values[kind]
  // A half-typed limit is below any usable pulse or above the other limit, so it starts no search.
  const typed = kind === 'pulse' && setup ? { min: +setup.draft.min, max: +setup.draft.max } : undefined
  const target = validPulseTarget(typed)
  const usable = target && target.min >= signalBounds.minControlBpm
  const min = usable && target.min
  const max = usable && target.max
  const range = min + '–' + max
  useEffect(() => {
    if (!min || !max) return
    const controller = new AbortController()
    void pulseHistory(ride.journal, { min, max }, controller.signal)
      .then((forecast) => {
        if (controller.signal.aborted) return
        setFound({ range, forecast })
        set((previous) => {
          const { draft } = previous.pulse
          if (+draft.min !== min || +draft.max !== max) return previous
          return { ...previous, pulse: applyHistory(previous.pulse, forecast) }
        })
      })
      .catch(() => {
        /* The local history is optional. The displayed starting values still work. */
      })
    return () => controller.abort()
  }, [ride, range, min, max])
  function adjust(change: (current: PlanSetup) => PlanSetup) {
    if (kind !== 'free') set((before) => ({ ...before, [kind]: change(before[kind]) }))
  }
  const known = found?.range === range ? found : undefined
  const offer = known?.forecast
  return {
    setup,
    bands,
    /** The search is over and no ride fits, so the watts are the cautious defaults. */
    unknown: !!known && !offer && !!setup && !hasOwnWatts(setup),
    /** Only offered while other watts are in the form. */
    offer: offer?.watts === setup?.forecast?.watts ? undefined : offer,
    take: () => offer && adjust((s) => takeSuggestion(s, offer)),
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

export function TrainingOutline({
  draft,
  first,
  expected,
}: {
  draft: PlanDraft
  first?: number
  expected?: number
}) {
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
                      ? expected
                        ? '≈ ' + expected + ' W'
                        : 'Start ' + watts + ' W'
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
  const { setup, bands, pick, duration, expand, expanded, unknown, offer, take } = editor
  if (!setup) return null
  const { draft, band, limit, forecast } = setup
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
      {!more && (
        <TrainingOutline
          draft={draft}
          expected={forecast && expectedWatts(forecast, validLimit(+limit) ? +limit : undefined)}
        />
      )}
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
        {offer && (
          <button
            className="plan-text"
            type="button"
            onClick={() => {
              take()
              onChange()
            }}
          >
            {t('Vorschlag ≈ ', 'Suggestion ≈ ')}
            {offer.watts} W
          </button>
        )}
        {pulse && (forecast || unknown) && <small>{forecastSource(forecast)}</small>}
      </div>
    </>
  )
}
