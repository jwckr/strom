import { hasCoverage } from '../world/coverage'
import {
  DataTexture,
  DoubleSide,
  MeshDepthMaterial,
  MeshLambertMaterial,
  LinearFilter,
  LinearMipmapLinearFilter,
  RGBAFormat,
  RGBADepthPacking,
  Uniform,
} from 'three'
import { streetShade, shadeShader } from './shade'
import { glass } from '../city/glass'
import { seeded } from '../world/path'
import { railCover, railLimit } from './railing'

/** Camera distance in metres at which the sprays on the hedges are gone.
 * index.ts drops them per tile, 96 m from the rider. The wide camera is
 * 7.4 m closer to a tile behind the rider. */
export const hedgeReach = 88
const float = (n: number) => n.toFixed(2)

// A single small spray with broken edges, rotated in space by the branches.
// The green channel carries sun flecks, the red channel is the cutout.
function spray() {
  const size = 192
  const pixels = new Uint8Array(size * size * 4)
  const random = seeded(1371)
  for (let branch = 0; branch < 23; branch++) {
    const a = branch * 2.4
    const radius = 60 * Math.sqrt(random())
    for (let i = 0; i < 40; i++) {
      const b = random() * Math.PI * 2
      const t = 27 * Math.sqrt(random())
      const x = 96 + radius * Math.cos(a) + t * Math.cos(b)
      const y = 96 + radius * Math.sin(a) + t * Math.sin(b)
      const c = Math.cos(b),
        s = Math.sin(b)
      const light = 90 + random() * 159
      for (let j = -5; j <= 5; j++)
        for (let k = -5; k <= 5; k++) {
          if ((j * c - k * s) ** 2 * 0.046 + (j * s + k * c) ** 2 * 0.24 > 1) continue
          const n = (Math.floor(x + k) + size * Math.floor(y + j)) * 4
          pixels[n] = 255
          pixels[n + 1] = light
        }
    }
  }
  const map = new DataTexture(pixels, size, size, RGBAFormat)
  map.generateMipmaps = true
  map.minFilter = LinearMipmapLinearFilter
  map.magFilter = LinearFilter
  map.needsUpdate = true
  return map
}

