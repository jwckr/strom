import { t } from '../i18n'
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react'
import type { RiderStyle } from '../rider'
import { callSign, printDraft, raceNumber } from '../rider/club'
import type { Workout } from '../training/session'
import { standardBike } from '../training/profile'
import type { Panel } from './Hud'
import { IconButton } from './shared'
import {
  ArrowCounterClockwise,
  TShirt,
  Pause,
  Play,
  Drop,
  MapPin,
  Minus,
  Plus,
  SpinnerGap,
  WarningCircle,
} from './icons'
import {
  clubDesign,
  createFittingTour,
  focusAt,
  jerseys,
  opening,
  sameOutfit,
  type Kit,
  type TryOn,
} from './fitting'
import type { LoadState } from './Scene'
import type { Stage } from './stage'
import type { Spot } from './Studio'
import { studioLayout } from './studioLayout'
import { fittingStudio } from './studioKeeper'
import { MenuBar } from './MenuBar'
import { LaneChoice, LaneTitle, floor, straight } from './LaneControls'
import { useLanePage, useLaneShape } from './lanePage'
import './data-page.css'
import './lane-page.css'
import './fitting.css'

const tones = [
  ['#f5efdf', t('Elfenbein', 'Ivory')],
  ['#ff4824', t('Zinnober', 'Vermilion')],
  ['#ce153c', t('Karminrot', 'Carmine')],
  ['#e9acc4', t('Rosé', 'Rosé')],
  ['#d3f85c', t('Limette', 'Lime')],
  ['#60c7b9', t('Mint', 'Mint')],
  ['#488ee0', t('Azur', 'Azure')],
  ['#52579c', 'Indigo'],
  ['#292d39', t('Anthrazit', 'Anthracite')],
  ['#15161b', t('Schwarz', 'Black')],
] as const
const skinTones = [
  ['#f4d0b1', '1'],
  ['#e6ac81', '2'],
  ['#bd7855', '3'],
  ['#946044', '4'],
  ['#694132', '5'],
  ['#422b24', '6'],
] as const
// The German names are the keys of the tabs.
const tabs = [
  ['Trikots', t('Trikot', 'Jersey')],
  ['Outfit', t('Outfit', 'Outfit')],
  ['Figur', t('Figur', 'Rider')],
  ['Rad', t('Rad', 'Bike')],
] as const
type Tab = (typeof tabs)[number][0]
/** What a click on the rider opens. */
const spots: Record<Spot, readonly [string, Tab, (Part | Trim)?]> = {
  jersey: [t('Trikot', 'Jersey'), 'Trikots'],
  bib: [t('Radhose', 'Bib shorts'), 'Outfit', 'bib'],
  socks: [t('Socken', 'Socks'), 'Outfit', 'socks'],
  shoes: [t('Radschuhe', 'Shoes'), 'Outfit', 'shoes'],
  gloves: [t('Handschuhe', 'Gloves'), 'Outfit', 'gloves'],
  helmet: [t('Helm', 'Helmet'), 'Outfit'],
  figure: [t('Figur', 'Rider'), 'Figur'],
  bike: [t('Rad', 'Bike'), 'Rad', 'bike'],
  tape: [t('Lenkerband', 'Bar tape'), 'Rad', 'tape'],
  bottle: [t('Flaschen', 'Bottles'), 'Rad', 'bottle'],
}
const outfits: Record<Kit, Partial<RiderStyle>> = {
  solid: { bib: '#1e202b', socks: '#f5efdf', shoes: '#f5efdf', gloves: '#20232e', helmet: '#1c2028' },
  rhein: { bib: '#261925', socks: '#f8f2e7', shoes: '#fcfbf7', gloves: '#9e0c30', helmet: '#faf6ef' },
  leader: { bib: '#1c1c22', socks: '#18191f', shoes: '#f6c724', gloves: '#191a20', helmet: '#ffcc23' },
  tide: { bib: '#122141', socks: '#60c7b9', shoes: '#edf8fd', gloves: '#122141', helmet: '#122141' },
  alpine: { bib: '#4c2827', socks: '#f5efdf', shoes: '#452b29', gloves: '#954537', helmet: '#f5efdf' },
  violet: { bib: '#2a1c42', socks: '#d3c5fc', shoes: '#f8f2ff', gloves: '#2a1c42', helmet: '#c0b3e4' },
  club: { bib: '#191d26', shoes: '#f5efdf', gloves: '#191d26', helmet: '#f5efdf' },
}

