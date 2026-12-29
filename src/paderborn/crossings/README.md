# Straßen- und Bahnbrücken

Das Modul baut, was an zwei Stellen direkt neben dem Radweg liegt: den Heinz-Nixdorf-Ring mit Kreuzung, Bahnbrücken und Gleisen (km 20,9 bis 21,5) und die Barkhauser Straße über die Alme neben der B 64 (km 19,0 bis 19,2). Dazu gehören ein feineres Gelände und die echte Breite der Alme an ihren beiden Querungen. Zur Laufzeit wird nichts geladen.

## Einbindung

```ts
import { createCrossings, exclusions } from '../paderborn/crossings'
import { createValleyRoad } from '../paderborn/road'

const road = createValleyRoad(course, manager)
stages.push(road)
// Die Brücken verwenden denselben Asphalt. Nur die Fahrbahn gibt diese Texturen frei.
stages.push(createCrossings(course, field, road.asphalt))
```

- [field.ts](../field.ts) nimmt in 219 Zellen das Gelände aus `terrain` statt des groben Reliefs.
- `covers` blendet in `sideStreets` ([town.ts](../town.ts)) die einfachen Nebenstraßen aus, wo dieses Modul die Fahrbahn zeichnet. `streets.json` bleibt unverändert.
- `exclusions` hält Bäume und Kräuter von Fahrbahn, Schotter und Wasser fern.

| Datei                  | Inhalt                                                               |
| ---------------------- | -------------------------------------------------------------------- |
| [traces.py](traces.py) | Umrisse, Markierungen und Maste, von Hand nach dem Luftbild          |
| [bake.py](bake.py)     | Höhen, Dreiecke, Gleise und Gelände, schreibt `survey.json` (140 kB) |
| [survey.ts](survey.ts) | liest `survey.json`, Höhen von Gelände und Fahrbahn                  |
| [index.ts](index.ts)   | Netze, Materialien, Sichtweiten                                      |

`uv run src/paderborn/crossings/bake.py CACHE` erzeugt die Daten neu, `--check` vergleicht nur. `CACHE` enthält `dgm`, `dom` und `paderborn.osm.pbf` und wird nur gelesen.

## Gemessen

| Was                                              | Woher                                                                                                    |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| Rand der Fahrbahnen, Inseln, Markierungen        | Luftbild, auf etwa 0,3 m abgelesen                                                                       |
| Fahrbahnhöhe auf den Brücken                     | glatte Fläche durch das DOM1, mittlere Abweichung: Ring 3 cm, Bahnhofstraße 7 cm, Barkhauser Straße 1 cm |
| Fahrbahnhöhe daneben, Böschungen, Bahneinschnitt | DGM1, Punkte alle 3 m                                                                                    |
| Lage der Gleise, elektrifiziert oder nicht       | OSM, 19 Stücke mit zusammen 3,0 km                                                                       |
| Lage der 16 Maste                                | Luftbild und DOM1                                                                                        |
| Ufer der Alme                                    | flacher Boden im DGM1, höchstens 14 m von der OSM-Linie                                                  |
| Lärmschutzwand auf der B 64 (1,8 m)              | OSM und DOM1, gebaut in [places.ts](../places.ts)                                                        |

## Geschätzt

- Dicke der Überbauten: Ring und Bahnhofstraße 1,3 m, Barkhauser Straße 1,1 m, Unterführung unter dem Ring 0,9 m.
- Form von Leitplanken und Geländern, Farben, Rhythmus der Leitlinien (3 m Strich, 6 m Lücke).
- Höhe der Maste unter 8 m. Das DOM1 trifft schlanke Maste zu niedrig, sie sind auf 8 m angehoben. Höhe des Fahrdrahts 5,5 m, Ausleger und Querseile vereinfacht.
- Höhe des Schotters über dem Gelände und Lage der Schwellen.

## Bewusste Abweichungen

- Die Fahrbahn endet neben dem Radweg 1,95 m von der Fahrlinie, auf den Radwegbrücken 3,72 m. In den Kreuzungen schließt sie ohne Stufe an.
- Leitplanken und Geländer stehen mindestens 3,25 m, Bordsteine mindestens 2,95 m von der Fahrlinie entfernt. Wo sie in Wirklichkeit näher stehen, fehlen sie.
- Neben dem Radweg gleicht sich die Straßenhöhe auf 5 bis 9 m an die Fahrlinie an.
- Böschungen, die den Radweg überragen, beginnen erst 5,6 m neben der Fahrlinie. Sonst ragen sie in den Raum der Fotokamera.

## Weggelassen, weil nicht belegt

Pfeiler unter den Bahnbrücken, Fugen, Schilder und Wegweiser, Pfeile auf der Fahrbahn, Weichen, Signale, Autos und Züge. Die Widerlager sind glatte Wände.

## Kosten

Am Ring sechs Netze und mit Schatten sieben Zeichenaufrufe, an der Barkhauser Straße fünf Netze und sechs Aufrufe. Pfosten, Schienen und Drähte erscheinen nur im Nahbereich. Ein weiterer Aufruf zeichnet die Alme. Schatten wirft nur der Überbau, Pfosten und Drähte nicht. Die Sichtweiten stehen in `ranges` in [index.ts](index.ts).

| Meter  | Aufrufe vorher → nachher | Dreiecke zusätzlich |
| ------ | -----------------------: | ------------------: |
| 19.070 |                254 → 261 |               4.300 |
| 19.100 |                250 → 257 |               9.600 |
| 20.980 |                164 → 171 |              36.500 |
| 21.100 |                168 → 176 |              31.500 |
| 21.200 |                180 → 188 |              19.900 |
| 21.250 |                188 → 195 |              19.500 |

Gemessen am ganzen Bild bei Tag, mit Schatten und dem feineren Gelände. Die Bildrate auf einem Apple M1 ist noch nicht gemessen.

## Quellen

- Geobasis NRW: [DGM1](https://www.opengeodata.nrw.de/produkte/geobasis/hm/dgm1_tiff/), [DOM1](https://www.opengeodata.nrw.de/produkte/geobasis/hm/dom1_tiff/) und [Digitale Orthophotos](https://www.opengeodata.nrw.de/produkte/geobasis/lusat/akt/dop/), abgerufen im Dezember 2026, [Datenlizenz Deutschland – Zero 2.0](https://www.govdata.de/dl-de/zero-2-0).
- © [OpenStreetMap-Mitwirkende](https://www.openstreetmap.org/copyright), [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/): Gleise, Verlauf der Alme, Lärmschutzwand, abgerufen im Dezember 2026.
