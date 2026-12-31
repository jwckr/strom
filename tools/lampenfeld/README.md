# Lampenfeld

Prüft, ob das Laternenlicht am Boden während der Fahrt an seinem Ort bleibt. Der Test liest die Lampen der Rheinstrecken, der Havelrunde und beider Paderborner Runden über die Ladewege der App. Für die Grafenberger Bergrunde ruft er den [Laternenbau](../../src/grafenberg/road.ts) direkt auf. Die Lichtpunkte hängen dort nur von der Fahrlinie und den vermessenen Abständen ab. Er braucht weder Browser noch Grafikchip.

```sh
STROM_ASSETS="$HOME/.cache/strom-assets" npx vitest run tools/lampenfeld/ride.test.ts --maxWorkers=1 --reporter=verbose
```

Ohne `STROM_ASSETS` läuft er auf dem Ersatzgelände. Mit `-t 'Löricker Runde'` läuft nur ein Kurs.

## Messung

[ride.test.ts](ride.test.ts) fährt jede Runde in Schritten von 1 m mit der Verfolgerkamera ab. Messorte sind der Boden unter jeder Lampe und die Fahrlinie. [model.ts](model.ts) bildet die Bodenrechnung aus [lamplight](../../src/world/lamplight.ts) mit denselben Konstanten und den hochgeladenen Texturdaten nach. Wer die Formel im Shader ändert, muss sie dort nachziehen.

- Bis 42 m Abstand zur Kamera darf sich kein Ort ändern. Dahinter ist nur die weiche Fernblende erlaubt, die auch die Leuchtpunkte haben.
- Das Raster muss mit der Summe über alle Lampen übereinstimmen, am Boden und auf der Kleidung.
- Die frühere Auswahl von fünf Lampen läuft als Gegenprobe mit und muss durchfallen.

## Rückseite der Ufermauer

Die Laternen der oberen Promenade stehen 1,1 m hinter der Mauerfläche. Ihr Licht erreicht nur Flächen, deren Ebene die Leuchtkugel sieht: voll ab 0,3 m davor (`globe`), gar nicht ab 0,3 m dahinter. Das gilt an jedem Ort und für jede Lampe. Entscheidend ist die Form der Fläche ohne Normalmap, sonst fingen einzelne geneigte Steine weiter Licht. Figuren und Fahrzeuge behalten ihre eigene Rechnung.

```sh
npx vitest run tools/lampenfeld/wall.test.ts --maxWorkers=1
```

[wall.test.ts](wall.test.ts) misst an den Dreiecken des Kais, bei 690 bis 780 m der Löricker Runde und der Rheinrunde. Der Test braucht keine Geodaten.

| Fläche                                          |                   Vorher |  Jetzt |
| ----------------------------------------------- | -----------------------: | -----: |
| Flussseite der Mauer, Licht der oberen Laternen | 0,60 im Mittel, bis 0,95 |      0 |
| Stadtseite der Brüstung                         |                 bis 0,96 | gleich |
| Pflaster und Mauerkrone, ganzer Kai             |                 bis 0,98 | gleich |

Die Laternen am Kai reichen in diesem Abschnitt nicht bis zur Mauer. Dort bleibt ihr nur das Dämmerlicht, wie vor der Umstellung auf das feste Raster. Es gibt weiterhin keinen Schattenwurf. Eine Wand zwischen Lampe und einer zugewandten Fläche hält das Licht nicht auf, etwa am Boden direkt vor dem Mauerfuß.

## Stand 27. Dezember 2026

1 entspricht dem vollen Licht unter einer einzelnen Laterne. DGM1.

| Kurs                | Lichtkegel |  Größter Sprung vorher | Nahbereich jetzt | Ferne jetzt | Hellster Punkt der Fahrlinie |
| ------------------- | ---------: | ---------------------: | ---------------: | ----------: | ---------------------------: |
| Rheinrunde          |        529 |  0,94 je m bei 2.307 m |                0 |  0,019 je m |                  0,91 → 0,91 |
| Löricker Runde      |        532 |  0,94 je m bei 2.307 m |                0 |  0,040 je m |                  1,40 → 1,40 |
| Große Rheinschleife |        142 |  1,00 je m bei 8.009 m |                0 |  0,030 je m |                  2,79 → 2,66 |
| Havelrunde          |        400 | 1,08 je m bei 20.554 m |                0 |  0,029 je m |                  1,01 → 1,01 |

Licht unter den Lampen der Rheinuferpromenade, Löricker Runde, bei Fahrerposition 600 / 620 / 640 / 660 / 680 m:

