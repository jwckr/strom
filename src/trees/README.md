# Vegetation am Rhein

```ts
import { createTrees, type Plant } from './trees'

const plants: Plant[] = [{ x: 4, y: 0, z: -16, height: 15, kind: 'plane' }]
const trees = createTrees(plants)
scene.add(trees.root)
trees.update(camera.position.x, camera.position.z, elapsedSeconds)
```

Die Koordinaten bezeichnen den Stammfuß in Metern, Y zeigt nach oben. Die Höhe
bezeichnet die ungefähre Gesamthöhe inklusive Krone. Die Modelle orientieren
sich an 15 m hohen Platanen, 20 m hohen Pappeln und 2,2 m hohen Büschen.
Platanen sind für ausgewachsene Alleebäume ausgelegt. Der Ansatz der Hauptäste
liegt bei 23,5 % der Höhe und wird bei kleineren Bäumen auf 2,90 m angehoben.

Einmal beim Aufbau im Browser erzeugen. Vor dem ersten Rendern und danach pro
Frame `update` mit der Kameraposition im Koordinatensystem von `root` und der
verstrichenen Zeit in Sekunden aufrufen. Bei Szenenwechsel `trees.dispose()`
aufrufen. Das löst die Gruppe aus der Szene und gibt alle eigenen Ressourcen frei.

Für die Schatten müssen der WebGLRenderer und die gerichtete Sonne Schatten
aktivieren. Der Weg braucht `receiveShadow = true`. Ein enges, mitfahrendes
Schattenvolumen sorgt für erkennbare Lücken im Blätterdach. Boden, Beleuchtung,
Standorte und Kontaktschatten stellt die aufrufende Szene bereit.

## Krone und Licht

Die beiden Platanen haben je fünf versetzt ansetzende Hauptäste, 25 Seitenäste
und 50 verjüngte Gabeltriebe. Alle 250 Blatttriebe haben ein Gegenstück in der
mittleren Stufe. Die Ansätze liegen dort auf den vereinfachten Ästen. In der Nähe
öffnen sich je zwei bis drei kurze Seitentriebe in verschiedenen Richtungen. Aus
der Entfernung ziehen sie sich wieder an den Haupttrieb zurück. Die Blattmasken
passen in die dreieckigen und rautenförmigen Umrisse. Bei sehr flachem Blick in
die Krone können einzelne Flächen weiterhin erkennbar sein.

Die lokale Dichte benachbarter Triebe bestimmt die Umgebungsabschattung (AO).
Ihr räumlicher Verlauf richtet die Normalen zur offenen Seite aus. Dadurch
bleiben helle Spitzen und dunkle Innenräume auch jenseits der Schattenkarte
lesbar. Gegenlicht verwendet die bereits verschattete Sonnenfarbe. Kamera und
Schattenkarte nutzen denselben Wind. Er bewegt die Spitzen in zwei Richtungen
und klingt zwischen 44 und 100 m aus. Die Ansätze bleiben fest.

Die Fernstufe projiziert dieselben Zweige in den Atlas. Über jeder Silhouette
liegen zwei Komponenten der Normalen und die Himmelshelligkeit pro Trieb.
Ein zweiter Texturzugriff auf sichtbaren Fernfragmenten ermöglicht wechselndes
Licht. Die Ansicht bleibt eine Näherung aus zwei Dreiecken ohne innere
Parallaxe. Damit bleibt die Erkennung der Bäume für die Wasserspiegelung
erhalten. `nordgruen` verwendet dieselben Modell- und Materialfunktionen
einschließlich des Wachsens am Ende der Sichtweite.

## Aufwand

Ein gemeinsamer Canvas-Atlas mit 1536 × 1536 Pixeln belegt als RGBA8 inklusive
Mipmaps etwa 12 MiB auf der GPU. Die Erstellung ist synchron und gehört in die
Ladephase. Linux und macOS benötigen keine zusätzlichen Dateien. Das Lambert-
und das Tiefenmaterial verwenden die Shader-Includes von Three.js r188.

| Stufe | Bäume | Büsche | Instanzen gesamt | Dreiecke Platane / Pappel / Busch |
| --- | ---: | ---: | ---: | ---: |
| Nah mit Schatten | bis 67 m | bis 26,8 m | 12 | 2.104 / 1.662 / 744 |
| Mittel | bis 175 m | bis 70 m | 80 | 606 / 546 / 324 |
| Fern | bis 1.450 m | bis 580 m | nach Bestand | 2 / 2 / 2 |

Die Tabelle nennt die maximale sichtbare Entfernung. Bei hoher Dichte rücken
die Übergänge näher. [transitions.ts](transitions.ts) wählt die Instanzen nach
einem Meter Bewegung neu. Dazwischen berechnet es für jedes Bild aus den
Pflanzen an der Grenze die aktuelle Reichweite. Die Instanzpuffer bleiben
bis zu einer Änderung der Belegung erhalten.

