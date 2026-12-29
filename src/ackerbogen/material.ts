import { hasCoverage } from '../world/coverage'
import { DoubleSide, MeshDepthMaterial, RGBADepthPacking, MeshLambertMaterial, Vector3 } from 'three'
import { grainMap, plants } from './atlas'

// Brush, cut straw, ears, broadleaf, bare soil, bale mantle, bale end,
// bark and coat all use one repeatable, neutral microtexture.
export const enum Kind {
  Solid,
  Cut,
  Wheat,
  Green,
  Soil,
  Straw,
  Spiral,
  Bark,
  Coat,
  Meadow,
}

const surface = /* glsl */ `
  vec2 st = fieldUv.xy;
  float mode = fieldUv.z;
  vec4 fine = texture2D(map,st*.51)-.5;
  vec4 mottled = texture2D(map,st*.08)-.5;
  float brightness = 1.;
  float coverage = fieldFade;
  if (mode>.5 && mode<3.5) {
    // st.x is in metres across the furrows. Align the texture exactly
    // with the depressions in the canopy. Filter at grazing incidence.
    float grass = step(2.5,mode);
    float across = st.x + .042*mottled.g + .023*fine.r;
    float width = fwidth(st.x);
    float lanes = abs(abs(fract(across/18.)-.5)*18.-.84);
    float groove = (1.-smoothstep(.096,.29+width*.6,lanes))/(1.+width*2.);
    float rows = cos(across*mix(16.53,8.27,grass))*(1.-smoothstep(.07,.34,width));
    float light = .21+.21*grass;
    float edge = sin(across*mix(16.53,8.27,grass))*(1.-smoothstep(.05,.26,width));
    brightness += light*rows + .074*edge - .57*groove + .39*fine.r + .71*fine.a + .69*mottled.a;
    brightness += .103*sin(st.y*.43+sin(st.x*.81)) + .085*cos(st.x*2.1) + .086*sin(st.x*.49+st.y*.22);
    diffuseColor.rgb *= vec3(1.+.21*mottled.a,1.,1.-.19*mottled.a);
  } else if (mode>3.5 && mode<4.5) {
    brightness += .54*fine.r + .77*fine.a + .86*mottled.a;
  } else if(mode>4.5 && mode<6.5){
    float angle = atan(st.y,st.x);
    float f = mode>5.5 ? length(st)*52.-angle*.159 : st.y*27.;
    float wave = cos(6.283*f)*(1.-smoothstep(.12,.6,fwidth(f)));
    brightness += .11*wave + .54*fine.r + .78*fine.g + .47*mottled.a;
    if(mode<5.5) brightness *= .88+.12*smoothstep(.002,.021,abs(abs(st.x)-.395));
  } else if(mode>8.5){
    // Worn margins dissolve into the terrain instead of a solid colour seam.
    coverage*=smoothstep(.0,.63,mode-9.+mottled.r*.25);
    brightness+=fine.r*.59 + mottled.a*1.1 + mottled.r*.31;
  } else if(mode>6.5){
    brightness += (mode>7.5?.22:.78)*(fine.r+.56*fine.b);
  }
  diffuseColor.rgb *= clamp(brightness,.32,1.71);
`

const crop = /* glsl */ `
  float d = distance(position.xz, viewer.xy);
  float phase = dot(position.xz,vec2(.63,-.38));
  float gust = sin(1.48*viewer.z + phase) + .36*sin(3.3*viewer.z+2.81*phase);
  float close = 1.-smoothstep(27.,81.,d);
  #include <begin_vertex>
  fieldUv=grain;
`

// Graphics cards may dither a partial alpha over neighbouring pixels. On dense
// grass that adds up to a dot pattern fixed to the screen. A whole number of
// samples leaves nothing to dither. Zero or one keeps the alpha as it is.
const wholeSamples = /* glsl */ `
  uniform float fieldSamples;
  float wholeSamples(const in float alpha) {
    return fieldSamples>1. ? floor(alpha*fieldSamples+.5)/fieldSamples : alpha;
  }
`

const cards = /* glsl */ `
  vec4 texel = textureGrad(map,fieldUv.xy,clamp(dFdx(fieldUv.xy),-.018,.018),
    clamp(dFdy(fieldUv.xy),-.018,.018));
  vec2 dx=dFdx(fieldUv.xy), dy=dFdy(fieldUv.xy);
  float planar=abs(dx.x*dy.y-dx.y*dy.x)/max(.00000001,dot(dx,dx)+dot(dy,dy));
  float cover = smoothstep(.1,.77,texel.a) * fieldUv.z * smoothstep(.004,.086,planar);
  #ifdef FIELD_AA
    // Intermediate alpha values can lock a whole distant crown to a
    // screen-space sample pattern. Choose the closest complete sample count.
    // Keep the original close-up and ease into the far edge while fading.
    if (crownSamples>1. && fieldUv.z<1.) {
      const float leafBlendStart = .76;
      const float nativeCoverageStart = .91;
      float t=fieldUv.z;
      float farCover=smoothstep(.13,.43,texel.a)*t*(1.-.14*(1.-t))*smoothstep(.004,.086,planar);
      float leaf=mix(farCover,cover,smoothstep(leafBlendStart,1.,t));
      float stepCover=floor(leaf*crownSamples+.5)/crownSamples;
      cover=mix(stepCover,cover,smoothstep(nativeCoverageStart,1.,t));
    }
    cover=wholeSamples(cover);
    if(cover<.045) discard;
    diffuseColor.a = cover;
  #else
    if(cover<.39) discard;
  #endif
  diffuseColor.rgb *= texel.rgb * (1.47/max(.12,texel.a));
`

