# Relief und Bodenlicht für den Düsseldorfer Rheinkurs

## Einbau

```ts
import { createTerrain, quayProfile } from './terrain'

const terrain = await createTerrain({ route, eastBank, westBank, bridges })
scene.add(terrain.root)
terrain.update(camera.position.x, camera.position.z) // je Frame
const y = terrain.ground(x, z) // Meter ab Wasserspiegel, auch vor dem ersten Rendern
// Beim Szenenwechsel
terrain.dispose()
```

Die App benötigt lokal `public/terrain/rhine.bin` sowie die vier JPEGs
`grass`, `paving`, `stone` und `lane` unter `public/materials/`. Der Import
bleibt frei von Netz- und DOM-Zugriffen. Der asynchrone Aufbau wirft bei
fehlenden oder ungültigen Daten einen Fehler für den Fallback der Hauptszene.
Der Server liefert die Binärdatei unverändert aus. Sie enthält einen
gzip-Datenstrom, deshalb kein zusätzliches `Content-Encoding: gzip` setzen.

Die App steuert Licht, Schattenkamera, Nebel, ACES und die unendliche
Wasserfläche bei y = 0. Das Mesh empfängt dynamische Schatten. Für die Sonne
den Vektor (−0,8, 0,6, 0,6) und etwa 45 m Schattenreichweite verwenden.
`ground` liefert die volle Auflösung unabhängig von der Kamera. Unter Brücken
ist das die untere Ebene, im Fluss der negative Untergrund. Außerhalb des
Ausschnitts liefert es 0. Das Gelände reicht von x = −2304 bis 768 und
z = −2816 bis 2304. Die Karte entspricht dem Bezugssystem in `src/course`.

### Optionale Lörick-Schleife

Für die 13,2-km-Variante `createTerrain({ route: northRoute, eastBank,
westBank, bridges })` aufrufen. Sobald die Linie über den Westrand des
Grundrasters hinausgeht, wird nur `public/terrain/north.bin` geladen. Der
Ausschnitt reicht von x = −3584 bis 896 und z = −3584 bis 2176. Die
Höhen liegen weiterhin auf einem 1-m-Gitter. Vier Zentimeter Quantisierung
außerhalb des Wegumfelds und 1,25 m pro Material- und Lichttexel begrenzen
die Datenmenge. Die Reliefdaten der beiden Varianten sind getrennt. Beim
Wechsel das bisherige Gelände freigeben. Die Hauptszene kann die
Grundrunde allein mit `rhine.bin` betreiben.

### Rheinwerft

Für den landseitigen Versatz im Bereich z = 0 bis 1020 die Funktion
`quayProfile(p.z)` mit dem z der **Wegmitte** verwenden. Bei normierter
Fahrtrichtung (dx, dz) liegt die Wandvorderkante bei
`(p.x + dz * offset, p.z - dx * offset)`. `top` ist die absolute Oberkante in
Metern. Die untere Ebene liegt bei `p.y - 0.16`, die obere etwa 7 cm unter
der Abdeckung. Die Niveaukante im Relief sitzt hinter der Wand. Die
Wandabdeckung sollte mindestens 1,5 m Richtung Stadt reichen. Treppen auf
die untere Ebene vorziehen. Geländer, Stufen und Mauern baut die Hauptszene.

## Offline-Build unter Linux

Benötigt Linux mit g++/OpenMP, curl, Node ≥ 22.13, uv und Python 3.12. Den
lokalen Quellcache `~/.cache/rheinkurs/` nur lesen. Er enthält die
vorhandenen GeoTIFFs und den OSM-Stadtausschnitt `city.pbf` des Rheinkurses.
Für einen anderen Eingabeordner bei beiden Python-Skripten `--source PFAD`
angeben. Nur `city.pbf` muss dort vorab liegen. Die amtlichen Kacheln sind
auf den Jahrgang 2022 festgelegt. Die SHA-256-Prüfsumme der verwendeten
OSM-Eingabedatei ist
`e6eb56fbf6c1c0f59bd5f0774cee71e9d549350f9ff7194d9c37927c29141e50`.

