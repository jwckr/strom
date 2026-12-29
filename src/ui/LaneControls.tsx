import { t } from '../i18n'
import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { along, clamp, lean, mix, type Band, type Size } from './lanes'

/** Pages whose three lanes are the controls themselves. The lanes run straight across the bottom. */
export type Floor = { tops: number[]; thick: number; top: number; base: number; middle: number }
export function floor({ height, u, narrow }: Size, rowHeight = narrow ? 48 : 46): Floor {
  const thick = rowHeight * u
  const pitch = thick + (narrow ? 12 : 16) * u
  const top = height - (narrow ? 20 : 26) * u - 2 * pitch - thick
  return {
    tops: [0, 1, 2].map((lane) => top + lane * pitch),
    thick,
    top,
    base: top + 2 * pitch + thick,
    middle: top + pitch + thick / 2,
  }
}
export const straight = (tops: readonly number[], thick: number, to: number): Band[] =>
  tops.map((top) =>
    along(
      [
        [-80, top + thick / 2],
        [to, top + thick / 2],
      ],
      thick,
    ),
  )
/** Lower lanes start further left, so that all three follow the slant of the mark. */
const shift = ({ middle, tops, thick }: Floor, lane: number) => (middle - tops[lane] - thick / 2) * lean

/** The headline is the choice of the section. Every name keeps its place, the current one is large. */
export function LaneTitle<T extends string>({
  label,
  options,
  value,
  pick,
}: {
  label: string
  options: readonly (readonly [T, string])[]
  value: T
  pick: (id: T) => void
}) {
  return (
    <div className="lane-title" role="group" aria-label={label}>
      {options.map(([id, name]) => (
        <button key={id} type="button" aria-pressed={id === value} onClick={() => pick(id)}>
          {name}
        </button>
      ))}
    </div>
  )
}

const place = (floor: Floor, { u, narrow }: Size, lane: number) =>
  ({
    left: (narrow ? 158 : 250) * u + shift(floor, lane),
    '--lane': floor.thick + 'px',
  }) as CSSProperties

export type Option<T extends string> = {
  id: T
  text?: string
  /** Name for assistive technology, if the short text on the lane is not enough. */
  name?: string
  color?: string
  above?: ReactNode
}
type Row = { lane: number; floor: Floor; size: Size; label: string }

/** Options can be wider than the window. The edges fade where more is hidden. */
function useOptionScroll(width: number, value?: string) {
  const list = useRef<HTMLDivElement & HTMLUListElement>(null)
  const fade = () => {
    const { scrollLeft, scrollWidth, clientWidth } = list.current!
    list.current!.toggleAttribute('data-before', scrollLeft > 2)
    list.current!.toggleAttribute('data-after', scrollLeft + clientWidth < scrollWidth - 2)
  }
  useLayoutEffect(() => {
    const row = list.current!
    const chosen = row.querySelector<HTMLElement>('[aria-pressed="true"], [data-picked]')
    if (chosen) row.scrollLeft = chosen.offsetLeft + chosen.offsetWidth / 2 - row.clientWidth / 2
    fade()
  }, [width, value])
  return { ref: list, onScroll: fade }
}

/** Short facts on a lane, such as the keys of the keyboard. */
export function LaneList({ lane, floor, size, label, children }: Row & { children: ReactNode }) {
  const scroll = useOptionScroll(size.width)
  const style = place(floor, size, lane)
  if (size.narrow) style.left = 150 * size.u
  return (
    <div
      className={'lane-row lane-' + lane}
      role="group"
      aria-label={label}
      style={{ top: floor.tops[lane], height: floor.thick }}
    >
      <b className="lane-name">{label}</b>
      <ul className="lane-options" {...scroll} style={style}>
        {children}
      </ul>
    </div>
  )
}

export function LaneChoice<T extends string>({
  lane,
  floor,
  size,
  label,
  group = label,
  options,
  value,
  pick,
  disabled,
  children,
}: Row & {
  group?: string
  options: readonly Option<T>[]
  value?: T
  pick: (id: T) => void
  disabled?: boolean
  children?: ReactNode
}) {
  const scroll = useOptionScroll(size.width, value)
  return (
    <div
      className={'lane-row lane-' + lane}
      role="group"
      aria-label={group}
      style={{ top: floor.tops[lane], height: floor.thick }}
    >
      <b className="lane-name">{label}</b>
      <div className="lane-options" {...scroll} style={place(floor, size, lane)}>
        {options.map(({ id, text, name, color, above }) => (
          <button
            key={id}
            type="button"
            className={color ? 'tone' : undefined}
            aria-label={name}
            title={name}
            aria-pressed={id === value}
            disabled={disabled}
            style={color ? ({ '--tone': color } as CSSProperties) : undefined}
            onClick={() => pick(id)}
          >
            {above}
            {text && <span>{text}</span>}
          </button>
        ))}
        {children}
      </div>
    </div>
  )
}

