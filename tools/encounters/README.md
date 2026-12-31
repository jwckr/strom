# Begegnungen auf dem Radweg

[Die Tests](ride.test.ts) ergänzen die [statische Prüfung](../clearance/README.md). Sie laufen im Projektstamm ohne Browser und erzeugen keine Bilder. Die TypeScript-Konfiguration hier erbt die strikten Projekteinstellungen und nimmt die Tests in die Typprüfung auf.

```sh
npx tsc -p tools/encounters
npx vitest run tools/encounters --maxWorkers=1 --reporter=verbose
STROM_ASSETS="$HOME/.cache/strom-assets" npx vitest run tools/encounters --maxWorkers=1 --reporter=verbose
```

Ohne `STROM_ASSETS` verwendet [groundFor](ground.ts) das echte Ersatzgelände. Mit gesetztem Pfad liest es `terrain/rhine.bin`, `terrain/north.bin` die vier Höhenstreifen `fernrelief/0.bin` bis `3.bin` sowie `havel-terrain/grunewald-v1.bin`. Fehlende Dateien brechen den Test ab. Die beiden Läufe prüfen so auch, ob die Geländefilter geplante Radbegegnungen entfernen.

## Grafenberger Bergrunde

Die 33 Begegnungen umfassen 38 Räder. Der Test fährt ihre Bahnen mit 5, 12 und 22 m/s ab und prüft auch den Versatz am Rundenwechsel. Er umfasst 72 Spaziergänger, 18 Läufer, zehn Sitzende und 24 Wartende aus [demselben Modell wie in der Fahrt](../../src/grafenberg/people.ts). Die [Wasservögel](../../src/zoopark/index.test.ts) und der [Segler](../../src/wolfsaap/index.test.ts) haben eigene Umlaufprüfungen.

## Berliner Havelrunde

[Die Prüfung der Berliner Begegnungen](berlin.ts) führt die Bewegungsräume aller 127 Personen sowie des Hundes und seiner Leine über den gesamten Fahrkorridor. Auch der letzte Wegabschnitt zur Startlinie wird geprüft.

Die Fahrzeugprüfung liest Position und Neigung der im Spiel platzierten Fahrzeuge. Sie prüft in überlappenden Sichtbereichen in Schritten von 125 ms die beiden Fahrtrichtungen auf der AVUS über 20 Sekunden, geparkte Autos und die Verkehrsströme in Westend und Eichkamp über 40 Sekunden sowie einen ganzen Umlauf der S-Bahn am Messedamm über 112 Sekunden. Jede Fahrzeughülle umfasst zusätzlich einen halben Zeitschritt in beide Fahrtrichtungen. Diese Stichproben ergänzen die feste Geometrieprüfung. Sie decken keine beliebigen Zeitkombinationen aller Fahrzeuge untereinander ab.

## Paderborner Seentour

Der [Test](paderborn.ts) verwendet dieselben 84 Wege und 18 Gehwegabschnitte wie die 3D-Szene. Er prüft 81 Spaziergänger, 21 Läufer und 14 Sitzende einschließlich der Wendepunkte. Der [Modultest](../../src/paderborn/lakeLife/index.test.ts) erfasst außerdem die Karosserien aller 149 geparkten Autos.

## Haxterberg und Almetal

[Die Prüfung der Paderborner Passanten](paderborn.ts) führt alle Gehenden, Laufenden, Stehenden und Sitzenden sowie drei Hunde mit Leine über den ganzen Fahrkorridor. Die parkenden Autos stehen fest. Sie gehören zur [statischen Prüfung](../clearance/README.md), die dafür alle Plätze auf einmal zeigt.

## Befund auf 8c2a5c3

Alle Radbegegnungen blieben mit beiden Höhenmodellen frei. Die Tabelle zeigt die kleinste Reserve zwischen den Hüllkörpern je Kurs in Metern. Die drei Geschwindigkeiten beziehen sich auf den Spieler. Ein Paar zählt als eine Begegnung mit zwei Rädern.

| Kurs                | Begegnungen | Räder | Freie Zeitwahl | 5 m/s | 12 m/s | 22 m/s |
| ------------------- | ----------: | ----: | -------------: | ----: | -----: | -----: |
| Rheinrunde          |          14 |    15 |          0,285 | 0,371 |  0,354 |  0,348 |
| Löricker Runde      |          19 |    21 |          0,287 | 0,372 |  0,353 |  0,349 |
| Große Rheinschleife |          46 |    50 |          0,057 | 0,125 |  0,101 |  0,123 |

Die engste zeitgleich gefahrene Begegnung lag bei 12 m/s auf der Großen Rheinschleife nahe 8.653 m. Bei der Wiederholung mit dem Hollandrad blieben zwischen den seitlichen Projektionen der animierten Modelle rund 0,357 m. Die deutlich kleinere Reserve bei freier Zeitwahl nahe 17.095 m kombiniert Positionen, die sich schon 0,55 s nach Auslösung bei normalem Tempo gar nicht gleichzeitig erreichen lassen.

