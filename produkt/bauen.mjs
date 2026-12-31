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
    id: 'grafenberg',
    film: 'grafenberg',
    ort: 'Düsseldorf',
    text: '[[Two climbs, then a winding descent through Aaper Wald.||Zwei Anstiege und eine kurvige Abfahrt durch den Aaper Wald.]]',
    bild: '[[Climbing Rennbahnstraße past the racecourse in Düsseldorf||Auf der Rennbahnstraße an der Düsseldorfer Galopprennbahn vorbei]]',
    pr: 3,
    neu: true,
  },
  {
    id: 'seentour',
    film: 'seentour',
    ort: 'Paderborn',
    text: '[[From the Lippesee past Schloss Neuhaus to the Padersee.||Vom Lippesee an Schloss Neuhaus vorbei zum Padersee.]]',
    bild: '[[Riding along the shore of the Padersee||Fahrt am Ufer des Padersees]]',
    pr: 2,
    neu: true,
  },
  {
    id: 'city',
    film: 'rheinrunde',
    ort: 'Düsseldorf',
    text: '[[Burgplatz, Medienhafen and back across the Rhine.||Burgplatz, Medienhafen und zurück über den Rhein.]]',
    bild: '[[Evening sun in the Medienhafen with the Gehry buildings||Abendsonne im Medienhafen mit den Gehry-Bauten]]',
  },
  {
    id: 'long',
    film: 'rheinschleife',
    ort: '[[Düsseldorf to Krefeld||Düsseldorf bis Krefeld]]',
    text: '[[Castle ruins, wide meadows and long dykes.||Burgruine, weite Wiesen und lange Deiche.]]',
    bild: '[[Sunset by the castle ruins on the Rhine||Sonnenuntergang an der Burgruine am Rhein]]',
  },
  {
    id: 'north',
    film: 'loericker',
    ort: 'Düsseldorf',
    text: '[[Over two bridges and through the Rhine meadows.||Über zwei Brücken und durch die Rheinwiesen.]]',
    bild: '[[Daytime on a Rhine bridge||Tag auf einer Rheinbrücke]]',
  },
  {
    id: 'havel',
    film: 'havelrunde',
    ort: 'Berlin',
    text: '[[Grunewald forest, Havelchaussee and the climb to the tower.||Grunewald, Havelchaussee und der Anstieg zum Turm.]]',
    bild: '[[Forest on Havelchaussee||Wald an der Havelchaussee]]',
  },
  {
    id: 'haxterberg',
    film: 'haxterberg',
    pr: 1,
    ort: 'Paderborn',
    text: '[[Climb from the market square to the airfield, then ride back through the Alme valley.||Vom Markt hinauf zum Flugplatz und durchs Almetal zurück.]]',
    bild: '[[Cycling past the fountain on Paderborn’s market square||Am Brunnen auf dem Paderborner Markt]]',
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
    name: course.title,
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
  `data-klein-src="medien/${name}-klein.mp4" data-gross-src="medien/${name}-gross.mp4" data-src="medien/${name}.mp4"`
const start = '<button type="button" class="play" hidden>[[Play video||Video abspielen]]</button>'
const seite = readFileSync(join(project, 'produkt/index.html'), 'utf8')
// [[English||Deutsch]] becomes two spans, or an attribute with its German counterpart.
const runde = (r) => {
  const note = r.pr
    ? `<a class="credit" href="${github}/pull/${r.pr}">[[Route contributed by David||Streckenbeitrag von David]] ↗</a>`
    : ''
  const news = r.neu ? '<strong class="new">[[New in 0.1.4||Neu in 0.1.4]]</strong>' : ''
  return `<article class="route pad" id="${r.id}"><video src="medien/${r.film}.mp4" data-poster="medien/${r.film}.jpg" muted loop playsinline preload="none" aria-label="${r.bild}"></video><div><svg viewBox="0 0 ${r.w} ${r.h}" aria-hidden="true"><path d="${r.d}"/></svg><div>${news}<h3>${r.name}</h3><p>${r.ort} · <b>${r.km} km</b> · <b>${r.hm} m ↑</b><br>${r.text}</p>${note}</div></div></article>`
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
    'city',
    'fahrt-abend',
    'Düsseldorf',
    '[[Along the Rhine towards the Oberkassel Bridge at dusk||Am Rhein entlang zur Oberkasseler Brücke in der Dämmerung]]',
  ],
  [
    'haxterberg',
    'fahrt-paderborn',
    'Paderborn',
    '[[Past Schloß Hamborn in the evening sun||In der Abendsonne an Schloß Hamborn vorbei]]',
  ],
]
const szene = ([id, film, ort, text]) => {
  const r = runden.find((r) => r.id === id)
  return `<div class="scene pad"><video src="medien/${film}.mp4" poster="medien/${film}.jpg" muted loop playsinline preload="none" aria-hidden="true"></video><div class="place"><svg viewBox="0 0 ${r.w} ${r.h}" aria-hidden="true"><path d="${r.d}"/></svg><div><strong>${ort}</strong><p>${text}</p></div></div></div>`
}
// The two new rides open the list. Haxterberg closes it at full width.
const others = runden.slice(0, -1).map(runde)
const featured = runde(runden.at(-1))
const pairs = []
for (let i = 0; i < others.length; i += 2)
  pairs.push('<div class="pair">' + others.slice(i, i + 2).join('') + '</div>')
