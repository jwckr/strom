# Lokales Fahrtenarchiv

[Die API](./index.ts) arbeitet mit dem übergebenen [Journal](../journal.ts) und einem lokalen
`Blob` oder `File`. Sie nutzt die gzip-Streams des Browsers. Es gibt keine Netzaufrufe und
keinen Zugriff auf das aktuelle Profil oder Bluetooth.

Neuere Aufzeichnungen können mit `bottleMovesMs` die Startzeiten der Flaschenanimation in Millisekunden aktiver Fahrzeit enthalten. Beim Einlesen werden Abstände und Zeitgrenzen geprüft. Ältere Fahrten ohne diese Angaben bleiben lesbar. Ältere App-Versionen mit strikter Feldprüfung können ein Archiv mit diesem zusätzlichen Feld ablehnen. CSV und TCX enthalten keine Animationsdaten.

`startLight` hält die automatische Lichtstimmung vom Start fest: `day`, `sunset` oder `dusk`. Jede neue
Fahrt enthält das Feld. Es ist **abwärts inkompatibel**: App-Versionen, die es nicht kennen, lehnen das
ganze Archiv wegen eines unbekannten Feldes ab, sobald eine Fahrt darin `startLight` enthält. Dafür Strom
zuerst aktualisieren. In der anderen Richtung gibt es keine Einschränkung: Fahrten und Archive ohne das
Feld bleiben lesbar, das Licht ergibt sich dann aus der Startzeit. Andere Werte machen die Datei ungültig.

`forecastW` enthält die Leistung, die Strom vor dem Start für ein Pulsziel erwartet hat. Nur Fahrten mit
Freigabe und Prognose enthalten das Feld. Auch hier gilt: Ältere App-Versionen lehnen ein Archiv mit
diesem Feld ab. Fahrten ohne das Feld bleiben lesbar.

## Trainingsplan