```sh
export T="$HOME/.cache/strom-relief"
uv venv --python 3.12 "$T/py"
uv pip install --python "$T/py/bin/python" -r tools/terrain/requirements.txt
nice -n 6 "$T/py/bin/python" tools/terrain/fetch.py --north
nice -n 6 "$T/py/bin/python" tools/terrain/light_test.py
nice -n 6 "$T/py/bin/python" tools/terrain/mole_test.py
export COURSE=src/course
nice -n 6 "$T/py/bin/python" tools/terrain/build.py --course "$COURSE"
nice -n 6 "$T/py/bin/python" tools/terrain/build.py --course "$COURSE" --north
TERRAIN_CACHE="$HOME/.cache/strom-assets/terrain" npx vitest run --maxWorkers=1 src/terrain tools/terrain
```

Beim Abruf schließt `--north` die Grundrunde ein. Beim Build erzeugt der
Schalter nur die zusätzliche Variante. Für die isolierte Prüfung der
Grundrunde die Vitest-Tests des Caches mit `-t rhine.bin` filtern.

Im separaten Worktree `COURSE` auf das vorhandene Kursverzeichnis setzen.
Geprüft mit `origin/rhein/rheinkurs` bei `dd0eb45`. Das Fetch-Skript ergänzt
fehlende Kacheln unter `~/.cache/strom-relief/nrw/`. Der Build selbst nutzt
ausschließlich lokale Daten und drei OpenMP-Threads. Er ersetzt das fertige
Paket atomar unter `~/.cache/strom-assets/terrain/`. Für die Übertragung
per rsync den Inhalt dieses Ordners nach `public/terrain/` kopieren. Keine
Rohdaten, Binärpakete oder Renderbilder einchecken.

`--draft` reduziert die Beleuchtung auf acht Himmelsrichtungen und einen
Sonnenstrahl. `--relight` verwendet die bereits vorbereiteten Raster erneut.
Nach Kurs-, Höhen- oder Materialänderungen den ganzen Build wiederholen.
Mit `--output PFAD` kann man Testpakete getrennt halten. Die Zwischenraster
landen ohne `--work PFAD` im gemeinsamen Ordner `~/.cache/strom-relief/`.

Nach einer örtlichen Änderung genügt es, das Licht in ihrer Umgebung zu rechnen:

```sh
OMP_NUM_THREADS=1 nice -n 18 "$T/py/bin/python" tools/terrain/build.py \
  --work "$PRIVAT/work" --previous "$T/rhine" --output "$PRIVAT/terrain"
```

`--previous` nennt die Zwischenraster eines vollständigen Baus derselben Variante
(`rhine` oder `north`) und liest sie nur. Höhen und Material entstehen immer
ganz neu. Das Licht wird im Rechteck aller geänderten Zellen plus 385 m neu
verfolgt, das ist die Reichweite von `horizon.cpp`. Der Rest wird übernommen.
Das gilt nur bei unverändertem Lichtverfahren und gleicher Richtungszahl.

## Daten und Verfahren

- Land NRW, Geobasis NRW, [DGM1](https://www.opengeodata.nrw.de/produkte/geobasis/hm/dgm1_tiff/dgm1_tiff/) und [DOM1](https://www.opengeodata.nrw.de/produkte/geobasis/hm/dom1_tiff/dom1_tiff/), [Datenlizenz Deutschland – Zero 2.0](https://www.govdata.de/dl-de/zero-2-0).
  Kacheln 341–345 und 5675–5680, mit Lörick 340–345 und 5675–5681, Jahrgang 2022. Rückprojektion an
  Pixelzentren von WGS84 nach ETRS89/UTM 32N, Höhenbezug NHN minus 27,7 m.
- Geodaten © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright),
  [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/), lokaler
  BBBike-Auszug Düsseldorf vom 19.12.2026 wie im Kursmodul. Beim Teilen
  OSM-Attribution und Lizenzhinweise des Kurses übernehmen. Die bearbeiteten
  OSM-Geodaten stehen ebenfalls unter ODbL 1.0.
