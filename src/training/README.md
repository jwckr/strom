# Persönliche Pulszone 2

Die optionalen Grenzen in `Profile.pulseTarget` sind ganze bpm im Messbereich der
Telemetrie (1 bis 255). Beide Grenzen zählen mit. Ohne Eingabe bleibt das Feld leer.
Die Einstellung `zoneGuide` steuert nur die Live-Anzeige und ihre Meldungen.

`Workout.pulse` verwendet den aktuellen Pulssensor oder einen gültigen Pulswert der
Rolle. Die Telemetrie lässt den Wert nach sieben Sekunden ohne neues Pulssignal
verfallen. Beim Trennen entfällt die Quelle sofort. `Workout.pulseTarget` liefert
die Grenzen nur bei aktivierter Anzeige und aktuellem Puls. In der Probefahrt
bleiben beide Getter leer.

Beim Start mit der Rolle übernimmt die Fahrt die damaligen Grenzen. Für jedes
aktive Intervall mit Puls zählt `Telemetry.integrate` die Zeit bis zum nächsten
Messwert oder Signalablauf. Die Auswertung nutzt diese Intervalle, auch wenn
innerhalb einer Sekunde mehrere Werte die Grenze überschreiten.

Das Journal speichert `pulseZone` als optionale Metadaten zusammen mit jedem
Zwischenstand. Darin stehen `target`, die Messdauer `measuredSeconds` und die
Zeit im Bereich `inZoneSeconds`. Eine Fortsetzung verwendet genau diesen Stand.
`recordedPulseZone(entry)` liefert erst ab positiver Messdauer ein Ergebnis.
Lag der Puls durchgehend außerhalb des Bereichs, beträgt die Zeit darin null
Sekunden. Für ältere Fahrten ohne diese Daten entfällt die Auswertung auch
nach einer Profiländerung.

`RideFrame.zoneSeconds` bleibt für bestehende Aufzeichnungen unverändert.
Dieser leistungsbasierte Wert fließt in keine Pulsanzeige ein. Die bisherigen
Formate für Journal, CSV und TCX bleiben lesbar.

## Prognose für ein Pulsziel

[pulseHistory.ts](pulseHistory.ts) schätzt aus den eigenen Fahrten, wie viel Watt ein Pulsbereich
voraussichtlich braucht. Alles bleibt auf dem Gerät. Die Werte füllen nur das Formular und ersetzen
nie die Freigabe.

| Schritt      | Regel                                                                                                                                                                              |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auswahl      | Bis zu 25 gespeicherte Fahrten mit der Rolle aus den letzten 90 Tagen, davon die 3 neuesten passenden                                                                              |
| Abschnitte   | Mindestens 10 Minuten ruhige Leistung mit Puls ohne Lücke. Die ersten 2 Minuten entfallen, danach zählen höchstens 20, weil der Puls später driftet                                |
| Umrechnung   | Zur Mitte der Zone: +1 W je fehlendem und −2 W je überzähligem bpm                                                                                                                 |
| Vorrang      | Fahrten in der Zone. Neuere Fahrten bis 10 bpm darunter können das Ergebnis nur anheben. Ohne Fahrt in der Zone zählen alle bis 10 bpm daneben                                     |
| Ergebnis     | Unterer Median, auf 5 W gerundet. Obergrenze 15 % darüber, mindestens 10 W. Cooldown bei der Hälfte                                                                                |
| Grobe Werte  | Lag der Puls immer mehr als 10 bpm unter der Zone, zählt die nächstgelegene Fahrt (`rough`), höchstens 25 W über ihrer Leistung. So kann ein falsch messender Gurt wenig anrichten |
| Keine Angabe | Bei Fahrten, die nur weit über der Zone lagen, oder ohne ruhigen Abschnitt                                                                                                         |

Die Umrechnung ist eine vorsichtige technische Annahme und keine Aussage über den Körper. Sie nähert
sich über mehrere Fahrten an. Der Hauptteil beginnt direkt mit der Prognose, weil die Pulsregelung die
Leistung innerhalb der Zone stehen lässt. `pulseHistory.test.ts` fährt dazu mehrere Fahrten
nacheinander mit der echten Regelung und einem einfachen, erfundenen Pulsmodell. Das belegt das
Zusammenspiel, nicht die Genauigkeit bei echten Menschen.

[plannedTraining.ts](plannedTraining.ts) speichert das letzte Training unter `strom.last-training.1` im
`localStorage`, sobald es wirklich gefahren wird. Nur ein so übernommenes Training (`repeat`) bekommt
auf der Startseite neue Watt. Von Hand eingetragene Werte bleiben, die übrigen folgen weiter den
Fahrten. Eine eigene Startleistung schaltet die Prognose für diesen Plan ab. Was für diese Fahrt
übernommen wurde, ändert sich nicht mehr. Demofahrten übernehmen das letzte Training nicht.
`Session.forecastW` hält die gezeigte Erwartung fest, [forecastResult.ts](forecastResult.ts) vergleicht
sie mit dem Hauptteil des ersten Plans.

## Rückblick aus dem lokalen Journal

`Playback` in [replay.ts](replay.ts) verwendet die vollständigen Sekunden aus
`activitySeries` einschließlich des letzten angebrochenen Intervalls. Leistung
und Puls beziehen sich jeweils auf dieses Intervall. Bei fehlendem Puls bleibt
der Wert leer. Die Distanz folgt einer monotonen kubischen Interpolation zwischen
den Messpunkten mit der jeweiligen Geschwindigkeit als begrenzter Ableitung.
Die Startposition der Runde wird erst beim Zeichnen addiert. Das erlaubt auch
Sprünge über mehrere Runden. Das [Archiv](../storage/archive/README.md) kann
ab Version 2 das Rollentempo getrennt vom virtuellen Tempo speichern.

Ein vorab berechnetes Integral der gemessenen oder visuell geschätzten
Trittfrequenz bestimmt die Pedalstellung. Ohne Kadenz dient zuerst das gemessene
Rollentempo mit der aktuell gewählten Übersetzung der Animation. Bei Fahrten ohne
diesen Kanal gilt die leistungsbegrenzte Näherung aus dem virtuellen Tempo.
Bei wenigen Watt bleibt die Schätzung wie in der Fahrt
[im Rahmen des virtuellen Tempos](../rider/README.md#geschätzte-trittfrequenz).
Die Schätzung wird weder archiviert
noch beim Export eingetragen. Der Rückblick verwendet eine eigene Zeitachse
und berührt weder `Workout` noch die Bluetooth-Verbindungen. Ein Abspielwechsel
setzt keine Fahrt fort. Kamerawinkel und Lichtänderungen gelten nur im Rückblick.

[Ortsmarken](../ui/replayPlaces.ts) liegen in Fahrtrichtung ab dem individuellen
Startpunkt, auch wenn dieser mitten in einer Runde liegt. Pro ausgewählter Runde
werden ausschließlich bereits erreichte Orte der Streckenwahl angeboten.
`Playback.timeAt` findet zuerst das aufnehmende Zeitintervall und invertiert dann
die Interpolation des Rades. Bei längerem Stillstand zählt der Ankunftszeitpunkt.
Die Liste funktioniert auch mit vorhandenen Fahrten ohne weitere gespeicherte Daten.
