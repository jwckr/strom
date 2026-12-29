import type { Material } from 'three'
import { clamp, mix, type Section, type XYZ } from './path'

type Clearance = {
  half: number
  height: number
  hidden: number
  clear: number
  stretch: number
}

/** How much of another bicycle can be drawn without looking through its wheels or rider.
 * Use the final eye, after camera smoothing. Distances are relative to the other bike. */
export function riderView(
  eye: XYZ,
  own: XYZ,
  partner: Omit<Section, 'distance'>,
  right: number,
  clearance: Clearance,
) {
  // Seen from the partner: across its line, and along it beyond the wheels, both in metres.
  const place = (p: XYZ) => {
    const x = p.x - partner.x,
      z = p.z - partner.z
    return { across: z * partner.dx - x * partner.dz - right, along: x * partner.dx + z * partner.dz }
  }
  const a = place(eye),
    b = place(own)
  // Bridges and their ramps cross other parts of the lap.
  const above = Math.min(eye.y, own.y) - partner.y - clearance.height
  const below = partner.y - Math.max(eye.y, own.y + clearance.height)
  const height = Math.max(0, above, below)
  const distance = (t: number) => {
    const along = Math.max(0, Math.abs(mix(a.along, b.along, t)) - clearance.half) / clearance.stretch
    return Math.hypot(mix(a.across, b.across, t), along, height)
  }
  // The distance to a convex shape has a single minimum along the line of sight.
  let from = 0,
    to = 1
  for (let i = 0; i < 18; i++) {
    const third = (to - from) / 3
    if (distance(from + third) < distance(to - third)) to -= third
    else from += third
  }
  const nearest = Math.min(distance(0), distance(1), distance((from + to) / 2))
  const weight = clamp((nearest - clearance.hidden) / (clearance.clear - clearance.hidden), 0, 1)
  return weight * weight * (3 - 2 * weight)
}

// One screen-space mask across the entire figure (also in the sun's depth
// pass). Otherwise the far sleeve and the bike shine through the fading back.
export function dissolve(material: Material, amount: { value: number }) {
  const key = material.customProgramCacheKey()
  const previous = material.onBeforeCompile
  material.customProgramCacheKey = () => key + '-companion'
  material.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer)
    shader.uniforms.companionOpacity = amount
    shader.fragmentShader =
      'uniform float companionOpacity;\n' +
      shader.fragmentShader.replace(
        '#include <alphatest_fragment>',
        `#include <alphatest_fragment>
       if (companionOpacity < 1.) {
         vec2 pixel = floor(gl_FragCoord.xy);
         float threshold = fract(52.982 * fract(dot(pixel, vec2(.06711056,.00583715))));
         if (threshold >= companionOpacity) discard;
       }`,
      )
  }
}
