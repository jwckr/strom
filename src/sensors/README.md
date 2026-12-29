# Bluetooth-Sensoren

## Koppeln auf dem Mac

1. In Chrome die App über `http://localhost` mit dem Port des Entwicklungsservers oder über HTTPS öffnen. Bluetooth einschalten und Chrome in den macOS-Systemeinstellungen unter **Datenschutz & Sicherheit → Bluetooth** zulassen.
2. Trainer einschalten, andere Trainings-Apps auf Mac und Handy trennen und kurz treten. Die Kopplung direkt in der Web-App starten. Im Chrome-Dialog den Trainer auswählen.
3. Für einen separaten Bluetooth-LE-Pulsgurt den Gurt anlegen und die Pulskopplung mit einem zweiten Klick starten. Nach einem Verbindungsabbruch erneut auswählen.

Bleibt die Liste leer, die Suche abbrechen und unter **Sensoren → Alle Bluetooth-Geräte anzeigen** erneut suchen. Diese zweite Suche zeigt auch Geräte, die ihre Fitnessdienste nicht beim Senden bekanntgeben. Chrome gibt an Strom nur das gewählte Gerät frei. Die App fordert für den Trainer FTMS und Cycling Power an, für den Pulssensor HRS und für den Trittfrequenzsensor CSC. Den Trainer aufwecken, in die Nähe des Mac bringen und prüfen, ob eine andere App die Verbindung belegt. Bei einem blockierten Dialog die Websiteberechtigungen in Chrome prüfen.

## Was die App lesen kann

| Dienst und Messwert | Daten                                                                                               |
| ------------------- | --------------------------------------------------------------------------------------------------- |
| FTMS `1826 / 2AD2`  | Aktuelle Geschwindigkeit in km/h, Kadenz in U/min, Watt und Puls, jeweils soweit im Paket enthalten |
| CPS `1818 / 2A63`   | Watt und ab zwei verwertbaren Kurbelereignissen die daraus berechnete Kadenz                        |
| HRS `180D / 2A37`   | Puls in Schlägen pro Minute von einem separaten Sensor mit Heart Rate Service                       |
| CSC `1816 / 2A5B`   | Trittfrequenz in U/min aus Kurbelereignissen eines separaten Sensors                                |

