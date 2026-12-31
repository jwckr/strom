# Freie Fahrt

Die Prüfung baut alle geschlossenen Kurse mit den Szenen der App auf. Sie braucht weder einen Browser noch einen Server. Die Bezeichner in den Prüfberichten folgen der [Streckenliste](../../src/world/course.ts).

Für die [Grafenberger Bergrunde](../../src/world/grafenberg.ts) heißt die Messreihe mit Gebäudemodell `grafenberg` und ohne `grafenberg-offline`. Nur Standorte, die in beiden Welten frei sind, kommen für Zielmasten und Publikum infrage.

Für die [Grafenberger Bergrunde](../../src/grafenberg/README.md) ist das Gelände in beiden Szenen identisch. `grafenberg/ufer.bin` ergänzt die Straßenfassaden. Ist die Datei vorhanden, muss jede Wand aus [oldTown](../../src/margareta/streets.ts) genau einmal zum Atlas passen und jede Standortgruppe ein eigenes Relief liefern. `STROM_FALLBACK=1` prüft zusätzlich den Ausfall der Datei.

Die Alleen und Sträucher werden wie am Rhein geprüft. Für den Laubwald liest [grunewald](grunewald.ts) wie in Berlin alle 6 m die beiden nahen Detailstufen aus, in Grafenberg bis zur vollen Nahreichweite von 32 m. Beide Prüfungen liefern auch die Dreiecke für die Zielvermessung. Der Live-Test aktiviert die vier Instanzpuffer am Waldboden und prüft die Abfahrt der Straßenbahn. Die [Pflanzen einschließlich Wind](../../src/grafenberg/understory.test.ts) und der [gesamte Fahrweg der Bahn](../../src/grafenberg/tram.test.ts) werden separat geprüft. Ihre dynamischen Modelle gehen nicht als statische Hindernisse in die Zielvermessung ein.

Bei Meter 3.720 am Staufenplatz prüft ein Strahl von der Fahrbahn zu jedem Zuschauer, ob eine Fassade die Sicht versperrt. Die getrennte [Vermessung der Standplätze](../../src/world/finishCrowd/README.md) und [Zielmasten](../../src/world/finishLine/README.md) bearbeitet diesen Kurs nur mit installiertem Fassadenmodell.

Für die [Paderborner Seentour](../../src/world/seentour.ts) heißt die Messreihe mit Gebäudemodell `seentour` und ohne `seentour-offline`. Nur Standorte, die in beiden Welten frei sind, kommen für Zielmasten und Publikum infrage.

## Unter macOS und Linux ausführen

Für das vollständige Paket in `public` zuerst die freien Plätze am Ziel vermessen und danach die vorhandenen Tabellen prüfen. Die Vermessungen benutzen den Szenenaufbau von `live.test.ts`, ersetzen dabei aber die Kollisionstests. Deshalb separat ausführen. Ein Offline-Lauf im selben Ausgabeordner würde die Vermessung überschreiben.

```sh
(
  set -eu
  mkdir -p .cache
  run=$(mktemp -d "$PWD/.cache/fahrt.XXXXXXXX")
  echo "$run"
  export TMPDIR="$run" STROM_ASSETS="$PWD/public"
  unset STROM_FALLBACK STROM_CAMERA_OUT STROM_CROWD_WRITE STROM_FINISH_WRITE
  export STROM_FINISH_OUT="$run/masten" STROM_CROWD_OUT="$run/publikum"
  nice -n 18 node scripts/assets.mjs check --current
  nice -n 18 node_modules/.bin/vitest run --maxWorkers=1 src/world/finishLine/survey.test.ts src/world/finishCrowd/survey.test.ts
  for id in city north long havel haxterberg grafenberg grafenberg-offline seentour seentour-offline; do
    test -s "$STROM_FINISH_OUT/$id.solid" && test -s "$STROM_CROWD_OUT/$id.solid" || exit 1
  done
  nice -n 18 node_modules/.bin/vitest run --maxWorkers=1 src/world/finishLine/mounts.test.ts src/world/finishCrowd/zones.test.ts
  unset STROM_FINISH_OUT STROM_CROWD_OUT
  STROM_CAMERA_OUT="$run/kamera" LAMPEN_ORTE="$run/licht.json" nice -n 18 npm run test:full -- --maxWorkers=1
)
```

