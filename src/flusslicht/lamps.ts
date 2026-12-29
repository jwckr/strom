import * as T from 'three'
import type { XYZ } from '../world/path'

/** In fixed world metres, with positive Y above water. The optional packed
 * array stores xyz and linear RGB per lens. Moving sources update it in place. */
export type Reflectors = {
  lamps?: readonly XYZ[]
  lampPositions?: readonly XYZ[]
  pendants?: readonly XYZ[]
  reflectionLights?: Float32Array
  /** Counts changes of brightness that need a new capture even if the world
   * clock and the camera rest, such as a lamp fading in during a pause. */
  readonly reflectionRevision?: number
}

/** A single batch in the cached silhouette pass. No material on the water
 * needs to loop over all the fixtures along the Rhine. Depth from the banks,
 * decks and hulls occludes the lights, and the water's actual slopes break
 * the reflected image up into moving streaks. */
export function reflectedLamps(sources: readonly Reflectors[]) {
  const anchors: number[] = []
  const moving: Float32Array[] = []
  let length = 0
  for (const stage of sources) {
    for (const { x, y, z } of stage.lamps ?? []) anchors.push(x, y, z, 1.4, 0.62, 0.173)
    for (const { x, y, z } of stage.lampPositions ?? []) anchors.push(x, y, z, 1.68, 0.7, 0.205)
    for (const { x, y, z } of stage.pendants ?? []) anchors.push(x, y, z, 0.85, 0.27, 0.078)
    if (stage.reflectionLights?.length) {
      if (stage.reflectionLights.length % 6) throw Error('Reflection lights require xyz and RGB')
      moving.push(stage.reflectionLights)
      length += stage.reflectionLights.length
    }
  }
  if (!length && !anchors.length) return null
  const pixels = new Float32Array(anchors.length + length)
  pixels.set(anchors)
  const base = anchors.length
  const entries = new T.InterleavedBuffer(pixels, 6)
  if (length) entries.setUsage(T.DynamicDrawUsage)
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.InterleavedBufferAttribute(entries, 3, 0))
  geometry.setAttribute('radiance', new T.InterleavedBufferAttribute(entries, 3, 3))
  const height = { value: 288 }
  const material = new T.ShaderMaterial({
    uniforms: { height },
    transparent: true,
    depthWrite: false,
    // Preserve the silhouette's coverage. Transparent borders must never
    // darken the sky or occlude the hull behind another lens.
    blending: T.CustomBlending,
    blendSrc: T.OneFactor,
    blendDst: T.OneFactor,
    blendSrcAlpha: T.ZeroFactor,
    blendDstAlpha: T.OneFactor,
    vertexShader: /* glsl */ `
      attribute vec3 radiance;
      varying vec3 energy;
      uniform float height;
      void main(){
        vec4 mv=viewMatrix*vec4(position,1.);
        float d=max(.1,length(mv.xyz));
        float near=.5*height*projectionMatrix[1][1]/max(.5,-mv.z);
        gl_PointSize=clamp(6.1+.68*near,4.,32.);
        energy=radiance*(1.-smoothstep(450.,1830.,d))/(1.+.00125*d);
        mv.xyz*=max(.05,1.-.33/d);
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 energy;
      void main(){
        vec2 uv=gl_PointCoord*2.-1.;
        float r=dot(uv*vec2(1.,.53),uv);
        gl_FragColor=vec4(energy*(exp2(-11.*r)+.086*exp2(-5.*r)),0.);
      }`,
  })
  const mesh = new T.Points(geometry, material)
  mesh.frustumCulled = false
  mesh.name = 'Rhein · Spiegelung der Lichter'
  mesh.visible = false
  return {
    mesh,
    get revision() {
      return sources.reduce((sum, stage) => sum + (stage.reflectionRevision ?? 0), 0)
    },
    update(enabled: boolean, viewHeight: number) {
      mesh.visible = enabled
      if (!enabled) return
      height.value = viewHeight
      if (!length) return
      let offset = base
      for (const row of moving) {
        pixels.set(row, offset)
        offset += row.length
      }
      entries.clearUpdateRanges()
      entries.addUpdateRange(base, length)
      entries.needsUpdate = true
    },
    dispose() {
      mesh.removeFromParent()
      geometry.dispose()
      material.dispose()
    },
  }
}
