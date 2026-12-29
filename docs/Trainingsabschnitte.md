# Auswertung der Trainingsabschnitte

`summarizeWorkout(workout, frames, elapsedSeconds)` in
[workoutSummary.ts](../src/training/workoutSummary.ts) trennt eine aufgezeichnete Fahrt in die
gefahrenen Abschnitte ihres Workouts. Die Funktion ist rein, kennt das Journal nicht und läuft einmal
über alle Sekunden.

```ts
const { seconds } = entry.state.frame
const restored = restoreWorkout(entry.workout, seconds)
const sections = restored.ok
  ? summarizeWorkout(storeWorkout(restored.state), activitySeries(activity), seconds)
  : undefined
```

- `decodeWorkout` allein genügt nicht: Die Uhr des gespeicherten Workouts kann hinter der Fahrt liegen. Erst
  `restoreWorkout` zieht die Phasen bis zur Fahrzeit nach, `storeWorkout` liefert daraus wieder ein `StoredWorkout`.
  Beide verändern den Eintrag nicht. Bei `restored.ok === false` nennt `problem` den Grund.
- `frames` müssen aus `activitySeries` kommen. `entry.state.frame` allein ist ein Momentanwert und kein
  Mittel der letzten Teilsekunde. Während der Fahrt genügt `engine.samples`, die angebrochene Sekunde fehlt dann.
- Nur für Fahrten mit `source: 'trainer'` aufrufen. Die Funktion erkennt simulierte Werte der Probefahrt nicht.
- `undefined` heißt: `elapsedSeconds` ist ungültig oder liegt vor der Uhr des Workouts. Beide gehören dann nicht zusammen.

## Ergebnis

| Feld                     | Bedeutung                                                                       |
| ------------------------ | ------------------------------------------------------------------------------- |
| `phase`, `begunBy`       | Phase und Auslöser. Jede Zieländerung ergibt einen eigenen Abschnitt (`change`) |
| `goal`, `plannedSeconds` | Wunsch der fahrenden Person, **keine Messung**                                  |
| `from`, `to`, `seconds`  | Aktivsekunden der Fahrt, Pausen zählen nicht                                    |
| `power`, `heartRate`     | Mittelwerte mit `measuredSeconds` als Gewicht. Ohne Messung fehlt das Feld      |
| `heartRate.zone`         | Zeit unter, in und über den Grenzen dieses Abschnitts, nur bei Pulsziel         |
| `mixedSeconds`           | Zeit an den Grenzen, die sich keinem Abschnitt zuordnen lässt                   |

## Grenzen

- Aufgezeichnet ist ein Mittelwert je Sekunde. Liegt eine Abschnittsgrenze darin, gehört er beiden Seiten.
  Diese Sekunde zählt in keiner Statistik und steht anteilig in `mixedSeconds`, höchstens knapp
  zwei Sekunden je Abschnitt. Abschnitte innerhalb einer Sekunde haben eine Dauer, aber keine Messwerte.
- Die Zonenzeit beruht auf Sekundenmitteln und kann von `pulseZone` abweichen, das jedes Signal einzeln
  zählt. Sekunden mit nur teilweise vorhandenem Puls haben kein Mittel und fehlen.
- Die Summe der Abschnitte ergibt deshalb nicht genau den Mittelwert der ganzen Fahrt. In der Anzeige ganze
  Watt und bpm verwenden und bei Lücken die gemessene Dauer nennen.
- Fehlende Sekunden werden nicht aufgefüllt. Fehlende Messzeit ist `seconds − mixedSeconds − measuredSeconds`.
- `goal` belegt nicht, dass die Vorgabe eingeschaltet war. Spitzenwerte fehlen, weil Sekundenmittel sie nicht zeigen.
- War die Fahrt weiter als das gespeicherte Workout, endet ein geplanter Abschnitt an seinem Planende. Die
  Zeit danach erscheint in keinem Abschnitt. `restoreWorkout` und `storeWorkout` ziehen die Phasen vorher nach.

## Ansicht im Rückblick

[WorkoutReport.tsx](../src/ui/WorkoutReport.tsx) zeigt die Abschnitte von oben nach unten, nach Phasen gruppiert.
[workoutSections.ts](../src/ui/workoutSections.ts) bereitet die Werte dafür ohne Oberfläche auf.

- Jeder Abschnitt nennt sein eigenes Soll und daneben die Messung. Die Zeit im Pulsbereich ist die Summe der
  Abschnitte mit ihren jeweiligen Grenzen, nie die ganze Fahrt mit dem letzten Bereich.
- Im Hauptteil kann ein Tastendruck das Wattziel ändern, ohne einen neuen Abschnitt anzulegen.
  Steht das letzte Ziel nur für einen Teil der Fahrt fest, zeigt der Rückblick „zuletzt“ und lässt
  den Vergleich mit der mittleren Leistung weg. Das gilt auch, wenn die Rolle beispielsweise 120 W
  anfordert und ein Wunsch von 122 W auf demselben Rasterschritt liegt. Eine fehlende oder gekürzte
  Vorgeschichte wird nicht ergänzt.
- Die Auswertung vergleicht bei einem festen Ziel ohne Regelung weiterhin mit dem Plan. Mit Regelung
  darf die Aktivierung oder ein sanfter Wiederantritt zusammen höchstens fünf Prozent der Abschnittszeit
  ausmachen. Kurz zurückgenommene Änderungen zählen, sobald ihre Abweichungen die mittlere Vorgabe
  um mindestens ein halbes Watt verschieben können. Ein durch den Hauptteil begrenzter Cooldown
  wird nicht am höheren Planwert gemessen.
- Lag die gespeicherte Uhr mindestens eine Sekunde zurück, nennt die Ansicht die Stelle, ab der Wechsel aus dem Plan folgen.
- Ohne Workout, bei Probefahrten und bei unbrauchbaren Daten erscheint nur der Grund, kein Wert.
