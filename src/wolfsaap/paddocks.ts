import { Box3, Group, MeshStandardMaterial, Sphere } from 'three'
import type { Field } from '../grafenberg/field'
import { StreetObjects } from '../world/geometry'
import { mix, type XYZ } from '../world/path'

// North edge of Grütersaaper Weg and returns along the main farm drive.
// DOP 2025, set back from the widened shoulder. Both entrances stay open.
const runs = [
  [
    [6602, -4233.6],
    [6585, -4229.2],
    [6550, -4225.8],
    [6530, -4223.4],
    [6490, -4217.6],
    [6463, -4216.2],
    [6458, -4223],
    [6454.8, -4248],
    [6458.5, -4255],
    [6467, -4264],
  ],
  [
    [6442, -4262],
    [6447.7, -4251],
    [6448, -4222],
    [6444, -4215.8],
    [6400, -4215.6],
    [6382, -4216.6],
    [6385, -4248],
    [6388, -4276],
  ],
] as const
const postSpacing = 3.1
const timber = 0x69543e
const range = 255

export function paddocks(ground: Field['ground']) {
  const root = new Group()
  root.name = 'Gut Grütersaap · Weidezäune'
  const fence = new StreetObjects()
  for (const run of runs) {
    let last: XYZ | undefined
    for (let i = 1; i < run.length; i++) {
      const [x, z] = run[i - 1],
        [u, v] = run[i]
      const count = Math.ceil(Math.hypot(u - x, v - z) / postSpacing)
      // Share a corner post between successive runs of rails.
      for (let j = last ? 1 : 0; j <= count; j++) {
        const a = mix(x, u, j / count),
          b = mix(z, v, j / count)
        const p = { x: a, z: b, y: ground(a, b) }
        fence.beam({ ...p, y: p.y - 0.35 }, { ...p, y: p.y + 1.31 }, 0.061, timber, false)
        if (last)
          for (const h of [0.59, 1.14])
            fence.beam({ ...last, y: last.y + h }, { ...p, y: p.y + h }, 0.047, timber, false)
        last = p
      }
    }
  }
  fence.build(root, new MeshStandardMaterial({ roughness: 0.93 }))
  const { center, radius } = new Box3().setFromObject(root).getBoundingSphere(new Sphere())
  return {
    root,
    update(x: number, z: number) {
      root.visible = (x - center.x) ** 2 + (z - center.z) ** 2 < (range + radius) ** 2
    },
  }
}
