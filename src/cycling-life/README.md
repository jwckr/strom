# Gegenverkehr am Rhein

```ts
import { createCyclingLife } from '../cycling-life'

const traffic = createCyclingLife(course, terrain.ground)
scene.add(traffic.root)
// Einmal pro Frame mit der Position der eigenen Fahrlinie aus course.at(s)
traffic.update(p.x, p.z, elapsedSeconds)
// Beim Streckenwechsel
traffic.dispose()
```

Der Rückgabewert erfüllt die Schnittstelle `Stage` des Welt-Renderers. In
`urban(course)` und `country(course)` kann er direkt in die jeweilige Liste.
Die Position gehört zum Spieler, auch wenn die Kamera seitlich versetzt ist.
Die Zeit ist die absolute Simulationszeit in Sekunden. Das Modul braucht
weder DOM noch Netzressourcen. `dispose()` entfernt die Gruppe und gibt ihre
Geometrien, Skelett-Texturen, Materialien und Instanzpuffer frei.

Beim freien Drehen im Rückblick, in der Umkleide auf der Strecke und bei
fester Seitenkamera ruft der Renderer nach dem Ausrichten
`traffic.clearView(camera.position, p)` auf. Beim Einschalten der Schwenks
mitten in einer Begegnung bleibt der Schutz für den Kameraschwenk bis zu
0,27 s aktiv. Eine begonnene Ausblendung läuft für das betroffene Rad
und seinen Schatten weiter, bis der Blick wieder frei ist. Das nächste
Rad der Gruppe kann bereits ganz normal passieren.
Das Gegenrad vor dem Objektiv wird zusammen mit seinen Schatten ausgeblendet.
Dafür wird die tatsächliche, geglättete Kameraposition verwendet. Die
Begegnung läuft an der gleichen Stelle weiter. Bei zwei Rädern gilt die
Sichtprüfung für jedes einzeln. Die normale bewegte Seitenkamera schwenkt
weiter wie bisher vor einer Begegnung ein.

## Begegnungen

Die Liste in [traffic.ts](./traffic.ts) verortet jede Anfahrt in Streckenmetern.
Auf einer durchgehenden Fahrt gibt es 14 Begegnungen auf der Rheinrunde, 19 auf
der Löricker Runde und 46 auf der großen Schleife. Einzelne Fahrten mit Rennrad
und Gravelrad erfolgen zu zweit, leicht versetzt und mit 5,7 m Abstand. Der
vordere Fahrer grüßt. Am Markt trägt das Hollandrad einen Korb mit Tulpen,
der Pendler fährt mit Rollrucksack und Licht. Je Modell wechseln drei
Farbkombinationen im selben Puffer.

Auf jeder Runde ersetzen zwei Fahrradkuriere bisherige Begegnungen. Die Anzahl
der Begegnungen bleibt gleich. Kuriere fahren nur auf befestigten Abschnitten
in der Stadt. Ihre Rucksackbox hat harte Kanten, einen angeschrägten Deckel und
drei helle, versetzte Streifen ohne Schrift oder Logo. Der Jackenbesatz trägt
dieselbe Farbe.

| Runde               | Auslösung | Ort                | Box      |
| ------------------- | --------: | ------------------ | -------- |
| Rheinrunde          |     815 m | Rheinuferpromenade | Smaragd  |
| Rheinrunde          |   8.100 m | Tonhallenufer      | Hellblau |
| Löricker Runde      |     815 m | Rheinuferpromenade | Smaragd  |
| Löricker Runde      |  12.176 m | Tonhallenufer      | Curry    |
| Große Rheinschleife |   1.460 m | Messe Düsseldorf   | Curry    |
| Große Rheinschleife |  27.850 m | Kaiserswerth       | Smaragd  |
| Havelrunde          |  17.200 m | Heerstraße         | Smaragd  |
| Havelrunde          |  20.950 m | Eichkampstraße     | Orange   |

Bei 7 m/s fährt der Kurier rund 10 s und 70 m nach der Auslösung vorbei.

Beim Erreichen eines Abschnitts beginnt eine Person 126 m voraus zu fahren.
Bis 104 m blendet sie über Alpha-Hash ein. Am Rundenstart sind es 98 m.
Danach fährt jede Person mit eigenem Tempo weiter, auch beim Anhalten des
Spielers. 16 m hinter ihm endet die Darstellung. Ein Sprung in der App kann
eine Begegnung überspringen. Im Stand erzeugt das Modul keinen Nachschub.

- Die normalen Spuren liegen links der eigenen Fahrlinie, im Stadtgebiet
  bei 1,36 m und auf dem schmaleren Deich bei 1,12 m.
- Zwischen Golzheim und Lohausen folgt der Gegenverkehr dem entgegengesetzten
  Abschnitt von `shared` mit dessen Höhe. Die Seitenkamera fährt 2,8 m links
  über der Gegenlinie. Die Radler bleiben dort 62 cm weiter außen, innerhalb
  der gemeinsamen 5,40 m breiten Fahrbahn. Am Start führt die Bewegung bis in
  den auslaufenden Ast des Golzheimer Bogens.
