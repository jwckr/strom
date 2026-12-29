import { hasCoverage } from '../world/coverage'
import {
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
} from 'three'
import { canopyAtlas } from './atlas'
import survey from './groves.csv?raw'

const stride = 6
const reach = 3250
const step = 64
// Metres to the viewer at which a group starts to grow and is complete. Each
// site shifts both ends by up to `stagger`, so a stand never moves as one.
// Inner groups stand in the corridor of the nearer trees and make way for them.
export const inner = { hidden: 495, complete: 728, stagger: [74, 95] } as const
// Every group shrinks back into the haze between these distances.
export const haze = { complete: 2710, hidden: reach, stagger: 180 } as const
type Block = { x: number; z: number; data: Int16Array; d2: number }

/** One 256 m block per line. All centres are surveyed raster maxima. */
function blocks(ground: (x: number, z: number) => number) {
  const cells: Block[] = []
  let length = 0
  for (const line of survey.trim().split('\n')) {
    const [east, south, row] = line.split(',')
    const ox = Number(east),
      oz = Number(south)
    const entries = row.split(' ')
    const data = new Int16Array(stride * entries.length)
    let i = 0
    for (const code of entries) {
      const x = ox + parseInt(code.slice(0, 2), 16)
      const z = oz + parseInt(code.slice(2, 4), 16)
      const y = ground(x, z)
      if (!Number.isFinite(y) || y <= 0.24) continue
      data[i++] = x
      data[i++] = Math.round(y * 10)
      data[i++] = z
      data[i++] = parseInt(code.slice(4, 6), 16)
      data[i++] = parseInt(code.slice(6, 8), 16)
      data[i++] = Number(code[8])
    }
    if (i) cells.push({ x: ox + 128, z: oz + 128, data: data.subarray(0, i), d2: 0 })
    length += i
  }
  return { cells, length }
}

// Size of a group around its foot. A constant alpha across whole crowns would
// leave the pattern to the graphics card, and some draw a fixed dot screen under
// alpha to coverage. The square root keeps the area of such a blend.
export const groveGrowth = /* glsl */ `
  float appear = kind<4. ? 1. : smoothstep(
    ${inner.hidden}.+${inner.stagger[0]}.*seed, ${inner.complete}.+${inner.stagger[1]}.*seed, d);
  float remain = 1.-smoothstep(${haze.complete}.+${haze.stagger}.*seed, ${haze.hidden}., d);
  float grown = sqrt(appear*remain);
`

const shared = /* glsl */ `
  centroid varying vec2 leaf;
  flat varying vec3 tint;
  flat varying vec3 right;
`

const vertexShader = /* glsl */ `
  #include <fog_pars_vertex>
  attribute vec3 site;
  attribute vec3 shape;
  ${shared}
  void main() {
    vec2 delta=cameraPosition.xz-site.xz;
    float d=length(delta);
    vec2 toward=delta/max(d,.01);
    vec3 side=vec3(toward.y,0.,-toward.x);
    float h=shape.x;
    float w=shape.y;
    float kind=shape.z;
    float profile=mod(kind,4.);
    float seed=fract(dot(site.xz,vec2(.27148,.38867)));
    float mirror=seed>.5?1.:-1.;
    float variation=fract(dot(site.xz,vec2(.49773,.25813)));
    float col=clamp(floor(w/h*1.35),0.,3.);
    vec2 uv=vec2(.5+position.x*mirror,position.y);
    leaf=(vec2(profile,col)+uv)*.25;
    right=mat3(viewMatrix)*side*mirror;
    // Inner groups only close distant views along or across the corridor.
    ${groveGrowth}
    tint=mix(vec3(.093,.165,.055),vec3(.048,.108,.056),mod(profile,2.));
    tint*=vec3(.72+.62*seed,.84+.31*seed,1.14-.32*seed)*(.74+.46*variation);
    vec3 p=vec3(site.x,site.y*.1,site.z)+side*w*position.x*grown;
    p.y+=(position.y-.13)*h*(1.15+.09*variation)*grown;
    vec4 mvPosition=viewMatrix*vec4(p,1.);
    gl_Position=projectionMatrix*mvPosition;
    if(grown<=.01) gl_Position=vec4(2.,2.,2.,1.);
    #ifdef USE_FOG
      vFogDepth=mix(-mvPosition.z,d,.7);
    #endif
  }
`

