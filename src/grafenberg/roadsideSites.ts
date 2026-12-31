import { lamps } from './lights.json'

// Shared by the signs at the racecourse and the vegetation exclusion zones.
// The Wildpark sign stands on the approach verge clear of the bollard.
export const racecourseBoards = [
  [6500, -7.2],
  [6949, -7.6],
] as const

// Match both imported values (station in metres, side in decimetres).
// Preserve the setback behind the shifted shelter and keep the two
// Benderstraße posts on the verge beyond the 3.75 m paving strip.
function lampSite(site: number[]) {
  const [s, side] = site
  if (s === 2295 && side === 55) return [2294.5, 73] // Fritz-Wüst-Straße
  if (s === 8406 && side === 51) return [8406, 40] // Shop canopy
  if (s === 8714 && side === 51) return [8716, 40] // Beyond the entrance
  return site
}

export const lampSites = lamps.map(lampSite)
