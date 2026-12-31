import { facadeCodes } from './facadeCodes'
import type { Edge } from '../twin/relief'

// The short codes immediately below the two dormer codes in elevations.ts.
// The high windows are isolated, never repeat them down to street level.
const { bands, highWindow, highTransom, leftWindow, rightWindow, side, gable, obscured } =
  facadeCodes.porches

type Facet = {
  edge: Edge
  brick: boolean
  kind: number
  base: number
  pitch: number
  columns: number
  offset: number
}

// Gräulinger Straße. Street-facing gable, then left end of the house
// behind it. The ground-floor window alternates sides in each pair.
const row: [Edge, number, number][] = [
  [[6370.96, -1044.16, 6371.62, -1042.02], 6372.33, -1045.48],
  [[6369.8, -1047.95, 6370.46, -1045.8], 6370.68, -1050.87],
  [[6367.76, -1054.61, 6368.42, -1052.46], 6369.08, -1056.1],
  [[6366.54, -1058.61, 6367.2, -1056.46], 6367.54, -1061.13],
  [[6364.48, -1065.32, 6365.14, -1063.17], 6365.93, -1066.39],
  [[6363.31, -1069.14, 6363.97, -1066.99], 6364.27, -1071.79],
]
const facets: Facet[] = []
const profile = { brick: true, base: 36.69, pitch: 1, columns: 1, offset: 0 }

// The first corner leans by 10 cm. Its outermost vertex is at the foot.
let end = [6373.88, -1040.42]
for (const [i, [edge, a, b]] of row.entries()) {
  const [x, z, u, v] = edge
  // All six returns run 1.70 m back to the main wall. Match the actual
  // corners within the survey tolerance, including across tile boundaries.
  facets.push(
    { ...profile, edge, kind: i === 4 ? obscured : gable },
    { ...profile, edge: [x + 1.62, z - 0.5, x, z], kind: side },
    { ...profile, edge: [u, v, u + 1.62, v - 0.5], kind: side },
    {
      edge: [a, b, end[0], end[1]],
      brick: true,
      kind: i % 2 ? leftWindow : rightWindow,
      base: 33.83,
      pitch: 3,
      columns: 2,
      offset: 0,
    },
  )
  end = [a, b]
}

// The lean separates the first skirt from the rest of the front.
facets.push({
  edge: [6373.24, -1042.52, 6373.88, -1040.42],
  ...profile,
  kind: side,
})

// Beyond the junction, foliage covers most of the second gable.
// Two pale horizontal bands meet the corner 7.06 m from its left edge.
facets.push({
  edge: [6225.08, -1360.77, 6236.06, -1366.16],
  brick: true,
  kind: bands,
  base: 37.93,
  pitch: 1,
  columns: 12.23,
  offset: 0,
})

// Single lights on the gable beyond the junction and the narrow return
// on Bergische Landstraße. Positions in rectified wall metres.
function high(kind: number, edge: Edge, centre: number, height: number, width: number, span: number) {
  const [x, z, u, v] = edge
  facets.push({
    edge,
    brick: false,
    kind,
    columns: Math.hypot(u - x, v - z) / width,
    offset: 0.5 - centre / width,
    base: height - span / 2,
    pitch: span,
  })
}
high(highWindow, [6234.92, -1340.41, 6240.42, -1329.17], 7.42, 46.36, 2.45, 2.5)
high(highTransom, [6373.75, -2341.58, 6374.28, -2339.75], 0.95, 80.29, 2.17, 5.3)

export function porch(x: number, z: number, u: number, v: number) {
  if (x < 6225 || x > 6374 || z > -1042 || z < -2342) return
  return facets.find(
    ({ edge: [a, b, c, d] }) =>
      Math.max(Math.abs(x - a), Math.abs(z - b), Math.abs(u - c), Math.abs(v - d)) < 0.04,
  )
}

// In the obliques the light vertical edges frame a dark field. There is
// no reliable view of a leaf or glass. Stop before room lighting, even at dusk.
export const porchShader = /* glsl */ `
    bool surveyed=floors>${bands - 0.5} && floors<${obscured + 0.5};
    if(surveyed){
      if(floors>${highTransom + 0.5})base*=vec3(.68,.76,.87);
      if(floors<${bands + 0.5}){
        vec2 blur=clamp(stepSize*.6,.001,.18);
        float span=cityBand(uv.x-5.77,1.28,blur.x);
        float row=abs(uv.y-3.48)-1.37;
        base=mix(base,vec3(.44,.45,.42),span*cityBand(row,.53,blur.y));
        return;
      }
      if(floors>${side - 0.5}){
        vec2 blur=clamp(stepSize*.6,.001,.12);
        float x=abs(uv.x-.5);
        float rake=floors<${side + 0.5}?0.:.43-.86*x;
        float strip=cityBand(uv.y-rake+.07,.067,blur.y+.86*blur.x);
        base*=.59+.41*smoothstep(-.31,-.12,uv.y+2.6);
        base*=.62+.38*smoothstep(.0,.32,rake-uv.y);
        if(abs(floors-${gable}.)<.5){
          float upright=cityBand(x-.37,.036,blur.x);
          float panel=cityBand(x,.33,blur.x);
          float run=cityBand(uv.y+1.23,1.35,blur.y);
          base*=1.-.43*panel*run;
          base=mix(base,vec3(.69,.66,.57),upright*run);
          base=mix(base,vec3(.25,.24,.22),panel*cityBand(uv.y+.1,.205,blur.y));
        }
        base=mix(base,vec3(.10,.091,.086),strip);
        return;
      }
      style=.55;
      if(floors<${highTransom + 0.5}){
        // The entire gable remains plastered, including below the opening.
        if(floors<${highWindow + 0.5})base*=.53+.47*smoothstep(-2.71,-2.62,uv.y);
        else style=.46;
        if(any(greaterThan(abs(uv-.5),vec2(.5))))return;
        uv.y=.5;
        floors=1.;
      }else{
        // The small roof cuts a notch out of the parent wall. Only the
        // exposed half has glazing below, both halves have it upstairs.
        if(uv.y<1.){
          bool left=floors<${leftWindow + 0.5};
          if(left!=(uv.x<1.))q.x=1.;
          else q.x+=left?.09:-.09;
        }
        q.y-=.15;
        floors=2.;
      }
    }
`
