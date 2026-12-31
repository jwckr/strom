import { facadeCodes } from './facadeCodes'
import type { Edge } from '../twin/relief'

// The six codes below the porches. Use the existing dormer and flashing
// codes for the rectangular lights and the unglazed triangular returns.
const { panels, atticPair, endWall, upperRow, pointed, shaded } = facadeCodes.cornerDormers

function facet(edge: Edge, kind: number, base: number, pitch: number, columns = 1, offset = 0) {
  return { edge, kind, base, pitch, columns, offset, brick: false }
}

// Regenbergastraße. Both balcony recesses cut through the wall's lower
// boundary. The bands of windows have different heights on either side
// of the step 5.91 m from the corner.
const walls = [facet([6041.55, -791.73, 6041.54, -770.93], endWall, 33.49, 1, 20.8)]
for (const z of [-788.47, -784.86, -781.23, -777.59, -773.97]) {
  const end = z + 2.03
  walls.push(
    facet([6041.99, z, 6041.99, end], facadeCodes.dormer.glass, 47.25, 2.73),
    facet([6043.16, z, 6041.99, z], facadeCodes.dormer.flashing, 47.25, 2.73),
    facet([6041.99, end, 6043.16, end], facadeCodes.dormer.flashing, 47.25, 2.73),
  )
}

// Gräulinger Straße. Four narrow lights below the paired peaks.
// The first triangle ends just before its right foot, on a sloping seam.
walls.push(
  facet([6407.06, -902.02, 6408.06, -908.78], upperRow, 34.88, 3.55, 6.83),
  facet([6403.25, -899.8, 6403.52, -901.62], pointed, 41.11, 1.83),
  facet([6404.06, -903.49, 6404.32, -905.22], pointed, 41.12, 2.23),
  facet([6406.66, -902.39, 6406.87, -903.83], pointed, 38.81, 1.44, 1.46 / 1.6),
  facet([6406.85, -903.7, 6407.09, -905.28], pointed, 38.81, 1.44),
  // Across the street the last 34 cm of the dark band are on a
  // separate photo island. Keep its continuous coordinates at the join.
  facet([6376.31, -948.1, 6374.88, -955.61], shaded, 43.4, 2.71, 7.645),
  facet([6374.95, -955.28, 6374.88, -955.61], shaded, 43.4, 2.71, 0.335, 7.31),
  facet([6374.88, -955.61, 6370.22, -954.72], facadeCodes.dormer.flashing, 43.4, 2.71),
  facet([6371.64, -947.21, 6376.31, -948.1], facadeCodes.dormer.flashing, 43.4, 2.71),
)

// The eaves are the vertical datum. On the approach to Flachsmarkt the
// photograph changes at the ridge, 5.093 m from the street corner.
walls.push(
  facet([5402.55, -1008.53, 5398.19, -998.09], panels, 56.72, 1, 11.315),
  facet([6300.77, -763.64, 6300.86, -758.55], atticPair, 39.45, 1, 5.093),
  facet([6300.86, -758.55, 6300.94, -753.45], atticPair, 39.45, 1, 5.093, 5.093),
)

// Gut Wolfsaap. The first and last 20 cm of the curved cap fall
// inside the wall margin, hiding both jambs from the automatic fit.
walls.push(
  facet([5367.68, -3889.7, 5367.92, -3891.42], facadeCodes.dormer.glass, 88.298, 1.255),
  facet([5366.18, -3889.91, 5367.68, -3889.7], facadeCodes.dormer.flashing, 88.298, 1.255),
  facet([5367.92, -3891.42, 5366.43, -3891.63], facadeCodes.dormer.flashing, 88.298, 1.255),
)

export function cornerDormer(x: number, z: number, u: number, v: number) {
  const atFarm = x > 5366 && x < 5368 && z > -3892 && z < -3889
  if (!atFarm && (x < 5402 || x > 6408 || z < -1009 || z > -758)) return
  return walls.find(
    ({ edge: [a, b, c, d] }) =>
      Math.max(Math.abs(x - a), Math.abs(z - b), Math.abs(u - c), Math.abs(v - d)) < 0.04,
  )
}

