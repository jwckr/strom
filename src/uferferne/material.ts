import { hasCoverage } from '../world/coverage'
import { ShaderMaterial, UniformsLib, UniformsUtils, type Texture } from 'three'

// Most sites end within the terrain mesh. Long water views extend
// to just inside the 4250 m camera plane.
export const range = 2920
export const horizon = 4170
// The outermost edge of a rotating group clears the course by at least 430 m.
// Keep its full height from every riding camera, even without a nearer tree.
export const near = 300
export const overlap = 1170
// Metres to the viewer at which a group is complete, per kind of hand-over.
// Each site shifts both ends by up to `stagger`, so a bank never moves as one.
export const outer = { hidden: near, complete: 380, stagger: [49, 40] } as const
// In the shared 430 m corridor Nordgruen supplies the first kilometre and shrinks
// from 1313 m on. Be complete by then, or the skyline would sink in between.
export const corridor = { hidden: overlap, complete: 1290, stagger: [46, 23] } as const
// Length of the run-out before `range` or `horizon`, and its shift per site.
export const haze = { length: 510, stagger: 158 } as const

// Size of a group around its foot. One alpha across whole crowns would leave
// the pattern to the graphics card, and some draw a fixed dot screen under
// alpha to coverage. The square root approximates the crown area of such a blend.
// Only scalars, so coverage.test.ts can run this very source on the CPU.
export const bankGrowth = /* glsl */ `
  float enter = mod(style, 8.) >= 4.
    ? smoothstep(${corridor.hidden}. + seed*${corridor.stagger[0]}., ${corridor.complete}. + seed*${corridor.stagger[1]}., distanceM)
    : smoothstep(${outer.hidden}. + seed*${outer.stagger[0]}., ${outer.complete}. + seed*${outer.stagger[1]}., distanceM);
  float end = style >= 8. ? ${horizon}. : ${range}.;
  float remain = 1. - smoothstep(end - ${haze.length}. + seed*${haze.stagger}., end, distanceM);
  float grown = sqrt(enter * remain);
  float rise = 1.15 * height * max(grown, .01);
`
// At Kaiserswerth the course bends back beyond the last terrain tiles. Extend
// only the foot to the water datum, at every size of the crown. Dividing by the
// current rise keeps a growing group from lifting its foot off the water.
export const bankFoot = /* glsl */ `
  float bottom = bank * max(0., (ground + .8) / rise - .13);
`

const shared = /* glsl */ `
  centroid varying vec3 card;
  flat varying float bank;
  flat varying vec3 across;
  flat varying vec3 albedo;
`

const vertexShader = /* glsl */ `
  #include <fog_pars_vertex>
  attribute vec3 site;
  attribute vec3 shape;
  ${shared}

  void main() {
    vec2 delta = cameraPosition.xz - site.xz;
    float distanceM = length(delta);
    vec3 side = vec3(delta.y, 0., -delta.x) / max(distanceM, 1.);
    float seed = fract(dot(site.xz, vec2(.27148, .38867)));
    float season = fract(dot(site.xz, vec2(.12231, .53751)));
    float height = shape.x, width = shape.y;
    float profile = mod(shape.z, 4.);
    float narrow = mod(profile, 2.);
    // Use the narrow profile for columns along the dike, and vary
    // the number of crowns with the measured footprint of the group.
    float row = clamp(floor(1.31 * width / height), 0., 3.);
    float mirror = seed > .5 ? 1. : -1.;
    across = mat3(viewMatrix) * side * mirror;
    vec3 willow = vec3(.061, .128, .082);
    vec3 leaf = vec3(.13, .193, .056);
    albedo = mix(willow, leaf, season) * (.81 + .33 * seed);
    albedo *= mix(vec3(1.), vec3(.66, .84, 1.04), narrow);

    float style = shape.z;
    float ground = site.y * .1;
    ${bankGrowth}
    // Never move a stand towards the viewer.
    bank = smoothstep(2540., 2890., distanceM);
    ${bankFoot}
    vec3 p = vec3(site.x, ground, site.z) + side * (width * grown * position.x);
    float v = mix(-bottom, 1., position.y);
    card = vec3(.25 * (vec2(profile, row) + vec2(.5 + position.x * mirror, v)), v);
    p.y += rise * (v - .13);
    vec4 view = viewMatrix * vec4(p, 1.);
    gl_Position = projectionMatrix * view;
    if (grown <= .01) gl_Position = vec4(2., 2., 2., 1.);
    #ifdef USE_FOG
      vFogDepth = mix(-view.z, distanceM, .54) * (1. - .105 * smoothstep(820., 1940., distanceM));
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
    // Limit the anisotropic footprint to a single profile at the skyline.
    vec2 crownUV = card.xy + vec2(0., .25 * max(0., .09 - card.z));
    vec2 dx = clamp(dFdx(crownUV), -.045, .045);
    vec2 dy = clamp(dFdy(crownUV), -.045, .045);
    vec4 t = textureGrad(atlas, crownUV, dx, dy);
    float foot = bank * (1. - smoothstep(.095, .19, card.z));
    float alpha = max(foot, smoothstep(.105, .59, t.a));
    #ifdef BANK_MSAA
      if (alpha < .01) discard;
    #else
      float cutoff = fract(dot(floor(crownUV * 176.), vec2(.618, .319)));
      if (alpha < .1 + .8 * cutoff) discard;
    #endif
    vec3 crown = mix(t.rgb / max(.37, t.a), vec3(.5, .47, .31), foot);
    vec3 up = viewMatrix[1].xyz;
    vec3 forward = cross(across, up);
    if (forward.z < 0.) forward = -forward;
    vec3 n = normalize(.56 * forward + across * (2.*crown.r - 1.) + up * (2.*crown.g - .77));
    vec3 light = ambientLightColor;
    #if NUM_HEMI_LIGHTS > 0
      light += getHemisphereLightIrradiance(hemisphereLights[0], n);
    #endif
    #if NUM_DIR_LIGHTS > 0
      vec3 sun = directionalLights[0].direction;
      float warm = pow(max(0., -dot(forward, sun)), 4.) * crown.b;
      float wrapped = max(.0, .74 * dot(n, sun) + .26);
      light += directionalLights[0].color * (wrapped + vec3(.64, .48, .22) * warm);
    #endif
    gl_FragColor = vec4(albedo * light * (.49 * crown.b + .038), alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

export function foliage(atlas: Texture) {
  const material = new ShaderMaterial({
    name: 'Uferferne · Auenlicht',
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
    if (hasCoverage(renderer)) shader.defines = { ...shader.defines, BANK_MSAA: 1 }
  }
  return material
}