const clothes = [
  ['bib', t('Radhose', 'Bib shorts'), '#292d39'],
  ['gloves', t('Handschuhe', 'Gloves'), '#20232e'],
  ['socks', t('Socken', 'Socks'), '#f2f1e9'],
  ['shoes', t('Radschuhe', 'Shoes'), '#f2f1e9'],
] as const
const trims = [
  ['bike', t('Rahmen', 'Frame'), '#f5efdf'],
  ['tape', t('Lenkerband', 'Bar tape'), '#23252b'],
  ['bottle', t('Flaschen', 'Bottles'), '#e7e6df'],
] as const
type Part = (typeof clothes)[number][0]
type Trim = (typeof trims)[number][0]
const standardColors: Record<string, string> = {
  '#20232e': t('Graphit', 'Graphite'),
  '#1c2028': t('Graphit', 'Graphite'),
  '#23252b': t('Graphit', 'Graphite'),
  '#f2f1e9': t('Wollweiß', 'Wool white'),
  '#e7e6df': t('Kiesel', 'Pebble'),
}
const short: Partial<Record<Kit, string>> = { rhein: 'Düsseldorf', leader: t('Gelb', 'Yellow') }
const people = [
  { id: 'woman', text: t('Fahrerin', 'Female rider') },
  { id: 'man', text: t('Fahrer', 'Male rider') },
] as const
const builds = [
  { id: 'slim', text: t('Schmal', 'Slim'), summary: t('Schmale Statur', 'Slim build') },
  { id: 'regular', text: t('Mittel', 'Medium'), summary: t('Mittlere Statur', 'Medium build') },
  { id: 'strong', text: t('Kräftig', 'Broad'), summary: t('Kräftige Statur', 'Broad build') },
] as const
const wheels = [
  { id: 'aero', text: 'Aero' },
  { id: 'classic', text: t('Klassisch', 'Classic') },
] as const
/** The camera moves round the rider. In front of the real course only a part of the circle is free. */
const views = {
  studio: {
    reach: Math.PI,
    marks: [
      ['Front', -Math.PI],
      [t('Seite', 'Side'), -Math.PI / 2],
      [t('Rücken', 'Back'), 0],
      [t('Rechts', 'Right'), Math.PI / 2],
    ],
  },
  track: {
    reach: 0.46,
    marks: [
      [t('Rechts', 'Right'), -0.44],
      [t('Rücken', 'Back'), 0],
      [t('Links', 'Left'), 0.44],
    ],
  },
} as const
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle))
const toneName = (hex: string, skin = false) => {
  const known = (skin ? skinTones : tones).find(([color]) => color === hex)
  return known
    ? (skin ? t('Hautton ', 'Skin tone ') : '') + known[1]
    : (standardColors[hex] ?? t('Eigene Farbe', 'Own colour'))
}

