import { MeshStandardMaterial, type Texture } from 'three'
import { grain } from './grain'

const varying = /* glsl */ `
  varying vec2 roadST, localXZ, siteXZ;
  varying vec4 finish;
`

const helpers = /* glsl */ `
  uniform sampler2D minerals;
  #ifdef CITY_STENCIL
    uniform sampler2D routeStencil;
  #endif

  // Coverage of a narrow stripe, including the sub-pixel case.
  float stripe(float d, float halfWidth, float pixel) {
    vec2 ends = clamp((vec2(halfWidth, -halfWidth) - d) / max(pixel,.001) + .5, 0., 1.);
    return ends.x - ends.y;
  }
`

const albedo = /* glsl */ `
  float metres = length(vViewPosition);
  float nearWeight = 1. - smoothstep(7., 27., metres);
  // All fine frequencies complete an integer number of turns per 32 m.
  // Local coordinates retain the grain at the far end of the 37 km lap.
  vec4 chips = texture2D(minerals, localXZ * (25./32.));
  vec4 stone = texture2D(minerals, mat2(5.,3.,-3.,5.) * localXZ / 32.);
  vec4 repairs = texture2D(minerals, mat2(2.,-3.,3.,2.) * localXZ / 32.);
  float age = texture2D(minerals, siteXZ * .019).g;
  float dust = texture2D(minerals, mat2(.132,.071,-.071,.132) * siteXZ).g;
  float grit = (chips.r-.5)*1.48 + (chips.b-.5)*.51 + (stone.r-.5)*.57;
  float mottling = (age-.5)*.38 + (dust-.5)*.28 + (chips.g-.5)*.24;
  float u = roadST.x, s = roadST.y;
  vec2 pixel = max(fwidth(roadST),vec2(.0001));
  // Below zero the surface is compacted gravel: down to -1 for the lane,
  // on to -2 for the older, trodden footpath beside it.
  float urban = max(finish.y,0.), gravel = clamp(-finish.y,0.,1.), footway = clamp(-finish.y-1.,0.,1.);
  float sharedPaint = finish.z, deck = finish.w;
  float relief, grainRoughness;
  vec3 colour;

  if (finish.x > 0.) {
    float edge = finish.x - abs(u);
    float ragged = (chips.g-.5)*.054 + (stone.r-.5)*.034;
    float rim = 1. - smoothstep(.015,.39,edge+(dust-.5)*.24+ragged);
    float binder = 1.-smoothstep(.0,.047,edge+ragged*.35);
    float sand = rim * (1.-.6*urban) * (1.-deck);
    float singleTrack = abs(u) - .32;
    float pathOffset = mix(singleTrack, abs(u)-1.4, smoothstep(1.7,2.4,finish.x));
    float polished = (1.-smoothstep(.045,.52,abs(pathOffset + (stone.g-.5)*.38))) * (.32+.85*dust);
    float fissure = repairs.a * smoothstep(.35,.74,age+.24*(dust-.5)) * (1.-deck) * (1.-gravel);
    float pale = smoothstep(.59,.82,dust + .15*(chips.g-.5));

    // Older, warm-grey binder on the floodplain and cooler dense asphalt
    // on the bridge decks. The two wheel paths are slightly burnished.
    colour = mix(vec3(.139,.129,.114), vec3(.108,.108,.107), urban);
    colour = mix(colour, vec3(.084,.092,.098), deck);
    colour += pale * vec3(.019,.016,.012) + sand * vec3(.052,.037,.019);
    colour *= max(.19, 1. + mottling + grit*(.82+.31*rim) - .095*polished);
    colour *= (1.-.50*fissure) * (1.-.28*binder);
    relief = grit*.0022 + (chips.g-.5)*.0015 - .0028*fissure;
    grainRoughness = .924 - .084*polished - .16*fissure + .13*grit;

    // Limestone fines rolled into the path, with loose chips along the
    // edges, two paler tracks and darker damp patches. Weathered pink-grey
    // and littered with single leaves on the footpath under the trees.
    if (gravel > 0.) {
      vec4 gravelly = texture2D(minerals, mat2(7.,4.,-4.,7.) * localXZ / 32.);
      float loose = smoothstep(.55,.8,gravelly.r + .22*(chips.g-.5)) * (.3+.7*rim);
      float damp = smoothstep(.5,.8,age + .42*(dust-.5) + .2*(stone.g-.5));
      vec3 fines = mix(vec3(.375,.306,.207), vec3(.292,.24,.178), footway);
      fines *= max(.3, 1. + .95*mottling + .38*grit + .42*(gravelly.g-.5) + .1*polished - .24*damp - .2*rim);
      fines += loose * vec3(.085,.078,.064) * nearWeight;
      float leaf = smoothstep(.735,.775,gravelly.b*.42 + gravelly.r*.5 + .3*(dust-.35)) * mix(.5*rim,.85,footway);
      fines = mix(fines, mix(vec3(.15,.083,.032),vec3(.215,.141,.051),chips.b), leaf * nearWeight);
      colour = mix(colour, fines, gravel);
      relief = mix(relief, grit*.0024 + loose*.0016 + (gravelly.g-.5)*.004, gravel);
      grainRoughness = mix(grainRoughness, .97, gravel);
    }

    // Occasional saw-cut infills. Vary position, width, angle and age
    // independently of the repeating aggregate. Feather subpixel seals.
    float cell = floor(s/51.);
    vec3 seed = fract(vec3(.75487,.56984,.43164)*cell + vec3(.73,.09,.63));
    float crossRoad = u - (seed.x-.5)*1.95;
    float run = mod(s,51.) - (10.+31.*seed.y) + crossRoad*(seed.z-.55)*.32;
    vec2 cuts = abs(vec2(crossRoad,run)) - vec2(.28+.33*seed.y,.36+1.23*seed.x);
    float cut = max(cuts.x,cuts.y) + ragged*.55;
    float footprint = max(pixel.x,pixel.y);
    float infill = (1.-deck)*(1.-gravel)*nearWeight*smoothstep(.45,.7,seed.z);
    float seal = stripe(cut,.014,footprint);
    float laid = 1.-smoothstep(-.01-footprint,.01+footprint,cut);
    colour = mix(colour, colour.bgr * (.74+.12*seed.y), laid * infill);
    colour *= 1.-seal*infill*.42;
    grainRoughness -= infill*(.07*laid+.17*seal);
    relief += infill*(.001*laid - .0015*seal);

    // Worn divider on the broad two-way approach and narrow safety lines
    // on the decks. These are part of the wearing course, never decals.
    float wobble = .012*(chips.g-.5) + .004*(chips.b-.5);
    float dash = stripe(mod(s+2.25,4.5)-2.25, .66+wobble, pixel.y);
    dash = mix(dash,.293,smoothstep(.55,2.8,pixel.y));
    #ifdef CITY_STENCIL
      // Separate two-way markings only at junctions. Keep both wheels and
      // arrows in the material so there is no floating decal on a ramp.
      vec2 symbol = vec2((abs(u)-.91)/1.18,(s-finish.z)/2.16);
      symbol.y *= sign(u);
      float centre = texture2D(routeStencil,symbol+.5).r;
      centre *= (1.-smoothstep(.42,.64,max(abs(symbol.x),abs(symbol.y))));
      centre *= 1.-smoothstep(15.,35.,metres);
      float leaf = smoothstep(.682,.759,stone.g+.24*(chips.r-.5)) * rim;
      colour += (1.-deck)*(1.-urban)*leaf*vec3(.118,.068,.018);
      colour *= 1.-(.20+.12*age)*rim*urban;
      // Darker binder at the long joints of the machine-laid deck.
      float sealLine = stripe(u+1.13+wobble*1.6,.01,pixel.x);
      colour *= 1.-.25*sealLine*deck*nearWeight;
    #else
      float centre = stripe(u+wobble,.048,pixel.x) * dash * sharedPaint;
    #endif
    float side = stripe(edge-.148+wobble,.032,pixel.x) * deck;
    float paint = max(centre,side) * clamp(.82+.41*(chips.g-.5)+.46*grit,.13,1.);
    paint *= (1.-smoothstep(68.,145.,metres)) * (1.-gravel);
    colour = mix(colour, vec3(.605,.564,.45) * (1.+.39*grit), paint);
    relief += paint*.001;

    // Expansion strips just before and after the abutments. Only the
    // approach faces interpolate the deck weight from zero to one.
    float joint = abs(deck-.965)*4.;
    float spread = min(.065,pixel.y);
    float steel = stripe(joint,.053,spread)*nearWeight;
    float rubber = stripe(joint,.028,spread)*nearWeight;
    colour = mix(colour,vec3(.118,.122,.119)*(1.+.32*grit),steel);
    colour *= 1.-.78*rubber;
    grainRoughness -= .32*steel*(1.-rubber);
    relief -= .003*rubber;
  } else {
    float d = u;
    float bed = (stone.r-.5)*1.34 + (repairs.r-.5)*.97 + .57*grit;
    float soil = smoothstep(.17,.55,d + .18*(stone.g-.5));
    colour = mix(vec3(.235,.198,.142),vec3(.118,.095,.059),soil);
    colour *= max(.21, 1.+bed+mottling);
    relief = bed * .0055;
    grainRoughness = .96;

    // Sawn 1 m stones, recessed joints and small cast drain slots. The
    // heavily foreshortened joints merge into the kerb in the distance.
    float block = urban * smoothstep(.015,.026,d) * (1.-smoothstep(.166,.18,d));
    float seam = stripe(fract(s+.5)-.5,.007,pixel.y) * nearWeight;
    float tone = fract(sin(mod(floor(s),113.)*31.687)*173.55)-.5;
    vec3 granite = vec3(.309,.287,.246) * max(.2,1.+grit*.52+mottling+tone*.18*nearWeight-.57*seam);
    float along = mod(s+16.,32.)-16.;
    float grate = stripe(d-.1,.059,pixel.x)*stripe(along,.245,pixel.y)*nearWeight;
    float slot = stripe(mod(s,.045)-.0225,.0105,pixel.y)*stripe(d-.1,.044,pixel.x);
    vec3 iron = vec3(.085,.075,.061)*(1.+.32*grit-.91*slot);
    colour = mix(colour,mix(granite,iron,grate),block);
    relief = mix(relief,.0018*grit-.006*seam-.004*grate*slot,block);
    grainRoughness -= .24*grate*block;
    colour *= .58+.42*smoothstep(.0,.058,d);
    colour = mix(colour,vec3(.045,.041,.039)*(1.+grit*.62),deck);
    #ifdef CITY_STENCIL
      // Short clumps spill over the gravel by different amounts. The outer
      // edge lives on the shoulder, clear of the running surface.
      float growth = .095*(dust-.5) + .064*(chips.g-.5) + .09*(stone.g-.5);
      float edge = d + growth + (.021*grit) + (repairs.r-.5)*.045;
      float green = smoothstep(.211,.319,edge);
      float speckle = smoothstep(.152,.38,edge)*smoothstep(.59,.805,chips.r);
      vec3 cut = mix(vec3(.086,.126,.032),vec3(.087,.157,.041),age);
      cut = mix(cut, vec3(.224,.211,.075), speckle);
      cut *= clamp(.89 + .42*grit + .38*(dust-.5),.44,1.9);
      // Beside the gravel the fines spill over a trodden, half bare sward.
      float bare = gravel * smoothstep(.4,.66,dust*.55 + stone.g*.33 + age*.2 + .1*(chips.r-.5));
      vec3 worn = mix(vec3(.172,.133,.08), vec3(.142,.133,.05), smoothstep(.35,.6,stone.r));
      cut = mix(cut * mix(vec3(1.),vec3(1.12,.9,.95),gravel), worn*(1.+.55*grit+mottling), bare*.86);
      vec3 spill = vec3(.33,.27,.185) * max(.3,1.+.45*grit+mottling);
      colour = mix(colour, spill, gravel*.75);
      colour = mix(colour,cut,green*(1.-urban));
    #endif
  }
  diffuseColor.rgb *= colour;
`

