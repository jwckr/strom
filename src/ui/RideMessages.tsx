import { t } from '../i18n'
import { pausedByHand, type Workout } from '../training/session'
import { ArrowCounterClockwise, WarningCircle } from './icons'
import { KilometreMark } from './KilometreMark'
import './ride-messages.css'

/** The cause of an interruption stays readable while a reply or warning is on screen. */
function interruption(ride: Workout) {
  if (ride.autoPaused)
    return t('Automatische Pause · Zum Fortsetzen treten', 'Auto pause · Pedal to continue')
  return ride.phase === 'paused' && ride.pauseReason !== pausedByHand ? ride.pauseReason : ''
}

export const rideNotice = (ride: Workout, message: string) =>
  ride.warning || interruption(ride) || message || (ride.phase === 'paused' ? pausedByHand : '')

/** Everything the ride says between the cockpit and the rider. Goals keep their own place above the
 * controls. The first, empty element receives the alert of the trainer, see MotorAlert. */
export function RideMessages({
  ride,
  message,
  lookBack,
}: {
  ride: Workout
  message: string
  lookBack: () => void
}) {
  const highlight = ride.currentHighlight
  const notice = rideNotice(ride, message)
  const paused = ride.phase === 'paused'
  const stopped = ride.warning && interruption(ride)
  const reply = notice !== pausedByHand && notice
  const canReplay = paused && ride.frame.seconds > 0
  return (
    <div className="ride-messages">
      <div className="ride-alerts" />
      {notice && (
        <div className="ride-notice" data-paused={paused || undefined}>
          {paused && (
            <b className="notice-title" role="status">
              {t('Pause', 'Paused')}
            </b>
          )}
          {stopped && <p role="status">{stopped}</p>}
          {(reply || canReplay) && (
            <div className="notice-line">
              {reply && (
                <p role="status">
                  {ride.warning && <WarningCircle weight="fill" aria-hidden="true" />}
                  {reply}
                </p>
              )}
              {canReplay && (
                <button
                  type="button"
                  className="replay-trigger"
                  onClick={() => lookBack()}
                  title={t('Rückblick (R)', 'Replay (R)')}
                >
                  <ArrowCounterClockwise weight="bold" /> {t('Rückblick', 'Replay')}
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {/* Warnings come first. The mark keeps its own place below them, because putting it back
          after a notice would play its entrance and have it read out a second time. */}
      {highlight?.km ? (
        <KilometreMark
          key={highlight.id}
          km={highlight.km}
          note={highlight.subtitle}
          goal={highlight.goal}
        />
      ) : (
        !notice &&
        highlight &&
        !highlight.goal &&
        (!highlight.requiresPulse || ride.pulseTarget) && (
          <div key={highlight.id} className="ride-cheer" role="status">
            <b>{highlight.title}</b> <small>{highlight.subtitle}</small>
          </div>
        )
      )}
    </div>
  )
}