const tag = /<[a-z][^>]*\[\[[^>]*>/g
const attribut = / ([a-z-]+)="\[\[(.*?)\|\|(.*?)\]\]"/g
const html = seite
  .replace('<!--RUNDEN-->', pairs.join('\n') + featured)
  .replace('<!--SZENEN-->', szenen.map(szene).join('\n'))
  .replace(
    /(<video) src="medien\/([a-z-]+)\.mp4"([^>]*)>/g,
    (_, tag, name, rest) => `${tag} ${quellen(name)}${rest}>`,
  )
  .replaceAll('</video>', '</video>' + start)
  .replace('<!--FILME-->', readFileSync(join(project, 'produkt/filme.js'), 'utf8'))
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
// Give moving foliage and sunlit asphalt more headroom than the quieter shots.
// HEVC covers Macs, H.264 is the fallback and phones get a separate 720p stream.
const farbe = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1']
const immer = ['-an', '-pix_fmt', 'yuv420p', '-g', '60', '-movflags', '+faststart', ...farbe]
const hevc = (mbit) => [
  ...(process.platform === 'darwin'
    ? ['-c:v', 'hevc_videotoolbox', '-allow_sw', '1', '-b:v', mbit + 'M']
    : [
        '-c:v',
        'libx265',
        '-preset',
        'medium',
        '-x265-params',
        'pools=3:frame-threads=2:log-level=error',
        '-crf',
        '20',
      ]),
  '-tag:v',
  'hvc1',
  // Without a ceiling the hardware encoder doubles its target on asphalt.
  ...['-maxrate', 1.2 * mbit + 'M', '-bufsize', 2.4 * mbit + 'M'],
]
const h264 = (mbit) => [
  ...['-c:v', 'libx264', '-preset', 'medium', '-threads', '4', '-crf', '18'],
  ...['-maxrate', mbit + 'M', '-bufsize', 2 * mbit + 'M'],
]
const breit = (w, vorher = '') => ['-vf', `${vorher}scale='min(${w},iw)':-2:flags=lanczos`]
// The sunset at the promenade is the only open take.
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
  const { stdout } = await promisify(execFile)('ffprobe', [
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-show_entries',
    'stream=width,height,r_frame_rate,nb_frames',
    '-of',
    'csv=p=0',
    quelle,
  ])
  const frames = name === 'sonne' ? 360 : 720
  if (stdout.trim() !== '2560,1440,30/1,' + frames)
    throw Error('Unerwartete Größe, Bildrate oder Länge für ' + name)
  const ziel = join(medien, name)
  const buehne = !runden.some((r) => r.film === name)
  const busy = ['rheinschleife', 'havelrunde', 'fahrt-havel', 'grafenberg', 'seentour'].includes(name)
  const vorher = name === 'sonne' ? naht : ''
  // Keep the 1440p HEVC encoder and the two AVC streams out of each other's way.
  await ff(
    '-i',
    quelle,
    ...breit(buehne ? 2560 : 1920, vorher),
    ...hevc(buehne ? (busy ? 12 : 10) : busy ? 9 : 7),
    ...immer,
    ziel + '-gross.mp4',
  )
  await ff(
    '-i',
    quelle,
    ...breit(1920, vorher),
    ...h264(busy ? 12 : buehne ? 10 : 9),
    ...immer,
    ziel + '.mp4',
  )
  await Promise.all([
    ff('-i', quelle, ...breit(1280, vorher), ...h264(busy ? 5 : 4), ...immer, ziel + '-klein.mp4'),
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