Je Stadtrunde wurden 40 Gehende und Laufende sowie 246 stehende oder sitzende Personen geprüft. Auf der Großen Rheinschleife waren es 60 Passanten und 18 Fans, darunter sechs Wartende. Auch die Fahrzeugprüfung blieb frei. Es gab keinen Grund, Wege, Besetzung oder Sichtbarkeit zu ändern.

Die 23 Tests dauerten unter Linux mit Node 26 und einem Vitest-Worker rund 12 s mit Ersatzgelände und 14 s mit Cache. Der maximale Speicherbedarf eines Prozesses lag laut `/usr/bin/time -v` bei 405 bzw. 654 MiB.

## Messung

- [Fahrräder](bikes.ts) verwenden die echte [Verkehrssteuerung](../../src/cycling-life/traffic.ts). Ein Halt am Beginn jeder Begegnung lässt alle Räder ihren ganzen Weg durchfahren. Die Prüfung kombiniert die Posen bei 40 Hz mit Fahrlinienpunkten im Abstand von höchstens 20 cm. Der [Segmentindex](../../src/world/fallback/segments.ts) liefert alle nahen Streckenäste. Das Aktivierungsfenster von 156 m mit etwas Zugabe verhindert, dass die Gegenlinie am gemeinsamen Deich als gleichzeitig erreichbarer Rückweg zählt. Bei jedem Paar muss auch die seitlich versetzte zweite Person am Spieler vorbeifahren.
- Die Projektionen berücksichtigen die tatsächliche Ausrichtung der Lenker, Steigung und Schräglage. Für beide Athleten in kräftiger Statur werden die verformten Modellpunkte im Sprint und beim Trinken bis zur maximalen Neigung von 0,23 rad berücksichtigt. Die Hülle reserviert links 60 cm, rechts wegen der Trinkbewegung 75 cm. Die fünf fremden Radmodelle liefern je 32 Nahposen mit 1,5 cm Zugabe. Längs bleiben weitere 25 cm für die zeitlichen und räumlichen Abtastschritte.
- [lap](bikes.ts) fährt bei 20 Hz über den Rundenschluss bis 140 m in die nächste Runde. Pro Fahrt wird die engste Begegnung bei weniger als 3 m Längsversatz mit den animierten Punkten beider Modelle nachgemessen. Der Spieler fährt dabei mit 90 U/min und voller Anstrengung. `gap` ist die Reserve der Hüllkörper auf einer trennenden Achse. `lateral` ist der kleinste seitliche Abstand der Modellprojektionen in dieser Wiederholung.
- **Überholen** wird gesondert simuliert. Der Fahrplan auf `8c2a5c3` enthält auf dem Radweg ausschließlich Gegenverkehr. Die symmetrische Hülle der anderen Fahrräder deckt auch die umgekehrte Fahrtrichtung auf derselben versetzten Linie ab. Zusätzlich simulieren die Tests auf jedem Kurs bei Start und Ziel ein gleichgerichtetes Überholen mit 8 und 6 m/s. Sie unterscheiden 1,12 m Seitenversatz, eine absichtlich zu enge Passage bei 40 cm und eine Kreuzung auf verschiedenen Decks.
- [Menschen](people.ts) werden entlang jedes vollständigen Wegsegments einschließlich beider Wendepunkte erfasst. Der Radius von 1,05 m wird an den skalierten Modellpunkten mit Schritten, Drehungen und Sitzposen kontrolliert. Für Fans gelten die [bereits am Modell geprüften Radien](../../src/supporters/index.test.ts) von 92 cm bzw. 1,86 m mit Fahne. Eine Kontrollroute schickt einen Läufer quer über das letzte Segment einer geschlossenen Runde.
- [Fahrzeuge](vehicles.ts) verwenden die lokalen Geometriegrenzen und Weltmatrizen aus den Live-Updates bei 10 Hz. Auf den Brücken decken überlappende Beobachter je mindestens einen Umlauf ab. Jeder rund 25 m lange Abschnitt muss Straßenverkehr in beiden Richtungen zeigen. Stadtbahn, kompletter Fährzyklus samt Radgruppen und Autos sowie Anflug 05L werden separat erfasst. Für die Schifffahrt werden alle drei Rümpfe in beiden Fahrrinnen alle 4 m ausgerichtet. Die Längenzugaben überbrücken die halben Abtastschritte.
- [sweep](sweep.ts) prüft Personen und Fahrzeuge in begrenzten Gruppen mit [passages](../clearance/passages.ts) gegen die gesamte höhenabhängige Fahrspur, beidseits 85 cm und von −15 cm bis 2,20 m. Eine Meldung nennt Modell bzw. Person und die betroffenen Segmentanfänge in Metern.

Die Prüfung sucht mögliche sichtbare Überschneidungen des eigenen Rads und Fahrers. Eine Überschneidung der Hüllkörper wäre zunächst ein Anlass zur Nachmessung an der konkreten Pose. Zeitlich abgetastete Bewegungen, CPU-Posen und vereinfachte Hüllen liefern keinen Beweis für jede Animationsphase oder Shader-Verformung. Kameras und Begegnungen der anderen Verkehrsteilnehmer untereinander liegen außerhalb dieser Prüfung.