| Lampe bei | Vorher               | Jetzt                         |
| --------- | -------------------- | ----------------------------- |
| 656 m     | 0 / 0 / 1 / 1 / 0,87 | 1 / 1 / 1 / 1 / 1             |
| 672 m     | 0 / 0 / 0 / 1 / 1    | 0,98 / 1 / 1 / 1 / 1          |
| 704 m     | 0 / 0 / 0 / 0 / 1    | 0,82 / 0,94 / 1 / 1 / 1       |
| 736 m     | 0 / 0 / 0 / 0 / 0    | 0,56 / 0,73 / 0,87 / 0,97 / 1 |

Der Test sagt nichts über Bildrate, Farbwirkung oder den Schattenwurf der Lampen. Die Lichtkegel durchdringen wie bisher Wände und Möbel.

## Messung am fertigen Film

Der Test oben rechnet nur. [film.py](film.py) misst dasselbe im Bild. Es verfolgt Pflaster und Ufermauer an festen Orten. Es meldet, wenn dort das Licht umschaltet, wenn es unter einer Laterne fehlt oder wenn es auf einer Fläche liegt, hinter der alle Laternen stehen. Das ist ein Vergleich von Filmen, keine Freigabe. Es braucht `numpy` und `ffmpeg`, keinen Grafikchip, und liest die Filme nur.

```sh
LAMPEN_ORTE=/tmp/orte.json STROM_ASSETS="$HOME/.cache/strom-assets" npx vitest run tools/lampenfeld/film.test.ts --maxWorkers=1
python3 tools/lampenfeld/film.py /tmp/orte.json lampen-alt.mp4 lampen-neu.mp4
```

[film.test.ts](film.test.ts) schreibt Kamera, Laternen und Messorte aus dem App-Code. Ohne `LAMPEN_ORTE` wird es übersprungen. Ein einzelner Film genügt. Die Regeln rechnet `python3 tools/lampenfeld/test_film.py` ohne Film an Kunstdaten nach, die Messorte prüft [places.test.ts](places.test.ts).

| Prüfung                                                     | Meldung ab                                            |
| ----------------------------------------------------------- | ----------------------------------------------------- |
| Plötzlicher Sprung in 1,5 m Fahrt, Rot/Blau oder Helligkeit | 0,28 (ln), in der Gegenprobe erst ab etwa 1,4-fach    |
| Farbwechsel über 10 m Fahrt, Rot/Blau                       | 0,35 (ln)                                             |
| Fläche unter einer Laterne, muss beleuchtet sein            | ln(Rot/Blau) weniger als 0,5 über den Kontrollflächen |
| Mauer vor den oberen Laternen, muss dunkel sein             | ln(Rot/Blau) über −0,2                                |

Ein Befund (`*`) betrifft mehr als die Hälfte der Orte einer Fläche. Darunter gibt das Werkzeug nur einen Hinweis (`?`), und jeder Hinweis braucht eine Sichtprüfung:

| Hinweis                                                                           | Ab                    | Ruhige Flächen in den drei Filmen |
| --------------------------------------------------------------------------------- | --------------------- | --------------------------------- |
| Teil der Orte springt gemeinsam                                                   | 30 % der Orte         | bis 25 %                          |
| Teil der Orte hat das falsche Niveau                                              | 20 % der Orte         | 0 %                               |
| Helligkeit weicht in einzelnen Bildern ab, etwa Flackern oder dicht Vorbeigehende | 0,28 (ln)             | bis 0,11                          |
| Kameralage eines Abschnitts nicht prüfbar                                         | unter 5 Laternenköpfe | mindestens 15                     |

Welche Fläche dunkel sein muss, folgt in [places.ts](places.ts) nur aus Wandnormale und Lampenort, nicht aus der Lichtrechnung der App. Der Rückgabewert gilt für den letzten Film:

| Wert | Bedeutung                                                                                                                                                 |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Befund. An den genannten Flächen weicht das Bild messbar ab. „Kein Laternenlicht“ kann auch eine Verdeckung sein                                          |
| 2    | Keine Aussage: Hinweise, weniger als die Hälfte der Flächen je Oberfläche im Bild, falsche Kameralage oder springende Kontrollflächen. Sichtprüfung nötig |
| 0    | Kein Befund auf den Flächen im Bild. Ersetzt die Sichtprüfung nicht                                                                                       |

„Im Bild“ heißt: Der Ort liegt im Bildausschnitt, außerhalb von Fahrer und Scheinwerferkegel, und zwar mindestens einmal über 10 m Fahrt. Andere Verdeckungen kennt das Werkzeug nicht. Je Fläche druckt es, in wie viel Prozent der Bilder sie im Bild ist. Was davor oder danach geschieht, bleibt ungeprüft.

