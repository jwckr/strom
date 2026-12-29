# Flusslicht

Das Rheinwasser verwendet Three.js r188, WebGL2 und die Perspektivkamera der Fahrt. Für Linux und macOS sind weder ein Bake noch zusätzliche Assets nötig.

```ts
const water = createWater(sky.direction)
scene.add(water.root)
water.update(timeSeconds, quality === 'high' ? 1 : quality === 'eco' ? 5 : 3)
// Beim Abbau der Welt
water.dispose()
```

Der normierte Sonnenvektor bleibt mit dem Himmel verbunden. Die Zeit ist dieselbe absolute Simulationszeit wie bei `riverlife`. Die Ebene reicht von −18.432 bis +10.240 m in x und von −28.672 bis +8.192 m in z. Damit bleibt am Punkt (−12.000, −21.000) mehr als die Sichtweite von 4.250 m übrig. Alle Scheitel bleiben exakt bei y = 0. Das Wasser schreibt Tiefe nach dem undurchsichtigen Gelände. Das transparente Kielwasser folgt im transparenten Durchgang.

## Weitere Strecken

Für die Stadtrunde und Lörick kommen die Ufer aus `src/course`. Für abweichende Flussläufe kann der Renderer vor der ersten Aufnahme einmal die Ufer der jeweiligen Strecke hinterlegen.

```ts
scene.userData.riverBanks = { eastBank, westBank, basins }
```

Die Ufer sind offene Linien aus Punkten mit `x` und `z` in Metern. Das optionale `basins` ist ein Array geschlossener Hafenpolygone ohne doppelten Endpunkt. Eine neue Objektreferenz löst beim nächsten Spiegelbild einen Neubau der vereinfachten Ufer aus. Diese Linien bestimmen ausschließlich die gespiegelte Uferkante. Der tatsächliche Umriss des Wassers ergibt sich weiterhin aus dem Gelände.

### Hafeneinfahrt

Die Uferlinie der Stadtrunde läuft gerade über die offene Düsseldorfer Hafeneinfahrt. Im Spiegelbild stand dort eine 4,8 m hohe Wand auf dem Wasser, ebenso vor der flachen Lausward. Steht die Gruppe `Hafenmund` in der Szene, ändert `silhouettes.ts` das Ostufer:

- Zwischen dem letzten Kai (x = −791) und der Mole entfällt die Linie.
- Rund um die Mole, am Strand westlich davon und an der Speditionstraße spiegelt sich das vorhandene Netz aus [`src/hafenmund`](../hafenmund/README.md) mit seinen eigenen Eckpunkten, ohne Dreiecke unter Wasser. Die Buhne bei x = −1085 und ihre Bake gehören zu diesem Netz. Weitere undurchsichtige Netze mit Index und Eckpunktfarben in dieser Gruppe kommen ohne Änderung hinzu. Jedes kostet einen Zeichenaufruf.
- Von x = −1396 stromauf bis x = −1589 ist die Linie wieder da, aber nur 1,2 m hoch. Dahinter steht der Deich der Lausward mit 16 Punkten aus dem DGM1 (Geobasis NRW, [dl-de/zero-2-0](https://www.govdata.de/dl-de/zero-2-0)).

Ohne vermessenes Gelände und auf anderen Kursen bleibt alles wie zuvor. Farben, Dunst und Dämmerung kommen aus demselben Material wie bei den übrigen Ufern. Schiffe werden an der Einfahrt nicht mehr von der Wand verdeckt.

Es gibt keinen weiteren Renderpass. Das Netz kostet höchstens einen Zeichenaufruf und 3.626 Dreiecke je Aufnahme. Es ist die nahe Detailstufe: `lowShoreRange` blendet es ab 900 m Abstand zu seiner Hüllkugel aus, dort ist das flache Ufer bei 512 × 288 weniger als einen halben Bildpunkt hoch. Eine spätere Stufe „Ultra“ kann den Wert erhöhen.

[harbour.test.ts](../../tools/flusslicht/harbour.test.ts) verfolgt auf der CPU den gespiegelten Strahl jedes Wasserpixels (320 × 180, Verfolgerkamera) und vergleicht ihn mit dem Gelände bis 300 m hinter dem ersten Ufer:

| Kilometer | 1,060 | 1,200 | 1,255 | 1,330 | 1,380 | 1,405 | 1,433 | 1,475 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Ufer, wo keines ist | 43 → 3 | 57 → 37 | 65 → 37 | 83 → 23 | 210 → 38 | 141 → 69 | 0 → 45 | 0 → 11 |
| fehlendes Ufer | 48 → 22 | 39 → 35 | 46 → 37 | 132 → 81 | 214 → 113 | 273 → 121 | 391 → 152 | 367 → 277 |

Der Test rechnet ohne Wellen, Bäume, Gebäude und Schiffe. Verglichen wird mit dem nackten Gelände. Der bis zu 1,2 m hohe Steinsaum zählt deshalb als „Ufer, wo keines ist“, vor allem bei 1,405 und 1,433. Es fehlen weiterhin die Kaimauern im Hafenbecken und das Gelände auf der Hafenseite vor dem Deich.

Ein zweiter Test geht die weggelassene Uferlinie in Schritten von höchstens 1 m ab. Jeder Punkt muss im Grundriss höchstens 0,25 m neben der sichtbaren Netzfläche liegen oder über offenem Wasser (Gelände unter −1 m). Gemessen wird zur Fläche, weil die Stationen am Weststrand 12 m auseinanderstehen und die Eckpunkte deshalb bis zu 6 m entfernt sind. Gegenproben entfernen einzelne Abschnitte von 3 bis 12 m und das ganze Netz.

## Oberfläche und Spiegelung

- `spectrum.ts` erzeugt einmalig zwei periodische Neigungsfelder in einer gemeinsamen 256²-RGBA8-Textur. Ganzzahlige Wellenvektoren halten den Übergang am Kachelrand stetig. Die vier Skalen in `surface.ts` haben unterschiedliche Laufrichtungen und Phasengeschwindigkeiten. Die kurzen Wellen werden durch die langen versetzt. Mipmaps und begrenzte anisotrope Filterung reduzieren das Flimmern in flachen Blickwinkeln.
- Der Shader kombiniert grünblaues Streulicht im Wasser mit einem analytischen Himmel, Fresnel-Reflexion und einem GGX-Sonnenreflex. Sonnenhöhe, Blickrichtung und vorhandene Nahschatten beeinflussen die Helligkeit. Die nächste sichtbare `Fahrwasser`-Fläche liefert Ausrichtung und Schiffslänge für zusätzliche Querwellen. Die Schaumgeometrie gehört weiterhin `riverlife`.
- `silhouettes.ts` rendert eine eigene Szene mit vereinfachten Ufern, Brückentragwerken, Baumkarten, Schiffen, Fassaden und Landmarken. Sie nutzt vorhandene Vertexdaten und reduziert die Indizes nach Dreiecksfläche. Die Hauptszene bleibt unangetastet. Es gibt keine zweite Schattenberechnung und keine zweite Darstellung von Gelände, Fahrer oder Straßenausstattung.
- `reflection.ts` speichert Farbe und Tiefe der letzten Aufnahme. Beim Weiterfahren korrigiert die reziproke Tiefe den Versatz des gespiegelten Auges. Kameradrehungen verwenden die alte Projektion. Die Distanz zwischen Oberfläche und gespiegeltem Objekt dämpft die Wellenverzerrung an der Wasserlinie. Kamerasprünge, geändertes Sichtfeld, Lichtwechsel, Qualitätswechsel und Zeitsprünge zurück erzwingen eine frische Aufnahme.
- `visibility.ts` prüft gelegentlich mit einer asynchronen WebGL2-Abfrage am regulären Wasser-Draw, ob überhaupt Pixel durch den Tiefentest kommen. Bei verdecktem Wasser ruhen die regulären Aufnahmen. Auf ein ausstehendes Ergebnis wartet der Renderer nie.

| Stufe | Spiegelbild bei 16∶9 | Mindestabstand regulärer Aufnahmen |
| --- | ---: | ---: |
| Hoch | 640 × 360 | 1 Frame |
| Automatisch | 512 × 288 | 3 Frames |
| Eco | 352 × 198 | 5 Frames |

Bei unveränderter Kamera und laufender Simulation erfolgt die Aktualisierung für fahrende Schiffe frühestens nach 80 ms. Bei stehendem Bild und pausierter Zeit bleibt die Aufnahme gültig, bis eine Quelle über `reflectionRevision` eine geänderte Helligkeit meldet, etwa der aufblendende Lichtzeitpegel. Die Normalen werden in jedem sichtbaren Bild aus der aktuellen Zeit berechnet.

### Baumkronen im Wasser

Die Sichtweite gilt ab der Fahrerposition. Rhein und Krefeld haben verschiedene Grenzen trotz gemeinsamem Atlas. Im Grunewald erhält jede Pflanze ihre eigene Grenze. Der Spiegel übernimmt die laufenden Werte der Baumaterialien und lässt jede Krone mit demselben GLSL-Abschnitt `treeGrowth` vom Stammfuß aus wachsen.

Beim Wechsel der Detailstufe bleibt die Fernkarte derselben Baumform im Spiegel. Aus den gedrehten Instanzmatrizen der räumlichen Bäume liefert die Länge der ersten Basisachse die Kronenbreite. Während der Überlappung wählt der Shader über die aktuellen Entfernungsgrenzen genau eine der Karten aus. Einzelne Zweige und deren Bewegung bildet diese Näherung weiterhin nicht ab.

`treeCards.ts` bündelt die Matrizen der drei Stufen je Baumform. Nur bei Änderungen kopiert es ganze Abschnitte der Instanzpuffer. Der zusätzliche Puffer braucht pro Platz 64 Byte auf CPU und GPU und wächst auf die nächste Zweierpotenz. Erst wenn eine Baumform ausschließlich in den näheren Stufen vorkommt, kostet sie einen zusätzlichen Zeichenaufruf. Für den Aufwand wurden ab 15.950 m an der Havel und 5.819 m auf der Großen Schleife je 150 aufeinanderfolgende Bilder nach 36 Bildern Vorlauf gemessen. In diesen Abschnitten änderte sich die Projektion und damit wurde in jedem Bild der Spiegel aktualisiert.

| Abschnitt | Zeichenaufrufe im Spiegel vorher / nachher | zusätzliche Dreiecke je Aufnahme | Median je Gesamtbild vorher / nachher |
| --- | ---: | ---: | ---: |
| Havel | 8 / 8 | 302–312 | 21 / 21 ms |
| Flughafenbrücke | 5 / 5 | 18–26 | 11 / 10 ms |

Die Zeiten schließen das synchrone Auslesen eines einzelnen Pixels ein. Sie schwanken mit der Systemlast und erlauben keine Aussage zur Bildrate auf dem M1.

#### Vergleich mit der Verfolgerkamera

Mit `renderStudio` aus `tools/rides/render-studio.mjs`, lokalem Datenpaket, 1.600 × 900 und DPR 1 je Strecke eine frische Welt mit `createWorld` und dem Standardprofil laden. Kamera `chase`, Qualität `auto`, Licht `day`. Mit identischer Bildfolge ab `i = 0` den fertigen Canvas unmittelbar nach jedem Aufruf auslesen. Auch die dazwischenliegenden Bilder rechnen, damit die Puffer und Wellen übereinstimmen.

```js
const now = 2000 + i * 1000 / 60
world.draw(now, {
  distanceM: start + i / 6, worldSeconds: 227 + now / 1000,
  speedMps: 10, cadenceRpm: 82, effort: 0.47, moving: true,
}, 'ride', 0, true)
```

- `havel` ab 15.962 m, Bilder 22 bis 25. Im Wasser links zwischen den Stämmen tauchte bei Bild 24 eine grüne Fläche auf. In einem 7 × 7 Pixel großen Ausschnitt ab (97, 460) sank der Mittelwert im Ausgangsstand (`49a6de2`) zwischen Bild 23 und 24 von 114,7 auf 94,5. Mit Wachstum änderte er sich von 112,4 auf 109,5.
- `long` ab 5.819 m, Bilder 114, 117, 120 und 123. Hinter dem rechten Geländer verschwand bei Bild 120 eine Spiegelung, als die Pappel bei (−4639, −5536) ihren Fernpuffer verließ. Mit den Karten der mittleren Stufe bleiben die grünen Streifen sichtbar. Gegenüber dem Stand mit Wachstum allein (`bbe2740`) unterscheiden sich bei Bild 120 im fertigen Bild 12.940 Pixel um mindestens vier Stufen.

Gemessen mit Chrome 159 und Vulkan auf einer NVIDIA-Karte. Die Helligkeitswerte gewichten R, G und B der ausgegebenen 8-Bit-Werte mit 0,2126, 0,7152 und 0,0722. Die Zahlen beschreiben lokale Bildunterschiede. Der Spiegelpuffer (512 × 288) enthält auch Bereiche, die das Gelände und die Geländer im Endbild verdecken.

## Prüfung

```sh
npm test -- src/flusslicht --maxWorkers=1
STROM_ASSETS="$HOME/.cache/strom-assets" npm test -- tools/flusslicht --maxWorkers=1 --silent=false
node tools/flusslicht/verify.mjs
CPU=1 RATE=5 WIDTH=800 node tools/flusslicht/verify.mjs sunset high river
WIDTH=960 node tools/flusslicht/verify.mjs clip
```

Das Prüfprogramm bündelt die Testszene mit Vite im Speicher und startet Chrome über Playwright. Es nutzt die Projektmodelle, den Ersatzboden und lokal vorhandene Materialien. Es öffnet keinen Server. Ausgaben liegen unter `~/.cache/strom-review/flusslicht/`, mit SwiftShader unter `cpu/`. `motion` prüft pausierte und bewegte Pixel, Intervallwechsel bei 9 m/s und Verdeckung. `clip` schreibt 90 Bilder bei 30 simulierten Bildern pro Sekunde.

In der Testansicht `sunset` sank der Aufwand einer Aufnahme von 90 Zeichenaufrufen und 282.462 Dreiecken auf 18 und 46.667. In `quay` sank er von 83 und 291.400 auf 18 und 45.546. Gezählt wurde nur der zusätzliche Spiegelpass. Das sind Szenenzähler, keine Bildratenmessung auf einem M1.

Die Spiegelung ist eine Näherung. Kleine Ausstattungsdetails und einzelne HDR-Wolken fehlen. Die Neigungen bilden eine vorherrschende Strömung und Wind ab. Sie simulieren keine örtliche Hydrodynamik. Neu hinzukommende Modelltypen benötigen gegebenenfalls eine Zuordnung in `silhouettes.ts`.
