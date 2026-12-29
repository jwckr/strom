# Rheinpark Golzheim: Ufermauer und Rheinweg

Zwischen etwa 7,23 und 7,76 km der `city`-Runde fährt man oben auf dem Rheinweg. Rechts folgen Gehweg, Hochwassermauer und rund 2,8 m tiefer das Robert-Lehr-Ufer. Die `north`-Runde nutzt dieselbe Stelle bei etwa 11,31 bis 11,83 km. Auf `long` und `havel` bleibt alles leer.

## Aufbau

| Datei | Aufgabe |
| --- | --- |
| [profile.ts](profile.ts) | Gemessenes Querprofil als Tabellen und die Zuordnung von Weltkoordinaten zur Strecke |
| [terrace.ts](terrace.ts) | Schneidet die Stufe in das geladene Höhenfeld, liefert die Bodenhöhe auf dem oberen Weg und hält grobe Geländedreiecke unter der unteren Straße |
| [index.ts](index.ts) | Gehweg, Grünstreifen, Mauer mit Brüstung, Abdeckplatten, zwei Treppen, untere Straße mit Pflasterrand |

Stationen sind in Metern **vor Rundenende** angegeben (`back`), weil beide Runden diesen Abschnitt teilen. Querabstände zählen nach rechts zum Fluss. `createTerrain` ruft `cutTerrace` nach `cutWall` auf. `ground` liefert auf der Mauerkrone den gebauten Weg, `relief` das gezeichnete Gelände allein.

Streckenverlauf, Fahrbahnbreite und Fahrbahnhöhe sind unverändert. Der Schotter ist nur ein anderer Belag im selben Material: negative Werte im zweiten Kanal von `paving` (−1 Fahrweg, −2 Gehweg).

## Was belegt ist

| Bauteil | Quelle | Abgeleitet oder geschätzt |
| --- | --- | --- |
| Mauerflucht, Stufe von 2,6 bis 3 m, untere Straße bei 4,4 bis 4,65 m, Uferkante | DGM1 2022, Querprofile alle 10 m, geprüft am Luftbild | Lage auf etwa ±0,5 m |
| Fahrweg und Gehweg aus wassergebundener Decke, Grünstreifen dazwischen | DOP10 vom 07.04.2025, OSM 29423715 | Genaue Kante des Grünstreifens |
| Asphalt und Pflasterrand unten | DOP10, OSM 39700744 und 150799434 | Breite des Pflasterrands |
| Zwei Treppen bei rund 7.326 und 7.558 m | OSM 40152288 und 40152291, Versatz der Mauer im DGM1 | 16 Stufen, Podest, Wange, Handlauf |
| Natursteinmauer | Wikipedia „Rheinpark Golzheim“, Foto derselben Mauer weiter südlich | Steinformat und Farbton |
| Brüstung | DOM1 zeigt über der Krone 0,17/0,44/0,83 m (p10/p50/p90), das 1-m-Raster verschmiert schmale Bauteile | 0,8 m gewählt, nicht eingemessen |

Quellen: Geobasis NRW, DGM1/DOM1 und DOP ([dl-de/zero-2-0](https://www.govdata.de/dl-de/zero-2-0)). © [OpenStreetMap-Mitwirkende](https://www.openstreetmap.org/copyright), ODbL, für [Weg 29423715](https://www.openstreetmap.org/way/29423715), [Robert-Lehr-Ufer](https://www.openstreetmap.org/way/39700744) und die Treppen [40152288](https://www.openstreetmap.org/way/40152288), [40152291](https://www.openstreetmap.org/way/40152291).

## Grenzen

- Die echte Mauer läuft an beiden Enden weiter. Im Spiel geht sie auf 22 m in die vorhandene Böschung über, damit Theodor-Heuss-Brücke und Tonhallenufer unverändert bleiben. Der Gehweg schwenkt dort auf 12 m zurück an den Fahrweg (`outlet`). Dieser Anschluss ist gestaltet, nicht belegt.
- Hafenbecken, Mole und Hausboote vor dem Ufer fehlen. Dort liegt im Spiel weiter flaches Land mit Bäumen.
- Der echte Fahrweg ist etwa 4,7 m breit, die Fahrbahn im Spiel bleibt bei 4 m.
- Bänke und Leuchten auf dem Gehweg sowie einzelne echte Baumstandorte sind nicht nachgebildet. Pflanzen auf Weg, Mauer und unterer Straße entfallen.
- Beim Ersatzgelände ohne DGM1 entfällt der Umbau. Der Schotterbelag bleibt.

## Detailstufen

`detailRange` (85 m) steuert Abdeckplatten und Handläufe, `shadowRange` (39 m) den Schattenwurf, `wallRange` (360 m) Mauer, Wege und Geländeschutz. Eine stärkere Stufe kann diese Werte erhöhen.

## Prüfen

```sh
STROM_ASSETS="$PWD/public" npx vitest run src/golzheim src/terrain
STROM_ASSETS="$PWD/public" npx vitest run tools/clearance/live.test.ts
COURSES=city STATIONS='7262 7322 7450 7556 7755' STATION_TIME=1100 npm run test:rides
```
