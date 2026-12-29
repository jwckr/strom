#!/usr/bin/env node
// Setzt die Produktseite mit Filmen und Bildern zusammen. Die Medien gehören nicht ins Repository.
// node produkt/bauen.mjs <Ordner mit en/ und de/ mit cockpit.png, live.png, umkleide.png, dazu filme/> <Ausgabeordner> [--nur-text | --nur-bilder | --nur-filme] [Film …]
import { execFile } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { runnerImport } from 'vite'

const project = resolve(fileURLToPath(new URL('.', import.meta.url)), '..')
const [bilder, ausgabe] = process.argv.slice(2).map((p) => resolve(p))
if (!ausgabe) throw Error('Aufruf: node produkt/bauen.mjs <Bilder> <Ausgabe>')
const medien = join(ausgabe, 'medien')
mkdirSync(medien, { recursive: true })
const ff = (...args) =>
  promisify(execFile)('ffmpeg', [
    '-nostdin',
    '-v',
    'error',
    '-y',
    '-threads',
    '3',
    '-filter_threads',
    '2',
    ...args,
  ])

const runden = [
  {
    id: 'haxterberg',
    film: 'haxterberg',
    name: 'Haxterberg und Almetal',
    ort: 'Paderborn',
    text: '[[Climb from the market square to the airfield, then ride back through the Alme valley.||Vom Markt hinauf zum Flugplatz und durchs Almetal zurück.]]',
    bild: '[[Cycling past the fountain on Paderborn’s market square||Am Brunnen auf dem Paderborner Markt]]',
  },
  {
    id: 'city',
    film: 'rheinrunde',
    name: 'Rheinrunde',
    ort: 'Düsseldorf',
    text: '[[Burgplatz, Medienhafen and back across the Rhine.||Burgplatz, Medienhafen und zurück über den Rhein.]]',
    bild: '[[Evening sun in the Medienhafen with the Gehry buildings||Abendsonne im Medienhafen mit den Gehry-Bauten]]',
  },
  {
    id: 'long',
    film: 'rheinschleife',
    name: 'Große Rheinschleife',
    ort: '[[Düsseldorf to Krefeld||Düsseldorf bis Krefeld]]',
    text: '[[Castle ruins, wide meadows and long dykes.||Burgruine, weite Wiesen und lange Deiche.]]',
    bild: '[[Sunset by the castle ruins on the Rhine||Sonnenuntergang an der Burgruine am Rhein]]',
  },
  {
    id: 'north',
    film: 'loericker',
    name: 'Löricker Runde',
    ort: 'Düsseldorf',
    text: '[[Over two bridges and through the Rhine meadows.||Über zwei Brücken und durch die Rheinwiesen.]]',
    bild: '[[Daytime on a Rhine bridge||Tag auf einer Rheinbrücke]]',
  },
  {
    id: 'havel',
    film: 'havelrunde',
    name: 'Havelrunde',
    ort: 'Berlin',
    text: '[[Grunewald forest, Havelchaussee and the climb to the tower.||Grunewald, Havelchaussee und der Anstieg zum Turm.]]',
    bild: '[[Forest on Havelchaussee||Wald an der Havelchaussee]]',
  },
]

copyFileSync(join(project, 'README.md'), join(ausgabe, 'README.md'))

const { module } = await runnerImport(join(project, 'src/world/course.ts'), {
  configFile: false,
  logLevel: 'error',
})
const zweisprachig = (n) => `[[${n.toFixed(1)}||${n.toFixed(1).replace('.', ',')}]]`
const zahl = (n, stellen) =>
  n.toLocaleString('en-GB', { minimumFractionDigits: stellen, maximumFractionDigits: stellen })
for (const runde of runden) {
  const course = module.circuits[runde.id]
  const punkte = Array.from({ length: 220 }, (_, i) => course.position((i / 220) * course.length))
  const x0 = Math.min(...punkte.map((p) => p.x))
  const z0 = Math.min(...punkte.map((p) => p.z))
  const breite = Math.max(...punkte.map((p) => p.x)) - x0
  const hoehe = Math.max(...punkte.map((p) => p.z)) - z0
  const k = 200 / Math.max(breite, hoehe)
  Object.assign(runde, {
    km: zweisprachig(course.length / 1000),
    hm: zahl(course.ascent, 0),
    w: Math.round(breite * k),
    h: Math.round(hoehe * k),
    d:
      'M' +
      punkte.map((p) => `${((p.x - x0) * k).toFixed(1)} ${((p.z - z0) * k).toFixed(1)}`).join('L') +
      'Z',
  })
}
const github = 'https://github.com/jwckr/strom'
// The signed build can lag behind main. /releases/latest skips pre-releases.
const { version } = JSON.parse(readFileSync(join(project, 'produkt/download.json'), 'utf8'))
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Ungültige Downloadversion.')
const texte = {
  ziel: `${github}/releases/download/v${version}/Strom-${version}.dmg`,
  github,
  version,
  release: `${github}/releases/tag/v${version}`,
}
const quellen = (name) =>
  `<source media="(max-width:760px)" src="medien/${name}-klein.mp4" type="video/mp4"><source src="medien/${name}-gross.mp4" type='video/mp4; codecs="hvc1.1.6.L153.B0"'><source src="medien/${name}.mp4" type="video/mp4">`
