import * as T from 'three'
import { paint, plaque, point as p, site } from '../grafenberg/site'
import { water } from '../grafenberg/ponds.json'
import { seeded } from '../world/path'

// North to south, including the narrower lobby and roof on Brehmstraße.
export const ice = { x: 2280.7, y: 12, z: -1316.5, angle: -1.455 }
const range = 970,
  close = 375
const slate = 0x455462,
  rail = 0xb9c3c4

export function eisstadion() {
  const { root, frame, trim, faces, finish } = site(
    'Eisstadion an der Brehmstraße',
    ice,
    ice.angle,
    range,
    close,
  )
  frame.box(p(0, 3.54, 0), 103.5, 12, 70.5, 0, 0xccc6b5)
  frame.box(p(0, 10.26, 0), 103.5, 2.25, 70.5, 0, 0x6a808d)
  frame.box(p(0, 3.4, 35.6), 96, 10.8, 1.24, 0, 0xd3cfc5)
  const roof = (x: number, z: number) => p(x, 12.58 - z * z * 0.0007, z)
  for (let i = -6; i < 6; i++) {
    const z = i * 6
    faces.quad(
      roof(-52, z),
      roof(-52, z + 6),
      roof(52, z + 6),
      roof(52, z),
      i === -6 || i === 5 ? rail : slate,
    )
    for (const x of [-52, 52]) {
      faces.quad(p(x, 8.35, z), p(x, 8.35, z + 6), roof(x, z + 6), roof(x, z), 0x6b8089)
      trim.beam(p(x, 8.34, z), roof(x, z), 0.11, rail, false)
      trim.beam(roof(x, z), roof(x, z + 6), 0.22, 0xe5e2de, false)
    }
    trim.beam(roof(-52, z), roof(52, z), 0.11, rail, false)
  }
  for (const z of [-35.4, 35.4])
    for (let i = -12; i <= 12; i++) trim.box(p(i * 4.2, 6, z), 0.32, 11.4, 0.33, 0, rail)
  frame.box(p(0, 4.36, 37.83), 32, 0.38, 4.12, 0, slate)
  plaque(
    root,
    p(0, 5.75, 39.61),
    23,
    2.6,
    0,
    paint(768, 92, (g) => {
      g.fillStyle = '#eeeeeb'
      g.fillRect(0, 0, 768, 92)
      g.fillStyle = '#243338'
      g.font = 'bold 76px sans-serif'
      g.textAlign = 'center'
      g.fillText('E I S S T A D I O N', 384, 74, 730)
    }),
  )
  return finish()
}

const lake = water.find((w) => w.name === 'Zooteich')!
const anchor = { x: 2435, z: -1310, y: lake.level / 10 }
const colonies = 86
const reeds = [0x658032, 0x86953f, 0x74843a, 0xb6ac52]

/** The island stays in the water mesh as a hole. Keep the wide bank at
 * the seating steps open, with short clumps along the natural edges. */
export function zooteich() {
  const { ornaments, detail, finish } = site('Zooteich', anchor, 0, 550, 288)
  const rand = seeded(245)
  for (const [k, ring] of lake.rings.entries()) {
    const count = k ? 20 : colonies
    for (let j = 0; j < count; j++) {
      const n = 2 * Math.floor((rand() * ring.length) / 2)
      const x = ring[n] / 10 - anchor.x,
        z = ring[n + 1] / 10 - anchor.z
      if (x > 4 && x < 50 && z > -8) continue
      for (let i = 0; i < 36; i++) {
        const a = x + (rand() - 0.5) * 3.9,
          b = z + (rand() - 0.5) * 1.44
        const tip = p(a + rand() * 0.49 - 0.18, 0.34 + rand() * 0.86, b + rand() * 0.38)
        ornaments.triangle(p(a - 0.05, -0.4, b), tip, p(a + 0.05, -0.4, b - 0.09), reeds[i % 4])
      }
    }
  }
  const birds = Array.from({ length: 5 }, (_, i) => {
    const bird = new T.Group()
    const plumage = new T.MeshStandardMaterial({ color: i > 1 ? 0xe9e9d8 : 0x858476, roughness: 0.9 })
    const body = new T.Mesh(new T.SphereGeometry(1, 10, 7), plumage)
    body.scale.set(0.17, 0.15, 0.34)
    body.position.y = 0.075
    const head = new T.Mesh(new T.SphereGeometry(0.096, 8, 6), plumage)
    head.position.set(0, 0.28, 0.17)
    const bill = new T.Mesh(
      new T.ConeGeometry(0.043, 0.15, 6),
      new T.MeshStandardMaterial({ color: 0xc48631 }),
    )
    bill.rotation.x = Math.PI / 2
    bill.position.set(0, 0.266, 0.29)
    bird.add(body, head, bill)
    detail.add(bird)
    return bird
  })
  const stage = finish()
  function update(x: number, z: number, time: number) {
    stage.update(x, z)
    if (!detail.visible) return
    for (const [i, bird] of birds.entries()) {
      const t = 0.14 * time + i * 1.1
      bird.position.set(
        12 + i * 2.7 + 3.1 * Math.sin(t),
        0.014 * Math.cos(t * 9),
        -1.6 * i + 1.6 * Math.cos(t),
      )
      bird.rotation.y = Math.atan2(3.1 * Math.cos(t), -1.6 * Math.sin(t))
    }
  }
  update(anchor.x, anchor.z, 0)
  return { ...stage, update }
}
