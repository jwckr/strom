import { t } from '../i18n'
import './kilometre-mark.css'

/** A few distances earn their own words, all others the same friendly push. */
const cheers: Record<number, string> = {
  5: t('Gut eingerollt', 'Nicely warmed up'),
  10: t('Zweistellig', 'Double digits'),
  50: t('Halber Hunderter', 'Halfway to a hundred'),
  100: t('Der Hunderter ist voll', 'That’s the hundred'),
}

/** A full 5 km mark, big and on its own between the cockpit and the rider.
 * The note names the place, or a goal or lap reached at the same moment. */
export function KilometreMark({ km, note, goal }: { km: number; note: string; goal?: boolean }) {
  return (
    <div className="kilometre-mark" role="status">
      <b>
        {km}
        <i> km</i>
      </b>{' '}
      <span className="mark-line" aria-hidden="true" />
      <span className="mark-words">
        {t('gefahren', 'ridden')} {!goal && <small>{note}</small>}
      </span>{' '}
      {/* A goal reached here is the better news than any cheer. */}
      <em>{goal ? note : (cheers[km] ?? t('Stark, weiter so', 'Strong, keep going'))}</em>
    </div>
  )
}