/** A value on a scale. The lane is lit up to the value. The input inside takes exact numbers. */
export function LaneScale({
  lane,
  floor,
  size,
  label,
  value,
  min,
  max,
  step = 1,
  marks,
  unit,
  text,
  change,
  disabled,
  children,
}: Row & {
  value: number
  min: number
  max: number
  step?: number
  marks: readonly number[]
  unit: string
  text?: string
  change: (value: number) => void
  disabled?: boolean
  children?: ReactNode
}) {
  const { u, narrow, width } = size
  const from = (narrow ? 300 : 440) * u,
    to = narrow ? width - 48 * u : 1000 * u
  const at = (v: number) => mix(from, to, (clamp(v, min, max) - min) / (max - min))
  const lean = shift(floor, lane)
  const edge = at(Number.isFinite(value) ? value : min)
  // The last mark carries the unit. Marks that would touch their right neighbour stay away.
  const shown: number[] = []
  for (const mark of [...marks].reverse())
    if (!shown.length || at(shown[0]) - at(mark) > (shown.length === 1 ? 66 : 48) * u)
      shown.unshift(mark)
  return (
    <div
      className={'lane-row lane-scale lane-' + lane}
      data-off={disabled || undefined}
      style={{ top: floor.tops[lane], height: floor.thick }}
    >
      <i className="lane-lit" style={{ width: 120 * u + edge + lean }} />
      <b className="lane-name">{label}</b>
      <span className="lane-reading">{children}</span>
      {shown.map((mark, i) => {
        const x = at(mark)
        if (Math.abs(x - edge) < 34 * u) return null
        return (
          <em key={mark} data-lit={x < edge || undefined} style={{ left: x + lean }}>
            {mark}
            {i === shown.length - 1 && ' ' + unit}
          </em>
        )
      })}
      <i className="lane-grip" style={{ left: edge + lean }} />
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={Number.isFinite(value) ? clamp(value, min, max) : min}
        aria-label={text ?? label}
        aria-valuetext={value + ' ' + (unit === '%' ? t('Prozent', 'percent') : unit)}
        disabled={disabled}
        style={{ left: from + lean, width: to - from }}
        onChange={(e) => change(Number(e.target.value))}
      />
    </div>
  )
}

/** A value that is only read, such as the result of a ride. The lane is lit up to `share`. */
export function LaneFact({
  lane,
  floor,
  size,
  label,
  share = 1,
  children,
}: Row & { share?: number; children: ReactNode }) {
  const { u, narrow, width } = size
  const from = (narrow ? 176 : 250) * u,
    to = narrow ? width - 70 * u : 700 * u
  const lean = shift(floor, lane)
  return (
    <div
      className={'lane-row lane-fact lane-' + lane}
      role="group"
      aria-label={label}
      style={{ top: floor.tops[lane], height: floor.thick }}
    >
      <i className="lane-lit" style={{ width: 120 * u + mix(from, to, clamp(share, 0, 1)) + lean }} />
      <b className="lane-name">{label}</b>
      <span className="lane-reading" data-lit={share > 0.6 || undefined} style={{ left: from + 24 * u }}>
        {children}
      </span>
    </div>
  )
}

export function LaneSwitch({
  lane,
  floor,
  size,
  label,
  value,
  change,
}: Row & { value: boolean; change: (on: boolean) => void }) {
  const { u, narrow } = size
  const at = (narrow ? 300 : 440) * u + shift(floor, lane)
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={value}
      className={'lane-row lane-switch lane-' + lane}
      style={{ top: floor.tops[lane], height: floor.thick }}
      onClick={() => change(!value)}
    >
      <i className="lane-lit" style={{ width: value ? 120 * u + at + 120 * u : 0 }} />
      <b className="lane-name">{label}</b>
      <i className="lane-grip" style={{ left: value ? at + 120 * u : at }} />
      <span className="lane-state" style={{ left: value ? at + 44 * u : at + 44 * u }}>
        {value ? 'An' : t('Aus', 'Off')}
      </span>
    </button>
  )
}
