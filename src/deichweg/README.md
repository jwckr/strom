# Deichweg Golzheim – Uerdingen

Der Radweg ist auf [den Fernkurs](../long-course/README.md) zugeschnitten. Der Aufbau ist synchron. Er braucht nur die Kursdaten und die Höhenfunktion aus `createLongTerrain`. Texturen entstehen lokal ohne Netz, Canvas oder zusätzliche Dateien.

```ts
import * as geo from '../long-course'
import { createDikeRoad } from '../deichweg'

const road = createDikeRoad(geo, terrain.ground)
scene.add(road.root)
road.update(camera.position.x, camera.position.z, timeSeconds)
// Beim Streckenwechsel
road.dispose()
```

`update` vor jedem Bild mit Weltkoordinaten in Metern aufrufen. Die Zeit beeinflusst den Belag nicht. `dispose` entfernt die Gruppe und gibt Geometrien, Material und Textur frei.

## Querschnitt und Anschlüsse

- Zwischen Golzheim und Lohausen gibt es eine einzige 5,40 m breite Oberfläche entlang `sharedAxis`. Die Fahrlinien liegen im Regelfall bei ±1,40 m. [profile.ts](./profile.ts) vereinigt die unterschiedlichen Abtastungen beider Fahrtrichtungen. Jede Fahrlinie ist eine eigene Kantenfolge auf der Höhe von `route`. Wo die Linien an den Enden auffächern, werden die verbleibenden Randbreiten über 16 m ausgeglichen. In Kurven teilen Zwischenquerschnitte die Kanten, damit der Belag der geglätteten Fahrlinie aus `course.ride` auf 1 cm genau folgt (`LANE_SAG`).
- Die beiden Äste sind bis zu 3,20 m breit. Die letzten rund 12 m des Golzheimer Bogens schließen mit geteilten Querschnitten an, weil sich zwei volle Breiten dort überschneiden würden. An beiden Verzweigungen treffen die Innenkanten in einem Punkt zusammen. Zwischen den auseinanderlaufenden Wegen geht ein gemeinsamer Schotterkeil in zwei Bankette über.
- Über die drei vollständigen `spans` einschließlich Rampen liegt ausschließlich 3,20 m breiter Asphalt mit seitlichem Abschluss bis zur 9 cm tieferen Platte. [Nordbrücken](../nordbruecken/README.md) liefert Tragwerk, Ränder und Geländer. Die Zuordnung nach 3D-Streckenmetern hält die Unterführung der A44 vom Brückenbelag getrennt.
- Die Außenkante fällt über einen Asphaltfalz und Schotter ins Gelände ab. In Golzheim, an der Messe, am Hafen und in Kaiserswerth ist ein niedriger, gefaster Bord modelliert. Die Lage der Einläufe, Markierungen und Reparaturen ist gestalterisch gewählt.

## Material und Budget

[grain.ts](./grain.ts) erzeugt eine deterministische 512²-RGBA8-Karte mit Gesteinskörnung, Verwitterung, Feinkorn und Rissen. [material.ts](./material.ts) kombiniert unterschiedliche Maßstäbe und Richtungen in einem `MeshStandardMaterial` für Three.js r188 / WebGL2. Die feinen Frequenzen schließen alle 32 m periodisch an. Dadurch können ihre Koordinaten nahe der Kamera bleiben. Mipmaps, anisotrope Filterung, pixelbreitenabhängige Linien und mit Entfernung abnehmendes Relief begrenzen Flimmern. Markierungen, Fugen, Einläufe und Bitumenflicken liegen im Material der Oberfläche.

81 Abschnitte von jeweils bis zu rund 400 m teilen ein Material. Ab 160 m Abstand zur Begrenzungskugel werden nur die Seitenprofile vereinfacht. Beide Indexbereiche verwenden dieselben Fahrbahndreiecke und identische Endprofile. Ab 1.250 m Abstand zur Kugel entfällt der Abschnitt. Der Weg empfängt Schatten.

| Messgröße nach der Kurskorrektur   | Ergebnis |
| -------------------------------------------------- | -------: |
| Vertices                                           |  160.182 |
| Geometriepuffer einschließlich beider Detailstufen | 7,87 MiB |
| GPU-Textur einschließlich Mipmaps                  | 1,33 MiB |
| Dreiecke pro Hauptansicht im Mittel                |   11.936 |
| Dreiecke pro Hauptansicht maximal                  |   29.020 |
| Zeichenaufrufe pro Hauptansicht maximal            |       14 |

Die Zählung prüft die Begrenzungskugeln und aktiven Indexbereiche an allen 9.226 Kurspunkten, 1,88 m über der Fahrbahn, 68° vertikal bei 16∶9. Sie umfasst nur den Radweg. Eine Bildratenmessung der vollständigen App steht aus.

## Prüfung

```sh
npm run typecheck
npx vitest run src/deichweg src/long-course src/nordbruecken src/fernrelief --maxWorkers=1
node tools/deichweg/verify.mjs
WIDTH=1600 HEIGHT=1.88 PITCH=6 node tools/deichweg/verify.mjs 0 4640 16785 19605 25610 27807 36882
```

Die Tests rekonstruieren die Fahrfläche aus den Float32-Puffern. Sie prüfen offene Innenkanten, überkreuzte Ränder, Breiten, Brückenintervalle, beide Detailstufen, Speicher und Freigabe. An jedem vollen Streckenmeter einschließlich Rundenschluss muss die Höhenabweichung unter der Fahrlinie kleiner als 0,1 mm und jeweils einen Meter daneben kleiner als 3,5 cm sein.

Die optionale [Sichtprüfung](../../tools/deichweg/verify.mjs) verwendet Headless Chrome und die vorhandenen Geländedaten unter `~/.cache/strom-assets/fernrelief`. Sie schreibt 17 Fahransichten mit 60° vertikal und Tageslicht nach `~/.cache/strom-review/deichweg`. Die Szene enthält Gelände, Nordbrücken und eine einfache Wasserfläche. Zahlen als Argumente wählen einzelne Streckenmeter. `CPU=1` verwendet SwiftShader. Der Test vergleicht außerdem eine ruhende Ansicht pixelgenau und misst den Farbwechsel beim Überschreiten einer 32-m-Grenze um 0,5 mm. Lokal betrug die mittlere Abweichung 0,406 von 255 je Farbkanal bei 1280 × 720.
