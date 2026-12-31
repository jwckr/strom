import { facadeCodes } from './facadeCodes'

// Outward order along the LoD2 eaves. The last jamb leans by 10 cm,
// so the lower corner is not the end of the projected wall.
const eaves = [
  [2623.81, -1555.82],
  [2622.9, -1555.47],
  [2621.25, -1554.43],
  [2619.94, -1553],
  [2619.05, -1551.27],
  [2618.64, -1549.37],
  [2618.74, -1547.42],
  [2619.34, -1545.57],
  [2620.4, -1543.95],
]

// The photographed piers cross the LoD2 seams. Unroll the whole front
// before quantising it, with a blank margin at either end.
const spacing = 2.12
const margin = 0.97
const { kind } = facadeCodes.zooCorner
export function zooCorner(x: number, z: number, u: number, v: number) {
  if (x < 2618 || x > 2624 || z < -1556 || z > -1545) return
  let distance = 0
  for (let i = 1; i < eaves.length; i++) {
    const [a, b] = eaves[i - 1]
    const [c, d] = eaves[i]
    const width = Math.hypot(c - a, d - b)
    if (Math.max(Math.abs(x - a), Math.abs(z - b), Math.abs(u - c), Math.abs(v - d)) < 0.04)
      return {
        kind,
        brick: false,
        base: 13.52,
        pitch: 2.98,
        offset: (distance - margin) / spacing,
        columns: width / spacing,
      }
    distance += width
  }
}

// Three full upper rows. The canopy obscures the two central bays below.
// Keep one room across a fold even when the adjacent face has another seed.
export const zooCornerShader = /* glsl */ `
    bool zoo=abs(floors-${kind}.)<.5;
    if(zoo){
      if(cell.x<0. || cell.x>=6. || cell.y<0. || cell.y>=4.)return;
      if(cell.y<1. && (cell.x==2. || cell.x==3.))return;
      room=cityNoise(cell);
      style=.55;
      surveyed=true;
      q*=vec2(.75,.86);
      stepSize*=vec2(.75,.86);
      floors=1.;
      uv.y=.5;
    }
`
