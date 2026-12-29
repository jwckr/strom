import type { LoadingManager } from 'three'
import { createCyclingLife } from '../cycling-life'
import { airfield } from '../paderborn/airfield'
import { createPaderbornCity } from '../paderborn/city'
import { createCrossings, exclusions as crossings } from '../paderborn/crossings'
import { createField } from '../paderborn/field'
import { createLandmarks, exclusions } from '../paderborn/landmarks'
import * as life from '../paderborn/life'
import { places } from '../paderborn/places'
import { createValleyRoad, railings } from '../paderborn/road'
import { landscape } from '../paderborn/terrain'
import { sideStreets } from '../paderborn/town'
import { vegetation } from '../paderborn/vegetation'
import { loadPortraits } from '../portraits'
import type { Checkpoint } from './assembly'
import type { Circuit } from './course'
import type { InstallFinish } from './finishScene'
import type { Stage } from './renderer'

export async function paderborn(
  course: Circuit,
  manager: LoadingManager,
  step: Checkpoint,
  installFinish?: InstallFinish,
  signal?: AbortSignal,
): Promise<Stage[]> {
  const stages: Stage[] = []
  // Decode the optional faces while the road and the houses are built.
  const portraits = loadPortraits()
  let ownedByCrowd = false
  try {
    await step('terrain')
    const field = createField(course)
    stages.push(await landscape(course, field, step))
    await step('route')
    const road = createValleyRoad(course, manager)
    stages.push(road)
    await step('buildings')
    stages.push(sideStreets(field))
    stages.push(await createPaderbornCity(course, field.ground, exclusions, signal))
    await step('places')
    stages.push(railings(course))
    const level = life.createLevel(course, field)
    stages.push(life.streetLights(course, level))
    stages.push(life.createStreet(course, level))
    stages.push(life.createSigns(course, level))
    stages.push(life.createParking(course, level))
    await step()
    stages.push(airfield(course, field))
    stages.push(places(course, field))
    stages.push(createLandmarks(course, field))
    stages.push(createCrossings(course, field, road.asphalt))
    await step()
    stages.push(
      ...(await vegetation(
        course,
        field.ground,
        [...exclusions, ...crossings, ...life.exclusions],
        step,
      )),
    )
    await step('people')
    stages.push(life.createPassers(course, level, await portraits))
    ownedByCrowd = true
    stages.push(createCyclingLife(course, field.ground))
    if (installFinish) stages.push(installFinish(field.ground))
    return stages
  } catch (error) {
    for (const stage of stages) stage.dispose()
    if (!ownedByCrowd)
      for (const face of (await portraits) ?? []) {
        face.geometry.dispose()
        face.map.dispose()
      }
    throw error
  }
}