| Störung                  | Trennung                                                                                     |
| ------------------------ | -------------------------------------------------------------------------------------------- |
| Kamerafahrt              | Verglichen werden dieselben Orte, 10 m Fahrt auseinander                                     |
| Pflaster, feste Schatten | Rot/Blau, Helligkeit nur im kurzen Fenster. Zwischen zwei Filmen erst je Ort, dann gemittelt |
| Scheinwerfer, Fahrer     | Kegel und Umriss sind ausgenommen                                                            |
| Vorbeigehende            | Median über 9 Bilder und über alle Orte einer Fläche                                         |
| Kompression, Korn        | Halbe Auflösung. Kontrollflächen ohne Laternenlicht laufen mit                               |

Das Werkzeug verweigert die Aussage, wenn die Laternenköpfe in einem Abschnitt von etwa 15 m Fahrt im Median mehr als 3 px neben der berechneten Stelle liegen. In den drei Filmen sind es höchstens 1,2 px. Springen die Kontrollflächen selbst, druckt es die Werte noch, wertet sie aber nicht. Flächen unter 3 px Bildhöhe zählen nicht.

### Andere Laternen

Mit `LAMPEN_FAHRT=fahrt.json` misst es jede andere Aufnahme. Die Datei enthält `course`, `view` (`home` oder eine Fahrtkamera), `fps`, `aspect` und je Bild `metres` und `elapsed` (Sekunden der Szenenuhr). Beide Werte bei der Aufnahme mitschreiben. `home` bildet die Startansicht aus [renderer.ts](../../src/world/renderer.ts) nach und muss Änderungen dort folgen.

### Ergebnis für km 0,64

Drei Filme derselben Fahrt vom 27. Dezember 2026, je 510 Bilder, ab Bild 0 gezählt: `lampen-alt`, `lampen-neu` (festes Raster) und `licht-am-weg` (dazu c693e42, Licht nur auf zugewandten Flächen). Änderung über 10 m / in 1,5 m:

| Fläche                                  |                                  Alt |                 Neu |         c693e42 |
| --------------------------------------- | -----------------------------------: | ------------------: | --------------: |
| Laterne 616 m, Boden                    |                         −0,14 / 0,03 |       −0,11 / −0,03 |   −0,12 / −0,03 |
| **Laterne 652 m, Boden**                | **+1,02 / +0,54 bei 619 m, Bild 99** |        +0,10 / 0,05 |   +0,09 / −0,06 |
| Laterne 776 m, Boden                    |                         +0,17 / 0,16 |        +0,19 / 0,07 |    +0,19 / 0,05 |
| **Dieselbe Fläche, ln(Rot/Blau)**       |          **−1,73, wie unbeleuchtet** |               −0,63 |           −0,64 |
| Kontrollflächen, ln(Rot/Blau) im Median |                                −1,72 |               −1,72 |           −1,71 |
| Laternen 704 bis 768 m, Mauer           |                      bis 0,07 / 0,06 |     bis 0,21 / 0,06 | bis 0,20 / 0,16 |
| Dieselbe Mauer, ln(Rot/Blau)            |                      −1,03 bis −1,00 | **+0,79 bis +0,84** | −0,92 bis −0,78 |
| 19 Kontrollflächen, Boden               |                      bis 0,11 / 0,18 |     bis 0,11 / 0,18 | bis 0,12 / 0,16 |

