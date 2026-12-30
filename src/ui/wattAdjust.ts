import { t } from '../i18n'
import type { Workout } from '../training/session'
import { stepWatts, wattTarget, type WattStep, type WattTarget } from '../training/wattTarget'
import { refusalText } from './PowerPanel'

/** One press, one request through the active workout. Never starts or renews control. */
export function trainerArrow(
  ride: Workout,
  { key, repeat }: Pick<KeyboardEvent, 'key' | 'repeat'>,
): string | undefined {
  if (ride.source !== 'trainer' || !ride.running || repeat) return
  const by =
    key === 'ArrowLeft' || key === 'ArrowDown' ? -1 : key === 'ArrowRight' || key === 'ArrowUp' ? 1 : 0
  if (!by) return
  const { view, pending, starting, releasing, needsReconnect } = ride.drive
  if (needsReconnect) return refusalText['needs-reconnect']
  if (pending || starting || releasing) return refusalText['shift-pending']
  if (!view || view.goal.kind === 'free')
    return t(
      'Zum Schalten Watt- oder Pulsziel wählen (T)',
      'Choose a power or heart rate goal to shift (T)',
    )
  if (!view.control.on) return t('Regelung aus · Training (T) öffnen', 'Control off · Open training (T)')
  if (view.phase !== 'main') return t('Schalten im Hauptteil möglich', 'Shift during the main part')
  const refused = ride.changeGoal({ type: 'shift', at: view.section, by })
  if (refused === 'invalid-limits')
    return by > 0
      ? t('Wattgrenze erreicht', 'Power limit reached')
      : t('Niedrigste Stufe erreicht', 'Lowest step reached')
  if (refused === 'no-pulse')
    return t('Kein aktueller Puls · Keine Erhöhung', 'No current heart rate · No increase')
  if (refused === 'no-power') return t('Zum Hochschalten weiter treten', 'Keep pedalling to shift up')
  if (refused) return refusalText[refused]
  if (view.goal.kind === 'power') {
    const target = ride.drive.view?.adjustable?.watts
    return target == null
      ? refusalText['shift-pending']
      : t('Wattziel ', 'Power target ') + target + ' W'
  }
  const watts = ride.drive.view?.requested.watts
  if (watts == null || watts === view.requested.watts) return refusalText['shift-pending']
  return t('Soll ', 'Target ') + watts + ' W' + t(' · Pulsziel bleibt', ' · Heart rate goal unchanged')
}

/** Plus and minus on the main keys or the number pad. With Ctrl or Cmd they zoom the browser. */
export function stepKey(
  event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'repeat'>,
): WattStep | undefined {
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return
  // English keyboards have the plus above the equals sign. Shift should not be necessary.
  if (event.key === '+' || (event.key === '=' && event.code === 'Equal')) return 1
  if (event.key === '-') return -1
}

export const limitText = ({ highest, lowest, allowed }: WattTarget, by: WattStep) =>
  by < 0
    ? t('Minimum der Rolle: ', 'Trainer minimum: ') + lowest + ' W'
    : (allowed
        ? t('Deine Obergrenze: ', 'Your upper limit: ')
        : t('Maximum der Rolle: ', 'Trainer maximum: ')) +
      highest +
      ' W'

/** Returns what to tell the rider if nothing was changed. */
export function adjustWatts(ride: Workout, by: WattStep): string | undefined {
  const target = wattTarget(ride)
  if (!target) return
  const refused = stepWatts(ride, by)
  return refused && (refused === 'limit' ? limitText(target, by) : refusalText[refused])
}