Decathlon bestätigt [Bluetooth FTMS beim D100](https://support.decathlon.fr/van-rysel-d100-notice-reparation) und beschreibt dessen [geschätzte Kadenz](https://www.decathlon.de/c/lp/aufbauanleitung-und-hilfe-fuer-van-rysel-rollentrainer-d100-decathlon_541c12d4-f077-4c0b-b8f0-56084420ea2c). Die Bezeichnung **D1000** ist unbestätigt. Der Dialog sucht nach den Diensten oder dem Namensanfang `VANRYSEL`. Ein Name allein garantiert keine Funktion.

Im Messbetrieb liest das Modul ausschließlich. Für eine sichere Steigungssteuerung fehlen die Bestätigung des konkreten Geräts und ein Praxistest. `setGrade` und `releaseControl` bleiben deshalb unbelegt. Die App nutzt [Zielwatt](./Zielwatt.md) nur nach ausdrücklicher Freigabe in der laufenden Fahrt. Bislang ist diese Funktion nur mit simulierten Rollen geprüft. Eine direkte Apple-Watch-Integration gibt es nicht.

## Signal prüfen

Nach dem Koppeln zeigt **Sensoren → Smarttrainer → Signal prüfen** die letzten 15 Sekunden der empfangenen Leistungswerte. Der kleine Verlauf verwendet die Wattwerte des Trainers, auch in der Probefahrt. Null bleibt ein sichtbarer Punkt an der Grundlinie. Bei einem Aussetzer bleibt die entsprechende Zeit im Diagramm leer. Die Anzeige nennt den Zeitpunkt der letzten Aktualisierung und den höchsten Wert im Fenster. Die flüchtige Liste hält bis zu 512 Werte, wird beim Trennen geleert und nie ins Journal geschrieben. Der Vermerk zur Trittfrequenz beschreibt den aktuell empfangenen Wert, einschließlich der Quelle bei einem separaten Kurbelsensor.

Bei FTMS fragt Strom über Web Bluetooth und die aktuelle Mac-Suche beim Aufklappen einmal je Verbindung die Geräteangaben ab. Die Option liest [Fitness Machine Feature, §4.3](https://www.bluetooth.com/specifications/specs/fitness-machine-service-1-0-1/) (`1826 / 2ACC`), zwei Little-Endian-Felder zu je 32 Bit. Messfunktionen sind unter anderem Kadenz und Leistung, die separat gemeldeten Zielfunktionen umfassen Zielleistung und Fahrradsimulation. Die Geräteangabe allein belegt weder einen aktuell gelieferten Messwert noch das erfolgreiche Einstellen des Widerstands. Ein fehlender Lesezugriff lässt die Anzeige der Messwerte bestehen. Die Abfrage greift nicht auf den Control Point zu.

Über Web Bluetooth wartet Strom höchstens fünf Sekunden auf eine laufende ergänzende CPS-Suche. Bei der Mac-Suche bleibt die Rolle auch dann im Lesebetrieb, wenn sie Steuerfunktionen meldet. Bei einer reinen CPS-Verbindung oder einem älteren Mac-Helfer ohne `featureQuery` bleibt die Steigungsfunktion unbekannt.

### Rollenprotokoll

Hält eine Rolle nach „Regelung aus“ noch Last, zeigt **Signal prüfen → Protokoll starten** den Ablauf der Steuerung. Vor dem Losfahren starten und nach der Fahrt **Protokoll speichern** wählen. Nach einem Verbindungsabbruch steht der Download direkt unter **Smarttrainer** bereit. Es entsteht eine lokale Textdatei:

```
000:00.001  R1 V1  Strom    Zielleistung 0 W (0x05)
000:00.026  R1 V1  Antwort  Zielleistung (0x05): OK
000:00.051  R1 V1  Strom    Reset (0x01)
000:00.076  R1 V1  Antwort  Reset (0x01): OK
000:01.501  R1 V1  Status   Zielleistung 150 W (0x08)
```

- **Inhalt.** Jeder an den Browser übergebene Steuerbefehl, jede Antwort oder Ablehnung, fehlende Antworten, Statusmeldungen der Rolle und das Verbindungsende. Die Zeit zählt ab dem Start des Protokolls. `R` und `V` nummerieren Rolle und Verbindung. „Strom trennt“ steht nur da, wenn die App die Verbindung beendet.
- **Nicht enthalten.** Gerätenamen, Messwerte, Puls, Standort, Uhrzeit, Rohdaten und Fehlertexte des Browsers.
- **Nur Beobachtung.** [controlLog.ts](./controlLog.ts) hört an den vorhandenen Stellen mit und löst keinen Funkzugriff aus. Scheitert ein Eintrag, läuft die Steuerung unverändert weiter und die Datei nennt die Lücke.
- **Speicher.** Das Protokoll liegt nur im Speicher der Seite und ist nach dem Neuladen weg. Es behält die letzten 8.192 Einträge und nennt die Zahl der verworfenen. „Protokoll beenden“ stoppt die Aufzeichnung. „Protokoll verwerfen“ entfernt die Einträge aus dem Speicher der Seite.
- **Grenzen.** Eine Aufzeichnung lässt sich nur an einer verbundenen Rolle mit Steuerung starten. Statusmeldungen kommen erst an, nachdem die Zielwatt-Steuerung sie auf dieser Verbindung einmal abonniert hat. Meldet die Rolle ihr altes Ziel nicht, fehlt es auch hier. Gemeldete Watt sind eine Vorgabe und kein Beleg für den Widerstand am Pedal.

## Einbindung

- [connectTrainer, connectHeartRate und connectCadence](./index.ts) direkt im jeweiligen Klick-Handler aufrufen. Alle nehmen `onData` und `onDisconnect` entgegen. Der Geräteauswahldialog hat kein Zeitlimit. Für den GATT-Aufbau gelten danach 15 Sekunden. Kommt die Verbindung erst nach Ablauf zustande, wird sie sofort getrennt, sofern kein neuer Versuch dasselbe Gerät verwendet.
- Bei Fehlern lehnt das Promise mit einer deutschen Meldung ab. Nach erfolgreichem Aufbau wird `onDisconnect` bei Abbruch oder explizitem `await connection.disconnect()` genau einmal aufgerufen. Mehrfaches Trennen ist möglich.
- `protocol` bezeichnet den primären Dienst. Scheitert das FTMS-Abo, wird CPS versucht. Bei aktivem FTMS prüft das Modul alle vier Sekunden, ob Watt oder Kadenz seit mindestens vier Sekunden fehlen. Dann versucht es einmal ergänzend CPS, bei aktiver [Zielwatt-Steuerung](./Zielwatt.md#andere-bluetooth-zugriffe) erst nach deren Ende. Sobald FTMS einen Wert wieder liefert, hat dieser Vorrang.
- `onData` liefert nur neue Felder pro Paket. **Auch 0 ist ein Messwert.** Das Alter pro Feld getrennt prüfen und Anzeigen bei ausbleibenden Daten oder Trennung leeren. Geteilte FTMS-Pakete werden einzeln gemeldet. CPS liefert keine neue Kadenz, solange nicht Kurbelzähler und Ereigniszeit gemeinsam weiterlaufen. Nach mehr als fünf Sekunden Pause beginnt die Berechnung neu. Werte über 300 U/min werden als unplausibel verworfen.

### Wiederverbinden

Verbindungen über Web Bluetooth bieten zusätzlich `connection.reconnect(onData, onDisconnect)`. Nach einem Verbindungsverlust direkt aus einem Klick aufrufen. Das Promise liefert eine neue `SensorConnection`, wieder mit `reconnect`. Die Mac-Suche bietet die Funktion nicht an.

- Verbunden wird nur das zuvor im Chrome-Dialog gewählte Gerät. Die Referenz lebt allein im Speicher dieses Tabs und endet beim Neuladen. IDs und Namen werden nicht gespeichert.
- Das Modul verbindet nie von selbst neu, öffnet dabei keinen Auswahldialog und sendet keine Steuerbefehle.
- Zeitlimit, Dienste, Rückfall und Fehlerverhalten entsprechen der ersten Kopplung. Zähler beginnen neu. Alte Callbacks erhalten keine Daten mehr.
- Solange das Gerät verbunden ist oder ein Versuch läuft, lehnt ein weiterer Aufruf ab. Nach einem Fehler sind ein erneuter Versuch und die normale Auswahl möglich, jeweils mit eigenem Klick. Hat Chrome die Berechtigung entzogen, hilft nur die Auswahl.
- Nach einer Zielwatt-Steuerung ohne bestätigte Rückgabe trennt das Modul selbst, siehe [Zielwatt](./Zielwatt.md#ende-der-steuerung).
- Auch nach explizitem `disconnect()` bleibt `reconnect` nutzbar. Ob es dann angeboten wird, entscheidet der Aufrufer.

## Optionaler Trittfrequenzsensor

Für den VANRYSEL-HT kann ein separater Bluetooth-LE-Sensor am Kurbelarm die fehlende Kadenz liefern. Bei umschaltbaren Sensoren den **Kadenzmodus** wählen und den Sensor durch Treten aufwecken. Die Kopplung läuft ausschließlich über Web Bluetooth. Die Mac-Suche bleibt auf Trainer und Puls beschränkt.

`connectCadence(onData, onDisconnect)` öffnet die CSC-Auswahl. Das optionale dritte Argument `'all'` zeigt alle Geräte, fordert aber nur Zugriff auf CSC an. Das Promise liefert nach dem Abonnieren von **CSC Measurement** eine `SensorConnection` mit `protocol: 'CSC'`. Trainer, Pulsgurt und Trittfrequenzsensor lassen sich als drei verschiedene Geräte gleichzeitig nutzen und einzeln trennen. Die Web-Bluetooth-Kopplung lehnt eine zweite Verbindung zum selben Gerät ab.

Ein erfolgreicher Verbindungsaufbau garantiert noch keine Kurbelwerte. Auch reine Geschwindigkeitssensoren bieten den [Cycling Speed and Cadence Service](https://www.bluetooth.com/wp-content/uploads/Files/Specification/HTML/CSCS_v1.0/out/en/index-en.html) an. Fehlen Kurbelzähler und Zeitpunkt der letzten Umdrehung (Flag-Bit 1), bleibt `onData` aus. Bei Kombisensoren überspringt der Parser die sechs optionalen Bytes für das Rad (Flag-Bit 0). Er meldet ausschließlich `{ cadenceRpm }`.

- **Anfahren.** Das erste Kurbelereignis setzt den Ausgangspunkt. Die nächste verwertbare Änderung ergibt `60 × 1024 × ΔUmdrehungen / ΔTicks` in U/min. Beide Differenzen berücksichtigen den 16-Bit-Überlauf. Die Sensoruhr zählt 1024 Ticks pro Sekunde. Widersprüchliche Zähler, Zeitdifferenzen über fünf Sekunden und Werte über 300 U/min ergeben keinen Messwert.
- **Stillstand.** Bleiben Kurbelzähler und Ereigniszeit in weiter eintreffenden Paketen mindestens drei Sekunden gleich, meldet jedes solche Paket ab dann `{ cadenceRpm: 0 }`. Kürzere Wiederholungen erneuern den letzten Wert nicht. Zwischen zwei Paketen zählen höchstens 1,2 Sekunden, damit nach einer Funklücke gebündelt eintreffende alte Pakete keine falsche Null ergeben. Sehr langsames Treten mit mehr als drei Sekunden pro Umdrehung kann als Pause erscheinen.
- **Funkstille.** Ohne Kurbelpakete gibt es keinen Callback und keine zeitgesteuerte Null. Die Telemetrie lässt den letzten Wert nach 4,5 Sekunden verfallen. Reine Radpakete und fehlerhafte Pakete verlängern diese Frist nicht.
- **Wiederanlauf.** Nach bestätigtem Stillstand oder einer Lücke ab 4,5 Sekunden im Empfang der Kurbelwerte setzt das erste neue Kurbelereignis die Basis neu. Erst das nächste gültige Intervall liefert wieder Kadenz. Bei einer erneuten Verbindung verwirft der Parser die vorherigen Zählerstände.

## Referenzen und Tests

[Chrome Web Bluetooth](https://developer.chrome.com/docs/capabilities/bluetooth) · Bluetooth SIG [FTMS §4.9](https://www.bluetooth.com/specifications/specs/fitness-machine-service-1-0-1/), [CPS §3.2](https://www.bluetooth.com/specifications/specs/cycling-power-service/), [HRS §3.1](https://www.bluetooth.com/wp-content/uploads/Files/Specification/HTML/HRS_v1.0/out/en/index-en.html), [UUIDs](https://www.bluetooth.com/specifications/assigned-numbers/) und [GATT-Feldformate](https://www.bluetooth.com/specifications/gss/). Für das FTMS-Widerstandsfeld akzeptiert der Parser je nach Paketlänge ein Byte oder zwei Byte gemäß [älterem GATT-XML](https://github.com/oesmith/gatt-xml/blob/master/org.bluetooth.characteristic.indoor_bike_data.xml).

`npx vitest run src/sensors` prüft Binärpakete und simulierte GATT-Verbindungen. Beim Handtest mit einem VANRYSEL-HT kamen vier Meldungen je Sekunde mit Tempo und Watt an. In den beobachteten FTMS-Paketen fehlte die Kadenz. Die neue Merkmalsabfrage, separate Kurbel- und Pulssensoren und der Betrieb über eine lange Trainingseinheit sind bislang mit simulierten Peripheriegeräten geprüft.

## Zwei unabhängige Suchwege

Der große Startknopf verwendet in Chrome die Anzeige **aller** Geräte. Im Sensordialog bietet „Verbinden“ eine engere Suche nach Fitnessdiensten und „Alle Bluetooth-Geräte anzeigen“ die vollständige Chrome-Liste. Unbekannte Geräte nicht auf Verdacht auswählen.

Beim Start über `Strom.command` ist auf Apple Silicon bei installierten Xcode Command Line Tools zusätzlich die **Mac-Suche** verfügbar. [Strom BLE](../../native/mac-ble/README.md) startet nur nach Klick. Das lokale Programm zählt eingehende Bluetooth-LE-Signale ohne Ausgabe einer Liste privater Geräte. Nur mögliche Fitnessgeräte erscheinen in der Auswahl. Die Bluetooth-Berechtigung für die verantwortliche App ist unabhängig von Chrome. Pro Sensor wird ein eigener Prozess mit einem Leseabonnement verwendet. Verbindungsende, Schließen der Seite oder Abbruch beenden den Prozess.

Die Schnittstelle in [ble-bridge.mjs](../../scripts/ble-bridge.mjs) ist auf den lokalen Webserver über IPv4, exakte Host- und Origin-Werte sowie JSON-Anfragen mit benutzerdefiniertem Header beschränkt. Es gibt keine allgemeine Schnittstelle zum Lesen oder Schreiben von GATT-Diensten. Ein kurzlebiger Schlüssel verknüpft die Wahl mit dem laufenden Suchvorgang. Daten werden im Browser wie die Chrome-Messungen dekodiert. Die Suche läuft höchstens 55 Sekunden. Sie ist im Entwicklungsserver von Vite nicht aktiv.

## Pedalbewegung bei fehlender Kadenz

Im lokalen Test lieferte eine VANRYSEL-HT über FTMS bei Flag 0x0040 nach den sechs
deklarierten Bytes zehn weitere Bytes. Der Parser akzeptiert die Erweiterung nur
für diesen Namenspräfix, diese Länge und diese Flags. Er liest nur Leistung und
Geschwindigkeit. Auch die zweite Leistungsmessung über CPS enthielt im Stillstand
keine Kurbelereignisse. Modellbezeichnung und Bedeutung der Zusatzbytes sind offen.

Bei fehlender Kadenz berechnet nur die Darstellung eine Näherung aus dem
Rollentempo und der eingestellten Entfaltung (Radumfang × Zähne vorne / hinten).
Ab Werk nimmt die App 2.105 mm und 50 × 17 an. Die Einstellung steht unter
Sensoren → Pedalbewegung. Ein Gangwechsel wird nicht erkannt. Wird nur Leistung
gesendet, dient das virtuelle Tempo mit einer Leistungsbegrenzung als Ersatz.
Bei null Watt greifen diese Schätzungen nicht und das Rad kann weiterrollen.
Gemessene Trittfrequenz hat stets Vorrang, auch eine gemessene Null.
Im Trainerbetrieb bleiben geschätzte Umdrehungen aus HUD, Verlauf und Export
heraus. Die von der Physik berechnete Geschwindigkeit kann vom Rollentempo
abweichen.
