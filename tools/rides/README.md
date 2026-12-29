# Fahrt durch die vollständige 3D-Szene

`npm run test:rides` baut den aktuellen Renderer im Speicher, öffnet Chrome in einem leeren Testprofil und fährt alle fünf Kurse nacheinander. Alle Anfragen werden direkt aus dem Build und dem lokalen Datenverzeichnis beantwortet. Die Fahrt greift weder auf einen Netzwerkserver noch auf reale Bluetooth-Geräte oder den persönlichen Trainingsspeicher zu.

Vorab `npm ci`, `npm run assets:sync` und `npm run assets:check` ausführen. Für einen abweichenden Paketpfad die Variable `STROM_ASSETS` auf dessen Wurzel setzen. Fehlende Dateien zählen in dieser Prüfung als Fehler, auch wenn sie in der App durch Ersatzgeometrie aufgefangen würden.

```sh
# Alle Strecken mit Bildproben, pro Frame 0,1 simulierte Sekunden
STROM_REPORT="$PWD/.cache/laps" npm run test:rides

# Geschwindigkeit in Echtzeit, ohne Bildrücklesung
STEP=0 READBACK=0 STROM_REPORT="$PWD/.cache/realtime" npm run test:rides

# Feinprüfung bei der Tafel 759, Abendlicht
COURSES=long FROM=24460 UNTIL=24600 SHOTS=20 LIGHT=sunset CAMERA=side npm run test:rides

# Feste Kamerapositionen in Metern, volle Auflösung und verlustfreies PNG
COURSES=city STATIONS='1186 1850 2535 3682 4947 6108 7750 8360' npm run test:rides

# Dieselbe Beladung der Fähre von drei Punkten am Ufer
COURSES=long STATIONS='28580 28600 28620' STATION_TIME=208 CAMERA=chase npm run test:rides
```

Mit `STATIONS` entstehen Einzelbilder aus dem Renderer mit fester Weltzeit und reproduzierbarer Kameraführung. Bei gesetztem `STATION_TIME` wird zusätzlich die Pegeluhr für das jeweilige Licht festgehalten. Sonst unterscheiden sich zwei identische Ansichten am Burgplatz im Minutenzeiger. Das dient dem Vergleich von Materialien oder Geometrie, ohne die Bildrate des Spiels zu messen. Unter Linux kann `SOFTWARE=1` dafür Playwrights Chromium mit SwiftShader nutzen. Die Bilder und das JSON-Protokoll bleiben im lokalen Cache. Für die Beurteilung der MacBook-Leistung die vollständige Fahrt mit Hardwarebeschleunigung durchführen.

Der erste Lauf taugt zum Finden und Eingrenzen von Szenenfehlern. Er spielt bei 60 gezeichneten Bildern pro Sekunde etwa sechs Fahrsekunden pro Sekunde ab. Das Zeitprofil, die Fahrt im normalen Tempo und die Ergebnisse der [separaten Tests von Parser und Aufzeichnung](../endurance/README.md) entsprechend kennzeichnen.

`STATION_TIME` setzt die Weltzeit für alle gewählten Einzelbilder auf dieselbe Sekunde, auch für den Wert 0. Ohne diese Angabe entspricht die Weltzeit wie bisher 24 Sekunden plus Streckenmetern geteilt durch 7 m/s. Die gewählte Zeit steht als `worldSeconds` beim Bild. Bei einer fortlaufenden Testfahrt ist der Parameter unzulässig.

## Vorfahrt für die eigene Fahrt

Auf dem Mac teilen sich Testfahrt und persönliche Fahrt denselben Grafikchip. Beide zugleich ruckeln auf dem M1, und die Messwerte sind unbrauchbar. `test:rides` und `test:app-rides` starten deshalb nicht, solange ein anderer Browser die GPU mit mehr als 150 ms pro Sekunde belegt. Beginnt eine Fahrt erst später, endet der Test nach zwei aufeinanderfolgenden Messungen im Abstand von etwa vier Sekunden mit Code 75. Dies gilt auch für die einzeln aufgerufenen Szenenprüfungen. `test:e2e` beendet bei Konkurrenz seinen eigenen Playwright-Lauf per SIGINT, damit die Worker und der Testserver aufräumen können. Auf Linux entfällt die Prüfung. `STROM_SHARE_GPU=1` schaltet sie auf dem Mac bewusst ab.

