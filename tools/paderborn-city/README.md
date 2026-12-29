# Paderborn · Gebäude aus LoD2

[createPaderbornCity](../../src/paderborn/city.ts) stellt die Häuser an der Runde „Haxterberg und Almetal“ auf: Altstadt, Wohnstraßen, Schloß Hamborn, Borchen und Wewer. Grundrisse, Traufen, Firste und Dachformen stammen aus dem amtlichen 3D-Gebäudemodell. **Die Fassaden sind gestalterische Annäherungen.** Das Modell enthält weder Fenster noch Türen, Farben oder Läden.

```ts
const city = await createPaderbornCity(course, field.ground, exclusions, signal)
```

`exclusions` kommt aus den [Wahrzeichen](../../src/paderborn/landmarks/index.ts) und ist eine Liste aus `{ x, z, radius }`. Ein Gebäudeteil entfällt, wenn sein auf ganze Meter gerundeter Grundrissschwerpunkt im Kreis liegt. Das Ergebnis ist eine `Stage` mit `update`, `setDusk` und `dispose`. Ein Abbruch über `signal` beendet auch den Aufbau ohne Datenpaket.

## Auslieferung

`public/paderborn/stadt.bin`, 7.926.707 Bytes, bereits gzip-komprimiert. Als Binärdatei ohne zusätzliches `Content-Encoding: gzip` ausliefern.

```text
4a5eb9fda7f71aedf637d5d4eb38cb210019ecffe58f0f18184886c83f450725  paderborn/stadt.bin
```

Die Binärdatei bleibt außerhalb von Git. Ihre Prüfsumme steht im [Entwicklungsverzeichnis](../../scripts/assets.sha256). Seit 0.1.2 gehört sie zum [veröffentlichten Paket](../../scripts/assets-release.sha256) und zur Mac-App. Fehlt sie oder ist sie beschädigt, baut [town.ts](../../src/paderborn/town.ts) einfachere Häuser aus [buildings.json](../../src/paderborn/buildings.json) mit denselben gemessenen Höhen.

## Gemessen und angenähert

| Gemessen                                                       | Angenähert                                                                   |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Grundriss, Traufe, First und Dachflächen aus LoD2              | Fenster, Türen, Läden, Balkone, Gauben, Gesimse, Dachüberstände, Steinformat |
| Gebäudefunktion aus LoD2, zum Beispiel Kirche, Garage, Gewerbe | Putz, Klinker oder Fachwerk nach Lage, Funktion und Zufall                   |
| Straßenname aus LoD2, nur für die Auswahl der Ladenzeilen      | Welche Häuser wirklich einen Laden haben                                     |
| Farbrichtwert je Dach als Median aus dem Luftbild              | Wandfarben, Dachdeckung                                                      |
| Umriss der 52 ergänzten Gebäude aus OSM                        | Ihre Dachform und bei 36 auch die Höhe                                       |
| Höhen absolut als NHN − 100 m                                  | Geschosshöhen, passend zwischen Gelände und Traufe eingeteilt                |

Straßennamen, Adressen und Kennungen verlassen den Bake nicht.

## Korrekturen am amtlichen Modell

[amend.py](amend.py) prüft LoD2 gegen das Oberflächenmodell DOM1 von 2023 und ergänzt, was fehlt. Jede Änderung steht im Protokoll des Bakes.

**Zu hohe Dächer.** Liegt ein Gebäudeteil mehr als 3 m über allem, was das DOM1 an dieser Stelle zeigt, sinkt jede zu hohe Dachecke auf die Oberfläche um sie herum. Das betrifft 16 Teile. Der auffälligste stand bei km 23,03: Eine Dachecke lag im LoD2 45 m über dem Boden, das Haus ist 11,7 m hoch. 12 weitere Teile sind im DOM1 noch gar nicht zu sehen. Sie gelten als jünger und behalten ihre Höhe. Kirchenteile unter 4 m² wie Fialen bleiben ebenfalls, das 1-m-Raster löst sie nicht auf.

**Fehlende Gebäude.** 52 Gebäude bis 150 m von der Linie stehen nur in OpenStreetMap, darunter die Wohnblöcke zwischen km 22,70 und 22,95. **Ihr Baukörper ist geschätzt.** Der Umriss kommt aus OSM. Die Höhe stammt bei 16 aus dem DOM1 und bei 35 aus der Geschosszahl, mit 2,95 m je Wohngeschoss und 3,40 m je Gewerbegeschoss. Fehlt die Geschosszahl, gelten drei Geschosse für Wohnblöcke und zwei für andere Häuser. Beim Bürohaus bei km 20,40 ergibt die Schattenlänge im Luftbild 11,1 m, verglichen mit der Halle daneben. Dächer sind auf Flach-, Sattel- oder Walmdach vereinfacht.

