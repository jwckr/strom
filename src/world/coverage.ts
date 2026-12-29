import type { WebGLRenderer } from 'three'

// Alpha-to-coverage belongs to the surface carrying the geometry. The
// presentation canvas only sees the full-screen quad in the film pipeline.
export function hasCoverage(renderer: WebGLRenderer) {
  const samples = renderer.getRenderTarget?.()?.samples
  return samples === undefined ? !!renderer.getContext().getContextAttributes()?.antialias : samples > 1
}
