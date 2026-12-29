import { hasCoverage } from '../world/coverage'
import {
  DoubleSide,
  MeshDepthMaterial,
  MeshLambertMaterial,
  RGBADepthPacking,
  type Texture,
  Vector2,
  Vector3,
  Vector4,
} from 'three'
import { atlasSize, reliefGap, reliefHeight, silhouettes } from './atlas'
import { fork } from './forms'
import {
  leafSpot,
  leafFront,
  leafBlend,
  treeGrowth,
  treeViews,
  endAttributes,
  foldShape,
} from './coverage'
import { levels } from './geometry'

const silhouetteHeight = silhouettes[0]![3] / atlasSize
const varyings = /* glsl */ `
  centroid varying vec2 treeUV;
  flat varying float coverage;
  varying vec3 leafSpot;
  flat varying float silhouetteLift;
  flat varying float leafy;
  flat varying float flipTree;
`

// detail stores fork influence, twig sway (-1 for wood), level and distance scale.
const shape = /* glsl */ `
  #include <uv_vertex>
  float d = length(treeViewerTime.xy - instanceMatrix[3].xz) * detail.w;
  vec2 fade = smoothstep(treeTransition.xz,treeTransition.yw,vec2(d));
  float fold = detail.z == ${levels.near}.0 ? fade.x : 0.;
  ${foldShape}
  vec2 flex = mix(detail.xy,endSurface.zw,fold);
`

const deformation = /* glsl */ `
  #include <begin_vertex>
  transformed = joint;
  treeUV = vMapUv;
  ${leafSpot('detail.w')}
  float coarse = step(treeTransition.y, d);
  coverage = detail.z == ${levels.near}.0 ? (1.-coarse)*(1.-fade.y) :
    detail.z == ${levels.middle}.0 ? coarse*(1.-fade.y) : fade.y;
  #ifndef TREE_COLOUR
    // On the Rhine only close trees cast a shadow. Ease out while they are
    // still in the casting batch, even though their colour pass stays solid.
    coverage = 1.-fade.x;
  #endif
  float height = length(instanceMatrix[1].xyz);
  float lift = clamp(2.90 / height - ${fork}, 0.0, 0.7);
  silhouetteLift = 0.0;
  leafy = step(0.0, flex.y);
  flipTree = 1.0;
  // A small fixed lean breaks up repeated silhouettes in long avenues.
  float lean = fract(dot(instanceMatrix[3].xz, vec2(0.528,0.217))) - 0.5;
  transformed.x += lean * 0.14 * max(0.0,joint.y - 0.32);
  if (detail.z == ${levels.far}.0) {
    silhouetteLift = lift * flex.x;
    flipTree = fract(dot(instanceMatrix[3].xz, vec2(0.217,0.319))) < 0.5 ? -1.0 : 1.0;
    transformed.x *= flipTree;
    transformed.xz = faceViewer() * transformed.xz;
  } else {
    transformed.y += lift * flex.x;
    if (flex.y > 0.0) {
      // A slow travelling gust in world space, then a smaller flutter at
      // the tips. Convert the wind direction back to each tree's local axes.
      float t = treeViewerTime.z;
      vec2 world = (instanceMatrix * vec4(joint, 1.0)).xz;
      float phase = dot(world, vec2(0.27, 0.14));
      float gust = sin(1.37*t - phase) + 0.42*sin(2.14*t - phase*0.68);
      float flutter = sin(4.3*t + dot(joint, vec3(61.,21.,46.)) + phase);
      vec2 wind = vec2(0.87, 0.45);
      vec2 local = vec2(dot(instanceMatrix[0].xz,wind),dot(instanceMatrix[2].xz,wind));
      float sway = flex.y * (1.0 - smoothstep(44.0, 100.0, d));
      transformed.xz += local * (sway * (0.0026*gust + 0.0007*flutter) / height);
      transformed.y += sway * 0.00078 * flutter;
    }
  }
  #ifdef TREE_COLOUR
    vec2 vanishing = treeHorizon;
    ${treeGrowth}
    coverage *= step(.0001,grown);
  #endif
`

const sampleAtlas = /* glsl */ `
  vec2 sampleUV = treeUV;
  // The two-triangle silhouette has no vertices at the fork. Apply
  // the inverse of the wood deformation to the texture instead.
  if (silhouetteLift > 0.0) {
    float y = treeUV.y / ${silhouetteHeight};
    float f = ${fork} + silhouetteLift;
    float shift = silhouetteLift * min(y / f, (1.0 - y) / (1.0 - f));
    sampleUV.y = (y - shift) * ${silhouetteHeight};
  }
  bool horizon = treeUV.y <= ${silhouetteHeight};
  vec2 dx = dFdx(vMapUv), dy = dFdy(vMapUv);
  // Don't sample adjacent atlas tiles, even for nearly edge-on twigs.
  float limit = (horizon ? 48.0 : 16.0) / ${atlasSize}.0;
  dx=clamp(dx,-limit,limit);
  dy=clamp(dy,-limit,limit);
  vec4 texel = textureGrad(map,sampleUV,dx,dy);
  diffuseColor *= texel;
`

// Use the ratio of projected area to squared edge length to soften streaks
// where a folded spray is seen almost edge-on. The ratio is scale invariant.
const cutout = /* glsl */ `
  if (leafy > 0.5 && !horizon) {
    float area = abs(dx.x*dy.y - dx.y*dy.x);
    float shape = area / max(dot(dx,dx) + dot(dy,dy), 1.e-12);
    diffuseColor.a *= 0.23 + 0.77 * smoothstep(0.0, 0.23, shape);
  }
  #if defined(ALPHA_TO_COVERAGE) && defined(TREE_MSAA)
    diffuseColor.a = smoothstep(0.14, 0.66, diffuseColor.a);
    float treeBlend = coverage;
    ${leafBlend}
  #else
    if (diffuseColor.a < 0.39) discard;
    if (coverage < 0.5) {
      // The shadow map and single-sample targets need a binary decision.
      vec3 q = fract(vec3(floor(treeUV * ${atlasSize}.0).xyx) * 0.1031);
      q += dot(q, q.yzx + 33.33);
      if (fract((q.x + q.y) * q.z) >= coverage * 2.0) discard;
    }
  #endif
`

