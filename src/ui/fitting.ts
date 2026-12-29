import { t } from '../i18n'
import { drinkPhase } from '../rider/timing'
import type { Motion } from '../world/renderer'
import type { RiderStyle } from '../rider'

/** The profile writer can reorder fields and omit undefined options. All choices are scalars. */
export function sameOutfit(a: RiderStyle, b: RiderStyle) {
  if (a === b) return true
  const keys = Object.keys({ ...a, ...b }) as (keyof RiderStyle)[]
  return keys.every((key) => a[key] === b[key])
}

export type Kit = NonNullable<RiderStyle['kit']>
export const jerseys = [
  ['solid', t('Einfarbig', 'Plain'), t('Freie Farbwahl', 'Any colour')],
  [
    'rhein',
    t('Düsseldorf 1288', 'Düsseldorf 1288'),
    t('Rot und Weiß mit Rheinbrücke', 'Red and white with a Rhine bridge'),
  ],
  [
    'leader',
    t('Gelbes Trikot', 'Yellow jersey'),
    t('Siegergelb mit feinem Lorbeerprint', 'Winner’s yellow with a fine laurel print'),
  ],
  [
    'tide',
    t('Strömung', 'Current'),
    t('Nachtblau mit aquamarinfarbenen Linien', 'Midnight blue with aquamarine lines'),
  ],
  [
    'alpine',
    t('Alpin', 'Alpine'),
    t('Creme und Rostrot im Stil der Bergtrikots', 'Cream and rust in the style of climbers’ jerseys'),
  ],
  [
    'violet',
    t('Kontur', 'Contour'),
    t('Violett mit topografischem Muster', 'Violet with a contour pattern'),
  ],
  [
    'club',
    t('Mein Trikot', 'My jersey'),
    t('Eigene Farben und Rückenaufdruck', 'Your own colours and back print'),
  ],
] as const satisfies readonly (readonly [Kit, string, string])[]

// The swatches and the garment thumbnails always show the same design.
// Leave deliberately blank fields blank when changing kit or reloading.
export function clubDesign(style: RiderStyle) {
  return {
    clubColor: style.clubColor ?? '#292d39',
    trimColor: style.trimColor ?? '#d3f85c',
    callsign: style.callsign ?? 'RHEIN',
    raceNumber: style.raceNumber ?? '759',
  }
}

export type Picture = { kit: Kit; style: RiderStyle }
/** Changes with everything that is visible on the thumbnail of a kit. */
export const pictureId = ({ kit, style }: Picture) =>
  JSON.stringify([
    style.athlete ?? 'man',
    kit === 'club' ? clubDesign(style) : kit === 'solid' ? style.jersey : kit,
  ])

/** The kit room opens with the jerseys. An own design is seen closer, and from behind. */
export const opening = ({ kit }: RiderStyle) =>
  kit === 'club' ? { angle: -0.08, zoom: 1.5 } : { angle: -0.78, zoom: 1 }
/** Height of the point in the middle of the picture. `low` looks at the feet or the bike. */
export const focusAt = (zoom: number, low = false) =>
  low ? 0.69 - (zoom - 1) * 0.31 : 0.775 + (zoom - 1) * 0.57

/** Kept entirely separate from Workout. The preview has no clock, journal or sensor connections. */
export function createFittingTour(distanceM: number) {
  let lastTime: number | undefined
  let elapsed = 0,
    drinkStart = -Infinity
  const motion: Motion = { distanceM, speedMps: 6.6, cadenceRpm: 73, effort: 0.32, moving: true }
  return {
    angle: 0.35,
    focus: 0.78,
    width: 0,
    zoom: 1,
    playing: true,
    drink() {
      drinkStart = elapsed
    },
    step(now: number) {
      const dt = lastTime === undefined ? 0 : Math.max(0, Math.min(0.1, (now - lastTime) / 1000))
      lastTime = now
      motion.moving = this.playing
      if (this.playing) {
        motion.distanceM += motion.speedMps * dt
        elapsed += dt
      }
      motion.drinkPhase = drinkPhase(elapsed, drinkStart)
      return motion
    },
  }
}

export interface TryOn {
  style: RiderStyle
  tour: ReturnType<typeof createFittingTour>
}
