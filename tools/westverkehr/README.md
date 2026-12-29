# Fahrzeuge in Eichkamp und an der Heerstraße

[Verkehr](../../src/eichkamp/traffic.ts) behält die drei Parkgruppen und die drei Gruppen für den fließenden Verkehr. Alle Fahrzeuge verwenden zusammen zwei Lambert-Materialien mit Instanzfarben. Die Reflexe auf Lack und Glas hängen von Blickrichtung und Flächennormale ab. Die Leuchten strahlen in der Dämmerung nur bei fahrenden Fahrzeugen. Die Modelle enthalten keine externen Texturen, Markenzeichen oder Schriftzüge.

## Bodenkontakt

Die Höhe aus dem Gelände weicht zwischen den Stützpunkten vom gezeichneten Straßenbelag ab. [Die Radaufhängung](../../src/eichkamp/tyreContact.ts) indiziert deshalb die im Straßenraum vorhandenen Dreiecke entlang der Spuren und Buchten. Sie liest nur den Bereich vor den Markierungen und Baumscheiben. Bei übereinanderliegenden Flächen entscheidet die Höhe der jeweiligen Straße. Der bisherige Höhenabgriff entscheidet weiterhin, welche Parkplätze belegt und welche Spuren befahrbar sind.

Die vier Reifen folgen einzeln dem Belag. Die Aufhängung gleicht 69 % der Querneigung bis zu einem Federweg von 56 mm je Seite aus. Dazu kommt der Höhenrest des jeweiligen Rades gegenüber der gemittelten Ebene. Die Längsneigung bleibt erhalten. Ein gemeinsamer instanzierter Schatten mit weichem Rand liegt auf der Ebene der vier Aufstandspunkte und reicht bis 65 m.

## Geometrie und Aufwand

[Die Karosserien](../../src/eichkamp/coachwork.ts) verwenden lokale Koordinaten in Metern mit der Fahrzeugfront in Richtung −Z. Jede Instanzgruppe wechselt zur Detailstufe, sobald ein Fahrzeug dieser Gruppe näher als 32 m ist. Dadurch bleiben alle sichtbaren Fahrzeuge derselben Gruppe in einem Zeichenaufruf. Für die Schattenkarte schaltet der Renderer auf eine Hülle mit 44 Dreiecken pro Fahrzeug um. Der Kontaktschatten benötigt höchstens einen weiteren Zeichenaufruf im Hauptbild.

## Prüfung

Mit dem vollständigen Datenpaket in `STROM_ASSETS` die folgenden Prüfungen ausführen. Ohne die Variable verwendet der Fahrzeugtest das Basismodell.

```sh
npm run typecheck
npx vitest run src/eichkamp tools/westverkehr --maxWorkers=1 --maxConcurrency=1
STROM_FALLBACK=1 npx vitest run tools/encounters tools/clearance/live.test.ts -t Havelrunde --maxWorkers=1 --maxConcurrency=1
```

Der [Fahrzeugtest](traffic.test.ts) ermittelt die tiefsten Punkte der Reifen aus beiden Indexbereichen des Modells. Er berücksichtigt die vier Federwege aus dem Instanzpuffer und misst per Raycaster gegen das Straßennetz. Mit DGM1 lagen die 1.248 Messpunkte von 98 parkenden Autos und 214 Fahrpositionen zwischen 4,1 und 7,3 mm im Belag. Die beiden Kombis vor der Kamera bei 17.333 m haben höchstens 3 % Querneigung.

Für den Bildvergleich mit [tools/rides](../rides/README.md) dienen diese Stationen bei `LIGHT=day` und `LIGHT=dusk`. Die Standbilduhr legt auch bei der Begegnung in der Jafféstraße die Fahrzeugposition fest.

```sh
export COURSES=havel CAMERA=chase WIDTH=1536 HEIGHT=864 DPR=1 QUALITY=high
export STATIONS='17333 17342 17345 17347 17426 19063 19123 19275 19680 19862 20872 21093 21109 21939 21992'
LIGHT=day node tools/rides/run.mjs
LIGHT=dusk node tools/rides/run.mjs
```

Alle 30 Bildpaare gegenüber `65e7600` liefen in Chrome über ANGLE Vulkan. Je Gesamtbild kamen null bis ein Zeichenaufruf hinzu. Die Dreieckszahl änderte sich um −1,07 % bis +1,86 %. Bei 17.333 m am Tag waren es 163 statt 162 Aufrufe und 458.666 statt 454.842 Dreiecke. Diese Standbilder messen keine Bildrate.
