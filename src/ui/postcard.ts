import type { Profile } from '../training/profile'
import { circuits, type RouteId } from '../world/course'

type Light = Profile['light']
const palettes = {
  day: ['#176297', '#7bc1db', '#ffe7b0', '#709c9c', '#296373', '#103444'],
  sunset: ['#413869', '#d17878', '#ffc47c', '#ac6461', '#574061', '#241e3c'],
  dusk: ['#0f1b3d', '#445285', '#e19587', '#55466a', '#242c51', '#101b35'],
}

const mast = (x: number) => `<path d="M${x} 525l8-239h4l8 239z"/>`
const bank = '<path d="M0 520q180-17 320-12t260-5t360 4t300-6t360 7v40H0Z"/>'
const tower = `<path transform="translate(1088 514)"
  d="M-23 0Q-7-105-9-214l-10-12-24-42h8v-6h19v-12h11v-45h3v-56h4v56h3v45h11v12h19v6h8l-24 42-10 12Q7-105 23 0Z"/>
  <path d="M1052 254h72l-3 5h-66Z" fill="#ffdfae" opacity=".8"/>`
const bridge = `<path d="M0 449Q670 431 1600 422v10Q670 439 0 471Z"/>
  ${mast(823)}${mast(1392)}
  <path d="M560 437L833 289l271 142M556 437l277-110 273 104M1125 430l277-141 262 134M1122 430l280-103 268 96" fill="none" stroke="currentColor" stroke-width="4"/>`
const trees = Array.from({ length: 124 }, (_, i) => {
  const h = Math.round(18 + (1 + Math.cos(i * 3.7)) * 27 + (1 + Math.sin(i * 0.1)) * 23)
  return `M${13 * i - 16} 540l16-${h} 16 ${h}z`
}).join('')
const landmarks: Record<RouteId, string> = {
  city: tower + '<path d="M0 497l816-9v25H0ZM836 519v-66h22l22-71 22 71h18v66Z"/>',
  north: bridge,
  long: '<path d="M990 511v-77h12l22-117 21 117h9v16l50-20 62 32v49ZM1140 510v-38l80-52 57 42v51Z"/><path d="M888 570l28 28h242l39-31-66 7-14-31h-70v25Z"/>',
  grafenberg: `<path d="${trees}"/><path fill="#fffced" transform="translate(1100 328) rotate(-17)" d="M-190-6L-184-2 -10 3Q-3-9 5-2L10 3 181-3 186-8 184 2 9 13 3 20 1 43 23 45 21 49 -20 49 -22 45 -3 43 -5 19 -11 13 -188 1Z"/>`,
  seentour: `<path d="${trees}"/><path d="M985 558q100 10 201-2l-32 31h-146ZM1089 546V321l-91 225Z"/><path fill="#fff1cd" d="M1098 360q51 65 64 180h-64Z"/><path opacity=".36" d="M1002 598h174l-39 6h-112Zm26 19h104l-75 7Z"/>`,
  havel: `<path d="${trees}"/><path d="M1030 486v-96h-10v-56l8-8 39-77 38 77 9 8v56h-11v96Z"/><path fill="#ffeabc" d="M1042 381v-26q6-14 12 0v26Zm37 0v-26q6-14 12 0v26Z"/>`,
  haxterberg:
    '<path fill="#fffbed" transform="translate(1080 290) rotate(-13)" d="M-165 0L-8 5Q-4-3 4 2L8 5L165 0L162 4L6 13L3 15L2 29L22 30V33H-22V30L-2 29L-3 15L-6 13L-162 4Z"/>',
}

const cache = new Map<string, string>()
/** A small vector view for a checkout with no optional media. The ridge follows
 * the actual elevation profile, scaled to the height of the illustration. */
export function postcard(id: RouteId, light: Light) {
  const key = id + light
  const cached = cache.get(key)
  if (cached) return cached
  const [sky, air, sun, far, mid, ink] = palettes[light]
  const course = circuits[id]
  const heights = Array.from({ length: 241 }, (_, i) => course.position((course.length * i) / 240).y)
  const low = Math.min(...heights)
  const scale = Math.min(4, 195 / Math.max(1, Math.max(...heights) - low))
  const ridge = heights
    .map((y, i) => Math.round((i * 1600) / 240) + ' ' + Math.round(494 - (y - low) * scale))
    .join(' ')
  const hills = id === 'haxterberg' || id === 'grafenberg'
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900">
    <defs>
      <linearGradient id="sky" x2="0" y2="1"><stop stop-color="${sky}"/><stop offset=".35" stop-color="${air}"/><stop offset=".57" stop-color="${sun}"/><stop offset=".87" stop-color="${mid}"/></linearGradient>
      <radialGradient id="halo"><stop stop-color="#fff5c3" stop-opacity=".85"/><stop offset="1" stop-color="#fff5c3" stop-opacity="0"/></radialGradient>
    </defs>
    <path fill="url(#sky)" d="M0 0H1600V900H0Z"/>
    <circle cx="973" cy="401" r="345" fill="url(#halo)"/>
    <circle cx="973" cy="401" r="84" fill="#fff9dc"/>
    <path fill="#fff" opacity=".24" d="M0 260l630 23-630 4ZM830 203l770-39v12Zm-66 199l830-45v19Z"/>
    <path fill="${far}" d="M${ridge}V${hills ? 900 : 517}H0Z"/>
    <g fill="${mid}" color="${mid}">
      ${hills ? '<path d="M0 520Q360 410 820 570T1600 454V900H0Z"/>' : bank}
      ${landmarks[id]}
    </g>
    ${hills ? '' : '<path fill="#fffadf" opacity=".6" d="M891 568l216-6-44 6ZM812 595l257-9-20 9Zm172 24 179-4-65 4Z"/>'}
    <path fill="${ink}" d="M0 514Q225 505 688 696T1600 617V900H0Z"/>
    <path fill="none" stroke="${sun}" stroke-width="3" opacity=".5" d="M0 553Q240 540 680 723T1600 647"/>
  </svg>`
  const uri = 'data:image/svg+xml,' + encodeURIComponent(svg)
  cache.set(key, uri)
  return uri
}