- Die Anfahrten meiden Brücken, Rampen und enge Abzweige. Die Wegoberfläche
  liefert die Höhe. `ground(x, z)` dient beim Aufbau der Prüfung auf überstehendes
  Gelände. Die vorhandenen Fußgängerbereiche liegen außerhalb der Fahrspuren.
  Es gibt keine dynamische Ausweichlogik. Bei einer geänderten Streckenführung
  oder neuen Querungen die betroffenen Anfahrten prüfen.

## Darstellung und Kosten

Ein `SkinnedMesh` pro Person umfasst Körper, Kleidung und Rad. Die Kurbel bewegt
zwei gegenüberliegende Pedale. Aus Schuhwinkel, Spindel und Hüfte folgen Knie-
und Sprunggelenk. Die Räder rollen mit 35 cm Radius unabhängig von der Übersetzung.
Alle Detailstufen teilen sich das Skelett samt Schattenpose.

| Modell     | Unter 18 m | 18 bis 51 m | Ab 51 m |
| ---------- | ---------: | ----------: | ------: |
| Hollandrad |     14.388 |       6.826 |   1.782 |
| Pendler    |     13.176 |       6.002 |   1.660 |
| Kurier     |     13.004 |       5.916 |   1.616 |
| Gravelrad  |     11.494 |       5.256 |   1.830 |
| Rennrad    |     11.214 |       4.976 |   1.770 |

Dreiecke je Durchlauf. Unter 32 m werfen die Modelle Sonnenschatten.
Unter 51 m kommen je 168 Dreiecke für den Bodenkontakt in einem gemeinsamen
Zeichenaufruf hinzu. Die größte Kombination ergibt 45.752 Dreiecke und
fünf Zeichenaufrufe für Hauptansicht plus einen Schattenpass, vor Frustum-Culling
und ohne zusätzliche Spiegelungsansicht. Die Geometriepuffer aller Varianten
belegen zusammen rund 3,23 MiB. Das ist keine FPS-Messung am M1.

Nur auf Grafenberg schaltet `setDusk(true)` an allen fünf Radtypen eine
weiße, nach vorn gerichtete Leuchtfläche ein. Sie sitzt am vorhandenen
Scheinwerfer, bei Renn- und Gravelrädern am Lenker. Die Linse hat als
einzige Fläche Farbwerte über 1 und leuchtet dadurch im lokalen Shader
unabhängig vom Umgebungslicht. Sie folgt in allen Detailstufen dem Rahmen
und der Ausblendung des Rads. Im Hauptbild kommen sechs Dreiecke pro Rad
hinzu, bei den Sporträdern unter 51 m weitere 16 für das Gehäuse. Beim
Schattenwurf, am Tag und im Abendlicht bleibt der ursprüngliche Indexbereich
aktiv. Es gibt keinen zusätzlichen Zeichenaufruf und keinen Lichtkegel.

## Prüfung

```sh
npm run typecheck
npm test -- src/cycling-life
node tools/cycling-life/review.mjs studio city north long
```

Das Aufnahmewerkzeug verwendet Headless Chrome und den echten Welt-Renderer.
Es setzt die Zeit und ergänzt die Stage bei Bedarf im Vite-Bundle im Speicher.
Es benötigt für vollständige Bodenmodelle die üblichen lokalen Terrain- und
Materialdateien in `public` oder unter `~/.cache/strom-assets` und
`~/.cache/strom-relief`. Ohne die passenden Texturen kann das Basisgelände
in Lörick den Radweg überdecken. Die Bilder landen ausschließlich unter
`~/.cache/strom-review/gegenverkehr/`. Die Argumente lassen sich auch einzeln
verwenden.

## Vor der ersten Begegnung

Die Havelrunde setzt an Meter null den ersten Pendler ein. Bei der Vorbereitung sehen die normalen Materialien die ortsfesten Lampen. Für die Fernansicht kommt später eine eigene Kopie mit `alphaHash` hinzu. Erst unter 32 m wirft das Skelett einen Schatten. Das reine Übersetzen der Ausgangsszene erfasst diese Varianten nicht.

Der [Vorlauf](../world/film/warmup.ts) zeichnet die Varianten vor der Freigabe zur Fahrt genau einmal. Er nutzt vorhandene Geometrien, Skelettdaten, Lampen und Schattenkarten. Die Gruppe bleibt verborgen, die Uhr und die Begegnung laufen nicht an. Beim direkten Zeichnen ist der sichtbare Bereich ausgespart. Die eigentliche Fahrt erhält weder zusätzliche Zeichenaufrufe noch einen zweiten dauerhaften Satz Materialien. Zum Nachstellen siehe [Erste Begegnung am Bahnhof](../../tools/rides/README.md#training-in-der-kompletten-app).
