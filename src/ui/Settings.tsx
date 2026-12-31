import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from 'react'
import { chooseLanguage, language, storedLanguage, t, type Language } from '../i18n'
import { validPulseTarget } from '../training/pulse'
import {
  bandClash,
  outerBands,
  personalBands,
  pulseBandOrder,
  suggestBands,
  type OuterBand,
  type PulseBand,
  type PulseBands,
} from '../training/pulseBands'
import type { Workout } from '../training/session'
import type { SceneStats } from './Scene'
import { RidePerformance } from './RidePerformance'
import { Switch } from './shared'
import { fieldKm } from './goals'
import type { Profile } from '../training/profile'
import { chooseLight, lightChoice, lightHours } from '../training/daylight'
import { LaneChoice, LaneList, LaneScale, LaneSwitch, LaneTitle, floor, straight } from './LaneControls'
import { useLanePage, useLaneShape } from './lanePage'
import { RideBar } from './RideBar'
import './data-page.css'
import './lane-page.css'
import './pulse-bands.css'

const cameras = [
  ['chase', t('Verfolger', 'Chase')],
  ['wide', t('Weit', 'Wide')],
  ['side', t('Seite', 'Side')],
  ['cockpit', t('Lenker', 'Handlebar')],
] as const
export const cameraText = Object.fromEntries(cameras) as Record<Profile['camera'], string>
export const cameraOrder = cameras.map(([key]) => key)
const tabs = [
  ['ride', 'Training'],
  ['visual', t('Darstellung', 'Display')],
  ['sound', t('Ton', 'Sound')],
  ['keys', t('Bedienung', 'Controls')],
] as const
const lights = [
  { id: 'day', text: t('Tag', 'Day') },
  { id: 'sunset', text: t('Abend', 'Evening') },
  { id: 'dusk', text: t('Blaue Stunde', 'Blue hour') },
  { id: 'auto', text: t('Automatisch', 'Automatic') },
] as const
const qualities = [
  { id: 'eco', text: t('Sparsam', 'Eco') },
  { id: 'auto', text: t('Automatisch', 'Automatic') },
  { id: 'high', text: t('Hoch', 'High') },
] as const
const shortcuts = [
  [
    t('Fahrt', 'Ride'),
    [
      [t('Leertaste', 'Space'), 'Pause'],
      ['T', t('Trainingsziel', 'Training goal')],
      ['←↓ / →↑', t('Leichter / schwerer', 'Easier / harder')],
      ['+ / −', t('Ziel ±1 W', 'Target ±1 W')],
      ['X', t('Regelung aus', 'Stop control')],
      ['R', t('Rückblick (Pause)', 'Replay (paused)')],
    ],
  ],
  [
    t('Probefahrt', 'Demo ride'),
    [
      ['↑ / ↓', t('Leistung ±10 W', 'Power ±10 W')],
      ['G', t('Watt oder Gang', 'Watts or gear')],
      ['← / →', t('Schalten', 'Shift gears')],
      ['0', t('Ausrollen', 'Coast')],
    ],
  ],
  [
    t('Allgemein', 'General'),
    [
      ['C', t('Kamera', 'Camera')],
      ['M', t('Karte', 'Map')],
      ['P', t('Foto', 'Photo')],
      ['D', t('Trinken', 'Drink')],
      ['H', t('Weniger anzeigen', 'Show less')],
      ['F', t('Vollbild', 'Full screen')],
      ['S', t('Ton', 'Sound')],
      ['Esc', t('Schließen', 'Close')],
    ],
  ],
] as const
/** Limits of the exact values. The lanes show the usual part of them. */
const fields = {
  ftp: {
    name: 'FTP',
    unit: 'W',
    limits: [30, 650, 1],
    scale: [100, 400, 5],
    marks: [150, 200, 250, 300, 350, 400],
  },
  weightKg: {
    name: t('Gewicht', 'Weight'),
    unit: 'kg',
    limits: [25, 300, 0.1],
    scale: [40, 120, 0.5],
    marks: [60, 80, 100, 120],
  },
  bikeKg: {
    name: t('Rad', 'Bike'),
    unit: 'kg',
    limits: [3, 50, 0.1],
    scale: [5, 20, 0.1],
    marks: [5, 10, 15, 20],
  },
  targetMinutes: { name: t('Zeitziel', 'Time goal'), unit: 'min', limits: [0, 720, 1] },
  targetKm: { name: t('Distanzziel', 'Distance goal'), unit: 'km', limits: [0, 500, 0.1] },
} as const
type Field = keyof typeof fields
const values = ['ftp', 'weightKg', 'bikeKg'] as const
const full = {
  ftp: 'FTP',
  weightKg: t('Körpergewicht', 'Body weight'),
  bikeKg: t('Radgewicht', 'Bike weight'),
}

