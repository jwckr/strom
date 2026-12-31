# Film der Startseite

## Einstiegsfilm

Acht ruhige Einstellungen aus Düsseldorf und Berlin, zusammen 36 Sekunden in einer Schleife. Die Fahrerin fährt rechts im Bild, links stehen Logo, Karte, Stadt und Knöpfe. Diese liegen nicht im Film. Die App zeichnet sie aus den echten Strecken, `src/ui/welcomeFilm.ts` zählt dafür mit denselben Zeiten.

Das geprüfte Datenpaket liefert den fertigen Film samt Startbild. `auftakt.mp4` und `auftakt.webp` kommen wie alle Bilder über das Datenpaket und nicht ins Repository. Die [Anleitung zur Aufnahme](Aufnahme.md) beschreibt Kamera, Standbilder, Clips und Schnitt. Wer Reihenfolge oder Startpunkt ändert, ändert beide Listen. `welcomeFilm.test.ts` vergleicht sie.

## Streckenfilme

Die Seite nach **Workout starten** hat pro Strecke und Tageszeit einen eigenen Film und ein erstes Bild. [Die Aufnahmeliste](routes.mjs) enthält Einstieg in Metern, Tageszeit, lokale Szenenzeit, Leistung und Beispielausrüstung. Die Aufnahmen zeigen verschiedene Abschnitte einer Runde. Das gewählte Outfit und der eigene Startpunkt gelten beim Fahren und in der 3D-Vorschau der Umkleide.

Die [Aufnahme](drive.mjs) startet mit 20 simulierten Sekunden Vorlauf für die Fahrphysik und 30 Bildern für die Kamera. Sie zeichnet dieselbe 3D-Welt wie beim Fahren mit der Menükamera. Der [Schnitt](previews.mjs) blendet über 24 Bilder vom Ende der Fahrt in deren Anfang. Der nächste Schleifendurchlauf beginnt genau nach diesen Bildern. Erst danach wird das Standbild aus dem ersten Bild des H.264-Films gewonnen. Bildformat 1600 × 900, 30 Bilder/s, keine Tonspur. Ein Tagesfilm hat 456 Bilder, ein Abendfilm 396.

Unter Linux aus dem Projektverzeichnis mit den geprüften lokalen Daten in `public`, Google Chrome, FFmpeg mit libx264 und ffprobe. Den Grafiktest vor dem Rendern wie in den [Hinweisen für Linux](../rides/README.md) ausführen.

```sh
npm run assets:check
export STROM_VULKAN=1
mkdir -p ~/.cache/strom-review
python3 tools/rides/gpu_job.py --wait 1200 --seconds 360 ~/.cache/strom-review/film-gpu.jsonl \
  nice -n 16 node tools/welcome/previews.mjs city-sunset havel-day
```

Der Befehl legt ein neues Verzeichnis an und gibt dessen Pfad aus. Mit `STROM_FILM_OUTPUT` lässt sich der Zielordner wählen. Ohne Angabe verwendet das Werkzeug `~/.cache/strom-review`. Mit `--all` anstelle der beiden Namen werden alle achtzehn Filme neu erstellt. Dafür das Zeitlimit auf dem Testrechner erhöhen. Das Werkzeug schreibt weder ins Datenpaket noch in eine installierte App. Die Aufnahmen brauchen keinen Bluetooth-Zugriff und kein persönliches Browserprofil.

### Paderborn

Das [öffentliche Datenpaket 0.1.2](../../scripts/assets-release.sha256) enthält drei Filme und sechs Bilder der ausgebauten Strecke Haxterberg und Almetal. `npm run assets:sync` holt sie zusammen mit dem detaillierten Stadtmodell. Ohne die Aufnahmen zeigt Strom das Höhenprofil.

#### Historische Vorschauen

