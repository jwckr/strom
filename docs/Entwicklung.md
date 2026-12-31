# Strom · Urban Cycling App

Strom ist eine lokale Web-App für Trainingsfahrten durch Düsseldorf, Berlin und Paderborn. Die Fahrt läuft in 3D auf dem eigenen Rechner. Man kann per Bluetooth echte Leistungsdaten verwenden oder die Welt mit simulierter Leistung erkunden. Für Fahrten und Auswertung ist kein Konto erforderlich.

## Im Projekt mitarbeiten

Die Entwicklung läuft auf [GitHub](https://github.com/jwckr/strom). Unter macOS und Linux beginnt eine neue Aufgabe mit einem eigenen Branch und Worktree vom aktuellen `origin/main`. Die [Hinweise für Beiträge](../CONTRIBUTING.md) beschreiben den Ablauf und die Prüfung vor einer Veröffentlichung. Ein neuer Entwicklungsstand kann dem Mac-Download voraus sein.

## Auf dem Mac starten

**Strom.app** braucht nur Google Chrome. Für die Arbeit im Projekt wird zusätzlich Node.js ab 22.12 benötigt. Auf einem Apple-Silicon-Mac öffnet ein Doppelklick auf **Strom.app** das Training in Chrome. Das Fahrrad in der Menüleiste öffnet es erneut oder beendet den selbst gestarteten Server nach Rückfrage. Zuerst die Fahrt speichern. [Das Mac-Paket](../native/mac-app/README.md) enthält den jeweiligen Web-Build inklusive aller darin vorhandenen 3D-Daten. Es startet keine Hintergrunddienste bei der Anmeldung.

Im Projekt gibt es außerdem **Strom.command**. Beim Start per Doppelklick das Terminal offen lassen. Mit Ctrl+C lässt sich der lokale Server beenden. Beide Wege verwenden [localhost:5190](http://localhost:5190) und teilen im selben Chrome-Profil das lokale Fahrtenbuch. Ein laufender Strom-Server derselben Fassung wird wiederverwendet. Bei einer älteren oder anderen Fassung nennt der Start die nötigen Schritte. **Erst die Fahrt speichern, dann die bisherige Fassung beenden und neu starten.** Strom beendet sie nicht selbst.

Bei einem frischen Checkout im Projektverzeichnis ausführen.

```sh
npm ci
npm start
```

Alle sieben Runden funktionieren auch ohne zusätzliche Dateien. Für die veröffentlichten Geländedaten, Stadtmodelle und Filme vor dem Start `npm run assets:sync` und `npm run assets:check` ausführen. Das [Datenpaket 0.1.2](https://github.com/jwckr/strom/releases/tag/v0.1.2) umfasst rund 393 MB. Die 162 Dateien enthalten die detaillierten Häuser von Paderborn und die überarbeiteten Filme. Die Mac-App bringt sie mit. Wer das vollständige Paket bereits hat, kann es aus einem entpackten Verzeichnis oder von einer rsync-Adresse übernehmen.

```sh
STROM_ASSETS=/Pfad/zum/Datenpaket npm run assets:sync
npm run assets:check -- --current
npm start
```

Die Synchronisation prüft die Dateien gegen die Liste für das [öffentliche Paket](../scripts/assets-release.sha256) oder die [Entwicklung](../scripts/assets.sha256). Bei gleicher Fassung und gleichen Daten öffnet `npm start` die laufende App. Erst wenn der lokale Port frei ist und Strom ihn selbst belegt, darf es die Web-App neu bauen. Das schützt eine laufende Fahrt auch bei langsamer Antwort oder einem Doppelklick. Wer die Streckendaten erst nach dem Start ergänzt oder aktualisiert, speichert die Fahrt, beendet den bisherigen Server und startet mit `npm start` erneut. Ein Neuladen allein übernimmt die neuen Dateien nicht. Auch nach Änderungen am Quelltext zuerst die Fahrt speichern und dann neu bauen.

Das Datenpaket 0.1.2 enthält für die fünf veröffentlichten Strecken [Aufnahmen bei drei Lichtstimmungen](../tools/welcome/README.md). Die Anleitungen für die [Grafenberger Bergrunde](../tools/welcome/README.md#grafenberger-bergrunde) und die [Paderborner Seentour](../tools/welcome/README.md#paderborner-seentour) beschreiben den Aufbau des Entwicklungspakets. Beim Blättern bleibt die 3D-Welt geschlossen. Ohne Film zeigt Strom das erste Bild oder eine verfügbare Aufnahme der Strecke. Fehlen auch die Fotos, erscheint eine Illustration mit dem Höhenprofil der Runde. Die Aufnahme zeigt eine charakteristische Stelle der Runde mit einem Beispieloutfit. Dein Startpunkt und deine Ausrüstung gelten in der echten 3D-Fahrt. Bei reduzierter Bewegung bleibt das erste Bild stehen. Für Paderborn ersetzen die neuen Aufnahmen die [früheren Vorschauen](../tools/welcome/README.md#paderborn) aus dem ersten Beitrag.

## Städte entdecken

Auf [Strom entdecken](http://localhost:5190/entdecken/) fährt eine Radfahrerin durch vier Ansichten von Düsseldorf und Berlin. Beim Scrollen wechseln die Orte unter ihr. Weiter unten kannst du die fünf veröffentlichten Strecken in Düsseldorf, Berlin und Paderborn auf der Karte ansehen und ein Stück mitfahren. **App öffnen** führt zur Startseite. Für die [Ausgabe mit bewegter Umgebung und Film](../tools/entdecken/README.md) gibt es ein separates Medienpaket.

## Die erste Fahrt

1. **Workout starten** öffnet die Streckenwahl. Auf eine Streckensilhouette klicken oder mit den Pfeiltasten wechseln. Das Lichtsymbol wechselt zwischen Tageslicht, Abendlicht, blauer Stunde und **Automatisch**. Automatisch richtet sich nach der lokalen Uhrzeit: ab 6 Uhr Tageslicht, ab 17 Uhr Abendlicht, ab 21 Uhr blaue Stunde. Während der Fahrt bleibt das Licht vom Start. Dieselbe Wahl liegt unter **Einstellungen → Darstellung**. Unter **Strecke → Alle Orte** lässt sich ein Startpunkt wählen. Mit **Hier starten** bestätigen. Jede Runde wiederholt sich automatisch. Ein persönliches Zeit- oder Distanzziel kann über eine Runde hinausgehen.
2. Unter **Umkleide** die Figur, Kleidung und das Rad zusammenstellen. **Trikot → Selbst gestalten** öffnet den Rückendruck mit zwei Farben, Schriftzug und Nummer. Beide Felder können leer bleiben. Die Vorschau lässt sich drehen und zwischen Studio und Strecke umschalten. **Anziehen** speichert das Outfit im lokalen Browserprofil.
3. Für eine **Probefahrt** genügt der Startknopf. Für ein Training die Rolle mit Strom versorgen, kurz treten und bereits verbundene Trainings-Apps schließen. Unter **Hardware verbinden** die Rolle und bei Bedarf den Pulssensor oder einen Kurbelgeber einzeln im Chrome-Dialog freigeben. **Losfahren** startet den Streckenaufbau. Mit Esc lässt er sich abbrechen. Die Aufzeichnung wartet auf das erste Bild oder die Ersatzansicht und bei der Rolle auf positive Leistung.
4. Über **Zone 2 → Einrichten** die eigenen Pulsgrenzen in bpm eintragen und speichern. Der Schalter bleibt auch unter **Einstellungen → Training** sichtbar. Die Anzeige im Cockpit braucht Grenzen und ein aktuelles Pulssignal. Ausblenden lässt die Zeitmessung mit gültigem Puls weiterlaufen. Gewicht, Radgewicht und Ton lassen sich ebenfalls in den Einstellungen ändern.
5. Mit **Beenden → Fahrt speichern** abschließen. Im **Dashboard** liegen Trainingsverlauf, Trends, einzelne Strecken und die jeweiligen Messkurven. Probefahrten werden gesondert geführt. Einzelne Fahrten lassen sich als CSV oder TCX exportieren.

Unter **Dashboard → Fahrt → Tempo** zeigt die grüne Linie dein Tempo auf der Strecke. Meldet die Rolle eine Geschwindigkeit, kommt sie als gestrichelte Vergleichslinie hinzu. Beide können beim Beschleunigen, am Berg und im Freilauf voneinander abweichen. Beim Bewegen des Zeigers über die Kurve siehst du die Werte zum gleichen Zeitpunkt.

Unter **Puls** und **Kadenz** steht neben der Fahrzeit, wie viel Zeit in den jeweiligen Durchschnitt eingeht. Bei einem Training mit Pulsziel markiert ein helles Band in der Pulskurve den damals eingestellten Bereich. Spätere Änderungen deiner Pulsgrenzen verschieben dieses Band in früheren Fahrten nicht. Die Kurve lässt Intervalle mit fehlenden Werten frei. Das funktioniert auch ohne Pulsziel. Bei einem eingestellten Ziel zählt die Zonenanzeige zusätzlich einzelne gemessene Teile einer Sekunde. Fehlt nur das Pulsband, bleiben die Zeit und die Leistung der Rolle erhalten.

| Runde                  |  Distanz | Aufstieg | Unterwegs                                                               |
| ---------------------- | -------: | -------: | ----------------------------------------------------------------------- |
| Rheinrunde             |  9,15 km |     32 m | Burgplatz, Landtag, Medienhafen, Rheinkniebrücke und Oberkassel         |
| Löricker Runde         | 13,23 km |     35 m | Innenstadt, Rheinwiesen und Lörick                                      |
| Große Rheinschleife    | 36,90 km |     65 m | Golzheim, Arena, Flughafenbrücke, Uerdingen, Wittlaer und Kaiserswerth  |
| Grafenberger Bergrunde | 22,04 km |    165 m | Zoopark, Galopprennbahn, Gerresheim, Knittkuhl, Wolfsaap und Aaper Wald |
| Havelrunde             | 22,13 km |    153 m | S Grunewald, Krone, Havelchaussee, Grunewaldturm, Heerstraße und Messe  |
| Haxterberg und Almetal | 24,53 km |    248 m | Maspernplatz, Flugplatz, Haxtergrund, Schloß Hamborn, Borchen und Wewer |
| Paderborner Seentour   | 25,88 km |     66 m | Fischteiche, Waldsee, Lippesee, Schloss Neuhaus und Padersee            |

Auf der **Grafenberger Bergrunde** startet die erste Bergwertung an der **Fahneburgstraße**. Wer direkt in den zweiten Anstieg einsteigen möchte, wählt unter **Strecke → Alle Orte** die **Bergische Landstraße**.

Die **Paderborner Seentour** beginnt am Maspernplatz. Unter **Strecke → Alle Orte** führt der Einstieg **Lippesee** direkt ans Nordufer. [Verlauf und Datenquellen](../src/paderborn-course/Seentour.md)

Für die südliche Paderborner Runde **Haxterberg und Almetal** auswählen. Unter **Strecke → Alle Orte** gibt es 21 Einstiege. Ab **Rosentor** zählt die ganze Auffahrt zum Haxterberg. Ab **Flugplatz Haxterberg** erreicht man in rund 100 m den Windsack. Für den Rückweg durchs Almetal eignet sich **Borchen**. [Verlauf und Datenquellen](../src/paderborn-course/README.md)

Für den Anstieg in Berlin auf der Strecke **Havelrunde** den Startpunkt **Willi** wählen. Auf knapp 1,2 km geht es zum Grunewaldturm rund 48 m bergauf. Mit **Blick zum Grunewaldturm** startet man kurz vor dem höchsten Punkt. Bei **Einstellungen → Darstellung → Kameraschwenks** lassen sich die kurzen seitlichen Blicke auf Sehenswürdigkeiten ausschalten.

Auf sechzehn längeren Auffahrten wechselt das Höhenprofil zum aktuellen Anstieg. Es zeigt die Distanz und den Höhenunterschied bis zur Kuppe. Wer die ganze Runde im Blick behalten möchte, kann **Einstellungen → Darstellung → Anstiege vergrößern** ausschalten.

Unter **Dashboard → Fahrt → Anstiege** erscheinen die Fahrzeit und die mittlere Leistung je vollständiger Auffahrt. Die Uhr zählt nur aktive Zeit. Angefangene Anstiege bleiben draußen, auch bei einem Einstieg auf halber Höhe. Mit **3D** startet die Wiederholung kurz vor der jeweiligen Auffahrt.

Beim Aufklappen werden die letzte Vergleichszeit und die bisherige Bestzeit für denselben Anstieg gesucht. Es zählt die schnellste vollständige Auffahrt jeder früheren Fahrt auf dieser Runde mit gleichem Gesamtgewicht aus Person und Rad. Die Anzeige trennt Training und Probefahrt. Bei mehreren Runden wird jede aktuelle Auffahrt einzeln mit dieser Vorgeschichte verglichen. Die Beispielansicht greift dafür auf keine eigenen Trainings zu.

Die Strecken wurden für das Indoor-Rad gestaltet. Die Wege, Höhen, Bauwerke und Kilometertafeln sind Annäherungen und eignen sich nicht zur Navigation im Straßenverkehr.

## Zu zweit fahren

Im Menü **Gemeinsam fahren** wählst du einen Rufnamen. Du kannst auch während der Fahrt über die Streckenkarte einladen.

- **Zwei Geräte** im selben Netz öffnen jeweils ihre eigene App. Wähle **Einladen** und teile den Text privat mit der zweiten Person. Sie wählt **Beitreten**, fügt die Einladung ein und schickt die Antwort zurück. Setze sie bei dir ein und wähle **Verbinden**. Die Texte enthalten lokale Netzwerkadressen. Die Verbindung läuft direkt zwischen beiden Rechnern.
- **Zwei Fenster** desselben Browserprofils nutzen einen kurzen Fenstercode und teilen sich das lokale Fahrtenbuch. Lass beide Fenster sichtbar, damit Chrome ihre Positionsmeldungen nicht anhält.

Über **Startpunkt übernehmen** kannst du dich vor dem Losfahren zur zweiten Person stellen. Ihr behaltet jeweils euer Trainingsziel und steuert nur die eigene Rolle. Auf derselben Strecke zeigt ein hellblauer Punkt die zweite Person. Verdeckt eine Fahne die Position, führt eine kurze Linie zum genauen Ort. Aus der Nähe siehst du das zweite Rad in der Szene. Pausieren und Beenden betreffen jeweils die eigene Fahrt.

## Bedienung

| Taste     | Funktion während der Fahrt                       |
| --------- | ------------------------------------------------ |
| Leertaste | Pause oder weiter                                |
| ← / ↓     | Rolle im geregelten Hauptteil leichter schalten  |
| → / ↑     | Rolle im geregelten Hauptteil schwerer schalten  |
| + und −   | Festes Wattziel im Hauptteil um 1 Watt ändern    |
| T         | Training einrichten oder anpassen                |
| X         | Rollensteuerung stoppen                          |
| G         | In der freien Probefahrt zur Gangwahl wechseln   |
| ← und →   | In der Probefahrt den virtuellen Gang wechseln   |
| ↑ und ↓   | In der Probefahrt die Leistung um 10 Watt ändern |
| 0         | In der freien Probefahrt ausrollen               |
| C         | Kamera wechseln                                  |
| P         | Streckenfoto ohne Anzeigen als PNG speichern     |
| R         | In der Pause den 3D-Rückblick öffnen             |
| H         | Anzeigen reduzieren oder wieder einblenden       |
| M         | Streckenansicht öffnen                           |
| D         | Im Rollen nach der Flasche greifen               |
| S         | Ton aktivieren oder stummschalten                |
| F         | Vollbild wechseln                                |

**Auf der Rolle** schaltest du mit einem Tastendruck meist um 5 W. Die genaue Stufe hängt von der Rolle und der freigegebenen Wattgrenze ab. Mit festem Wattziel bleibt der neue Wert stehen. Beim Pulstraining bleibt deine Zone gleich und Strom regelt von der neuen Leistung aus weiter. Ab der oberen Pulsgrenze oder ohne aktuellen Puls kannst du nur leichter schalten. Zum Einschalten oder nach einem Reset öffnest du mit **T** das Training und bestätigst unter **Rolle steuern** die neue Vorgabe. Die Pfeiltasten allein erteilen keine Freigabe.

Die 13 [virtuellen Gänge](../src/freeride/README.md) der freien Probefahrt verändern die Trittfrequenz der Figur. Mit **G** wechselst du zurück zur Wattwahl.

Unter **Einstellungen → Darstellung → Bildrate der Fahrt** siehst du die Bildrate der letzten 60 sichtbaren Fahrsekunden, den Durchschnitt der gesamten Messung und den längsten Bildabstand mit Streckenabschnitt und gefahrenem Kilometer. Pausen, ausgeblendete Tabs, Umkleide und Rückblick sind ausgenommen. Der Verlauf bleibt nur bis zum nächsten Training oder Neuladen im Arbeitsspeicher. Er beschreibt die Abstände der gezeichneten Browserbilder. Ob jedes Bild auf dem Bildschirm ankommt, kann der Browser hier nicht messen.

Unter **Dashboard → Fahrt → Zwischenzeiten** vergleichst du aktive Zeit, durchschnittliche Leistung und Tempo pro Kilometer, fünf Kilometern oder Runde. Runden beginnen an deinem gewählten Start. Der letzte angebrochene Abschnitt steht separat. Nur vollständige Abschnitte zählen für die schnellste Zeit. Mit **3D** springst du direkt zum Abschnitt in der Aufzeichnung.

## Eine Stelle noch einmal ansehen

Während einer Pause öffnet **Rückblick** die letzten 15 Sekunden. Die Zeitleiste reicht bis zum Start der Fahrt zurück. Für eine gespeicherte Fahrt im **Dashboard** die Auswertung öffnen, in der Messkurve eine Stelle anklicken und auf der Karte **3D ab …** wählen. Über die Pfeiltasten und die Eingabetaste lässt sich die Stelle auch ohne Maus markieren.

Im **3D-Rückblick** öffnet der Ortsname unten links oder **M** eine Liste der erreichten Orte. Zum Beispiel lässt sich auf der Großen Rheinschleife beim Schild „Rheinkilometer 759“ anhalten. Bei mehreren Runden kannst du den Durchgang wechseln. Die Auswahl springt zur ersten Ankunft und hält das Bild für die freie Kamera und ein Foto an. **Esc** schließt die Liste ohne Sprung.

Im Rückblick springt **←** oder **→** um fünf Sekunden, mit **Umschalt** um eine Minute. **Pos1** und **Ende** springen an die Ränder. Das Tempo lässt sich von 0,5× bis 4× wechseln. **C** ändert die Perspektive, **P** speichert das aktuelle Bild. **Escape** führt zur Auswertung oder zur weiterhin pausierten Fahrt zurück.

Für eine eigene Perspektive im Bild ziehen. Die Wiedergabe hält an. Mit dem Mausrad oder zwei Fingern auf dem Trackpad zoomen. **A** und **D** drehen, **W** und **S** verändern die Kamerahöhe, **+** und **−** den Zoom. Mit **Play** folgt die Kamera aus diesem Winkel. **C** setzt die freie Kamera zurück.

In Fahrten mit Flaschenbewegung springt das **Tropfensymbol** zur nächsten Trinkszene. Die Kamera zeigt die Flasche von rechts, die Wiedergabe läuft in normalem Tempo. Mit **C** geht es zurück zur Fahrkamera. Gespeichert werden nur die Zeitpunkte der Animation. Sie sagen nichts über deine tatsächliche Flüssigkeitsaufnahme aus.

Der Rückblick verwendet die aufgezeichnete Strecke und aktive Fahrzeit mit der aktuell gewählten Ausrüstung. Die Szene wird aus den Messwerten neu berechnet. Pausenzeiten entfallen. Passanten, Schiffe und Pedalstellung können von der ursprünglichen Fahrt abweichen. Ohne gemessene Trittfrequenz nutzt der Rückblick das aufgezeichnete Rollentempo und die aktuelle Übersetzung für die Pedalbewegung, sofern vorhanden. Es wird kein Video mitgeschnitten.

## Trainingsplan und Rollensteuerung

Auf der Startseite öffnet **Freie Fahrt** oder das eingestellte Ziel die Trainingsauswahl. Auch **T** bringt dich dorthin. Wenn du einfach losfahren möchtest, kannst du einen vorhandenen Trainingsplan mit dem Kreuz daneben entfernen. Dein Startpunkt und dein Zeit- oder Distanzziel bleiben erhalten.

Für ein Training mit Vorgabe wählst du ein Wattziel oder einen Pulsbereich. Unter **Einstellungen → Training → Alle Pulszonen** kannst du deine eigenen Grenzen für die Zonen 1 bis 5 speichern. Für die Pulsregelung braucht Strom ein aktuelles Pulssignal. Warm-up und Cooldown sind optional.

Bei einem Pulsziel füllt Strom die Watt aus deinen eigenen Fahrten vor. **≈ 115 W** ist die erwartete Leistung im Hauptteil. Darunter steht, aus wie vielen Fahrten sie stammt. Ohne passende Fahrt beginnt der Plan vorsichtig. Was du selbst einträgst, bleibt stehen, auch beim nächsten Mal. Die übrigen Werte folgen weiter deinen Fahrten, außer du gibst die Startleistung selbst vor. **Vorschlag** setzt die Werte wieder auf die Schätzung. Nach der Fahrt vergleicht die Auswertung erwartete und gefahrene Watt und nennt den Puls dazu.

Strom merkt sich Ziel und Dauer deines letzten Trainings und wählt beides beim nächsten Start vor. Entfernst du den Plan, bleibt es bei der freien Fahrt. Die Freigabe der Rolle wird nie gespeichert.

### Vor dem Losfahren

- **Freigeben & fahren** erlaubt Strom, für dieses Workout die Leistung auf einer kompatiblen FTMS-Rolle zu regeln. Prüfe vorher die Wattgrenze und den Startwert. Strom gibt die erste Wattzahl vor, sobald du trittst und die nötigen Messwerte vorliegen.
- **Ohne Regelung fahren** lässt deinen Plan mitlaufen. Du behältst die Kontrolle über den Widerstand.

### Während der Fahrt

Deine gemessene Leistung steht groß im Cockpit. **Soll** zeigt die von der Rolle bestätigte Vorgabe. Bei einem festen Wattziel änderst du die Vorgabe im Hauptteil mit **+** und **−** um jeweils 1 W. Unterstützt die Rolle nur größere Schritte, steht neben deinem Wunsch unter **Rolle** der bestätigte Wert. Bei einem Pulsziel hält Strom im Hauptteil die Leistungsvorgabe, solange dein Puls im Zielbereich liegt. Eine ausdrücklich gewählte Absenkung oder eine niedrigere Wattgrenze gilt trotzdem.

Im Cockpit springst du mit **Zum Hauptteil** oder **Zum Cooldown** direkt in den nächsten Abschnitt. **T** öffnet das Trainingsziel. Dort kannst du das Ziel ändern, den nächsten Abschnitt starten oder über **Mit … W regeln** die Steuerung einschalten. Mit **X** oder **Regelung stoppen** gibst du die Steuerung zurück. Du kannst nach dem letzten Abschnitt weiterfahren und die ganze Fahrt speichern.

Hast du vor dem Losfahren freigegeben, kann Strom nach einem kurzen Halt mit niedrigerer Vorgabe wieder einsteigen. Die Rolle muss die Entlastung und die Rückgabe bestätigen. Strom wartet höchstens 90 Sekunden auf den Wiederantritt. Bei einem Pulsziel endet das Warten schon nach 15 Sekunden ohne brauchbaren Puls. Nach einer manuellen Pause, einem Verbindungsabbruch oder einem Neustart musst du die Steuerung erneut freigeben.

Falls die Rückgabe unklar bleibt, prüfe den Widerstand an der Rolle. Eine Bestätigung belegt nur, dass die Rolle den Befehl angenommen hat. Bei früheren Fahrten blieb an einer Rolle die Last nach dem Ausschalten bestehen. Die geänderte [Rückgabe der Rollensteuerung](../src/sensors/Zielwatt.md) ist bisher nur in der Simulation geprüft. Zum Nachvollziehen der Befehle kannst du unter **Sensoren → Smarttrainer → Signal prüfen** ein Protokoll starten und lokal speichern.

## Messwerte und lokale Daten

Die Rolle liefert Watt. Geschwindigkeit und Strecke in der Welt folgen der [Fahrphysik](../src/ride/README.md) mit virtueller Steigung. Beim Verbinden bleibt der Widerstand unverändert. Die optionale Wattsteuerung erfordert eine gesonderte Freigabe. Ohne Kurbelmessung folgt die Beinbewegung einer Schätzung, die ausschließlich die Animation steuert. Nur empfangene Kadenzdaten zählen zur Auswertung. Für die persönliche [Pulszone](../src/training/README.md) braucht es gültige Pulswerte und eingestellte Grenzen.

Unter **Sensoren → Smarttrainer → Signal prüfen** lässt sich vor der Fahrt kontrollieren, ob die Rolle auch bei langsamer Bewegung Leistung und Kadenz meldet. Jeder Strich steht für einen empfangenen Wattwert. Eine Lücke bedeutet, dass keine Leistung angekommen ist. In diesem Menü startet noch keine Aufzeichnung.

Für **WHOOP** zuerst in der WHOOP-App [HR Broadcast](https://support.whoop.com/s/article/Heart-Rate-Broadcast?language=en_US) einschalten. In Strom **Sensoren → Pulssensor → Verbinden** wählen und das Band freigeben. Ein aktueller Wert trägt dort den Hinweis **Live**. Nach dem Schließen des Fensters zeigt ein Herz neben dem Bluetooth-Symbol den Puls schon vor dem Losfahren. Nach sieben Sekunden ohne Messung erscheint ein Strich anstelle der letzten Zahl. Beim Trennen des Bands verschwindet die Anzeige, sofern auch die Rolle keinen Puls sendet. Die Kopplung mit einem echten Band wurde am Mac bestätigt. Gleichzeitige Aufzeichnung von Rolle und Band, Ausfall und Rückkehr wurden mit simulierten Geräten geprüft. Die [Testplanung für WHOOP und Apple Watch](Apple-Watch.md) beschreibt den nächsten Gerätetest.

Verliert die Rolle die Verbindung, pausiert das Training. **Neu verbinden** versucht in diesem Chrome-Tab die zuletzt gewählte Rolle einmal zu erreichen. Beim Start und beim Fortsetzen läuft die Zeit erst mit einem positiven Wattwert. Beim Ausrollen zählt die Fahrzeit weiter. Steht das Rad und du trittst nicht mehr, pausieren Uhr und Workout. Trittst du wieder, geht es von selbst weiter. Bleiben die Messwerte aus, musst du die Fahrt selbst fortsetzen. Über **Sensoren** kannst du weiterhin ein anderes Gerät auswählen. Wer dort einen Sensor erneut verbindet, entscheidet anschließend im Cockpit selbst, wann es weitergeht. Nach einem Neuladen oder bei der Mac-Suche ist die Auswahl erneut erforderlich. Die Steigung beeinflusst das virtuelle Tempo. Die [Voraussetzungen für eine spätere Steigungssteuerung](Trainer-Simulation.md) sind separat beschrieben.

Die [Bluetooth-Anleitung](../src/sensors/README.md) beschreibt Gerätesuche, Leistung, Puls und Trittfrequenz. Auf Apple Silicon kann der Start zusätzlich den lokalen Swift-Helfer bauen, wenn die Xcode-Kommandozeilenwerkzeuge vorhanden sind. Chrome bleibt auch ohne Helfer nutzbar.

Fahrten und offene Zwischenstände liegen in IndexedDB, das Profil liegt im lokalen Browserspeicher. Immer dasselbe Browserprofil und **http://localhost:5190** verwenden. Ein anderer Port oder Browser hat einen eigenen Verlauf. Beim Löschen der Websitedaten können diese Aufzeichnungen verloren gehen.

Beim Fortsetzen eines Zwischenstands gelten das damalige Gewicht, die damalige Radmasse und die Ziele dieser Fahrt. Deine aktuellen Einstellungen gelten wieder beim nächsten Start. Chrome merkt sich pro Fenster die zuletzt geöffnete Fahrt. Solange ein Fenster die Aufzeichnung hält, kann ein zweites sie auch während einer Pause weder übernehmen noch löschen. Nach einem Absturz lässt sie sich wieder öffnen. Bearbeitet ein älteres Fenster ohne diese Sperre denselben Stand, pausiert die veraltete Kopie beim nächsten Speicherversuch. Über **Lokale Kopie** lassen sich die dortigen Werte noch als TCX oder CSV laden und danach nur diese Kopie schließen.

Unter **Dashboard → Sicherung → Alle Fahrten sichern** entsteht ein [lokales Archiv](../src/storage/archive/README.md) mit allen gespeicherten Trainings und Probefahrten. Die Datei enthält persönliche Messwerte und ist unverschlüsselt. An einem geschützten Ort aufbewahren. Noch laufende oder unterbrochene Fahrten vorher beenden und speichern. Profileinstellungen und Bluetooth-Kopplungen bleiben im Browser.

Hat eine gespeicherte Fahrt eine nachweislich beschädigte Messreihe, zeigt Strom die betroffenen Fahrten an. Erst nach Bestätigung kannst du die übrigen Fahrten in einer Datei mit dem Zusatz `unvollstaendig` sichern. Die ursprünglichen Einträge bleiben erhalten. Eine solche Datei ersetzt keine frühere vollständige Sicherung.

Zum Wiederherstellen im Zielbrowser unter **Dashboard → Sicherung → Sicherung öffnen** die Datei mit der Endung `.strom.gz` auswählen. Erst die Vorschau prüfen und die Übernahme bestätigen. Bestehende Fahrten bleiben unverändert. Die Auswertung trennt weiterhin echte Trainings und Probefahrten.

## Weiterentwicklung

- [Eine neue Stadt hinzufügen](Adding-a-city.md) und [Datenquellen](Data-sources.md), beide auf Englisch
- [Architektur](Architektur.md)
- [Änderungen in 0.1.3](releases/0.1.3.md), [Veröffentlichung](releases/README.md) und [Website](../produkt/README.md)
- [Stadtstrecken](../src/course/README.md), [Nordschleife](../src/long-course/README.md), [Grafenberger Bergrunde](../src/grafenberg-course/README.md), [Havelrunde](../src/havel-course/README.md) und [Paderborn](Paderborn.md)
- [Trainingsauswertung](../src/trends/README.md) und [Testfahrten im Renderer](../tools/rides/README.md)
- [Sicht- und Fahrkorridor](../tools/clearance/README.md) und [Tests der Aufzeichnung](../tools/endurance/README.md)

`npm run dev` startet Vite auf Port 5187 für die Entwicklung. `npm run build` prüft die Typen und erstellt die lokale Fassung. `npm test` startet die Modultests. Mit dem vollständigen Datenpaket prüft `npm run test:full -- --maxWorkers=2` zusätzlich beide Geländevarianten, Bauwerke, Materialien, Kurse und Aufzeichnungen. `npm run test:e2e` prüft die gebaute Oberfläche mit Chrome in einem eigenen Profil.

Kartengrundlage © [OpenStreetMap-Mitwirkende](https://www.openstreetmap.org/copyright). Weitere Quellen und Bedingungen sind bei den jeweiligen Datenmodulen dokumentiert.
