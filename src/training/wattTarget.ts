import type { Workout } from './session'
import type { DriveRefusal } from './trainerDrive'

export type WattStep = 1 | -1
/** The power target of the running main part, while the trainer follows it. */
export type WattTarget = {
  /** What the next step counts from: the wish of the rider, without any part that can not apply. */
  watts: number
  /** What the trainer has acknowledged. On a coarse grid it stays below the wish. */
  confirmedW: number
  lowest: number
  highest: number
  /** `highest` is the limit the rider allowed. Otherwise it is the maximum of the trainer. */
  allowed: boolean
}

/** Undefined whenever a step would not reach the trainer at once. Then nothing is offered. */
export function wattTarget(ride: Workout): WattTarget | undefined {
  const { view, starting } = ride.drive
  if (ride.source !== 'trainer' || !ride.running || ride.session?.conflict || starting) return
  if (!view?.adjustable || !view.control.on) return
  const confirmedW = view.confirmed?.watts
  if (confirmedW == null) return
  const { watts, lowestWatts, highestWatts } = view.adjustable
  return {
    watts,
    confirmedW,
    lowest: lowestWatts,
    highest: highestWatts,
    allowed: view.control.acceptedMaxWatts === highestWatts,
  }
}

/**
 * One watt up or down, within the permission the rider has already given. Never switches the
 * control on and never moves its limit. The workout decides at the very moment of the press, so
 * nothing changes if the control or the main part ends with it. `limit`: the end of the range.
 */
export function stepWatts(ride: Workout, by: WattStep): DriveRefusal | 'limit' | undefined {
  if (!wattTarget(ride)) return 'not-engaged'
  const refused = ride.changeGoal({ type: 'adjust', at: ride.drive.view!.section, by })
  return refused === 'invalid-limits' ? 'limit' : refused
}
