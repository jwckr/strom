# Strom BLE für macOS auf Apple Silicon

Der Helfer liest die Messwerte eines ausgewählten Bluetooth-LE-Geräts. Für Trainer und Pulssensor je einen eigenen Prozess starten. Er speichert keine Kopplung, schreibt keine Trainingsvorgaben und ruft keine Control Points auf.

## Build und Tests

Im Projektroot mit installierten Xcode Command Line Tools ausführen.

```bash
bash native/mac-ble/build.sh
bash native/mac-ble/test.sh
```

Der Build erzeugt `.cache/strom-ble` für ARM64. Die Datei enthält die eingebettete [Info.plist](./Info.plist) und eine lokale Ad-hoc-Signatur mit der Kennung `app.strom.indoor.ble`. Bei bytegleichem Ergebnis bleibt das vorhandene Programm erhalten.

Die Tests benötigen Node 22 und kompilieren eine separate ausführbare Datei mit Swift-Fakes. Vor dem Start prüft das Skript, dass die Testdatei nicht gegen CoreBluetooth gelinkt ist. Build und Tests starten keine echte Suche.

## Berechtigung

Erst der erste gültige `scan` initialisiert CoreBluetooth. Diesen Befehl nach dem Klick auf die Mac-Suche senden. macOS kann dabei die Bluetooth-Freigabe anfordern. Die [Nutzungsbeschreibung](https://developer.apple.com/documentation/bundleresources/information-property-list/nsbluetoothalwaysusagedescription) ist ins Programm eingebettet.

Bei `unauthorized` unter **Systemeinstellungen → Datenschutz & Sicherheit → Bluetooth** die dort angezeigte verantwortliche App prüfen. Das kann je nach Startweg auch die aufrufende App sein. Danach einen neuen Prozess starten. Die feste Kennung garantiert bei einer Ad-hoc-Signatur keine dauerhafte Freigabe über geänderte Builds hinweg.

## Wechsel zwischen zwei Suchen

Die [lokale Brücke](../../scripts/ble-bridge.mjs) meldet im ersten Ereignis eine Sitzungskennung und `canClose`. Bei einem Abbruch gibt die Oberfläche genau diese Sitzung über `POST /local/ble/close` mit `{"session":"…"}` frei. Eine neue Suche derselben Art wartet auf die Rückmeldung. Für die erste Kennung und die Freigabe wartet der Client jeweils höchstens eine Sekunde. Ein gleichzeitiger Pulssensor und die Sitzungen anderer Fenster bleiben unabhängig. Bei älteren Servern und bei Netzwerkfehlern beendet das Schließen des Datenstroms die Suche.

## Schnittstelle

Mit Node im Projektroot über `spawn('.cache/strom-ble', [], { stdio: 'pipe' })` starten. Ein- und Ausgabe verwenden je ein JSON-Objekt pro Zeile (UTF-8, LF). stdout zeilenweise lesen, unabhängig von den Grenzen der empfangenen Datenblöcke. stdin bis zum Ende der Verbindung offen halten.

1. Sofort `{"cmd":"scan","kind":"trainer"}` oder `{"cmd":"scan","kind":"heart"}` senden. Vorher kommt kein `state`.
2. Geräte nach `id` zusammenführen. Erst nach Auswahl `{"cmd":"connect","id":"<id aus device>"}` an denselben Prozess senden. Ein erneuter Scan vor der Auswahl verwirft alle bisherigen IDs.
3. Nur wenn `connected` das Feld `"featureQuery":true` enthält, kann **Signal prüfen** einmal je Verbindung `{"cmd":"features"}` senden. Der Helfer liest ausschließlich Fitness Machine Feature (`1826 / 2ACC`) des verbundenen Trainers. Er nutzt dazu kein weiteres Abo. Ältere Helfer, CPS und Pulssensoren erhalten diesen Befehl nie.
4. Zum Abbrechen `{"cmd":"quit"}` senden oder stdin schließen. Auch SIGTERM und SIGINT beenden die Suche, das Abo und die Verbindung. Nach einer Trennung für den nächsten Versuch einen neuen Prozess starten.

Beispielausgabe mit fiktiven Daten

```jsonl
{"type":"state","state":"poweredOn"}
{"type":"count","total":1}
{"type":"device","id":"a0a0a0a0a0a0a0a0","name":"VANRYSEL-HT Demo","services":[6182],"rssi":-65}
{"type":"connected","name":"VANRYSEL-HT Demo","protocol":"FTMS","featureQuery":true}
{"type":"data","characteristic":10962,"bytes":[64,0,0,8,200,0]}
{"type":"disconnected"}
```

- `state` meldet `unknown`, `resetting`, `poweredOff`, `poweredOn`, `unauthorized` oder `unsupported`. Bei ausgeschaltetem Bluetooth wartet die Suche auf das Einschalten.
- `count.total` zählt alle während der Suche gesehenen BLE-Geräte, auch ausgefilterte. Die [Suche ohne Dienstfilter](https://developer.apple.com/documentation/corebluetooth/cbcentralmanager/scanforperipherals(withservices:options:)) erlaubt auch Treffer über den Namen.
- `device` erscheint bei passenden Diensten oder typischen Namen und erneut bei ergänzten Angaben. Die ID ist zufällig und nur für diese Suche gültig. `services` enthält nur passende Dienstnummern und kann bei Namenstreffern leer sein. `rssi` ist die Signalstärke in dBm, 127 bedeutet unbekannt. Namen sind Hinweise und keine Garantie für ein kompatibles Gerät.
- `connected` kommt erst nach Bestätigung des Abos. `data.bytes` enthält das unveränderte Messpaket als Zahlen von 0 bis 255. Die [Parser](../../src/sensors/measurements.ts) übernehmen die Auswertung.
- Die optionale Auskunft kommt getrennt vom Messstrom, etwa `{"type":"features","bytes":[2,64,0,0,8,32,0,0]}`. Fehlt der Zugriff, sind die Daten unbrauchbar oder vergehen mehr als 1,8 Sekunden, kommt `{"type":"features"}`. Dann bleibt die Funktion unbekannt. Acht Nullbytes sind eine gültige Antwort. In beiden Fällen läuft das Messabo weiter.
- Die lokale Schnittstelle akzeptiert für `POST /local/ble/features` nur die aktuelle Sitzung der aufrufenden Seite mit dem Feld `session`. Das Zeitlimit der Bridge beträgt 2,1 Sekunden, das der App 2,4 Sekunden. Nach dem Trennen verfallen die Angaben.
- Fehler haben die Form `{"type":"error","message":"…"}`. Bei ungültigen Befehlen bleibt der Prozess aktiv. Ein gescheiterter Aufbau, fehlende Berechtigung oder ein Fehler beim Lesen des Messstroms beendet ihn mit Status 1. Für den Aufbau gelten 15 Sekunden ab Auswahl.
- Nach `connected` endet die Sitzung mit einem einzelnen `disconnected`. Bei normalem Ende ist der Exitstatus 0. Auch das Prozessende im aufrufenden Code behandeln.

| Art | Protokoll | Dienst | Messwert | Zahl im JSON-Feld `characteristic` |
| --- | --- | --- | --- | --- |
| trainer | FTMS | 0x1826 | Indoor Bike Data 0x2AD2 | 10962 |
| trainer | CPS | 0x1818 | Cycling Power Measurement 0x2A63 | 10851 |
| heart | HRS | 0x180D | Heart Rate Measurement 0x2A37 | 10807 |

Der Trainer bevorzugt FTMS. Fehlt der Dienst oder die passende Charakteristik oder scheitert die Bestätigung des Abos, versucht der Helfer CPS, sofern verfügbar. Er nutzt genau ein Abo. Liefert ein bestätigtes FTMS-Abo unvollständige Messwerte, ergänzt der Helfer diese nicht aus CPS.