Für UI-Tests ohne Hardwarebeschleunigung unter Linux steht `SOFTWARE=1 npm run test:e2e -- --timeout=120000` zur Verfügung. Derselbe Schalter erzwingt SwiftShader für die Einzelaufnahmen der Szenen und schaltet dort die GPU-Prüfung aus. Nur mit dem lokalen Testpaket verwenden. Softwarebetrieb beansprucht die CPU und eignet sich weder für Bildratenmessungen noch für eine Aussage über die Leistung des Mac. `test:app-rides` misst immer mit der normalen Grafikbeschleunigung.

## Prüfen und rendern unter Linux

Bei Aufrufen über Playwright kann Chrome direkt aus dem Installationsordner starten. Damit gelten die Vorgaben des lokalen Chrome-Startskripts nicht zwingend. Für NVIDIA-Karten unter Linux fordert `STROM_VULKAN=1` ausdrücklich ANGLE mit Vulkan an. `SOFTWARE=1` hat Vorrang. Ein Eintrag für OpenGL auf dem virtuellen Desktop sagt wenig über die aktive WebGL-Implementierung im Browser aus. [Die kleine Probe](probe.mjs) liest sechs wechselnde Farben zurück und meldet das tatsächliche WebGL-Gerät. Bei einem Hardware-Test mit Software-Renderer bricht sie ab.

```sh
export STROM_VULKAN=1 CHROME=chrome
dir="$(mktemp -d "$HOME/.cache/strom-review/vulkan.XXXXXX")"
export STROM_REPORT="$dir" COURSES=city STATIONS='42 1070 2750'
export WIDTH=1920 HEIGHT=1080 DPR=1 QUALITY=high RENDER_SAMPLES=30
python3 tools/rides/gpu_job.py --seconds 240 "$dir/gpu.jsonl" \
  bash -ec 'node tools/rides/probe.mjs && node tools/rides/run.mjs'
```

[Der Linux-Helfer](gpu_job.py) hält die Sperre in `~/.local/state/strom/gpu.lock` und für ältere Versionen zusätzlich in `~/.cache/strom-review/gpu.lock`. Auch nach einem Wechsel des Cache-Verzeichnisses bleibt nur ein aktueller Grafiklauf pro Nutzer möglich. Während ein anderer Auftrag läuft, beendet sich das Programm vor dem Start. Mit `--wait 900` wartet es bis zu 15 Minuten auf die Freigabe. Die Zeit für den eigenen Auftrag zählt erst danach. Es liest GPU 0 mit `nvidia-smi` rund alle 0,8 Sekunden aus, einschließlich der Belegung durch Desktop und andere Prozesse. Für die Tests unter Linux sind 88 % belegter Grafikspeicher und 80 °C als vorsichtige Abbruchgrenzen gewählt. Beim Überschreiten, bei einer fehlenden Messung oder Zeitüberschreitung beendet der Helfer die eigene Testgruppe. Unabhängig gestartete Prozesse bleiben unberührt. Für einen neuen Lauf jeweils eine frische Protokolldatei verwenden.