Ein Gebäude gilt als vorhanden, wenn das DOM1 es zeigt oder wenn OSM es nach dem Luftbild vom 25.06.2024 noch als fertig führt. Baustellen (`building=construction`) entstehen nur, wo im Luftbild der Rohbau steht. Das sind zwei Häuser in Borchen. 15 Umrisse bleiben deshalb leer: zehn Baustellen ohne Rohbau und fünf ältere Umrisse, an deren Stelle DOM1 und Luftbild Hof, Garten oder Parkplatz zeigen. Dazu gehört der Hof bei km 23,78. Offene Dächer, Carports, Tankstellendächer und Tiefgaragen fehlen absichtlich.

**Kioske.** Flache Pavillons, die OSM als Kiosk oder Imbiss führt, bekommen eine Ladenfront, zum Beispiel der runde am Rosentor bei km 1,25.

## Gestaltung

**Hang.** Die oberen Fensterreihen hängen an der Traufe und laufen um das Haus herum durch. Das Erdgeschoss richtet sich Achse für Achse nach dem Gelände davor, bei Läden je Laden. Wo der Hang ein ganzes Geschoss freigibt, entsteht ein weiteres mit Fenstern. Bleibt ein höherer Sockel, bekommt er Kellerfenster. Die Haustür liegt an der Straßenseite, mit Stufen bis 1,05 m.

**Fassaden.** Rund um Markt, Michaelstraße und Liboristraße gibt es Läden im Erdgeschoss, sonst in der Altstadt Putz, Nachkriegsbauten, Klinker und wenig Fachwerk. In Borchen, Wewer und Hamborn kommen mehr Fachwerk und Höfe mit Scheunentoren dazu. Kirchen haben hohe Bogenfenster, Türme nur Schallöffnungen. Brandwände an Nachbarhäusern bleiben fensterlos. Farbe, Achsmaß, Geschosshöhe und Dach wechseln von Haus zu Haus.

**Material.** [masonry.ts](../../src/paderborn/masonry.ts) berechnet beim Start vier wiederholbare Texturen mit Höhenprofil: Klinkerverband, Bruchstein in wechselnden Lagen, Reibeputz und Dachpfannen. Ziegel messen mit Fuge 25 × 7,8 cm, Quader sind so groß wie an den [Wahrzeichen](../../src/paderborn/landmarks/README.md), damit beides am Markt zusammenpasst. [facade.ts](../../src/paderborn/facade.ts) legt sie in echten Metern auf Wand und Dach. Der Sockel besteht aus Kalkstein, manche Ladenhäuser haben eine Steinfront.

**Tiefe.** Der Shader versetzt Fenster und Türen je Bildpunkt um 11 bis 22 cm nach hinten und zeigt Laibung, Sturz und Fensterbank samt Schatten. Als Geometrie gibt es Dachüberstand mit Rinne, Fallrohre, Gesimse, Verdachungen, Sockelkante, Gauben, Balkone und Stufen, jeweils bis 60 m von der Linie. `GRAIN` blendet Steine und Laibungen aus, sobald ein Bildpunkt mehr als 2 bis 6 cm Wand zeigt. Am Boden sorgen Spritzwasser und ein dunkler Saum für den Kontakt zum Gelände. In der Dämmerung streift das Licht der vorhandenen Laternen über die Fassaden.

**Abstand zur Fahrlinie.** Die Spiellinie ist geglättet und verläuft in der Altstadt stellenweise näher an den Häusern als die echte Straße. 105 Gebäudeteile sind deshalb auf 5,05 m Abstand zurückgeschnitten, möglichst mit einer geraden Wand. Acht davon entfallen ganz, weil zu wenig übrig bliebe. Zusätzlich prüft das Laufzeitmodul jedes Dreieck auf 3,05 m Abstand und hält die Alme zwischen ihren Ufern frei. Die kurzen Brücken tragen die Fahrlinie selbst. Ein breiterer Streifen wie am Rhein würde Häuser am Mühlenviertel löschen.

## Aufbau und Sichtweiten

