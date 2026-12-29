# Löricker Runde bei Dämmerung

**Das Bodenlicht bleibt an seinem Ort.** Bei 619 m schaltet sich der Lichtkreis
der Laterne bei 652 m nicht mehr ein. Er liegt schon vorher auf dem Asphalt.
Beim Vorbeifahren nimmt ein blauer Glanz ab. Dadurch wirkt der Lichtkreis wärmer.
Die beleuchteten Pfeilerseiten bleiben sichtbar. Die hellen Geländedreiecke
am Fuß der Ufermauer sind im Nachtest verschwunden.

## Fahrt vom 28. Dezember 2026

Geprüft unter Linux mit Stand `2e66f3f`, DGM1, Chrome 159 und Vulkan. Verfolgerkamera im Modus `ride`, Qualität `high`, 1600 × 900, Leistung
um 190 W. 1.440 Bilder ab Bild 0, von 593,13 bis 798,62 m. Die Simulation läuft
in Schritten von 1/60 s. Das ist keine Messung der Bildrate auf dem M1.

- Die Kamera kommt nach `camera.lookAt` direkt aus [renderer.ts](../src/world/renderer.ts).
  Auge und Ziel weichen von der Rechnung in `orte.json` um höchstens 1,3 × 10⁻¹² m
  je Achse ab, das Sichtfeld um weniger als 2 × 10⁻¹¹ Grad. Die Belichtung bleibt
  in der Dämmerung bei 1,14. Hier gibt es keine automatische Nachregelung.
- Die GPU wertet [lightOnPath](../src/world/lamplight.ts) mit den aktuellen
  Rastertexturen und der Kamera an 3.873 festen Punkten auf echten Dreiecken
  aus. Innerhalb von 66 m ist die größte Änderung zwischen zwei Bildern **0**,
  auch an verdeckten Orten. In der Ferne sind es höchstens 0,00131 Einheiten
  einer einzelnen Laterne je Bild. Diese 66 m gelten für Straßenlaternen.
- Ein zweiter Durchgang liest den Lampenwert des tatsächlich gezeichneten
  Fragments aus. Für den Bildvergleich müssen Materialgruppe, Tiefe und
  Sichtfeld passen. Der Radlichtkegel ist über seinen Shaderwert ausgeschlossen.
  Bei 619,01 m (Bild 197) sieht man 62 von 74 Bodenpunkten der Laterne 652.
  Die grobe Fahrerbox von [film.py](../tools/lampenfeld/film.py) schließt alle
  aus. 54 bleiben von Bild 185 bis 209 durchgehend sichtbar.

### Der Farbwechsel bei 652 m

Bild 439 ist die Mitte des gemeldeten 10-m-Fensters. Von Bild 403 bis 475
(647,15 bis 657,18 m) sind alle acht im Kontrollfilm gemeinsam gemessenen
Orte durchgehend sichtbar. Die Tabelle zeigt den Median der Änderungen je Ort
in den unkomprimierten Bildern. Pro Bild bleibt die ganze Szene einschließlich
Kamera, Zeit, Fahrer und Passanten für die Varianten stehen.

| Variante | Δ ln(Rot/Blau) | Δ ln(Helligkeit) |
| --- | ---: | ---: |
| Spiel | +0,391 | −0,558 |
| Ohne Lichtkegel der Laternen | +0,220 | −0,908 |
| Ohne Glanz der Oberfläche | −0,048 | −0,057 |
| Ohne Richtungsschatten auf der Oberfläche | +0,397 | −0,632 |

Der Lampenwert bleibt an jedem dieser Orte exakt gleich, im Median 0,47845.
Der blaue Anteil des Glanzes im linearen Bild sinkt von 0,082 auf 0,029.
Sieben der acht Orte liegen durchgehend außerhalb des Richtungsschattens.
Der größte gemeinsame Schritt von Bild zu Bild beträgt 0,034 in ln(Rot/Blau)
und 0,060 in ln(Helligkeit). Der Farbwechsel verteilt sich über die Annäherung.
Die komprimierte Referenz erreicht nach Glättung +0,374 über 10 m.