- Die Projektion auf die jeweils nächste ebenerdige Kurskante hält den Boden
  unter dem Belag. Erhöhte Decks scheiden beim Vergleich aus. Die auslaufenden
  Rampen gehen stetig in das DGM über. Uferpaare, Hafenpolygone und ein
  vorzeichenbehaftetes Distanzfeld formen Deiche, Böschungen und harte Kais.
  Im Medienhafen ist der Kai unter der idealisierten Kurve verbreitert.
- OSM-Flächen, Oberflächen, Straßenbreiten, Hangneigung und Uferabstand
  bestimmen das Material. Deterministische Felder auf mehreren Maßstäben
  variieren die Wiesen. Die lokalen Poly-Haven-Farbkarten werden auf 512²
  begrenzt. Es werden keine Luftbilder auf Gelände oder Objekte projiziert.
- Der CPU-Pass integriert die sichtbare, kosinusgewichtete Hemisphäre aus
  64 Azimuten bis 384 m. Gelände und Gebäude sind lichtundurchlässig.
  Das gefilterte DOM liefert eine teiltransparente Kronenschicht.
  Brückendecks verdecken nur das Winkelintervall zwischen Unter- und Oberkante.
  Neun Richtungen um die Sonne ergeben die direkte Transmission. Die
  Vegetations- und Bauwerksschatten sind Näherungen an die reale Umgebung.
- Der Cache enthält Zentimeterhöhen mit Delta-Prädiktor und vier getrennte
  6-Bit-Kanäle für Grünanteil, Mineralbelag, Sonne und Himmelslicht. Das
  Three.js-Modul lädt eine RGBA8-Textur mit Mipmaps. Ein adaptives
  Dreiecksnetz teilt Kanten abhängig von Höhenfehler und Sichtweite. Beide
  Dreiecke an einer Kante verwenden denselben Abstand für die Verfeinerung.
  Dadurch stimmen die Kanten auch an Kachelgrenzen überein. Die GPU-Puffer werden
  über die Draw-Ranges von 20 bzw. 25 räumlich ausblendbaren Gruppen
  geteilt. Entlang der Strecke bleiben zusätzlich alle Teilungen erhalten,
  die den Belag bei grobem LOD vor Überschneidungen schützen. Der
  Integrationstest schneidet echte Netzgeometrie per Raycaster bis zu
  400 m voraus und vergleicht den Belag mit dem Raster in Meterabständen.

## Ufer der Lausward

Für z > 1165 gilt der Hafen als Kaimauer: Das Land wird auf mindestens 3,85 m
gehoben und fällt am Rand senkrecht ab. An der Lausward gibt es diese Mauer nur
auf der Hafenseite westlich von x = −1210. Der Umriss `LAUSWARD` in `build.py`
nimmt den übrigen Teil aus der Regel. Dort gelten wie an jedem Naturufer 1,15 m
Mindesthöhe und ein flacher Auslauf ins Wasser. Wo das DGM1 hinter der
Wasserlinie über 1,3 bis 2,3 m steigt, bleibt die vermessene Böschung steil.
Die Hafenregel für das Material entfällt dort ebenfalls: Sand und Kies am Wasser,
Wald und Wiese nach OSM statt Pflaster.

Höhen in Metern über der Wasserebene, vorher → nachher:

| Querschnitt | Stelle | Höhe | DGM1 |
| --- | --- | ---: | ---: |
| Rheinufer, x = −1230 | z = 1180 | 3,85 → 1,22 | 1,23 |
| Rheinufer, x = −1100 | z = 1248 | 3,85 → 1,24 | 1,21 |
| Rheinufer, x = −1000 | z = 1276 | 3,85 → 2,12 | 2,11 |
| Molenspitze, x = −900 | z = 1263 | 3,85 → 1,15 | 1,10 |
| Hafenseite, x = −1050 | z = 1330 | 3,85 → 2,43 | 2,42 |
| Hafenseite, x = −1190 | z = 1309 | 3,85 → 1,92 | 1,98 |
| Kaimauer, x = −1240 | z = 1286 | 3,85 → 3,85 | 3,38 |
| Speditionstraße, x = −1170 | z = 1442 | 8,92 → 8,92 | 8,96 |

