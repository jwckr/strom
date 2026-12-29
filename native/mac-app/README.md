# Strom.app für Apple Silicon

Ein Doppelklick auf `Strom.app` öffnet [das Training](http://localhost:5190) im normalen Google Chrome. Verwende weiterhin dasselbe Chrome-Profil. Der Start über Launch Services übergibt nur die URL. Chrome entscheidet bei mehreren Profilen, welches sie öffnet. Fahrten, Zwischenstände und Web-Bluetooth-Freigaben bleiben im jeweiligen Browserprofil.

Über das Fahrrad in der Menüleiste kannst du das Training erneut öffnen oder Strom beenden. Lass den Tab während der Fahrt geöffnet. **Erst speichern, dann beenden.** Vor dem Stoppen des eigenen Servers fragt die App nach. Chrome und ein bereits vorgefundener Server laufen weiter. Bei der ersten Mac-Suche kann macOS nach der Bluetooth-Freigabe fragen.

## Einmalig lokal bauen

Für macOS ab 13 auf Apple Silicon mit Xcode Command Line Tools und Node.js ab 22.12. Beim Start benötigt die App nur Google Chrome. Node.js liegt im Paket. Lässt es sich nicht starten, prüft sie der Reihe nach `~/.local/bin/node`, `/opt/homebrew/bin/node`, `/usr/local/bin/node` und die Homebrew-Pfade `/opt/homebrew/opt/node@{24,22}/bin/node`.

Im Projekt mit dem bereits getesteten Web-Build ausführen. Der Paketbau erstellt den [BLE-Helfer](../mac-ble/) direkt in der neuen App aus den zugehörigen Quellen. Der Helfer im Entwicklungsordner bleibt unverändert. Die festgelegte Node.js-Fassung lädt `runtime.mjs` einmalig von nodejs.org nach `.cache/runtime` und prüft sie gegen die hinterlegte Prüfsumme.

```sh
node native/mac-app/runtime.mjs
node native/mac-app/build.mjs .cache/abnahme
```

Das Argument ist der Pfad zum fertigen Web-Build. Ohne Argument gilt `STROM_DIST`, sonst `dist` im Projekt. Die Ausgabe nennt das fertige Paket unter `.cache/strom-app-XXXXXX/Strom.app`. Im Finder lässt sich der Pfad mit ⇧⌘G aufrufen. Jeder Bau erhält ein neues Verzeichnis. Das Skript installiert, öffnet und ersetzt keine App.

- Der Bau übernimmt den gesamten gewählten Ordner samt Medien und 3D-Paketen nach `Contents/Resources/dist`. Nur einen vertrauenswürdigen, rein öffentlichen Build angeben. Links, versteckte Einträge, unbekannte Dateitypen und typische private Exporte führen zum Abbruch. Die Dateinamenprüfung erkennt keine in öffentlichen Dateien eingebetteten persönlichen Daten.
- Aus dem Projekt des Bauskripts stammen `scripts/start.mjs`, `scripts/ble-bridge.mjs`, `scripts/asset-id.mjs`, `scripts/assets.sha256` und das Icon aus `public/strom.svg` (bis 48 Pixel aus `public/strom-klein.svg`). Die Skripte und ihre Daten behalten ihre relativen Pfade. Das Bauskript erstellt den Helfer unter `Contents/Resources/.cache/strom-ble`, prüft ihn, signiert die App lokal ad hoc und prüft die Signatur. Keine Notarisierung oder automatische Aktualisierung.
- Der Web-Build trägt die Kennung der enthaltenen Streckendaten und Filme in `dist/index.html`. Eine Grundinstallation ohne Medien und eine Installation mit älteren Filmen haben jeweils eine eigene Kennung. Der Bau prüft die Kopie in der App. Fehlt die Kennung oder passen die Daten nicht mehr, baue zuerst die Web-App neu. Ein Start aus dem Paket erfordert keinen Download.
- Das Paket läuft auch außerhalb des Checkouts. Bei Änderungen erneut bauen. Eine laufende App erst nach der Fahrt beenden, bevor du sie verschiebst oder zu einer anderen Fassung wechselst.

- `Contents/Resources/node` enthält das offizielle Node.js mit seiner eigenen Signatur und Lizenz. Für eine neue Fassung Version und beide Prüfsummen in [runtime.mjs](runtime.mjs) ändern.
- [licenses.mjs](licenses.mjs) legt unter `Contents/Resources/Lizenzen` die Lizenztexte und `Strom-Kartendaten.zip` ab. Das Archiv ist das Angebot der aus OpenStreetMap abgeleiteten Daten nach der ODbL. Es enthält alle Tabellen und Koordinatenlisten unter `src`. Neue Kartendaten in anderen Dateien dort ergänzen. In der App führt **Lizenzen und Kartendaten** im Menü dorthin.

## Weitergeben

```sh
node native/mac-app/dmg.mjs .cache/strom-app-XXXXXX/Strom.app
```

Das Skript legt `Strom-<Version>.dmg` samt SHA-256 neben die App. Im Image liegen Strom, ein Verweis auf „Programme“ und [die englische Anleitung](<Read me first.txt>). Die App ist nicht notarisiert. Auf einem anderen Mac muss sie beim ersten Start unter **Datenschutz & Sicherheit** freigegeben werden. Vor einer Veröffentlichung diesen Weg einmal auf einem fremden Mac prüfen, einschließlich der Bluetooth-Suche durch den mitgelieferten Helfer. Die [Produktseite](../../produkt/) beschreibt dieselben Schritte.

## Start und Fehler

Die App prüft per `HEAD` auf IPv4 den Status 200, HTML, `X-Strom: local-v1` und die Fassung in `X-Strom-Version`. Sie folgt keinen Weiterleitungen und bricht auch bei einem belegten IPv6-Loopback auf Port 5190 ab. Die Kennung schützt vor einer Verwechslung mit anderen Diensten. Ein absichtlich nachgeahmter Server kann dieselbe Kennung liefern.

Die Fassung ist der SHA-256 über `scripts/start.mjs`, `scripts/ble-bridge.mjs`, `dist/index.html`, die optionale `dist/entdecken/index.html` und den lokal vorhandenen Helfer `.cache/strom-ble` in dieser Reihenfolge. Der Server merkt sich beim Start seine Skripte und liest beim Versionsvergleich beide Einstiegsseiten und den Helfer neu. Ein alter Prozess fällt deshalb auch dann auf, wenn er bereits die neue Oberfläche ausliefert. Die App berechnet den Wert aus ihrem Paket, `npm start` aus dem Projekt. Es gibt keine Versionsnummer zu pflegen.

- **Gleiche Fassung** – der laufende Server wird weiterverwendet, auch aus einem anderen Ordner mit identischem Inhalt oder nach einem neuen Web-Build im selben Ordner.
- **Ältere oder andere Fassung** – Strom öffnet Chrome nicht und nennt die Schritte. Erst speichern, die bisherige Fassung an ihrem Startort beenden, dann neu starten. Server ohne `X-Strom-Version` zählen dazu. Strom beendet den gefundenen Prozess nicht und wechselt nicht auf einen anderen Port.

Die Kennung der Web-App berücksichtigt die Inhalte aller in `scripts/assets.sha256` benannten Dateien. Ein fehlender Eintrag zählt anders als eine vorhandene Datei. Sie bestätigt die Übereinstimmung mit dem Web-Build. Ob das offizielle Datenpaket vollständig und unverändert ist, prüft separat `npm run assets:check`. Ein Web-Build ohne Helfer kann weiterhin ohne Mac-Suche laufen. Beim lokalen App-Start muss der Helfer vorliegen.

Vite erzeugt aus dem fertigen Bundle `dist/strom-web.json`. Es enthält die SHA-256-Werte beider HTML-Seiten und aller erzeugten Dateien unter `assets/`, einschließlich nachgeladener Module, Worker und CSS. Eine weitere Prüfsumme gilt nur der sortierten Liste. Bei älteren Builds ohne Liste die Web-App neu bauen. Wer mit `copyPublicDir: false` baut, muss nach dem Kopieren der Medien `verifyWebAssets(project, dist)` aus `scripts/asset-id.mjs` aufrufen. Die Filmedition prüft ihre vorbereitete Ausgabe bereits beim Bau.

Paketbau, `--no-build` und `--test-app` prüfen Programm und Medien. Vor jeder Antwort auf die Einstiegsseiten, auch auf `HEAD /`, prüft der Server die Liste und die Dateimerkmale erneut. Nur bei Änderungen berechnet er die betroffenen Datei-Prüfsummen neu. Bei einem Fehler antwortet er mit 503 ohne Versionskennung. Die laufende Fahrt wird nicht beendet. Bei der Wiederverwendung prüft Strom.app den antwortenden Server. Die ungenutzten Module einer zweiten App-Kopie liest der native Starter dabei nicht.

Die Prüfung erkennt Kopierfehler. Sie ersetzt keine Signatur und schützt weder vor einer absichtlich neu berechneten Liste noch vor einem Austausch während der Auslieferung. Medien werden im laufenden Betrieb nicht fortlaufend geprüft. Vor dem Austausch immer erst die Fahrt speichern und den Server beenden.

Bei `npm start` reserviert der lokale Server vor dem Bau den Port. Auch ein zweiter gleichzeitiger Start oder ein Server mit verzögerter Antwort darf die Dateien einer laufenden Fahrt nicht überschreiben. Nach einer Änderung des Datenpakets zuerst die Fahrt speichern und den bisherigen Server schließen.

Bei freiem Port startet die App aus ihren Ressourcen `node scripts/start.mjs --no-build --no-open` und wartet auf die Bestätigung, bevor sie Chrome öffnet. Fehlt der Einstieg oder stimmen die kopierten Daten beim Serverstart nicht mit der Kennung überein, meldet der Starter einen Fehler. Er ruft im Paket kein `npm` auf. Für einen erneuten Versuch dient **In Chrome öffnen** im Menü.

## Isoliert prüfen

```sh
bash native/mac-app/test.sh
```

Der Test baut ein temporäres Paket unter `.cache`, verschiebt es, vergleicht die Kopien und prüft die Signaturen nach Entfernen der Testquellen. Simulierte HTTP-Antworten und ein Node-Prozess ohne Netzwerk prüfen Start, Wiederverwendung und Beenden. Weder Strom.app noch Chrome, Bluetooth oder ein echter Server werden gestartet.