Der letzte Lauf erzeugt die Kurs- und Wasserdaten aus dem aktuellen Quellstand und prüft beide Geländevarianten. Ohne Ausgabeordner überspringt er die zuvor separat geprüften Zieltabellen. Für die zweite Fassadenvariante zusätzlich `STROM_TWIN_TEST="$PWD/public/twin/ufer.bin" nice -n 18 node_modules/.bin/vitest run --maxWorkers=1 tools/twin/facades.test.ts tools/fensterlicht/dusk.test.ts` ausführen.

Für einzelne Korridorprüfungen genügen diese Aufrufe.

```sh
# Tests mit lokalen Cache-Dateien, ohne Kopien oder Symlinks im Repository
STROM_ASSETS="$HOME/.cache/strom-assets" npx vitest run tools/clearance --maxWorkers=1 --reporter=verbose

# Nur die große Schleife
STROM_ASSETS="$HOME/.cache/strom-assets" npx vitest run tools/clearance/live.test.ts --maxWorkers=1 --reporter=verbose -t 'Große Rheinschleife'

# Erstausführung ohne optionale Dateien, auch auf einem Rechner mit Cache
STROM_FALLBACK=1 npx vitest run tools/clearance/live.test.ts --maxWorkers=1 --reporter=verbose -t 'offline scene'
```

Ohne `STROM_ASSETS` sucht der Test in `public` und überspringt unvollständige Pakete in Düsseldorf und Berlin. In Paderborn bleibt dann der Aufbau mit einfachen Häusern möglich. Bei explizitem Verzeichnis gehört das Stadtmodell seit [Paket 0.1.2](../../scripts/assets-release.sha256) zu den geprüften Dateien. `STROM_FALLBACK=1` prüft zusätzlich die einfacheren Häuser. Ein stiller Wechsel zum Ersatzgelände bleibt ein Fehler. Die Nordprüfung benötigt die vier Streifen, Detailkarte und Horizont in `fernrelief`, dazu `nordstadt/stadt.bin` und `nordgruen/groves.csv`. Die Stadtrunden verwenden `terrain/rhine.bin` bzw. `terrain/north.bin` und `twin/ufer.bin`. Der Kontrolltest beider Unterführungen funktioniert auch ohne Cache.

## Messung

- [passages](passages.ts) schneidet echte Weltkoordinaten der Dreiecke mit den steigungsabhängigen Prismen aller Streckenabschnitte einschließlich Rundenschluss. Der Fahrerkorridor reicht beidseits 0,85 m und von 0,09 bis 2,20 m über die Fahrlinie. Er enthält Reserve für Rad und Schräglage. Jeder Treffer schlägt fehl. Für Bodenflächen liegt die Obergrenze bei 200 m, damit auch vollständig verschüttete Abschnitte auffallen.
- Vor dem Schnitt verwirft die Prüfung ganze Instanzen und Gruppen von 32 Dreiecken, deren Hülle sicher keinen Abschnitt erreicht. Alle Korridore teilen sich diese Hüllen, solange Eckpunkte und Index Byte für Byte gleich bleiben. Der [Vergleichstest](passages.compare.test.ts) stellt Treffer, Meter und die Folge der `visit`-Aufrufe einer Referenz ohne Abkürzungen gegenüber.
- Die Meterangaben nach `@` sind gerundete Segmentanfänge. Neben den geraden Abschnitten zwischen den Messpunkten prüft [inspection](inspection.ts) dieselben Volumen entlang der geglätteten Fahrlinie aus `course.ride`. Die Stützpunkte liegen höchstens 50 cm in Fahrtrichtung auseinander und behalten die ursprünglichen Streckenmeter. Ihre Treffer tragen den Zusatz `ride`. [profile](profile.ts) misst für das Ersatzgelände zusätzlich den genauen Schnitt auf der geraden Mittellinie.
- Statische Modelle gehen mit allen Indexbereichen ein, auch wenn sie am Start ausgeblendet sind. Das umfasst unter anderem die Nordstadt, historischen Ortskerne, Hafen, Messe und Arena, Brückenteile, Geländerstäbe, Fährzufahrten, Böschungen und Straßenmöbel. Die Prüfung sammelt die wechselnden Ufermöbel bis zur vollständigen Belegung beider Detailstufen. Für Buhnen nutzt sie den vollständigen Nahindex und für Wasserbausteine überlappende Aufrufe des Live-Updates. Dreieckszahlen zählen Prüfungen, einschließlich mehrfach sichtbarer Steine.
- [landscape](landscape.ts) liest entlang jedes Segments einen beidseitig mindestens 8 m breiten Streifen aus der echten Höhenfunktion. Beide Dreiecksschwerpunkte jeder Meterzelle werden gegen die Live-Interpolation geprüft. Das vermeidet einen unvollständigen Ausschnitt aus dem GPU-Puffer am Start. Beim Ersatzgelände zählt dagegen das tatsächlich gerenderte Dreiecksnetz, dessen Höhe stark von der Platzierungsfunktion abweichen kann.
- Die Vegetationsprüfung erfasst den vollständigen Pflanzplan nach den realen Ausschlüssen. Räumlich infrage kommende Standorte liefern ihre Instanzmatrizen über das Live-Update. Beide 3D-Stufen gehen mit Stamm, Ästen und vollständigen Blattdreiecken vor dem Alpha-Test ein. Der zusätzliche Windbereich ist eine konservative Warnung. Blattkontakte können auch transparente Teile oder eine gerade ausgeblendete Detailstufe betreffen.
- In Berlin liest [grunewald](grunewald.ts) beide nahen Detailstufen alle 6 m aus den Instanzpuffern. Die Prüfung rekonstruiert die Biegung aus dem Shader für bodennahe Dreiecke und misst je 25 cm Reserve für Wind. Der [separate Waldtest](../grunewald/road-audit.test.ts) betrachtet die verformten Spitzen am Fahrbahnrand. Die [Geländeprobe](../havel-terrain/probe.test.ts) prüft zusätzlich jede Schiene und die Enden der Schwellen in beiden Höhenmodellen.
- Auch Kameratreffer lassen den Test fehlschlagen. [inspection](inspection.ts) führt die vier nominalen Fahransichten aus [rideCamera](../../src/world/rideCamera.ts) einschließlich der Schwenks mit höchstens 2 m Abstand in Fahrermetern nach. Die durchgehende Prüfung entlang der interpolierten Augenbahn meldet zuerst ±18 cm und zusätzlich ±1 mm. Der Renderer und die Prüfung verwenden dieselbe Funktion für Blickpunkt, Schwenk und Abstand.