- In `rhine.bin` ändern sich 17.476 von 15.736.833 Höhen (`north.bin`: 17.359),
  alle in x = −1290 bis −883 und z = 1166 bis 1343. 16.907 davon lagen über Wasser.
  Dort sinkt die mittlere Abweichung von max(DGM1, 1,15 m) von 1,94 auf 0,13 m.
  Der Rest ist der Auslauf am Wasser. Das Land wird nirgends höher.
- Material ändert sich nur dort, Himmelslicht in kleinen Stufen bis zu 360 m weiter.
- Die Wasserlinie bleibt auf einen halben Meter gleich, tiefes Wasser bitgleich.
  Gebäudegrundrisse, Strecke, Speditionstraße und übrige Ufer behalten ihre Höhe.
- Die Stufe quer über den Strand bei z = 1165 entfällt.

[Der Test](./mole_test.py) baut ein Fenster aus den lokalen Kacheln mit und ohne
Umriss und prüft Umfang, DGM1-Treue, Wasserlinie und Nähte. Er schreibt nichts.

**Speditionstraße:** nicht geändert. Am Kopf ist die 3,85-m-Regel nicht die
Ursache. Das DGM1 steigt dort selbst auf 9 m, und die Uferlinie aus OSM schneidet
die Böschung oberhalb ihres Fußes ab. Bei x = −1170 zeigt das DGM1 noch 3 m vor
der Wasserlinie des Modells 3,2 m Höhe. Eine Korrektur müsste Land ins
Hafenbecken legen und die Kante von `src/hafenmund` verschieben. Die Regel hebt nur einen
bewachsenen Streifen an der Nordwestseite (x = −1310 bis −1225, rund 600 m² über
1 m zu hoch) und den Mauerfuß. Beides bleibt vorerst.

[Hafenmund](../../src/hafenmund/README.md) prüft in `shape` jedes Ufer einzeln.
Die Lausward erhält auf dem neuen Gelände ein flaches Profil (`shelf`), die
Speditionstraße behält die steile Böschung (`wall`). Beide Stadtrunden nutzen
dasselbe Deckwerk. Ohne Geländepaket entfällt es. Bei Änderungen zuerst
`tools/hafenmund/survey.py --check` mit dem neuen Paket ausführen und die Ufer
in `tools/hafenmund/sight.test.ts` und der Fahrwegprüfung kontrollieren. Die
Prüfsummen für beide Pakete werden gemeinsam in `scripts/assets.sha256` geführt.

**Grenzen:** Das DGM1 bildet auf Wasserflächen den Wasserspiegel der Befliegung
ab (1,1 bis 1,2 m). Die Molenspitze ist im Luftbild ein flacher Steindamm, im DGM1 aber
nicht vom Wasser zu trennen. Ihre 1,15 m sind deshalb die Mindesthöhe und kein
Messwert. Die Wasserlinie stammt weiter aus Kurs und OSM.

## Einschnitt an der Rheinkniebrücke

Rechts neben dem Weg stand auf beiden Stadtrunden zwischen 964 und 985 m ein
Buckel bis 0,57 m über den Platten der Promenade, zwischen 1.009 und 1.038 m
noch einmal bis 0,32 m. Der Rasen vom Parlamentsufer lag als Welle bis 0,86 m
über dem Weg.

**Ursache:** Im DGM1 springt die Promenade bei rund 960 m um 2,4 m nach oben. Der
Kurs steigt stattdessen als flache Rampe und schneidet durch diese Terrasse.
`model` in `build.py` räumt den Einschnitt am Kai nur bis 4,6 m neben der Wegmitte
und blendet bis 10 m zum DGM1 zurück. Die Platten reichen bis 6,6 m, die Terrasse
endet an ihrer Mauer bei etwa 8 m. Dazwischen blieb ein Rest der Terrasse stehen.

**Korrektur:** [promenade.ts](../../src/terrain/promenade.ts) senkt diesen Rest nach
dem Laden auf das Wegbett, 16 cm unter der Fahrbahn. Auf beiden Karten ändern sich je 260 Zellen,
4,75 bis 8,74 m rechts, zwischen Meter 962 und 1.047. Kein Punkt wird angehoben. Stadtseite, Uferweg,
Mauerkante und Böschung bleiben unverändert. Die Pakete und ihre Prüfsummen gelten
weiter. Das eingerechnete Himmelslicht stammt noch vom alten Relief. Das Ersatzgelände
hatte den Fehler nicht.