**Die RGB-Prüfung bleibt bei „keine Aussage“ (Exit 2).** Mit Tiefenprüfung sind
15 von 19 Bodenflächen und 10 von 12 Mauerflächen lang genug sichtbar.
Auch ohne Kompression überschreiten die Bodenflächen 616 und 652 m die
Farbgrenze 0,35 knapp. Die kurze Grenze 0,28 über 1,5 m überschreiten 10 der
25 auswertbaren Kontrollflächen, maximal 0,339 bei Fahrtmeter 670 (Bild 566).
In diesen zehn Fenstern liegt auf den gemeinsam sichtbaren Messorten kein
Laternenlicht. Der blaue Glanz fällt jeweils bei einer Kameratiefe von etwa
6 auf 4,5 m ab. Die Prüfung des Lampenfelds erlaubt keine Freigabe sämtlicher
Helligkeitsänderungen der Szene.

### Ausgangsbefund an der Mauer

Die Messorte auf der flussseitigen Mauer ab 1,4 m Höhe erhalten in diesem
Abschnitt durchgehend 0 Laternenlicht, auch im sichtbaren Shaderkanal.
Bei der Laterne 640 m liegen in den Bildern 200 und 274 fünf von zehn
nominellen Mauerorten hinter einem Vorsprung. Der Strahl trifft ihn rund
38 cm vor der Wand. Die beleuchtete Seitenfläche wandert am Bildrand vorbei.

Am Mauerfuß ist zusätzlich Gelände sichtbar, das vor die Wand ragt.
In Bild 197 trifft der Kamerastrahl an folgenden Pixeln zuerst das DGM1
und erst danach die Hochwassermauer. Die Streckenmeter sind gerundet.

| Pixel von links oben | Strecke | Abstand zur Wand entlang des Strahls | RGB mit / ohne Laternenlicht |
| --- | ---: | ---: | --- |
| 147, 464 | 639 m | 2,3 cm | 98 71 66 / 30 33 49 |
| 256, 447 | 645 m | 3,4 cm | 80 62 63 / 32 36 52 |
| 343, 434 | 652 m | 10,1 cm | 90 67 64 / 31 35 50 |

Bei (209, 398) trifft der Strahl einen Pfeiler, bei (235, 425) direkt die
dunkle Wand. Dort bleibt RGB bei 20 22 33. Die Laternen berücksichtigen die
Ausrichtung der getroffenen Fläche. Eine dazwischenstehende Mauer wirft
weiterhin keinen Schatten auf das Gelände. Die orangefarbenen Stellen sind
ortsgebunden und bleiben als eigener Bildfehler offen.

## Nachtest der Hochwassermauer

Vergleich mit `62dff2c`, gleiche Fahrt und Kamera. Die Steigung im DGM beginnt
34 cm hinter der Wand. Die Diagonale einer Rasterzelle reicht aber bis zu
1,41 m weit. Bei 639 m verbindet das sichtbare Dreieck zwei Punkte bei 4,80 m
mit einem bei 5,29 m. Auch größere Dreiecke überspannen den Höhenwechsel.
Auf der Anfahrt wachsen und schrumpfen dadurch die hellen Spitzen am Boden.

Beide Düsseldorfer Stadtrunden nutzen für [Mauer und Gelände](../src/quayside/sections.ts)
dieselben Querschnitte, auch vor dem Rundenstart. Beim Laden begrenzt der
[Geländeschnitt](../src/terrain/wall.ts) die Rasterhöhen auf das Bett 16 cm
unter dem Pflaster. Stadtseitig genügt eine Rasterdiagonale. Auf dem unteren
Vorplatz reicht die Böschung vor dem Burgplatz bis rund 2,6 m vor die Wand.
Dort erfasst der Schnitt die ersten 3 m. Das Datenpaket bleibt unverändert.

Die [Dreiecksverfeinerung](../src/terrain/mesh.ts) prüft den Mauerfuß an
jedem möglichen Schnitt mit einer Rasterkante, einschließlich beider
Diagonalen. Zwischen diesen Punkten verlaufen Mauerfuß und Dreiecksebene
linear. Die vorhandene Prüfung des Fahrbahnbetts entscheidet beim Laden,
welche Teilungen auch in der Ferne erhalten bleiben. Das Gleiten zwischen
Detailstufen, Beleuchtung und Materialien bleiben unverändert.

