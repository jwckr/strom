# Fahrfilme für Strom entdecken

Die MP4-Dateien zeigen die gerenderte Welt samt Reifenaufstand, Scheinwerferkegel auf der Straße und Schatten. Die Seite legt die transparente Fahrerin darüber. Die vorhandenen Standbilder und die App bleiben unverändert. Dieses Werkzeug ist nur für die Offline-Aufnahme unter Linux gedacht.

## Einbau

- Die acht Dateien aus `media/` haben die gleichen Basisnamen und Seitenverhältnisse wie die WebPs. Für die Platzierung unverändert `placement()` aus [frame.ts](../../../entdecken/frame.ts) benutzen.
- Jeder Film hat genau 450 Frames bei 30 fps. Die Fahrerin legt bei 7,5 m/s genau 0,25 m pro Frame zurück. Bei 76 U/min ergeben sich 19 Kurbelumdrehungen in 15 Sekunden. Das letzte Bild beginnt bei 449/30 s. Das nächste Bild würde bereits zu Sekunde 15 gehören. In den Bildern 430 bis 449 blendet der Film weich auf die 20 Bilder unmittelbar vor Bild 0 über. Auf Bild 449 folgt deshalb Bild 0 wie jedes andere Bild. Die Seite braucht dafür keinen eigenen Übergang.
- `motion-lights.json` im Paket enthält je Szenen-ID 450 Einträge des vorhandenen Typs `Light` in Radkoordinaten, in beiden Formaten identisch. Am Ende folgen die Werte derselben Blende. Für ein dargestelltes Videobild mit `mediaTime` aus `requestVideoFrameCallback` den Index `Math.min(449, Math.round(mediaTime * 30))` verwenden. Bei fortlaufender `currentTime` abrunden. Die Pose folgt derselben Zeit. `lights.json` im Paket enthält nur die vier Startwerte für den Vergleich. Die ursprüngliche Lichtdatei der Standbilder behalten.
- `posters/` enthält Frame 0 der fertigen Filme als WebP ohne Fahrerin. Für die Berliner Motive sind diese Bilder besonders wichtig. Die vorhandenen Standbilder zeigen andere Stellen derselben Runde.
- `samples/` zeigt die projizierte WebGL-Fahrerin vor dem Kodieren bei 0, 5, 10 und 14,967 s. `decoded/` zeigt die Wiedergabe mit Fahrerin in Chrome im Abstand von etwa zwei Sekunden. `evidence/` enthält Aufnahmedaten, GPU-Protokolle und Messwerte. `motion/` enthält Werkzeuge und Bericht. Im Paket prüft `sha256sum -c SHA256SUMS` alle Dateien.

## Nachbau unter Linux

Alle Befehle laufen im Projektstamm. Die Aufnahmen stammen aus einer früheren Fassung der Szene. Mit dem aktuellen Quellstand können einzelne Bilder abweichen. Benötigt werden Node mit Type Stripping, Google Chrome mit Hardware-Vulkan, FFmpeg mit libx264 und libwebp sowie ffprobe. Die Quelldaten werden ausschließlich lokal gelesen. Die GPU-Nutzung vorab abstimmen.

```bash
npm_config_cache="$PWD/.cache/npm" nice -n18 npm ci --no-fund --no-audit
D=tools/entdecken/motion
export STROM_ASSETS="$PWD/public"
(cd "$STROM_ASSETS/panorama" && nice -n18 sha256sum -c "$OLDPWD/tools/entdecken/media.sha256")
npm run assets:check -- --current
nice -n18 node --experimental-strip-types --test --test-concurrency=1 "$D/motion.test.mjs"
nice -n18 node_modules/.bin/vitest run --maxWorkers=1 tools/entdecken
```

Eine Motivsuche mit `bash "$D/run.sh" survey messedamm grunewald` liefert Berliner Weitwinkelproben im Abstand von zehn Metern. Mit `bash "$D/run.sh" scout rhein` oder einer anderen Szenen-ID jedes zehnte Bild der ausgewählten Fahrt in kleiner Auflösung prüfen. Für die endgültige Ausgabe in einer Bash-Sitzung je Szene einen vollständigen GPU-Lauf ausführen. Jeder Lauf erhält automatisch einen eigenen privaten Ordner. Prüfen, ob die Probe Hardware-Vulkan meldet und der Prozess erfolgreich endet. Für jeden abgebrochenen Lauf wieder von vorn beginnen. Für kürzere Reservierungen sind auch getrennte vollständige Aufnahmen mit `render-wide` und `render-tall` möglich. In diesem Fall je Format das jeweilige Aufnahmeverzeichnis in `clips` aufnehmen. `lead` rendert in einem eigenen kurzen Lauf die Bilder -20 bis 0 beider Formate. Alle folgenden Werkzeuge erwarten je Film ein Paar `AUFNAHME:VORLAUF` aus zwei gleichnamigen Ordnern.