function Toggle(props: { title: string; body?: string; value: boolean; change: (v: boolean) => void }) {
  const { title, body, value, change } = props
  return (
    <div className="lane-toggle">
      <Switch label={title} value={value} change={change} />
      <span>
        <b>{title}</b>
        {body}
      </span>
    </div>
  )
}

type PulseKey = 'min' | 'max' | `${'min' | 'max'}${OuterBand}`
/** Zone 2 keeps the plain names, it is the goal of the ride as well. */
const pulseKeys = (band: PulseBand): [min: PulseKey, max: PulseKey] =>
  band === 2 ? ['min', 'max'] : [`min${band}`, `max${band}`]
const isPulseKey = (key: string): key is PulseKey => /^m(in|ax)\d?$/.test(key)
const zoneRange = (band: PulseBand, { min, max }: { min: number; max: number }) => (
  <span key={band}>
    <b>Z{band}</b> {min}–{max}
  </span>
)

/** In a low window the text scrolls. The buttons of a suggestion must not wait below the edge. */
const reveal = (element: HTMLElement | null) => element?.scrollIntoView({ block: 'nearest' })

function outerForm(bands: PulseBands = {}) {
  return Object.fromEntries(
    outerBands.flatMap((band) =>
      pulseKeys(band).map((key, i) => [key, bands[band]?.[i ? 'max' : 'min'].toString() ?? '']),
    ),
  ) as Record<Exclude<PulseKey, 'min' | 'max'>, string>
}

function enteredBands(form: Record<PulseKey, string>) {
  const bands: ReturnType<typeof personalBands> = {}
  for (const band of pulseBandOrder) {
    const [min, max] = pulseKeys(band)
    if (form[min] || form[max]) bands[band] = { min: +form[min], max: +form[max] }
  }
  return bands
}

/** The first thing wrong with the entered zones. Empty zones and gaps are fine. */
function pulseProblem(form: Record<PulseKey, string>): { at: PulseKey[]; text: string } | null {
  const bands = enteredBands(form)
  for (const band of pulseBandOrder) {
    if (!bands[band]) continue
    const keys = pulseKeys(band)
    const missing = keys.filter((key) => !form[key])
    if (missing.length)
      return {
        at: missing,
        text: t(
          'Fülle beide Felder aus oder lass beide leer.',
          'Fill in both fields or leave both empty.',
        ),
      }
    const outside = keys.filter(
      (key) => !Number.isInteger(+form[key]) || +form[key] < 1 || +form[key] > 255,
    )
    if (outside.length)
      return {
        at: outside,
        text: t(
          'Pulswerte sind ganze Zahlen von 1 bis 255.',
          'Heart rates are whole numbers from 1 to 255.',
        ),
      }
    if (!validPulseTarget(bands[band]))
      return {
        at: [keys[1]],
        text: t(
          'Die Obergrenze muss höher sein als die Untergrenze.',
          'The upper limit must be above the lower one.',
        ),
      }
  }
  const clash = bandClash(bands)
  if (!clash) return null
  const [lower, upper] = clash
  return {
    at: [pulseKeys(lower)[1], pulseKeys(upper)[0]],
    text: t(
      `Zone ${upper} muss über Zone ${lower} beginnen, also frühestens bei ${bands[lower]!.max + 1} bpm.`,
      `Zone ${upper} must start above zone ${lower}, at ${bands[lower]!.max + 1} bpm or higher.`,
    ),
  }
}