`Session.workout` ist optional und enthält das Ergebnis von [`storeWorkout`](../../workout/README.md#speichern).
Das Journal übernimmt es mit jedem `append` in derselben Transaktion wie Messsekunden und Fahrtstand,
prüft es aber nicht. Archiv und Wiederherstellung übernehmen es vollständig und mit exakten Zahlen.

- Vor jedem `append` `session.workout = storeWorkout(state)` **ersetzen**, im selben synchronen Schritt wie
  `engine.snapshot()`. Nie im gespeicherten Objekt ändern, auch nicht nach einem Fehler: Das Journal
  erkennt einen unbestätigten eigenen Schreibvorgang am Vergleich des ganzen Eintrags.
- Beim Fortsetzen **zuerst** `isNewerWorkout(entry.workout)` aus [format.ts](./format.ts) prüfen:
  - `true`: Der Plan stammt möglicherweise aus einer neueren App-Version. `Workout.recover` setzt die Fahrt
    **nicht** fort und wirft `UnknownWorkout`. Der Eintrag bleibt unverändert, bis die App aktualisiert ist. So
    lange verweigert auch der Export die Sicherung.
  - `false`: `restoreWorkout(entry.workout, entry.state.frame.seconds)` aufrufen. Bei `ok: false` ist der Plan
    beschädigt. Ohne Plan weiterfahren, ihn **unverändert** stehen lassen und `workoutRejected: true` in der
    Sitzung setzen. `Workout.guideProblem` nennt den Grund, `guideNow` lehnt neue Ziele in dieser Fahrt ab. Der
    Export nennt sie als beschädigt und bietet eine Kopie ohne Plan an.

  `restoreWorkout` allein genügt nicht: Es übergeht zusätzliche Felder auch bei `ok: true`, und das nächste
  `storeWorkout` würde sie löschen. `problem` trennt neuere Pläne nicht von beschädigten.

- `workoutRejected` gilt dauerhaft. Sonst würde ein Plan, der der Fahrt voraus war, wieder lesbar, sobald sie
  seine Uhr einholt, und seine nie gefahrenen Ziele zählten mit. Die Kennzeichnung steht nur im Journal: Die
  Kopie ohne Plan enthält sie nicht, eine Datei mit ihr ist ungültig.
- `pulseZone` neben einem Plan ist der allgemeine Pulsbereich mit seiner Zeit **bis zum Beginn** des ersten
  Abschnitts, wenn der Plan erst während der Fahrt begann. [`rideTargets`](../../training/sectionTargets.ts)
  zählt sie zu den Pulszielen des Plans hinzu. Beginnt der Plan mit der Fahrt, zählt sie nicht.
  Ist sie beschädigt, bleibt sie beim Fortsetzen **unverändert** stehen, und `Workout.warning` nennt den Grund.
  Ohne sie sähe die Zeit in den Zielen des Plans vollständig aus. So meldet `rideTargets` weiter `invalid`.
- Eine beschädigte `pulseZone` **ohne** Plan bleibt ebenso stehen, auch wenn danach ein Plan beginnt. Zusätzlich
  setzt `Workout.recover` `pulseZoneRejected: true`. Das gilt dauerhaft, sonst würde eine Zeit, die der Fahrt
  voraus war, wieder glaubhaft, sobald die Fahrt sie einholt. Auch diese Kennzeichnung steht nur im Journal: Die
  gerettete Kopie enthält sie nicht, eine Datei mit ihr ist ungültig.
- Fahrten ohne Plan lassen das Feld weg. Alte Einträge und Archive bleiben unverändert lesbar.
- Export und Import prüfen mit `restoreWorkout`, ob der Plan brauchbar ist und nicht weiter als die Fahrt.
  Daraus entsteht nie eine eingeschaltete Vorgabe. Vorgabe, bestätigte Grenze oder Rolle im Plan sind
  unbekannte Felder und werden abgelehnt, nicht still entfernt.
- Ein beschädigter Plan zählt im Export als [beschädigte Fahrt](#beschädigte-fahrten). Im Import macht er
  die ganze Datei ungültig. Ein Plan in [unbekanntem Format](#beschädigt-oder-unbekannt) ist ein normaler
  Fehler ohne Rettungsangebot.
- Ältere App-Versionen lehnen Archive mit `workout` ab. Archive ohne Pläne öffnen sie weiterhin.
- CSV und TCX enthalten den Plan nicht. `sensorSummary` und `plan.incoming` hängen nicht davon ab.

### Beschädigt oder unbekannt

Nur ein Plan, dessen Teile sich alle aus dem bekannten Format erklären lassen, gilt als beschädigt und darf nach
Zustimmung in der Exportkopie fehlen. Im Zweifel ist das Format unbekannt, und es entsteht keine Datei.

| Unbekannt, kein Export                                                     | Beschädigt, Kopie ohne Plan möglich              |
| -------------------------------------------------------------------------- | ------------------------------------------------ |
| Version über 3 oder nicht als Zahl lesbar: `4`, `"3-beta"`, `"3.0.1"`      | Version fehlt, ist leer, älter, `"2"` oder `"3"` |
| Unbekanntes Feld auf jeder Ebene, auch neben Schäden oder ohne Version     | Bekannte Felder fehlen oder sind leer            |
| Unbekanntes Wort für Zielart, Phase, Beginn oder Grund, z. B. `cadence`    | Bekannte Wörter an falscher Stelle               |
| Andere Bauform: `"75%"` oder ein Objekt statt einer Zahl, Text statt Liste | Zahl außerhalb der Grenzen oder als Text: `"5"`  |

- Ein einzelner Wert anstelle des ganzen Plans, etwa `null` oder ein Text, gilt als beschädigt.
- Das bekannte Format steht als `workoutShape` in [format.ts](./format.ts). Neue Felder oder Wörter in
  `StoredWorkout` lassen sich ohne Ergänzung dort nicht übersetzen.
- Version 3 entsteht nur, wenn in derselben Fahrt ein weiterer Plan begann. Ältere App-Versionen lehnen sie ab.
- Grenze: Eine neuere App, die in Version 2 oder 3 nur Zahlengrenzen erweitert, ist nicht von einem Schaden zu
  unterscheiden. Solche Änderungen brauchen eine höhere Planversion.

## Einbindung

```ts
import { exportArchive, previewArchive, type ArchivePreview } from './storage/archive'

const { blob, filename, count } = await exportArchive(journal, signal)

// Nach der Dateiauswahl
const plan: ArchivePreview = await previewArchive(journal, file, signal)
const { newCount, existingCount } = plan

// Erst nach ausdrücklicher Bestätigung
const result = await plan.apply(signal)
```

Alle drei Aufrufe akzeptieren als letztes Argument ein optionales `AbortSignal`. Fehler liefern
einen deutschen Text in `error.message`. Beim Verwerfen, nach der Übernahme oder beim Wechsel
der Datei die Referenz auf `plan` freigeben. Ein Abbruch der Vorschau braucht keine Bereinigung
im Journal.

- `exportArchive` liefert `Strom-YYYY-MM-DD.strom.gz` (UTC, `application/gzip`). `count` zählt alle
  abgeschlossenen Trainer- und Probefahrten. Auch ein leeres Archiv ist gültig.
- Der Export ist strikt. Fehlen Messsekunden oder ist eine Messreihe ungültig, entsteht keine
  Datei. Siehe [Beschädigte Fahrten](#beschädigte-fahrten).
- `previewArchive` prüft die ganze Datei einschließlich schon vorhandener IDs und gzip-Prüfsumme.
  Es liest nur lokale IDs. `newCount` zählt neue Fahrten, `existingCount` alle lokalen Treffer,
  einschließlich offener Fahrten. Mehrfache IDs **innerhalb der Datei** machen sie ungültig.
- `plan.incoming` liefert für die [Vorschau](../../ui/Backup.tsx) eine separate Liste der neuen Fahrten
  mit Strecke, Quelle, Startzeit, Entfernung und Fahrzeit. Die geprüften Daten bleiben intern.
- `plan.apply()` liefert `ArchiveCounts` mit denselben Feldern für das tatsächliche Ergebnis.
  Es berücksichtigt nur die bei der Vorschau neuen IDs und prüft sie vor dem Einfügen erneut.
  Eine nach der Vorschau lokal gelöschte Bestandsfahrt bleibt gelöscht. Zum erneuten Einlesen
  eine neue Vorschau erstellen.
- Alle neuen Einträge und Messblöcke werden in **einer** IndexedDB-Transaktion per `add`
  eingefügt. Vorhandene IDs bleiben unabhängig von Quelle, Inhalt und Revision unberührt.
  Ein Abbruch vor dem Commit, Speicherplatzmangel oder ein Fehler beim Schreiben rollt die
  gesamte Übernahme zurück. Wiederholen und parallele Übernahmen erzeugen keine Duplikate.

## Beschädigte Fahrten

Sind bei sonst gültigen Metadaten nur Messreihen, Trainingspläne oder Pulsbereiche einzelner Fahrten
defekt, prüft `exportArchive` alle übrigen Fahrten zu Ende und wirft dann `DamagedRides`. `damaged` nennt Strecke, Startzeit und Grund für die
lokale Anzeige, `readableCount` die Zahl der Fahrten mit intakter Messreihe, also den Umfang der geretteten
Datei. Erst nach ausdrücklicher Zustimmung `rescue(signal)` aufrufen. Die Texte dazu liefert
[`damageText`](./damage.ts).

| `damage`     | Bedeutung                                  | In der geretteten Datei                                    |
| ------------ | ------------------------------------------ | ---------------------------------------------------------- |
| `samples`    | Messreihe unvollständig oder ungültig      | Fahrt fehlt                                                |
| `workout`    | Trainingsplan beschädigt, Messreihe intakt | Fahrt mit allen Messwerten, ohne Plan und ohne `pulseZone` |
| `pulse-zone` | Nur `pulseZone` ist beschädigt             | Fahrt mit allen Messwerten, ohne Plan und ohne `pulseZone` |

Bei `samples` dürfen auch Plan und `pulseZone` beschädigt sein, bei `workout` auch `pulseZone`.
Hat eine der Fahrten einen Plan in
[unbekanntem Format](#beschädigt-oder-unbekannt), gibt es kein Angebot, auch nicht bei defekter Messreihe.

- `rescue` prüft alle Fahrten erneut. Ist eine genannte Fahrt wieder lesbar, gelöscht oder aus einem anderen
  Grund defekt oder kommt eine weitere defekte hinzu, bricht es ohne Datei ab.
- Mit dem beschädigten Plan entfällt in der Kopie auch `pulseZone`, also der allgemeine Pulsbereich mit seiner
  gezählten Zeit. Neben einem Plan galt er höchstens bis zu dessen Beginn. Bliebe er stehen, würde er ohne Plan plötzlich für die ganze
  Fahrt zählen, etwa als 600 von 600 Sekunden im Zielbereich. Die Zeit in den Pulszielen des Plans ist nicht
  mehr bestimmbar und fehlt deshalb. Der gemessene Puls bleibt vollständig. Andere Fahrten behalten `pulseZone`.
- Mit einer beschädigten `pulseZone` entfällt in der Kopie auch ein intakter Plan. Seine Zeit im Pulsziel
  gälte sonst als vollständig, obwohl die Zeit davor fehlt. Unbekannte Felder in `pulseZone` bleiben ein
  normaler Fehler ohne Angebot, und im Import macht eine beschädigte `pulseZone` die ganze Datei ungültig.
- ID, Quelle, Zeiten und Messwerte einer Fahrt ohne Plan bleiben gleich. Die Datei vermerkt den fehlenden
  Plan nicht. Nach dem Import in einen anderen Browser sieht die Fahrt aus wie eine ohne Plan, und eine
  spätere Sicherung mit Plan ergänzt ihn nicht, weil die ID schon vorhanden ist.
- Der Dateiname lautet `Strom-unvollstaendig-YYYY-MM-DD.strom.gz`. Er ist die einzige Kennzeichnung,
  denn Format v2 lehnt unbekannte Kopffelder ab. Die Rettung selbst schließt also keine älteren
  App-Versionen aus. Die Einschränkungen durch `startLight` und `workout` gelten weiterhin.
- Speicherfehler, Abbruch, erreichte Grenzen und ungültige Metadaten bleiben normale Fehler ohne
  dieses Angebot. Unbekannte Felder können auch aus einer neueren App-Version stammen.
- Das Journal wird nur gelesen. Defekte Fahrten bleiben unverändert im Browser.

Die Prüfung hält weiterhin nur Metadaten, eine Fahrt und die komprimierte Ausgabe im Speicher.

## Dateiformat v2

Die Datei ist **unverschlüsselt** und enthält persönliche Trainingsdaten. Dazu gehören die
Fahrt-ID, Zeiten, Lichtstimmung beim Start, Strecke, Pausen, Ziele, Trainingsplan mit angeforderten Watt, Messreihen und die damals verwendeten Parameter
Gewicht, Radgewicht, FTP und gegebenenfalls Pulsgrenzen. Die Quelle `trainer` oder `demo`
bleibt erhalten. Es gibt keine Geräte-IDs, Bluetooth-Pakete oder Profileinstellungen für
Darstellung und Bedienung. gzip erkennt Übertragungsfehler, belegt aber keine Herkunft.

UTF-8-JSON mit einem Wert je Zeile, jeweils mit LF abgeschlossen, in gzip verpackt.

1. Die Kopfzeile lautet z. B. `{"format":"strom-rides","version":2,"count":2}`.
2. Für jede Fahrt folgt ein `Entry` mit `status: "saved"`, Snapshot v1, leerem `state.samples`,
   letztem Live-Wert und gegebenenfalls Teilsekunde, `startLight`, `pulseZone` und `workout`. Der abgeleitete
   `sensorSummary` entfällt und wird beim Einlesen mit `activitySensors` neu berechnet.
3. Direkt danach folgen die vollen aktiven Sekunden in Blöcken zu 256 Sekunden. Der letzte
   Block kann kürzer sein. Die Anzahl ist die aktive Zeit ohne `state.partial`. Nach
   mehreren Stunden kann `state.frame.seconds` bei fast voller Teilsekunde aufgerundet sein,
   deshalb genügt `Math.floor` allein nicht. Pro Block steht eine flache JSON-Liste mit je 20 Werten pro Sekunde in dieser Reihenfolge.

   ```text
   seconds distanceM speedMps gradePercent ascentM workKj avgPowerW maxPowerW
   powerW cadenceRpm heartRateBpm trainerSpeedKmh zoneSeconds[0] … zoneSeconds[7]
   ```

   Kadenz, Puls und Rollentempo dürfen mit `null` fehlen. Auch 0 W, 0 U/min und
   0 km/h sind Messwerte. Der Live-Wert am Ende einer Sekunde darf von deren Mittel
   abweichen. Nur eine Trainerfahrt darf ein Rollentempo enthalten.

Der Import akzeptiert auch Version 1 mit 19 Werten. Die fehlende Spalte vor den acht
Zonen bleibt dann leer. Beim Wiederherstellen verschieben sich die Zonenzeiten dadurch
nicht. Zum Öffnen neuer Sicherungen ist eine Version von Strom mit diesem Import nötig.

Die [Validierung](./format.ts) prüft bekannte Felder, Quellen, Strecken, Startposition,
Pausenfolge, Ziel- und Sensorbereiche und nutzt zusätzlich die Wiederaufnahme der
[RideEngine](../../ride/README.md) für Chronologie, Summen, Mittelwerte, Leistungszonen und
Teilsekunde. Fehlende oder zusätzliche Zeilen, fremde Versionen oder defekte Reihen führen
zum Abbruch. Die Datei enthält keine nachträglich geschätzten Werte.

## Grenzen und Speicherbedarf

Die zuerst erreichte Grenze gilt für Export und Import.

| Größe                       |            Grenze |
| --------------------------- | ----------------: |
| Datei / entpackte Daten     | 128 MiB / 512 MiB |
| JSON-Zeile mit LF           |             1 MiB |
| Fahrten / aktive Gesamtzeit |    10.000 / 500 h |
| Aktive Zeit je Fahrt        |              24 h |
| Pausen je Fahrt / im Archiv |  10.000 / 100.000 |
| Gesamte Pausenzeit je Fahrt |          365 Tage |

Seit der automatischen Pause können viele kurze Stopps in einer Fahrt zusammenkommen.
Das Dateiformat bleibt gleich. Ältere Ausgaben können jedoch keine Sicherung mit über
2.000 Pausen in einer Fahrt oder über 512 KiB in einer Zeile öffnen.

Ein Trainingsplan belegt höchstens rund 80 kB je Fahrt und liegt in den Metadaten. `journal.list()`
und die Importvorschau halten daher die Pläne aller Fahrten gleichzeitig im Speicher.

Der Export lädt die Metadaten und jeweils eine Fahrt. Die komprimierte Ausgabe wird im
Speicher zum Blob zusammengesetzt. Der Import liest die Datei in 16-KiB-Stücken und prüft
jeweils eine Fahrt einschließlich Wiederaufnahme. Für die Bestätigung bleiben nur neue
Fahrten mit Metadaten und kompakten `Float64Array`-Blöcken im Speicher. Die Blöcke belegen
160 Byte pro voller Sekunde, etwa 0,55 MiB je Stunde, maximal rund 275 MiB zuzüglich Metadaten,
temporärer Prüfdaten und Browserbedarf. Innerhalb der Schreibtransaktion werden jeweils
höchstens 256 Sekunden wieder in Journalobjekte umgewandelt. So wartet die Transaktion
ausschließlich auf IndexedDB. Der freie Platz im Browser kann die Übernahme zusätzlich begrenzen.

## Prüfung

```sh
npm test -- src/storage/archive --maxWorkers=1
npm run typecheck
```

Die Tests für [Archiv](./archive.test.ts) und [Rettung](./rescue.test.ts) verwenden ausschließlich
künstliche Messwerte und `fake-indexeddb`. Sie prüfen Workout mit Checkpoint und Pause, Probefahrt, ältere Einträge,
erneutes Laden, Dashboard und CSV, beschädigte Dateien und Kennzahlen, konkurrierende IDs,
Abbruch und Speicherfehler mitten in der Transaktion sowie sechs Stunden über mehrere Blöcke.
Den Trainingsplan prüfen [eigene Tests](./workout.test.ts), die Texte der Sicherungsansicht [diese](./damage.test.ts).