const seite = readFileSync(join(project, 'produkt/index.html'), 'utf8')
// [[English||Deutsch]] becomes two spans, or an attribute with its German counterpart.
const runde = (r) => {
  const featured = r.id === 'haxterberg'
  const note = featured
    ? `<a class="credit" href="${github}/pull/1">[[Route contributed by David||Streckenbeitrag von David]] ↗</a>`
    : ''
  const news = featured ? `<strong class="new">[[New in ${version}||Neu in ${version}]]</strong>` : ''
  return `<article class="route pad" id="${r.id}"><video src="medien/${r.film}.mp4" poster="medien/${r.film}.jpg" muted loop playsinline preload="none" aria-label="${r.bild}"></video><div><svg viewBox="0 0 ${r.w} ${r.h}" aria-hidden="true"><path d="${r.d}"/></svg><div>${news}<h3>${r.name}</h3><p>${r.ort} · <b>${r.km} km</b> · <b>${r.hm} m ↑</b><br>${r.text}</p>${note}</div></div></article>`
}
// The scroll sequence. All films keep the rider at the same place in the frame.
const szenen = [
  [
    'havel',
    'fahrt-havel',
    'Berlin',
    '[[Through the Grunewald, along the Havel||Durch den Grunewald, an der Havel entlang]]',
  ],
  [
    'haxterberg',
    'fahrt-paderborn',
    'Paderborn',
    '[[Past Schloß Hamborn in the evening sun||In der Abendsonne an Schloß Hamborn vorbei]]',
  ],
  [
    'city',
    'fahrt-abend',
    'Düsseldorf',
    '[[Back by the bridges at nightfall||Bei Einbruch der Nacht zurück an den Brücken]]',
  ],
]
const szene = ([id, film, ort, text]) => {
  const r = runden.find((r) => r.id === id)
  return `<div class="scene pad"><video src="medien/${film}.mp4" poster="medien/${film}.jpg" muted loop playsinline preload="none" aria-hidden="true"></video><div class="place"><svg viewBox="0 0 ${r.w} ${r.h}" aria-hidden="true"><path d="${r.d}"/></svg><div><strong>${ort}</strong><p>${text}</p></div></div></div>`
}
const [featured, ...others] = runden.map(runde)
const pairs = []
for (let i = 0; i < others.length; i += 2)
  pairs.push('<div class="pair">' + others.slice(i, i + 2).join('') + '</div>')
