import { hasCoverage } from '../world/coverage'
import {
  ShaderMaterial,
  CustomBlending,
  OneFactor,
  ZeroFactor,
  DoubleSide,
  MeshLambertMaterial,
  RepeatWrapping,
  type Texture,
  type Vector3,
} from 'three'
import { range } from './forms'

const varyings = /* glsl */ `
  #ifdef USE_MAP
    centroid varying vec2 vergeUv;
    centroid varying vec2 density;
  #endif
`
const vertex = /* glsl */ `
  ${varyings}
  attribute vec4 origin, habit, pigment;
  attribute float reach;
  uniform vec3 vergeViewer;
`

const visibility = /* glsl */ `
  // Per-plant distances stagger the last few metres. Sink the shrinking
  // blades below the surface before their instance buffer slot is released.
  float d = distance(vergeViewer.xy, origin.xz);
  float limit = reach * pigment.w;
  float fade = 1. - smoothstep(limit * .54, limit, d);
`
const begin = /* glsl */ `
  ${visibility}
  mat2 turn = mat2(habit.x, habit.y, -habit.y, habit.x);
  vec2 foot = turn * position.xz * smoothstep(0., .45, fade);
  vec2 wind = sway * (.13 + .59 * bend) * origin.w * .068;
  vec3 transformed = origin.xyz;
  transformed.xz += foot + wind * fade;
  float rise = position.y * origin.w * fade - .014 - .044 * (1.-fade);
  transformed.y += dot(foot, habit.zw) + rise;

  vColor.rgb *= mix(vec3(.65, .9, 1.02), vec3(1.38, .86, 1.10), pigment.x) * pigment.y;
  #ifdef USE_MAP
    density = vec2(rise, smoothstep(.02, .87, fade));
    vergeUv = vMapUv + .5 * step(vec2(0.), habit.xy);
  #else
    // A few petals are butter-yellow, others warm white.
    vColor.rgb = mix(vColor.rgb, color * mix(vec3(1.0,.62,.08), vec3(1.), smoothstep(.44,.55,pigment.z)), uv.x);
  #endif
`

const normal = /* glsl */ `
  #include <beginnormal_vertex>
  float t = vergeViewer.z;
  float field = dot(origin.xz, vec2(.63, -.38));
  float gust = sin(1.48 * t + field) + .36 * sin(3.3 * t + 2.81 * field + 3. * habit.x);
  float bend = clamp(position.y, 0., 1.4);
  vec2 sway = vec2(.86, -.46) * bend * gust;
  // Light follows the curve of the moving tips. Roots follow the slope.
  objectNormal.xz = mat2(habit.x, habit.y, -habit.y, habit.x) * normal.xz
                  - habit.zw * .67 + sway * .105;
`

// Some graphics cards dither a partial alpha over neighbouring pixels. Across
// a dense sward that shows as a dot pattern fixed to the screen. Whole
// samples leave nothing to dither. Zero keeps the alpha as it is.
const wholeSamples = /* glsl */ `
  uniform float vergeSamples;
  float wholeSamples(const in float alpha) {
    return vergeSamples > 1. ? floor(min(1., alpha) * vergeSamples + .5) / vergeSamples : alpha;
  }
`

export function foliage(viewer: Vector3, map: Texture | null) {
  if (map) map.wrapS = map.wrapT = RepeatWrapping
  const material = new MeshLambertMaterial({
    vertexColors: true,
    map,
    side: DoubleSide,
    alphaToCoverage: !!map,
  })
  if (map) {
    // Alpha controls coverage only. Keep the opaque canvas alpha intact:
    // the browser would otherwise composite the page through the grass.
    material.blending = CustomBlending
    material.blendSrc = OneFactor
    material.blendDst = ZeroFactor
    material.blendSrcAlpha = ZeroFactor
    material.blendDstAlpha = OneFactor
  }
  const samples = { value: 0 }
  if (map) {
    // The film and the canvas may differ in their sample counts, even with
    // the same shader. Query each output only once, while it is bound.
    const counts = new WeakMap<object, number>()
    material.onBeforeRender = (renderer) => {
      const gl = renderer.getContext()
      const output = renderer.getRenderTarget() ?? gl
      let count = counts.get(output)
      if (count === undefined) {
        const n = hasCoverage(renderer) ? Number(gl.getParameter(gl.SAMPLES)) : 0
        count = n > 1 ? n : 0
        counts.set(output, count)
      }
      samples.value = count
    }
  }
  material.name = map ? 'Rheinwiesen · Untergras' : 'Rheinwiesen · Rispen und Blüten'
  material.onBeforeCompile = (shader, renderer) => {
    shader.uniforms.vergeViewer = { value: viewer }
    if (map) shader.uniforms.vergeSamples = samples
    shader.vertexShader =
      vertex +
      shader.vertexShader
        .replace('#include <beginnormal_vertex>', normal)
        .replace('#include <begin_vertex>', begin)
    // Let MSAA resolve partial coverage in depth. A conventional cutout is
    // needed on contexts without multisampling. No sorted, blended layers.
    const msaa = hasCoverage(renderer)
    shader.fragmentShader =
      varyings +
      (map ? wholeSamples : '') +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          /* glsl */ `
        #ifdef USE_MAP
          vec4 texel = textureGrad(map, vergeUv,
             clamp(dFdx(vMapUv), -.027, .027), clamp(dFdy(vMapUv), -.027, .027));
          float coverage = texel.a * mix(${msaa ? '0.09' : '0.32'}, 1.23, smoothstep(-.012,.051,density.x));
          coverage *= density.y;
          ${msaa ? 'coverage = wholeSamples(coverage);' : ''}
          if (coverage < ${msaa ? '0.055' : '0.36'}) discard;
          diffuseColor.rgb *= texel.rgb / max(texel.a, .14);
          diffuseColor.a = min(1., coverage);
        #endif
      `,
        )
        .replace(
          '#include <normal_fragment_begin>',
          /* glsl */ `
        #include <normal_fragment_begin>
        normal *= faceDirection;
        #if NUM_DIR_LIGHTS > 0
          // Soft transmission through sunlit leaf tips, including at dusk.
          float sun = saturate(-dot(normalize(vViewPosition), directionalLights[0].direction));
          totalEmissiveRadiance += diffuseColor.rgb * directionalLights[0].color * (.015 + .073 * sun * sun);
        #endif
      `,
        )
  }
  return material
}

// The terrain is often only a few centimetres below the road. Darken the
// small footprint of each tuft, without sending thousands of
// alpha-tested stems into the 2048² directional shadow pass.
export function contact(viewer: Vector3) {
  return new ShaderMaterial({
    name: 'Rheinwiesen · Bodenschatten',
    transparent: true,
    depthWrite: false,
    uniforms: { vergeViewer: { value: viewer } },
    vertexShader: /* glsl */ `
      ${vertex}
      varying vec2 disc;
      varying float strength;
      void main() {
        disc = position.xz;
        float d = distance(vergeViewer.xy, origin.xz);
        float nearby = 1. - smoothstep(5., ${range.shade.toFixed(1)}, d);
        strength = nearby * (.085 + .31 * origin.w);
        vec2 foot = disc * length(habit.xy) * .367 * smoothstep(0.,.42,nearby);
        vec3 p = origin.xyz + vec3(foot.x, .005 + dot(foot,habit.zw), foot.y);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 disc;
      varying float strength;
      void main() {
        float a = strength * (1.-smoothstep(.01, 1., dot(disc,disc)));
        gl_FragColor = vec4(.016, .02, .006, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
}
