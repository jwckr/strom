import { hasCoverage } from '../world/coverage'
import {
  DoubleSide,
  MeshDepthMaterial,
  MeshLambertMaterial,
  RGBADepthPacking,
  type Texture,
  Vector3,
  Vector4,
} from 'three'
import {
  leafSpot,
  leafFront,
  leafBlend,
  treeGrowth,
  treeViews,
  forestHorizon,
  endAttributes,
  foldShape,
} from '../trees/coverage'
import { size, profile, reliefSize, gap } from './atlas'

const common = /* glsl */ `
  centroid varying vec2 forestUv;
  flat varying float visibility;
  varying vec3 leafSpot;
  flat varying float distanceToTree;
  flat varying float part;
  flat varying float reversal;
  varying vec2 band;
  varying float openness;
`

const shape = /* glsl */ `
  #include <uv_vertex>
  vec2 towards = viewer.xy - instanceMatrix[3].xz;
  float metres = length(towards);
  float d = metres * detail.z;
  vec2 fade = smoothstep(ranges.xz,ranges.yw,vec2(d));
  float fold = detail.y == 0. ? fade.x : 0.;
  ${foldShape}
  float flex = mix(detail.x,endSurface.z,fold);
`
const begin = /* glsl */ `
  #include <begin_vertex>
  transformed = joint;
  forestUv = vMapUv;
  ${leafSpot('detail.z')}
  vec2 woodNormal = mat2(instanceMatrix[0].xz,instanceMatrix[2].xz)*axisNormal.xz;
  band = vec2(joint.y*instanceMatrix[1].y-.12,dot(paint,woodNormal)/length(instanceMatrix[0].xz));
  distanceToTree = d;
  float mature = smoothstep(5.,19.,instanceMatrix[1].y);
  float exposed = .36 + .64*mature;
  openness = exposed * smoothstep(.02,.94,joint.y);
  if (detail.y == 2.) openness = mix(.06,.9*exposed,joint.y);
  float coarse = step(ranges.y, d);
  visibility = detail.y == 0. ? (1.-coarse)*(1.-fade.y) : detail.y == 1. ? coarse*(1.-fade.y) : fade.y;
  part = detail.y > 1.5 ? 2. : step(0.,flex);
  float seed = fract(dot(instanceMatrix[3].xz, vec2(.271,.592)));
  reversal = seed < .5 ? -1. : 1.;
  float lean = (seed-.5)*max(0.,joint.y-.22);
  transformed.x += lean*.14;
  // Bend whole joints, preserving branch collars across both mesh levels.
  float curve = joint.y * sin(joint.y*6.28 + seed*6.28);
  transformed.x += curve * (detail.z>1. ? .087 : .032);
  #ifdef SOLID_WOOD
    if (detail.y == 1. && part == 0. && fade.y > 0.) {
      // The card interpolates the lean and bend of its top linearly down
      // to the foot. Express its horizontal axis in the rotated mesh frame.
      vec2 right = vec2(towards.y,-towards.x) / max(.01,metres);
      mat2 basis = mat2(instanceMatrix[0].xz,instanceMatrix[2].xz);
      vec2 local = (right * basis) / length(instanceMatrix[0].xz);
      float drift = (seed-.5)*.78*.14 + .032*sin(6.28 + seed*6.28);
      vec2 axis = local * reversal * (endPosition.x + endPosition.y * drift);
      // Line up the shaft and low forks before revealing the painted trunk.
      // Let higher limbs keep their place among the leaves. Once the card
      // covers the shaft, taper the whole wood instead of cutting holes.
      vec3 radius = joint - endPosition;
      float shaft = (1.-smoothstep(.35,.5,endPosition.y))*(1.-smoothstep(.02,.07,length(endPosition.xz)));
      float alignWood = smoothstep(0.,.5,fade.y)*shaft;
      transformed.xz = mix(transformed.xz,axis+radius.xz,alignWood);
      transformed -= radius * smoothstep(.5,1.,fade.y);
      visibility = coarse * (1.-step(1.,fade.y));
    }
  #endif
  if (part > 1.5) {
    vec2 dir = towards / max(.01,metres);
    transformed.xz = vec2(dir.y,-dir.x) * (transformed.x * reversal);
    ${forestHorizon}
    ${treeGrowth}
    visibility *= step(.0001,grown);
  } else if (flex > 0.) {
    // All flexible tips on a shoot share the same travelling gust, also in
    // the depth pass. Amplitude falls to zero before the distant silhouette.
    vec2 world = (instanceMatrix * vec4(joint,1.)).xz;
    float phase = dot(world,vec2(.24,.17));
    float wind = sin(1.47*viewer.z-phase) + .42*sin(2.35*viewer.z-.74*phase);
    float flutter = sin(4.7*viewer.z + phase + 12.*joint.y);
    float gain = (1.-smoothstep(19.,59.,d))*flex;
    vec2 dir = vec2(.87,.49);
    vec2 local = vec2(dot(instanceMatrix[0].xz,dir),dot(instanceMatrix[2].xz,dir));
    transformed.xz += local * (gain * (.0037*wind+.001*flutter) / instanceMatrix[1].y);
    transformed.y += gain * .0014 * flutter;
  }
`
const read = /* glsl */ `
  vec2 dx = dFdx(vMapUv), dy = dFdy(vMapUv);
  float limit = (part > 1.5 ? 38. : 13.) / ${size}.;
  dx=clamp(dx,-limit,limit);
  dy=clamp(dy,-limit,limit);
  vec4 sampleTree = textureGrad(map,forestUv,dx,dy);
  diffuseColor *= sampleTree;
`
const cutout = /* glsl */ `
  if (part == 1.) {
    float ratio=abs(dx.x*dy.y-dy.x*dx.y) / max(dot(dx,dx)+dot(dy,dy),1.e-12);
    diffuseColor.a *= mix(.24,1.,smoothstep(.0,.17,ratio));
  }
  float treeBlend = visibility;
  #ifdef SOLID_WOOD
    // Grow the painted wood from the foot to the forks. At half phase
    // the whole shaft is present and the mesh can start to contract.
    if (part > 1.5) {
      float height = forestUv.y * ${size}. / ${profile(0)[3]}.;
      if (height < .4) treeBlend = step(.4 + .25 * height,visibility);
    }
  #endif
  #if defined(ALPHA_TO_COVERAGE) && defined(FOREST_MSAA)
    // Let multisampling blend the two silhouettes at branch tips. Removing
    // entire fragments here creates bright one-pixel holes against the sky.
    diffuseColor.a = smoothstep(.105,.61,diffuseColor.a);
    ${leafBlend}
  #else
    if (diffuseColor.a < .34) discard;
    if (treeBlend < .62) {
      // Depth maps and single-sample targets need a binary decision.
      vec3 hash = fract(floor(forestUv.xyx * ${size}.) * .1031);
      hash += dot(hash,hash.yzx+33.33);
      if (fract((hash.x+hash.y)*hash.z) >= treeBlend/.62) discard;
    }
  #endif
`
const normal = /* glsl */ `
  #include <normal_fragment_begin>
  diffuseColor.rgb /= max(part>1.5 ? .68 : .37,sampleTree.a);
  if (part > 1.5) {
    vec2 uvRelief = vec2(forestUv.x,${(profile(0)[3] + gap) / size}+forestUv.y*${reliefSize / profile(0)[3]});
    vec4 r=textureGrad(map,uvRelief,dx,dy);
    vec3 up=viewMatrix[1].xyz;
    vec3 facing=normalize(vViewPosition);
    vec3 right=normalize(cross(up,facing))*reversal;
    vec2 slope = 2.*r.rg-r.aa;
    normal=normalize(.36*facing + slope.x*right + slope.y*up);
    diffuseColor.rgb *= (1. + 1.02*r.b - r.a) * vec3(.79,.88,.94);
    #ifdef SOLID_WOOD
      // The lower stem is brown ink. Match the oak bark's
      // mean albedo and root shade instead of tinting it as a dark canopy.
      float h = forestUv.y * ${size}. / ${profile(0)[3]}.;
      vec3 bark = sampleTree.rgb * vec3(1.,1.25,1.65) * mix(.3,.91,smoothstep(0.,.05,h));
      diffuseColor.rgb = mix(bark,diffuseColor.rgb,smoothstep(.32,.44,h));
    #endif
  } else if (part > .5) {
    normal *= faceDirection;
  } else {
    if (band.y > .05 && band.x < 1.6) {
      float chips = smoothstep(.042,.18,sampleTree.g);
      float rim = abs(band.x-.995-.12*(reversal*.5+chips-.5));
      float coverage = (1.-smoothstep(.285,.345,rim))*smoothstep(.09,.27,band.y);
      vec3 chalk = vec3(.79,.77,.67) * (.44+.56*chips);
      diffuseColor.rgb = mix(diffuseColor.rgb,chalk,coverage*(.35+.53*chips));
    }
    if(distanceToTree < 22.) {
    // Offset samples of linear luminance approximate the ridges on the
    // close trunk. No additional normal texture or tangent attribute.
    vec2 stepUv = vec2(1./${size}.,0.);
    float du = textureGrad(map,forestUv+stepUv,dx,dy).g-sampleTree.g;
    float dv = textureGrad(map,forestUv+stepUv.yx,dx,dy).g-sampleTree.g;
    vec3 up = viewMatrix[1].xyz;
    float gain = 2.6*(1.-smoothstep(8.,22.,distanceToTree));
    normal=normalize(normal+gain*(du*cross(up,normal)-dv*up));
    }
  }
`
// Wrap diffuse light around thin foliage and carry warm backlight through
// the exposed edges. Incident light has already passed the PCF shadow test.
const diffuse = /* glsl */ `
  #include <lights_lambert_pars_fragment>
  void forestDirect(const in IncidentLight light, const in vec3 p, const in vec3 n,
    const in vec3 viewDir, const in vec3 coat, const in LambertMaterial surface,
    inout ReflectedLight reflected) {
    // Approximate canopy shade where the moving shadow map ends.
    float falloff = part>1.5 ? 1. : smoothstep(24.,51.,distanceToTree);
    float shelter = 1.-falloff*(1.-smoothstep(.06,.88,openness));
    if (part < .5) {
      #ifdef SOLID_WOOD
        IncidentLight shaded = light;
        shaded.color *= mix(.09,1.,shelter);
        RE_Direct_Lambert(shaded,p,n,viewDir,coat,surface,reflected);
      #else
        RE_Direct_Lambert(light,p,n,viewDir,coat,surface,reflected);
      #endif
      return;
    }
    float nl=dot(n,light.direction);
    float back=max(0.,-dot(viewDir,light.direction));
    float transmission=back*back*(.12+.72*back*back)*smoothstep(.42,1.08,vColor.g);
    vec3 scatter=vec3(max(0.,.79*nl+.21)) + vec3(1.37,1.04,.52)*transmission;
    reflected.directDiffuse += BRDF_Lambert(surface.diffuseColor)*light.color*scatter*mix(.09,1.,shelter);
  }
  #undef RE_Direct
  #define RE_Direct forestDirect
`