Wer die Pakete ohne `createTerrain` liest und dort Bodenhöhen prüft, ruft vorher
`levelPromenade(heights, grid, route)` auf.

[Der Test](../../src/terrain/promenade.test.ts) lädt beide Runden über `createTerrain` und
prüft auch das Ersatzgelände. Mit DGM1 braucht er `STROM_ASSETS`.

**Weitere Stellen, nicht geändert** (gerechnet, nicht im Bild geprüft):

- Links, 960 bis 1.039 m: Der Fuß der vermessenen Böschung liegt ab 5 m neben der
  Wegmitte auf den äußeren Platten, am Plattenrand bis 0,7 m hoch. Der Test begrenzt das.
- Links, 8.732 bis 8.853 m der Rheinrunde: Vor der Hochwassermauer steigt das Gelände
  ab 5,1 m neben der Wegmitte bis 2,2 m über den unteren Belag. Auf der Löricker
  Runde ist das dieselbe Stelle bei 12.808 bis 12.929 m.

## Messwerte unter Linux

Die Aufbereitung nutzte drei OpenMP-Threads und Nice-Wert 6. Für den Sichttest wurden an jedem achten Kurspunkt eine 64°-Kamera
mit 16∶9-Seitenverhältnis und 1.350 m Fernbereich sowie ein Blickziel
sieben Punkte voraus verwendet. Die Tabelle gibt die jeweils beobachteten
Maxima an. Die Pufferrechnung enthält Indizes, Vertexattribute, die
RGBA8-Karte und vier lokale Detailtexturen mit Mipmaps. Schattenkarten,
Wasser, Vegetation und Gebäude gehören zur übrigen Szene.

| Variante | Build | Cache | GPU rechnerisch | Sichtbare Dreiecke | Drawcalls |
| --- | ---: | ---: | ---: | ---: | ---: |
| Grundrunde | 4 min 08 s | 13,61 MB | 89,0 MiB | 36.522 | 13 |
| Lörick | 6 min 19 s | 15,88 MB | 93,0 MiB | 38.078 | 11 |

Im Abstand von 5 m wird die Topologie aktualisiert. Der Vertexshader
blendet die Höhe und die Normale des Kantenmittelpunkts über 6 m in die
gröbere Stufe ein. Bei der Prüfung desselben Blickpunkts unmittelbar vor
und nach dem Wechsel war die gemessene Höhendifferenz unter 1 mm.
Die gemessenen CPU-Zeiten für vollständige Netzaktualisierungen lagen im
Median bei 3,1 und 3,8 ms. Die tatsächliche Bildrate mit allen übrigen
Szenenobjekten auf Apple Silicon muss in der App gemessen werden.

## Startzeit der Stadtkurse

[Die Startprobe](./startup.mjs) vergleicht den ersten Aufruf von
`createTerrain()` je Build in Headless Chrome. Sie liest die realen Dateien aus
`~/.cache/strom-assets/{terrain,materials}` oder dem mit `STROM_ASSETS` gewählten
Ordner. `TERRAIN_CACHE` und `STROM_MATERIALS` überschreiben die einzelnen Pfade.
Der Basisstand muss lokal in Git vorhanden sein.

```sh
BASELINE=e964a7e RUNS=7 OFFLINE=1 node tools/terrain/startup.mjs
```

Die Probe lädt den Decoder samt Worker aus der jeweiligen Version.
Für Vergleichsstände vor der Korrektur an der Rheinwerft ergänzt sie
ausdrücklich das heutige Wegbett in der alten Version. Die Ausgabe meldet
das vor der Messung. Damit rechnen beide Verfahren mit demselben Gelände.
Höhen, Materialwerte und Verfeinerungsradien müssen weiterhin bitgleich sein.

