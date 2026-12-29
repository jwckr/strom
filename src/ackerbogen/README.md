# Ackerbogen · Mündelheim – Serm – Bockum

## Einbau

In [country.ts](../world/country.ts) folgt die Feldlandschaft direkt auf die Hofzufahrten. Der Aufrufer verwaltet die Szene, die Zeit und die Freigabe.

```ts
import { createFields } from '../ackerbogen'

// In country(), mit derselben Höhenfunktion wie Landwege und Deichweg
stages.push(createFields(course, ground))
```

`createFields(course: Circuit, ground: (x: number, z: number) => number): Stage` baut synchron auf. Für `city` und `north` bleibt die Gruppe leer. `update(x, z, seconds)` bekommt die Position des Rads in Weltmetern und die Szenenzeit. Ein Sprung zu einer anderen Station funktioniert in beiden Richtungen. `dispose()` entfernt die Gruppe und gibt Puffer, Materialien und beide Texturen frei. Die Stage nutzt Sonne, Schatten, Nebel und Dämmerung der Szene. Sie lädt keine Dateien nach.

## Was wo zu sehen ist

- **km 19,5–20,15** · Im ersten Richtungswechsel führt der Blick über den Zaun zu Getreide, dann quer über die Fahrgassen und abgeernteten Flächen zum Ort. Die Arbeitsfläche um Anhänger und Strohlager bleibt frei.
- **km 20,15–20,92** · Hinter dem Holztor stehen drei Pferde. Auf der Gegenseite fangen die Ähren das Streiflicht. Nach der Querung wechseln die Reihen ihre Richtung. Trockene Mulden, Gräser und einzelne Mohn- und Kornblumengruppen lösen die Kanten der offenen Böden auf.
- **km 20,92–23,95** · Die neuen Gehölze und Mulden bleiben deichaufwärts auf der Landseite. Lücken lassen Blickachsen zwischen den vorhandenen Hecken. Drei weitere Pferde stehen hinter den Koppelzäunen am Rheinheimer Hof. Vor Bockum folgen ein Stoppelfeld und schräg zueinander verlaufende Bestände. Der Rhein bleibt von neuem hohen Bewuchs frei.

### Flächen und Material

[fields.csv](fields.csv) enthält 19 Teilflächen aus 13 OSM-Umrissen in bis zu 103 m Abstand zur Linie. Die 30,26 ha verteilen sich auf acht Getreideflächen (10,63 ha), acht grüne Reihenkulturen (15,82 ha) und drei Stoppelflächen (3,82 ha). Jede Zeile enthält die OSM-Weg-ID, `wheat` / `green` / `cut`, den Reihenwinkel in Grad von +x nach +z und die x/z-Paare eines implizit geschlossenen Außenrings mit negativer vorzeichenbehafteter Fläche. Die [Kursprojektion](../course/README.md) zählt nach Osten und Süden.

[crops.ts](crops.ts) schneidet die Umrisse in Streifen parallel zur Bearbeitung. Das Profil enthält alle 18 m zwei niedergedrückte Spuren mit 1,68 m Mittenabstand. Entlang der Reihen gliedern Stützpunkte im Abstand von höchstens 5,5 m die Streifen. Fruchtstand, Wurzelzone, Erdsaum und Böschungen fragen `ground` jeweils an ihren Weltkoordinaten ab. Die letzten Reihen bestehen aus versetzten, windbewegten Halmen. Der Shader filtert das Reihenmuster mit der projizierten Pixelbreite und verstärkt das Gegenlicht in den Blättern nach der Schattenberechnung.

[atlas.ts](atlas.ts) erzeugt Ähren mit Grannen, Blattpflanzen, Weidenzweige und Gräser in einem Atlas. Die zweite Textur moduliert Boden, Fell, Rinde und Stroh. Die 16 Rundballen haben gewölbte Mäntel und spiralige Stirnflächen. Die Pferde sind eigene, aus Körperquerschnitten aufgebaute Modelle mit verschiedenen Haltungen, Größen, Fellfarben und Abzeichen. Alle Varianten sind deterministisch.

Teilweise gedeckte Pixel setzt eine Grafikkarte mit Kantenglättung unter Umständen als festes Punktmuster um. Auf dichtem Gras und in den auslaufenden Säumen stand dadurch ein Schachbrett am Bildschirm still. Der Shader rundet die Deckung der Ebenen `close` und `stands` deshalb auf ganze Abtastpunkte (`fieldSamples`). Die Formen und die Ausblendung bleiben erhalten, Sortierung und Geometrie ändern sich nicht. Das gilt auch für die Ackerstreifen und den Graben in [Lohausen](../lohausen/index.ts), die dasselbe Material verwenden. Feldränder und Baumkronen behalten ihre eigene Deckung. Ohne Kantenglättung bleibt der harte Ausschnitt.

