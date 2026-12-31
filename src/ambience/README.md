# Fahrgeräusche am Rhein

`rideSound(ride: Workout): () => void` in [sound.ts](../training/sound.ts) bleibt der Einstieg.
`profile.sound` schaltet den Ton ein. `ambientVolume` und `bikeVolume` regeln die beiden
Stereomischungen unabhängig von 0 bis 1. Für ältere Profile gelten 0,40 und 0,55.
Pause, Tabwechsel, Fahrtende und zwei stumme Regler schließen den Audiokontext und
beenden auch einen laufenden Worker. Die Rückgabefunktion entfernt alle Listener.

An jeder vollen 5-km-Marke der Fahrt spielt [cue.ts](cue.ts) einen einzelnen, selbst
berechneten Klick ohne Tonhöhe. Die Lautstärke folgt dem lauteren der beiden Regler.
`profile.markCue` schaltet ihn ab, eine Stummschaltung gilt auch für ihn. Er braucht nur die
Audioausgabe, nicht die Texturen. Öffnet sie sich gerade erst, wartet er höchstens zwei Sekunden.
Pause, Stummschalten und Tabwechsel verwerfen einen wartenden Klick. Eine Marke, die still
überfahren wurde, wird nicht nachgeholt, auch nicht nach einer Pause oder Wiederherstellung.
Hat der Klick schon begonnen, schließt der Audiokontext bei Pause, Funkausfall oder Fahrtende
erst nach seinem Ausklingen, spätestens nach 0,4 Sekunden. Stummschalten wirkt sofort.

Chrome öffnet die Standardausgabe beim ersten Pedaltritt asynchron über
[`setSinkId('')`](https://developer.chrome.com/blog/audiocontext-setsinkid/).
Dafür startet ein zunächst lautloser Kontext mit 48 kHz. Die Audioausgabe
blockiert so weder Bluetooth-Nachrichten noch das erste Fahrbild. Bei
fehlender Unterstützung oder Ablehnung greift der reguläre Audiokontext.
Das Programm fragt keine Geräteliste ab und greift auf kein Mikrofon zu.

[places.ts](places.ts) nutzt `ride.distance` einschließlich Startposition und Runden.
Die Ufer, Hafenbecken, Brückenachsen und Krefelder Anlagen bestimmen Abstand und Seite.
Die Terrassen am Burgplatz folgen den Viermeterfeldern der Kasematten. Schiffe nutzen
die Fahrrinnen aus [riverlife](../riverlife/navigation.ts). Schifffahrt, Fähre und
räumlicher Ton nutzen dieselbe fortlaufende Szenenzeit (`Workout.worldSeconds`).
Pausen oder längere Aufenthalte im Menü zählen dabei nie als Trainingszeit.

Auf der Grafenberger Allee verwenden die [Bahn und ihr Ton](../grafenberg/tramMotion.ts)
denselben Auslöser bei 3.400 m. Die vier Drehgestelle liefern Abstand, Seitenlage
und relative Geschwindigkeit für das synthetische Rollgeräusch bis 150 m.
Die Fahrt hält die Abfahrtszeit auch bei stummem Ton und verborgenem Tab fest.
Bild und Ton lesen sie nach einer Pause oder einem Neuaufbau der Szene wieder aus.
Nach einem Einstieg hinter dem
Auslöser bleibt die geschätzte Bewegung bis zur nächsten Anfahrt stumm.

An der Oberkasseler Brücke in Düsseldorf zieht die Bahn mit leisem
Rollgeräusch über die beiden Uferwege. Grafik und Ton verwenden [dieselbe
Zugfolge und dieselben Wagenlängen](../bridges/tramMotion.ts). Drei
Drehgestelle pro Wagen bestimmen Abstand, Dopplereffekt und Stereoposition.
Die Geräusche aus Stahl, Schiene und Brücke sind synthetisch angenähert.
Sie verstummen zwischen den Zügen und folgen dem Umgebungsregler.

An der Havelchaussee nutzen die Geräusche der [Linie 218](../havelverkehr/README.md)
und das Fahrzeug dieselbe Bewegungsfunktion. Ein kurzes, selbst synthetisiertes
Dieselgeräusch hinter der Hinterachse wird beim Halt langsamer und leiser.
Die Druckluft ist während der Türbewegung zu hören. Entfernung und relative
Geschwindigkeit steuern Pegel, Stereoposition und Tonhöhe. Der Ton folgt
dem Regler für die Umgebung. Wird er erst im Abschnitt eingeschaltet, beginnt
die Begegnung akustisch mit der geschätzten Zeit am Ort des Einschaltens.

[mix.ts](mix.ts) koppelt die Kette an Trittfrequenz und Kettenblatt. Fehlt der Messwert,
gilt die Trittfrequenz des Fahrermodells. Beim Rollen zählt die Differenz zwischen
Rad- und Kassettenumdrehungen. 36 Rastpunkte, 1,02 m Radstand, die kurzen rauen
Pflasterabschnitte und das 72-m-Fugenraster sind akustische Annahmen. Die Fahrt vor
der Freitreppe bleibt auf Asphalt. Unter den Brücken reflektieren zwei kurze Echos das Rad.

[Texturen](textures.ts) entstehen einmal pro Audiokontext im Worker, bei fehlender
Worker-Unterstützung direkt. Die Mono-Puffer bleiben zusammen unter 3 MiB. Web Audio
übernimmt Filter, Panorama und weiche Übergänge zwischen Trainingsmeldungen. Es gibt
keinen eigenen Aktualisierungstimer, keine Musik oder Mikrofonzugriffe.

Mit dem optionalen lokalen Klangpaket `public/atmo/riverside.mp3` ergänzt der Mixer
Kette, Freilauf, Stimmengewirr, Geschirr, Wasser und zwei Vogelkulissen. Diese
Klänge wurden speziell für Strom synthetisch erzeugt. Die sieben überblendeten
Schleifen teilen sich einen Monopuffer mit 24 kHz (8,3 MiB). Er wird erst beim
ersten hörbaren Start angefordert. Ohne Paket bleibt die prozedurale Fassung aktiv.
Zum Übertragen vom Rechenrechner und zum erneuten Packen aus den zwei lokalen
WAV-Mastern mit Python, NumPy und FFmpeg stehen folgende Befehle zur Verfügung.

```sh
npm run assets:sync
python3 tools/ambience/pack.py stadt-und-rad.wav cafe-und-deich.wav
```

## Prüfung und Hörproben

```sh
npm run typecheck
npm test -- src/ambience --maxWorkers=1
node src/ambience/listen.mjs --wav
node src/ambience/listen.mjs --layers --wav
```

Der letzte Befehl prüft in Headless Chrome den Lebenszyklus und rendert mit
`OfflineAudioContext` bei 44,1 und 48 kHz. Die Tabelle zeigt RMS und Sample-Spitzen
in dBFS, Stereodifferenz und Laufzeiten. Ohne `--wav` bleibt alles im Speicher.
Mit der Option liegen sechs unnormalisierte Stereo-WAVs für Burgplatz, Rheinkniebrücke,
Pappelwäldchen, Krefelder Hafen, die U75 und die Linie 218 unter `~/.cache/strom-review/ambience/`.

Auf Rechnern ohne Audioausgang kann Chrome den Wechsel vom stillen Gerät zur
Standardausgabe ablehnen. Der Test prüft dann, dass der Ersatzkontext tatsächlich
Klangquellen hat, läuft und als einziger offen blieb. Eine zweite, unabhängige
Fahrt erzwingt die Ablehnung auch auf Rechnern mit regulärem Audioausgang.
