import { load, type Field, type Route } from './field'
import { baseOnly } from '../pack'
import { fallback } from './fallback'
import { fitRoad } from './road'
import { refine } from './lod'
import { grain } from './grain'

export type Prepared = { field: Field; detail: Uint8Array }

/** Load and shape only Berlin data. A stale corridor is treated like a
 * missing pack, so changing the itinerary never exposes unfitted terrain. */
export async function prepare(route: Route, signal: AbortSignal): Promise<Prepared> {
  signal.throwIfAborted()
  let field: Field
  try {
    field = baseOnly ? fallback(route) : await load(signal)
    signal.throwIfAborted()
    fitRoad(field, route)
  } catch {
    signal.throwIfAborted()
    field = fallback(route)
    fitRoad(field, route)
  }
  refine(field)
  return { field, detail: grain() }
}
