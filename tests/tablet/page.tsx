// The dashboard and the ride report alone, on synthetic rides. No world, no trainer, no database.
import { createRoot } from 'react-dom/client'
import { RideEngine } from '../../src/ride'
import type { Activity, Entry } from '../../src/storage/journal'
import type { Workout } from '../../src/training/session'
import type { PulseZone } from '../../src/training/pulse'
import { activitySensors } from '../../src/trends'
import { Dashboard } from '../../src/ui/Dashboard'
import { slowPacing, type Section } from '../../src/workout'
import { circuits, type RouteId } from '../../src/world/course'
import '../../src/ui/app.css'
import '../../src/ui/type.css'

const day = 86_400_000
const goal = (min: number, max: number) =>
  ({ kind: 'pulse', min, max, startWatts: 180, pacing: slowPacing }) as const

type Kind = 'sections' | 'zone' | 'open'
/** Invented numbers, no training advice. Long enough for hours, three digits and many climbs. */
function ride(id: string, route: RouteId, kind: Kind, minutes: number, daysAgo: number): Activity {
  const engine = new RideEngine({ weightKg: 74, bikeKg: 8, ftp: 250 }, circuits[route].gradeAt)
  const seconds = minutes * 60
  for (let t = 0; t < seconds; t++) {
    const wave = Math.sin(t / 190) + 0.4 * Math.sin(t / 23)
    engine.advance(1, {
      powerW: Math.round(228 + 46 * wave + (t % 2400 > 2340 ? 420 : 0)),
      heartRateBpm: Math.round(141 + 14 * Math.sin(t / 410)),
      cadenceRpm: Math.round(88 + 5 * wave),
      trainerSpeedKmh: 34 + 3 * wave,
    })
  }
  const cuts = [0, seconds * 0.15, seconds * 0.55, seconds * 0.9]
  const goals = [{ kind: 'power', watts: 150 } as const, goal(131, 144), goal(145, 158), goal(118, 129)]
  const sections = goals.map((goal, i): Section => ({
    phase: 'main',
    goal,
    begunBy: i ? 'change' : 'plan',
    from: cuts[i],
    ...(i < 3 && { to: cuts[i + 1] }),
  }))
  const { samples, ...state } = engine.snapshot()
  const pulseZone: PulseZone = {
    target: { min: 118, max: 136 },
    measuredSeconds: seconds,
    inZoneSeconds: seconds * 0.71,
  }
  const startedAt = Date.now() - daysAgo * day - seconds * 1000
  const entry: Entry & { pulseZone?: PulseZone } = {
    id,
    route,
    source: 'trainer',
    startM: 0,
    startedAt,
    updatedAt: startedAt + seconds * 1000,
    pauses: [
      { at: seconds * 0.3, duration: 240 },
      { at: seconds * 0.7, duration: 610 },
    ],
    calibrated: true,
    targetMinutes: minutes,
    status: kind === 'open' ? 'open' : 'saved',
    revision: 1,
    state: { ...state, samples: [] },
    ...(kind === 'zone'
      ? { pulseZone }
      : {
          workout: {
            version: 2,
            sections,
            requests: [],
            clock: seconds,
            ceilingWatts: null,
            heldWatts: null,
          },
        }),
  }
  const activity = { entry, samples: [...samples] }
  if (kind !== 'open') entry.sensorSummary = activitySensors(activity)
  return activity
}

const rides = [
  ride('sections', 'long', 'sections', 299, 0),
  ride('zone', 'havel', 'zone', 187, 2),
  ride('open', 'long', 'open', 131, 4),
]
// A year of further rides needs no recordings of its own.
const older = Array.from({ length: 70 }, (_, i): Entry => {
  const { entry } = rides[i % 2]
  const id = 'older-' + i
  const startedAt = entry.startedAt - (3 + i * 5) * day
  return { ...entry, id, startedAt, sensorSummary: { ...entry.sensorSummary!, id } }
})
const journal = {
  list: async () => [...rides.map(({ entry }) => entry), ...older],
  load: async (id: string) => {
    const found = rides.find(({ entry }) => entry.id === id)
    if (!found) throw new Error('Unknown ride')
    return found
  },
}
const nothing = () => {}
const root = createRoot(document.getElementById('root')!)
/** The part of the address behind # names the ride. Changing it does not load the page again. */
function show() {
  const wanted = location.hash.slice(1)
  root.render(
    <Dashboard
      key={wanted}
      ride={{ journal } as unknown as Workout}
      close={nothing}
      open={nothing}
      initial={rides.find(({ entry }) => entry.id === wanted)}
      review={nothing}
      hidden={false}
    />,
  )
}
addEventListener('hashchange', show)
show()
