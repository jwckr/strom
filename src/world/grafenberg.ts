import { fadeShadowEdge } from '../grafenberg/shadowEdge'
import { understory } from '../grafenberg/understory'
import { trackBed } from '../grafenberg/trackBed'
import { tram } from '../grafenberg/tram'
import type { LoadingManager } from 'three'
import { wolfsaap } from '../wolfsaap'
import { waldstadion } from '../rather-waldstadion'
import { eisstadion, zooteich } from '../zoopark'
import { railings, tribune } from '../grafenberger-rennbahn'
import { junction } from '../arag/junction'
import { aragTower } from '../arag'
import { streetFacades } from '../margareta/streets'
import { margareta } from '../margareta'
import { loadTwin } from '../twin'
import { parking } from '../grafenberg/parking'
import { streetLife } from '../grafenberg/streetLife'
import { townspeople } from '../grafenberg/people'
import { createField } from '../grafenberg/field'
import { createCyclingLife } from '../cycling-life'
import sites from '../grafenberg/sites.json'
import { district, woodland } from '../grafenberg/town'
import { furniture, createHillRoad, streetLights } from '../grafenberg/road'
import { landscape } from '../grafenberg/terrain'
import type { Checkpoint } from './assembly'
import type { Circuit } from './course'
import type { InstallFinish } from './finishScene'
import type { Stage } from './renderer'

export async function grafenberg(
  course: Circuit,
  manager: LoadingManager,
  step: Checkpoint,
  installFinish?: InstallFinish,
  signal?: AbortSignal,
  withFronts: boolean = import.meta.env.STROM_GRAFENBERG_FRONTS,
): Promise<Stage[]> {
  const stages: Stage[] = []
  try {
    await step('terrain')
    const field = createField(course)
    stages.push(fadeShadowEdge(await landscape(field, step)))
    await step('route')
    const road = fadeShadowEdge(createHillRoad(course, manager, field.ground))
    stages.push({ ...road, update: trackBed(course, field, road) ?? road.update })
    await step('buildings')
    // The Rhine's surveyed openings have no connection to this atlas.
    // Replace blocks only after the optional file has decoded successfully.
    const twin = withFronts
      ? await loadTwin('/grafenberg/', signal, streetFacades(field)).catch(() => {
          signal?.throwIfAborted()
          return undefined
        })
      : undefined
    if (twin) {
      twin.root.name = 'Grafenberg · Straßenfassaden'
      stages.push(twin)
      await step()
    }
    stages.push(fadeShadowEdge(await district(field, step, sites, road, twin)))
    await step('places')
    stages.push(aragTower())
    stages.push(junction(field))
    stages.push(eisstadion())
    stages.push(zooteich())
    stages.push(tribune(0))
    stages.push(tribune(1))
    stages.push(railings(course, field))
    stages.push(margareta())
    stages.push(wolfsaap(field))
    stages.push(waldstadion())
    stages.push(streetLights(course, field.ground))
    stages.push(furniture(course, field.ground, sites))
    await step()
    stages.push(streetLife(course, field))
    stages.push(parking(field.ground))
    stages.push(tram(course, field))
    await step()
    stages.push(...(await woodland(field, signal)).map(fadeShadowEdge))
    stages.push(fadeShadowEdge(understory(course, field)))
    await step('people')
    stages.push(townspeople(field.ground))
    stages.push(createCyclingLife(course, field.ground))
    if (installFinish) stages.push(installFinish(field.ground))
    return stages
  } catch (error) {
    for (const stage of stages) stage.dispose()
    throw error
  }
}