### Bewegung auf den Koppeln

[stock.ts](stock.ts) setzt die Hufe beim Aufbau einzeln auf das Gelände. Die vier Beine und die Position jedes Pferds bleiben fest. [grazing.ts](grazing.ts) berechnet die Pose direkt aus `seconds`. Jedes Tier hat sein eigenes Tempo und eine feste Phasenverschiebung. Vier grasen und heben zwischendurch den Kopf, zwei schauen sich um. Hals und Mähne bewegen sich am Schulteransatz gemeinsam. Am Genick dreht sich der Kopf mit den Ohren, die einzeln zucken. Die Flanken bewegen sich mit der Atmung. Beim Schweif folgen die äußeren Abschnitte mit einer kurzen Verzögerung.

Ausgangspunkt sind immer die lokalen Koordinaten und Normalen der Ruheform. Dadurch liefern Pause und beliebige Zeitsprünge die gleiche Pose wie das Durchfahren des Zeitpunkts. Bei gleicher Zeit überspringt die Stage bereits berechnete Posen. Sie berücksichtigt nur Pferde bis 267 m Entfernung, also die Sichtweite plus 2 m für die Körperlänge. Die drei Pferde einer Koppel teilen sich bei der Fahrt zwei Teilaktualisierungen im vorhandenen Mesh, zusammen 22.770 Byte für Positionen und Normalen. Beim Wechsel der Koppel vor dem nächsten Rendern werden ausstehende Bereiche zusammengefasst.

**Grenzen.** Das Bild entspricht einer sommerlichen Erntephase. Schlagteilung und Richtung sind an den Luftbildern orientiert. Kultur, Arbeitsbreite, Lage der trockenen Mulden, Gehölze, Tiere und Ballen sind gestalterische Annahmen. Die Pferde bleiben an ihrem Standort. Die Mulden haben zwei modellierte Wangen und eine dunkle Sohle knapp über dem bestehenden Grund. Sie ändern weder Höhenfeld noch Fahrphysik oder Wasserstand. Außerhalb des Nahbereichs übernimmt der vorhandene Geländeshader. Dessen Feldfarben und Reihen können von den Nahdetails abweichen.

## Herkunft und Neubau

