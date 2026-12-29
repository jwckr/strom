import { createVerge } from '../verge'
import { baseOnly } from '../pack'
import type { LoadingManager } from 'three'
import { createCity } from '../city'
import { createAmStrom } from '../am-strom'
import { createKaiserufer } from '../kaiserufer'
import { createLoerickerBogen } from '../lorickerbogen'
import { createTonhallenufer } from '../tonhalle'
import { createParkLife } from '../rheinpark'
import { createGolzheim } from '../golzheim'
import { createMarina } from '../marina'
import { createHafenferne } from '../hafenferne'
import { createHafenmund } from '../hafenmund'
import { createHandelshafen } from '../handelshafen'
import { createBilkerKran } from '../bilkerkran'
import { createParlamentsufer } from '../parlamentsufer'
import { banks } from '../parlamentsufer/profile'
import { createCyclingLife } from '../cycling-life'
import { loadTwin } from '../twin'
import { createPeople } from '../promenade-people'
import { loadPortraits } from '../portraits'
import { createLandmarks } from '../landmarks'
import { createBridges } from '../bridges'
import { createTerrain } from '../terrain'
import { createFallback } from './ground'
import { plantBanks } from './planting'
import { createQuay } from './quay'
import { createRoad } from './road'
import type { Circuit } from './course'
import type { Stage } from './renderer'
import type { InstallFinish } from './finishScene'
import { assembly, type Checkpoint } from './assembly'

export async function urban(
  course: Circuit,
  manager?: LoadingManager,
  signal?: AbortSignal,
  step: Checkpoint = assembly(signal),
  installFinish?: InstallFinish,
): Promise<Stage[]> {
  signal?.throwIfAborted()
  const geography = course.geography
  const [ground, twin, faces] = await Promise.all([
    baseOnly
      ? createFallback(course)
      : createTerrain(geography, signal, step).catch(() =>
          signal?.aborted ? null : createFallback(course),
        ),
    baseOnly
      ? null
      : loadTwin('/facades/', signal)
          .catch(() => (signal?.aborted ? null : loadTwin('/twin/', signal)))
          .catch(() => null),
    loadPortraits(signal),
  ])
  const stages: Stage[] = []
  if (ground) stages.push(ground)
  if (twin) stages.push(twin)
  let attached = false
  try {
    if (!ground || signal?.aborted) throw signal?.reason ?? new Error('Gelände nicht verfügbar')
    await step('route')
    stages.push(createRoad(course, ground.ground, manager))
    await step()
    stages.push(plantBanks(course, ground.ground))
    await step('buildings')
    stages.push(createKaiserufer(course, ground.ground))
    if (course.id === 'north') stages.push(createLoerickerBogen(course, ground.ground))
    await step()
    stages.push(createGolzheim(course, ground.ground, manager))
    await step()
    stages.push(createCity({ ...geography, exclude: twin?.covers }))
    await step()
    stages.push(createLandmarks())
    await step()
    stages.push(createBridges(geography))
    await step('places')
    const quay = createQuay(course, manager)
    stages.push(quay)
    await step()
    const harbour = createAmStrom(course, ground.ground)
    stages.push(harbour)
    stages.push(createMarina(course, ground.ground))
    await step()
    stages.push(createHafenferne(course, ground.ground))
    stages.push(createHafenmund(course, ground.ground))
    stages.push(createHandelshafen(course, ground.ground))
    await step()
    const bank = banks(course, ground.ground)
    const parliament = createParlamentsufer(course, ground.ground, bank)
    stages.push(parliament)
    stages.push(createBilkerKran(course, ground.ground, bank))
    await step()
    stages.push(createVerge(geography, ground.ground, []))
    await step()
    const park = createParkLife(course, ground.ground)
    stages.push(park)
    const riverside = createTonhallenufer(course, ground.ground)
    stages.push(riverside)
    await step('people')
    stages.push(
      createPeople(
        [...quay.people, ...park.people, ...harbour.people, ...riverside.people, ...parliament.people],
        faces,
      ),
    )
    attached = true
    await step()
    stages.push(createCyclingLife(course, ground.ground))
    if (installFinish) stages.push(installFinish(ground.ground, faces))
    return stages
  } catch (error) {
    for (const stage of stages) stage.dispose()
    if (!attached)
      for (const face of faces ?? []) {
        face.geometry.dispose()
        face.map.dispose()
      }
    throw error
  }
}
