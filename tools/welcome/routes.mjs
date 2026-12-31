export const fps = 30
export const viewport = { width: 1600, height: 900 }
const dissolve = 24
const shot = (route, light, from, clock, watts, athlete, kit) => ({
  id: route + '-' + light,
  route,
  light,
  from,
  clock,
  watts,
  athlete,
  kit,
  frames: (light === 'day' ? 16 : 14) * fps,
})
export const previews = [
  shot('city', 'day', 48, 146, 169, 'man', 'rhein'), // Rheinpromenade
  shot('long', 'day', 1790, 126, 181, 'woman', 'rhein'), // An der Arena
  shot('north', 'day', 2830, 170, 187, 'man', 'leader'), // Über den Rhein
  shot('grafenberg', 'day', 6446, 146, 194, 'woman', 'leader'), // Rennbahnstraße
  shot('havel', 'day', 8720, 227, 182, 'woman', 'rhein'), // Havelchaussee
  shot('haxterberg', 'day', 590, 156, 171, 'woman', 'leader'), // Markt und Gaukirche
  shot('seentour', 'day', 23675, 156, 171, 'woman', 'leader'), // Padersee
  shot('city', 'sunset', 1205, 208, 180, 'woman', 'leader'), // Hafenkran
  shot('long', 'sunset', 28252, 218, 189, 'man', 'rhein'), // Kaiserpfalz
  shot('north', 'sunset', 9480, 196, 179, 'woman', 'leader'), // Rheinwiesen
  {
    ...shot('grafenberg', 'sunset', 21796, 183, 143, 'man', 'rhein'), // ARAG-Tower
    menuCamera: { angle: -0.15, height: 0.35, fov: 65, shift: -0.2 },
  },
  shot('havel', 'sunset', 13426, 183, 181, 'man', 'rhein'), // Havelufer
  shot('haxterberg', 'sunset', 8700, 142, 184, 'man', 'rhein'), // Schloß Hamborn
  shot('seentour', 'sunset', 17026, 142, 184, 'man', 'rhein'), // Franz Dirksmeyer-Brücke
  shot('city', 'dusk', 8530, 298, 173, 'woman', 'rhein'), // Stadtbahn
  shot('long', 'dusk', 1880, 129, 185, 'man', 'leader'), // Flutlicht
  shot('north', 'dusk', 1440, 210, 184, 'man', 'leader'), // Medienhafen
  {
    ...shot('grafenberg', 'dusk', 9279, 152, 165, 'woman', 'rhein'), // Flachsmarkt
    menuCamera: { angle: 0.18, height: 0.85, fov: 48, shift: -0.064 },
  },
  shot('havel', 'dusk', 19315, 155, 162, 'woman', 'leader'), // Westend
  shot('haxterberg', 'dusk', 349, 199, 181, 'woman', 'leader'), // Michaelstraße
  shot('seentour', 'dusk', 21445, 199, 181, 'woman', 'leader'), // Schloss Neuhaus
]

export function selection(ids) {
  const valid = new Map(previews.map((shot) => [shot.id, shot]))
  if (!ids.length) throw Error('Auswahl fehlt. Möglich sind --all oder ' + [...valid.keys()].join(', '))
  if (ids.length === 1 && ids[0] === '--all') return previews
  return [...new Set(ids)].map((id) => {
    if (!valid.has(id)) throw Error('Unbekannter Streckenfilm ' + id)
    return valid.get(id)
  })
}

// The very last frame slides into the one before the first frame of the loop.
// Decode the actual encoded first frame for the still, to avoid a jump in colour.
export function loop(frames) {
  const fade = dissolve / fps
  const offset = (frames - 2 * dissolve) / fps
  return {
    count: frames - dissolve,
    filter: [
      // Chrome emits full-range BT.601 JPEG from canvas. Convert the matrix
      // and the range once, before xfade negotiates its intermediate format.
      'scale=in_color_matrix=bt601:out_color_matrix=bt709:in_range=pc:out_range=tv,format=yuv444p,split[a][b]',
      '[a]trim=start_frame=' + dissolve + ',setpts=PTS-STARTPTS[main]',
      '[b]trim=end_frame=' + dissolve + ',setpts=PTS-STARTPTS[tail]',
      '[main][tail]xfade=transition=fade:duration=' +
        fade +
        ':offset=' +
        offset +
        ',format=yuv420p,setparams=range=tv:color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709[out]',
    ].join(';'),
  }
}
