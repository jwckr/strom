# Vier Fahrten am Rhein und in Berlin

Aufnahme unter Linux mit Chrome 159, ANGLE/Vulkan und einer NVIDIA-Karte. Grundlage sind die geprüften lokalen Streckendaten und das damalige Kameramodell der Produktseite. Der [Nachbau](README.md) beschreibt die Abhängigkeiten und alle Befehle.

## Bildauswahl

| ID        | Runde | Start in m | Szenenzeit in s | Licht     | Motiv                                                                         |
| --------- | ----- | ---------: | --------------: | --------- | ----------------------------------------------------------------------------- |
| rhein     | city  |         48 |             169 | Tag       | Kasematten mit Terrassen, Rheinturm und Rheinkniebrücke                       |
| grunewald | havel |     15 420 |             227 | Tag       | Havelchaussee am Stößensee, Baumkronen, Ufer und Fachwerk der Stößenseebrücke |
| bruecke   | city  |      8 530 |             298 | Dämmerung | Tonhallenufer, Oberkasseler Brücke, Laternen und Rheinsilhouette              |
| messedamm | havel |     20 590 |             155 | Dämmerung | Anfahrt zum Messedamm mit beleuchtetem Zugang Messe Süd und AVUS-Tribüne      |

Die beiden Düsseldorfer Einstellungen beginnen an denselben Stellen wie die Standbilder. In der ersten Berliner Probe ab 22 120 m fuhr kurz nach der neunten Sekunde ein entgegenkommendes Rad zwischen Kamera und Fahrerin. Die Begegnung wird durch die Station ausgelöst. Die ursprüngliche Messedamm-Position bei 20 790 m liegt in einer engen Kurve. Nach der Kurve blieb lange nur die Straße im Blick. Für die endgültige Auswahl wurden 182 Berliner Blickpunkte auf der Havelrunde verglichen. Die neuen Berliner Motive bekommen eigene Startbilder und Lichtwerte. Position und Größe der Fahrerin im Bild bleiben gleich.

## Bewegung, Kontakt und Licht

Für jedes Bild berechnet die reale 3D-Welt die aktuelle Station, Straßensteigung und Sichtlinie. Die Kamera übernimmt die Projektion aus `entdecken/frame.ts` und wird in Radkoordinaten montiert. Der Renderadapter setzt die Kurvenneigung der Schattenspenderin auf null, wie im transparenten WebGL-Modell. Der Fahrmodus erhält die Schärfe in der Ferne. Die HDR-Beleuchtung, Farbkorrektur, beweglichen Figuren und Wasseroberfläche stammen aus der Fahrt.

Die Sonnenkamera sieht über eine zusätzliche Three.js-Ebene die vollständige animierte Fahrerin mit Rad, die Filmkamera nur die Umgebung. Die Schattenkarte entsteht für jedes Bild neu. Die originalen weichen Kontakte und die beiden Reifenkontakte liegen in Fahrradkoordinaten. Der Scheinwerfer beleuchtet die Fahrbahn. Die beiden Leuchtpunkte am Rad sind aus dem Zeichenbereich entfernt. In der Dämmerung enthält nur das Vordergrundmodell das sichtbare Rücklicht.

Die Probe mit Rad verwendet `mount()`, `placement()` und die zum Zeitstempel gehörige Pose der Produktseite. Die Lichtspur enthält die Sonnenrichtung, die Himmels- und Bodenfarben, Belichtung und die lokale Lampenbeleuchtung jeder Aufnahme. Vor allem bei der Anfahrt auf die Brücke ändert sich die Lampenfarbe auf dem Trikot sichtbar. Die Lichtspur enthält wie das vorhandene Vordergrundmodell keine zusätzliche dynamische Abschattung des Trikots durch Bäume.

## Prüfung und Grenzen

