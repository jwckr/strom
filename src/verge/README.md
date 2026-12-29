# Wiesensäume am Rhein

```ts
import * as geography from '../long-course'
import { createVerge } from '../verge'

const verge = createVerge(geography, terrain.ground, exclusions)
scene.add(verge.root)
verge.update(camera.position.x, camera.position.z, elapsedSeconds) // vor jedem Bild
verge.dispose() // beim Kurswechsel
```

Der Aufbau ist synchron und benötigt keine zusätzlichen Dateien in `public`.
Für die Nordtour das ganze Kursmodul mit `sharedAxis`, `spans`, Ufern,
Hafenbecken und Brücken übergeben. Für die Stadtrunden passt
`circuits.city.geography` bzw. `circuits.north.geography`.
`terrain.ground(x, z)` gibt Meter über dem simulierten Wasserspiegel zurück.
Wie bei [Nordgrün](../nordgruen/README.md) gelten die Sperrkreise
`{ x, z, radius }` beim Aufbau mit 3 m Zuschlag. Die Vegetation ist in
Weltkoordinaten angelegt. Auch die Fahrerposition eignet sich für `update`.

## Verteilung und Grenzen

[meadows.csv](./meadows.csv) beschreibt geeignete Wiesenstreifen auf rund
21,2 km der großen Runde, 1,84 km der Stadtrunde und 5,65 km der
Lörick-Schleife. Die Längen zählen Abschnitte mit mindestens einer geeigneten
Seite in Fahrtrichtung. Auf dem gemeinsamen Weg in Golzheim bepflanzt
jede Richtung nur ihre Außenseite. Die Brücken mit Rampen, Messe und Arena,
der Industriehafen sowie Mauern und Fährzufahrt in Kaiserswerth bleiben frei.

Die Prüfung bei der Datenerzeugung erfasst ganze Vierecke von rund 4 × 0,5 m.
An der Einmündung bei 23.635 m verkürzt der Generator sie auf 0,5 m.
In Bockum und Wittlaer schützt er die geglättete Fahrbahn einmal an ihrem
tatsächlichen Verlauf. Die separaten Fußwege und Zufahrten bleiben ausgespart.
Die Nordtour hält 1,65 m Abstand zur geschlossenen Fahrlinie und 2,7 m zur
offenen gemeinsamen Achse. In der Stadt gelten auf den Rheinwiesen 2,35 m.
Zu allen Breiten kommt ein Spielraum von 45 cm für die volle Blattbreite
einschließlich Wind. Die Nordtour verwendet nur die Wiesenklasse 112 der
Nahkarten von `fernrelief`. Auf den Stadtrunden folgt die Grenze dem bilinear
interpolierten Grünanteil des Geländes mit mindestens 32 von 63 Stufen.

Versetzte Standorte bilden eine niedrige Grasdecke am Weg. Zwei räumliche
Rauschfelder variieren Wuchshöhe, Helligkeit und Strohanteil. Die Dichte
läuft zu den äußeren Grenzen und vor Zufahrten aus. Der Abgleich mit den
benachbarten Streifen vermeidet sichtbare Nähte alle vier Meter.
Fünf Höhenproben pro Standort verankern die Wurzeln, neigen die Basis an
Böschungen und verwerfen Stufen, Wände und Standorte unter 65 cm über Wasser.

## Darstellung

- Ein 24-m-Raster und ein lokaler Cache begrenzen die Berechnung auf die
  Umgebung des Fahrers. Nach 1,5 m Bewegung werden die Instanzpuffer
  aktualisiert. Dazwischen ändert sich nur die gemeinsame Shader-Uniform
  für Position und Zeit. Positionssprünge funktionieren auch rückwärts.
- Zwei versetzte, geneigte Flächen pro Standort nutzen einen prozeduralen
  512²-Atlas mit vier Varianten aus je 118 Halmen. Vorab mit Alpha
  multiplizierte Farben erhalten feine Spitzen in den Mipmaps. MSAA nutzt
  Alpha-to-Coverage und erhält das Alpha der Leinwand. Die Deckung wird
  dabei auf ganze Abtastpunkte des aktiven Puffers gerundet. Manche
  Grafikkarten verteilen Zwischenwerte sonst als Punktmuster, das am
  Bildschirm klebt. Ohne MSAA greift ein fester Schwellwert.
- Gebogene Einzelhalme und gelbliche Rispen reichen bis 13 m, kleine
  cremefarbene und gelbe Blüten bis 15 m, das Untergras bis 54 m.
  Zwei Windwellen bewegen Spitzen und Lichtreflexe. Jeder Standort hat
  eine eigene Reichweite. Ab 54 % davon nehmen Höhe und Deckung sanft ab.
  Vor dem Entfernen aus dem Puffer verschwinden die Halme im Boden.
  Weiche Kontaktschatten reichen bis 11 m. Das Gras empfängt Schatten
  und erzeugt keinen zusätzlichen Schattenpass.