export function materials(map: Texture, solidWood = false) {
  const surface = new MeshLambertMaterial({
    map,
    vertexColors: true,
    side: DoubleSide,
    alphaTest: 0.34,
    alphaToCoverage: true,
  })
  const depth = new MeshDepthMaterial({
    depthPacking: RGBADepthPacking,
    map,
    side: DoubleSide,
    alphaTest: 0.34,
  })
  const viewer = new Vector3()
  const ranges = new Vector4()
  treeViews.set(surface, { viewer, horizon: null, ranges })
  for (const pass of [surface, depth]) {
    if (solidWood) pass.defines = { ...pass.defines, SOLID_WOOD: 1 }
    pass.onBeforeCompile = (shader, renderer) => {
      shader.uniforms.viewer = { value: viewer }
      shader.uniforms.ranges = { value: ranges }
      shader.vertexShader =
        common +
        `
        ${endAttributes}
        attribute vec3 detail;
        attribute vec2 paint;
        uniform vec3 viewer;
        uniform vec4 ranges;
      ` +
        shader.vertexShader
          .replace('#include <uv_vertex>', shape)
          .replace(
            '#include <beginnormal_vertex>',
            '#include <beginnormal_vertex>\n objectNormal = axisNormal;',
          )
          .replace('#include <begin_vertex>', begin)
          .replace(
            '#include <project_vertex>',
            '#include <project_vertex>\n if (visibility <= 0.) gl_Position=vec4(2.,2.,2.,1.);',
          )
      shader.fragmentShader =
        common +
        leafFront +
        shader.fragmentShader
          .replace('#include <map_fragment>', read)
          .replace('#include <alphatest_fragment>', cutout)
      if (pass === surface) {
        if (hasCoverage(renderer)) shader.defines = { ...shader.defines, FOREST_MSAA: 1 }
        shader.vertexShader = shader.vertexShader.replace(
          '#include <color_vertex>',
          `
          #include <color_vertex>
          vColor.rgb = mix(color.rgb,endColor.rgb,fold) * mix(vec3(1.),instanceColor.rgb,detail.x < 0.? .21:1.);
        `,
        )
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <normal_fragment_begin>', normal)
          .replace('#include <lights_lambert_pars_fragment>', diffuse)
      }
    }
  }
  return { surface, depth, viewer, ranges }
}
