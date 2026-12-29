# RideEngine

Der Kern benötigt nur TypeScript/ES2022. Die Anwendung liefert eine glatte, deterministische
Funktion `gradeAt(distanceM)` in Prozent und zeitlich bereinigte Sensordaten. Uhr,
Start/Pause, Streckenwahl und Speicherung bleiben bei der Anwendung.

## Zeit und Messwerte

`new RideEngine({ weightKg, bikeKg, ftp }, gradeAt)` startet im Stand bei Sekunde 0 mit
leerem Protokoll. `advance(dtSeconds, input)` behandelt die Messung als gültig für das gesamte
Intervall. Bei einem Wechsel das Intervall am Messzeitpunkt teilen. Während Pausen und bei
unbekannter Leistung keine Zeit übergeben. Nach dem Fortsetzen den Zeitbezug neu setzen.
`advance(0, input)` ändert nichts. Im Standardmodus `continuous` der Probefahrt zählt
**0 W** auch im Stand zur aktiven Zeit. Bei Fahrten mit der Rolle verwendet die App
`advance(dtSeconds, input, 'moving')`. Ohne Leistung und ohne gemessenen Tritt zählt
nur die Zeit bis zum Stillstand. Das Ausrollen gehört zur Fahrt. Auf einem Gefälle
kann das Rad ohne Antrieb beschleunigen. Nach dem Halt wartet die App auf ein neues
Tretsignal und erfasst die Wartezeit als Pause.

- `frame` und der Rückgabewert von `advance` zeigen die letzte Messung und die bisherigen
  Summen einschließlich der angebrochenen Sekunde. Arbeit in kJ ist das Integral der
  Eingangsleistung vor Antriebsverlusten. Mittelwert und Zonenzeiten berücksichtigen 0 W.
- `samples[i]` endet bei Sekunde `i + 1`. Leistung, Trittfrequenz, Puls und Rollentempo sind zeitgewichtete
  Mittel der jeweiligen Sekunde. Ein optionaler Kanal fehlt, wenn er zeitweise ausfiel.
  `trainerSpeedKmh` darf zwischen 0 und 200 liegen und beeinflusst die Fahrphysik nicht.
  Position, virtuelles Tempo (`speedMps`), Steigung und Summen gelten am Sekundenende. Spitzenleistung
  und Zonenzeiten stammen direkt aus den Eingabeintervallen. Frames sind schreibgeschützt.
- Alle Zahlen müssen endlich sein. Fahrergewicht, FTP und ein angegebener Puls müssen positiv
  sein, Radgewicht, Zeit, Leistung und Trittfrequenz mindestens null. Ungültige Werte führen
  zu einem `RangeError`. Fehlende optionale Werte einfach weglassen. Um bei versehentlich
  übergebenen Zeitstempeln den Speicher zu schützen, akzeptiert ein einzelner Aufruf bis
  zu 86.400 Sekunden. Die Fahrt kann länger dauern.

## Wiederaufnahme

```ts
const saved = ride.snapshot()
const resumed = RideEngine.restore(saved, gradeAt)
```

`RideSnapshot` ist JSON-fähig und enthält Version, Konfiguration, Live-Frame, Samples und die
angebrochene Sekunde. Die Anwendung speichert die Streckenkennung separat und übergibt beim
Laden dasselbe Profil. Die Unterbrechung erzeugt keine Messwerte.

Zum inkrementellen Speichern lässt `ride.snapshot(n)` die ersten `n` bereits gesicherten
Samples aus. Neue Samples und Zustand gemeinsam sichern. Beim Laden die ausgelassenen
Samples chronologisch als drittes Argument an `RideEngine.restore` übergeben. Die Engine
hält pro voller Sekunde einen Frame im Speicher.

## Leistungszonen

`zoneSeconds[0]` erfasst 0 W. Für Zonen 1–6 gelten inklusive Obergrenzen von 55, 75, 90,
105, 120 und 150 % der FTP. Zone 7 beginnt darüber. `powerZone` prüft ohne Rundung.
`zone2` liefert die kleinste und größte ganze Wattzahl im Intervall (55 %, 75 %].
Bei 200 W FTP sind das 111 bis 150 W.

[Coggan](https://www.trainingpeaks.com/blog/power-training-levels/) definiert für Zone 7
keinen festen FTP-Wert. Die Grenze bei 150 % ist eine Rechenkonvention nach
[Allen und Stevenson](https://www.trainingpeaks.com/blog/how-to-interpret-power-data-and-what-to-do-with-it/).

## Virtuelle Fahrt

Geschwindigkeit, Weg und Höhengewinn sind Modellschätzungen. Das vereinfachte Modell folgt
der Leistungsbilanz von [Martin et al. (1998)](https://pubmed.ncbi.nlm.nih.gov/28121252/)
und den [Gleichungen des MIT, Folie 7](https://ocw.mit.edu/courses/es-010-chemistry-of-sports-spring-2013/359e8791459643970a1c4bdbd563f465_MITES_010S13_lec6.pdf#page=7).
Für die Gesamtmasse `m` und `θ = atan(gradePercent / 100)` wirkt der Widerstand
`m g (sin θ + Crr cos θ) + ½ ρ CdA v²`. Der Weg folgt der Fahrbahn, der Anstieg summiert
nur positive Beiträge `ds · sin θ`.

Die Simulation löst die Leistungsbilanz für die mittlere Geschwindigkeit in Schritten bis
50 ms. Eine begrenzte Antriebskraft ermöglicht das Anfahren ohne Division durch null.
Beim Ausrollen endet der Weg spätestens am Stillstand. Modellannahmen sind 220 N maximale
Antriebskraft, 97 % Wirkungsgrad, Crr 0,004, CdA 0,32 m², Luftdichte 1,225 kg/m³ und
g = 9,81 m/s². Wind, Lagerreibung und rotierende Massen sind nicht separat modelliert.

Optional begrenzt `limitAt(distanceM)` das Tempo in m/s vor engen Kurven. Das Rad bremst mit höchstens
2,2 m/s². Leistung, Arbeit und Rollensteuerung bleiben davon unberührt, nur virtuelles Tempo, Weg und
Zeit pro Runde ändern sich. `limitAt` steht beim Fortsetzen als viertes Argument von `restore`.
[cornerSpeed](../world/cornerSpeed.ts) leitet die Grenze aus dem Kurvenradius ab. Bisher nutzt sie nur die
Paderborner Runde. Ohne die Funktion rechnet die Engine unverändert.
