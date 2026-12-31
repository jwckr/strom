// Everything that has to travel with Strom.app: licence texts of the bundled software and the map
// data derived from OpenStreetMap, which the ODbL asks us to offer alongside the finished app.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

const packages = [
  'three',
  'react',
  'react-dom',
  'scheduler',
  'idb',
  '@phosphor-icons/react',
  '@fontsource-variable/geist',
  '@fontsource/barlow-semi-condensed',
]
const escape = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/** Tables are taken as a whole. Of the modules only those files that list coordinates. */
const table = /\.(json|csv)$/
const listing =
  /^(data|sites?|water|layout|streets|plots|groves|farms|stoessensee|contours|.*[sS]urvey)\.ts$/

// These route-specific coordinate tables live alongside the code that
// transforms them. Include the local origin and axes with the coordinates.
const routeTables = new Set([
  'arag/junction.ts',
  'grafenberg/b7Crossings.ts',
  'grafenberg/duesselBridges.ts',
  'grafenberg/islandCrossings.ts',
  'grafenberg/parkJunctions.ts',
  'grafenberg/simrock.ts',
  'grafenberg/stadiumSteps.ts',
  'grafenberg/tramIslands.ts',
  'grafenberger-rennbahn/index.ts',
  'loensstadion/index.ts',
  'neuhaus/index.ts',
  'paderborn/lakeField.ts',
  'wolfsaap/index.ts',
])

export function mapData(source) {
  return readdirSync(source, { recursive: true })
    .map(String)
    .filter((file) => table.test(file) || listing.test(basename(file)) || routeTables.has(file))
    .sort()
}

const note = `Strom · abgeleitete Kartendaten

Diese Dateien enthalten bearbeitete Auszüge aus OpenStreetMap, teils ergänzt um amtliche Höhen-,
Gebäude-, Luftbild- und Vegetationsdaten aus Nordrhein-Westfalen, Düsseldorf und Berlin.
Für Paderborn stammen die Kartendaten aus dem Geofabrik-Auszug Detmold vom 27.12.2026
und die Höhen aus DGM1 und DOM1 (2022 und 2023), die Gebäude aus LoD2 (2026) und die Bodenfarben
aus Luftbildern (2024) von Geobasis NRW (DL-DE Zero 2.0).

© OpenStreetMap-Mitwirkende, https://www.openstreetmap.org/copyright
Lizenz dieser Datensammlung: Open Database License (ODbL) 1.0,
https://opendatacommons.org/licenses/odbl/1-0/

Die ODbL gilt für die Daten in diesem Archiv. Einige Tabellen sind zusammen mit ihren
Umrechnungen und Darstellungsfunktionen enthalten. Der Programmcode steht unter der
GNU AGPL 3.0 oder neuer. Der Lizenztext liegt in der Datei Lizenzen.html neben diesem Archiv.

Die Ordner entsprechen den Orten im Spiel. JSON und CSV sind Tabellen. In den TypeScript-Dateien
stehen Listen mit Koordinaten in Metern, bezogen auf einen lokalen Ursprung der jeweiligen Stadt.
Weitere, zusammengefasste Geländedateien liegen offen in Strom.app unter Contents/Resources/dist.

Die Daten beschreiben eine Spielwelt und eignen sich nicht zur Navigation.
`

export function writeLicenses(project, runtime, target) {
  mkdirSync(target)
  const texts = packages.map((name) => {
    const folder = join(project, 'node_modules', name)
    const { version, license } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))
    return { name: `${name} ${version}`, license, text: readFileSync(join(folder, 'LICENSE'), 'utf8') }
  })
  texts.unshift({
    name: 'Strom',
    license: 'AGPL-3.0-or-later',
    text: readFileSync(join(project, 'LICENSE'), 'utf8'),
  })
  texts.push({
    name: 'Node.js ' + basename(runtime),
    license: 'MIT und weitere',
    text: readFileSync(join(runtime, 'LICENSE'), 'utf8'),
  })
  const parts = texts.map(
    ({ name, license, text }) =>
      `<details><summary>${escape(name)} <small>${escape(license)}</small></summary><pre>${escape(text)}</pre></details>`,
  )
  writeFileSync(
    join(target, 'Lizenzen.html'),
    `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Strom · Lizenzen und Quellen</title>
<style>:root{color-scheme:light dark}body{font:16px/1.55 -apple-system,sans-serif;max-width:46rem;margin:3rem auto;padding:0 1.25rem}
details{border-top:1px solid #8885;padding:.7rem 0}summary{cursor:pointer;font-weight:600}small{font-weight:400;opacity:.7;margin-left:.4rem}pre{white-space:pre-wrap;font-size:12px}</style>
</head><body>
<h1>Lizenzen und Quellen</h1>
<p>Strom ist freie Software unter der <a href="https://www.gnu.org/licenses/agpl-3.0.html">GNU AGPL 3.0</a> oder neuer, ohne jede Gewährleistung. Den Quellcode gibt es unter <a href="https://github.com/jwckr/strom">github.com/jwckr/strom</a>. Name und Logo gehören nicht zu dieser Lizenz.</p>
<p lang="en">Strom is free software under the GNU AGPL 3.0 or later, without any warranty. The source code is at github.com/jwckr/strom. The name and logo are not covered by this licence.</p>
<h2>Karten und Gelände</h2>
<p>Kartendaten © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap-Mitwirkende</a>, <a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL 1.0</a>. Die daraus abgeleiteten Daten liegen in <a href="Strom-Kartendaten.zip">Strom-Kartendaten.zip</a> neben dieser Seite, ebenfalls unter der ODbL 1.0.</p>
<p>Gelände, Oberflächenmodelle, Gebäude und Luftbilder von Geobasis NRW, der Landeshauptstadt Düsseldorf und dem Geoportal Berlin, <a href="https://www.govdata.de/dl-de/zero-2-0">Datenlizenz Deutschland – Zero 2.0</a>. Für das Spiel bearbeitet.</p>
<p>Oberflächen und Himmel von <a href="https://polyhaven.com/">Poly Haven</a> und Gesichter auf Basis von <a href="https://static.makehumancommunity.org/">MakeHuman</a>, jeweils CC0.</p>
<h2>Software und Schriften</h2>
${parts.join('\n')}
</body></html>
`,
  )

  const name = 'Strom-Kartendaten'
  const folder = join(target, name)
  const source = join(project, 'src')
  mkdirSync(folder)
  writeFileSync(join(folder, 'LIESMICH.txt'), note)
  for (const file of mapData(source)) {
    mkdirSync(join(folder, dirname(file)), { recursive: true })
    copyFileSync(join(source, file), join(folder, file))
  }
  const options = ['-c', '-k', '--norsrc', '--keepParent']
  execFileSync('/usr/bin/ditto', [...options, folder, folder + '.zip'])
  rmSync(folder, { recursive: true })
}