- Der Aufnahmeprozess kontrolliert je Frame die Tiefentextur der HDR-Szene auf einem Raster von 96 × 144 Punkten im Vordergrundausschnitt. Er rekonstruiert die Geometrie in Radkoordinaten. Treffer über acht Zentimetern Höhe auf der Kameraseite mit mehr als fünf Zentimetern Seitenabstand lösen eine Prüfung aus. Das Raster kann dünne Objekte und transparente Geometrie ohne Tiefenschreibzugriff übersehen. Deshalb werden auch die Sequenzen mit aufprojizierter Fahrerin geprüft.
- Die Masterbilder entstehen in der Originalauflösung der WebPs mit vierfacher Multisampling-Kantenglättung, soweit vom Kontext unterstützt. Das Zwischenformat ist JPEG mit Qualität 1,0 für die Eröffnung und 0,98 für die übrigen Fahrten. Lanczos verkleinert die vollständigen Bilder auf 2304 × 960 und 1280 × 1280. Der Encoder schreibt H.264 in BT.709, 4:2:0 und ohne Ton. Die hier beschriebenen Filme enthielten noch keinen Übergang am Ende. Der Abschnitt [Schleifenende](#schleifenende) beschreibt die Ergänzung.
- Die Paketprüfung kontrolliert die Reihenfolge der MP4-Blöcke, Zeitstempel und Dauer aller Einzelbilder, eine einzelne Videospur, Auflösung und Pixelformat. FFmpeg dekodiert alle Frames. Die mittlere absolute Helligkeitsänderung zweier Nachbarbilder auf 288 Pixeln Breite wird je Film als Minimum und Maximum mit Bildnummer protokolliert. Das erkennt Standbilder und liefert Stellen für die Sichtprobe. Der größte Winkelschritt der Kamera wird aus den aufgezeichneten Quaternionen berechnet.
- Der Wiedergabetest spielt die fertigen MP4-Dateien in Chrome über die lokale Datei-API ab. Die echte WebGL-Fahrerin folgt dem Zeitstempel des Videobildes. Der Test zeichnet auch die gemeldeten ausgelassenen Bilder auf. Er ist eine Funktionsprüfung unter Linux. Eine Leistungsmessung im fertigen Seitenlayout oder auf dem M1 ist damit nicht verbunden.

Die Messwerte des ausgelieferten Pakets stehen in `evidence/summary.json` und `evidence/review-playback.json`. Die Prüfsummen gelten für diese Ausgabe.

## Ergebnis der Wiedergabe

Alle 3600 Bilder wurden dekodiert. Die Prüfung fand bei den 3592 Bildwechseln innerhalb der acht Filme keine Wiederholung. Alle Zeitstempel folgen dem Raster von 1/30 s. Die Tiefenprüfung meldete keinen Treffer. Licht und Kameradrehung stimmten in beiden Formaten je Szene exakt überein. Der größte gemessene Kameraschritt lag am Stößensee bei 0,1604° oder weniger pro Bild.

Die folgende Tabelle zeigt je Zelle Breitbild / Quadrat. Die letzten zwei Spalten zählen Bilder, die Chrome während der Wiedergabe verwarf. Im ersten Durchlauf wurde die Fahrerin erst mit dem laufenden Video gezeichnet und jedes Bild in ein 2D-Canvas kopiert. Im zweiten Durchlauf wurde die Fahrerin vor dem Start dreimal gezeichnet. Video und WebGL-Canvas lagen getrennt übereinander. Nur alle zwei Sekunden entstand ein Kontrollbild. Die JPEG-Kodierung dieser Stichproben erfolgte nach der Fahrt.

| Ort       | Dateigröße in MB | Erster Durchlauf | Mit vorbereiteter Fahrerin |
| --------- | ---------------: | ---------------: | -------------------------: |
| rhein     |     12,01 / 9,94 |          22 / 25 |                      2 / 2 |
| grunewald |     12,00 / 9,94 |          26 / 25 |                      2 / 0 |
| bruecke   |     12,00 / 9,94 |          25 / 27 |                      3 / 4 |
| messedamm |     12,00 / 9,94 |          26 / 21 |                      0 / 0 |

Insgesamt meldete Chrome beim ersten Durchlauf 197 verworfene Bilder und beim zweiten 13 von 3600. Da sich mehrere Faktoren und die Rechnerlast unterscheiden, lässt sich der Effekt keiner Einzelmaßnahme zuschreiben. Der erste Lauf ist im gelieferten Ordner unter `comparison/` dokumentiert. Die aktuellen Prüfwerkzeuge erzeugen den zweiten Durchlauf. `largestGap` in `evidence/review-playback.json` bezeichnet den größten Abstand in Frame-Nummern zwischen zwei Videorückrufen. Verpasste Rückrufe und verworfene Videobilder sind getrennte Messgrößen.

## Schleifenende

Die Filme sprangen am Ende um 112,5 m zurück. Die Bilder 430 bis 449 blenden weich auf 20 neu gerenderte Bilder unmittelbar vor Bild 0 über. Der Vorlauf stammt aus derselben Szene mit fortlaufender Position, Szenenzeit und Kurbelstellung. Schatten, Lichtkegel und Lichtspur laufen daher durch. Die 450 Rohbilder je Film blieben unverändert.

Das am Ende des Vorlaufs erneut gerenderte Bild 0 weicht im Mittel um höchstens 0,017 Graustufen vom Original ab. Kamera und Licht sind exakt gleich.

Mittlerer Helligkeitsunterschied von Bild 449 zu Bild 0 auf 288 Pixeln Breite, in Klammern der Median der zehn benachbarten Schritte:

| Film           |       Vorher |      Nachher |
| -------------- | -----------: | -----------: |
| rhein-wide     | 19,98 (6,10) |  6,77 (6,01) |
| rhein-tall     | 16,64 (4,08) |  4,54 (4,04) |
| grunewald-wide | 35,05 (7,29) | 10,67 (9,94) |
| grunewald-tall | 34,43 (9,16) |  9,83 (9,33) |
| bruecke-wide   | 37,06 (2,10) |  2,78 (2,26) |
| bruecke-tall   | 48,45 (2,36) |  2,81 (2,28) |
| messedamm-wide | 19,84 (2,68) |  2,61 (2,45) |
| messedamm-tall | 24,00 (3,26) |  2,95 (2,80) |

- Jedes der 3600 Filmbilder gleicht seiner eigenen Vorlage am stärksten, auch über die Naht hinweg. Kein Bild fehlt, wiederholt sich oder ist verschoben.
- Die Bilder 0 bis 400 sind in allen acht Filmen bitgleich zum vorherigen Satz, die daraus erzeugten Poster bytegleich.
- Im Laub am Stößensee sinkt der SSIM zur Vorlage am Ende der Blende auf 0,77 bis 0,79. Zu Beginn des Breitbilds liegt dasselbe Motiv bei 0,84 bis 0,89. Die Blätter sind dort bei gleicher Datenrate etwas weicher.
- Chrome spielte alle acht Filme mit der Fahrerin und der neuen Lichtspur bis Bild 449 ab. Von 3600 Bildern verwarf es eines, der größte Abstand zwischen zwei Rückrufen lag bei zwei Bildern. Der Sprung zurück auf Bild 0 in einer laufenden Schleife gehört zur Prüfung der Seite.
- Der Zähler `N` des FFmpeg-Filters `blend` beginnt in Version 8.0.1 bei 1. Die Kurve verwendet deshalb den Zeitstempel. Ein Test vergleicht alle 450 Bildpaare mit der Kurve der Lichtspur.

## Unterbrochene Vorläufe am 28. Dezember 2026

Zeitangaben in Ortszeit der Aufnahme (MEZ). Keiner der abgebrochenen Läufe liefert Bilder für das Paket.

| Uhrzeit      | Beobachtung                                                                                                                    | Reaktion                                                                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| 11:01        | Erste Probe mit `ReferenceError: lampRider is not defined`                                                                     | Aufnahmeadapter auf die aktuellen, in `own` gebündelten Lichtwerte umgestellt.                                                       |
| 11:08:37     | Exit 143 bei der Motivsuche. Playwright meldete `ENOENT` am temporären Pfad unter `/proc`.                                     | Pfad an die innere Aufnahmeshell gebunden. Ganze Berliner Motivsuche erneut ausgeführt.                                              |
| 11:15:42     | Der GPU-Wächter beendete die Brückenfahrt mit `Stopping render: system memory pressure`. Letzte Messung 15,12 % Speicherdruck. | Datenmenge der Zwischenbilder verringert und den kompletten Lauf verworfen.                                                          |
| ca. 11:18:40 | Drei wartende Befehle mit Exit 143 vor dem ersten GPU-Eintrag.                                                                 | Einzelne Reservierungen über denselben Wächter.                                                                                      |
| 11:21:14     | Exit 143 beim Formatwechsel der Brücke, ohne Abbruchmeldung des Wächters. Letzte Messung 55 °C, 981 MiB, 0 % Speicherdruck.    | Erneute Aufnahme beider Formate in separaten Läufen.                                                                                 |
| ca. 11:25:50 | Exit 143 beim Warten auf die GPU für das Brücken-Breitbild.                                                                    | Die sechs verbliebenen Aufnahmebefehle in einer sequenziellen Bash-Sitzung als Nutzerdienst mit unverändertem GPU-Wächter gestartet. |

Exit 143 deutet auf SIGTERM hin. Die Protokolle enthalten keine Herkunft des Signals. Beim Nutzerdienst endeten später auch die wartenden `systemd-run --wait`-Clients mit diesem Status. Renderprozess und Kodierung im Dienst liefen weiter.

Um 12:01 Uhr schloss der GPU-Wächter die Aufnahme von `messedamm-wide` regulär mit allen 450 Bildern ab. Beim Einlegen einer angeforderten GPU-Pause wurde das laufende äußere Shellskript verändert. Die Shell las danach am alten Dateiversatz weiter und meldete `en: command not found`. Die vor diesem Fehler vollständig geschriebene Aufnahme wurde separat geprüft und kodiert. Für künftige Pausen zwischen Aufträgen das aufrufende Skript vor dem Start mit einem Haltepunkt versehen.

Um 12:15:24 Uhr stoppte der Wächter den ersten separaten Aufruf für `messedamm-tall` noch vor Abschluss der Chrome-Probe mit `Stopping render: system memory pressure`. Der letzte Messwert lag bei 16,24 %. Die Aufnahme begann mit einem eigenen neuen Wächterlauf von vorn.