// Hedge sprays (seed 1) thin out from their leaf edges inwards and are gone
// before their tile drops them, see hedgeReach. All other foliage has seed 0.
const cutout = /*glsl*/ `
  varying vec4 vTrim;
  uniform sampler2D sprays;
  void clipLeaves(float metres){
    if(floor(vTrim.z+.5)==6.){
      float thin=floor(vTrim.w+.5)*smoothstep(${float(0.62 * hedgeReach)},${float(hedgeReach)},metres);
      if(texture2D(sprays,vTrim.xy).r<mix(.36,1.01,thin)) discard;
    }
  }
  bool isRailing(){
    return floor(vTrim.z+.5)==5.;
  }
  ${railCover}
`
// The shadow map keeps the plain cutout. It holds one depth per texel.
const railShadow = /*glsl*/ `
  void clipRailing(){
    if(isRailing() && railCover(vTrim.x*floor(vTrim.w+.5),vTrim.y,.001,.001)<.5) discard;
  }
`
const railing = (msaa: boolean) => /*glsl*/ `
  ${msaa ? '' : railLimit}
  float railing(){
    if(!isRailing()) return 1.;
    vec2 p=vec2(vTrim.x*floor(vTrim.w+.5),vTrim.y);
    vec2 dx=dFdx(p), dy=dFdy(p);
    // Root of the summed squares: as wide as the skewed footprint, at any angle.
    vec2 w=max(sqrt(dx*dx+dy*dy),vec2(.001));
    float cover=railCover(p.x,p.y,w.x,w.y);
    ${
      msaa
        ? `if(cover<.04) discard;
    return cover;`
        : `if(cover<railLimit(gl_FragCoord.x,gl_FragCoord.y,w.x,w.y)) discard;
    return 1.;`
    }
  }
`
const surfaces = /*glsl*/ `
  uniform bool uDusk;
  float cityNoise(vec2 p){
    vec3 q=fract(vec3(p.xyx)*vec3(.1031,.103,.0973));
    q+=dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
  }
  float cityBand(float d,float w,float aa){
    return 1.-smoothstep(w-aa,w+aa,abs(d));
  }
  ${shadeShader}
  ${glass}
  void frontage(inout vec3 base, inout vec3 glow, vec3 n){
    vec2 uv=vTrim.xy;
    float kind=floor(vTrim.z+.5);
    float seed=floor(vTrim.w+.5);
    vec2 pixel=max(fwidth(uv),vec2(.0001));
    float aa=max(pixel.x,pixel.y);
    vec3 world=cameraPosition-vViewPosition*mat3(viewMatrix);
    if(kind==0.){
      base*=.88+.12*smoothstep(.0,.18,uv.y);
    }else if(kind<3.5){
      vec3 eye=normalize(vViewPosition);
      vec3 view=transformDirectionByInverseViewMatrix(eye,viewMatrix);
      vec3 outward=transformNormalByInverseViewMatrix(n,viewMatrix);
      vec3 along=vec3(outward.z,0.,-outward.x);
      float facing=max(.03,dot(eye,n));
      vec3 ray=vec3(-dot(along,view),-view.y*.83,facing);
      float room=fract(seed*.38197);
      float fine=1.-smoothstep(.06,.22,aa);
      vec3 interior=cityRoom(uv*2.-1.,ray,room,false,fine);
      vec3 reflection=cityReflection(reflect(-view,outward),room,pow(1.-facing,3.),false);
      vec2 edge=min(uv,1.-uv);
      float frame=1.-smoothstep(.046-.45*aa,.046+.45*aa,min(edge.x,edge.y*1.25));
      float uprights=kind==2.?3.:2.;
      float mullion=cityBand(fract(uv.x*uprights+.5)-.5,.04,pixel.x*uprights*.52);
      float transom=kind==2.?0.:cityBand(uv.y-.71,.021,pixel.y*.52);
      frame=max(frame,max(mullion,transom)*fine);
      float shadow=.60+.40*smoothstep(.02,.24,min(edge.x,1.-uv.y));
      float occ=step(.59,fract(seed*.691));
      vec3 lamp=mix(vec3(.82,.36,.105),vec3(.64,.48,.29),fract(seed*.527));
      vec3 indirect=(.24+2.35*interior)*lamp*(.57+room*.76);
      if(uDusk)glow+=occ*indirect*(1.-frame)*shadow;
      base=mix(interior*.58+reflection*.68,base,frame)*shadow;
    }else if(kind==4.){
      if(uDusk)glow+=vec3(2.4,1.21,.38);
    }else if(kind==6.){
      vec2 leaf=texture2D(sprays,uv).rg;
      base*=.35+leaf.g*.84;
      glow+=base*(uDusk?.018:.11);
    }else if(kind==7.||kind==8.){
      // Grain is world-locked. The joints follow the kerb on both bends.
      vec2 tile=vec2(uv.x*seed,uv.y*5.);
      vec2 gap=abs(fract(tile)-.5);
      vec2 footprint=fwidth(tile);
      float mortar=smoothstep(.43,.50,max(gap.x,gap.y))*(1.-smoothstep(.2,.8,max(footprint.x,footprint.y)));
      if(kind==8.)base*=1.-.33*mortar;
      float grit=cityNoise(floor(world.xz*15.));
      base*=.94+.12*grit;
      if(world.z< -720.){
        vec2 light=groundLight(world.xz);
        float flecks=cityNoise(floor(world.xz*2.7));
        base*=1.-light.r*(.64+.24*flecks)*(uDusk?.36:1.);
        if(uDusk)glow+=base*light.g*vec3(.69,.33,.13);
      }
    }else if(kind==9.){
      float ivy=cityNoise(floor(vec2(world.x+world.z,world.y)*18.));
      base*=(.55+.72*ivy)*(.53+.47*uv.y);
    }
  }
`

export function materials() {
  const map = spray()
  const shade = streetShade()
  const dusk = new Uniform(false)
  const material = new MeshLambertMaterial({
    vertexColors: true,
    side: DoubleSide,
    // Alpha is 1 everywhere except on the railings.
    alphaToCoverage: true,
  })
  material.userData.roadLight = true
  const depth = new MeshDepthMaterial({ side: DoubleSide, depthPacking: RGBADepthPacking })
  for (const mat of [material, depth]) {
    mat.customProgramCacheKey = () => (mat === depth ? 'kaiser-depth-2' : 'kaiser-2')
    mat.onBeforeCompile = (program, renderer) => {
      program.uniforms.sprays = { value: map }
      program.uniforms.streetShade = { value: shade.map }
      program.uniforms.uDusk = dusk
      program.vertexShader =
        'attribute vec4 finish; varying vec4 vTrim;\n' +
        program.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\n vTrim=vec4(finish.xy/255.,finish.zw);',
        )
      if (mat === depth) {
        program.fragmentShader =
          cutout +
          railShadow +
          program.fragmentShader.replace(
            'void main() {',
            'void main() {\n clipLeaves(0.); clipRailing();',
          )
        return
      }
      const msaa = hasCoverage(renderer)
      program.fragmentShader =
        cutout +
        railing(msaa) +
        program.fragmentShader
          .replace('#include <map_fragment>', 'diffuseColor.a = iron;')
          .replace(
            '#include <normal_fragment_begin>',
            '#include <normal_fragment_begin>\n frontage(diffuseColor.rgb,totalEmissiveRadiance,normal);',
          )
          .replace(
            'void main() {',
            surfaces + '\nvoid main() {\n clipLeaves(length(vViewPosition));\n float iron = railing();',
          )
    }
  }
  return {
    material,
    depth,
    dusk,
    shade,
    dispose() {
      material.dispose()
      depth.dispose()
      map.dispose()
      shade.map.dispose()
    },
  }
}
