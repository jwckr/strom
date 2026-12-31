import { racecourseBoards } from '../grafenberg/roadsideSites'
import * as T from 'three'
import { paint, plaque, point as p, site } from '../grafenberg/site'
import type { Field } from '../grafenberg/field'
import type { Circuit } from '../world/course'
import { disposeGroup, StreetObjects } from '../world/geometry'
import { offset, Path } from '../world/path'

const ranges = { stands: 1280, terrace: 505, rail: 675 }
const ivory = 0xf3ecd9,
  iron = 0x51625d,
  green = 0x206341,
  timber = 0x865337
export const stands = [
  { x: 4902.8, z: -2469.27, y: 66.6, angle: -0.5725, width: 53.62, depth: 28.63, top: 19.5 },
  { x: 4985.8, z: -2430.52, y: 68.4, angle: -0.44, width: 50.85, depth: 16.19, top: 12.5 },
]

export function tribune(index: number) {
  const block = stands[index]
  const { frame, trim, faces, finish } = site(
    index ? 'Alte Tribüne' : 'Haupttribüne',
    block,
    block.angle,
    ranges.stands,
    ranges.terrace,
  )
  const { width: w, depth: d, top } = block
  const lip = top - (index ? 1.8 : 2.9)
  const beamX = w / 2,
    beamZ = d / 2
  // The spectator terraces face the turf, away from Rennbahnstraße.
  frame.box(p(0, 0.64, d * 0.18), w * 0.96, 6.6, d * 0.59, 0, ivory)
  frame.box(p(0, lip * 0.39, d * 0.285), w * 0.94, lip * 0.57, d * 0.35, 0, 0x596a70)
  for (const sign of [-1, 1]) {
    const z = sign * beamZ
    faces.quad(p(-beamX, lip, z), p(beamX, lip, z), p(beamX, top, 0), p(-beamX, top, 0), 0xcacbc6)
    frame.box(p(0, lip, z), w, 0.46, 0.3, 0, ivory)
    const x = sign * beamX
    faces.triangle(p(x, lip, -beamZ), p(x, top, 0), p(x, lip, beamZ), ivory)
    for (let i = 0; i < 8; i++) trim.box(p(x, lip - 2.7, ((i - 3.5) * d) / 8), 0.17, 5.6, 0.12, 0, ivory)
  }
  for (let i = 0; i <= 8; i++) {
    const x = (i / 8 - 0.5) * w * 0.96
    frame.box(p(x, lip / 2, 0), 0.33, lip + 2, 0.34, 0, ivory)
    for (const z of [-1, 1]) trim.beam(p(x, lip - 2.7, 0), p(x, lip, d * 0.25 * z), 0.12, ivory)
    trim.box(p(x, lip * 0.36, d * 0.465), 0.19, lip * 0.74, 0.23, 0, ivory)
  }
  const steps = index ? 11 : 17
  for (let i = 0; i < steps; i++) {
    const run = (d * 0.64) / steps
    trim.box(
      p(0, 0.36 + i * 0.36, -d * 0.48 + (i + 0.5) * run),
      w * 0.95,
      0.52,
      run,
      0,
      i % 3 ? 0xbabeba : ivory,
    )
  }
  return finish()
}

// Northern lip of the grandstand bend and the home straight. The rail
// runs outside the golf course in the centre of OSM relation 75806.
const line = [
  [4850, -2687],
  [4826, -2673],
  [4807, -2651],
  [4798, -2621],
  [4802, -2596],
  [4811, -2570],
  [4827, -2550],
  [4858, -2532],
  [5010, -2489],
  [5180, -2444],
  [5350, -2399],
]
const parkFence = [
  [5026.4, -1949],
  [4891.7, -1879.7],
  [4918.7, -1835.5],
  [4928.4, -1826.9],
  [4938.4, -1824.8],
  [4989.4, -1848.3],
]

function board(text: string, sub: string) {
  return paint(680, 158, (g) => {
    g.fillStyle = '#175d3c'
    g.fillRect(0, 0, 680, 158)
    g.fillStyle = '#fff5d8'
    g.font = 'bold 73px sans-serif'
    g.textAlign = 'center'
    g.fillText(text, 340, 76, 635)
    g.font = 'bold 45px sans-serif'
    g.fillText(sub, 340, 134, 606)
  })
}

export function railings(course: Circuit, { ground }: Field) {
  const root = new T.Group()
  root.name = 'Rennbahnstraße und Wildpark'
  const fence = new StreetObjects()
  function run(nodes: number[][], barrier: boolean) {
    const path = new Path(
      nodes.map(([x, z]) => p(x, 0, z)),
      false,
    )
    const sections = path.sections(barrier ? 3.6 : 5.2)
    for (const r of barrier ? [0] : [-13, 13]) {
      const row = sections.map((axis) => offset(axis, r))
      row.forEach((v, i) => {
        const h = ground(v.x, v.z),
          y = barrier ? 1.86 : 1.04
        v.y = h
        fence.beam(
          { ...v, y: h - 0.44 },
          { ...v, y: h + y },
          barrier ? 0.078 : 0.048,
          barrier ? timber : ivory,
        )
        if (!i) return
        const a = row[i - 1]
        for (const height of barrier ? [0.38, 0.86, 1.3, 1.8] : [y])
          fence.beam(
            { ...a, y: a.y + height },
            { ...v, y: h + height },
            barrier ? 0.027 : 0.072,
            barrier ? iron : ivory,
          )
      })
    }
  }
  run(line, false)
  run(parkFence, true)
  // Local names and letter forms are part of the roadside signs.
  const boards = [board('Rennbahn', 'Grafenberg'), board('WILDPARK', 'Grafenberger Wald')]
  for (const [i, [s, r]] of racecourseBoards.entries()) {
    const map = boards[i]
    const a = course.at(s)
    const foot = offset(a, r)
    foot.y = ground(foot.x, foot.z)
    const angle = Math.atan2(-a.dx, -a.dz) - 0.58
    const at = (u: number, y: number, v = 0) =>
      p(
        foot.x + Math.cos(angle) * u + Math.sin(angle) * v,
        foot.y + y,
        foot.z - Math.sin(angle) * u + Math.cos(angle) * v,
      )
    for (const side of [-1, 1]) fence.box(at(side * 1.52, 1.27), 0.155, 3.8, 0.15, angle, timber)
    fence.box(at(0, 2.51), 3.12, 0.76, 0.085, angle, green)
    fence.box(at(0, 3.02), 3.57, 0.15, 0.46, angle, timber)
    plaque(root, at(0, 2.51, 0.047), 2.88, 0.68, angle, map)
  }
  fence.build(root, new T.MeshStandardMaterial({ roughness: 0.76 }))
  return {
    root,
    update(x: number, z: number) {
      root.visible = (x - 4800) ** 2 + (z + 2260) ** 2 < (ranges.rail + 455) ** 2
    },
    dispose() {
      disposeGroup(root)
    },
  }
}