const bump = /* glsl */ `
  vec3 gx = dFdx(-vViewPosition), gy = dFdy(-vViewPosition);
  vec3 tx = cross(gy,normal), ty = cross(normal,gx);
  float det = dot(gx,tx);
  vec3 gradient = dFdx(relief)*tx + dFdy(relief)*ty;
  normal = normalize(normal - nearWeight*sign(det)*gradient/max(abs(det),1.e-6));
`

export function pavement(stencil?: Texture) {
  const map = grain()
  const material = new MeshStandardMaterial()
  material.userData.roadLight = true
  material.name = 'Deichweg · Walzasphalt und Bankett'
  if (stencil) {
    material.name = 'Rheinufer · Radweg und Naturstein'
    material.defines = { ...material.defines, CITY_STENCIL: 1 }
    material.addEventListener('dispose', () => stencil.dispose())
  }
  material.onBeforeCompile = (shader) => {
    shader.uniforms.minerals = { value: map }
    if (stencil) shader.uniforms.routeStencil = { value: stencil }
    shader.vertexShader =
      varying +
      'attribute vec4 paving;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
       localXZ = position.xz - floor(cameraPosition.xz / 32.) * 32.;
       siteXZ = position.xz;
       roadST = uv;
       finish = paving;`,
      )
    shader.fragmentShader =
      varying +
      helpers +
      shader.fragmentShader
        .replace('#include <map_fragment>', albedo)
        .replace(
          '#include <roughnessmap_fragment>',
          'float roughnessFactor = clamp(grainRoughness,.62,1.);',
        )
        .replace('#include <normal_fragment_maps>', bump)
  }
  material.addEventListener('dispose', () => map.dispose())
  return material
}
