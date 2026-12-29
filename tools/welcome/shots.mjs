// The quiet film behind the welcome page, rendered with tools/film/render.mjs. See README.md.
// eye and look are [metres ahead of the rider, metres to the right, metres up].
export const SECONDS = 5.2
/** Overlap of two shots. src/ui/welcomeFilm.ts counts with the same numbers. */
export const FADE = 0.7

const rider = {
  athlete: 'woman',
  kit: 'club',
  jersey: '#14201d',
  clubColor: '#c3fc50',
  trimColor: '#c3fc50',
  callsign: 'STROM',
  raceNumber: '26',
  helmet: '#c3fc50',
  bike: '#101514',
  tape: '#c3fc50',
  socks: '#c3fc50',
}
const radians = Math.PI / 180
/** Turns the camera so that the rider stands `side` degrees right of the middle. The left part of
 * the picture belongs to the mark, the map and the buttons. */
function beside(eye, side, up, fov) {
  const angle = Math.atan2(-eye[1], -eye[0]) - side * radians
  return { eye, look: [eye[0] + 18 * Math.cos(angle), eye[1] + 18 * Math.sin(angle), up], fov }
}
const pose = (eye, look, fov) => ({ eye, look, fov })
const shot = (id, route, light, from, a, b, more = {}) => ({
  id,
  route,
  light,
  from,
  seconds: SECONDS,
  speed: 7.5,
  rider,
  samples: 10,
  shake: 0.008,
  keys: [
    { t: 0, ...a },
    { t: SECONDS, ...b },
  ],
  ...more,
})

export const shots = [
  shot(
    'altstadt',
    'city',
    'day',
    9064,
    pose([-30, 1, 22], [40, 2, 2], 44),
    pose([-28, 14, 12], [40, 4, 3], 44),
  ),
  shot(
    'hafen',
    'city',
    'day',
    1574,
    beside([-6.6, -1.4, 2.3], 13, 3, 48),
    beside([-5.4, 0.8, 1.6], 14, 3.5, 48),
    {
      aperture: 0.008,
      focus: 'rider',
    },
  ),
  shot(
    'heuss',
    'city',
    'sunset',
    6146,
    beside([6.8, 1.2, 0.5], 14, 1.4, 42),
    beside([5, 0.8, 0.7], 15, 1.5, 42),
    {
      aperture: 0.02,
      focus: 'rider',
      samples: 14,
    },
  ),
  shot(
    'kaiserswerth',
    'long',
    'sunset',
    28128,
    pose([-34, -16, 24], [30, -4, 2], 42),
    pose([-30, -12, 21], [31, -3, 2], 42),
  ),
  shot(
    'grunewald',
    'havel',
    'sunset',
    4000,
    beside([-4.6, -0.9, 1.6], 13, 1.9, 44),
    beside([-8.5, -0.4, 2.6], 11, 2, 44),
    {
      aperture: 0.012,
      focus: 'rider',
    },
  ),
  shot(
    'grunewaldturm',
    'havel',
    'day',
    11180,
    beside([-6.4, 1.6, 1.6], 15, 4.6, 50),
    beside([-6, 1.2, 1.5], 16, 5, 50),
  ),
  shot(
    'steinlanke',
    'havel',
    'sunset',
    8446,
    beside([5.8, 1.6, 0.5], 14, 1.4, 42),
    beside([4.4, 0.8, 0.75], 15, 1.4, 42),
    {
      aperture: 0.02,
      focus: 'rider',
      samples: 14,
    },
  ),
  shot(
    'heerstrasse',
    'havel',
    'dusk',
    18486,
    beside([-5.2, -0.9, 2], 13, 2, 46),
    beside([-7.6, 0.4, 2.6], 13, 2, 46),
    {
      aperture: 0.01,
      focus: 'rider',
    },
  ),
]
