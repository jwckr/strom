# Düsseldorfer Brückenfamilie

```ts
import { bridgeRailMask, createBridges } from './bridges'

const options = { route, bridges } // auch { route: northRoute, bridges }
const rails = bridgeRailMask(options)
const crossings = createBridges(options)
scene.add(crossings.root)
crossings.setDusk(light === 'dusk') // auch bei jedem Lichtwechsel
crossings.update(camera.position.x, camera.position.z, timeSeconds)
// Beim Streckenwechsel
scene.remove(crossings.root)
crossings.dispose()
```

Die Straßenachsen laufen von West nach Ost. Alle Koordinaten und Abmessungen sind in Metern bei Wasserhöhe null. Die Radstrecke wird als geschlossene Punktfolge in Fahrtrichtung erwartet. Bei einem Wechsel auf die Nordschleife Maske und Modell neu erzeugen.

- **Überall** den Radwegbelag mit weißer Linie und Bordstein bis ±2 m durchziehen.
- **Bei `rails[i] === 1`** liefert dieses Modul für das ganze Segment `route[i] → route[(i+1) % route.length]` die Tragplatte 18 cm unter der Oberfläche, das äußere Stabgeländer rechts und die niedrige Trennung zum Verkehr links, jeweils 2,62 m von der Kursmitte. Hier keine zusätzlichen Rampen, Pfeiler oder Geländer bauen.
- **Bei `rails[i] === 0`** übernimmt der Streckenbau. Auch unter den Brücken bleiben die Wege in seiner Zuständigkeit. Rampen an den gemeinsamen Endpunkten anschließen.

Die Zuordnung benutzt Richtung, Abstand, Höhenlage und die Anzahl der einzelnen Pylonstiele. Sie braucht keine Kursimporte oder festen Indizes. Bei den Streckendaten aus `dd0eb45` ergeben sich die folgenden Segmente, jeweils einschließlich beider Grenzen.

| Strecke | Rheinknie | Nordbrücke |
| --- | --- | --- |
| Grundrunde | 634–819 | 1433–1652 |
| Nordschleife | 634–819 | 2435–2671 |

An der Rheinkniebrücke und an der Nordbrücke endet das äußere Brückengeländer dort, wo die Rampe das Deck verlässt. Das Modul schließt diese Ecken mit einem kurzen Stabgeländer an der Kante der Kragplatte und verbindet beide Rampengeländer aus [road.ts](../world/road.ts) (2,15 m neben der Kursmitte) mit den eigenen bei 2,62 m. Auf beiden Runden liegen die Ecken bei 2.536 und 3.280 m, dazu auf der Rheinrunde bei 5.733 und 6.613 m und auf der Löricker Runde bei 10.690 m. Deren Auffahrt trifft bei 9.741 m auf das westliche Widerlager. Dort gibt es keine offene Ecke, die Rampengeländer enden aber ebenfalls an Pfosten. Ändern sich dort Lage oder Höhe der Rampengeländer, `ramp` in [deck.ts](./deck.ts) anpassen.

Die [blaue Stunde](../../tools/brueckenlicht/README.md) ist anfangs ausgeschaltet. `crossings.lampPositions` enthält die Mittelpunkte der Straßenleuchten in Weltmetern für den Radwegbelag.

## Referenzen und Anpassungen

