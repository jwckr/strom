# Dauertest für alle Strecken

Im Projektstamm mit Node ab 22.12 und den Abhängigkeiten aus `npm ci` ausführen.

```sh
npm test -- tools/endurance --maxWorkers=1
STROM_ENDURANCE=1 npm test -- tools/endurance --maxWorkers=1 --reporter=verbose
npx tsc -p tools/endurance
```

Der erste Aufruf prüft die kurzen Fälle, die auch in `npm test` laufen. Der zweite
ergänzt je eine Trainer- und eine Demofahrt pro Strecke. Mit `-t 'long · trainer'` lässt sich eine Fahrt auswählen.
Die Zeit läuft ab einer festen UTC-Startzeit mit vier ungleichmäßigen Ticks je
Sekunde. Das Limit pro Fahrt entspricht 3 m/s im Mittel und 90 s Testlaufzeit.

Die Tabelle zeigt die aktive Fahrzeit aller zwölf Simulationen.
Trainerfahrten beginnen bei 43 % der Runde. Demos starten bei Meter 0 mit
parallel sendender Rolle.

| Strecke    | Sensoren im Trainerbetrieb                  | Trainer, 3 Runden        | Demo, 2 Runden       |
| ---------- | ------------------------------------------- | ------------------------ | -------------------- |
| city       | VANRYSEL-HT ohne Kadenz und Puls            | 27,455 km in 3.219,665 s | 18,307 km in 2.135 s |
| north      | FTMS mit Kadenz und Puls                    | 39,683 km in 4.591 s     | 26,453 km in 3.068 s |
| long       | VANRYSEL-HT ohne Kadenz, separater HRS-Gurt | 110,717 km in 12.677 s   | 73,812 km in 8.447 s |
| grafenberg | VANRYSEL-HT ohne Kadenz, separater HRS-Gurt | 66,133 km in 7.983 s     | 44,092 km in 5.263 s |
| havel      | VANRYSEL-HT ohne Kadenz, separater HRS-Gurt | 66,400 km in 7.916,706 s | 44,270 km in 5.290 s |
| haxterberg | VANRYSEL-HT ohne Kadenz, separater HRS-Gurt | 73,590 km in 9.316,911 s | 49,063 km in 6.197 s |
| seentour   | VANRYSEL-HT ohne Kadenz, separater HRS-Gurt | 77,632 km in 8.865 s     | 51,758 km in 5.917 s |

Die simulierten Bluetooth-Benachrichtigungen gehen durch `Workout.pair` und die
echten Parser. Die D100-ähnlichen Pakete enthalten Geschwindigkeit, Watt und zehn
undeklarierte Bytes. Die Leistung variiert mit Aufwärmen, Intervallen, Steigung
und Freilauf. `RideEngine` und `Circuit` bestimmen die Bewegung.

Wie der Browser behält die Simulation den Startpunkt pro Strecke im lokalen Speicher. Beim Nachspielen eines Absturzes prüfen wir den Meter schon vor dem Laden der offenen Einheit. So kann die Wiederherstellung aus dem Fahrtenbuch einen verlorenen Startpunkt nicht verdecken. Jede Testfahrt hat einen eigenen Speicher.

Pro Fahrt sind vier Unterbrechungen vorgegeben.

- 30 s Pause nach 300 s
- Absturz im Tick der 5-km-Marke, 97 s später aus dem Journal fortgesetzt, ohne Verlust
- 45 s Pause im Tick der 10-km-Marke
- Absturz nach der ersten Runde mit 3 bis 5 s ungesicherter Fahrt, 61 s später fortgesetzt

Hinzu kommen die automatischen Pausen im Trainerbetrieb. In 20 Sekunden Freilauf
kann das Rad am Anstieg zum Stehen kommen. Im Referenzlauf passiert das einmal auf
der Rheinrunde, dreimal an der Havel und dreimal am Haxterberg. Die Uhr zählt bis
zum Stillstand. Erst der nächste Tritt setzt sie fort. Damit können sich die
Sekundengrenzen von Sensor und Aufzeichnung gegeneinander verschieben.

