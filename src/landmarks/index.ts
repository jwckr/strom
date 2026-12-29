import { Group, Mesh, Uniform } from 'three'
import { lambertus, schlossturm } from './altstadt'
import { tonhalle } from './civic'
import { Masonry } from './geometry'
import { brickHouse, stadttor, steelHouse, whiteHouse } from './harbour'
import { landtag } from './landtag'
import { architectureMaterial } from './material'
import { rheinturm, towerLights } from './rheinturm'

interface Site {
  name: string
  x: number
  y?: number
  z: number
  yaw?: number
  build: (b: Masonry, glazing: Masonry) => void
  /** Detail, facade and silhouette cutoffs in horizontal metres. */
  ranges: [number, number, number]
}

// Ground anchors in simulator metres. X east, Z south, Y above water.
const sites: Site[] = [
  { name: 'Rheinturm', x: -581.8, z: 1340.4, build: rheinturm, ranges: [230, 855, 4200] },
  { name: 'Landtag NRW', x: -452, y: 9.4, z: 1240, build: landtag, ranges: [175, 400, 1520] },
  { name: 'Stadttor', x: -609.2, z: 1612.9, build: stadttor, ranges: [220, 670, 2450] },
  { name: 'Neuer Zollhof 1 · Klinker', x: -897.6, z: 1557.4, build: brickHouse, ranges: [180, 420, 1630] },
  { name: 'Neuer Zollhof 2 · Edelstahl', x: -845.7, z: 1537.9, build: steelHouse, ranges: [180, 420, 1630] },
  { name: 'Neuer Zollhof 3 · Putz', x: -806.5, z: 1499.3, build: whiteHouse, ranges: [180, 420, 1630] },
  { name: 'Schlossturm', x: 75.5, z: 290, build: schlossturm, ranges: [180, 480, 1640] },
  { name: 'Basilika St. Lambertus', x: 112, z: 194.5, yaw: .382, build: lambertus, ranges: [190, 550, 2270] },
  { name: 'Tonhalle', x: 177.5, z: -237.3, build: tonhalle, ranges: [160, 420, 1620] },
]

/** Metres between two updates. Farther means a cut, not a ride. */
const CUT_M = 20

export const locations = sites.map(({ name, x, y = 6, z }) => ({ name, x, y, z }))

export function createLandmarks() {
  const root = new Group()
  root.name = 'Düsseldorf · Landmarken'
  const dusk = new Uniform(false)
  const material = architectureMaterial(dusk)
  const clear = architectureMaterial(dusk)
  clear.transparent = true
  clear.opacity = .24
  clear.depthWrite = false
  const clock = towerLights()
  const tower = sites.find(site => site.build === rheinturm)!
  const bulbs = clock.points.geometry.attributes
  const reflectionLights = new Float32Array(6 * (bulbs.position.count + 24))
  const anchor = (i: number, x: number, y: number, z: number) => {
    reflectionLights.set([tower.x+x, (tower.y ?? 6)+y, tower.z+z], 6*i)
  }
  for (let i=0; i<bulbs.position.count; i++) {
    anchor(i, bulbs.position.getX(i), bulbs.position.getY(i), bulbs.position.getZ(i))
  }
  for (let i=0; i<24; i++) {
    const theta = Math.PI*i/12
    const k = bulbs.position.count+i
    anchor(k, 17.89*Math.cos(theta), 178.6, 17.89*Math.sin(theta))
    reflectionLights.set([.63,.32,.115],6*k+3)
  }
  let reflectedAt = -1
  let reflectedLevel = 0
  let reflectionRevision = 0
  let lastX = NaN, lastZ = NaN

  const landmarks = sites.map(site => {
    const main = new Masonry()
    const glazing = new Masonry()
    site.build(main, glazing)
    const { geometry, counts } = main.build()
    const mesh = new Mesh(geometry, material)
    mesh.position.set(site.x, site.y ?? 6, site.z)
    mesh.rotation.y = site.yaw ?? 0
    mesh.name = site.name
    mesh.receiveShadow = true
    if (site.build === rheinturm) mesh.add(clock.points)
    if (site.build === stadttor) {
      const curtain = new Mesh(glazing.build().geometry, clear)
      curtain.name = 'Stadttor · Atrium'
      mesh.add(curtain)
    }
    root.add(mesh)
    return { mesh, counts, site }
  })

  function update(x: number, z: number, timeSeconds: number) {
    for (const { mesh, counts, site } of landmarks) {
      const dx = x - site.x, dz = z - site.z
      const d2 = dx * dx + dz * dz
      const [detail, facade, cutoff] = site.ranges
      mesh.visible = d2 < cutoff * cutoff
      const level = d2 < detail * detail ? 2 : d2 < facade * facade ? 1 : 0
      mesh.geometry.setDrawRange(0, counts[level])
    }
    clock.update(timeSeconds)
    // The first view and every cut show the finished light, without a fade.
    const shine = clock.fade(!(Math.hypot(x - lastX, z - lastZ) < CUT_M))
    lastX = x
    lastZ = z
    if (dusk.value && (reflectedAt !== Math.floor(timeSeconds) || reflectedLevel !== shine)) {
      if (reflectedLevel !== shine) reflectionRevision++
      reflectedAt = Math.floor(timeSeconds)
      reflectedLevel = shine
      const gain = .29 * shine
      for (let i=0; i<bulbs.color.count; i++) {
        reflectionLights[6*i+3] = gain*bulbs.color.getX(i)
        reflectionLights[6*i+4] = gain*bulbs.color.getY(i)
        reflectionLights[6*i+5] = gain*bulbs.color.getZ(i)
      }
    }
  }

  function dispose() {
    if (!landmarks.length) return
    root.removeFromParent()
    for (const { mesh } of landmarks) {
      mesh.traverse(child => {
        if (child instanceof Mesh) child.geometry.dispose()
      })
    }
    clock.points.geometry.dispose()
    clock.points.material.dispose()
    material.dispose()
    clear.dispose()
    root.clear()
    landmarks.length = 0
  }

  update(0, 0, 0)
  lastX = NaN
  function setDusk(enabled: boolean) {
    dusk.value = enabled
    clock.setDusk(enabled)
  }
  return {
    root, update, setDusk, reflectionLights, dispose,
    get reflectionRevision() { return reflectionRevision },
  }
}
