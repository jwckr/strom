# Haxterberg und Almetal

Die zweite Paderborner Runde ist die [Paderborner Seentour](Seentour.md). Beide starten am Maspernplatz und nutzen dieselbe Karte.

Die Paderborner Runde `haxterberg` läuft im Uhrzeigersinn vom Maspernplatz über den Flugplatz in den Haxtergrund und über Schloß Hamborn, Borchen und Wewer zurück. Die gefahrene Linie misst **24.527,35 m mit 248,14 m Aufstieg**. Ihr höchster Punkt liegt bei 247,84 m über NHN nahe Kilometer 5,60.

## Welche Strecke Strom fährt

Die [Stadt Paderborn](https://www.paderborn.de/sport-freizeit/aktive-freizeit/radfahren/routen_touren/109010100000104824.php) nennt für die PB 3 etwa 25 km und 265 m Aufstieg. Der dort verlinkte [GPX-Track](https://www.paderborn.de/sport-freizeit/aktive-freizeit/radfahren/routen_touren/109010100000104824.php.media/283798/PB3-24-9-km.gpx) diente zum Abgleich der Fahrtrichtung und der Ortsfolge.

Die [Liste der 198 Wege](../../tools/paderborn-course/itinerary.py) folgt den Straßen und Wegen aus OpenStreetMap. Ein negatives Vorzeichen dreht einen Weg um. Die [Relation PB 3](https://www.openstreetmap.org/relation/1069752) und der GPX-Track sind Orientierungshilfen. In der Innenstadt verläuft die Spiellinie über die Mühlenstraße. Die Verbindung am Maspernplatz schließt die Runde, der Start liegt bereits auf der Geraden. Der Generator prüft Anschluss, Fahrtrichtung und Radfreigabe der gewählten Wege.

Für das Fahren auf der Rolle werden enge Ecken abgerundet und Bögen mit sehr kleinem Radius lokal aufgeweitet. Das Profil basiert auf dem digitalen Geländemodell. Auf den acht Brücken folgt es der gemessenen Fahrbahn aus dem DOM1. Der Generator glättet es über die Rundengrenze hinweg.

Zwischen Markt und Grube, bei km 0,64 bis 0,72, führt der kartierte Weg dicht an der westlichen Hauswand entlang. Die abgerundete Ecke würde dort ein Haus schneiden. Die Fahrlinie liegt deshalb bis zu 2,7 m weiter östlich, in der Mitte der Gasse. Laut LoD2 ist sie 9 m breit.

Vor engen Kurven bremst das Rad rechtzeitig ab. [cornerSpeed.ts](../world/cornerSpeed.ts) begrenzt die Geschwindigkeit so, dass die Seitenbeschleunigung unter 4,9 m/s² bleibt. Prognose und Ziellinie rechnen mit derselben Grenze.

Die Bearbeitung der Linie und die abweichende Wegwahl erklären, weshalb die Zahlen vom [städtischen Flyer](https://www.paderborn.de/sport-freizeit/download/Flyer_PB3_Haxterberg_Almetal.pdf) abweichen. Die Simulation eignet sich nicht zur Navigation.

| Gewerteter Anstieg      |  Beginn |    Ende |
| ----------------------- | ------: | ------: |
| Michaelstraße und Markt | 0,34 km | 0,93 km |
| Haxterberg ab Rosentor  | 1,25 km | 5,28 km |
| Schloß Hamborn          | 8,03 km | 8,54 km |

Die Haxterberg-Wertung endet auf der ersten Kuppe. Bis zum höchsten Punkt der Runde folgt eine flache Senke. Wer erst am Flugplatz einsteigt, sieht den Rest des Anstiegs im Profil. In der Auswertung zählen ausschließlich vollständige Auffahrten.

## Daten und Szene

- Der Ursprung liegt bei 51,723106° N und 8,751818° E. X wächst nach Osten mit 69.130 m je Längengrad, Z nach Süden mit 111.260 m je Breitengrad. Y entspricht der NHN-Höhe in Metern minus 100. Die Alme erhält ein eigenes Gefälle.
- [data.json](data.json) enthält 7.008 Punkte in Millimeterdifferenzen, acht Brückenabschnitte, die Alme und die sechs Fahrbahnachsen der A 33 und B 64. Die Rundengrenze ist eine reguläre Kante. [Path](../world/path.ts) schließt sie ohne doppelten Startpunkt. [index.ts](index.ts) ordnet 21 Einstiege zu.
- Die [Karte](../cartography/paderborn.ts) lädt getrennt von der [3D-Szene](../world/paderborn.ts). Die Szene verwendet [7.374 Gebäudeteile aus LoD2 und OSM](../../tools/paderborn-city/README.md), ohne Datenpaket 5.461 einfache Häuser, 381 Abschnitte von Nebenstraßen und 48.288 gemessene Bäume und Sträucher. Bäume, Hecken und Boden beschreibt [ein eigenes Modul](../paderborn/vegetation/README.md). Sie funktioniert auch ohne das große Datenpaket.
- Seit 0.1.2 enthalten die Mac-App und das Datenpaket die drei [Menüfilme und ihre Standbilder](../../tools/welcome/README.md#paderborn). Ohne sie zeigen Menü und Rückblick eine Grafik mit dem Höhenprofil der Runde. Die Streckenwahl lädt keine 3D-Welt.

### Messwerte und Annäherungen

| Abschnitt                             | Datengrundlage                                                          | Bearbeitung für die Fahrt                                                                                                                                                           |
| ------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Brücken der Runde                     | Fahrbahnhöhen aus dem DOM1 von 2023                                     | Mit den Rampen verbunden und leicht geglättet. Die Almebrücke bei km 15,2 ist im DOM1 von Bäumen verdeckt, dort zählen nur die Ufer aus dem DGM1.                                   |
| Fahrlinie                             | 198 OSM-Wege, DGM1 im 1-m-Raster                                        | Abgerundete Kurven, geglättetes Profil. Die engste Kurve hat 13,3 m Radius bei km 9,07.                                                                                             |
| Gelände und Alme                      | DGM1 und OSM-Flussachse                                                 | Raster von 24 m mit engerer Unterteilung an Fahrbahn und Fluss. Geschätzte Breiten, Ufer und Wasserstände.                                                                          |
| Innenstadt und Dörfer                 | LoD2 mit Dachformen und Höhen, ergänzt aus OSM und DOM1                 | Fenster, Türen und Farben sind geschätzt, siehe [Häuser](../../tools/paderborn-city/README.md). Dom, Kirchen und Markt haben ein [eigenes Modul](../paderborn/landmarks/README.md). |
| Flugplatz bei km 4,77                 | OSM-Pisten und Hangars                                                  | Der Segler und der Windsack stehen für den Flugbetrieb. Ihre Standorte sind geschätzt.                                                                                              |
| Schloß Hamborn bei km 8,73            | [Grundriss](https://www.openstreetmap.org/way/101340973), DOM1 und DGM1 | Ecktürme an der Nordseite mit 20,6 und 20,1 m Höhe, Treppenturm im Hof mit 15,1 m. Vereinfachte Hauben, Fenster und Dachflächen.                                                    |
| Laternen, Möbel, Schilder             | OSM, Mauerhöhen aus DOM1                                                | Bauformen sind geschätzt. Parkende Autos folgen der Befliegung von 2023 und sind eine Annäherung, die Menschen sind frei gewählt. Mehr im [Modul](../paderborn/life/README.md).     |
| Heinz-Nixdorf-Ring, Barkhauser Straße | Luftbild, DOM1, DGM1 und OSM                                            | Kreuzung, Straßen- und Bahnbrücken im [eigenen Modul](../paderborn/crossings/README.md)                                                                                             |
| A 33 und B 64                         | OSM-Brückenenden beider Richtungen und DOM1-Höhen über den Fahrspuren   | Bei km 15,84 liegt die A 33 rund 35 m über dem Radweg, bei km 19,10 rund 12 m. Pfeiler, Fahrbahnbreiten, Brückenstärken und Geländer sind angenähert.                               |

Bei 95 % der 7.008 Stützpunkte beträgt der seitliche Abstand zur OSM-Linie höchstens 1,33 m. Die größte Abweichung von 9,94 m liegt in der aufgeweiteten Kehre im Haxtergrund bei km 6,87. Ohne die acht Brückendecks beträgt der Höhenunterschied zum DGM1 an 95 % der Punkte höchstens 0,19 m. Direkt an der Brücke am Heinz-Nixdorf-Ring erreicht er 4,50 m, weil das DGM1 dort schon in den Bahneinschnitt fällt. Im geglätteten Profil liegen die Extreme bei −12,96 % auf der Abfahrt in den Haxtergrund und +9,79 % bei km 11,22.

## Quellen und Nachbau

Die von OpenStreetMap abgeleiteten Daten in [data.json](data.json), [trees.json](../paderborn/trees.json), [streets.json](../paderborn/streets.json), [relief.json](../paderborn/relief.json), [life.json](../paderborn/life/life.json) und [paderborn.json](../cartography/paderborn.json) stehen unter der [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). © [OpenStreetMap-Mitwirkende](https://www.openstreetmap.org/copyright). Verwendet wurde der [Geofabrik-Auszug für den Regierungsbezirk Detmold](https://download.geofabrik.de/europe/germany/nordrhein-westfalen/detmold-regbez.html) vom 27.12.2026 um 21:21:36 UTC. Die SHA-256-Prüfsumme der Quelldatei ist `67d7aca0a8887f4703ab9cfe87da0a9bf74f0ddd1c986aa8242dc2ac0127767a`.

Das [DGM1 von Geobasis NRW](https://www.opengeodata.nrw.de/produkte/geobasis/hm/dgm1_tiff/dgm1_tiff/) liefert 90 GeoTIFF-Kacheln aus 2023 in EPSG:25832, Ost 478–486 und Nord 5722–5731. Kacheln des [DOM1](https://www.opengeodata.nrw.de/produkte/geobasis/hm/dom1_tiff/dom1_tiff/) von 2023 liefern die Bäume und Hecken, die Höhen beider Richtungsfahrbahnen der A 33 und B 64 sowie die Maße am Schloss. Die Höhen des Schlosses wurden an `dom1_32_484_5723_1_nw_2023.tif` abgelesen (SHA-256 `fbc74afaa8817bd69adcffd96a6af64114900ca5c30469e47e19395abd9bfd0f`). Für den Sichtvergleich am 28.12.2026 dienten die [digitalen Orthophotos](https://www.wms.nrw.de/geobasis/wms_nw_dop?SERVICE=WMS&REQUEST=GetCapabilities) von Geobasis NRW. Für alle drei Produkte gilt die [Datenlizenz Deutschland – Zero 2.0](https://www.govdata.de/dl-de/zero-2-0).

Zur Orientierung dienten außerdem frei zugängliche Fotos vom [Markt](<https://commons.wikimedia.org/wiki/Category:Markt_(Paderborn)>), vom [Flugplatz](https://commons.wikimedia.org/wiki/File:Aerial_image_of_the_Paderborn-Haxterberg_airfield.jpg), vom [Schloß](https://commons.wikimedia.org/wiki/Category:Schloss_Hamborn) und aus [Wewer](https://commons.wikimedia.org/wiki/File:Wewer2.JPG). Bilder wurden weder eingebunden noch als Texturen übernommen.

Die vier erzeugten Dateien sind eingecheckt. Nur für den Nachbau werden Python, uv und curl gebraucht. Das erste Kommando lädt den [datierten PBF-Auszug](https://download.geofabrik.de/europe/germany/nordrhein-westfalen/detmold-regbez/detmold-regbez-261227.osm.pbf) und die 98 Höhenkacheln. Es prüft die [SHA-256-Werte](../../tools/paderborn-course/sources.sha256) auch bei vorhandenen Dateien. Falls der Anbieter ältere Stände entfernt, können dieselben Originale unter den Namen aus der Prüfliste im Cache bereitgestellt werden.

```sh
uv run --python 3.12 tools/paderborn-course/prepare.py .cache/pb
uv run --python 3.12 tools/paderborn-course/generate.py .cache/pb --check
uv run --python 3.12 tools/paderborn-course/landscape.py .cache/pb --check
```

Für die [gemeinsame Karte](Seentour.md#nachbau) wird der nach Norden erweiterte OSM-Ausschnitt der Seentour benötigt.

Zum Aktualisieren zuerst die Fahrlinie und dann die Szene ohne `--check` erzeugen, die Karte ohne `--output`. Danach [Laternen, Möbel, Autos und Wege](../paderborn/life/README.md#quellen-und-nachbau) neu berechnen. Nach einer Änderung der Linie Einstiege, Anstiege, Brücken, Gegenverkehr, [Ziellinie](../world/finishLine/README.md), [Zuschauer](../world/finishCrowd/README.md) und Kamerabereiche erneut prüfen.

```sh
npx vitest run src/paderborn-course src/training/ascents.test.ts
STROM_ENDURANCE=1 npx vitest run tools/endurance/laps.test.ts -t haxterberg
npm run build
npm run test:e2e -- tests/paderborn.e2e.ts
COURSES=haxterberg STEP=0.25 SIGHT=1 WIDTH=1280 HEIGHT=720 DPR=1 npm run test:rides
```

## Fahrprüfung

Gemessen am 29.12.2026 in Chrome auf der [Zielplattform](../../AGENTS.md#graphics-budget) mit vollständigem Datenpaket und automatischer Bildqualität. Die beschleunigte Fahrt mit 177 W umfasst je eine komplette Runde mit 12.683 Bildern.

| Licht     | Fenster        | Bilder pro Sekunde | 95. Perzentil | Bilder über 33 ms | Längstes Bild |
| --------- | -------------- | -----------------: | ------------: | ----------------: | ------------: |
| Tag       | 1280 × 720, 1× |              59,99 |       16,7 ms |                 1 |         67 ms |
| Dämmerung | 1440 × 820, 2× |              59,97 |       16,7 ms |                 1 |         83 ms |

An der dichtesten Stelle sind es 305 Zeichenaufrufe und 1,23 Millionen Dreiecke. Rechnet nebenher ein anderes Programm, kann es kurz haken. Abendlicht (`LIGHT=sunset`) wurde nur vor dem Ausbau der Szene auf abweichender Hardware gemessen.

Die Verfolgerkamera sah das Rad am 29.12.2026 bei Tageslicht in allen 12.683 Bildern einer Runde frei und vollständig (`SIGHT=1`). Die Korridorprüfung vergleicht die Szene mit und ohne Paket. Für beide Varianten werden Ziellinie und Zuschauer entlang des Kurses geprüft.

Die App-Fahrt unten startet am Flugplatz mit einem Distanzziel von 515 m. Sie unterbricht Rolle und Pulsgurt nacheinander, verbindet beide wieder und prüft die Aufzeichnung. Der [Langzeittest](../../tools/endurance/README.md) umfasst drei Runden mit simulierter Rolle und zwei im Demomodus. Diese Tests verwenden keine echten Bluetooth-Geräte.

```sh
STROM_ASSETS="$PWD/public" STROM_FALLBACK=1 npx vitest run tools/clearance tools/encounters --maxWorkers=1 -t 'Haxterberg|haxterberg'
COURSES=haxterberg START_M=4766.8446 WATTS=204 UNTIL=585 TARGET_M=515 \
  PULSE=band DROP=1 BAND_DROP=1 WIDTH=1280 HEIGHT=720 DPR=1 npm run test:app-rides
```
