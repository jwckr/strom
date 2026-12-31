# Zielpublikum

Drei bis acht Menschen stehen neben dem Ziel, blicken in Fahrtrichtung zur ankommenden Person und feuern sie an. Nur sichere Standorte werden besetzt.

## Anbindung

[FinishScene](../finishScene.ts) setzt Zuschauer und [Zielband](../finishLine/README.md) an denselben absoluten Streckenmeter. Der Renderer übergibt die fortlaufende Position einschließlich aller bisherigen Runden. Vor der letzten Runde und bei ausgeschalteter Anzeige bleibt die Gruppe unsichtbar.

- `place(metres)` liefert die belegten Standorte. Ohne Platz bleibt das Band allein.
- Die Gruppe verwendet die Porträts und Stoffe der übrigen Figuren. Die Welt behält die gemeinsamen Daten beim Entfernen der Gruppe.
- Bei einem Zeitziel übernimmt die Szene den festen Ort der Prognose. In der ersten aktiven Sekunde blendet sie die entfernten Figuren ein. Die Gesichter erscheinen erst im Nahbereich und behalten die Alpha-Maske für die Haare.

## Platzierung

Zwei Dreiergruppen und ein Paar stehen höchstens 11 m vor oder hinter der Linie. Passt eine Gruppe nicht, rückt sie weiter oder wechselt die Seite. Aus einer Dreiergruppe kann ein Paar werden. Zwischen zwei Standplätzen bleiben mindestens 90 cm, auch in der Kurveninnenseite. Die vordere Gruppe hat eine winkende Person dabei. Bei weniger als drei Personen bleibt das Ziel leer.

[zones.ts](./zones.ts) nennt den freien Streifen für jeden Meter der Runden. Er stammt aus einer Vermessung der kompletten Szenen und hält Abstand zu:

- Fahrbahn aller Runden und Richtungen, [Gegenrädern](../finishLine/README.md), Fahrkameras und freier Kamera
- Bauten, Bäumen, Fußwegen, Kaikanten, Böschungen und Wasser
- Wegen und Plätzen aller vorhandenen Figuren
- Pflanzen über 20 cm, bei Gras über 30 cm

Auf der Großen Schleife und der Havelrunde unterbrechen Pflanzen fast jeden Streifen. Dort nennt `points` in derselben Datei zusätzlich geprüfte Einzelplätze: höchstens einen je Seite und vollem Meter, auf 10 cm genau, mit leicht wechselndem Abstand zur Straße. Für sie gelten dieselben Regeln und Reserven wie für die Streifen. Auch 10 cm davor und dahinter und 5 cm seitlich muss alles frei sein.

Die Streifen haben Vorrang. Nur wer dort keinen Platz findet, bekommt einen Einzelplatz, höchstens `close` (1,9 m) neben einer anderen Person der Gruppe. Niemand steht allein.

Brücken und je 30 m davor und dahinter bleiben leer. Neben den Waldlichtungen der Havelrunde gibt es einzelne Plätze auf der Grasinsel am Schmetterlingsplatz. In Golzheim bleibt auf der Rheinrunde und der Löricker Runde der [obere Gehweg an der Mauer](../../golzheim/README.md) frei. Auf der Großen Schleife können Zuschauer zwischen Uferpfad und Mauer stehen. Die Fahrspur bleibt auch bei der Rückfahrt frei.

Auf der Rheinrunde gibt es rechts der beiden Gehwegenden in Golzheim 13 Einzelplätze. Sie liegen bei 7.219 bis 7.226 m und 7.756 bis 7.760 m, jeweils außerhalb der Mastfüße. In der Stichprobe von 7.208 bis vor 7.777 m alle 25 cm erhalten so 73 zuvor leere Ziele Publikum. Für den Blick zurück beginnt links die höhere Tafel bereits bei 7.210 m. Diesen geprüften Übergang beim Neuberechnen der Masttabelle beibehalten und anschließend die Einzelplätze erneuern. [coverage.test.ts](./coverage.test.ts) prüft beide Enden auf beiden Geländen.

