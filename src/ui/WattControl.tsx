import { t } from '../i18n'
import type { Workout } from '../training/session'
import type { WattTarget } from '../training/wattTarget'
import { Minus, Plus } from './icons'
import { IconButton } from './shared'
import { adjustWatts, limitText } from './wattAdjust'
import './watt-control.css'

/** Shares the look and the folding of the demo control in the same place. */
export function WattControl({
  ride,
  target,
  tell,
}: {
  ride: Workout
  target: WattTarget
  tell?: (text: string) => void
}) {
  const { watts, confirmedW, lowest, highest } = target
  const step = (by: 1 | -1) => {
    const problem = adjustWatts(ride, by)
    if (problem) tell?.(problem)
  }
  const confirmed = t('Von der Rolle bestätigt', 'Confirmed by the trainer')
  const same = watts === confirmedW
  const least = Math.ceil(watts) - 1 < lowest
  const most = Math.floor(watts) + 1 > highest
  return (
    <div
      className="demo-input watt-control"
      role="group"
      aria-label={t('Wattziel ändern', 'Change power target')}
      onKeyDown={(e) => {
        // A held Enter key would click again and again.
        if (e.repeat && e.key === 'Enter') e.preventDefault()
      }}
    >
      <IconButton
        label={t('1 Watt weniger', '1 watt less')}
        title={least ? limitText(target, -1) : t('1 Watt weniger (−)', '1 watt less (−)')}
        disabled={least}
        onClick={() => step(-1)}
      >
        <Minus weight="bold" />
      </IconButton>
      <span aria-live="polite" aria-atomic="true">
        <b title={same ? confirmed : undefined}>{watts} W</b>
        {!same && (
          <small title={confirmed}>
            {t('Rolle', 'Trainer')} {confirmedW} W
          </small>
        )}
      </span>
      <IconButton
        label={t('1 Watt mehr', '1 watt more')}
        title={most ? limitText(target, 1) : t('1 Watt mehr (+)', '1 watt more (+)')}
        disabled={most}
        onClick={() => step(1)}
      >
        <Plus weight="bold" />
      </IconButton>
    </div>
  )
}