[progression.ts](progression.ts) ordnet beim Aufbau jedem Eckpunkt des Nahmodells
ein Ziel am mittleren Modell zu. Position, Beleuchtung, Wind und Blattmaske
erreichen zusammen die Zielform. Erst dann wechselt das Netz. Zur fernen
Silhouette öffnet sich die Krone büschelweise. [coverage.ts](coverage.ts) zieht
dafür eine einen Pixel breite Kante durch ein Rauschen, das fest am Baum sitzt.
Büsche bekommen entsprechend ihrer kürzeren Sichtweite weniger, dafür größere
Büschel. Sonst bestünden sie im Wechsel überwiegend aus Kanten.
Eine gleichmäßige Teildeckung setzen manche Grafikkarten als festes Punktraster
um. Am Ende der Sichtweite wachsen die Bäume deshalb vom Stammfuß aus auf, statt
durchscheinend zu werden. [Der Deckungstest](coverage.test.ts) führt diesen
Shaderteil auf der CPU aus. [Die Projektionsprüfung](lodProjection.test.ts)
misst neben Dichte und Deckung auch die Fläche der vom Umriss angeschnittenen
Blätter. [Der Bewegungstest](../../tools/rides/README.md) prüft den Wechsel am
Hafenkran im fertigen Bild.

Die beiden Platanenformen, Pappel und Busch benötigen höchstens zwölf
Drawcalls im Hauptpass und vier weitere für eine Schattenkarte. Für 5.000
Pflanzen einschließlich aller Überlappungen und eines Sonnenschattens sind
das maximal 108.976 Dreiecke (12 × 2.104 × 2 + 80 × 606 + 5.000 × 2).

## Vergleich mit 63a1b92

Die Testallee enthält 411 Pflanzen auf rund einem Kilometer. Die Messung
umfasst Boden, Weg, prozeduralen Himmel und eine 2048²-PCF-Schattenkarte.
Chrome lief unter Linux über ANGLE/Vulkan
bei 1600 × 900 Pixeln mit MSAA. Für die Bildzeit wurden nach drei
Aufwärmbildern 15 Frames bei stehendem Blick und laufendem Wind gerendert.
Das synchrone Auslesen eines Pixels ist in der Zeit enthalten. Der Test
liefert keine Aussage zur Bildrate auf einem M1.

| Messwert | 63a1b92 | Baumlicht |
| --- | ---: | ---: |
| Aufbau der Vegetation, ein Durchlauf | 139,4 ms | 203,8 ms |
| Bildzeit der Testallee, Median | 48,1 ms | 51,0 ms |
| Drawcalls Testallee | 18 | 18 |
| Dreiecke Testallee | 86.618 | 86.178 |
| Dreiecke Blick aus 80 m | 18.598 | 20.484 |
| Unbeschnittene Blattfläche je 15-m-Platane nah | 1.102–1.157 m² | 950–954 m² |
| Unbeschnittene Blattfläche je 15-m-Platane mittel | 1.059–1.097 m² | 793–799 m² |

Die Flächen sind Summen der Dreiecksflächen vor dem Alpha-Test. Sie
beschreiben den möglichen Rasteraufwand, keine gemessenen Pixelüberdeckungen.
In der mittleren Stufe steigt die Dreieckszahl pro Platane von 540 auf 606.
Das ermöglicht gefaltete Zweige und erhält die Ansatzpunkte der Seitenäste.

## Prüfung und Bilder

```sh
npx vitest run src/trees src/nordgruen src/flusslicht --maxWorkers=1
BASELINE=1 BENCH=1 node src/trees/review.mjs before
BENCH=1 node src/trees/review.mjs after
BASELINE=1 ROUTE=1 node src/trees/review.mjs route-before
ROUTE=1 node src/trees/review.mjs route-after
```

Der Bildtest bündelt die Szenen im Speicher und startet Chrome über Playwright.
`BASELINE=1` liest die fünf Vegetationsmodule aus dem lokalen Git-Commit
`63a1b92`. Die Kameras und alle anderen Module bleiben identisch. PNGs und
Messwerte liegen unter `~/.cache/strom-review/baumlicht/` im jeweils angegebenen
Unterordner. Die Testkamera steht 1,57 m über Boden. 4, 25 und 80 m bezeichnen
die horizontale Entfernung zum ersten Stamm. Dazu kommen der Blick in die
Krone, Gegenrichtung, Detailansichten bei 80 und 214 m und beide Renderer
auf der langen Geraden. Der Windtest vergleicht den grünen Farbkanal bei
gleicher Zeit und nach einer halben Sekunde. Die Rheinrunde zeigt die
Fahrperspektive bei 842, 4.760 und 7.550 m mit Ersatzgelände ohne Asset-Cache.