```bash
set -eu -o pipefail
D=tools/entdecken/motion
OUT=$(mktemp -d "$PWD/.cache/stadtfilm-XXXXXX")
mkdir "$OUT/package"
clips=()
for scene in rhein grunewald bruecke messedamm; do
  bash "$D/run.sh" render "$scene" | tee "$OUT/$scene.log"
  bash "$D/run.sh" lead "$scene" | tee "$OUT/$scene-lead.log"
  run=$(head -n1 "$OUT/$scene.log")
  lead=$(head -n1 "$OUT/$scene-lead.log")
  for format in wide tall; do
    clip="$scene-$format"
    clips+=("$run/$clip:$lead/$clip")
    bash "$D/encode.sh" "$run/$clip" "$lead/$clip" "$OUT/package/media"
  done
done
bash "$D/run.sh" review "$OUT/package/media" "${clips[@]}" | tee "$OUT/playback.log"
nice -n18 node --experimental-strip-types "$D/package.mjs" "$OUT/package" "$(head -n1 "$OUT/playback.log")" "${clips[@]}"
(cd "$OUT/package" && nice -n18 sha256sum -c SHA256SUMS)
```

## Schleifenende für vorhandene Aufnahmen

Die 450 Rohbilder einer Fahrt bleiben unverändert und werden nur gelesen. Neu gerendert wird allein der Vorlauf. Danach entsteht der ganze Film neu aus den Rohbildern. Der fertige Film wird nicht ein zweites Mal komprimiert.

- [timeline.mjs](timeline.mjs) legt mit `lead` die Länge der Blende fest. Position, Szenenzeit und Trittphase laufen für negative Bildnummern einfach weiter. Bild -20 zeigt dieselbe Kurbelstellung wie Bild 430, weil 15 Sekunden genau 19 Umdrehungen sind.
- Der Vorlauf liegt als `000.jpg` (Bild -20) bis `019.jpg` (Bild -1) im Ordner. `020.jpg` ist Bild 0 zur Kontrolle und kommt nicht in den Film. Kamera und Licht müssen dort exakt der Aufnahme entsprechen, sonst brechen Kodierung und Paket ab.
- [loop.mjs](loop.mjs) enthält die Kurve für Bild und Licht. Mit `x = (Bild - 429) / 21` gilt der Anteil `x² · (3 - 2x)`. FFmpeg mischt die JPEG-Werte in voller Auflösung vor dem Verkleinern.

Die Filme und Poster vom 28. Dezember 2026 sind mit der früheren, ungenaueren Farbumrechnung entstanden und rund zwei Stufen dunkler als die Rohbilder. Für neue Filme zu diesen Postern überall `COLOUR=posters` setzen. Werden auch die Poster erneuert, die Variable weglassen.

```bash
set -eu -o pipefail
export COLOUR=posters
D=tools/entdecken/motion
OLD="${OLD:?Pfad zu den bisherigen Filmen unter panorama angeben}"
OUT=$(mktemp -d "$PWD/.cache/schleife-XXXXXX")
mkdir "$OUT/paket" "$OUT/messung"
# Reihenfolge: rhein, grunewald, bruecke, messedamm, jeweils wide und tall
captures=(/pfad/zu/rhein-wide /pfad/zu/rhein-tall ...)
pairs=()
for capture in "${captures[@]}"; do
  name=$(basename "$capture"); scene=${name%-*}
  [[ -e "$OUT/$scene.log" ]] || bash "$D/run.sh" lead "$scene" > "$OUT/$scene.log"
  lead="$(head -n1 "$OUT/$scene.log")/$name"
  bash "$D/encode.sh" "$capture" "$lead" "$OUT/paket/media"
  nice -n18 node --experimental-strip-types "$D/compare.mjs" "$OUT/paket/media" "$OLD" "$OUT/messung" "$capture:$lead"
  pairs+=("$capture:$lead")
done
nice -n18 node --experimental-strip-types "$D/loop-package.mjs" "$OUT/paket" "$OLD" "$OUT/messung" "${pairs[@]}"
(cd "$OUT/paket" && nice -n18 sha256sum -c SHA256SUMS)
```

[compare.mjs](compare.mjs) prüft einen Film gegen seine Rohbilder und gegen den bisherigen Film: Platz jedes einzelnen Bildes, Sprung an der Naht, bitgleiche Bilder, Poster, SSIM und Anschluss an Bild 0. [loop-package.mjs](loop-package.mjs) stellt daraus das kleine Paket mit acht Filmen, `motion-lights.json`, Kontaktbögen, Bericht und Prüfsummen zusammen.

## Übernahme

Vor der Übernahme die Bildfolgen mit den Aufnahmen aus dem Wiedergabelauf vergleichen. Bei geänderten Strecken, Treibern, Chrome- oder FFmpeg-Versionen können sich die Pixel und die Prüfsummen ändern. Die Renderdateien bleiben außerhalb von Git.

Kartendaten © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Weitere Quellen und Modellgrenzen wie bei [Strom entdecken](../README.md).