Die beiden [Wiesenumrisse und Hindernisse](./openGround.fixture.ts) fließen nur in die Vermessung der Einzelplätze ein. Die Grasinsel reicht bis hinter den Gehweg. Hier sucht der Generator bis 7,2 m seitlich und bleibt innerhalb des 8 m breiten Messbereichs je Seite. Bei einem ganzen Umlauf ab Meter null passen auf der Großen Schleife acht, in Berlin drei Personen ans Ziel. Der Vergleich über zwölf Runden schließt das Ersatzgelände ein.

Masten und Gruppe benutzen dieselbe auf einen Mikrometer gerundete Position innerhalb der Runde. Sonst kann etwa am Ziel bei Meter 20.923 in der dritten Runde der Großen Schleife der Rundungsrest den Mast in einen anderen Abschnitt verschieben. Die Abstände zu den beiden Ufermauern gelten für alle Einzelplätze, auch außerhalb des vermessenen Wiesenumrisses. Zwischen Meter 72 und 79 in Golzheim entfielen dafür drei Plätze. Vier weitere rückten etwas von der Mauer ab.

Grundlage der Ausschnitte sind die Daten der [OpenStreetMap-Mitwirkenden](https://www.openstreetmap.org/copyright) unter [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Dazu gehören die Wiese 149844682, Rheinweg 38571754, Radweg 1073987540, Ufermauern 96725520 und 985239547, Uferpfad 985239492, Kastanien 2894500960 bis 2894500975 und Grasinsel 1036897565. Die Umrisse stehen unter derselben Lizenz. Die Höhen stammen aus dem DGM1 von Geobasis NRW und Geoportal Berlin.

| Strecke                | alle acht | drei bis sieben | niemand |
| ---------------------- | --------- | --------------- | ------- |
| Rheinrunde             | 18,5 %    | 25,0 %          | 56,5 %  |
| Löricker Runde         | 14,2 %    | 25,4 %          | 60,3 %  |
| Große Schleife         | 23,2 %    | 22,7 %          | 54,0 %  |
| Havelrunde             | 27,0 %    | 28,7 %          | 44,2 %  |
| Haxterberg und Almetal | 67,9 %    | 19,3 %          | 12,8 %  |

Auf der Grafenberger Bergrunde gibt es an 12.805 von 22.042 ganzen Streckenmetern Platz für alle acht Personen, an 4.543 für drei bis sieben und an 4.694 für keine. Am Staufenplatz bei Meter 3.720 stehen sechs Personen. Vier Standplätze der ersten Vermessung lagen hinter einer Hauswand. Der [Sichttest](../../../tools/clearance/live.test.ts) prüft dort die tatsächlichen Fassadendreiecke auf 1,35 m Körperhöhe.

Die [Stichprobe](./crowd.test.ts) beginnt bei 3 m und prüft alle 37 m mit dem vollständigen Datenpaket. Die nächste Tabelle zeigt den Gewinn durch die Einzelplätze alle 17 m.

Für die Seentour ergaben sich bei 1.522 Zielen im Abstand von 17 m ab Meter 3 an 48,5 % aller Stellen acht Personen, an 15,4 % drei bis sieben und an 36,1 % keine.

| Ziele mit mindestens drei Personen | nur Streifen | mit Einzelplätzen |
| ---------------------------------- | ------------ | ----------------- |
| Große Schleife, DGM1               | 9,4 %        | 45,7 %            |
| Große Schleife, Ersatzgelände      | 9,4 %        | 45,7 %            |
| Havelrunde, DGM1                   | 10,1 %       | 55,1 %            |
| Havelrunde, Ersatzgelände          | 10,1 %       | 54,1 %            |

An diesen Stellen finden größere Gruppen Platz. Die Zahlen sind Meter ab dem Rundenstart. Für die Große Schleife und die Havelrunde sind die längsten Abschnitte aufgeführt, geprüft alle 2 m.

| Strecke        | Zielposition                                                  |
| -------------- | ------------------------------------------------------------- |
| Rheinrunde     | 498–576, 930–1028, 1332–1392, 8554–8694, 8986–9126            |
| Löricker Runde | 498–576, 930–1028, 4154–4236, 11014–11102, 13080–13202        |
| Große Schleife | 2970–3156, 20956–21070, 28980–29088, 32276–32400, 32746–32930 |
| Havelrunde     | 1260–1386, 1620–1806, 3578–3796, 4952–5146, 5592–5730         |

## Kosten

Bei freier Fahrt ohne Ziel wird die Szene nicht geladen. Mit aktivem Zeitziel werden Kleidung und die Standplätze der gewählten Strecke beim Laden der Welt vorbereitet. Die Gruppe erscheint erst mit der Prognose. Für jede Seite belegt die Tabelle der Einzelplätze ein Byte pro Streckenmeter. Die Kleidung und Texturen stammen von den übrigen Passanten der Welt. Danach schreibt `place` nur noch Positionen. Die Puffer auf der Grafikkarte gehören dem Publikum allein, `place(null)` und `dispose` geben sie frei.

| Entfernung                | Darstellung                   | Alle acht sichtbar                 |
| ------------------------- | ----------------------------- | ---------------------------------- |
| ab 168 m (`range.people`) | einfache Figur                | 1 Aufruf, 2.568 Dreiecke           |
| ab 42 m (`range.medium`)  | Finger, eigener Schatten      | 1 Aufruf, 11.184 Dreiecke          |
| ab 17 m (`range.near`)    | Schnitt der Kleidung, Porträt | höchstens 6 Personen (`portraits`) |

Direkt am Ziel sind es 10 Aufrufe und rund 68.000 Dreiecke für die Körper. Jedes Porträt hat dazu 12.000 bis 20.000 Dreiecke. Der Schatten zeichnet nahe Figuren ein zweites Mal. Eine stärkere Stufe kann `range` und `portraits` später erhöhen.

Unter Linux dauerte der Aufbau unter Last 7 bis 13 ms. Bei vorbereiteter Kleidung benötigte das erste Ziel auf den Stadtrunden 1 bis 2 ms. Das erste Einlesen der Einzelplätze der Großen Schleife dauerte mit der früheren Tabelle 11 bis 14 ms und ist bei aktivem Zeitziel jetzt vor die Fahrt verlegt. Weitere Platzierungen mit Einzelplätzen lagen im Mittel bei 0,5 ms. Die Einzelplätze vergrößern die gepackten Tabellen von rund 11 auf 30 KB. Ohne andere Passanten in der Welt braucht das Nähen beim ersten Ziel 160 bis 220 ms. Ein Bild kostet nah 0,2 bis 0,3 ms, außer Sichtweite unter 3 µs. Diese CPU-Messungen schließen das Hochladen auf die Grafikkarte aus.

## Prüfung

```sh
nice -n 18 npx vitest run src/world/finishCrowd --maxWorkers=1
```

Geprüft werden Lebenszyklus, geteilte Kleidung und ihre Freigabe, Runden, Budget, Haltungen ohne Durchdringung und alle Standplätze. Mit `STROM_ASSETS` gilt das für das DGM1, sonst für das Ersatzgelände.

Nach Änderungen an Strecke, Bauwerken, Pflanzen oder Figuren neu vermessen. `-t` wählt eine Strecke. Für die Neuberechnung der Paderborner Streifen mehrere Minuten einplanen. Der Abgleich beider Grafenberger Varianten kann mehr als eine Viertelstunde dauern.

Für die Grafenberger Bergrunde müssen die [Straßenfassaden](../../../tools/welcome/README.md#grafenberger-bergrunde) im verwendeten Datenordner liegen. Ein leeres Ausgabeverzeichnis wählen. Ohne die Fassaden überspringt die Vermessung diese Runde. Mit den Fassaden erfasst sie automatisch beide Varianten. Die Messreihen `grafenberg.*` und `grafenberg-offline.*` bleiben getrennt. Nur Plätze, die in beiden Varianten frei sind, kommen in die Tabelle.

Für die Seentour muss `paderborn/seentour.bin` vorliegen. Die Vermessung erfasst dann automatisch beide Gebäudevarianten und schreibt getrennte Messreihen für `seentour` und `seentour-offline`. Nur Plätze, die in beiden Varianten frei sind, kommen in die Tabelle. Für jeden Lauf einen leeren Ausgabeordner verwenden. Ohne Stadtmodell überspringt die Vermessung diese Runde.

```sh
mkdir -p .cache
export STROM_ASSETS="$HOME/.cache/strom-assets" STROM_CROWD_OUT="$(mktemp -d "$PWD/.cache/plaetze.XXXXXXXX")"
nice -n 18 npx vitest run src/world/finishCrowd/survey.test.ts --maxWorkers=1
STROM_CROWD_WRITE=1 nice -n 18 npx vitest run src/world/finishCrowd/zones.test.ts -t Rheinrunde --maxWorkers=1
nice -n 18 npx vitest run src/world/finishCrowd/zones.test.ts --maxWorkers=1
```

Am Haxterberg müssen die Plätze mit beiden Gebäudemodellen frei bleiben. Mit `paderborn/stadt.bin` im Datenpaket den ersten Vitest-Befehl durch diesen ersetzen. Beide Durchgänge verwenden dasselbe Raster. Im Protokoll müssen einmal `LoD2 package` und einmal `fallback` stehen.

```sh
STROM_FALLBACK=1 nice -n 18 npx vitest run src/world/finishCrowd/survey.test.ts -t Haxterberg --maxWorkers=1
```

Anschließend die beiden Befehle für `zones.test.ts` mit `-t Haxterberg` ausführen. `STROM_CROWD_WRITE=points` erneuert nur die Einzelplätze und behält die Streifen. Die Läufe nacheinander starten, denn alle schreiben dieselbe Datei.

[coverage.test.ts](./coverage.test.ts) vergleicht die Platzierung mit und ohne Einzelplätze auf beiden Geländen und schlägt fehl, wenn die Abdeckung unter 42 % (Große Schleife) oder 50 % (Havelrunde) sinkt. Er braucht keine Vermessung. Dort fällt auch eine geänderte Strecke auf, weil die Tabelle eine Prüfsumme jeder Strecke enthält. Neue Pflanzen, Bauten oder Figuren erkennt die Prüfsumme nicht.

Der letzte Befehl prüft die Tabelle an anderen Stellen als der Generator und dazu die tatsächlichen Standplätze.

## Grenzen

- Die Testfahrt auf der Löricker Runde mit Zeitziel, Dämmerung und simulierten Messwerten lief auf dem M1 mit durchschnittlich 58,2 Bildern pro Sekunde. Eine einzelne Testfahrt belegt keine Mindestbildrate.
- Außerhalb von Grafenberg und Seentour gilt die Tabelle für die Welt mit vollständigem Datenpaket. Im Ersatzgelände prüft das Modul nur Höhe und Neigung, einzelne Büsche können dort im Weg stehen.
- Einzelplätze liegen meist einen Meter auseinander. Ob die Reihen natürlich wirken, ist noch am Bildschirm zu prüfen.
- Hunde, Picknicks und Fans sind mitgeprüft. Bewegte Fahrzeuge abseits der Fahrbahn zählen nur mit ihrer Lage beim Aufbau der Szene.
- Auf Wiesen reicht das Gras bis zur halben Wade.
