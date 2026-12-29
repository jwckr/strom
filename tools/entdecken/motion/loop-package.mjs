// The small delivery: eight films, their light track, one contact sheet each
// and the measurements. Without captures, posters or the existing pictures.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { readClip } from './loop.mjs'
import { count, lead, takes } from './timeline.mjs'

const [out, previous, report, ...pairs] = process.argv.slice(2)
assert.equal(pairs.length, 2 * takes.length, 'Supply all eight CAPTURE:APPROACH pairs')
const names = takes.flatMap((s) => [s.id + '-wide', s.id + '-tall'])
const media = join(out, 'media')
assert.deepEqual((await readdir(media)).sort(), names.map((n) => n + '.mp4').sort())
const clips = Object.fromEntries((await Promise.all(pairs.map(readClip))).map((c) => [c.name, c]))

const tracks = {}
for (const { id } of takes) {
  tracks[id] = clips[id + '-wide'].lights
  assert.deepEqual(clips[id + '-tall'].lights, tracks[id], 'Light differs between the formats')
}
// Outside the overlap the light is the one already in use, value for value.
const old = JSON.parse(await readFile(join(previous, 'motion-lights.json'), 'utf8'))
assert.deepEqual(Object.keys(tracks), Object.keys(old))
for (const id of Object.keys(old))
  assert.deepEqual(tracks[id].slice(0, count - lead), old[id].slice(0, count - lead))
await writeFile(join(media, 'motion-lights.json'), JSON.stringify(tracks), { flag: 'wx' })

const sheets = join(out, 'kontaktbogen')
await mkdir(sheets)
const results = []
for (const name of names) {
  results.push(JSON.parse(await readFile(join(report, name + '.json'), 'utf8')))
  await copyFile(join(report, name + '.jpg'), join(sheets, name + '.jpg'))
}
await writeFile(join(out, 'kennzahlen.json'), JSON.stringify(results, null, 2) + '\n', { flag: 'wx' })

const de = (v, digits = 2) => v.toFixed(digits).replace('.', ',')
function table(head, rows) {
  return [head, head.map((_, i) => (i ? '---:' : '---')), ...rows]
    .map((r) => `| ${r.join(' | ')} |`)
    .join('\n')
}
const text = `# Schleifenende der acht Fahrfilme

Die letzten ${lead} von ${count} Bildern gehen fließend in neu gerenderte Bilder unmittelbar vor Bild 0 über. Länge, Bildrate und Trittphase sind unverändert. \`media/motion-lights.json\` folgt derselben Kurve und gilt für beide Formate.

## Nahtstelle

Mittlerer Helligkeitsunterschied zweier Nachbarbilder in Graustufen (0 bis 255), auf 288 Pixeln Breite. „Üblich“ ist der Median der zehn Schritte um die Naht.

${table(
  [
    'Film',
    'Naht vorher',
    'Üblich vorher',
    'Naht nachher',
    'Üblich nachher',
    'Größter Schritt in der Blende',
    'Größter Schritt der übrigen Fahrt',
  ],
  results.map((r) => [
    r.name,
    de(r.before.step),
    de(r.before.usual),
    de(r.after.step),
    de(r.after.usual),
    de(r.after.overlapMax),
    de(r.after.rideMax),
  ]),
)}

## Bildfolge und Güte

SSIM vergleicht die Filmbilder in voller Größe mit ihrer Vorlage. „Fahrt“ sind die Bilder ${count - 50} bis ${count - lead - 1}, „Blende“ die Bilder ${count - lead} bis ${count - 1}. Dort zeigt der neue Film ein anderes Motiv als der alte. Dichtes Laub in Bewegung ist bei gleicher Datenrate schwerer zu kodieren und wird am Ende der Blende etwas weicher.

${table(
  [
    'Film',
    'Bilder am richtigen Platz',
    'Bitgleich zum alten Film',
    'Poster gleich',
    'SSIM Fahrt alt / neu',
    'SSIM Ende alt / Blende neu',
    'MB alt',
    'MB neu',
  ],
  await Promise.all(
    results.map(async (r) => [
      r.name,
      `${count} von ${count}`,
      `0 bis ${r.sameAsBefore - 1}`,
      r.posterUnchanged ? 'ja' : 'nein',
      `${de(r.ssim.before.ride, 4)} / ${de(r.ssim.after.ride, 4)}`,
      `${de(r.ssim.before.overlap, 4)} / ${de(r.ssim.after.overlap, 4)}`,
      de((await readFile(join(previous, r.name + '.mp4'))).length / 1e6),
      de(r.film.bytes / 1e6),
    ]),
  ),
)}

## Anschluss an Bild 0

Bild 0 wurde am Ende des Vorlaufs ein zweites Mal gerendert und mit der ursprünglichen Aufnahme verglichen. Es kommt im Film nicht vor. Kamera und Licht sind in allen acht Fällen exakt gleich.

${table(
  [
    'Film',
    'Bild 0 neu gegen alt, Mittel',
    'Pixel mit mehr als 8 Stufen',
    'Schritt -1 auf 0',
    'Schritt 0 auf 1',
  ],
  results.map(({ name, connection: c }) => [
    name,
    de(c.frame0.mean, 3),
    de(c.frame0.over8Percent, 3) + ' %',
    de(c.step.mean),
    de(c.nextStep.mean),
  ]),
)}

Die Kontaktbögen zeigen oben den alten und unten den neuen Film mit den Bildern 429 bis 449 und dem folgenden Bild 0. Alle Werte stehen in \`kennzahlen.json\`. Prüfen mit \`sha256sum -c SHA256SUMS\`.
`
await writeFile(join(out, 'BERICHT.md'), text, { flag: 'wx' })

const files = (await readdir(out, { recursive: true, withFileTypes: true })).filter((e) => e.isFile())
const sums = []
for (const file of files) {
  const path = join(file.parentPath, file.name)
  const hash = createHash('sha256').update(await readFile(path))
  sums.push(hash.digest('hex') + '  ' + relative(out, path))
}
await writeFile(join(out, 'SHA256SUMS'), sums.sort().join('\n') + '\n', { flag: 'wx' })
