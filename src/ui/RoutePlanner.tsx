import { t } from '../i18n'
import { useMemo, useState } from 'react'
import {
  placeText,
  suggestRoutes,
  type RideWish,
  type RouteSuggestion,
  type SuggestionOptions,
} from '../training/routeSuggestion'
import { circuits, type Circuit } from '../world/course'
import { fieldKm, type Goal } from './goals'
import { duration, distance } from './format'
import { ArrowCounterClockwise, CaretDown, FlagCheckered, MapPin, Minus, Plus } from './icons'
import './route-planner.css'

type Unit = 'minutes' | 'km'

const decimal = (n: number) => String(n).replace('.', t(',', '.'))
const limits = { minutes: { min: 1, max: 720, step: 5 }, km: { min: 0.1, max: 500, step: 1 } }

function wishFor(unit: Unit, raw: string): RideWish | undefined {
  const clean = raw.trim().replace(',', '.')
  if (!(unit === 'minutes' ? /^\d+$/ : /^\d+(?:\.\d)?$/).test(clean)) return
  const n = Number(clean)
  if (n < limits[unit].min || n > limits[unit].max) return
  return unit === 'minutes' ? { minutes: n } : { km: n }
}

/** Keep the map in place while the field is empty. Nothing is written until the rider accepts. */
export function useRoutePlanner(
  active: boolean,
  goal: Goal,
  pace: number,
  route: Circuit,
  startM: number,
  manual: boolean,
  resetStarts?: () => void,
) {
  const [last, remember] = useState<RideWish>(() =>
    goal.targetMinutes
      ? { minutes: goal.targetMinutes }
      : goal.targetKm
        ? { km: goal.targetKm }
        : { minutes: 45 },
  )
  const timed = 'minutes' in last
  const unit = timed ? 'minutes' : 'km'
  const value = timed ? last.minutes : last.km
  // Whole laps are finer than the field. They stay exact until the rider enters something.
  const [typed, write] = useState<string>()
  const paired = !!(goal.targetMinutes && goal.targetKm)
  // Hold the original value across a round trip through its rounded estimate.
  // With two independent goals the other value is always a goal in its own right.
  const [other, keepOther] = useState<number | undefined>(() => (paired ? goal.targetKm : undefined))
  const text = typed ?? decimal(timed ? value : fieldKm(value))
  // A manual or accepted start survives edits and unit switches. Only an explicit
  // request for a new suggestion (null) releases it.
  const [keep, pin] = useState<SuggestionOptions['keep'] | null>()
  const selected = manual || startM !== 0 || !!(goal.targetKm || goal.targetMinutes)
  const fixed = useMemo(
    () => (keep === null ? undefined : (keep ?? (selected ? { route: route.id, startM } : undefined))),
    [keep, selected, route, startM],
  )
  // A second goal is an independent setting. Only a distance can place a flag exactly.
  const pairedKm = paired && timed ? other : undefined
  const proposed = useMemo(
    () =>
      active
        ? suggestRoutes(pairedKm === undefined ? last : { km: pairedKm }, { pace, keep: fixed })[0]
        : undefined,
    [active, last, pairedKm, pace, fixed],
  )
  if (!proposed) return
  const suggestion = proposed
  const valid = typed === undefined || !!wishFor(unit, typed)

  function set(raw: string) {
    const wish = wishFor(unit, raw)
    if (wish) {
      remember(wish)
      if (!paired) keepOther(undefined)
    }
    write(raw)
  }
  function toggle() {
    keepOther(value)
    remember(
      timed
        ? { km: other ?? Math.min(500, Math.max(0.1, fieldKm(suggestion.km))) }
        : { minutes: other ?? Math.min(720, Math.max(1, Math.round(suggestion.minutes))) },
    )
    write(undefined)
  }
  const { min, max, step } = limits[unit]
  function adjust(by: number) {
    const n = Math.min(max, Math.max(min, value + step * by))
    set(decimal(Math.round(n * 10) / 10))
  }
  return {
    suggestion,
    // Settings can hold both targets. Planning one must not erase the other.
    targets:
      paired && other !== undefined
        ? { targetMinutes: timed ? value : other, targetKm: timed ? other : value }
        : suggestion.goal,
    timed,
    valid,
    text,
    fixed: !!fixed,
    fixedStart: fixed?.startM !== undefined,
    min: valid && value <= min,
    max: valid && value >= max,
    set,
    toggle,
    adjust,
    reset: () => {
      resetStarts?.()
      pin(null)
    },
    select: (next: Circuit, startM?: number) =>
      pin(
        next.id === suggestion.route
          ? { route: next.id, startM: suggestion.start.at }
          : { route: next.id, startM },
      ),
    choose: (at: number) => pin({ route: suggestion.route, startM: at }),
  }
}
export type Planner = NonNullable<ReturnType<typeof useRoutePlanner>>

