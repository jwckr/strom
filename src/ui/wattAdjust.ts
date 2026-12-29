import { t } from '../i18n'
import type { Workout } from '../training/session'
import { stepWatts, wattTarget, type WattStep, type WattTarget } from '../training/wattTarget'
import { refusalText } from './PowerPanel'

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