const fragmentShader = /* glsl */ `
  #include <common>
  #include <lights_pars_begin>
  #include <fog_pars_fragment>
  uniform sampler2D atlas;
  ${shared}
  void main() {
    // Limit the footprint to this cell even at very oblique view angles.
    vec2 dx=clamp(dFdx(leaf),-.046,.046), dy=clamp(dFdy(leaf),-.046,.046);
    vec4 sampleLeaf=textureGrad(atlas,leaf,dx,dy);
    float alpha=smoothstep(.13,.62,sampleLeaf.a);
    #ifdef CANOPY_MSAA
      if(alpha<.015) discard;
    #else
      // Stable, leaf-local cutout on single-sampled render targets.
      float threshold=fract(dot(floor(leaf*132.),vec2(.27148,.38867)));
      if(alpha<.12+.72*threshold) discard;
    #endif
    vec3 relief=sampleLeaf.rgb/max(.42,sampleLeaf.a);
    vec2 slope=relief.rg*2.-1.;
    vec3 up=viewMatrix[1].xyz;
    vec3 facing=cross(right,up);
    if(facing.z<0.) facing=-facing;
    vec3 n=normalize(.44*facing+slope.x*right+(.18+slope.y)*up);
    vec3 light=ambientLightColor;
    #if NUM_HEMI_LIGHTS > 0
      light+=getHemisphereLightIrradiance(hemisphereLights[0],n);
    #endif
    #if NUM_DIR_LIGHTS > 0
      vec3 sun=directionalLights[0].direction;
      float diffuse=max(0.,dot(n,sun)*.78+.22);
      float rim=pow(max(0.,-dot(facing,sun)),4.)*relief.b;
      light+=directionalLights[0].color*(diffuse+vec3(.57,.48,.21)*rim);
    #endif
    gl_FragColor=vec4(tint*light*(.57*relief.b+.02),alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

export function groves(ground: (x: number, z: number) => number) {
  const { cells, length } = blocks(ground)
  const atlas = canopyAtlas()
  const geometry = new InstancedBufferGeometry()
  const data = new InstancedInterleavedBuffer(new Int16Array(length), stride)
  data.setUsage(DynamicDrawUsage)
  geometry.setAttribute(
    'position',
    new Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3),
  )
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  geometry.setAttribute('site', new InterleavedBufferAttribute(data, 3, 0))
  geometry.setAttribute('shape', new InterleavedBufferAttribute(data, 3, 3))
  const material = new ShaderMaterial({
    name: 'Fernhain · Kiefern und Laubgehölze',
    vertexShader,
    fragmentShader,
    lights: true,
    fog: true,
    alphaToCoverage: true,
    uniforms: {
      ...UniformsUtils.merge([UniformsLib.fog, UniformsLib.lights]),
      atlas: { value: atlas },
    },
  })
  material.onBeforeCompile = (shader, renderer) => {
    if (hasCoverage(renderer)) shader.defines = { ...shader.defines, CANOPY_MSAA: 1 }
  }
  const mesh = new Mesh(geometry, material)
  mesh.name = 'Fernhain · Kronengruppen'
  mesh.frustumCulled = false
  mesh.renderOrder = 990
  mesh.matrixAutoUpdate = false
  let lastX = Infinity,
    lastZ = Infinity

  function update(x: number, z: number) {
    if ((x - lastX) ** 2 + (z - lastZ) ** 2 < step ** 2) return
    lastX = x
    lastZ = z
    // Include a tile half-diagonal, camera offset and one complete update.
    // The shader finishes its continuous fade before a tile can leave.
    for (const cell of cells) cell.d2 = (x - cell.x) ** 2 + (z - cell.z) ** 2
    cells.sort((a, b) => a.d2 - b.d2)
    let written = 0
    for (const cell of cells) {
      if (cell.d2 > (reach + step + 182 + 20) ** 2) break
      data.array.set(cell.data, written)
      written += cell.data.length
    }
    geometry.instanceCount = written / stride
    mesh.visible = written > 0
    data.clearUpdateRanges()
    if (written) data.addUpdateRange(0, written)
    data.needsUpdate = true
  }

  return {
    mesh,
    update,
    dispose() {
      cells.length = 0
      geometry.dispose()
      material.dispose()
      atlas.dispose()
    },
  }
}
