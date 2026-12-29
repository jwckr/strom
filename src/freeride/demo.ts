import { development, standardGearing } from '../training/cadence'
import { MIN_GEAR } from './index'

// Virtuelle 1×13-Schaltung. Das Rad der Demo bleibt unabhängig vom Trainerprofil.
const gears = [40, 36, 32, 28, 25, 23, 21, 19, 17, 15, 13, 12, 11].map((rearTeeth) => ({
  ...standardGearing,
  rearTeeth,
}))

export function demoGearing(gear: number) {
  return gears[gear - MIN_GEAR]
}

/** Nur für die laufende Figur und den Kettenton. Das Streckenprofil steckt schon im Tempo. */
export function demoCadence(gear: number, speedMps: number, powerW: number) {
  if (!(powerW > 0 && speedMps > 0)) return 0
  return Math.min(165, (speedMps * 60) / development(demoGearing(gear)))
}