// Transmission through the ears peaks when looking into the low sun.
// Evaluate the lobe after the shadow test so the rider can shade a plant.
const transmission = /* glsl */ `
  #include <lights_lambert_pars_fragment>
  void grainLight(const in IncidentLight light, const in vec3 p, const in vec3 n,
    const in vec3 viewDir, const in vec3 coat, const in LambertMaterial surface,
    inout ReflectedLight reflected) {
    RE_Direct_Lambert(light,p,n,viewDir,coat,surface,reflected);
    float forward=max(0.,-dot(viewDir,light.direction));
    float glow=forward*forward*forward*(.08+.18*step(fieldUv.y,.5));
    reflected.directDiffuse+=glow*light.color*BRDF_Lambert(surface.diffuseColor)*vec3(1.,.86,.58);
  }
  #undef RE_Direct
  #define RE_Direct grainLight
`

export const reach = { stand: 194, edge: 92, close: 36, trees: 492, farm: 265 }
export function materials() {
  const viewer = new Vector3()
  const grain = grainMap(),
    atlas = plants()
  // Movie and canvas can use different sample counts, even with the same
  // shader. Share one GPU query per output across all the field layers.
  const counts = new WeakMap<object, number>()
  const samples = { value: 0 }
  function layer(sprays: boolean, range: number) {
    const m = new MeshLambertMaterial({
      map: sprays ? atlas : grain,
      vertexColors: true,
      side: DoubleSide,
      alphaToCoverage: true,
    })
    m.customProgramCacheKey = () => 'Ackerbogen-' + sprays
    const crown = sprays && range === reach.trees
    const field = range === reach.close || range === reach.stand
    if (crown || field)
      m.onBeforeRender = (renderer) => {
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
    m.onBeforeCompile = (shader, renderer) => {
      shader.uniforms.viewer = { value: viewer }
      shader.uniforms.endRange = { value: range }
      const aa = hasCoverage(renderer)
      if (aa) shader.defines = { ...shader.defines, FIELD_AA: 1 }
      // Layers share programs. Set other uniforms explicitly to zero so
      // an adjoining row of leaves never inherits the treatment of the grass.
      if (sprays) shader.uniforms.crownSamples = crown ? samples : { value: 0 }
      shader.uniforms.fieldSamples = field ? samples : { value: 0 }
      const io = 'centroid varying vec3 fieldUv;\n'
      const begin =
        crop +
        `
        float fade = 1.-smoothstep(.66*endRange,endRange,d);
      ` +
        (sprays
          ? `
        transformed.xz += vec2(.082,-.044)*grain.z*gust*close;
        fieldUv.z=fade;
      `
          : `
        if(grain.z>1.5 && grain.z<3.5)
          transformed.y += .035*gust*close;
        fieldFade = fade;
      `)
      const varying = io + (sprays ? '' : 'varying float fieldFade;\n')
      shader.vertexShader =
        varying +
        'attribute vec3 grain; uniform vec3 viewer; uniform float endRange;\n' +
        shader.vertexShader.replace('#include <begin_vertex>', begin)
      shader.fragmentShader =
        varying +
        (sprays ? 'uniform float crownSamples;\n' : '') +
        wholeSamples +
        shader.fragmentShader
          .replace(
            '#include <map_fragment>',
            sprays
              ? cards
              : surface +
                  `
          #ifdef FIELD_AA
            coverage=wholeSamples(coverage);
            if (coverage<.04) discard;
            diffuseColor.a=coverage;
          #else
            if(coverage<.35) discard;
          #endif
        `,
          )
          .replace(
            '#include <normal_fragment_begin>',
            `
          #include <normal_fragment_begin>
          normal *= faceDirection;
          ${
            sprays
              ? ''
              : `
            normal = normalize(normal + mat3(viewMatrix)*vec3(fine.r,.0,fine.b)*.32);
          `
          }
        `,
          )
      if (sprays)
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <lights_lambert_pars_fragment>',
          transmission,
        )
    }
    return m
  }
  const stands = layer(false, reach.stand),
    edges = layer(true, reach.edge),
    objects = layer(false, reach.farm),
    hedges = layer(true, reach.trees),
    close = layer(true, reach.close)
  const depth = new MeshDepthMaterial({ map: atlas, alphaTest: 0.4, depthPacking: RGBADepthPacking })
  // Three maps alphaToCoverage to a 0.5 alpha test in the depth pass.
  // On solid objects the grain alpha is noise, never a cutout mask.
  const solidDepth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking })
  solidDepth.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', '')
  }
  depth.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'attribute vec3 grain;\n' +
      shader.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\n vMapUv=grain.xy;')
  }
  return {
    depth,
    solidDepth,
    viewer,
    stands,
    edges,
    objects,
    hedges,
    close,
    dispose() {
      for (const m of [stands, edges, objects, hedges, close, depth, solidDepth, grain, atlas])
        m.dispose()
    },
  }
}