export const cornerShader = /* glsl */ `
    if(floors>${panels - 0.5} && floors<${shaded + 0.5}){
      vec2 blur=clamp(stepSize*.6,.001,.12);
      if(floors>${pointed + 0.5}){
        // No visible divisions under the pale top edge in either oblique.
        float rim=cityBand(uv.y-.939,.058,blur.y);
        float rail=cityBand(uv.y-.133,.031,blur.y);
        float edge=cityBand(abs(uv.x-3.82)-3.76,.055,blur.x);
        base=vec3(.13,.135,.153)+photo*.08;
        base*=.64+.36*smoothstep(.04,.31,.89-uv.y);
        base=mix(base,vec3(.29,.30,.31),max(edge,rail));
        base=mix(base,vec3(.53,.54,.52),rim);
        return;
      }
      if(floors>${upperRow + 0.5}){
        // A pale triangular surround and sill. The shadowed centres
        // are indistinct, so keep them unlit even at dusk.
        float slope=1.-uv.y-2.*abs(uv.x-.5);
        float aa=blur.y+2.*blur.x;
        float rake=smoothstep(.04-aa,.04+aa,slope);
        float inset=smoothstep(.22-aa,.22+aa,slope)*smoothstep(.2-blur.y,.2+blur.y,uv.y);
        base=mix(vec3(.091,.088,.083),vec3(.73,.71,.64),rake);
        base=mix(base,vec3(.075,.085,.098)*(.73+.38*uv.y),inset);
        return;
      }
      if(floors<${panels + 0.5}){
        // Benderstraße. Two pale strips against a dark gable. Neither
        // photograph resolves individual openings within the strips.
        bool street=uv.x<5.7;
        float run=street?uv.x-1.45:10.24-uv.x;
        float sill=street?-.70+.82*run:-.90+.85*run;
        float head=street?.55+.90*run:.24+.92*run;
        float end=street?3.30:3.34;
        float aa=blur.x+blur.y;
        float panel=smoothstep(-blur.x,blur.x,min(run,end-run))
                   *smoothstep(-aa,aa,min(uv.y-sill,head-uv.y));
        base=mix(vec3(.107,.085,.081),vec3(.67,.68,.67),panel)+photo*.06;
        return;
      }
      // Map one observed opening at a time into the existing room shader.
      // No repetition at grade, over the balconies or past the last light.
      vec2 scale;
      if(floors<${atticPair + 0.5}){
        // A small dark triangle straddles the seam above the two windows.
        float x=abs(uv.x-5.093);
        float aa=blur.y+2.*blur.x;
        float inset=min(uv.y-2.95,3.69-uv.y-2.*x);
        base=mix(base,vec3(.075,.078,.09),smoothstep(-aa,aa,inset));
        float axis=uv.x<5.093?4.16:6.28;
        q=uv-vec2(axis,1.60);
        scale=vec2(.84,.34);
        style=.69;
        cell=vec2(axis,0.);
      }else if(floors>${endWall + 0.5}){
        float column=floor((uv.x-1.08)/.85);
        if(column<0. || column>=4.)return;
        q=vec2(uv.x-1.505-.85*column,uv.y-.43);
        scale=vec2(.91,.8);
        style=.12;
        cell=vec2(column,0.);
      }else{
        bool corner=uv.x<5.91;
        bool narrow=corner && uv.x>4.1;
        float axis=corner?(narrow?5.38:2.81):(uv.x<11.7?8.04:15.29);
        float y=uv.y+(corner?0.:.75);
        base*=.65+.35*smoothstep(2.9,4.55,y);
        base*=1.-.23*cityBand(y-4.06,.062,blur.y);
        float row=clamp(floor((y-4.34)/2.82),0.,2.);
        bool shortPane=narrow || row<.5;
        float centre=6.17+2.82*row;
        if(!shortPane)centre-=.39;
        q=vec2(uv.x-axis,y-centre);
        scale=vec2(narrow?1.:.54,shortPane?.39:.24);
        style=narrow?.12:.69;
        cell=vec2(axis,row);
      }
      q*=scale;
      stepSize*=scale;
      if(any(greaterThan(abs(q),vec2(.48))))return;
      room=cityNoise(cell+vec2(seed,seed*.39));
      surveyed=true;
      floors=1.;
      uv.y=.5;
    }
`