Format NCT1, Dachtriangulierung, Umgebungsverdeckung und Lichtatlas stammen aus [Nordstadt](../nordstadt/README.md) und bleiben dort unverändert. Innenräume und Spiegelungen kommen aus [glass.ts](../../src/city/glass.ts). Wände bekommen ihre Verdeckung ohne das Relief, weil sonst die Traufe die ganze Wand verdunkeln würde.

7.374 Gebäudeteile liegen in 234 Kacheln zu 256 m. Die Konstanten `SIGHT` und `SHADOW_SIGHT` in [city.ts](../../src/paderborn/city.ts) legen die Stufen fest, gemessen bis zum Kachelrand. Jede Stufe wächst im angegebenen Bereich aus dem Boden:

| Stufe                    | vollständig bis | beginnt bei |
| ------------------------ | --------------: | ----------: |
| Silhouette, große Bauten |         1.100 m |     1.190 m |
| Wohnhäuser               |           560 m |       640 m |
| Nebengebäude             |           230 m |       275 m |
| Relief an den Fassaden   |            85 m |       105 m |

Echtzeitschatten reichen bis 70 m. Welche Häuser das Paket in welcher Entfernung enthält, steht in `selected()` in [styles.py](styles.py).

## Messwerte

Abweichung der Firsthöhe zum LoD2, absolut in NHN, für Gebäude ab 32 m² bis 260 m von der Fahrlinie. „Vorher“ sind die OSM-Umrisse mit geschätzten Geschossen.

| Stand             | Auswahl | Anzahl | Median |    P95 | über 3 m |
| ----------------- | ------- | -----: | -----: | -----: | -------: |
| Vorher            | alle    |  3.206 | 2,09 m | 6,98 m |   32,6 % |
| Vorher            | < 20 m  |    514 | 2,16 m | 6,76 m |   32,3 % |
| Ohne Paket, jetzt | alle    |  5.196 | 0,03 m | 0,05 m |    0,1 % |
| Ohne Paket, jetzt | < 20 m  |    622 | 0,03 m | 0,05 m |    0,2 % |
| `stadt.bin`       | alle    |  4.907 | 0,01 m | 0,01 m |    0,0 % |
| `stadt.bin`       | < 20 m  |    624 | 0,01 m | 0,01 m |    0,0 % |

Verglichen wird mit dem korrigierten und ergänzten Modell. Die Tabelle zeigt deshalb nur, dass beim Umrechnen nichts verloren geht. Unabhängig davon ist der Vergleich mit dem Oberflächenmodell DOM1 (97. Perzentil je Dach, Gebäude ab 60 m² bis 60 m von der Linie, Daten ohne Paket, Stand vor den Korrekturen): Der Median fällt von 2,14 m auf 0,17 m, der Anteil über 3 m von 34 % auf 6,2 %. In diesem Rest stecken auch Bäume, die über Dächer ragen. Vorher waren 48 % der im LoD2 flachen Dächer geneigt, jetzt keines mehr.

Die Tabelle vergleicht zwei vollständige Runden bei Tag mit Verfolgerkamera, 1440 × 820 und Vulkan.

| Ganze Szene, alles auf der Strecke | Voriges Paket | Dieses Paket |
| ---------------------------------- | ------------: | -----------: |
| Zeichenaufrufe, Spitze             |           299 |          299 |
| Dreiecke, Spitze                   |     1.230.733 |    1.229.980 |
| Bilder pro Sekunde                 |         59,84 |        59,83 |
| Bildzeit P95                       |       16,7 ms |      16,8 ms |
| Bilder über 33 ms von 6.818        |             1 |            5 |
| Grafikspeicher während der Fahrt   |       766 MiB |      758 MiB |