- Vier Zeichenaufrufe mit festen Puffern für 3.840 Schatten, 8.192
  Grasflächenpaare, 576 Halmgruppen und 160 Blütenpaare ergeben maximal
  64.864 Dreiecke. In Chrome unter Linux lag die Spitze an den 9.226
  Fahrpunkten der großen Runde mit echtem Höhenfeld ohne zusätzliche
  Sperrkreise bei 55.389 Dreiecken. Eine M1-Bildrate wurde nicht gemessen.

## Prüfung und neue Standortdaten

```sh
npx vitest run src/verge --maxWorkers=1
MEASURE=1 AUDIT=1 MOTION=1 TREES=1 node tools/verge/verify.mjs 10000 23635 24514 25544 26664 27745
```

Vitest prüft ohne Cache die Standorte gegen die Fahrbahnen, Gewässer,
Brücken und Sperrbereiche sowie Windspielraum, Hangneigung, Reproduzierbarkeit
und Freigabe. Die [Renderprüfung](../../tools/verge/verify.mjs) nutzt
Chrome in 1440 × 900, das Gelände aus `src/fernrelief`, den Projekthimmel
und einen Testbelag der vorgesehenen Breite. Im separaten Worktree kann
`FERNRELIEF_SRC` auf die externe Kopie des Geländeordners zeigen.
Die Daten kommen aus `~/.cache/strom-assets` oder `STROM_ASSETS`.
Der Test öffnet keinen Server. Ansichten liegen unter
`~/.cache/strom-review/verge/` oder `VERGE_OUT` außerhalb des Repositories.

`CPU=1` wählt SwiftShader, `NO_AA=1` deaktiviert MSAA, `TREES=1` ergänzt
die Nordbäume. `MEASURE=1` misst den CPU-Aufwand der Positionswechsel und
prüft die Instanzbudgets. `AUDIT=1` prüft die Wurzeln gegen die Bodenklassen
und Grünanteile aller drei Kurse. Zusammen prüfen beide Schalter auch die
Instanzbudgets der Stadtrunden. Die Ansicht bei 10.000 m vergleicht Pixel bei Wind,
im Stand und ohne Gras. Zusätzlich muss das Bild bei fester Kamera vor
und nach einem um 1,49 m versetzten Neuaufbau der Instanzpuffer pixelgleich
bleiben. Bei 25.544 m prüft `MOTION=1` das Einblenden über 36 Schritte
von je 15 cm bei fester Kamera und konstantem Wind. Der stärkste mittlere
RGB-Wechsel muss unter dem Doppelten des Durchschnitts liegen.
Weitere Ansichten lassen sich als Argumente in
Metern mit optionaler Blickseite und Abendlicht wählen.

```sh
CPU=1 node tools/verge/verify.mjs 10000 23355,-1 21200,-1,1
```

Bei einer abweichenden horizontalen Kurs-, Ufer- oder Brückengeometrie
oder geänderten Brückenintervallen bleibt die Ebene leer. Nach solchen
Änderungen die Sperrabschnitte im [Generator](../../tools/verge/survey.py)
kontrollieren. Auch bei neuen Gelände- oder Gebäudedaten den Plan erneuern.
Unter Linux benötigt der Generator die [Quellen von Nordgrün](../../tools/nordgruen/README.md)
einschließlich der LoD2-Kacheln, `~/.cache/rheinkurs/city.pbf`, die beiden
[Stadtreliefs](../../tools/terrain/README.md) und die WebP-Nahkarten unter
`~/.cache/strom-assets/fernrelief`. Python-Pakete wie bei Nordgrün.

```sh
nice -n 10 ~/.cache/strom-relief/py/bin/python -B tools/verge/survey.py
```

Jeder CSV-Block beginnt mit Punktzahl und Prüfsumme über die auf Zentimeter
gerundeten Koordinaten. Die Folgezeilen enthalten Anfangsindex, Endindex
(exklusiv), linke und rechte Grenze in vorzeichenbehafteten halben Metern
und Trockenheitsstufe 0–3. Bruchteile eines Index bezeichnen die Position
zwischen zwei Fahrpunkten. Positive Abstände zeigen in Fahrtrichtung nach rechts.

## Quellen

Geodaten © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright),
BBBike Düsseldorf vom 19.12.2026 wie im [Kursmodul](../long-course/README.md).
Die abgeleiteten Standortdaten in `meadows.csv` stehen unter
[ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
Bei Weitergabe die sichtbare OSM-Attribution und Datenbereitstellung des
Kursmoduls übernehmen. Land NRW, Geobasis NRW, DGM1, DOP und LoD2 über
das Fernrelief und Nordgrün, [Datenlizenz Deutschland – Zero 2.0](https://www.govdata.de/dl-de/zero-2-0).