- Die [Stadt Düsseldorf](https://www.duesseldorf.de/amt-fuer-bruecken-tunnel-und-stadtbahnbau/bruecken) beschreibt die drei Bauwerke und die unterschiedlichen Pylonanordnungen. Die [Architektenkammer NRW](https://www.aknw.de/aktuelles/news/details/news/revisited-50-jahre-rheinkniebruecke) beschreibt den gemeinsamen hellen Gesimsstreifen.
- [Rheinkniebrücke](https://www.karl-gotsch.de/Monatsbruecken/2009Aug.htm) mit außen stehenden T-Profilen, 114,1 m ab Fundament, 3,40 m hohen Hauptträgern, Stromfeld mit 64 m Seilabstand und westlicher Rückverankerung im Abstand von 48,75 m. Für die Hängelampen und die Aufteilung der Seilenden dienten [Aufnahmen von Grassl](https://www.grassl-ing.de/projekt/rheinbruecke_kniebruecke_duesseldorf_591.html) als Referenz.
- [Oberkasseler Brücke](https://www.karl-gotsch.de/Monatsbruecken/2014Okt.htm) mit einem trapezförmigen Kasten von 3,20 m Höhe und 21,20 m oberer Breite. Die Anker sitzen im Abstand von 51,55 m in der Mittelachse zwischen zwei Stadtbahngleisen. [Grassl](https://www.grassl-ing.de/projekt/rheinbruecke_oberkassel_duesseldorf_13.html) nennt 95,8 m Höhe über der Fahrbahn. Im Modell liegt dort der obere Seilanschluss, der Schaft endet bei rund 100 m.
- [Theodor-Heuss-Brücke](https://www.karl-gotsch.de/Monatsbruecken/2009Feb.htm) mit 36 m Seilabstand und vier verjüngten Stielen auf Strompfeilern. [Rheinische Industriekultur](https://www.rheinische-industriekultur.com/seiten/objekte/orte/duesseldorf/objekte/theodor-heuss-bruecke.html) beschreibt die dunkle Beschichtung, die beiden Längskästen und die Vorlandbrücken. Die Spitze liegt in der Simulation ca. 40 m über Fahrbahn.
- Höhenabgleich mit dem [DOM1 von Geobasis NRW](https://www.opengeodata.nrw.de/produkte/geobasis/hm/dom1_tiff/dgm1_tiff/), Aufnahmejahr 2022, [Datenlizenz Deutschland – Zero – Version 2.0](https://www.govdata.de/dl-de/zero-2-0). Bei den beiden schmalen Rheinknie-Stielen trifft das Meterraster die Spitze nicht zuverlässig.
- Trennung und Abfahrt an der Nordbrücke nach dem [Orthophoto von Geobasis NRW](https://www.wms.nrw.de/geobasis/wms_nw_dop?SERVICE=WMS&REQUEST=GetCapabilities) (Layer `nw_dop_rgb`). Die Kante zwischen Fahrbahn und Radweg wirft einen rund 0,2 bis 0,3 m breiten Schatten, die rund 11 m hohe Brücke einen von etwa 11 bis 12 m. Das spricht für eine niedrige Trennung wie im Modell. Die [Aufnahme der Golzheimer Rampen](https://commons.wikimedia.org/wiki/File:Fahrradauffahrten_zur_Theodor-Heuss-Br%C3%BCcke_in_D%C3%BCsseldorf_-_panoramio.jpg) zeigt Geländer mit senkrechten Stäben. Die tatsächliche Abfahrt ist eine [enge Wendel](https://www.openstreetmap.org/way/9703428) unmittelbar neben der Brücke. Der Kurs ersetzt sie bewusst durch einen [weiten Bogen](../course/README.md#grenzen-und-prüfung).

Der vier Meter breite Simulationsweg erfordert verbreiterte Konsolen, leicht versetzte Stiele und Seilanker auf der Fahrerseite und teils schmalere Straßenfahrstreifen. Die unteren Wege haben Vorrang bei der Positionierung der Pfeiler. Rampenverzweigungen des Autoverkehrs und der innere Aufbau geschlossener Kästen sind vereinfacht. Die Modelle benötigen keine externen Dateien oder Texturen.

## Rendering und Prüfung

`update` vor dem ersten Frame und dann einmal pro Bild mit den Weltkoordinaten der Kamera und der Simulationszeit in Sekunden aufrufen. Das Tragwerk bleibt in der Ferne sichtbar. Straßenmöbel und Licht sind in 144-m-Abschnitten gebündelt. Die einzelnen Füllstäbe, Fugen, Querträger, Schwellen und Konsolen liegen in 24-m-Abschnitten mit kürzerer Sichtweite. Die Hauptoberflächen verwenden ein gemeinsames Material mit separaten Rauheits- und Metallwerten. Die verblendeten Strompfeiler teilen einen zweiten Materialdurchlauf. Alle Texturen entstehen beim Aufbau im Arbeitsspeicher.

Zwei instanzierte Fahrzeugformen bewegen sich auf den jeweiligen Richtungsfahrbahnen. Die zweigliedrige rot-elfenbeinfarbene Stadtbahn auf der Oberkasseler Brücke hat Drehgestelle und einen Scherenstromabnehmer. Referenz ist ein [Foto eines B80D auf der Oberkasseler Brücke](https://www.bahnbilder.de/1200/die-duewag-b80d-duesseldorfer-rheinbahn-1233520.jpg). Es gibt keine Kopplung an einen realen Fahrplan. Der Verkehr ist auf die Brückenachsen begrenzt und endet an deren Endpunkten.

`npx vitest run src/bridges --maxWorkers=1` prüft mit synthetischen Testdaten die Richtungs- und Höhenauswahl, freie Unterführung, Plattenlage, Sichtweiten, Entsorgung, Fahrspuren und zeitabhängige Stadtbahnposition. Der [Test der Rampenecken](./corners.test.ts) nutzt die echten Kurse und misst durchgehenden Handlauf, Öffnungen unter 15 cm und eine freie Fahrbahn.

Zusätzlicher lokaler Abgleich mit den beiden Kursvarianten aus `dd0eb45` und Three.js 0.188.0, jeweils an allen Kurspunkten. Die Kamera befindet sich 2 m über dem Weg und blickt 20 m nach vorn, mit 70° vertikalem Blickwinkel und 16:9-Seitenverhältnis. Die orthogonale Schattenkamera hat 40 m halbe Breite und Höhe. Für die Zählung wurden beide Sichtvolumen gegen die Mesh-Begrenzungskugeln geprüft und die sichtbaren Instanzen mitgezählt. Es handelt sich um den Anteil des Brückenmoduls bei einer Fahrt mit ca. 30 km/h. Andere Blickwinkel und Zeitpunkte führen zu anderen Werten.

| Variante | max. Dreiecke Hauptkamera | max. Dreiecke inkl. Schatten | max. Drawcalls inkl. Schatten |
| --- | ---: | ---: | ---: |
| Grundrunde | 39.370 | 69.420 | 23 |
| Nordschleife | 39.498 | 69.548 | 23 |

Die statischen Dreiecke wurden gegen den Korridor von ±2,40 m und 3,60 m lichter Höhe entlang jedes Kurssegments geprüft, einschließlich Auf- und Abfahrten und Unterführungen. Der Probelauf und die Fahreransichten enthalten eine vereinfachte Ersatzfahrbahn. Die Gestaltung des tatsächlichen Radwegs, die anschließenden Rampen und das Terrain liegen außerhalb dieses Moduls.