Die Prüfung gilt für statische Szenengeometrie. Sie simuliert keine zeitabhängigen Begegnungen mit Menschen, Fahrzeugen oder Schiffen. Sie trifft keine Aussage über jeden einzelnen Bildpunkt, Sichtlinien, Kamera-Glättung, das Umschalten zwischen Detailstufen oder die exakte animierte Silhouette des Avatars.

## Freie Kamera im Rückblick

Für den Rückblick ermittelt [room.ts](room.ts) den seitlichen Abstand der statischen Geometrie in jedem Wegsegment. Das mit der Steigung mitgeführte Prüfvolumen reicht von 0,26 bis 2,55 m über der Fahrbahn und beidseitig bis 4 m nach außen. Der Abstand sinkt in Schritten von 12,5 cm, bis das jeweilige Dreieck außerhalb liegt. Bei Blättern kommen 25 cm Reserve für Wind hinzu. Bewegliche Menschen und Fahrzeuge können durch das Bild laufen.

Die [Fotokamera](../../src/world/photoCamera.ts) folgt abschnittsweise ruhig ineinander übergehenden Ellipsen. Bei der Prüfung muss zwischen der erlaubten seitlichen Auslenkung und dem gemessenen Freiraum eine Reserve von mindestens 38 cm für Kurven und die Kameraebene bleiben. Dabei werden auch Standorte vor und nach jedem Segment sowie eine mögliche Rundengrenze berücksichtigt. Für eine Analyse bei Änderungen an der Szene kann `STROM_CAMERA_OUT=.cache/kamera` vor dem Aufruf der Tests gesetzt werden. Die drei Spalten der erzeugten JSON-Zeilen sind der Segmentanfang sowie der Platz links und rechts in Metern.

## Aktueller Stand

An den Brücken, dem Herbert-Eulenberg-Weg und engen Wegstücken in Lörick rückt die Seitenkamera gleitend ans Rad. Das [Ersatzgelände](../../src/world/fallback/README.md) passt sein Raster an beide Ufer und auch an tiefer gelegene Wege an. Auf allen fünf Kursen blieben die Fahrspur und die vier Kameraspuren mit vollständigem Datenpaket und im Offline-Modus frei. Die Offline-Prüfung lässt sich unabhängig davon mit `STROM_FALLBACK=1` zuschalten.

## Ursprüngliche Befunde auf 4bf2638

Mit lokalem DGM1 und Stadtmodellen blieb der Fahrerkorridor auf allen drei Kursen frei. Die große Schleife umfasst 36.902,87 m, 9.226 Segmente und hier 7.581 Pflanzen nach Filterung. Bei den beiden unteren Durchfahrten der Flughafenbrücke bei etwa 4.610 und 31.460 m blieb eine 3,80 m hohe Probe frei. Mit 3,90 m erreichte sie den Überbau.

