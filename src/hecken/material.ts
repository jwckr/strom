import { hasCoverage } from '../world/coverage'
import {
  DoubleSide,
  MeshDepthMaterial,
  MeshLambertMaterial,
  RGBADepthPacking,
  type Texture,
  Vector3,
} from 'three'

const varyings = /* glsl */ `
  centroid varying vec2 hedgeUv;
  varying float hedgeFade;
`
const growth = /* glsl */ `
  #include <begin_vertex>
  hedgeUv = vMapUv;
  float metres = distance(position.xz, riderTime.xy);
  float limit = growth.y * 255.;
  hedgeFade = 1. - smoothstep(limit * .65, limit, metres);
  // A breeze runs across neighbouring branches. The much shorter ripple
  // is confined to the tips. Pinned cut wood has growth.x == 0.
  float t = riderTime.z;
  float phase = dot(position.xz,vec2(.48,.25));
  float gust = sin(1.51*t - phase) + .38 * sin(2.27*t - .71*phase);
  float rattle = sin(4.6*t + dot(position, vec3(7.,4.,-5.)));
  float weight = growth.x * (1.-smoothstep(20.,61.,metres));
  transformed += weight * (vec3(.018,.002,.009)*gust + vec3(.004,.006,-.003)*rattle);
`
const sample = /* glsl */ `
  vec2 du = dFdx(vMapUv), dv = dFdy(vMapUv);
  vec4 leaf = textureGrad(map, hedgeUv, clamp(du,-.015,.015), clamp(dv,-.015,.015));
  // Fade edge-on slivers. The two sides of a bent twig will usually
  // reach grazing incidence at different times.
  float shape = abs(du.x*dv.y-du.y*dv.x) / max(1.e-12,dot(du,du)+dot(dv,dv));
  bool solid = hedgeUv.y > .75 && mod(4.*hedgeUv.x,2.)>1.;
  float a = leaf.a * (solid ? 1. : smoothstep(.015,.205,shape));
  #ifdef LAMBERT
    // The side camera sits 2.8 m to the left on this part of the course.
    // Open a sight line near the lens without cutting a hole in the shadow.
    float eye = smoothstep(1.45,2.4,length(vViewPosition));
  #else
    float eye = 1.;
  #endif
  float fade = hedgeFade * eye;
  #if defined(ALPHA_TO_COVERAGE) && defined(HEDGE_MSAA)
    diffuseColor.a = smoothstep(.08,.72,a) * fade;
    if (diffuseColor.a < .04) discard;
  #else
    if (a * fade < .35) discard;
  #endif
`

// Wrap diffuse light around thin foliage and add a broad, weak waxy
// highlight. Use Three's incident light *after* its directional shadow test.
const lighting = /* glsl */ `
  #include <lights_lambert_pars_fragment>
  void hedgeLight(const in IncidentLight light, const in vec3 p, const in vec3 n,
    const in vec3 viewDir, const in vec3 coat, const in LambertMaterial surface,
    inout ReflectedLight reflected) {
    float sun = dot(n,light.direction);
    float back = max(0.,-dot(viewDir,light.direction));
    float spec = pow(max(0.,dot(n,normalize(light.direction+viewDir))),18.);
    vec3 scatter = vec3(max(.0,.84*sun+.16)) + vec3(.36,.29,.12)*back*back*back;
    reflected.directDiffuse += light.color * (BRDF_Lambert(surface.diffuseColor)*scatter
      + (.025*spec*max(0.,sun)) * surface.diffuseColor.g);
  }
  #undef RE_Direct
  #define RE_Direct hedgeLight
`

export function materials(map: Texture) {
  const material = new MeshLambertMaterial({
    map,
    side: DoubleSide,
    vertexColors: true,
    alphaTest: 0.35,
    alphaToCoverage: true,
  })
  const depth = new MeshDepthMaterial({ map, depthPacking: RGBADepthPacking })
  const riderTime = new Vector3()
  for (const pass of [material, depth]) {
    pass.onBeforeCompile = (shader, renderer) => {
      shader.uniforms.riderTime = { value: riderTime }
      shader.vertexShader =
        varyings +
        'attribute vec2 growth; uniform vec3 riderTime;\n' +
        shader.vertexShader.replace('#include <begin_vertex>', growth)
      shader.fragmentShader =
        varyings +
        shader.fragmentShader
          .replace('#include <map_fragment>', sample)
          .replace('#include <alphatest_fragment>', '')
      if (pass === material) {
        if (hasCoverage(renderer)) shader.defines = { ...shader.defines, HEDGE_MSAA: 1 }
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <lights_lambert_pars_fragment>', lighting)
          .replace(
            '#include <normal_fragment_begin>',
            /* glsl */ `
            #include <normal_fragment_begin>
            // Keep the outward normal across a fold, even on the back of
            // the sheet. Two components of detail survive in the mip chain.
            vec3 fibre = leaf.rgb / max(.11,leaf.a);
            vec2 slope = fibre.xy * 2. - 1.;
            normal = normalize(normal*faceDirection + mat3(viewMatrix)*vec3(slope, -.5*slope.x));
            diffuseColor.rgb *= fibre.z * 1.36 * vec3(.71+.48*fibre.z,1.,1.26-.36*fibre.z);
          `,
          )
      }
    }
  }
  return { material, depth, riderTime }
}