function laps({ fullLaps, restM, shortM }: RouteSuggestion) {
  const rounds = fullLaps + (shortM ? 1 : 0)
  if (!rounds) return ''
  const count = rounds + (rounds === 1 ? t(' Runde', ' lap') : t(' Runden', ' laps'))
  if (shortM) return t('knapp ', 'almost ') + count
  return restM >= 0.5 ? count + ' + ' + distance(restM) : count
}

export function RoutePlanner({
  plan,
  apply,
  listed,
  list,
}: {
  plan: Planner
  apply: () => void
  listed: boolean
  list: () => void
}) {
  const { suggestion: route, timed, valid, targets } = plan
  const paired = !!(targets.targetKm && targets.targetMinutes)
  const course = circuits[route.route]
  const note = timed
    ? t('1 bis 720 Minuten', '1 to 720 minutes')
    : t('0,1 bis 500 km · eine Nachkommastelle', '0.1 to 500 km · one decimal')
  const roundText = laps(route)
  return (
    <>
      <div className="wish-unit" role="group" aria-label={t('Fahrziel', 'Ride goal')}>
        <button
          type="button"
          aria-pressed={timed}
          onClick={() => {
            if (!timed) plan.toggle()
          }}
        >
          {t('Fahrzeit', 'Ride time')}
        </button>
        <button
          type="button"
          aria-pressed={!timed}
          onClick={() => {
            if (timed) plan.toggle()
          }}
        >
          {t('Distanz', 'Distance')}
        </button>
        {plan.fixed && (
          <button type="button" aria-label={t('Vorschlag', 'Suggestion')} onClick={plan.reset}>
            <ArrowCounterClockwise weight="bold" />
            {t('Vorschlag', 'Suggestion')}
          </button>
        )}
      </div>
      <div className="wish-number">
        <button
          type="button"
          aria-label={
            timed
              ? t('5 Minuten weniger', '5 minutes less')
              : t('1 Kilometer weniger', '1 kilometre less')
          }
          disabled={plan.min}
          onClick={() => plan.adjust(-1)}
        >
          <Minus weight="bold" />
        </button>
        <label>
          <input
            aria-label={timed ? t('Minuten', 'Minutes') : t('Kilometer', 'Kilometres')}
            aria-invalid={!valid}
            aria-describedby={valid ? undefined : 'wish-range'}
            value={plan.text}
            inputMode={timed ? 'numeric' : 'decimal'}
            autoComplete="off"
            style={{ width: Math.max(2, Math.min(5, plan.text.length)) + 'ch' }}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => plan.set(e.target.value.replace(t('.', ','), t(',', '.')))}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Enter') {
                e.preventDefault()
                if (valid && !e.repeat) apply()
              } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault()
                plan.adjust(e.key === 'ArrowUp' ? 1 : -1)
              }
            }}
          />
          <span>{timed ? 'min' : 'km'}</span>
        </label>
        <button
          type="button"
          aria-label={
            timed ? t('5 Minuten mehr', '5 minutes more') : t('1 Kilometer mehr', '1 kilometre more')
          }
          disabled={plan.max}
          onClick={() => plan.adjust(1)}
        >
          <Plus weight="bold" />
        </button>
      </div>
      <div role="status" aria-atomic="true" className="wish-result">
        <h1>{course.title}</h1>
        {valid ? (
          <p>
            <b>
              {!paired && '≈ '}
              {timed
                ? decimal(Math.round(route.km * 10) / 10) + ' km'
                : duration(Math.round((paired ? targets.targetMinutes : route.minutes) * 60))}
            </b>
            <span>
              {Math.round(route.ascentM)} {t('hm', 'm')}
            </span>
            {roundText && <span>{roundText}</span>}
          </p>
        ) : (
          <p id="wish-range">{note}</p>
        )}
      </div>
      <div className="wish-places">
        <button
          type="button"
          aria-label={t('Startpunkt wählen · ', 'Choose start point · ') + placeText(route.start)}
          data-plan-switch=""
          aria-expanded={listed}
          onClick={list}
        >
          <MapPin weight="fill" />
          <span>{t('Start', 'Start')}</span>
          <strong data-testid="route-place">{placeText(route.start)}</strong>
          <CaretDown weight="bold" />
        </button>
        <div>
          <FlagCheckered weight="fill" />
          <span>{targets.targetKm ? t('Ziel', 'Goal') : t('Ziel ≈', 'Finish ≈')}</span>
          <strong>{valid ? placeText(route.finish) : '–'}</strong>
        </div>
      </div>
      <div className="route-go">
        <button
          type="button"
          className="lane-button"
          data-plan-switch=""
          disabled={!valid}
          onClick={apply}
        >
          <span>{t('Übernehmen', 'Apply')}</span>
        </button>
      </div>
    </>
  )
}