Eine zweite `RideEngine` erhält dieselben Messwerte ohne Journal, manuelle Pausen
und Abstürze. Der Test vergleicht jeden Tick mit der ungestörten Fahrt. Für jede
aufgezeichnete Sekunde berechnet er die Anteile der Eingabewerte aus den aktiven
Zeitintervallen. Zusätzlich müssen Fahrzeit und Pausen auf die Millisekunde die
verstrichene Zeit ergeben. CSV und TCX behalten auch die Mikrosekunden eines
Stopps zwischen zwei Ticks.

## Trinkmarken

Der Test sagt jeden Griff zur Flasche (`bottleMovesMs`) aus der ungestörten Fahrt voraus:
den ersten ab 150 s, in der Demo ab 24 s, jeden weiteren 325 bis 471 s nach dem letzten.
Lässt die Strecke ihn nicht zu, folgt der nächste Versuch 2 s später. Ob sie ihn zulässt,
entscheidet `DrinkSequence`. Den Zeitplan rechnet der Test selbst.

Er vergleicht Marken und Trinkbewegung nach jedem Tick und nach beiden
Wiederherstellungen, die Marken auch in jeder Sicherung und in der fertigen Fahrt. Vor
jedem Absturz muss es mindestens eine Marke geben, nach dem letzten mindestens eine neue.

Einen Griff in den ungesicherten Sekunden vor einem Absturz
prüft ein kurzer Fall in `journal.test.ts`. Dort schreibt das Journal verzögert oder
bestätigt zu spät, während weitere Griffe folgen. Jede Sicherung darf nur die Marken bis
zu ihrem eigenen Zeitpunkt enthalten.

## Zeitpunkte der Sicherungen

Die App sichert bei jeder Pause, in dem Tick, der eine 5-km-Marke überfährt, und sonst
5 s nach der letzten Sicherung. Eine Marke verschiebt damit das 5-s-Raster, meist auf
einen Bruchteil einer Sekunde. `Math.floor(seconds / 5)` ergibt deshalb weder die Zahl
noch die Zeitpunkte der Sicherungen.

Der Test sagt jede einzelne Sicherung voraus und liest sie aus der Datenbank. Eine
fehlende, doppelte oder zusätzliche Sicherung lässt ihn scheitern. An jeder Marke lädt er
die ganze Fahrt und vergleicht sie mit dem Stand dieses Ticks. Nach keinem Tick dürfen
mehr als 5 s ungesichert sein. Liegt das Raster auf Bruchteilen, kann die Differenz
durch Rundung knapp unter 5 bleiben, etwa bei 2051,173 − 2046,173. Dann folgt die
Sicherung einen Tick später.

Jeder Test erhält eine eigene `fake-indexeddb`. Der Simulator wartet auf die
automatischen Schreibvorgänge. Kurze Fälle prüfen auch ungesicherte Sekunden nach
einem Absturz, Transaktionsabbruch, simulierte Speicherknappheit, Signalausfall,
rückwärts verstellte Uhren und Ausrollen bis zum Stillstand. Der Test liest CSV und TCX aus
den echten Download-Blobs in Node. Er benötigt weder BLE-Hardware noch
Browserprofil, WebGL oder Dateien mit Fahrtdaten.

## Pausenzeiten prüfen

```sh
npm test -- tools/endurance/timing --maxWorkers=1
```

Die drei Regressionstests laufen bei jedem normalen Testlauf. Nach 1 s Fahrt,
20 s ohne Tick, 3 s bis zur Fortsetzung und 1 s Fahrt müssen CSV und TCX bei
25 s enden. Früher endeten die Exporte im Trainerbetrieb bei 9,5 s und in der
Demo bei 5 s. Das konnte auch nach einer erneuten Sicherung in der Pause passieren.
Bei der Fortsetzung zählen jetzt die tatsächlich aufgezeichnete Trainingsdauer
und alle vorherigen abgeschlossenen Pausen. Damit verschieben weder ein später
Sensor-Timeout noch ein späterer Speicherzeitpunkt den Beginn der Unterbrechung.
