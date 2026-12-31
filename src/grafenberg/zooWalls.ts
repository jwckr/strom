import { facadeCodes } from './facadeCodes'
import type { Edge } from '../twin/relief'

const { gable, ribbon, oriel } = facadeCodes.zooWalls

// Düsseldorf in 3D, 17/68013/43740 and 17/68015/43740. The small
// overhang at the gable and the oriel cut the common floor grid away.
// Keep horizontal distance from the left and local elevation in metres.
function wall(edge: Edge, kind: number, columns: number, offset = 0) {
  return { edge, kind, columns, offset, base: 0, pitch: 1, brick: false }
}
const walls = [
  wall([2462.66, -1156.41, 2453.73, -1149.83], gable, 11.09),
  wall([2758.29, -1234.98, 2746.18, -1226.7], ribbon, 14.66),
]

// Only the visible middle nine facets of the oriel. They have separate
// photos but equal arc lengths. Keep the two narrow returns blind.
const arc = [
  [2755.82, -1233.61],
  [2755.48, -1233.58],
  [2755.14, -1233.5],
  [2754.82, -1233.38],
  [2754.51, -1233.21],
  [2754.23, -1233],
  [2753.98, -1232.76],
  [2753.77, -1232.49],
  [2753.6, -1232.19],
  [2753.46, -1231.86],
]
for (let i = 0; i < arc.length - 1; i++) {
  const [x, z] = arc[i],
    [u, v] = arc[i + 1]
  walls.push(wall([x, z, u, v], oriel, 0.347, i * 0.347))
}

export function zooWall(x: number, z: number, u: number, v: number) {
  if (x < 2462 || x > 2759 || z < -1236 || z > -1156) return
  return walls.find(
    ({ edge: [a, b, c, d] }) =>
      Math.max(Math.abs(x - a), Math.abs(z - b), Math.abs(u - c), Math.abs(v - d)) < 0.04,
  )
}

export const zooShader = /* glsl */ `
    if(floors>${gable - 0.5} && floors<${oriel + 0.5}){
      // Origin and pitch estimated from the rectified photographs.
      bool endWall=floors<${gable + 0.5};
      bool bay=floors>${ribbon + 0.5};
      bool attic=endWall && uv.y>25.6;
      vec4 grid=attic ? vec4(4.52,26.34,1.22,1.16)
        : endWall ? vec4(1.63,13.85,1.97,3.01)
        : bay ? vec4(0.,12.56,1.041,3.36)
        : vec4(6.91,13.52,2.4,3.64);
      vec2 local=(uv-grid.xy)/grid.zw;
      cell=floor(local);
      if(cell.x<0. || cell.x>=(endWall?4.:3.) ||
         cell.y<0. || cell.y>=(attic || bay?1.:(endWall?4.:2.)))return;
      // Use one seed across photo seams so a room cannot change halfway
      // along the bay. Narrow mullions separate the adjoining lights.
      if(bay)seed=413.;
      if(attic)cell.y+=4.;
      room=cityNoise(cell+vec2(seed,seed*.39));
      vec2 scale=endWall ? vec2(1.,1.12) : vec2(.65,1.04);
      q=(fract(local)-.5)*scale;
      stepSize*=scale/grid.zw;
      style=attic || bay?.12:.55;
      surveyed=true;
      floors=1.;
      uv.y=.5;
    }
`
