import { facadeCodes } from './facadeCodes'
import type { BufferGeometry } from 'three'
import type { Edge } from '../twin/relief'

// The four course codes below zooCorner. Coordinates in metres, with
// one datum on both sides of the roof break and across the split gable.
const { front, side, longWall, gable } = facadeCodes.eaves

const halfGable = 3.21
const walls: [Edge, number, number, number][] = [
  [[6243.11, -1901.98, 6231.23, -1895.8], longWall, 0, 13.39],
  [[6231.23, -1895.8, 6232.71, -1892.96], gable, 0, halfGable],
  [[6232.71, -1892.96, 6234.19, -1890.11], gable, halfGable, halfGable],
]

export function timber(x: number, z: number, u: number, v: number) {
  if (x < 6231 || x > 6244 || z < -1903 || z > -1892) return
  for (const [[a, b, c, d], kind, offset, columns] of walls)
    if (Math.max(Math.abs(x - a), Math.abs(z - b), Math.abs(u - c), Math.abs(v - d)) < 0.04)
      return { kind, offset, columns, base: 49.1, pitch: 1, brick: false }
}

// The red corner has no separate triangles for the attic openings.
// Match all three vertices against consecutive contours of the same slope.
type Point = [x: number, y: number, z: number]
const eaves: Point[] = [
  [2137.23, 27.6, -2356.22],
  [2156.5, 27.6, -2362.06],
  [2159.79, 27.6, -2370.19],
]
const bend: Point[] = [
  [2137.61, 31.02, -2357.91],
  [2155.25, 31.02, -2363.27],
  [2158.32, 31.02, -2370.84],
]
const ridge: Point[] = [
  [2137.44, 34.67, -2363.77],
  [2151.21, 34.67, -2367.94],
  [2153.29, 34.67, -2373.08],
]
const roofs = [front, side].map((kind, k) => {
  const [x, y, z] = eaves[k]
  const dx = eaves[k + 1][0] - x,
    dz = eaves[k + 1][2] - z
  const w = Math.hypot(dx, dz)
  const lower = [eaves[k], eaves[k + 1], bend[k], bend[k + 1]]
  const upper = [bend[k], bend[k + 1], ridge[k], ridge[k + 1]]
  return { kind, x, y, z, dx: dx / w, dz: dz / w, lower, upper }
})

export function mansard(
  { position: p, lightUV }: BufferGeometry['attributes'],
  i: number,
  bays: Int16Array,
) {
  if (p.getX(i) < 2137 || p.getX(i) > 2160 || p.getZ(i) < -2374 || p.getZ(i) > -2356) return false
  function fits(corners: Point[]) {
    for (let j = i; j < i + 3; j++) {
      const a = p.getX(j),
        b = p.getY(j),
        c = p.getZ(j)
      if (
        !corners.some(([x, y, z]) => Math.max(Math.abs(x - a), Math.abs(y - b), Math.abs(z - c)) < 0.04)
      )
        return false
    }
    return true
  }
  for (let j = i; j < i + 3; j++) if (lightUV?.getX(j) >= 0.5) return false
  for (const roof of roofs) {
    if (!fits(roof.lower) && !fits(roof.upper)) continue
    for (let j = i; j < i + 3; j++) {
      const along = (p.getX(j) - roof.x) * roof.dx + (p.getZ(j) - roof.z) * roof.dz
      bays[4 * j] = Math.round(128 * along)
      bays[4 * j + 1] = Math.round(128 * (p.getY(j) - roof.y))
      bays[4 * j + 2] = roof.kind
    }
    return true
  }
  return false
}