// The light reaching RE_Direct has already passed through Three's shadow
// lookup. Wrap the terminator and transmit warm light through exposed leaves.
const lighting = /* glsl */ `
  #include <lights_lambert_pars_fragment>
  float openness;
  void treeDirect(const in IncidentLight light, const in vec3 p, const in vec3 n,
    const in vec3 viewDir, const in vec3 coat, const in LambertMaterial surface,
    inout ReflectedLight reflected) {
    if (leafy < 0.5) {
      RE_Direct_Lambert(light,p,n,viewDir,coat,surface,reflected);
      return;
    }
    float nl = dot(n,light.direction);
    float back = max(0.0,-dot(viewDir,light.direction));
    float exposure = smoothstep(0.46, 1.13, openness);
    float wrap = max(0., 0.81 * nl + 0.19);
    // Foliage facing away from the light has more crown between it and
    // the sun. This also approximates self-shadow beyond the shadow map.
    float shell = smoothstep(-0.44, 0.64, nl);
    float through = back * back * (0.17 + 0.81 * back * back) * exposure * (0.23 + 0.77*shell);
    vec3 scatter = vec3(wrap) + vec3(1.42,1.04,0.46) * through;
    reflected.directDiffuse += BRDF_Lambert(surface.diffuseColor) * light.color * scatter;
  }
  #undef RE_Direct
  #define RE_Direct treeDirect
`

export function treeMaterials(map: Texture, fade: { start: number; end: number }) {
  const material = new MeshLambertMaterial({
    map,
    vertexColors: true,
    side: DoubleSide,
    alphaTest: 0.39,
    alphaToCoverage: true,
  })
  const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking })
  const horizon = new Vector2(fade.start, fade.end)
  const viewerTime = new Vector3()
  const transition = new Vector4()
  treeViews.set(material, { viewer: viewerTime, horizon, ranges: transition })
  for (const pass of [material, depth]) {
    pass.onBeforeCompile = (shader, renderer) => {
      shader.uniforms.treeHorizon = { value: horizon }
      shader.uniforms.treeViewerTime = { value: viewerTime }
      shader.uniforms.treeTransition = { value: transition }
      shader.vertexShader =
        varyings +
        `
        ${endAttributes}
        attribute vec4 detail;
        uniform vec2 treeHorizon;
        uniform vec4 treeTransition;
        uniform vec3 treeViewerTime;
        mat2 faceViewer() {
          vec2 offset = treeViewerTime.xy - instanceMatrix[3].xz;
          if (dot(offset, offset) < 0.01) return mat2(1.0);
          vec2 dir = normalize(offset);
          return mat2(dir.y, -dir.x, dir.x, dir.y);
        }
      ` +
        shader.vertexShader
          .replace('#include <uv_vertex>', shape)
          .replace(
            '#include <beginnormal_vertex>',
            `
          #include <beginnormal_vertex>
          objectNormal = axisNormal;
          if (detail.z == ${levels.far}.0) {
            objectNormal.y = 0.0;
            objectNormal.xz = faceViewer()[1];
          }
        `,
          )
          .replace('#include <begin_vertex>', deformation)
          .replace(
            '#include <project_vertex>',
            `
          #include <project_vertex>
          if (coverage <= 0.0) gl_Position = vec4(2.,2.,2.,1.);
        `,
          )
      shader.fragmentShader =
        varyings +
        leafFront +
        shader.fragmentShader
          .replace('#include <map_fragment>', sampleAtlas)
          .replace('#include <alphatest_fragment>', cutout)
      if (pass === material) {
        shader.defines = { ...shader.defines, TREE_COLOUR: 1 }
        if (hasCoverage(renderer)) shader.defines = { ...shader.defines, TREE_MSAA: 1 }
        shader.vertexShader = shader.vertexShader.replace(
          '#include <color_vertex>',
          `
          #include <color_vertex>
          vColor.rgb = mix(color.rgb,endColor.rgb,fold) * mix(vec3(1.),instanceColor.rgb,detail.y < 0.? .32:1.);
        `,
        )
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <lights_lambert_pars_fragment>', lighting)
          .replace(
            '#include <normal_fragment_begin>',
            `
            #include <normal_fragment_begin>
            // Recover colour averaged with transparent black by the mip chain.
            diffuseColor.rgb /= max(texel.a, 0.24);
            if (leafy > 0.5) normal *= faceDirection;
            openness = vColor.g;
            if (horizon) {
              vec2 reliefUV = vec2(sampleUV.x, ${silhouetteHeight + reliefGap / atlasSize} + sampleUV.y * ${reliefHeight / silhouettes[0]![3]});
              vec4 relief = textureGrad(map,reliefUV,dx,dy);
              vec3 up = viewMatrix[1].xyz;
              vec3 right = cross(up,normal) * flipTree;
              vec2 slope = 2.0 * relief.xy - relief.aa;
              normal = normalize(normal*0.38 + right*slope.x + up*slope.y);
              float ao = 1.0 + 1.12*relief.b - relief.a;
              diffuseColor.rgb *= ao * vec3(0.86,1.0,0.98);
              openness *= 1.21 * relief.b;
            }
          `,
          )
      }
    }
  }
  return { material, depth, viewerTime, transition }
}