const tag = /<[a-z][^>]*\[\[[^>]*>/g
const attribut = / ([a-z-]+)="\[\[(.*?)\|\|(.*?)\]\]"/g
const html = seite
  .replace('<!--RUNDEN-->', featured + pairs.join('\n'))
  .replace('<!--SZENEN-->', szenen.map(szene).join('\n'))
  .replace(
    /(<video) src="medien\/([a-z-]+)\.mp4"([^>]*)>/g,
    (_, tag, name, rest) => `${tag}${rest}>${quellen(name)}`,
  )
  .replace(/\{\{([a-z-]+)\}\}/g, (_, name) => texte[name])
  .replace(tag, (text) => {
    const deutsch = {}
    const neu = text.replace(attribut, (_, name, en, de) => {
      deutsch[name] = de
      return ` ${name}="${en}"`
    })
    return neu.replace(/>$/, ` data-de='${JSON.stringify(deutsch)}'>`)
  })
  .replace(/\[\[(.*?)\|\|(.*?)\]\]/gs, '<span lang="en">$1</span><span lang="de">$2</span>')
if (/\[\[|\{\{|undefined/.test(html) || /RUNDEN|SZENEN/.test(html))
  throw Error('Nicht alle Texte wurden eingesetzt.')
writeFileSync(join(ausgabe, 'index.html'), html)
writeFileSync(join(ausgabe, '.nojekyll'), '')

for (const name of ['strom-marke.svg', 'strom-klein.svg'])
  copyFileSync(join(project, 'public', name), join(medien, name))
const fonts = join(project, 'node_modules')
copyFileSync(
  join(fonts, '@fontsource/barlow-semi-condensed/files/barlow-semi-condensed-latin-800-italic.woff2'),
  join(medien, 'barlow-800i.woff2'),
)
copyFileSync(
  join(fonts, '@fontsource-variable/geist/files/geist-latin-wght-normal.woff2'),
  join(medien, 'geist.woff2'),
)

if (process.argv.includes('--nur-text')) {
  console.log(ausgabe)
  process.exit()
}
// Masters come from aufnahmen.mjs with about 100 Mbit/s. HEVC keeps them sharp and small in Safari and
// Chrome on the Mac, H.264 covers everything else, phones get their own size. Asphalt has endless
// detail, so every version has a fixed budget. Only the scroll sequence fills the whole screen.
const farbe = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1']
const immer = ['-an', '-pix_fmt', 'yuv420p', '-g', '60', '-movflags', '+faststart', ...farbe]
const hevc = (mbit) => [
  ...(process.platform === 'darwin'
    ? ['-c:v', 'hevc_videotoolbox', '-allow_sw', '1']
    : [
        '-c:v',
        'libx265',
        '-preset',
        'medium',
        '-x265-params',
        'pools=3:frame-threads=2:log-level=error',
      ]),
  '-tag:v',
  'hvc1',
  // Without a ceiling the hardware encoder doubles its target on asphalt.
  ...['-b:v', mbit + 'M', '-maxrate', 1.25 * mbit + 'M', '-bufsize', 2.5 * mbit + 'M'],
]
const h264 = (mbit) => [
  ...['-c:v', 'libx264', '-preset', 'medium', '-threads', '4', '-crf', '21'],
  ...['-maxrate', mbit + 'M', '-bufsize', 2 * mbit + 'M'],
]
const breit = (w, vorher = '') => ['-vf', `${vorher}scale='min(${w},iw)':-2:flags=lanczos`]
// These two are cuts from the shared masters with a moving camera. Their end dissolves into the start.
const offen = new Set(['rheinrunde', 'sonne'])
const naht = `split[a][b];[a]trim=start_frame=24,setpts=PTS-STARTPTS[x];[b]trim=end_frame=24,setpts=PTS-STARTPTS[y];[x][y]xfade=duration=0.8:offset=${(360 - 48) / 30},`
// The interface follows the language of the page. Rider and scenery are the same in both.
if (!process.argv.includes('--nur-filme'))
  await Promise.all(
    ['cockpit', 'live', 'umkleide'].flatMap((n) =>
      ['en', 'de'].map((l) =>
        ff(
          '-i',
          join(bilder, l, n + '.png'),
          ...breit(2880),
          '-quality',
          '86',
          join(medien, `${n}-${l}.webp`),
        ),
      ),
    ),
  )
// Optional further arguments rebuild single films.
const auswahl = process.argv.slice(4).filter((a) => !a.startsWith('--'))
const alle = ['rheinufer', ...szenen.map((s) => s[1]), ...runden.map((r) => r.film), 'sonne']
const namen = process.argv.includes('--nur-bilder') ? [] : auswahl.length ? auswahl : alle
for (const name of namen) {
  if (!alle.includes(name)) throw Error('Unbekannter Film: ' + name)
  const quelle = join(bilder, 'filme', name + '.mp4')
  const ziel = join(medien, name)
  const buehne = !runden.some((r) => r.film === name)
  const vorher = offen.has(name) ? naht : ''
  // Keep the 1440p HEVC encoder and the two AVC streams out of each other's way.
  await ff(
    '-i',
    quelle,
    ...breit(buehne ? 2560 : 1920, vorher),
    ...hevc(buehne ? 8 : 5),
    ...immer,
    ziel + '-gross.mp4',
  )
  await ff('-i', quelle, ...breit(1920, vorher), ...h264(buehne ? 8 : 6), ...immer, ziel + '.mp4')
  await Promise.all([
    ff('-i', quelle, ...breit(1280, vorher), ...h264(3), ...immer, ziel + '-klein.mp4'),
    ff(
      '-i',
      ziel + '.mp4',
      '-frames:v',
      '1',
      '-vf',
      'scale=in_color_matrix=bt709:out_color_matrix=bt601:in_range=tv:out_range=pc',
      '-q:v',
      '3',
      ziel + '.jpg',
    ),
  ])
}
console.log(ausgabe)
process.exit()
