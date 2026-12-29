# Stumme Kamerafahrten mit Fahrerin

Die Aufnahmen verwenden eine frühere Fassung der 3D-Welt und das Clubtrikot aus [entdecken/frame.ts](../../entdecken/frame.ts). Den Einstieg liefert das [Offline-Studio](../rides/render-studio.mjs). Erst beim Bündeln der Aufnahme fügt Vite einen Aufruf für die Kameraposition ein. Die App selbst bleibt unverändert. Die Zielfahrt benutzt das eingebaute Distanzziel mit Publikum.

## Aufnahme unter Linux

Im passenden Worktree nach Installation der npm-Abhängigkeiten. Die gemeinsame GPU vorher abstimmen. Jeder Aufruf von `run.sh` nimmt die Sperre, prüft Chrome mit Vulkan und gibt einen frischen Ordner in der lokalen `.cache` aus. Die Daten in `~/.cache/strom-assets` werden nur gelesen. Für eine Einstellung rund 3 GB freien Platz für verlustfreie Einzelbilder einplanen.

```sh
nice -n18 node --test --test-concurrency=1 tools/stammfilm/optics.test.mjs
bash tools/stammfilm/run.sh draft sonne bogen
bash tools/stammfilm/run.sh master sonne
```

`draft` liefert neun JPEGs je Motiv mit 768 × 432 Pixeln. `proof` zeichnet fünf Einzelbilder mit allen Teilbelichtungen in voller Größe. Für `master` jeweils einen Aufruf pro Motiv verwenden. Nach einem Abbruch den ganzen Aufruf in einem neuen Ordner wiederholen. Die Vorschau springt durch die Aufnahme. Der genaue Ort des Gegenverkehrs und die Bewegungen von Passanten können beim kontinuierlichen Durchlauf abweichen.

Nach dem vollständigen GPU-Lauf das ausgegebene Verzeichnis als erstes Argument übergeben. So bleibt die Karte während der CPU-Kodierung für andere frei.

```sh
nice -n18 node tools/stammfilm/finish.mjs "$AUSGABE" sonne
```

Die MP4-Datei und das Rezept stehen unter `deliver/`. Die MP4 enthält eine stumme H.264-Spur mit 2560 × 1440 Pixeln, 30 Bildern pro Sekunde, CRF 12, BT.709 und vorangestelltem Index. Der Prüflauf liest die Zeitmarken aller Pakete in Anzeigereihenfolge und dekodiert den Film vollständig. Er misst die mittlere absolute RGB-Differenz benachbarter Bilder in 160 × 90 Pixeln. Die Reihe steht in `*-motion.json`. Der Bogen `*-review.png` zeigt Anfang, Mitte, Ende und die Umgebung der drei stärksten Wechsel mit mindestens 13 Bildern Abstand. Die Bildnummern in `stats.review` zählen ab null. Auffällige Stellen zusätzlich in den PNGs kontrollieren.

## Kamera und Zeit

[shots.mjs](shots.mjs) enthält die Einstellungen. `from` und `finish` sind Meter ab Rundenstart, `speed` ist in m/s und `clock` die Szenenzeit in Sekunden. Das Rad fährt gleichmäßig mit der angegebenen Trittfrequenz in U/min. Die Uhr am Kai richtet sich wie im Offline-Studio nach der Lichtstimmung. Die ersten drei Werte in `start` und `end` sind die Abstände der Kamera nach vorn, rechts und oben in Metern, danach folgen die normierte Bildposition des Ziels von links und oben, der vertikale Bildwinkel in Grad und die Zielhöhe in Metern. Die Kamerarichtung folgt der geglätteten Straßenrichtung. Die Schräglage bleibt der Fahrerin überlassen.

Jede Teilbelichtung zeichnet die komplette Szene zu einem eigenen Zeitpunkt. `shutter` beschreibt die Belichtungsdauer als Anteil eines Bildintervalls, `radius` den Eintrittspupillenradius in Metern. Die optische Achse verschiebt sich so, dass die Schärfeebene durch die Fahrerin verläuft. Die GPU mittelt in linearem Licht und schreibt das Ergebnis als PNG. Die Rezeptdatei hält alle tatsächlich geladenen Daten mit SHA-256, Kameraparameter, Kleidung, Kodieroptionen und Prüfergebnisse fest. Andere Browser- oder Treiberversionen können zu abweichenden Pixeln führen.

Kartendaten © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Weitere Quellen und Bedingungen stehen in der App unter **Einstellungen → Daten und Lizenzen** sowie in den Streckendokumentationen für [Rhein](../../src/course/README.md) und [Havel](../../src/havel-course/README.md).