Die Probe öffnet pro Paar eine frische Seite, wechselt die Reihenfolge der beiden
Vite-Builds und vergibt für jeden Aufruf neue Blob-URLs. Die komprimierten Daten
liegen vor dem Start im RAM. Damit entfallen Dateisystem und Playwright-Transport.
Gemessen wird bis einschließlich des ersten Mesh-Updates. Stadtmodell, Shaderaufbau
und erstes Bild sind separat zu betrachten. Die Materialspalte enthält die
Streckenprüfung und den nach dem Laden des Feldes noch ausstehenden Materialaufbau.

Median aus sieben Paaren unter Linux mit Chrome,
jeweils Basisstand → Änderung in Millisekunden. Die Mediane sind je Spalte separat
berechnet.

| Kurs | Feld | Material | `splitRadii` | `createTerrain` gesamt |
| --- | ---: | ---: | ---: | ---: |
| Rheinrunde | 647,2 → 497,0 | 64,5 → 52,1 | 240,5 → 158,3 | 975,9 → 722,5 |
| Lörick | 758,2 → 600,8 | 60,6 → 50,6 | 373,0 → 239,3 | 1201,3 → 905,3 |

Unter macOS lief dieselbe Prüfung in Chrome mit
`STROM_ASSETS="$PWD/public" BASELINE=c02323d RUNS=7 node tools/terrain/startup.mjs`.
Bei allen vierzehn Paaren waren die Höhe, die Materialwerte und die
Verfeinerungsradien bitgleich. Median in Millisekunden je Phase und insgesamt.

| Kurs | Feld | Material | `splitRadii` | `createTerrain` gesamt |
| --- | ---: | ---: | ---: | ---: |
| Rheinrunde | 273,4 → 197,6 | 42,1 → 39,5 | 83,9 → 68,9 | 403,5 → 310,0 |
| Lörick | 342,2 → 238,4 | 43,0 → 39,9 | 155,1 → 108,7 | 545,9 → 393,0 |

Der Decoder aktualisiert den gemeinsamen Zustand einmal je Zeilen- bzw.
Kanalabschnitt. Die vier JPEGs laden parallel zum Feld. Canvas-Flächen und
Texturen entstehen erst nach der Streckenprüfung. Für die Verfeinerung
genügt pro Stufe eine Tabelle der gerundeten, begrenzten Radien. Der größte
Fehler aus drei Int16-Höhen ist `2 × 65535`. Eine temporäre Tabelle mit
131.071 Einträgen (knapp 256 KiB) deckt deshalb alle Fehler direkt ab und
wird für alle Stufen wiederverwendet. Die feinsten Kanten brauchen keine
Abfragen nach Kinddreiecken. Der Schutz der Fahrbahn bleibt unverändert.

- Die Probe vergleicht alle Höhen, RGBA-Bytes und Radien elementweise.
  Alle 15.736.833 bzw. 25.815.041 Radien stimmten bitgenau überein.
  [Der Geometrietest](./cache.test.mjs) maß bei 288 bzw. 420 Strahlen
  mindestens 14,60 bzw. 14,69 cm Abstand zur Fahrbahn.
- [Die WebGL-Probe](../../src/terrain/verify.mjs) ergab dieselben Bildprüfsummen
  für beide Stadtrunden und den Fernkurs. Nach Upload abzüglich des Leerstands
  nach Abbau blieben für die beiden Stadtszenen einschließlich Stadtmodell
  unverändert 70.990.680 und 111.303.512 Byte JS-Pufferspeicher belegt.
  Der absolute CDP-Messwert lag vor und nach Abbau jeweils 804 Byte höher.
  Die fünf dynamischen Geländepuffer umfassen weiterhin zusammen 1.561.120 Byte.
- Mit `OFFLINE=1` komprimiert die Probe versuchsweise die vollständigen Radien
  im RAM. Das Entpacken der 1.490.450 bzw. 2.215.234 Byte in den Zielpuffer
  bei paralleler SHA-256-Berechnung über die Höhen dauerte 177,7 bzw. 278,1 ms.
  Dateiabruf, Kursabgleich und Versionsprüfung kämen noch hinzu. Damit bietet
  diese Variante hier keinen Zeitvorteil. Die App berechnet die Radien bei
  jedem Aufbau aus den aktuellen Daten. Es gibt keine zusätzlichen Dateien.
