# Aufnahme des Einstiegsfilms

Die acht Einstellungen aus [shots.mjs](shots.mjs) entstehen in der 3D-Welt der App. Jede dauert 5,2 Sekunden und hat 156 Bilder mit 2560 × 1440 Pixeln. [cut.mjs](cut.mjs) macht daraus den Film mit 36 Sekunden. Die App bleibt unverändert: [recording.mjs](recording.mjs) fügt den Aufruf der Kamera erst beim Bündeln der Aufnahme ein.

## Aufnehmen unter Linux

Im Projektverzeichnis mit installierten npm-Abhängigkeiten, Google Chrome mit Vulkan, einer NVIDIA-Karte, FFmpeg mit libx264 und ffprobe. `STROM_ASSETS` zeigt auf das geprüfte Datenpaket, ohne Angabe gilt `public`. Die Dateien werden nur gelesen. Die GPU-Nutzung vorher abstimmen.

```sh
# 1. Ohne Grafikkarte: Kamera, Zeiten, Kodierung und Schnitt
nice -n19 npx vitest run --maxWorkers=1 tools/welcome src/ui/welcomeFilm.test.ts
nice -n19 node --test tools/welcome/recording.test.mjs

# 2. Je drei Standbilder mit 960 × 540 Pixeln: Anfang, Mitte und Ende
bash tools/welcome/aufnahme.sh stills --all

# 3. Die Clips, alle oder einzeln
bash tools/welcome/aufnahme.sh clips --all
bash tools/welcome/aufnahme.sh clips heuss steinlanke
```

Jeder Aufruf von `aufnahme.sh` gibt einen neuen Ordner in `.cache/` aus. Er nimmt die gemeinsame GPU-Sperre über [gpu_job.py](../rides/gpu_job.py), bei Clips für jede Einstellung neu. Nach 20 Minuten bricht ein Auftrag ab. Neben jeder Aufnahme steht eine JSON-Datei mit Commit, lokalen Änderungen, Browserversion, Einstellung und geladenen Dateien. Jede geladene Datei muss der Prüfsumme in [assets.sha256](../../scripts/assets.sha256) entsprechen.

Nach einem Abbruch die betroffene Einstellung neu aufnehmen. Eine Datei `pending-*.mp4` ist unvollständig. Für den Schnitt müssen alle acht MP4 in einem Ordner liegen. Clips aus mehreren Läufen dorthin kopieren und dabei auf denselben Commit achten.

```sh
# 4. Schnitt und Prüfung, AUSGABE ist der ausgegebene Ordner
mkdir "$AUSGABE/film"
TMPDIR="$AUSGABE/tmp" nice -n19 node tools/welcome/cut.mjs "$AUSGABE/clips" "$AUSGABE/film"
nice -n19 node --input-type=module -e '
  import { inspectFilm } from "./tools/welcome/check.mjs"
  const film = process.argv[1] + "/auftakt"
  console.log(inspectFilm(film + ".mp4", film + ".webp", { id: "auftakt" }))' "$AUSGABE/film"
```

Ohne Zielordner schreibt `cut.mjs` nach `public/scenes`. Wie der Film ins Datenpaket kommt, steht in der [Übersicht](README.md).

## Kamera

[lens.ts](lens.ts) berechnet Kamera, Belichtung und Fahrt allein aus der Zeit der Einstellung. [stage.ts](stage.ts) zeichnet sie im Browser.

- `eye` und `look` sind Meter entlang der Strecke vor der Fahrerin, rechts der Strecke und über dem Asphalt. Beide wandern gleichmäßig von der ersten zur zweiten Position. Die Richtung kommt aus einer Sehne über 9 m nach beiden Seiten. `fov` ist der vertikale Bildwinkel in Grad.
- Die Fahrerin fährt konstant 7,5 m/s, also 39 m je Einstellung, mit 100 U/min und einer Anstrengung von 0,55. Die Uhr für Fluss, Verkehr und Passanten beginnt bei 24 Sekunden.
- Ein Bild besteht aus 10 oder 14 Teilbelichtungen, verteilt über 55 % des Bildintervalls. Sie erzeugen Bewegungsunschärfe und glatte Kanten. Mit `aperture`, dem Radius der Linse in Metern, bleibt die Fahrerin scharf und die Ferne verschwimmt. `shake` ist das Schwanken der Kamera in Metern.
- Die Schatten reichen 52 m weit bei 4096 × 4096 Pixeln. Beläge erhalten die höchste anisotrope Filterung der Karte.

## Zeiten

Bild `i` eines Clips beginnt bei `i / 30` Sekunden. Die Blenden dauern 21 Bilder. Teil `n` des Films (ab null) beginnt bei Bild `135 × n` mit Bild 21 des Clips. Seine letzten 21 Bilder blenden in die Bilder 0 bis 20 der nächsten Einstellung. Nach 1080 Bildern beginnt die Schleife von vorn. Die Namen auf der Karte wechseln in der Mitte der Blende, siehe [welcomeFilm.ts](../../src/ui/welcomeFilm.ts).

[recording.test.mjs](recording.test.mjs) schickt nummerierte Bilder durch Kodierung und Schnitt und liest alle 1080 Nummern zurück. [lens.test.ts](lens.test.ts) vergleicht die Lage des Rads mit abgelesenen Punkten im Film des Datenpakets.

## Was gleich bleibt und was nicht

Kamera, Teilbelichtungen und Fahrt folgen den Formeln des früheren Renderers. Alle 13 728 Teilbelichtungen stimmten im direkten Vergleich bis auf Rundungsfehler unter 10⁻¹¹ überein. Der frühere Renderer selbst gehört nicht zum Repository.

Die Bilder werden trotzdem nicht pixelgleich. Die Welt, das Rad und der Schattenwurf haben sich seit dem ersten Film weiterentwickelt, dazu kommen Browser und Treiber. Neue Bauten oder Bäume können die Sicht verstellen. Deshalb zuerst die Standbilder ansehen. In Kaiserswerth verdeckten Dach und Schornstein die Fahrerin im ersten Film fast die ganzen ersten 1,4 Sekunden. Deshalb beginnt die Einstellung jetzt 12 m später bei 28 128 m, mit derselben Kamerafahrt.

Kartendaten © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Weitere Quellen stehen in der App unter **Einstellungen → Daten und Lizenzen**.
