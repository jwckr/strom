import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as T from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { inspect, parseIndex } from '../../scripts/assets.mjs'
import * as groves from '../../src/nordgruen/render'
import { readSites } from '../../src/nordgruen/plan'
import roadside from '../../src/nordgruen/sites.csv?raw'
import * as banks from '../../src/revetments/profiles'
import type { createParking } from '../../src/paderborn/life'
import { createRiverLife } from '../../src/riverlife'
import * as trees from '../../src/trees'
import { country } from '../../src/world/country'
import { circuits, type Circuit } from '../../src/world/course'
import type { Terrain } from '../../src/world/ground'
import type { Stage } from '../../src/world/renderer'
import { havel } from '../../src/world/havel'
import { paderborn } from '../../src/world/paderborn'
import { urban } from '../../src/world/urban'
import { grunewald } from './grunewald'
import { inspection, rider } from './inspection'
import { terrainStrip, vegetation } from './landscape'
import { buried } from './profile'
import { obstructedOrbits } from './room'

// Only artwork needs browser APIs. Keep real loaders, binary decoders,
// batching, coordinates, transforms and placement filters.
vi.mock('../../src/trees/atlas', async (original) => ({
  ...(await original<typeof import('../../src/trees/atlas')>()),
  paintAtlas: () => new T.Texture(),
}))

vi.mock('../../src/grunewald/brushes', async (original) => ({
  ...(await original<typeof import('../../src/grunewald/brushes')>()),
  brush: () => ({}),
}))

vi.mock('../../src/grunewald/atlas', async (original) => ({
  ...(await original<typeof import('../../src/grunewald/atlas')>()),
  atlas: async () => new T.Texture(),
}))

const assets = process.env.STROM_ASSETS ?? 'public'
type Scan = ReturnType<typeof inspection>['scan']