Bild 197 bei 619,01 m, Pixel von links oben. Die Kamerastrahlen berücksichtigen
die Höhenverschiebung im Vertexshader. Materialgruppe und Lampenwert kommen
aus dem gezeichneten Fragment vor der Bildverarbeitung.

| Pixel | Vorher → nachher | Lampenwert vorher → nachher | RGB nachher mit / ohne Laternen |
| --- | --- | ---: | --- |
| 147, 464 | DGM → Mauer | 0,410 → 0 | 18 19 29 / 18 19 29 |
| 256, 447 | DGM → Mauer | 0,261 → 0 | 24 27 42 / 24 27 42 |
| 343, 434 | DGM → Mauer | 0,350 → 0 | 35 40 58 / 35 40 58 |
| 209, 398 | Pfeiler → Pfeiler | 0,884 → 0,884 | 143 100 70 / 20 21 31 |
| 235, 425 | Mauer → Mauer | 0 → 0 | 20 22 33 / 20 22 33 |

Über 1.440 Bilder wurden die gezeichneten Geländedreiecke entlang der Naht
und auf fünf parallelen Linien bis 3,5 m davor geprüft. Im Bereich von 5 m
hinter bis 220 m vor dem Rad beträgt der kleinste Abstand zum Pflaster jetzt
15,5 cm. Der größte Höhenschritt am gleichen Ort zwischen zwei Bildern sinkt
von 48,9 auf 0,27 mm. Die höchste Zahl der Geländedreiecke im gemeinsamen
Indexpuffer steigt auf dieser Fahrt von 44.044 auf 47.516. Es gibt keinen
neuen Zeichenaufruf. Die Bildrate auf dem M1 ist offen.

Die [Regressionstests](../src/terrain/promenade.test.ts) prüfen beide
Stadtrunden mit Ersatzgelände und mit lokalem DGM1. Für die DGM-Tests
`STROM_ASSETS` auf das vorhandene Datenpaket setzen.

```bash
node node_modules/vitest/vitest.mjs run --maxWorkers=1 src/terrain/wall.test.ts src/terrain/promenade.test.ts
```

## Wiederholen unter Linux

Benötigt den Referenzsatz `lampentest-grundlage-c` mit `orte.json`, Python mit
NumPy und Pillow, Chrome und die lokalen App-Daten. `REF` auf das vorhandene
Verzeichnis setzen. GPU-Lauf vorher mit der Projektleitung koordinieren.
Der kurze Pfad über `/proc` hält Chromes Socket im privaten Arbeitsverzeichnis.

```bash
set -eu
mkdir -p .cache
run=$(mktemp -d "$PWD/.cache/lampen.XXXXXXXX")
export run REF STROM_ASSETS="$HOME/.cache/strom-assets"
export TMPDIR="/proc/$$/cwd/.cache/${run##*/}" XDG_CACHE_HOME="$run/cache"
export XDG_CONFIG_HOME="$run/config" XDG_DATA_HOME="$run/data"
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 RAYON_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1
python3 tools/rides/gpu_job.py --wait 5400 --seconds 1150 "$run/gpu.jsonl" \
  nice -n14 /bin/bash -ec 'unset DISPLAY; export CHROME=chrome STROM_VULKAN=1
    node tools/rides/probe.mjs
    node tools/lampenfeld/fahrt.mjs "$REF/orte.json" "$run/aufnahme"'
nice -n18 python3 tools/lampenfeld/auswertung.py "$REF/orte.json" "$run/aufnahme"
```

[Die Aufnahme](../tools/lampenfeld/fahrt.mjs) verändert nur den Vite-Build im
Speicher. [Die Messung](../tools/lampenfeld/messung.mjs) schreibt Kameraposen,
Messpunkte, komprimierte Floatwerte und ausgewählte PNG-Paare. Die
[Auswertung](../tools/lampenfeld/auswertung.py) prüft zuerst das Feld und
übergibt die RGB-Werte an den bisherigen Filmprüfer mit unveränderten
Schwellen. Die acht Indizes und die Pixel der Sichtstrahlen gehören zu dieser
Fahrt. Bei geänderten Messorten oder anderer Auflösung neu bestimmen.