type Props = {
  ride: Workout
  close: () => void
  open?: (panel: Panel) => void
  road: 'studio' | LoadState
  tryOn: (draft: TryOn | null) => void
}
export function Wardrobe({ ride, close, open, road, tryOn }: Props) {
  const { page, canvas: lanes, painter, size } = useLanePage()
  const { u, width, narrow } = size
  const ground = useMemo(() => floor(size), [size])
  const {
    stacked,
    compact,
    textOnly,
    hanger,
    copy,
    controlsBottom,
    frame: slot,
  } = useMemo(() => studioLayout(size, ground.top), [size, ground.top])
  const bands = useMemo(() => straight(ground.tops, ground.thick, width + 80), [ground, width])
  const dark = useMemo(() => ({ from: -9e4, to: -9e4, base: ground.base }), [ground])
  useLaneShape(painter, size, bands, dark)

  const host = useRef<HTMLDivElement>(null)
  const [viewer, setViewer] = useState<Stage>()
  const [tour] = useState(() => createFittingTour(ride.motion.distanceM))
  const [style, set] = useState(ride.profile.rider)
  const latest = useRef(style)
  const [error, setError] = useState(false)
  const [paused, pause] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  const outside = road === 'ready'
  const [tab, choose] = useState<Tab>('Trikots')
  const [part, setPart] = useState<Part>('bib')
  const [frame, setFrame] = useState<Trim>('bike')
  const [zoom, setZoom] = useState(() => opening(style).zoom)
  const [angle, setAngle] = useState(() => opening(style).angle)
  const drag = useRef<{
    id: number
    x: number
    y: number
    last: number
    moved: boolean
  } | null>(null)
  // The part under the pointer. A click opens it, dragging turns the rider.
  const [aimed, aim] = useState<{ spot: Spot; x: number; y: number }>()
  const lookedAt = useRef(0)
  /** The answer of the studio may come after the pointer has gone on. */
  const glance = useRef<object | null>(null)
  const lookAway = () => {
    glance.current = null
    aim(undefined)
  }

  const kit = style.kit ?? 'solid'
  const editingPrint = kit === 'club' && tab === 'Trikots'
  const club = clubDesign(style)
  const patch = (delta: Partial<RiderStyle>) => set((prev) => ({ ...prev, ...delta }))
  const pickKit = (next: Kit) => {
    if (kit === next) return
    patch(next === 'club' ? { kit: next, ...club } : { kit: next })
    if (kit === 'club' || next === 'club') setZoom(next === 'club' ? 1.5 : 1)
  }

  const { reach, marks } = views[outside ? 'track' : 'studio']
  const turnTo = (next: number) =>
    setAngle(outside ? Math.max(-reach, Math.min(reach, next)) : wrap(next))
  const scale = (delta: number) => setZoom((z) => Math.max(1, Math.min(1.75, z + delta)))
  // Before the first frame, so that a studio from an earlier visit is part of it.
  useLayoutEffect(() => {
    const leave = fittingStudio.enter(
      () => latest.current,
      (stage) => {
        stage.enter(host.current!)
        setViewer(stage)
      },
      () => setError(true),
      () => {
        setViewer(undefined)
        aim(undefined)
      },
    )
    return () => leave(ride.profile.rider)
  }, [ride])
  // A return within the debounce interval can cancel the last change from the road.
  const wasOutside = useRef(outside)
  useLayoutEffect(() => {
    if (wasOutside.current && !outside) viewer?.style(style)
    wasOutside.current = outside
  }, [outside, viewer, style])
  useEffect(() => {
    latest.current = style
    const id = window.setTimeout(
      () => {
        if (road === 'loading' || outside) tryOn({ style, tour })
        viewer?.style(style)
      },
      editingPrint ? 145 : 48,
    )
    return () => window.clearTimeout(id)
  }, [style, viewer, road, outside, tryOn, tour, editingPrint])
  useEffect(() => {
    if (outside) tour.angle = angle
    else viewer?.look({ angle })
  }, [viewer, tour, outside, angle])
  useEffect(() => {
    const low = tab === 'Rad' || (tab === 'Outfit' && (part === 'shoes' || part === 'socks'))
    const focus = focusAt(zoom, low)
    viewer?.look({ playing: !paused, visible: !outside, zoom, focus })
    tour.playing = !paused
    tour.zoom = zoom * (stacked ? 1 : 0.95)
    tour.focus = focus - (stacked ? 0.6 / zoom : 0.09)
  }, [viewer, tour, outside, paused, zoom, tab, part, stacked])
  useLayoutEffect(() => {
    viewer?.look({ place: slot })
    tour.width = 2 * slot.x
  }, [viewer, tour, slot])
  useEffect(() => {
    if (outside) setAngle(editingPrint ? 0 : tab === 'Trikots' ? 0.33 : tab === 'Figur' ? 0.45 : -0.45)
    else if (tab === 'Trikots') setAngle(opening(latest.current).angle)
    else if (tab === 'Rad') setAngle(-Math.PI / 2)
    else if (tab === 'Outfit') setAngle(part === 'gloves' ? -1.98 : -1.3)
    else setAngle(-2.28)
  }, [tab, part, outside, editingPrint])

  const gallery = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!viewer) return
    if (tab !== 'Trikots' || !gallery.current) return viewer.photos([])
    const pictures = gallery.current.querySelectorAll<HTMLCanvasElement>('canvas[data-kit]')
    const missing = viewer.pictures(jerseys.map(([kit], i) => ({ kit, canvas: pictures[i], style })))
    const timer = window.setTimeout(() => viewer.photos(missing), kit === 'club' ? 155 : 50)
    return () => window.clearTimeout(timer)
  }, [viewer, style, kit, tab])

  const pickTab = (name: Tab) => {
    choose(name)
    setZoom(name === 'Figur' || (name === 'Trikots' && kit === 'club') ? 1.5 : 1)
  }
  const pickPart = (id: Part | Trim) => {
    if (id === 'bike' || id === 'tape' || id === 'bottle') setFrame(id)
    else setPart(id)
    setZoom(id === 'shoes' || id === 'socks' ? 1.5 : id === 'gloves' ? 1.25 : 1)
  }
  const openSpot = (spot: Spot) => {
    const [, next, piece] = spots[spot]
    lookAway()
    pickTab(next)
    if (piece) pickPart(piece)
  }
  const equipment = tab === 'Outfit' ? part : frame
  const items = tab === 'Outfit' ? clothes : trims
  const [, itemName, itemBase] = items.find(([k]) => k === equipment)!
  const changed = !sameOutfit(style, ride.profile.rider)
  function apply() {
    ride.updateProfile({ rider: style })
    close()
  }

  const row = { floor: ground, size }
  const palette = (
    lane: number,
    label: string,
    title: string,
    value: string,
    edit: (hex: string) => void,
    skin = false,
  ) => {
    const options = skin ? skinTones : tones
    const known = options.some(([hex]) => hex === value)
    return (
      <LaneChoice
        {...row}
        key={title}
        lane={lane}
        label={label}
        group={title}
        options={options.map(([hex, name]) => ({
          id: hex as string,
          color: hex,
          name: title + ' ' + name,
        }))}
        value={value}
        pick={edit}
      >
        <label
          className="tone free"
          data-picked={!known || undefined}
          title={t('Eigene Farbe', 'Own colour')}
          style={{ '--tone': value } as CSSProperties}
        >
          <input
            type="color"
            aria-label={title + t(' frei wählen', ': choose freely')}
            value={value}
            onChange={(e) => edit(e.target.value)}
          />
        </label>
      </LaneChoice>
    )
  }
  // A second finger ends its own capture. It must not end the turn of the first one.
  const drop = (e: PointerEvent) => {
    if (drag.current?.id === e.pointerId) drag.current = null
  }
  const kitInfo = jerseys.find(([id]) => id === kit)!
  const [title, note] =
    tab === 'Trikots'
      ? [kitInfo[1], kit === 'solid' ? toneName(style.jersey) : kit === 'club' ? '' : kitInfo[2]]
      : tab === 'Figur'
        ? [
            people.find(({ id }) => id === (style.athlete ?? 'man'))!.text,
            '· ' +
              builds.find(({ id }) => id === style.build)!.summary +
              ' · ' +
              toneName(style.skin, true),
          ]
        : [
            itemName,
            toneName(style[equipment] ?? itemBase) +
              (tab === 'Rad'
                ? t(', Laufräder ', ', wheels ') +
                  (style.wheels === 'aero' ? 'Aero' : t('Klassisch', 'Classic'))
                : ''),
          ]

  return (
    <dialog
      ref={page}
      className={'data-page lane-page fitting' + (outside ? ' on-course' : '')}
      aria-label={t('Umkleide', 'Kit room')}
      data-narrow={narrow || undefined}
      data-compact={compact || undefined}
      data-short={textOnly || undefined}
      style={
        {
          '--u': u + 'px',
          '--kit-top': ground.top + 'px',
          '--hanger': hanger + 'px',
          '--stage-x': slot.x + 'px',
          '--stage-y': slot.y + 'px',
          '--stage-span': Math.min(slot.height, slot.width) + 'px',
        } as CSSProperties
      }
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
    >
      <div
        className="fit-photo"
        data-track={outside}
        aria-description={
          outside
            ? t('Zum Drehen ziehen', 'Drag to rotate')
            : t('Zum Drehen ziehen, zum Auswählen anklicken', 'Drag to rotate, click to select')
        }
        aria-label={
          outside
            ? t('Vorschau auf der Strecke', 'Preview on the route')
            : t('3D-Modell drehen', 'Turn the 3D model')
        }
        tabIndex={0}
        data-aimed={(aimed && !outside) || undefined}
        onPointerDown={(e) => {
          if (e.button || !e.isPrimary) return
          drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, last: e.clientX, moved: false }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          const held = drag.current
          if (held) {
            if (held.id !== e.pointerId) return
            if (!held.moved && Math.hypot(e.clientX - held.x, e.clientY - held.y) > 5) {
              held.moved = true
              lookAway()
            }
            turnTo(angle + (e.clientX - held.last) * (outside ? 0.005 : 0.012))
            held.last = e.clientX
          } else if (!outside && e.pointerType === 'mouse' && e.timeStamp - lookedAt.current > 70) {
            lookedAt.current = e.timeStamp
            // One question at a time. The next movement asks again.
            if (!viewer || glance.current) return
            const { clientX: x, clientY: y } = e
            const mine = (glance.current = {})
            void viewer.pick(x, y).then((spot) => {
              if (glance.current !== mine) return
              glance.current = null
              aim(spot && { spot, x, y })
            })
          }
        }}
        onPointerUp={(e) => {
          const held = drag.current
          if (held?.id !== e.pointerId) return
          drag.current = null
          if (outside || held.moved) return
          void viewer?.pick(e.clientX, e.clientY).then((spot) => spot && openSpot(spot))
        }}
        onPointerCancel={drop}
        onPointerLeave={lookAway}
        onLostPointerCapture={drop}
        onWheel={(e) => scale(-Math.sign(e.deltaY) * 0.05)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') turnTo(angle + 0.21)
          else if (e.key === 'ArrowLeft') turnTo(angle - 0.21)
          else if (e.key === '+') scale(0.25)
          else if (e.key === '-') scale(-0.25)
          else return
          e.preventDefault()
        }}
      >
        <div className="fit-stage" ref={host} />
        {error && !outside && (
          <p>{t('Die Studiovorschau benötigt WebGL 2.', 'The studio preview needs WebGL 2.')}</p>
        )}
      </div>
      {aimed && !outside && (
        <span className="fit-aim" aria-hidden="true" style={{ left: aimed.x, top: aimed.y }}>
          <b>{spots[aimed.spot][0]}</b>
        </span>
      )}
      <div className="lane-veil" aria-hidden="true" />
      <canvas ref={lanes} className="data-lanes" aria-hidden="true" />
      <MenuBar
        page="wardrobe"
        open={open}
        home={close}
        logoLabel={open ? undefined : t('Strom, zurück zur Fahrt', 'Strom, back to the ride')}
      />
      <div
        className="fit-view"
        role="group"
        aria-label={t('Perspektive', 'Perspective')}
        style={stacked ? { bottom: controlsBottom } : undefined}
      >
        <div className="fit-turn">
          <input
            type="range"
            aria-label={t('Drehen', 'Turn')}
            aria-valuetext={Math.round((angle * 180) / Math.PI) + t(' Grad', ' degrees')}
            min={-reach}
            max={reach}
            step={0.01}
            value={angle}
            onChange={(e) => turnTo(Math.max(-reach + 0.001, Math.min(reach - 0.001, +e.target.value)))}
          />
          <i style={{ left: 50 + (angle / reach) * 50 + '%' }} />
          {marks.map(([name, at]) => (
            <button
              key={name}
              type="button"
              style={{ left: 50 + (at / reach) * 50 + '%' }}
              onClick={() => turnTo(at + (at === -Math.PI ? 0.001 : 0))}
            >
              {name}
            </button>
          ))}
        </div>
        <IconButton
          label={t('Verkleinern', 'Zoom out')}
          disabled={zoom === 1}
          onClick={() => scale(-0.25)}
        >
          <Minus />
        </IconButton>
        <IconButton
          label={t('Vergrößern', 'Zoom in')}
          disabled={zoom >= 1.75}
          onClick={() => scale(0.25)}
        >
          <Plus />
        </IconButton>
        <IconButton
          label={t('Trinken ansehen', 'Watch drinking')}
          disabled={!outside && !viewer}
          onClick={() => {
            pause(false)
            setAngle(outside ? -0.46 : -1.39)
            if (outside) tour.drink()
            else viewer?.drink()
          }}
        >
          <Drop weight="bold" />
        </IconButton>
        <IconButton
          label={
            paused
              ? t('Animation starten', 'Start animation')
              : t('Animation pausieren', 'Pause animation')
          }
          onClick={() => pause(!paused)}
        >
          {paused ? <Play weight="fill" /> : <Pause weight="fill" />}
        </IconButton>
        <button
          type="button"
          className="fit-place"
          aria-label={
            road === 'studio'
              ? t('Auf der Strecke', 'On the route')
              : road === 'loading'
                ? t('Streckenvorschau abbrechen', 'Cancel route preview')
                : 'Studio'
          }
          onClick={() => tryOn(road === 'studio' ? { style, tour } : null)}
        >
          {road === 'loading' ? (
            <SpinnerGap className="spin" />
          ) : road === 'fallback' ? (
            <WarningCircle />
          ) : (
            <MapPin weight="fill" />
          )}
          <span>
            {road === 'studio'
              ? t('Auf der Strecke ansehen', 'See it on the route')
              : road === 'loading'
                ? t('Laden abbrechen', 'Cancel loading')
                : t('Zurück ins Studio', 'Back to the studio')}
          </span>
        </button>
      </div>
      {road === 'fallback' && (
        <p className="fit-road-status" role="status">
          {t(
            'Die Streckenvorschau ist gerade nicht verfügbar.',
            'The route preview is not available right now.',
          )}
        </p>
      )}
      <div className="lane-copy steady" style={copy}>
        <LaneTitle label={t('Ausrüstung', 'Kit')} options={tabs} value={tab} pick={pickTab} />
        {!editingPrint && (
          <p className="lane-note" aria-live="polite">
            <b>{title}</b> {note}
          </p>
        )}
        {editingPrint && (
          <div className="lane-fields">
            <label>
              {t('Schriftzug', 'Lettering')}
              <input
                type="text"
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="characters"
                aria-label={t('Schriftzug', 'Lettering')}
                placeholder={t('Dein Team', 'Your team')}
                size={11}
                value={club.callsign}
                onFocus={(event) => event.target.select()}
                onChange={(event) => patch({ callsign: printDraft(event.target.value) })}
                onBlur={() => patch({ callsign: callSign(club.callsign) })}
              />
            </label>
            <label>
              {t('Nummer', 'Number')}
              <input
                type="text"
                inputMode="numeric"
                autoComplete="off"
                aria-label={t('Rückennummer', 'Race number')}
                placeholder="Nr."
                size={4}
                value={club.raceNumber}
                onFocus={(event) => event.target.select()}
                onChange={(event) => patch({ raceNumber: raceNumber(event.target.value) })}
              />
            </label>
          </div>
        )}
        <div className="lane-actions">
          <button type="button" className="lane-button" onClick={apply}>
            {changed ? t('Anziehen', 'Put on') : t('Fertig', 'Done')}
          </button>
          {tab === 'Trikots' && (
            <button
              type="button"
              aria-label={t('Passendes Outfit anziehen', 'Put on matching outfit')}
              title={t('Passendes Outfit anziehen', 'Put on matching outfit')}
              onClick={() => {
                patch(kit === 'club' ? { ...outfits.club, socks: style.trimColor } : outfits[kit])
                pickTab('Outfit')
              }}
            >
              {width < (stacked ? 375 : 620) ? (
                <TShirt size={19} aria-hidden />
              ) : (
                t('Passendes Outfit', 'Matching outfit')
              )}
            </button>
          )}
          <button
            type="button"
            aria-label={t('Ausrüstung zurücksetzen', 'Reset kit')}
            title={t('Ausrüstung zurücksetzen', 'Reset kit')}
            onClick={() => {
              set({ ...standardBike, athlete: style.athlete, build: style.build, skin: style.skin })
              if (editingPrint) setZoom(1)
            }}
          >
            {width < (stacked ? 530 : 830) ? (
              <ArrowCounterClockwise size={19} aria-hidden />
            ) : (
              t('Zurücksetzen', 'Reset')
            )}
          </button>
        </div>
      </div>
      <div className="lane-rows" ref={gallery} key={tab}>
        {tab === 'Trikots' && (
          <>
            <LaneChoice
              {...row}
              lane={0}
              label={t('Trikot', 'Jersey')}
              options={jerseys.map(([id, name]) => ({
                id,
                text: short[id] ?? name,
                name,
                above: <canvas data-kit={id} width={336} height={280} aria-hidden="true" />,
              }))}
              value={kit}
              pick={pickKit}
            />
            {kit === 'solid' &&
              palette(
                1,
                t('Farbe', 'Colour'),
                t('Trikotfarbe', 'Jersey colour'),
                style.jersey,
                (jersey) => patch({ jersey }),
              )}
            {kit === 'club' && (
              <>
                {palette(
                  1,
                  t('Farbe', 'Colour'),
                  t('Trikotfarbe', 'Jersey colour'),
                  club.clubColor,
                  (clubColor) => patch({ clubColor }),
                )}
                {palette(
                  2,
                  t('Akzent', 'Accent'),
                  t('Akzentfarbe', 'Accent colour'),
                  club.trimColor,
                  (trimColor) => patch({ trimColor }),
                )}
              </>
            )}
            {kit !== 'club' && (
              <>
                {kit !== 'solid' && (
                  <LaneChoice
                    {...row}
                    lane={1}
                    label={t('Farbe', 'Colour')}
                    options={[{ id: 'solid', text: t('Farbe selbst wählen', 'Choose your own colour') }]}
                    pick={pickKit}
                  />
                )}
                <LaneChoice
                  {...row}
                  lane={2}
                  label={t('Aufdruck', 'Print')}
                  options={[{ id: 'club', text: t('Selbst gestalten', 'Design your own') }]}
                  pick={pickKit}
                />
              </>
            )}
          </>
        )}
        {(tab === 'Outfit' || tab === 'Rad') && (
          <>
            <LaneChoice<Part | Trim>
              {...row}
              lane={0}
              label={t('Teil', 'Part')}
              options={items.map(([id, text]) => ({ id, text }))}
              value={equipment}
              pick={pickPart}
            />
            {palette(
              1,
              t('Farbe', 'Colour'),
              equipment === 'bike' ? t('Rahmenfarbe', 'Frame colour') : itemName,
              style[equipment] ?? itemBase,
              (hex) => patch({ [equipment]: hex }),
            )}
            {tab === 'Outfit' ? (
              palette(2, t('Helm', 'Helmet'), t('Helm', 'Helmet'), style.helmet, (helmet) =>
                patch({ helmet }),
              )
            ) : (
              <LaneChoice
                {...row}
                lane={2}
                label={t('Laufräder', 'Wheels')}
                options={wheels}
                value={style.wheels}
                pick={(wheels) => patch({ wheels })}
              />
            )}
          </>
        )}
        {tab === 'Figur' && (
          <>
            <LaneChoice
              {...row}
              lane={0}
              label="Person"
              options={people}
              value={style.athlete ?? 'man'}
              pick={(athlete) => patch({ athlete })}
            />
            <LaneChoice
              {...row}
              lane={1}
              label={t('Statur', 'Build')}
              options={builds}
              value={style.build}
              pick={(build) => patch({ build })}
            />
            {palette(
              2,
              t('Hautton', 'Skin tone'),
              t('Hautton', 'Skin tone'),
              style.skin,
              (skin) => patch({ skin }),
              true,
            )}
          </>
        )}
      </div>
    </dialog>
  )
}