Der Grafiktest prüft zusätzlich den Arbeitsspeicher unter Linux. Er startet erst ab 5 GiB verfügbarem RAM (`MemAvailable` einschließlich freigebbarer Caches). Meldet Linux [PSI](https://docs.kernel.org/accounting/psi.html), wartet der Test auch bei einem Speicherstillstand von mindestens 5 % (`full avg10`). Beim Warten gibt er die Grafikkarte frei. Die Option `--wait` setzt für beides ein gemeinsames Zeitlimit. Im laufenden Test brechen weniger als 1,5 GiB verfügbarer RAM oder ein Speicherstillstand ab 15 % den eigenen Auftrag ab. Diese Schwellen halten unter Linux Platz für weitere Arbeiten frei. Die Messreihen enthalten `availableMiB` und bei vorhandenem PSI `stallPct`. Mit `python3 tools/rides/test_gpu_job.py` lassen sich die Regeln ohne GPU prüfen.

`RENDER_SAMPLES` erfasst je Standpunkt nach zwei Aufwärmbildern 1 bis 300 aufeinanderfolgende vollständige Szenen mit 7 m/s und 30 virtuellen Zeitschritten pro Sekunde. Eine synchrone Pixelrücklesung pro Bild wartet auf die fertige Berechnung. Die Liste `frames[].render.drawMs` enthält die Dauer für Szenenaufbau pro Bild, Zeichnen und Rücklesen im bereits geladenen Modell. Datei-Export, anfänglicher Weltaufbau und Wartezeit bis zur nächsten Bildschirmausgabe bleiben außen vor. Die Messung dient dem Vergleich von Offline-Renderaufträgen. Für die flüssige Fahrt separat die Abstände der Animationsbilder messen.

## Schalter

| Umgebungsvariable            | Bedeutung                                                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `COURSES`                    | Leerzeichengetrennte Liste aus `city north long havel haxterberg`                                                              |
| `FROM`, `UNTIL`              | In Metern ab Kursanfang. Ende 0 fährt bis kurz nach dem Rundenschluss.                                                         |
| `STEP`                       | Sekundenschritt pro Frame bis 0,25. Bei 0 folgt die Physik dem Bildtakt mit einer Obergrenze von 0,5 s für einzelne Aussetzer. |
| `WATTS`                      | Mittlere Leistung in Watt, standardmäßig 177 mit sinusförmiger Variation von ±13 W                                             |
| `CAMERA`, `LIGHT`, `QUALITY` | `chase/side/cockpit/wide`, `day/sunset/dusk`, `auto/eco/high`                                                                  |
| `ATHLETE`, `KIT`             | Standardmäßig `woman` und `rhein`                                                                                              |
| `WIDTH`, `HEIGHT`, `DPR`     | Fenster in CSS-Pixeln und Pixeldichte, standardmäßig 1440 × 820 und 2. Die echte Ausgabegröße regelt der Renderer.             |
| `MARKS`                      | Zusätzliche JPEGs während der Fahrt, etwa `MARKS="1046 1070 1125"`. Jeweils das erste Bild ab der Meterposition.               |
| `REVIEW_HZ`                  | Begrenzt die Bilder pro Sekunde für lange Sichtprüfungen mit fester Qualität und `STEP > 0` auf der geteilten GPU. Standard 0. |
| `SHOTS`                      | Mindestabstand der JPEGs an 20-m-Prüfpunkten. Bei 0 nur Messungen ohne Bilddateien.                                            |
| `READBACK`                   | 0 deaktiviert die Farbproben und die JPEGs. Die optionale Tiefenprobe bleibt unabhängig davon.                                 |
| `SIGHT`                      | 1 prüft die Sicht aufs Rad in jedem bewegten Bild einer Außenkamera mit der Qualität `auto` oder `high` und HDR.               |
| `STROM_PROFILE`              | 1 legt bei bewegten Fahrten ein zusätzliches CPU-Profil an. Nur für gezielte Nachmessungen.                                    |
| `STROM_REPORT`               | Zielordner außerhalb von Git, standardmäßig unter `~/.cache/strom-review`                                                      |

## Auswertung

Pro Kurs entsteht ein JSON-Bericht. `device` nennt den Renderer. Bei SwiftShader oder llvmpipe zeichnet die CPU. `created`, `firstSubmit` und `warmup` beschreiben den Start in Millisekunden. `warmup` enthält den Start und 36 Einlaufbilder. `elapsed` zählt Simulationssekunden, `duration` die gemessene Zeit der Fahrt ohne den Start.

`all` enthält Intervalle zwischen Animationsframes in ms. `noProbe` nimmt Frames mit Bildrücklesung heraus. `submit` misst den CPU-Aufruf der Zeichnung einschließlich möglicher Wartezeit. Diese Zahlen sind keine isolierten GPU-Zeiten und messen keinen physischen Display-Scanout. `blocks` trennt nach Kilometern. Fehler und verdächtige Messwerte stehen in `errors`, `missing`, `unexpected` und `frameGaps`. Einzelne Helligkeitssprünge unter Brücken sind möglich. Eine manuelle Kontrolle der Bilder und der [Geometrie](../clearance/README.md) ist weiterhin wichtig.

Keine echte Funkverbindung, keine Menüs und kein dauerhafter Browserzustand fließen in diese reine Szenenmessung ein. Keine Ergebnisse, Fotos oder Trainingsdateien in Git ablegen.

### Bleibt das Rad zu sehen?

```sh
SIGHT=1 STEP=.25 WIDTH=1440 HEIGHT=810 DPR=1 QUALITY=high COURSES=city npm run test:rides
```

Für lange Kontrollen unter Linux bei Bedarf mit `REVIEW_HZ=20` entlasten, etwa für den Grunewald. Das lässt die virtuellen Zeitschritte und die zurückgelegte Strecke gleich. Der Test lässt zwischen den Bildern zusätzliche Bildschirmaktualisierungen aus. Im Ergebnis wird `fps` dabei auf `null` gesetzt. Auch die gemessenen Bildabstände sind dann kein Leistungswert. `sight.minEdgeAt` gibt den Streckenmeter mit dem kleinsten Abstand zum Bildrand an.

[Die Sichtprüfung](sight.mjs) nutzt die fertige Tiefenkarte des Spiels. Sie liest dafür im Testfenster nach jedem Bild fünf Pixel aus einem eigenen Messdurchlauf. Das verändert die Laufzeit. Den Durchlauf getrennt von Bildratenmessungen auswerten. Bei `SIGHT=1` bleiben die Intervalle von `noProbe` leer.

Das Protokoll enthält unter `sight` die Anzahl der geprüften Bilder. Ein Bild zählt als `blocked`, wenn sich im Blick auf Helm, Rücken, Becken oder eine der beiden Radnaben ein Hindernis vor der nächstmöglichen Außenkante des Rads samt Fahrer befindet. Pro Messpunkt müssen mindestens fünf der neun benachbarten Tiefenproben anschlagen. Die gemeinsame Tiefengrenze lässt Platz für die Silhouette und verhindert, dass die eigene Schulter vor dem Lenker als Wand zählt.

`clipped` zählt Bilder mit einem Messpunkt, der Helmoberkante oder einem Reifenkontakt außerhalb des Bildrands. `minEdge` ist der kleinste Abstand zum Rand relativ zur halben Bildbreite bzw. -höhe. Zusammenhängende Auffälligkeiten landen mit Anfang, Ende, betroffenen Messpunkten und größtem Tiefenvorsprung `ahead` in Metern (begrenzt auf 4 m) unter `intervals`. Bei eingeschalteten JPEGs wird auch der Anfang einer Auffälligkeit gespeichert.

Treffer sind Prüfkandidaten. Ein Passant, eine enge Kamerafahrt und ein massiver Gebäudefehler können ähnliche Tiefen liefern. Zwischen den fünf Punkten, außerhalb des Sichtfeldes oder bei durchsichtigen Flächen ohne Tiefenschreibzugriff kann etwas unentdeckt bleiben. Die Geometrieprüfung erfasst zusätzlich die Strecke zwischen den Bildern.

### Sprünge an den Baumkronen messen

```sh
CANOPY=1 WIDTH=1280 HEIGHT=720 DPR=1 COURSES="havel city north long" npm run test:rides
```

Diese separate Messung fährt pro Strecke einen festen Ausschnitt mit 60 simulierten Bildern pro Sekunde ab. Sie beginnt an der Havel bei 8.720 m, in Bilk bei 1.210 m, auf der Löricker Runde bei 9.470 m und in Krefeld bei 17.510 m. Die Tageszeit, die Leistung und die Kameraführung sind für jeden Ausschnitt vorgegeben. Die Ausgabedatei enthält die tatsächlich verwendeten Parameter unter `options`.

Pro Schritt entstehen zwei Bilder mit gleicher Kamera, Figur, Sonnenstellung und Windphase. Nur der Standort, der die Detailstufe der Bäume bestimmt, wechselt von der vorigen zur aktuellen Position. Die Testversion greift dafür im Vite-Build in die Baumgruppen und den letzten Zeichendurchlauf ein. Das Verfahren bleibt von der App und von den übrigen Testfahrten getrennt.

Verglichen wird der Grünkanal der obersten 281 Zeilen, in Bilk nur links auf 704 Pixeln Breite. `changed` und `large` zählen Pixel mit einer absoluten Änderung über 10 bzw. 60 von 255 Stufen. `mean` ist die mittlere absolute Änderung. `block` meldet die höchste mittlere Änderung in einem 32 × 32 Pixel großen Feld mit Ursprung `x`, `y`. Unvollständige Randfelder werden mit Nullen aufgefüllt. Unter `frames` stehen die einzelnen Paare in der Reihenfolge `i` ab null mit Standort `at` in Metern. Unter `canopy` stehen die drei größten Ausschläge. Die Zeit für einen doppelten Zeichendurchlauf mit Rücklesung eignet sich nicht für eine FPS-Messung.

### Lange Einzelbilder untersuchen

Im Profilmodus bleiben Funktionsnamen im Testpaket erhalten. Chrome erfasst Stichproben des Hauptthreads mit einer Zielauflösung von 800 µs. Das kann selbst Zeit kosten. Für die eigentliche Bildratenmessung den Abschnitt ohne Profiler wiederholen.

```sh
STROM_PROFILE=1 COURSES=city FROM=3860 UNTIL=4530 STEP=0 READBACK=0 STROM_REPORT=.cache/profil npm run test:rides
node tools/rides/profile.mjs .cache/profil city
```

Die Auswertung ordnet Zeitlücken ab etwa 50 ms auf der Browserzeitachse den häufigsten Aufrufpfaden zu. Das vollständige Profil lässt sich in den Chrome-Entwicklertools öffnen. Ein CPU-Profil kann Wartezeiten im Grafiktreiber und auf anderen Prozessen nicht eindeutig auflösen.

## Training in der kompletten App

`npm run test:app-rides` lädt die gebaute Fassung aus `dist` in einem neuen, leeren Chrome-Profil pro Strecke. Die App läuft im normalen Zeitmaß mit React, Cockpit, Miniaturkarte, Audiomischung und Trainingsspeicher. Die Tonausgabe ist im Testbrowser stummgeschaltet. Alle Netzanforderungen werden von Playwright lokal beantwortet. Die Simulation ersetzt ausschließlich das Bluetooth-Gerät. Ein eigener lokaler Server und ein Kopplungsklick entfalten im Test keine Wirkung.

```sh
npm run build
# Zwei kurze Fahrten mit je einem Funkabriss, Wiederaufnahme und Export
COURSES="city north" UNTIL=160 DROP=1 npm run test:app-rides
# Bereits beim Aufbau der Stadt die simulierte Rolle koppeln
BOOT_PAIR=1 COURSES=city UNTIL=160 DROP=1 npm run test:app-rides
# Unabhängiges Pulsband und Rolle nacheinander trennen und erneut verbinden
PULSE=band COURSES=city UNTIL=300 DROP=1 BAND_DROP=1 npm run test:app-rides
# Paderborn am Markt, beide Sensoren getrennt unterbrechen und bei Meter 770 durchs Ziel fahren
PULSE=band COURSES=haxterberg START_M=420 TARGET_M=350 UNTIL=420 DROP=1 BAND_DROP=1 npm run test:app-rides
# Ab Meter 290 bis 60 Meter hinter die Ziellinie bei Meter 540
COURSES=city START_M=290 TARGET_M=250 UNTIL=310 PULSE=band npm run test:app-rides
# Ohne Ziellinie und Publikum dieselbe Fahrt vergleichen
COURSES=city START_M=290 TARGET_M=250 UNTIL=310 PULSE=band SHOW_FINISH=0 npm run test:app-rides
# Den zeitgesteuerten Zieleinlauf prüfen
COURSES=north START_M=470 TARGET_MINUTES=1 UNTIL=630 PULSE=band npm run test:app-rides
# Alle fünf Runden vollständig und ohne geplante Unterbrechungen
STROM_REPORT="$PWD/.cache/app-laps" npm run test:app-rides
# Nur Berlin in der Dämmerung, mit einer Unterbrechung
COURSES=havel LIGHT=dusk DROP=1 STROM_REPORT="$PWD/.cache/berlin-dusk" npm run test:app-rides
```

`START_M` legt den Einstieg auf der Runde fest. `TARGET_M` und `TARGET_MINUTES` sind die Ziele der Fahrt, `UNTIL` ist die gefahrene Mindestdistanz im Test. Der Fahrer kann also nach der Ziellinie weiterrollen. Bei einem Ziel prüft der Lauf, ob Start und Ziel nach dem Neuladen noch mit der Aufzeichnung übereinstimmen.

Der simulierte Trainer liefert vier Meldungen pro Sekunde. Auf der Rheinrunde sendet er das Format mit zehn unangekündigten Zusatzbytes ohne Kadenz oder Puls. Auf den übrigen Strecken umfasst das Testpaket Watt, Kadenz und Puls. `PULSE=0` bzw. `PULSE=1` überschreiben diese Wahl. Beim Treten melden alle Varianten ein Rollentempo zwischen 26,90 und 32,90 km/h. Mit `DROP=1` wird der Trainer nach rund einem Drittel der Teststrecke getrennt. Der Test wartet nach dem Wiederverbinden mindestens fünf Meldungen mit 0 W und 0 km/h ab. Erst der nächste Tritt darf die Uhr wieder starten. Die Auswertung prüft eine einzige Geräteauswahl, zwei Verbindungen und eine Pause. Der gewählte Abschnitt muss lang genug sein, um vor dem Ziel einen Zwischenstand nach einem Drittel der Strecke zu speichern. Der Test prüft den automatischen Zwischenstand, die separaten Geschwindigkeiten im CSV, die Messwerte in TCX und CSV und nach einem Neuladen im Dashboard die gespeicherte Fahrt einschließlich beider Tempokurven. Bei einem Fehler bleiben ein lokaler Bericht und, soweit möglich, ein Bildschirmfoto neben den Prüfberichten zurück. Der Trainingsspeicher des Testprofils wird verworfen.

Mit `PULSE=band` koppelt der Test vor dem Streckenaufbau zwei unabhängige simulierte Geräte. Die Rolle meldet nur Tempo und Leistung mit den zehn zusätzlichen Bytes des am Mac beobachteten Formats. Das Band meldet einmal pro Sekunde Puls über den Heart Rate Service. `BAND_DROP=1` trennt das Band nach rund 55 % der Fahrt. Während dieser Zeit müssen die Leistung und die Fahrzeit weiterlaufen und der Puls in der Anzeige sowie in den vollständig betroffenen CSV-Sekunden fehlen. Nach der Wiederverbindung muss ein neuer Messwert erscheinen. Aus der geschätzten Beinbewegung darf keine Kadenz im Export entstehen. Die getrennte Pulszeit muss auch nach dem Neuladen erhalten bleiben. Für beide Unterbrechungen mindestens 300 m vorsehen.

Für die erste Begegnung am Bahnhof Grunewald gibt es eine zusätzliche Prüfung. Sie beginnt 200 m vor dem Rundenende. Der Gegenverkehr startet bei Streckenmeter null. Mit `CHECK_SKINNING=1` protokolliert der Test Merkmale der verknüpften Skelett-Shader und den ersten Zeichenaufruf pro Programm und Indexanzahl. Er verlangt im Fahrbild zuerst den entfernten Pendler und danach Farb- und Schattendurchgang des näher kommenden Rads in derselben Detailstufe. Die Prüfung belegt Zeichenaufrufe. Ob das Rad im fertigen Bild verdeckt ist, muss zusätzlich im Film geprüft werden. Bei einem Fehler stehen beide Listen in der Fehlerdatei. Die eigene Fahrfigur und das Vorbereiten der Grafik zählen nicht. Nach dem ersten Fahrbild darf kein neues Skelett-Programm hinzukommen. Die drei Mesh-Größen sind gegen das echte Modell getestet. Die Prüfung gilt für diese Fahrt mit unveränderter Darstellungsqualität. Für einen reinen Zeitvergleich die Option weglassen.

```sh
COURSES=havel START_M=21930.42393188373 TARGET_M=200 UNTIL=266 LIGHT=day PULSE=band CHECK_SKINNING=1 npm run test:app-rides
```

Der Browser liest seine beiden Downloads nach der Fahrt wieder ein. [Der Abgleich](trackpoints.mjs) verarbeitet TCX mit dem XML-Parser des Browsers. Für jedes Intervall prüft er Zeitstempel einschließlich Mikrosekunden, virtuelle Distanz und Geschwindigkeit sowie die ganzzahligen Werte für Watt, Kadenz und Puls gegen die CSV-Zeile. Ein fehlender Puls bleibt auch bei gleicher Gesamtzahl der Messpunkte an genau derselben Position leer. Start und Pausengrenzen sind zusätzliche Zeitmarken ohne Messwerte. `downloads.matched` zählt im JSON-Bericht nur echte Messintervalle.

Mit `BOOT_PAIR=1` öffnet der Test das Sensormenü vor dem Streckenaufbau und koppelt die simulierte Rolle. Der Abschnitt `boot` im JSON protokolliert die sichtbaren Bauschritte, den Verbindungsversuch (`connect`), den ersten angezeigten Wattwert (`firstWatts`), den angeforderten Aufbau (`requested`) und die erste fahrbereite Szene (`ready`) in Millisekunden seit Seitennavigation. `longestTick` bezeichnet den größten Abstand zwischen zwei Aufrufen eines 35-ms-Timers bis zur Fahrbereitschaft. Darin stecken auch Verzögerungen durch andere Prozesse und den Browser. Die Messung endet vor Fahrtbeginn. Die erste Wattzahl muss vor dem Aufbau erscheinen. Vor der ersten fahrbereiten Szene darf das Training weder auf den ersten Tritt warten noch aufzeichnen.

Der Zeitgeber registriert nur Animationsframes mit WebGL-Zeichenaufrufen auf dem Canvas der Welt. Zeitabstände während der Pause zählen nicht zur Bildrate. Pausendauer, Seitenladezeit und aktive Trainingszeit bleiben getrennt. Der JS-Heap enthält weder den gesamten Prozess noch den Grafikspeicher. Für einen von der laufenden Entwicklung getrennten Build kann `STROM_DIST` auf dessen Verzeichnis zeigen.

Im JSON-Bericht teilt `metrics.windows` die tatsächlichen Zeichenabstände in zehn Sekunden lange Abschnitte ein. `over20` erfasst bei 60 Hz auch einzelne verpasste Bildwechsel um 33 ms. Unter `metrics.missed` stehen Abstände über 50,5 ms mit ihren ungefähren Streckenpositionen. Für die Position werden die Sekundenwerte derselben CSV-Fahrt über die aktive Zeit interpoliert. Der Zeitgeber der Grafik kann beim Start und Wiederverbinden geringfügig nachlaufen. Die Positionen dienen dazu, einen Abschnitt für eine weitere Messung einzugrenzen.

Bei einer vollständigen App-Fahrt öffnet die Prüfung nach dem erneuten Laden auch die Anstiege der gespeicherten Fahrt. Sie kontrolliert die Anzahl, die mittlere Leistung gegen den Leistungsbereich des Testsenders und den direkten Zugang zum 3D-Rückblick. Im JSON-Bericht nennt `ascents` jeden abgeschlossenen Anstieg. Die Fahrzeit bezieht sich auf den jeweiligen Anstieg ohne Pause.