- Der gemeldete Fehler ist im alten Film messbar und danach weg.
- `lampen-alt` fällt auch bei 776 m durch: Der Boden bleibt bei Fahrt 702 bis 736 m ohne Laternenlicht. Es ist derselbe Fehler, nur ohne Umschalten im Bild.
- `lampen-neu` fällt an allen fünf bewerteten Mauerflächen durch. Sie sind 6,2- bis 6,9-fach heller als im alten Film. Mit c693e42 ist der größte Teil dunkel, die Helligkeit liegt beim 1,1- bis 1,2-Fachen des alten Films. 23 bis 32 % der Orte je Fläche sind aber noch orange und ergeben Hinweise. In Bild 100 und 200 liegen sie auf den hellen Seiten der Mauerpfeiler.
- **Abdeckung:** Im Bild sind 3 von 17 Bodenflächen und 5 von 12 Mauerflächen, je Fläche in 12 bis 64 % der Bilder. Von den übrigen liegen 14 nicht oder kaum im Bild, 7 am Boden erscheinen flacher als 3 px. Für `licht-am-weg` heißt das Ergebnis deshalb „keine Aussage“ für den ganzen Abschnitt, nicht „bestanden“. Mit dieser Kamerafahrt ist der Wert 0 nicht erreichbar.
- Kompression: Mit den MJPEG-Zwischenständen ergibt Laterne 652 m +0,98 / +0,56 und −0,12 / −0,05.
- Gegenprobe Helligkeit: In die Messwerte von `licht-am-weg` eingesetzte Sprünge, sofern mindestens 20 Orte der Fläche zu sehen sind. 1,3-fach wird nie erkannt (0 von 128), 1,4-fach meist (117 von 128), 1,5-fach immer (128 von 128).
- Gegenprobe Teilfläche: Mit den unteren 30 oder 40 % der Mauerorte aus `lampen-neu` geben alle fünf Mauern in `lampen-alt` einen Hinweis, mit 20 % nur eine.
- Gegenprobe Flackern: Fällt das Licht bei 652 oder 776 m in 1 oder 2 von je 12 Bildern aus, folgt ein Hinweis.
- Gegenprobe Kamera: Eine um 36 Bilder versetzte zweite Hälfte, 18 Bilder Versatz nur bei Bild 180 bis 359 und 7 Bilder (etwa 2 m) über den ganzen Film werden abgelehnt.
- Gegenprobe Farbe: An der Mauer wird jeder Wechsel zwischen `lampen-neu` und einem der beiden anderen Filme erkannt, mit mindestens 1,37.

Prüfpunkte, alt neben neu:

|    Bild | Fahrer bei | Zu sehen                                           |
| ------: | ---------: | -------------------------------------------------- |
|      75 |      613 m | Laterne 652 m brennt. Alt ohne Lichtkreis, neu mit |
|      98 |      619 m | Alt blendet den Kreis ein                          |
|     110 |      622 m | Kreis in beiden Filmen fast gleich                 |
| 10, 230 | 596, 655 m | Ufermauer links alt dunkel, neu orange             |

```sh
ffmpeg -i lampen-alt.mp4 -i lampen-neu.mp4 -filter_complex "[0]select='eq(n,75)+eq(n,98)+eq(n,110)',crop=1000:250:0:210,tile=1x3[a];[1]select='eq(n,75)+eq(n,98)+eq(n,110)',crop=1000:250:0:210,tile=1x3[b];[a][b]hstack" -frames:v 1 vergleich.png
```

### Offen

- **Reste an der Ufermauer:** Die Mauerebene ist mit c693e42 dunkel. In `licht-am-weg` leuchten aber noch die Seiten der Mauerpfeiler und eine Fläche am Mauerfuß bis etwa 1,2 m Höhe orange, gut zu sehen bei Bild 100 links. In 0,4 m Höhe liegt ln(Rot/Blau) bei +0,2 bis +0,6, im alten Film bei etwa −0,9. Diese Flächen sind den Laternen zugewandt, und die Rechnung kennt keinen Schatten der Mauer. Das Werkzeug misst die Mauer erst ab 1,4 m Höhe. Die Pfeiler ergeben darüber einen Hinweis, der Mauerfuß bleibt ungeprüft und braucht eine eigene Entscheidung.
- **Verdeckungen** erkennt das Werkzeug nicht. Eine dauerhaft verdeckte Mauer sieht für es aus wie eine dunkle.
- **Langsame Änderungen der Helligkeit** ohne Farbwechsel sind nicht messbar. Über 10 m Fahrt ändern sich auch die Kontrollflächen um bis zu 0,62. Umgekehrt kann eine Blende aus völliger Dunkelheit als Sprung zählen, weil ihr Anfang im Verhältnis steil ist.
- **Schwellen** sind an diesen drei Filmen mit 30 Bildern je Sekunde bestimmt. Der gleitende Median zählt Bilder, nicht Sekunden. Andere Bildraten sind nicht erprobt. An der Mauer gibt es keine Kontrollfläche, weil überall Laternen nah genug stehen.
- **Filme nicht ganz gleich:** Spaziergänger stehen an verschiedenen Stellen, deutlich bei Bild 110 bis 170. Für die Messung unschädlich, für einen reinen Bildvergleich nicht.
- **Meterangaben:** Protokolliert sind nur Anfang und Ende. Der Verlauf dazwischen ist an den Laternenköpfen bestimmt, Restfehler im Median 0,9 px bei 800 px Breite, geschätzt etwa 1 m.
- Geprüft ist nur dieser Abschnitt in der Startansicht. Die Fahrtkameras sind vorbereitet, aber an keinem Film erprobt.
