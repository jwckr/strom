import { createCountryDetails } from '../landwege'
import { baseOnly } from '../pack'
import { createFaehrdorf } from '../faehrdorf'
import { createFields } from '../ackerbogen'
import { createLohausen } from '../lohausen'
import { createRiverSigns } from '../rheinzeichen'
import { createHedges } from '../hecken'
import { loadPortraits } from '../portraits'
import { createVerge } from '../verge'
import { createNorthWalks } from '../north-walks'
import { createRevetments } from '../revetments'
import { createCyclingLife } from '../cycling-life'
import { createSupporters } from '../supporters'
import { createFerry, exclusions as ferryExclusions } from '../ferry'
import { createDikeRoad } from '../deichweg'
import * as geography from '../long-course'
import { createLongTerrain } from '../fernrelief'
import { createNorthTrees } from '../nordgruen'
import { createUferferne } from '../uferferne'
import { createNorthCity } from '../nordstadt'
import { createNorthBridges } from '../nordbruecken'
import { createPort, exclusions as port } from '../krefeld'
import { createHarbourEdge } from '../hafengleis'
import { createOldTowns, exclusions as oldTowns } from '../kaiserswerth'
import { createFairgrounds, exclusions as fair, arenaView } from '../messe'
import { createArenaplatz } from '../arenaplatz'
import { createFallback } from './ground'
import type { Circuit } from './course'
import type { Stage } from './renderer'
import type { InstallFinish } from './finishScene'
import { assembly, type Checkpoint } from './assembly'

export async function country(
  course: Circuit,
  signal?: AbortSignal,
  step: Checkpoint = assembly(signal),
  installFinish?: InstallFinish,
): Promise<Stage[]> {
  signal?.throwIfAborted()
  const stages: Stage[] = []
  const terrain = baseOnly
    ? createFallback(course)
    : await createLongTerrain(geography, signal).catch(() => {
        signal?.throwIfAborted()
        return createFallback(course)
      })
  const ground = terrain.ground
  stages.push(terrain)
  let unused: Awaited<ReturnType<typeof loadPortraits>>
  try {
    signal?.throwIfAborted()
    const exclusions = [...port, ...oldTowns, ...fair, ...ferryExclusions]
    const [trees, city, faces] = await Promise.all([
      createNorthTrees(geography, ground, [...exclusions, ...arenaView]),
      baseOnly ? null : createNorthCity(geography, ground, exclusions, signal).catch(() => null),
      loadPortraits(signal),
    ])
    unused = faces
    stages.push(trees)
    stages.push(createUferferne(course, ground))
    if (city) stages.push(city)
    await step('route')
    const details = createCountryDetails(geography, ground)
    stages.push(details)
    await step()
    stages.push(createFaehrdorf(course, ground, !!city))
    await step()
    stages.push(createFields(course, ground))
    await step()
    const lohausen = createLohausen(course, ground)
    stages.push(lohausen)
    await step()
    stages.push(
      createVerge(geography, ground, [
        ...exclusions,
        ...details.vergeExclusions,
        ...lohausen.vergeExclusions,
      ]),
    )
    stages.push(createDikeRoad(geography, ground))
    stages.push(createRiverSigns(course, ground))
    await step()
    stages.push(createHedges(geography, ground))
    await step('buildings')
    stages.push(createNorthBridges(geography, ground))
    await step('places')
    stages.push(createFerry(geography, ground))
    stages.push(createPort(geography, ground, trees.atlas))
    await step()
    stages.push(createHarbourEdge(course, ground))
    await step()
    stages.push(createOldTowns(geography, ground))
    stages.push(createFairgrounds(geography, ground))
    await step()
    stages.push(createArenaplatz(course, ground))
    await step('people')
    stages.push(createSupporters(geography, ground, faces))
    stages.push(createNorthWalks(geography, ground, faces))
    unused = undefined
    stages.push(createRevetments(geography, ground))
    stages.push(createCyclingLife(course, ground))
    if (installFinish) stages.push(installFinish(ground, faces))
    return stages
  } catch (err) {
    for (const stage of stages) stage.dispose()
    for (const face of unused ?? []) {
      face.geometry.dispose()
      face.map.dispose()
    }
    throw err
  }
}
