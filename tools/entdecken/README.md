# Strom entdecken

[Strom entdecken](http://localhost:5190/entdecken/) ist ein eigener Einstieg in die lokale App. Beim Scrollen wechseln vier Orte am Rhein und an der Havel. Die Fahrerin bleibt an derselben Stelle im Bild. Unter der Fahrt zeigt die Seite die sieben Strecken mit Karte, Länge, Aufstieg und einer kurzen Fahrt. **App öffnen** führt auf demselben Server zur Startseite. Der Aufruf der Vorschau lädt weder die 3D-Stadt noch Sensoren oder das Fahrtenbuch. Die Spracheinstellung gilt für beide Einstiege.

## Lokale Ausgabe

Ohne Datenpaket zeigt die Tour das Strom-Logo und die sieben Streckenkarten mit Länge, Anstieg und Beschreibung. Fehlende Filme lassen keinen leeren Bereich zurück. Auch mit einem älteren Paket bleiben alle Karten sichtbar. Nach dem Abgleich und einem neuen Build kommen die im Paket enthaltenen Bilder und Filme hinzu.

```sh
npm run assets:sync
npm run build
```

Der normale Abgleich liefert die zehn Bilder und Lichtdaten in `public/panorama`. Für die Fahrt durch die Städte genügen diese Hintergründe und die animierte Fahrerin. Für die Strecken und den Vorspann verwendet die Seite die vorhandenen Filme der App. Die [Menüfilme](../welcome/README.md) zeigen die Grafenberger Bergrunde tagsüber an der Rennbahnstraße und die Paderborner Seentour abends an der Franz Dirksmeyer-Brücke. Die [Entwicklungsansicht](http://localhost:5187/entdecken/) verwendet dieselben Dateien. Die Medien liegen außerhalb von Git. Fehlt eine Aufnahme, überspringt die Seite diese Station bis zum nächsten Formatwechsel. Beim Drehen des Displays bleibt der Ort unter der Fahrerin erhalten.

## Ausgabe mit bewegter Umgebung

Die 36 Dateien der [Filmliste](film.sha256) bilden einen eigenen Satz. Diese Fassung enthält zusätzlich acht bewegte Hintergründe für Querformat und Hochformat, die Kamerafahrten, einen Film mit Ton sowie sechs Ansichten aus der App auf Deutsch und Englisch. Die vier eigenen Streckenfilme zeigen die drei Rheinrunden und die Havelrunde. Für Grafenberg und beide Paderborner Runden verwenden beide Ausgaben dieselben Menüfilme und Startbilder. Die gezeigten Trainingsdaten sind simuliert. Alle Aufnahmen stammen aus Strom. Sie bleiben außerhalb von Git.

Für einen gleichmäßigen Übergang zum Anfang verwenden alle acht Hintergründe die letzten 20 ihrer 450 Bilder als Blende. Die [Aufnahmewerkzeuge](motion/README.md) erzeugen dafür einen Vorlauf mit derselben Kamerabewegung und Kurbelstellung. `motion-lights.json` und die acht zugehörigen Filme müssen im selben Durchgang erzeugt und gemeinsam geprüft werden. Die [Messwerte](motion/BERICHT.md#schleifenende) zeigen den Übergang in beiden Bildformaten.

```sh
# Im Projektverzeichnis mit dem Entwicklungspaket und den 36 Filmdateien
npm run assets:check -- --current
MEDIEN="/pfad/zur/filmausgabe/panorama"
node tools/entdecken/build.mjs "$MEDIEN"
```

Die letzte Zeile ist der absolute Pfad eines neuen Ausgabeordners. Das Skript prüft Namen und SHA-256 aller Eingaben und Kopien, baut mit dem Vite-Modus `film` und kopiert nur die benötigten Dateien. Der Ordner `dist`, die öffentliche Anlagenliste und die installierte App bleiben unverändert. Der Pfad muss direkt auf den Ausgabeordner zeigen, da der lokale Server aus Sicherheitsgründen keine Verweise aus dem Verzeichnis verfolgt.

```sh
# Den soeben ausgegebenen Pfad einsetzen
export STROM_DIST="/absoluter/Pfad/zur/Ausgabe"
STROM_FILM=1 npx playwright test tests/produktseite.e2e.ts tests/entdecken.e2e.ts tests/entdecken-wechsel.e2e.ts tests/streckenbild.e2e.ts tests/filmfarben.e2e.ts --workers=1
```

Der Testserver öffnet die Vorschau auf Port 5189. **App öffnen** bleibt auf diesem Port. Das Fahrtenbuch ist dort separat, die Bluetooth-Brücke des Mac ist deaktiviert. Für das Training die lokale App auf Port 5190 starten. Für den Test der lokalen Ausgabe die beiden Variablen weglassen. Die Bildkontrolle der lokalen Ausgabe unter Linux läuft über `bash tools/entdecken/run.sh review`. Sie schreibt die Ansichten verschiedener Fenstergrößen und eine Stichprobe der Bildabstände in einen neuen Ordner unter `.cache`.

## Wiedergabe

- Die Tasten ← und → wechseln den Ort. Die vier Markierungen wählen ihn direkt. Die Pause hält die Pedale und die bewegte Straße an. Bei reduzierter Bewegung beginnt die Seite im Stand.
- Zwei Filme sind nur während einer Blende nötig. Eine Fahrt dauert 15 Sekunden und umfasst 19 Kurbelumdrehungen. Beim Wechsel orientiert sich der Tritt an der nächstgelegenen entsprechenden Pedalstellung des neuen Films. Die Kamerahöhe und das Licht sind pro Ort hinterlegt.
- Beim Drehen des Displays bleibt der Ort unter der Fahrerin erhalten. Fehlt ein Film, übernimmt sein Standbild. Fehlen alle Aufnahmen eines Formats, bleibt **App öffnen** erreichbar. Ohne WebGL 2 übernimmt das freigestellte Bild der Fahrerin.
- Außerhalb des sichtbaren Bereichs pausiert die jeweilige Vorschau. Die automatischen Filme sind stumm. Erst **Film ansehen** öffnet die 52 Sekunden mit Stadt, Fahrtwind und Fahrradgeräuschen.

## Aufnahmen und Streckendaten erneuern

[Die Streckenübersicht](../../entdecken/routes.json) leitet ihre vereinfachten Linien und Messwerte aus den sieben befahrbaren Runden ab. Bei Änderungen `node tools/entdecken/update-routes.mjs` im Projektverzeichnis ausführen und die Differenz prüfen. Die Tests vergleichen sie mit den tatsächlichen Strecken.

[Der Schnitt](deliver.mjs) verarbeitet die 1440p-Aufnahmen mit FFmpeg 8 und zscale. Die Aufnahmen und die fünf stummen Vorschauen verwenden sRGB mit BT.709-Matrix. So behält das Bild beim Übergang vom WebP zum ersten Videobild seine Helligkeit. Der Hauptfilm mit Ton wird nach BT.709 umgerechnet. Der [Farbvergleich](../../tests/filmfarben.e2e.ts) misst die Ausgabe des Browsers für alle fünf Bildpaare. [Die Tonmischung](dub.mjs) erzeugt die Geräusche der Fahrt mit dem Audiomodell der App in Chrome. Sie übernimmt das komprimierte Bild unverändert. Für jeden Lauf neue Ausgabepfade wählen.

```sh
node tools/entdecken/deliver.mjs "$MASTER" "$SCHNITT" strom fahrt strecke-city strecke-long strecke-north strecke-havel
node tools/entdecken/dub.mjs "$SCHNITT/strom.mp4" "$TON/strom.mp4"
npx tsc -p tools/entdecken --noEmit
npx vitest run --maxWorkers=1 tools/entdecken tests/entdecken-assets.test.mjs
```

Erst nach Prüfung von Bild und Ton das vertonte `strom.mp4` in den separaten Mediensatz aufnehmen und dessen Prüfsummen aktualisieren. Die zehn Dateien der lokalen Ausgabe behalten ihre eigene Liste [media.sha256](media.sha256).

Kartendaten © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Weitere Quellen für die Szenen und verwendeten Materialien wie in der App unter **Einstellungen → Daten und Lizenzen**. Hinweise zu den bearbeiteten Daten siehe [Rhein](../../src/course/README.md), [Grafenberg](../../src/grafenberg-course/README.md), [Havel](../../src/havel-course/README.md), [Haxterberg](../../src/paderborn-course/README.md) und [Seentour](../../src/paderborn-course/Seentour.md).