### Ersatzgelände

Der Offline-Test schlug auf allen drei Kursen fehl. Die Tabelle zeigt die tatsächliche Überdeckung der Mittellinie ab 9 cm. Alle Werte sind Meter ab Rundenstart bzw. Meter über der Mittellinie.

| Kurs  |   Anfang |     Ende | Maximum bei |  Höhe |
| ----- | -------: | -------: | ----------: | ----: |
| long  |  8126,98 |  8285,94 |     8229,99 | 0,350 |
| long  | 13368,25 | 13523,69 |    13443,62 | 0,403 |
| long  | 19206,05 | 20422,52 |    19687,55 | 2,747 |
| long  | 20659,83 | 20908,62 |    20795,35 | 0,779 |
| long  | 28783,37 | 28804,47 |    28784,69 | 0,539 |
| city  |  3842,94 |  4160,45 |     4041,28 | 1,356 |
| city  |  4215,56 |  4453,01 |     4304,89 | 2,371 |
| city  |  7818,89 |  8223,50 |     8213,76 | 1,486 |
| north |  3841,36 |  4160,44 |     4041,28 | 1,356 |
| north |  4215,56 |  6826,95 |     4304,78 | 2,370 |
| north |  7868,61 |  7874,33 |     7871,54 | 0,136 |
| north |  7877,65 |  7923,92 |     7888,51 | 0,197 |
| north |  8155,75 |  8386,32 |     8317,40 | 1,388 |
| north | 11895,06 | 12299,66 |    12289,95 | 1,486 |

Am stärksten betroffen sind die Mündelheimer Felder bei x = −6639,31, z = −13955,51 und Fahrbahnhöhe 5,91. [createFallback](../../src/world/ground.ts) verbindet Uferquerschnitte mit Stützstellen teils hunderte Meter auseinander. Die Dreiecke überspannen dabei die abgesenkte Fahrbahn. Abhilfe wäre, alle sich mit dem Korridor überschneidenden Flächen entlang des Kurses zu unterteilen und die neuen Stützstellen unter die niedrigste lokale Fahrbahn zu legen. Dabei auch überlappende Flächen beider Ufer prüfen.

Auf der Rheinrunde dringt ohne DGM1 zusätzlich Laub der Platane bei x = −549,93 und z = 812,46 in den Korridor der Rheinkniebrücke ab Segment 3065 m. Der Stamm steht 9,38 m entfernt. Die Krone wächst von unten zur Brücke. [plantBanks](../../src/world/planting.ts) könnte bei erhöhten Fahrbahnen den seitlichen Kronenradius und die Höhe über dem tatsächlichen Stammfuß berücksichtigen.

Auf `north` erreicht ohne Cache ausschließlich die Seitenkamera zusätzliches Laub. Der ±18-cm-Bereich berührt die Pappel bei x = −2682,33, z = −2467,04 bei 7885–7887 m. Die ±1-mm-Spur trifft die Platane bei x = −530,96, z = −1906,17 bei 10874–10876 m.

### Seitenkamera mit DGM1

- Auf `long` meldet nur der ±18-cm-Bereich die Mauer am Herbert-Eulenberg-Weg zwischen 28015 und 28085 m. Die ±1-mm-Spur ist frei. Bei 28083 m beträgt der Abstand des nominalen Auges nach links zur Wand etwa 14,5 cm. Die Wand in [waterfront](../../src/kaiserswerth/river.ts) steht bei −2,95 m, die Kamera bei −2,80 m.
- An der Rheinkniebrücke trifft die ±1-mm-Spur auf beiden Stadtrunden die Fahrbahnausstattung bei 2826–2828, 2902, 2976–2978, 3052, 3126–3128 und 3202 m.
- An der Theodor-Heuss-Brücke trifft die ±1-mm-Spur auf `city` bei 5826–5828, 5862–5864, 5898–5900, 5934–5936, 5970, 6006, 6498–6502 und 6568–6570 m auf Ausstattung oder Tragwerk. Auf `north` liegen die Treffer bei 9903, 9939, 9975, 10011, 10047, 10083, 10574–10576 und 10644 m.

Ein separater Geometrieversuch mit unveränderter Kamerahöhe und gleichem Rückversatz ergab bei −2,55 m seitlichem Versatz keine ±18-cm-Treffer mehr an der historischen Rheinfront. Bei −1,70 m war der Bereich an beiden städtischen Brücken und deren Rampen frei.