[Davids optionales Vorschaupaket](https://github.com/DavidIsermann/strom/releases/tag/paderborn-previews-v1) enthält die frühere Fassung der Strecke. Die [neun Prüfsummen](paderborn.sha256) gehören nur zu diesem Paket. Die neueren Aufnahmen der ausgebauten Stadt stehen in der [Entwicklungsprüfliste](../../scripts/assets.sha256).

Zum Einspielen der frühen Vorschauen zuerst das Archiv von der verlinkten Seite herunterladen. Im Projektstamm `ARCHIV` auf die heruntergeladene Datei setzen. Die folgenden Befehle prüfen das Archiv und alle neun Dateien und lassen bereits vorhandene Aufnahmen unangetastet.

```sh
(
  set -eu
  mkdir -p .cache
  probe="$(mktemp -d "$PWD/.cache/paderborn.XXXXXXXX")"
  printf '%s  %s\n' f5a1b65de2e66feb70709700788ae4d743fd5828c57c29cfce44b580446e4231 "$ARCHIV" | shasum -a 256 -c -
  tar -xzf "$ARCHIV" -C "$probe"
  (cd "$probe" && shasum -a 256 -c "$OLDPWD/tools/welcome/paderborn.sha256")
  cut -c 67- tools/welcome/paderborn.sha256 | rsync -rt --ignore-existing --files-from=- "$probe/" public/
)
```

Danach neu bauen oder den Entwicklungsserver neu starten.

#### Neue Aufnahmen

Die drei Ausschnitte der Runde Haxterberg und Almetal zeigen den Markt, Schloß Hamborn und die Michaelstraße. Das Datenpaket enthält je einen Film, ein Startbild und ein WebP für die Ansichten nach der Fahrt. Für neue Aufnahmen braucht man zusätzlich `cwebp`. Der erste Befehl gibt den neuen Ordner aus.

```sh
node tools/welcome/previews.mjs haxterberg-day haxterberg-sunset haxterberg-dusk
```

Für die nächsten Schritte `AUSGABE` auf diesen Ordner setzen.

```sh
for licht in day sunset dusk; do
  name="haxterberg-$licht"
  cwebp -q 83 "$AUSGABE/$name.jpg" -o "$AUSGABE/$name.webp"
done
node tools/welcome/check.mjs "$AUSGABE" haxterberg-day haxterberg-sunset haxterberg-dusk
```

#### Paderborner Seentour

Die Streckenfilme zeigen den Padersee, die Franz Dirksmeyer-Brücke am Lippesee und Schloss Neuhaus. Die Menükamera zeigt die Ufer links vom Rad und hebt beim Schloss den Blick zu den Türmen. Der Startfilm bleibt unverändert. Die [alten Prüfsummen](seentour.sha256) dokumentieren Davids [erste Aufnahmen](https://github.com/DavidIsermann/strom/releases/tag/seentour-previews-v1) vor dem neuen Stadtmodell.

Für die aktuellen Filme mit `public/paderborn/seentour.bin` wie bei Haxterberg aufnehmen, die WebP-Bilder erzeugen und die Schleifen prüfen. Die Sollwerte für alle neun Dateien und das Modell stehen in [scripts/assets.sha256](../../scripts/assets.sha256). Das veröffentlichte Datenpaket bleibt unverändert.

```sh
node tools/welcome/previews.mjs seentour-day seentour-sunset seentour-dusk
```

### Grafenberger Bergrunde

Die drei [Streckenfilme](routes.mjs) zeigen die Rennbahnstraße ab 6.446 m, den ARAG-Tower ab 21.796 m und den Flachsmarkt ab 9.279 m. `menuCamera` ändert nur den Bildausschnitt der jeweiligen Aufnahme. Der gemeinsame Einstiegsfilm bleibt unverändert.

Die neuen Aufnahmen zeigen den ARAG-Tower ohne nachgezeichnetes Firmenzeichen. Aus Davids [erstem Vorschaupaket](https://github.com/DavidIsermann/strom/releases/tag/grafenberg-previews-v1) lässt sich das [Fassadenmodell](../grafenberg/README.md) einzeln übernehmen. Die [alten Filmprüfsummen](grafenberg.sha256) dokumentieren nur den ersten Stand.

```sh
(
  set -e
  mkdir -p .cache public
  curl -fL 'https://github.com/DavidIsermann/strom/releases/download/grafenberg-previews-v1/grafenberg-previews.tar.gz' -o .cache/grafenberg-previews.tar.gz
  printf '%s\n' '701642a90b74010d30c77a8ca34729485ea576dc6086a0df4c557d1ded8f1eac  .cache/grafenberg-previews.tar.gz' | shasum -a 256 -c -
  tar -xzf .cache/grafenberg-previews.tar.gz -C public grafenberg/ufer.bin
  printf '%s\n' '19d4cc9f51b145911f0f163a935adca9392a1e20bfd98884e9bb2af9142a0e9d  public/grafenberg/ufer.bin' | shasum -a 256 -c -
)
```

Für die aktuellen Filme mit `public/grafenberg/ufer.bin` wie bei Haxterberg aufnehmen, die WebP-Bilder erzeugen und die Schleifen prüfen. Die Sollwerte für alle neun Dateien und das Modell stehen in [scripts/assets.sha256](../../scripts/assets.sha256). Das veröffentlichte Datenpaket bleibt unverändert.

```sh
node tools/welcome/previews.mjs grafenberg-day grafenberg-sunset grafenberg-dusk
```

Nach der Installation die Web-App neu bauen. Für jede Lichtstimmung verwendet Strom die vorhandenen Dateien. Ohne Bild zeigt es eine gezeichnete Ansicht, ohne Film bleibt das Bild stehen.

### Prüfung

Der [Filmtest](check.mjs) prüft ohne Auswahl den Einstiegsfilm, die 15 Streckenfilme des Datenpakets und vorhandene optionale Aufnahmen samt Startbildern. Mit `--all` sind alle 22 Filme erforderlich. Einzelne Aufnahmen lassen sich mit ihrem Namen prüfen. Fehlt ein Film oder sein Startbild, schlägt die Prüfung fehl.

```sh
node tools/welcome/check.mjs public/scenes
node tools/welcome/check.mjs "$AUSGABE" city-sunset havel-day
```

Der Test prüft Bildgröße, Bildzahl, Bildformat, Takt und Zahl der Spuren. Er dekodiert jedes Bild und misst in einer Übersicht von 96 × 54 Pixeln die durchschnittliche absolute Abweichung der RGB-Werte gegenüber dem vorigen Bild. `poster` beschreibt das erste Bild gegenüber dem Startbild, `loop` die Naht zwischen letztem und erstem Bild. `peakFrame` zählt ab null und bezeichnet das zweite Bild des stärksten Wechsels. `duplicates` zählt identische Nachbarbilder in dieser Auflösung. Bewegte Objekte können hohe Werte erzeugen. Deshalb die auffälligen Bilder in Originalgröße kontrollieren. Auf der Rheinrunde verdeckte ein entgegenkommendes Rad den Fahrer im Tagesfilm. Der Einstieg bei 48 m hält die Kamera frei.

Nach der Sichtkontrolle MP4 und JPEG gemeinsam unter `scenes/` in das Datenpaket beider Rechner übernehmen. Die Prüfsummen der beiden Dateien und gegebenenfalls des zugehörigen WebP in [scripts/assets.sha256](../../scripts/assets.sha256) erneuern. Dann `npm run assets:sync`, `npm run assets:check`, den Web-Build und die Browsertests ausführen. Die Bildergebnisse bleiben außerhalb von Git. GPU, Codec und Änderungen an der Szene beeinflussen die Prüfsummen. Eine neue Aufnahme ist kein Ersatz für die Integritätsprüfung des ausgelieferten Pakets.
