// Keep the survey data out of the web entry. Tests compare these values to the ride.
// The standard app and the optional film pack use different Berlin cameras.
export const filmEdition = import.meta.env?.MODE === 'film'
const rhine = { city: 'Düsseldorf', name: 'Rheinrunde', distance: '9,15 km', ascent: '32 m Aufstieg' }
const havel = { city: 'Berlin', name: 'Havelrunde', distance: '22,13 km', ascent: '153 m Aufstieg' }
export const scenes = [
  { ...rhine, id: 'rhein', light: 'day', place: 'Rheinuferpromenade' },
  { ...havel, id: 'grunewald', light: 'day', place: filmEdition ? 'Stößensee' : 'Bahnhof Grunewald' },
  { ...rhine, id: 'bruecke', light: 'dusk', place: 'Oberkasseler Brücke' },
  { ...havel, id: 'messedamm', light: 'dusk', place: filmEdition ? 'Messe Süd' : 'Messedamm' },
]
