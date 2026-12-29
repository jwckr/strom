import { MAX_GEAR, MIN_GEAR } from '../freeride'
import { t } from '../i18n'
import type { Workout } from '../training/session'
import { ArrowsLeftRight, Minus, Plus } from './icons'
import { IconButton } from './shared'

export function DemoControl({ ride }: { ride: Workout }) {
  const gear = ride.demoGear
  const watts = t('Demo-Watt', 'Demo watts')
  const label = t('Gang', 'Gear')
  const current = gear === undefined ? watts : label + ' ' + gear
  const change =
    gear === undefined
      ? t('Zur Gangwahl wechseln', 'Switch to gears')
      : t('Zu Demo-Watt wechseln', 'Switch to demo watts')
  const adjust = (by: -1 | 1) => {
    if (gear === undefined) ride.setDemoPower(ride.demoPower + by * 10)
    else ride.shiftDemo(by)
  }
  return (
    <div
      className="demo-input"
      role="group"
      aria-label={
        gear === undefined
          ? t('Leistung der Probefahrt einstellen', 'Set demo ride power')
          : t('Gang der Probefahrt einstellen', 'Set demo ride gear')
      }
    >
      <IconButton
        label={
          gear === undefined
            ? t('10 Watt weniger', '10 watts less')
            : t('Leichter schalten', 'Shift easier')
        }
        aria-keyshortcuts={gear === undefined ? 'ArrowDown' : 'ArrowLeft'}
        disabled={gear === undefined ? ride.demoPower === 0 : gear === MIN_GEAR}
        onClick={() => adjust(-1)}
      >
        <Minus weight="bold" />
      </IconButton>
      {ride.canShiftDemo ? (
        <button
          type="button"
          className="demo-mode"
          aria-label={current + ' · ' + change}
          aria-keyshortcuts="G"
          title={
            change + ' (G) · ' + t('← → Gang · ↑ ↓ Watt · 0 Ausrollen', '← → gear · ↑ ↓ watts · 0 coast')
          }
          onKeyDown={(e) => {
            if (e.repeat && e.key === 'Enter') e.preventDefault()
          }}
          onClick={() => ride.toggleDemoGear()}
        >
          <span>
            <b aria-live="polite" aria-atomic="true">
              {current}
            </b>
            <small aria-hidden="true">
              <ArrowsLeftRight weight="bold" />
              {gear === undefined ? label : watts}
            </small>
          </span>
        </button>
      ) : (
        <span
          title={t(
            'Mit ↑ und ↓ in 10-Watt-Schritten ändern',
            'Change in steps of 10 watts with ↑ and ↓',
          )}
        >
          {watts}
        </span>
      )}
      <IconButton
        label={
          gear === undefined
            ? t('10 Watt mehr', '10 watts more')
            : t('Schwerer schalten', 'Shift harder')
        }
        aria-keyshortcuts={gear === undefined ? 'ArrowUp' : 'ArrowRight'}
        disabled={gear === undefined ? ride.demoPower === 1000 : gear === MAX_GEAR}
        onClick={() => adjust(1)}
      >
        <Plus weight="bold" />
      </IconButton>
    </div>
  )
}