Beide Fahrten vom 29.12.2026 zeigen dieselbe Szene mit Straßenleben und Vegetation. Das vorige Paket enthielt die ergänzten Häuser noch nicht. Das längste Bild brauchte 50 und 67 ms, die Spitze beim Grafikspeicher lag bei 790 und 894 MiB. Vor den LoD2-Häusern waren es 328 Aufrufe, 1.068.824 Dreiecke und 499 MiB, damals ohne Straßenleben. Das Paket belegt entpackt 47,1 MB. Die Stadt allein braucht höchstens 70 Aufrufe und rund 142.000 Dreiecke, bevor die Kamera etwas ausblendet. Die [Fahrprüfung auf der Zielplattform](../../src/paderborn-course/README.md#fahrprüfung) verwendet eigene Einstellungen.

## Erzeugung unter Linux

Gebraucht werden die npm-Abhängigkeiten, uv und curl. Der Cache liegt außerhalb des Repositorys, `work` ist ein eigener Arbeitsordner. Eingelesene Kacheln bleiben dort für den nächsten Lauf liegen.

```sh
cache="$HOME/.cache/strom-paderborn"
work="$PWD/.cache/paderborn-city"
uv venv --python 3.12 "$work/py"
uv pip install --python "$work/py/bin/python" -r tools/paderborn-city/requirements.txt
python="$work/py/bin/python -B"
uv run tools/paderborn-course/prepare.py "$cache" # DOM1, DGM1 und OSM
$python tools/paderborn-city/fetch.py "$cache"
node tools/paderborn-city/ground.mjs "$work/ground.bin"
$python tools/paderborn-city/build.py "$cache" "$work"
$python tools/paderborn-city/lite.py "$cache" "$work"
$python tools/paderborn-city/measure.py "$cache" "$work" src/paderborn/buildings.json "$work/stadt.bin"
$python tools/paderborn-city/test_bake.py
mkdir -p public/paderborn && cp "$work/stadt.bin" public/paderborn/
npx vitest run src/paderborn --maxWorkers=1
STROM_ASSETS="$PWD/public" STROM_FALLBACK=1 npx vitest run tools/clearance -t Haxterberg --maxWorkers=1
```

`amend.py` prüft und ergänzt dabei jedes Mal, das dauert rund 45 Sekunden. `build.py --around x z radius` backt nur einen Ausschnitt als `probe.bin`. Der Bake rechnet eine gute Minute auf einem Kern. Nach einer Änderung der Fahrlinie oder des Geländes `ground.mjs` und `build.py` erneut ausführen, sonst passen Türen und Sockel nicht mehr. Kleine Geländeänderungen fängt das Laufzeitmodul ab, die Wände reichen 6 m unter den Boden. Die Pflanzen prüft [plants.py](../paderborn-course/plants.py) gegen dieselben LoD2-Grundrisse und nicht gegen `buildings.json`. Sie müssen nach einem Bake nicht neu entstehen.

## Quellen

- Land NRW, Geobasis NRW, [3D-Gebäudemodell LoD2](https://www.opengeodata.nrw.de/produkte/geobasis/3dg/lod2_gml/lod2_gml/), Kacheln mit Erstellungsdatum Februar 2026, abgerufen am 28.12.2026. [Digitale Orthophotos](https://www.wms.nrw.de/geobasis/wms_nw_dop?SERVICE=WMS&REQUEST=GetCapabilities) und [DOM1](https://www.opengeodata.nrw.de/produkte/geobasis/hm/dom1_tiff/dom1_tiff/) von 2023 zur Kontrolle, zum Kappen und für ergänzte Gebäude, [DGM1](https://www.opengeodata.nrw.de/produkte/geobasis/hm/dgm1_tiff/dgm1_tiff/) von 2023 für deren Fuß. Die Luftbilder an der Strecke zeigen den 25.06.2024, in Hamborn den 22.08.2024. Jeweils [Datenlizenz Deutschland – Zero 2.0](https://www.govdata.de/dl-de/zero-2-0). Die Prüfsummen stehen in [sources.sha256](sources.sha256). Das Paket enthält keine Bilddaten, nur einen Farbwert je Gebäude.
- Fahrlinie und Nebenstraßen bestimmen Auswahl und Türseite. Umriss, Geschosszahl, Dachform und Farbe der ergänzten Gebäude stammen aus dem Detmold-Auszug vom 27.12.2026. `stadt.bin` und `buildings.json` enthalten damit von OSM abgeleitete Daten unter der ODbL. © [OpenStreetMap-Mitwirkende](https://www.openstreetmap.org/copyright), [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).

## Grenzen

- Kein Haus ist nach einem Foto gestaltet. Wer dort wohnt, erkennt Baukörper, Dach und Lage, nicht die Fassade.
- Die Zonen für Altstadt und Dörfer sind von Hand gezogene Umrisse in [styles.py](styles.py).
- Im LoD2 fehlen Dachüberstände, Erker, Arkaden und die meisten Gauben. Überstand und Gauben sind ergänzt, Erker und Arkaden nicht.
- Ohne Paket gibt es weder Läden noch Türen oder Fachwerk, und zusammengesetzte Dächer sind als ein Satteldach vereinfacht.
- Für einen direkten Vergleich der beiden Pakete auf der Zielplattform fehlt noch die Paarmessung.
