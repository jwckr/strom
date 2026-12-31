import type { Circuit } from '../world/course'
import type { Stage } from '../world/renderer'
import { atlas } from './atlas'
import { model, species } from './growth'
import { plan, type Exclusion, type Ground, type Section, type Tree } from './plan'
import { render } from './render'

export async function createGrunewald(
  course: Circuit,
  sections: readonly Section[],
  ground: Ground,
  exclusions: readonly Exclusion[],
  signal?: AbortSignal,
): Promise<Stage> {
  const trees = await plan(course, sections, ground, exclusions, signal)
  return growTrees(trees, signal)
}

export async function growTrees(
  trees: Tree[],
  signal?: AbortSignal,
  options?: { solidWood: boolean },
): Promise<Stage> {
  const models = species.map((_, i) => model(i))
  const texture = await atlas(models, signal)
  return render(trees, models, texture, options?.solidWood)
}