export const eavesShader = /* glsl */ `
  // Distance to a finite brace. Unlike a repeating pattern the four
  // diagonals end at different rails and never extend behind the trees.
  float brace(vec2 p,vec2 a,vec2 b){
    vec2 v=b-a;
    return length(p-a-v*clamp(dot(p-a,v)/dot(v,v),0.,1.));
  }
  vec3 timberWall(vec2 p,vec2 pixel,float kind){
    vec2 aa=clamp(pixel*.58,.002,.22);
    float x=p.x,y=p.y;
    float post,diagonal,field,limit;
    float rail=min(abs(y-1.42),abs(abs(y-1.34)-1.34));
    if(kind<${gable - 0.5}){
      post=min(min(abs(x-.59),abs(x-2.97)),min(abs(x-4.41),abs(x-5.86)));
      post=min(post,min(abs(x-7.19),min(abs(x-8.69),abs(x-10.43))));
      diagonal=min(brace(p,vec2(.73,2.68),vec2(2.86,0.)),brace(p,vec2(4.41,1.42),vec2(5.86,0.)));
      diagonal=min(diagonal,min(brace(p,vec2(5.86,0.),vec2(7.19,2.68)),brace(p,vec2(8.69,.39),vec2(10.3,2.68))));
      field=min(abs(x-3.69)-.66,min(abs(x-5.49)-.29,abs(x-7.94)-.7));
      limit=cityBand(x-5.51,5.02,aa.x);
    }else{
      // The gable is split down the ridge. Only the upper frame is visible.
      float u=abs(x-${halfGable});
      post=min(u,abs(u-2.98));
      diagonal=brace(vec2(u,y),vec2(.08,0.),vec2(2.98,1.42));
      field=abs(u-1.69)-.59;
      limit=1.;
    }
    float wood=max(cityBand(post,.084,aa.x),cityBand(rail,.083,aa.y));
    wood=max(wood,cityBand(diagonal,.078,length(aa)));
    float panel=cityBand(y-2.05,.63,aa.y)*(1.-smoothstep(-aa.x,aa.x,field));
    vec3 lime=vec3(.69,.685,.635)*(.62+.38*smoothstep(-.42,.16,y));
    lime*=1.-.36*smoothstep(2.66,3.13,y);
    // Estimate a narrow setback from the dark edges of the infill.
    float seam=min(post,min(rail,diagonal));
    float contact=1.-smoothstep(.06,.19+aa.x,seam);
    float lintel=1.-smoothstep(2.62,3.13,y);
    vec3 infill=mix(lime,vec3(.13,.129,.124)*mix(1.,.51,smoothstep(1.46,2.7,y)),panel);
    infill*=1.-.26*contact*lintel;
    vec3 oak=mix(vec3(.067,.051,.041),vec3(.17,.133,.107),smoothstep(.045,.109+aa.x,seam));
    vec3 frame=mix(infill,oak,wood);
    return mix(lime,frame,limit*cityBand(y-1.34,1.45,aa.y));
  }

  vec3 attic(vec2 p,vec2 pixel,float joint,float kind){
    vec2 aa=clamp(pixel*.58,.002,.24);
    float y=p.y;
    vec3 tile=vec3(.12,.115,.118)*(1.-.26*joint);
    vec3 trim=vec3(.81,.784,.72);
    // Roof glass catches the sky. Darken it directly under the reveal.
    vec3 pane=vec3(.057,.083,.115);
    if(kind>${front + 0.5}){
      // Three lights on the steep slope, two above, one near the ridge.
      vec2 d=abs(p-vec2(6.78,5.94));
      if(y<4.96)d=vec2(abs(abs(p.x-4.93)-1.36),abs(y-4.13));
      if(y<3.42)d=vec2(min(abs(abs(p.x-3.)-.78),abs(p.x-6.57)),abs(y-1.61));
      float h=y<3.42?.79:.45;
      float rim=cityBand(d.x,.6,aa.x)*cityBand(d.y,h,aa.y);
      float glass=cityBand(d.x,.49,aa.x)*cityBand(d.y,h-.1,aa.y);
      return mix(mix(tile,vec3(.28,.27,.25),rim),pane+vec3(.046,.065,.09),glass);
    }
    // The isolated light above the left end is clear in the orthophoto.
    vec2 skylight=abs(p-vec2(3.28,5.92));
    tile=mix(tile,vec3(.22,.235,.25),cityBand(skylight.x,.53,aa.x)*cityBand(skylight.y,.48,aa.y));
    tile=mix(tile,pane,cityBand(skylight.x,.43,aa.x)*cityBand(skylight.y,.38,aa.y));
    float x=abs(p.x-10.06);
    // White double lights and a low gable over the red parapet.
    float rake=6.27-.37*x-y;
    float slope=aa.y+.37*aa.x;
    float peak=smoothstep(-slope,slope,rake)*smoothstep(3.04-aa.y,3.04+aa.y,y);
    vec3 head=mix(vec3(.073,.073,.079),trim,cityBand(x,2.48,aa.x));
    float high=cityBand(x-1.37,.79,aa.x)*(1.-cityBand(x-1.37,.064,aa.x));
    high*=smoothstep(.26-slope,.26+slope,rake)*smoothstep(3.31-aa.y,3.31+aa.y,y);
    // The light verge is still legible in the original upper roof image.
    float topShade=1.-smoothstep(.18,.63,rake);
    head=mix(head,pane*(.81+.38*smoothstep(3.38,4.52,y)),high);
    head*=1.-.45*topShade;
    head=mix(head,trim,cityBand(rake-.07,.07,slope));
    tile=mix(tile,head,peak*cityBand(x,7.63,aa.x));
    float edge=x+.45*y-9.17;
    float apron=(1.-smoothstep(-aa.x-.45*aa.y,aa.x+.45*aa.y,edge))*cityBand(y-1.88,1.27,aa.y);
    float ribbon=cityBand(x,6.88,aa.x)*cityBand(y-1.26,.59,aa.y);
    float lower=max(cityBand(x-3.02,1.24,aa.x),cityBand(x-6.31,.45,aa.x));
    lower*=cityBand(y-1.26,.5,aa.y)*(1.-cityBand(x-3.02,.054,aa.x));
    // The white lower reveal sits back below the red parapet. Keep
    // both edges filtered as the rider looks along the roof plane.
    float recess=smoothstep(1.37,1.9,y);
    vec3 inset=mix(trim,pane*(.81+.41*smoothstep(.79,1.6,y)),lower);
    inset*=1.-.49*recess;
    float sill=cityBand(y-.666,.051,aa.y)*cityBand(x,6.97,aa.x);
    vec3 red=mix(vec3(.36,.039,.061),inset,ribbon);
    red*=1.-.34*smoothstep(2.65,3.16,y);
    red=mix(red,trim*.78,sill);
    float flashing=cityBand(y-3.1,.059,aa.y)*cityBand(x,7.77,aa.x);
    return mix(mix(tile,red,apron),vec3(.27,.26,.25),flashing);
  }
`
