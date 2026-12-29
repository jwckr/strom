import { hasCoverage } from '../world/coverage'
import {
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
} from 'three'
import { canopyAtlas } from '../fernhain/atlas'
import type { Crown } from './data'

const shared = /* glsl */ `
  centroid varying vec2 leaf;
  flat varying vec3 albedo;
  flat varying vec3 across;
`

const vertexShader = /* glsl */ `
  #include <fog_pars_vertex>
  attribute vec3 site;
  attribute vec2 crown;
  ${shared}
  void main() {
    vec2 delta = cameraPosition.xz - site.xz;
    vec3 side = vec3(delta.y, 0., -delta.x) / max(length(delta), .01);
    float seed = fract(dot(site.xz, vec2(.27148, .38867)));
    float tone = fract(dot(site.xz, vec2(.49773, .25813)));
    float mirror = seed > .5 ? 1. : -1.;
    // Broad crowns use the two broadleaved profiles of the atlas, slim ones the narrow profile.
    float profile = crown.y < .55 * crown.x ? 1. : tone > .5 ? 2. : 0.;
    leaf = .25 * vec2(profile + .5 + position.x * mirror, position.y);
    across = mat3(viewMatrix) * side * mirror;
    albedo = mix(vec3(.061, .128, .062), vec3(.13, .185, .056), tone) * (.8 + .34 * seed);
    // The lowest eighth of the card is a skirt below the ground.
    vec3 p = site + side * crown.y * position.x;
    p.y += (position.y - .13) * crown.x * 1.15;
    vec4 mvPosition = viewMatrix * vec4(p, 1.);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`

const fragmentShader = /* glsl */ `
  #include <common>
  #include <lights_pars_begin>
  #include <fog_pars_fragment>
  uniform sampler2D atlas;
  ${shared}
  void main() {
    // Stay within one profile of the atlas at every distance.
    vec4 t = textureGrad(atlas, leaf, clamp(dFdx(leaf), -.045, .045), clamp(dFdy(leaf), -.045, .045));
    float alpha = smoothstep(.12, .6, t.a);
    #ifdef CANOPY_MSAA
      if (alpha < .015) discard;
    #else
      if (alpha < .5) discard;
    #endif
    vec3 relief = t.rgb / max(.4, t.a);
    vec3 up = viewMatrix[1].xyz;
    vec3 facing = cross(across, up);
    if (facing.z < 0.) facing = -facing;
    vec3 n = normalize(.5 * facing + across * (2. * relief.r - 1.) + up * (2. * relief.g - .8));
    vec3 light = ambientLightColor;
    #if NUM_HEMI_LIGHTS > 0
      light += getHemisphereLightIrradiance(hemisphereLights[0], n);
    #endif
    #if NUM_DIR_LIGHTS > 0
      vec3 sun = directionalLights[0].direction;
      float rim = pow(max(0., -dot(facing, sun)), 4.) * relief.b;
      light += directionalLights[0].color * (max(0., .76 * dot(n, sun) + .24) + vec3(.6, .48, .22) * rim);
    #endif
    gl_FragColor = vec4(albedo * light * (.52 * relief.b + .03), alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

/** One quad per measured crown. All are drawn all the time: only the fog hides them. */
export function trees(crowns: Crown[]) {
  const geometry = new InstancedBufferGeometry()
  geometry.setAttribute(
    'position',
    new Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3),
  )
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  const site = crowns.flatMap(({ x, y, z }) => [x, y, z])
  const crown = crowns.flatMap(({ height, width }) => [height, width])
  geometry.setAttribute('site', new InstancedBufferAttribute(new Float32Array(site), 3))
  geometry.setAttribute('crown', new InstancedBufferAttribute(new Float32Array(crown), 2))
  geometry.instanceCount = crowns.length
  const atlas = canopyAtlas()
  const material = new ShaderMaterial({
    name: 'Hafenferne · Kronen',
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
  mesh.name = 'Hafenferne · Bäume auf der Lausward'
  mesh.matrixAutoUpdate = false
  mesh.frustumCulled = false // the quads leave the unit geometry in the shader
  mesh.renderOrder = 990
  mesh.visible = crowns.length > 0
  return {
    mesh,
    dispose() {
      geometry.dispose()
      material.dispose()
      atlas.dispose()
    },
  }
}