export function Settings({
  ride,
  close,
  stats,
}: {
  ride: Workout
  close: () => void
  stats: SceneStats | null
}) {
  const { page, canvas, painter, size } = useLanePage()
  const { u, width, height, narrow } = size
  const [tab, setTab] = useState<(typeof tabs)[number][0]>('ride')
  // Keep the entire key legend in view when the rows no longer fit side by side.
  const stackedKeys = tab === 'keys' && (narrow || width < 1580 * u)
  const ground = useMemo(
    () => floor(size, stackedKeys ? (narrow ? 124 : 78) : undefined),
    [size, narrow, stackedKeys],
  )
  const bands = useMemo(() => straight(ground.tops, ground.thick, width + 80), [ground, width])
  const dark = useMemo(() => ({ from: -9e4, to: -9e4, base: ground.base }), [ground])
  useLaneShape(painter, size, bands, dark)

  const p = ride.profile
  const active = !!ride.session
  const demo = active && ride.source === 'demo'
  // A plan may enter another section while Settings is open. Its disabled fields
  // follow the section without changing the saved personal thresholds.
  const following = !!ride.drive.programmed && !demo
  const currentGoal = ride.drive.view?.goal
  const savedTarget = following
    ? currentGoal?.kind === 'pulse'
      ? currentGoal
      : undefined
    : ride.session && !demo
      ? ride.session.session.pulseZone?.target
      : p.pulseTarget
  const [form, setForm] = useState({
    ftp: String(p.ftp),
    weightKg: String(p.weightKg),
    bikeKg: String(p.bikeKg),
    targetMinutes: String(p.targetMinutes),
    targetKm: String(p.targetKm),
    min: savedTarget?.min.toString() ?? '',
    max: savedTarget?.max.toString() ?? '',
    ...outerForm(p.pulseBands),
  })
  // Whole laps are finer than the 100 m step of the field. They stay exact until the rider types.
  const [savedKm] = useState(form.targetKm)
  const keepsKm = form.targetKm === savedKm
  const pulseTarget = validPulseTarget({ min: +form.min, max: +form.max })
  const hasLimits = !!(form.min || form.max)
  const entered = enteredBands(form)
  // Two windows can save zones that do not fit together. Then say so right away.
  const [pulseError, setPulseError] = useState(() => (active ? null : pulseProblem(form)))
  // All five zones take the place of the other values, so that they also fit into small windows.
  const [allZones, setAllZones] = useState(!!pulseError)
  const [offered, setOffered] = useState(false)
  const suggestion = active || pulseProblem(form) ? {} : suggestBands(entered)
  const suggested = outerBands.filter((band) => suggestion[band])
  const [invalid, setInvalid] = useState(false)
  // After a failed save the first wrong field takes the focus, even if its section was closed.
  const faulty = useRef(false)
  useEffect(() => {
    if (!faulty.current) return
    faulty.current = false
    page.current?.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus()
  })
  const edit = (key: keyof typeof form, value: string) => {
    setForm({ ...form, [key]: value })
    if (isPulseKey(key)) setPulseError(null)
    else setInvalid(false)
  }
  const fill = (values: Partial<typeof form>) => {
    setForm({ ...form, ...values })
    setPulseError(null)
  }
  const allBands = allZones && !active
  const offering = allBands && offered && suggested.length > 0
  // A resumed ride shows the zone 2 it was recorded with.
  const own = personalBands({
    pulseBands: p.pulseBands,
    pulseTarget: ride.session?.session.pulseZone?.target ?? p.pulseTarget,
  })
  const wrong = (key: Field) => {
    if (key === 'targetKm' && keepsKm) return false
    const [lo, hi, step] = fields[key].limits
    const value = +form[key]
    return (
      !form[key] ||
      !Number.isFinite(value) ||
      value < lo ||
      value > hi ||
      Math.abs(value / step - Math.round(value / step)) > 1e-6
    )
  }
  const savedOuter = outerForm(p.pulseBands)
  const outerChanged = (Object.keys(savedOuter) as (keyof typeof savedOuter)[]).some(
    (key) => form[key] !== savedOuter[key],
  )
  const changed =
    !active &&
    ((Object.keys(fields) as Field[]).some((key) => +form[key] !== p[key] || !form[key]) ||
      form.min !== (p.pulseTarget?.min.toString() ?? '') ||
      form.max !== (p.pulseTarget?.max.toString() ?? '') ||
      outerChanged)
  /** What the switch does right now. It never claims a zone that the ride would not show. */
  function zoneHint() {
    if (demo)
      return t(
        'In der Probefahrt gibt es keine Zone 2. Sie braucht die Rolle und deinen Puls.',
        'The demo ride has no zone 2. It needs your trainer and your heart rate.',
      )
    if (following)
      return currentGoal?.kind === 'pulse'
        ? t(
            'Das Pulsziel änderst du in der Fahrt unter „Training“. Der Schalter betrifft nur die Anzeige.',
            'Change the heart rate goal during the ride under “Training”. This switch only affects the display.',
          )
        : t(
            'Dieser Abschnitt läuft ohne Pulsziel. Unter „Training“ kannst du das Ziel wechseln.',
            'This section has no heart rate goal. You can switch the goal under “Training”.',
          )
    if (active && !savedTarget)
      return t(
        'Diese Fahrt läuft ohne Pulsgrenzen. Du kannst sie nach der Fahrt eintragen.',
        'This ride has no heart rate limits. You can enter them after the ride.',
      )
    if (outerChanged)
      return t('Die Grenzen gelten, sobald du sie speicherst.', 'The limits apply once you save them.')
    if (!hasLimits)
      return t(
        'Trag deine eigenen Grenzen ein. Ohne sie bleibt Zone 2 beim Fahren aus.',
        'Enter your own limits. Without them, zone 2 stays off while you ride.',
      )
    if (!pulseTarget)
      return t(
        'Zone 2 braucht eine Untergrenze und eine höhere Obergrenze.',
        'Zone 2 needs a lower limit and a higher upper limit.',
      )
    if (pulseTarget.min !== savedTarget?.min || pulseTarget.max !== savedTarget.max)
      return t('Die Grenzen gelten, sobald du sie speicherst.', 'The limits apply once you save them.')
    if (!p.zoneGuide)
      return t(
        'Beim Fahren ausgeblendet. Deine Zeit in Zone 2 zählt trotzdem.',
        'Hidden while you ride. Your time in zone 2 still counts.',
      )
    return ride.pulse === undefined
      ? t(
          'Erscheint beim Fahren, sobald dein Puls ankommt.',
          'Appears while you ride, as soon as your heart rate arrives.',
        )
      : t('Erscheint beim Fahren neben deinem Puls.', 'Appears next to your heart rate while you ride.')
  }
  function save(e: FormEvent) {
    e.preventDefault()
    if (changed) {
      const problem = pulseProblem(form)
      if (problem) {
        setPulseError(problem)
        if (problem.at.some((key) => key !== 'min' && key !== 'max')) setAllZones(true)
        setTab('ride')
        faulty.current = true
        return
      }
      if ((Object.keys(fields) as Field[]).some(wrong)) {
        setInvalid(true)
        setAllZones(false)
        setTab('ride')
        faulty.current = true
        return
      }
      ride.updateProfile({
        ftp: +form.ftp,
        weightKg: +form.weightKg,
        bikeKg: +form.bikeKg,
        targetMinutes: +form.targetMinutes,
        targetKm: +form.targetKm,
        calibrated: p.calibrated || +form.ftp !== p.ftp,
        pulseTarget,
        pulseBands: outerBands.some((band) => entered[band])
          ? Object.fromEntries(
              outerBands.flatMap((band) => (entered[band] ? [[band, entered[band]]] : [])),
            )
          : undefined,
      })
    }
    close()
  }
  const number = (key: keyof typeof form, label: string, limits: readonly [number, number, number]) => (
    <input
      type="number"
      inputMode={limits[2] < 1 ? 'decimal' : 'numeric'}
      min={limits[0]}
      max={limits[1]}
      step={limits[2]}
      aria-label={label}
      disabled={active}
      value={
        following && (key === 'min' || key === 'max')
          ? (savedTarget?.[key]?.toString() ?? '')
          : key === 'targetKm' && keepsKm
            ? String(fieldKm(+savedKm))
            : form[key]
      }
      aria-invalid={
        (isPulseKey(key) ? pulseError?.at.includes(key) : invalid && wrong(key)) || undefined
      }
      aria-describedby={isPulseKey(key) && pulseError?.at.includes(key) ? 'pulse-error' : undefined}
      onFocus={(e) => e.target.select()}
      onChange={(e) => edit(key, e.target.value)}
    />
  )
  const row = { floor: ground, size }
  const percent = (field: 'bikeVolume' | 'ambientVolume') => Math.round(p[field] * 100)
  const volume = (lane: number, field: 'bikeVolume' | 'ambientVolume', label: string, title: string) => (
    <LaneScale
      {...row}
      lane={lane}
      label={label}
      text={title}
      value={percent(field)}
      min={0}
      max={100}
      marks={[0, 25, 50, 75, 100]}
      unit="%"
      change={(value) => ride.updateProfile({ [field]: value / 100 })}
    >
      {percent(field)} %
    </LaneScale>
  )

  // A reload would interrupt a ride. The choice then waits for the next start.
  const [wanted, setWanted] = useState(storedLanguage)
  const speak = (next: Language) => {
    if (!chooseLanguage(next)) return
    setWanted(next)
    if (!active && next !== language) location.reload()
  }

  let copy: ReactNode
  if (tab === 'ride')
    copy = (
      <>
        {!allBands && (
          <>
            <p className="lane-note">
              {active
                ? t(
                    'Trainingswerte kannst du nach der Fahrt ändern.',
                    'You can change training values after the ride.',
                  )
                : p.calibrated
                  ? t(
                      'FTP ist deine Schwellenleistung. Zieh auf den Linien oder tippe genaue Werte ein.',
                      'FTP is your threshold power. Drag along the lanes or type exact values.',
                    )
                  : t(
                      'Die FTP (Schwellenleistung) ist noch ein Beispielwert. Zieh auf den Linien oder tippe genaue Werte ein.',
                      'The FTP (threshold power) is still an example. Drag along the lanes or type exact values.',
                    )}
            </p>
            <div className="lane-fields">
              {(['targetMinutes', 'targetKm'] as const).map((key) => (
                <label key={key}>
                  {fields[key].name} {number(key, fields[key].name, fields[key].limits)}{' '}
                  {fields[key].unit}
                </label>
              ))}
              <span>{t('0 heißt ohne Ziel', '0 means no goal')}</span>
            </div>
          </>
        )}
        <div
          className="lane-zone"
          role="group"
          aria-label={
            following
              ? t('Pulsziel, Herzfrequenz', 'Heart rate goal')
              : t('Zone 2, Herzfrequenz', 'Zone 2, heart rate')
          }
        >
          <div className="lane-fields">
            <span className="lane-guide">
              <Switch
                label={
                  following
                    ? t('Pulsziel anzeigen', 'Show heart rate goal')
                    : t('Zone 2 anzeigen', 'Show zone 2')
                }
                value={p.zoneGuide}
                change={(zoneGuide) => ride.updateProfile({ zoneGuide })}
              />
              <b>
                {following
                  ? t('Pulsziel anzeigen', 'Show heart rate goal')
                  : t('Zone 2 anzeigen', 'Show zone 2')}
              </b>
            </span>
            {!allBands && (
              <span>
                {t('Puls von', 'Heart rate from')}{' '}
                {number('min', t('Untergrenze', 'Lower limit'), [1, 255, 1])} {t('bis', 'to')}{' '}
                {number('max', t('Obergrenze', 'Upper limit'), [1, 255, 1])} bpm
              </span>
            )}
            {!active && !allBands && hasLimits && (
              <button type="button" className="quiet" onClick={() => fill({ min: '', max: '' })}>
                {t('Leeren', 'Clear')}
              </button>
            )}
            {allBands && suggested.length > 0 && !offering && (
              <button type="button" className="quiet" onClick={() => setOffered(true)}>
                {t('Vorschlag ansehen', 'See suggestion')}
              </button>
            )}
            {!active && (
              <button
                type="button"
                className="quiet"
                aria-expanded={allBands}
                onClick={() => {
                  setAllZones(!allBands)
                  setOffered(false)
                }}
              >
                {allBands ? t('Zurück', 'Back') : t('Alle Pulszonen', 'All heart rate zones')}
              </button>
            )}
          </div>
          {allBands && (
            <div className="pulse-zones">
              {pulseBandOrder.map((band) => {
                const [min, max] = pulseKeys(band)
                return (
                  <span key={band} className="pulse-zone" role="group" aria-label={'Zone ' + band}>
                    <b aria-hidden="true">Z{band}</b>
                    <span className="lane-fields">
                      {number(min, `Zone ${band}, ` + t('Untergrenze', 'lower limit'), [1, 255, 1])}
                      <i aria-hidden="true">–</i>
                      {number(max, `Zone ${band}, ` + t('Obergrenze', 'upper limit'), [1, 255, 1])}
                    </span>
                  </span>
                )
              })}
              <span className="pulse-zones-unit">bpm</span>
            </div>
          )}
          {pulseError ? (
            <p className="error" id="pulse-error" role="alert">
              {pulseError.text}
            </p>
          ) : (
            !offering && (
              <p>
                {zoneHint()}
                {allBands &&
                  ' ' +
                    t(
                      'Du kannst Zonen leer lassen. Der Schalter gilt beim Fahren für alle.',
                      'You can leave zones empty. While you ride, the switch applies to all of them.',
                    )}
              </p>
            )
          )}
          {offering && (
            <div
              ref={reveal}
              className="pulse-suggestion"
              role="group"
              aria-label={t('Vorschlag', 'Suggestion')}
            >
              <p className="pulse-ranges" role="status">
                <strong>{t('Vorschlag', 'Suggestion')}</strong>
                {suggested.map((band) => zoneRange(band, suggestion[band]!))} bpm
              </p>
              <p>
                {t(
                  'Nur gerechnet, jede Zone so breit wie deine Zone 2. Prüfe die Werte, bevor du sie nutzt.',
                  'Only arithmetic, each zone as wide as your zone 2. Check the values before you use them.',
                )}
              </p>
              <span className="lane-fields">
                <button
                  type="button"
                  className="quiet"
                  onClick={() => {
                    fill(
                      Object.fromEntries(
                        suggested.flatMap((band) => {
                          const [min, max] = pulseKeys(band)
                          const range = suggestion[band]!
                          return [
                            [min, String(range.min)],
                            [max, String(range.max)],
                          ]
                        }),
                      ),
                    )
                    setOffered(false)
                  }}
                >
                  {t('In die Felder übernehmen', 'Fill in the fields')}
                </button>
                <button type="button" className="quiet" onClick={() => setOffered(false)}>
                  {t('Verwerfen', 'Dismiss')}
                </button>
              </span>
            </div>
          )}
          {active && !demo && p.pulseBands && (
            <p className="pulse-ranges">
              <strong>{t('Deine Pulszonen', 'Your heart rate zones')}</strong>
              {pulseBandOrder.map((band) => own[band] && zoneRange(band, own[band]))} bpm
            </p>
          )}
        </div>
        {invalid && (
          <p className="error" role="alert">
            {t('Prüfe deine Eingaben und die Einheiten.', 'Check your entries and their units.')}
          </p>
        )}
      </>
    )
  else if (tab === 'visual')
    copy = (
      <>
        <Toggle
          title={t('Ziellinie und Publikum', 'Finish line and crowd')}
          value={p.showFinish}
          change={(showFinish) => ride.updateProfile({ showFinish })}
        />
        <Toggle
          title={t('Kameraschwenks', 'Camera moves')}
          value={p.scenicCamera}
          change={(scenicCamera) => ride.updateProfile({ scenicCamera })}
        />
        <Toggle
          title={t('Anstiege vergrößern', 'Enlarge climbs')}
          body={t(
            'Das Profil zeigt an Steigungen den Rest bis zur Kuppe.',
            'On climbs, the profile shows what is left to the top.',
          )}
          value={p.climbProfile}
          change={(climbProfile) => ride.updateProfile({ climbProfile })}
        />
        <Toggle
          title={t('Reduzierte Anzeige', 'Reduced display')}
          body={t(
            'Minikarte und Streckenprofil beim Fahren ausblenden.',
            'Hide the small map and the route profile while riding.',
          )}
          value={p.display === 'minimal'}
          change={(v) => ride.updateProfile({ display: v ? 'minimal' : 'full' })}
        />
        {p.autoLight && (
          <p>
            {t(
              `Licht nach Uhrzeit: ab ${lightHours.day} Uhr Tag, ab ${lightHours.sunset} Uhr Abend, ab ${lightHours.dusk} Uhr Blaue Stunde. Während der Fahrt bleibt das Licht vom Start.`,
              `Light by time of day: day from ${lightHours.day}:00, evening from ${lightHours.sunset}:00, blue hour from ${lightHours.dusk}:00. A ride keeps the light it started with.`,
            )}
          </p>
        )}
        {stats?.world && stats.world.fps > 0 && (
          <p className="render-info">
            {stats.world.resolution} px · {stats.world.fps} {t('Bilder/s', 'fps')}
            {ride.running ? '' : t(' im Stand', ' at rest')} · WebGL 2
          </p>
        )}
        {stats?.ride && (!ride.session || stats.ride.id === ride.session.session.id) && (
          <RidePerformance report={stats.ride} active={active} />
        )}
      </>
    )
  else if (tab === 'sound')
    copy = (
      <>
        <p className="lane-note">
          {t(
            'Reifen, Freilauf und Wind verändern sich mit deinem Tempo. Um dich herum hörst du Stimmen am Ufer und Vögel auf dem Deich. Mit S schaltest du den Ton beim Fahren um.',
            'Tyres, freewheel and wind change with your speed. Around you there are voices by the river and birds on the dyke. Press S to switch the sound while riding.',
          )}
        </p>
        <Toggle
          title={t('Klick alle 5 km', 'Click every 5 km')}
          body={t(
            'Kurz und leise. Bleibt still, wenn die Fahrgeräusche aus sind.',
            'Short and quiet. Stays silent when ride sounds are off.',
          )}
          value={p.markCue}
          change={(markCue) => ride.updateProfile({ markCue })}
        />
      </>
    )
  else
    copy = (
      <>
        <div className="lane-fields" role="group" aria-label="Sprache, Language">
          {(
            [
              ['de', 'Deutsch'],
              ['en', 'English'],
            ] as const
          ).map(([id, name]) => (
            <button
              key={id}
              type="button"
              className="quiet"
              lang={id}
              aria-pressed={wanted === id}
              onClick={() => speak(id)}
            >
              {name}
            </button>
          ))}
          {wanted !== language && (
            <span role="status">
              {t('Gilt nach dem nächsten Neuladen der Seite.', 'Applies after the page is reloaded.')}
            </span>
          )}
        </div>
        <p>
          {t(
            'Beim Löschen der Websitedaten gehen Fahrten und Profil verloren. Abgeschlossene Fahrten kannst du im Dashboard sichern.',
            'Clearing site data deletes your rides and profile. You can back up completed rides in the dashboard.',
          )}
        </p>
        <details>
          <summary>{t('Daten und Lizenzen', 'Data and licences')}</summary>
          <p>
            {t('Kartendaten', 'Map data')} ©{' '}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
              OpenStreetMap contributors
            </a>{' '}
            {t(
              '(ODbL). Paderborn basiert auf dem Geofabrik-Auszug für den Regierungsbezirk Detmold und den Höhenmodellen DGM1 und DOM1, den 3D-Gebäuden LoD2 und Luftbildern von Geobasis NRW. Gelände, Oberflächen, Luftbilder und Gebäude von Geobasis NRW und der Landeshauptstadt Düsseldorf (DL-DE Zero 2.0). Berliner Gelände, Sommerluftbilder und Gebäudemodelle von',
              '(ODbL). Paderborn uses the Geofabrik extract for the Detmold region and the DGM1 and DOM1 height models, LoD2 buildings and aerial images from Geobasis NRW. Terrain, surface models, aerial imagery and buildings by Geobasis NRW and the City of Düsseldorf (DL-DE Zero 2.0). Terrain, summer aerial images and building models of Berlin by',
            )}{' '}
            <a href="https://gdi.berlin.de/" target="_blank" rel="noreferrer">
              Geoportal Berlin
            </a>{' '}
            {t(
              '(DGM1, DOP20, LoD2 und öffentliche Beleuchtung, DL-DE Zero 2.0). HDR und Oberflächen von',
              '(DGM1, DOP20, LoD2 and public lighting, DL-DE Zero 2.0). HDR and surfaces by',
            )}{' '}
            <a href="https://polyhaven.com/" target="_blank" rel="noreferrer">
              Poly Haven
            </a>{' '}
            {t(
              '(CC0). Fahrzeugmaße der Grafenberger Straßenbahn nach',
              '(CC0). Tram dimensions in Grafenberg from',
            )}{' '}
            <a
              href="https://infoportal.mobil.nrw/technik/stadt-strassenbahn/niederflurstrassenbahnwagen-nf8.html"
              target="_blank"
              rel="noreferrer"
            >
              mobil.nrw
            </a>
            .{' '}
            {t(
              'Für die virtuelle Fahrt bearbeitet. Lizenztexte und die aus OpenStreetMap abgeleiteten Daten liegen der Mac-App bei. Du findest sie über das Fahrrad in der Menüleiste. Der Quellcode von Strom steht unter der AGPL auf github.com/jwckr/strom.',
              'Edited for the virtual ride. Licence texts and the data derived from OpenStreetMap ship with the Mac app. Find them through the bicycle in the menu bar. The source code of Strom is available under the AGPL at github.com/jwckr/strom.',
            )}
          </p>
        </details>
      </>
    )

  return (
    <dialog
      ref={page}
      className="data-page lane-page preferences"
      data-keys={tab === 'keys' ? (stackedKeys ? 'stacked' : 'row') : undefined}
      aria-label={t('Einstellungen', 'Settings')}
      data-narrow={narrow || undefined}
      style={{ '--u': u + 'px' } as CSSProperties}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
    >
      <div className="lane-veil" aria-hidden="true" />
      <canvas ref={canvas} className="data-lanes" aria-hidden="true" />
      <RideBar ride={ride} close={close} title={t('Einstellungen', 'Settings')} />
      <form className="lane-form" onSubmit={save} noValidate>
        <div
          className="lane-copy steady"
          style={{ top: (narrow ? 96 : 200) * u, bottom: height - ground.top + 40 * u }}
        >
          <LaneTitle label={t('Bereich', 'Section')} options={tabs} value={tab} pick={setTab} />
          <div className="lane-body" key={tab}>
            {copy}
          </div>
          <div className="lane-actions">
            <button type="submit" className="lane-button">
              {changed ? t('Speichern', 'Save') : t('Fertig', 'Done')}
            </button>
          </div>
        </div>
        <div className="lane-rows" key={tab}>
          {tab === 'ride' &&
            values.map((key, lane) => {
              const { name, unit, limits, scale, marks } = fields[key]
              return (
                <LaneScale
                  {...row}
                  key={key}
                  lane={lane}
                  label={name}
                  text={t(full[key] + ' einstellen', 'Set ' + full[key])}
                  value={+form[key]}
                  min={scale[0]}
                  max={scale[1]}
                  step={scale[2]}
                  marks={marks}
                  unit={unit}
                  disabled={active}
                  change={(value) => edit(key, String(value))}
                >
                  {number(key, full[key], limits)} {unit}
                </LaneScale>
              )
            })}
          {tab === 'visual' && (
            <>
              <LaneChoice
                {...row}
                lane={0}
                label={t('Licht', 'Light')}
                options={lights}
                value={lightChoice(p)}
                pick={(light) => ride.updateProfile(chooseLight(light))}
              />
              <LaneChoice
                {...row}
                lane={1}
                label={t('Kamera', 'Camera')}
                options={cameras.map(([id, text]) => ({ id, text }))}
                value={p.camera}
                pick={(camera) => ride.updateProfile({ camera })}
              />
              <LaneChoice
                {...row}
                lane={2}
                label={t('Bild', 'Image')}
                group={t('Bildqualität', 'Image quality')}
                options={qualities}
                value={p.quality}
                pick={(quality) => ride.updateProfile({ quality })}
              />
            </>
          )}
          {tab === 'keys' &&
            shortcuts.map(([name, keys], lane) => (
              <LaneList {...row} key={name} lane={lane} label={name}>
                {keys.map(([key, title]) => (
                  <li key={key}>
                    <kbd>{key}</kbd> {title}
                  </li>
                ))}
              </LaneList>
            ))}
          {tab === 'sound' && (
            <>
              <LaneSwitch
                {...row}
                lane={0}
                label={t('Fahrgeräusche', 'Ride sounds')}
                value={p.sound}
                change={(sound) => ride.updateProfile({ sound })}
              />
              {volume(
                1,
                'bikeVolume',
                t('Rad, Wind', 'Bike, wind'),
                t('Rad und Fahrtwind', 'Bike and wind'),
              )}
              {volume(2, 'ambientVolume', t('Umgebung', 'Surroundings'), t('Umgebung', 'Surroundings'))}
            </>
          )}
        </div>
      </form>
    </dialog>
  )
}