- Kartendaten © [OpenStreetMap-Mitwirkende](https://www.openstreetmap.org/copyright), Auszug [BBBike Düsseldorf](https://download.bbbike.org/osm/bbbike/Duesseldorf/) vom 19.12.2026. Abgeleitete Geodaten einschließlich `fields.csv` unter [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Den sichtbaren Quellenhinweis des Kurses beibehalten und die abgeleiteten Daten mit bereitstellen. Beispiele sind die Äcker am [Dammhausweg](https://www.openstreetmap.org/way/1552392698) und [Rheinfeldsweg](https://www.openstreetmap.org/way/1552392695), bei [Serm](https://www.openstreetmap.org/way/1552392692) und [Bockum](https://www.openstreetmap.org/way/1552383069) sowie die [Koppel am Rheinheimer Hof](https://www.openstreetmap.org/way/1552703954).
- Land NRW, Geobasis NRW, [Digitale Orthophotos](https://www.wms.nrw.de/geobasis/wms_nw_dop?service=WMS&request=GetCapabilities) aus `nw_dop_rgb`, 1 m je Pixel, Abruf 26.12.2026. Abgleich mit den [vorhandenen DOP- und DGM1-Daten](../../tools/fernrelief/README.md) unter [Datenlizenz Deutschland – Zero 2.0](https://www.govdata.de/dl-de/zero-2-0).
- Fotoreferenzen auf Wikimedia Commons für Größenverhältnisse, Sommerfarben und Horizont sind [Rundballen in Duisburg-Serm](https://commons.wikimedia.org/wiki/File:Rundballen_Duisburg-Serm.jpg), [Felder zwischen Serm und Rheinheim](https://commons.wikimedia.org/wiki/File:Felder_im_S%C3%BCden_Duisburgs.jpg) und [Koppeln südlich von Serm](https://commons.wikimedia.org/wiki/File:Landschaft_s%C3%BCdlich_vom_Duisburger_Ortsteil_Serm_008.jpg). Kein Bildmaterial wurde in die Modelle übernommen.
- Zur Auswahl der Motive dienten der [Landschaftsplan Duisburg, S. 72](https://www.duisburg.de/microsites/umwelt-natur-klima/natur/landschaftspflege/landschaftsplan/landschaftsplan.php.media/37875/lp_du_gesamttext_mit-1_aenderung.pdf#page=72) für die offene Flur und Gehölze, der [Jahresbericht der Biologischen Station Westliches Ruhrgebiet 2021, S. 35](https://bswr.de/fileadmin/user_upload/BSWR_Jahresbericht_2021.pdf#page=35) für Ackerwildblumen sowie der [Ellerhof](https://rheinbogen-ellerhof.de/wissenswertes.html) für Landwirtschaft und Pferdehaltung.

Der normale Build bündelt die 6.513 Byte große CSV über Vite. Nur für einen Neubau aus dem lokalen Kartenbestand braucht [survey.py](../../tools/ackerbogen/survey.py) Python mit NumPy, Shapely 2 und osmium sowie die installierten npm-Abhängigkeiten. Vom Projektstamm aus `python3 -B tools/ackerbogen/survey.py` ausführen. Die Eingaben sind `~/.cache/fernkurs/local.pbf`, `~/.cache/strom-assets/nordgruen/groves.csv`, [sites.csv](../nordgruen/sites.csv) und die von [route.mjs](../../tools/ackerbogen/route.mjs) abgetastete Route mit ihren Abzweigen. Die CSV wurde unter Linux bytegleich reproduziert. Bei Änderungen der Linienführung auch die handgesetzten Ausschlüsse, Stationen und Koppeln erneut prüfen.

## Baumkronen in der Ferne

Ab rund 325 m blenden Baumkronen bis zur Sichtgrenze bei 492 m aus. Zwischen zwei Deckungsstufen kann die Grafikkarte ein feststehendes Punktraster erzeugen. Das fällt besonders vor hellem Himmel in Bewegung auf. Deshalb rundet das Blattmaterial bei mehrfacher Kantenglättung die Deckung auf ganze Abtastpunkte. Breitere Blattränder gleichen feine Lücken in der Ferne aus. Bei zunehmender Sichtbarkeit mischt der Shader ab 76 % die normale Blattform und ab 91 % die ursprüngliche Kantenglättung ein. Nahe Kronen behalten ihre bisherige Darstellung.

Film und Fahrt können verschiedene Bildpuffer verwenden. Die Abtastzahl wird beim ersten Zeichnen pro Ausgabe gelesen und beim Wechsel der Ausgabe erneut zugeordnet, auch wenn dasselbe Shaderprogramm aktiv bleibt. Für die Kontrolle eignen sich die Baumreihen am gegenüberliegenden Ufer bei Wittlaer, besonders um km 30,30 der großen Schleife, im Tageslicht und in der Dämmerung.

## Aufwand und Prüfung

Die fünf indizierten Meshes teilen das Gebiet in 16 m breite Abschnitte entlang der Achse (0,8 / 0,6). Querabstände verhindern die Aktivierung vom anderen Ufer. Pro Mesh wird nur ein zusammenhängender Indexbereich eingereicht. Der Shader blendet ab 66 % der jeweiligen Reichweite aus. Die feinsten Halme reichen 36 m, Feldränder 92 m, geschlossene Bestände und Boden 194 m, Stämme, Tiere und Ballen 265 m, Laub 492 m. Nur die beiden letzten Gruppen werfen in der Nähe Schatten. Bei Laub bestimmt eine Alpha-Maske die Blattform im Schatten. Diese Silhouette bleibt bei Wind statisch. Die Pferde verwenden im Schattenpass dieselben bewegten Punkte wie im Hauptpass. Das Tiefenmaterial für Pferde, Stämme und Ballen ignoriert den Alphakanal der Textur, da dieser die Oberflächenstruktur beschreibt.

Mit den bewegten Pferden auf Basis von `e964a7e` bleiben die Maxima bei fünf Aufrufen im Hauptpass und zwei im Schattenpass. Die neue Messung unter Linux ergab 58.770 bzw. 14.612 Dreiecke in der Spitze. Die Geometrie umfasst insgesamt 271.726 Dreiecke und 10.914.894 Byte Attribut- und Indexdaten. Die mittlere CPU-Zeit für ein Update lag auf zehn Runden mit fortlaufender Szenenzeit bei 3,26 µs mit DGM und 3,18 µs mit Ersatzgelände. Direkt am Zaun bei 20.243 m ergaben 1.800 Updates in Schritten von 1/60 s im Mittel 84,34 bzw. 85,76 µs ohne Renderer.

**Vergleichswert vor der Animation.** Messung unter Linux mit Node 26.15.1, Three.js 0.188, Basis `fcf5cea`, alle 9.226 Stützpunkte von `long`. Gezählt werden die zusätzlichen Aufrufe und Dreiecke vor der Prüfung des Kamerasichtfelds. Die Maxima an verschiedenen Punkten sind unabhängig voneinander.

| Größe                                      |                                                   Ergebnis |
| ------------------------------------------ | ---------------------------------------------------------: |
| Geometrie im Speicher                      | 270.306 Dreiecke, 10.908.894 Byte Attribut- und Indexdaten |
| Texturen mit Mipmaps                       |                         RGBA8, 512² und 256², ca. 1,67 MiB |
| Aktiv auf der Gesamtrunde                  |                               1.333 von 9.226 Stützpunkten |
| Hauptpass, Mittel über die Runde           |                               0,61 Aufrufe, 3.107 Dreiecke |
| Hauptpass, Maximum                         |                                 5 Aufrufe, 58.060 Dreiecke |
| Schatten, Maximum je Pass                  |                                 2 Aufrufe, 13.902 Dreiecke |
| CPU-Aufbau mit DGM / Ersatzgelände         |                                               773 / 518 ms |
| CPU für ein Update mit DGM / Ersatzgelände |                                             0,50 / 0,40 µs |

Zeitwerte sind Einzelmessungen auf einem geteilten Rechner. Der Aufbau umfasst Modelle, Texturen und Puffer. Für das Update wurden zehn ganze Runden ohne Renderer gemessen. Die Renderproben nutzen Chrome mit SwiftShader und erlauben keine Aussage über die Bildrate auf dem Zielgerät.

```sh
npm run typecheck
npx vitest run --maxWorkers=1 src/ackerbogen
STROM_ASSETS="$HOME/.cache/strom-assets" npx vitest run --maxWorkers=1 tools/ackerbogen
```

Der [Basistest](index.test.ts) läuft ohne externe Daten und prüft auch inaktive Dreiecke, Kurssprünge, Puffergrenzen und Ressourcenfreigabe. Der [Bewegungstest](grazing.test.ts) prüft die Hufe auf geneigtem Boden sowie Genick, Kopfbewegung, Ohren, Atmung und Schweif über 15 Sekunden. Die [Standortprüfung](../../tools/ackerbogen/survey.test.ts) verwendet mit `STROM_ASSETS` die vier Höhenstreifen und danach das Ersatzgelände. Im statischen Dreieckstest gab es auf beiden Geländen keine Treffer in folgenden Bereichen.

- Durchgehend 3,35 m beidseits der Fahrspur auf der gesamten Runde.
- Vier Kamerabahnen von km 19,4 bis 24,05 in Meterschritten mit je 46 cm seitlichem Spielraum, Fußgänger aus `north-walks` im Ausschnitt mit 62 cm.
- 17 Abzweige aus `landwege` mit halber Wegbreite plus 18 cm sowie fünf Arbeits- und Hofflächen des Bestands.
- 6.206 Gebäudehüllen aus `nordstadt` einschließlich Überständen und 7.660 Ausschlussflächen aus `nordgruen`.

### Renderproben

Nach dem Einbau lässt sich eine Auswahl mit dem regulären Testfahrer reproduzieren.

```sh
CHROME=chrome SOFTWARE=1 STROM_ASSETS="$HOME/.cache/strom-assets" \
  COURSES=long CAMERA=chase LIGHT=day DPR=1 WIDTH=1232 HEIGHT=700 \
  STATIONS='19702 19946 20209 20756 21233 21684 23124 23743' \
  nice -n15 node tools/rides/run.mjs
```

In einer separaten App-Kopie wurden außerdem `wide` bei 19.856 und 22.211 m, `cockpit` bei 20.220 und 20.668 m sowie `side` bei 20.560 m geprüft. Zum Sonnenuntergang eignen sich 20.067 m seitlich und 20.200 m von hinten, zur Dämmerung 20.505 m im Cockpit und 22.849 m im Weitwinkel. Zum Vergleich wurde dort auch `createFallback(course)` direkt als Gelände eingesetzt. Die Bilder und Laufprotokolle liegen unter `~/.cache/strom-review/ackerbogen/`. Der Einbau für die Renderproben erfolgte ausschließlich in der separaten Kopie.

Für die Pferde eignen sich 20.209 m in der Verfolgerperspektive sowie 22.211 m im Weitwinkel. Das erste Pferd steht 12 m links der Station 20.228 m. Bei 10 s grast es, bei 13 s hebt es den Kopf und um 15 s schlägt es mit dem Schweif. Das Pferd mit Blesse steht 15 m links der Station 20.243 m und wendet bei 11,45 s den Kopf. Die Zeitangaben beziehen sich auf das dritte Argument von `update`.