function headless(course: Circuit, fallback: boolean) {
  vi.spyOn(T.TextureLoader.prototype, 'load').mockImplementation(() => new T.Texture<HTMLImageElement>())
  if (course.downtownRhine || course.region === 'paderborn') {
    vi.spyOn(T.ImageLoader.prototype, 'loadAsync').mockResolvedValue({} as HTMLImageElement)
    const context = new Proxy(
      {},
      {
        get: (_, key) => {
          if (key === 'createLinearGradient') return () => ({ addColorStop() {} })
          return key === 'getImageData' ? () => ({ data: [] }) : () => {}
        },
      },
    )
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) })
  }
  vi.stubGlobal('createImageBitmap', async () => ({ width: 4096, height: 4096, close() {} }))
  vi.stubGlobal('fetch', async (path: string) =>
    fallback
      ? new Response(null, { status: 404 })
      : new Response(new Uint8Array(await readFile(join(assets, path)))),
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// Each QuayBatches mesh reserves capacity for every placement. Reassemble
// both LODs from the actual uploads and fail if even one placement is missing.
function furniture(course: Circuit, stage: Stage) {
  const batches = stage.root.children.filter(
    (node): node is T.InstancedMesh =>
      node instanceof T.InstancedMesh && node.name.startsWith('Rheinwerft · '),
  )
  const captured = batches.map(() => new Map<string, T.Matrix4>())
  const matrix = new T.Matrix4()
  for (const p of course.sections(24)) {
    if (!course.quayside(p.distance)) continue
    stage.update(p.x, p.z, 0)
    batches.forEach((batch, j) => {
      for (let i = 0; i < batch.count; i++) {
        batch.getMatrixAt(i, matrix)
        const id = matrix.elements.join(',')
        if (!captured[j].has(id)) captured[j].set(id, matrix.clone())
      }
    })
  }
  expect(batches.length).toBeGreaterThan(0)
  batches.forEach((batch, j) => {
    expect(captured[j].size, batch.name).toBe(batch.instanceMatrix.count)
    batch.count = 0
    for (const m of captured[j].values()) batch.setMatrixAt(batch.count++, m)
  })
}

function riverbank(course: Circuit, stage: Stage, indices: number[], scan: Scan) {
  // Static rocks are selected within at least 38 m. The closest viewer is
  // at most 24 m away along the lap, leaving room even for the widest eye.
  const stones = stage.root.getObjectByName('Rhein · Wasserbausteine') as T.InstancedMesh
  let peak = 0
  for (const p of course.sections(48)) {
    stage.update(p.x, p.z, 0)
    if (stones.count) scan(stones)
    peak = Math.max(peak, stones.count)
  }
  expect(peak).toBeGreaterThan(0)
  expect(peak).toBeLessThan(stones.instanceMatrix.count)
  // Use the entire near index before camera-dependent compaction.
  const bed = stage.root.getObjectByName('Rhein · Buhnen und Ufer') as T.Mesh
  bed.geometry.setIndex(indices)
  scan(bed)
}

function surface(course: Circuit, terrain: Terrain, fallback: boolean, scan: Scan) {
  if (fallback) {
    expect(terrain.root.name).toContain('Basismodell')
    scan(terrain.root, { terrain: true })
    for (const { from, to, peak, height } of buried(course, terrain.root, rider.floor)) {
      console.info(
        'Centreline',
        course.progress(peak).segment,
        `${from.toFixed(2)}–${to.toFixed(2)} m, +${height.toFixed(3)} m @ ${peak.toFixed(2)} m`,
      )
    }
  } else {
    expect(terrain.root.name, 'Terrain loader silently fell back').toContain('DGM1')
    // Built walks above the terrain are swept as parts of their own stage.
    const strip = terrainStrip(course, terrain.relief ?? terrain.ground)
    try {
      scan(strip, { terrain: true })
    } finally {
      strip.geometry.dispose()
      strip.material.dispose()
    }
  }
}

function structures(course: Circuit, all: Stage[], scan: Scan) {
  // Stage names are checked below so a missing optional city cannot go green.
  const moving = [
    'Stockum · Auf dem Weg zur Arena',
    'Rheinradweg · Gegenverkehr',
    'Rheinwerft · Spaziergänger',
  ]
  const vehicles = ['Pkw', 'Transporter', 'Kompaktwagen', 'Kombi', 'Stadtbahn']
  for (const stage of all) {
    const { root } = stage
    if (moving.includes(root.name)) continue
    switch (root.name) {
      case 'Autofähre Langst-Kierst – Kaiserswerth':
        for (const name of ['Fährerweg', 'Zur Rheinfähre']) {
          const stop = root.getObjectByName(name)!
          stage.update(stop.position.x, stop.position.z, 0)
          scan(stop, { include: (mesh) => mesh.name === 'Zufahrt' })
        }
        scan(root, { include: (m) => m.name === 'Freigabe' })
        break
      case 'Rhein · Schifffahrt': {
        const docks = root.children.filter((m) => m.name === 'Anleger')
        expect(docks.length).toBeGreaterThan(0)
        for (const dock of docks) {
          stage.update(dock.position.x, dock.position.z, 0)
          scan(dock)
        }
        break
      }
      case 'Nordbrücken':
      case 'Düsseldorfer Brückenfamilie':
        for (const bridge of root.children) {
          if (!vehicles.includes(bridge.name))
            scan(bridge, { include: (m) => !vehicles.includes(m.name) })
        }
        break
      case 'Kasematten · Rheinwerft':
        furniture(course, stage)
        scan(root, { include: (m) => m.name !== 'Kontaktschatten' })
        break
      case 'Marina Düsseldorf':
      case 'Hafenmund':
      case 'Handelshafen':
      case 'Rheinpark Golzheim · Ufermauer':
        // The offline variant was verified empty in check().
        if (root.children.length) scan(root)
        break
      case 'Rheinwiesen · Wegsäume':
        // GPU-instanced blades have no CPU position. The separate verge sweep
        // checks root positions and wind radii against the complete road.
        expect(root.children).toHaveLength(4)
        break
      case 'Nordrunde · Spaziergänge':
        // Moving pedestrians have their own path sweep in north-walks/clearance.test.ts.
        scan(root.children[1], { label: 'Nordrunde · Bänke und Promenaden' })
        break
      case 'Feldhecken · Wittlaer':
      case 'Ackerbogen · Mündelheim bis Bockum':
      case 'Lohausen · Deich und Feldmark':
      case 'Langst · Höfe am Deich':
        scan(root, { foliage: true })
        break
      case 'Stockum · Arena und Messe':
        scan(root, {
          include: (m) => m.name !== 'Anflug · Bodenschatten' && m.name !== 'Düsseldorf · Anflug 05L',
        })
        break
      default:
        scan(root)
    }
  }
}

async function check(course: Circuit, fallback: boolean) {
  headless(course, fallback)
  // Pass-through spies expose the complete data before view-dependent culling.
  const north = vi.spyOn(groves, 'renderTrees')
  const urbanTrees = vi.spyOn(trees, 'createTrees')
  const beds = vi.spyOn(banks, 'beds')
  const long = course.id === 'long'
  const all = long ? await country(course) : await urban(course)
  try {
    if (!long) all.push(createRiverLife(course.geography))
    const checks = inspection(course, true)
    const { scan, totals } = checks
    const plants = (long ? north : urbanTrees).mock.calls[0][0]
    const terrain = all.find((s): s is Terrain => 'ground' in s)!
    const byName = (name: string) => {
      const stage = all.find((s) => s.root.name === name)
      if (!stage?.root.children.length) throw new Error('Missing live stage ' + name)
      return stage
    }
    const treesStage = byName(long ? 'Nordrunde – Gehölze' : 'Rhein – vegetation')
    const revetments = long ? byName('Rhein · Uferbefestigungen') : null
    if (!fallback) {
      byName(long ? 'Rhein · Golzheim bis Uerdingen' : 'Düsseldorf · Uferfassaden')
      if (long)
        expect(plants.length, 'No additional groves loaded').toBeGreaterThan(readSites(roadside).length)
    }
    if (long) {
      byName('Krefeld · Rheinhafen')
      byName('Krefeld · Bataverstraße und Hafenbahn')
      byName('Niederrhein · Historische Rheinfront')
      byName('Stockum · Arena und Messe')
      byName('Nordrunde · Spaziergänge')
      byName('Deichweg · Golzheim – Uerdingen')
      byName('Rhein · Kilometer 760 bis 756')
      byName('Feldhecken · Wittlaer')
      byName('Ackerbogen · Mündelheim bis Bockum')
      byName('Lohausen · Deich und Feldmark')
      byName('Langst · Höfe am Deich')
      byName('Autofähre Langst-Kierst – Kaiserswerth')
      const bridges = byName('Nordbrücken')
      expect(bridges.root.children.map((m) => m.name)).toEqual(
        course.geography.bridges.map((b) => b.name),
      )
    } else {
      byName('Rheinrunde')
      byName('Düsseldorf · Rheinufer')
      byName('Kaiserufer · Golzheim und Oberkassel')
      byName('Düsseldorfer Brückenfamilie')
      byName('Düsseldorf · Landmarken')
      byName('Kasematten · Rheinwerft')
      byName('Am Strom')
      byName('Rheinpark · Wiesen')
      byName('Tonhallenufer · Ehrenhof')
      byName('Bilker Hafenkran')
      // The procedural terrain has no basin. Leave its pontoons, bridges and stone banks out.
      // Its bank has no step either, so the flood wall in Golzheim stays away.
      const basin = ['Marina Düsseldorf', 'Handelshafen', 'Hafenmund', 'Rheinpark Golzheim · Ufermauer']
      for (const name of basin) {
        if (fallback) {
          const stage = all.find((s) => s.root.name === name)
          if (name === 'Marina Düsseldorf') expect(stage?.root.visible).toBe(false)
          expect(stage?.root.children, name).toHaveLength(0)
        } else byName(name)
      }
    }
    byName('Rheinwiesen · Wegsäume')
    surface(course, terrain, fallback, scan)
    structures(
      course,
      all.filter((s) => s !== terrain && s !== treesStage && s !== revetments),
      scan,
    )
    if (revetments) riverbank(course, revetments, beds.mock.results[0].value.indices, scan)
    for (const { mesh, label, foliage } of vegetation(course, treesStage, plants))
      scan(mesh, { label, foliage })
    expect(Object.keys(totals).some((name) => name.startsWith('bush-'))).toBe(true)
    expect(Object.keys(totals).some((name) => name.startsWith('plane-') && name.endsWith('wood'))).toBe(
      true,
    )

    console.info(
      course.id,
      course.length.toFixed(2) + ' m,',
      course.points.length,
      'edges,',
      plants.length,
      'plants. Triangle visits',
      totals,
    )
    await finishInspection(course, fallback, checks)
  } finally {
    for (const stage of all) stage.dispose()
  }
}

async function finishInspection(
  course: Circuit,
  fallback: boolean,
  checks: ReturnType<typeof inspection>,
) {
  const { body, camera, wind, room } = checks
  console.info('Camera probes', camera.length ? '\n' + camera.join('\n') : 'clear')
  console.info('Wind envelope (advisory)', wind.length ? '\n' + wind.join('\n') : 'clear')
  expect(body, 'Rider corridor, edge starts in metres').toEqual([])
  expect(camera, 'Camera envelope, edge starts in rider metres').toEqual([])
  const out = process.env.STROM_CAMERA_OUT
  if (room && out) {
    await mkdir(out, { recursive: true })
    await writeFile(
      join(out, course.id + (fallback ? '-offline' : '-full') + '.json'),
      JSON.stringify(room.bins),
    )
  }
  expect(obstructedOrbits(course, room!), 'Free camera lateral room, edge starts in metres').toEqual([])
}

async function checkHavel(fallback: boolean) {
  const course = circuits.havel
  headless(course, fallback)
  const all = await havel(course)
  try {
    const checks = inspection(course, true)
    const { scan, totals } = checks
    const fixed = [
      'Grunewald · Fahrbahn',
      'Havelchaussee · Haltestellen',
      'Grunewald · AVUS',
      'Berlin · Schmetterlingsplatz',
      'Grunewald · Waldsaum',
      'Berlin · Öffentliche Beleuchtung',
      'Berlin · Westend, Grunewald und Eichkamp',
      'Havelrunde · Brücken und Bahnhöfe',
      'Jafféstraße · Berliner Bahneinschnitt',
      'Berlin · Heerstraße und Eichkamp',
      'Berlin · Vorgärten am Rupenhorn, an der Heerstraße und in Eichkamp',
      'Berlin · Fernhain',
      'Karlsberg · Grunewaldturm und Kaisergarten',
      'Berlin · Messe Süd und AVUS',
    ]
    const stage = (name: string) => {
      const current = all.find((s) => s.root.name === name)
      if (!current?.root.children.length) throw new Error('Missing live Berlin stage ' + name)
      return current
    }
    const model = all.find((s): s is Terrain => 'ground' in s)!
    expect(model.root.name).toContain(fallback ? 'Basismodell' : 'DGM1')
    const strip = terrainStrip(course, model.ground)
    try {
      scan(strip, { terrain: true })
    } finally {
      strip.geometry.dispose()
      strip.material.dispose()
    }
    for (const name of fixed) {
      const { root } = stage(name)
      // Moving buses and trains have separate sweeps. Their instance
      // buffers at the spawn position cover just a fraction of the lap.
      scan(root, { include: (m) => !('isInstancedMesh' in m) })
    }
    stage('Traditionsbus · 218 Pfaueninsel')
    expect(stage('Berlin · Öffentliche Beleuchtung').lamps!.length).toBeGreaterThan(300)
    const city = stage('Berlin · Westend, Grunewald und Eichkamp')
    if (!fallback) expect(city.root.children.length).toBeGreaterThan(100)
    // GPU-instanced ferns, litter and grasses use the separate 2 m
    // footprint sweep in tools/waldgrund/audit.test.ts.
    stage('Grunewald · Waldgrund')
    stage('Havelrunde · Spaziergänge')
    stage('Rheinradweg · Gegenverkehr')
    const fleet = ['Havelrundfahrt', 'Jollenkreuzer', 'Einer', 'Inselfähre Lindwerder', 'Fahrwasser']
    // The moving reeds have a separate, wind-expanded footprint audit.
    const wall = stage('Havel · Ufersaum').root.getObjectByName('Fischereiamt · Ufermauer')
    if (!fallback) expect(wall).toBeDefined()
    if (wall) scan(wall)
    const havens = stage('Havelwind')
    scan(havens.root, { include: (m) => !fleet.includes(m.name) })
    for (const mesh of grunewald(course, stage('Grunewald'))) {
      try {
        scan(mesh, { foliage: true })
      } finally {
        mesh.geometry.dispose()
      }
    }
    console.info(course.id, course.length.toFixed(2) + ' m,', course.points.length, 'edges,', totals)
    await finishInspection(course, fallback, checks)
  } finally {
    for (const stage of all) stage.dispose()
  }
}

async function checkPaderborn(fallback: boolean) {
  const course = circuits.haxterberg
  const packed = !fallback && existsSync(join(assets, 'paderborn/stadt.bin'))
  if (!fallback && process.env.STROM_ASSETS && !packed) {
    // Only a verified release predating the model may omit it in a full run.
    const index = new URL('../../scripts/assets-release.sha256', import.meta.url)
    const released = parseIndex(await readFile(index, 'utf8'))
    expect(await inspect(assets, released), 'Incomplete data pack in ' + assets).toEqual([])
  }
  headless(course, fallback)
  const hedges = vi.spyOn(groves, 'renderTrees')
  const all = await paderborn(course, new T.LoadingManager(), async () => {})
  try {
    const checks = inspection(course, true)
    const stage = (name: string) => {
      const current = all.find((s) => s.root.name === name)
      if (!current?.root.children.length) throw new Error('Missing live Paderborn stage ' + name)
      return current
    }
    const forest = stage('Paderborn · Laubwald und Gärten')
    const open = stage('Paderborn · Hecken und Straßenbäume')
    // Grasses and herbs live on the graphics chip. src/paderborn/vegetation checks each footprint.
    const verge = stage('Paderborn · Wegrain und Waldboden')
    // Walkers are swept along their paths in tools/encounters, like the bikes.
    const walkers = stage('Paderborn · Menschen')
    const parking = stage('Paderborn · Parkende Autos') as ReturnType<typeof createParking>
    parking.showAll()
    const city = stage('Paderborn · Altstadt, Hamborn, Borchen und Wewer')
    expect(city.root.children.some((mesh) => mesh.name === 'Paderborn 0')).toBe(packed)
    console.info('Paderborn buildings:', packed ? 'LoD2 package' : 'fallback')
    for (const stage of all) {
      // Moving bikes are swept against the player separately in tools/encounters.
      if (stage === forest || stage === open || stage === verge || stage === walkers) continue
      if ('sidePass' in stage) continue
      checks.scan(stage.root, { terrain: stage.root.name === 'Paderborn · Gelände' })
    }
    for (const { mesh, label, foliage } of vegetation(course, open, hedges.mock.calls[0][0]))
      checks.scan(mesh, { label, foliage })
    for (const mesh of grunewald(course, forest)) {
      try {
        checks.scan(mesh, { foliage: true })
      } finally {
        mesh.geometry.dispose()
      }
    }
    expect(checks.totals['Flugplatz Paderborn-Haxterberg']).toBeGreaterThan(0)
    expect(checks.totals['Paderborn · Wahrzeichen']).toBeGreaterThan(0)
    expect(checks.totals['Paderborn · Straßen- und Bahnbrücken']).toBeGreaterThan(0)
    for (const name of ['Straßenlaternen', 'Straßenmöbel', 'Ortstafeln und Wegweiser', 'Parkende Autos'])
      expect(checks.totals['Paderborn · ' + name], name).toBeGreaterThan(0)
    await finishInspection(course, fallback, checks)
  } finally {
    for (const stage of all) stage.dispose()
  }
}

describe(circuits.haxterberg.title, () => {
  it('live road, terrain, town, airfield and valley', () => checkPaderborn(false), 120_000)
  it.skipIf(process.env.STROM_FALLBACK !== '1')(
    'live offline scene',
    () => checkPaderborn(true),
    120_000,
  )
})

const berlinModel = ['havel-terrain/grunewald-v1.bin', 'havelstadt/stadt.bin']
const missingBerlin = berlinModel.filter((path) => !existsSync(join(assets, path)))
describe(circuits.havel.title, () => {
  it.skipIf(!process.env.STROM_ASSETS && missingBerlin.length > 0)(
    'live DGM1 and buildings',
    async () => {
      expect(missingBerlin, 'Missing Berlin files in ' + assets).toEqual([])
      await checkHavel(false)
    },
    120000,
  )
  it.skipIf(process.env.STROM_FALLBACK !== '1')('live offline scene', () => checkHavel(true), 120000)
})

for (const course of [circuits.long, circuits.city, circuits.north]) {
  const required =
    course.id === 'long'
      ? [
          'fernrelief/0.bin',
          'fernrelief/1.bin',
          'fernrelief/2.bin',
          'fernrelief/3.bin',
          'fernrelief/detail.bin',
          'fernrelief/horizon.webp',
          'nordstadt/stadt.bin',
          'nordgruen/groves.csv',
        ]
      : ['terrain/' + (course.id === 'city' ? 'rhine' : 'north') + '.bin', 'twin/ufer.bin']
  const missing = required.filter((path) => !existsSync(join(assets, path)))
  describe(course.title, () => {
    it.skipIf(!process.env.STROM_ASSETS && missing.length > 0)(
      'live DGM1 and buildings',
      async () => {
        expect(missing, 'Missing files in ' + assets).toEqual([])
        await check(course, false)
      },
      120000,
    )
    it.skipIf(process.env.STROM_FALLBACK !== '1')(
      'live offline scene',
      () => check(course, true),
      120000,
    )
  })
}
