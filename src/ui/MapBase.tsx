import { memo, useMemo } from 'react'
import { useCartography } from './mapData'
import type { Circuit } from '../world/course'

/** Tile boundaries are independent of rider motion so drawing a new fix only pans the existing map. */
export default memo(function MapBase({
  x,
  z,
  span,
  scale,
  overview,
  atlas,
}: {
  atlas: Circuit['atlas']
  x: number
  z: number
  span: number
  scale: number
  overview: boolean
}) {
  const cartography = useCartography(atlas)
  const data = useMemo(
    () => cartography(x - span, z - span, x + span, z + span, overview ? 'overview' : 'near'),
    [cartography, x, z, span, overview],
  )
  return (
    <>
      <g fillRule="evenodd" stroke="none">
        <path d={data.urban} fill="#303941" />
        <path d={data.parks} fill="#204036" />
        <path d={data.woods} fill="#15372f" />
        <path d={data.water} fill="#245e76" />
      </g>
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path d={data.local} stroke="#48525a" strokeWidth={scale * 0.66} />
        <path
          d={data.rail}
          stroke="#68727b"
          strokeOpacity=".44"
          strokeDasharray={scale * 2 + ' ' + scale * 1.6}
          strokeWidth={scale * 0.72}
        />
        <path d={data.minor} stroke="#566069" strokeWidth={scale * 1.06} />
        <path d={data.major} stroke="#687381" strokeWidth={scale * 1.62} />
      </g>
    </>
  )
})
