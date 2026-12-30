# Freie Fahrt mit virtuellen Gängen

## Probefahrt ohne Trainingsplan

Zwischen − und + wechselt **Demo-Watt ⇄ Gang** oder **G** zur Gangwahl und zurück.
Die erste Wahl beginnt in Gang 7. Mit − oder ← leichter schalten, mit + oder → schwerer.
↑ und ↓ ändern die Leistung weiterhin um 10 W, **0** lässt das Rad ausrollen.
Die Wahl bleibt bei einer Pause und beim kurzen Wechsel zu Watt erhalten.
Eine neue oder wiederhergestellte Fahrt beginnt im Wattmodus. Mit Trainingsplan
und in einer echten Fahrt entfällt diese simulierte Übersetzung. Auf der Rolle ändern
die Pfeiltasten bei aktiver [Watt- oder Pulsregelung](../workout/README.md) im Hauptteil
die angeforderte Leistung um eine Stufe.

Die [Demo](demo.ts) nutzt das 50er-Kettenblatt der Figur, 2,105 m Radumfang und
13 virtuelle Ritzel von 40 bis 11 Zähnen. Die Entfaltung reicht von 2,63 bis 9,57 m
je Kurbelumdrehung. Bei positiver Leistung gilt für die Figur und den Kettenton
60 × Tempo in m/s geteilt durch Entfaltung. Die Animation bleibt auf 165 U/min begrenzt,
auch wenn mehrere leichte Gänge darüber lägen. Bei 0 W läuft das Rad frei.

Die Steigung wirkt allein über das Tempo der [RideEngine](../ride/README.md).
Schalten erzeugt weder Leistung noch Messwerte. Aufzeichnung, Export und Rückblick
behalten die bisherige simulierte Demo-Kadenz ohne Gangwechsel. Es gibt keinen
Funkzugriff durch die Gangwahl und keine Vorgabe an eine Rolle.

## Separates Steigungsmodell für eine Rolle

Rechenmodell ohne Funk oder App-Anbindung. `shift(gear, +1)` schaltet schwerer,
`-1` leichter. Die Gänge 1 bis 13 enden ohne Umlauf. **Gang 7 ist die Mitte.**
Auf flacher Straße entspricht er 1,50 % Modellsteigung und hat damit in beiden
Richtungen Spielraum. Auch eine Vorgabe von 0 % garantiert keine lastfreie Rolle.

`stepFreeRide(previous, input)` beginnt mit `undefined`. Der zurückgegebene Zustand
gilt jeweils für eine Fahrt und Freigabe. Die Werte sind getrennt zu lesen.

- `gear` ist der Wunsch. `virtualGradePercent` bleibt die unbegrenzte lineare Referenz
  1,50 + 0,15 × (Gang − 7 + Streckengrad in %). Bis ±4 % gleicht ein Gang leichter
  einen Prozentpunkt Anstieg aus.
- `boundedGradePercent` ist der Wunsch für die Rolle in 0,01-%-Schritten zwischen 0 und 3 %.
  Ab ±4 % liegt der äußere Gang am Anschlag. Bis ±13 % verschiebt jeder weitere
  Prozentpunkt Gelände die Mitte um 0,04 Punkte. Die sechs Schritte zum Anschlag
  teilen sich den Rest gleichmäßig, die anderen sechs bleiben bei 0,15 Punkten.
  Damit bleiben am Rand mindestens (0,90 − 9 × 0,04) / 6 = 0,09 Punkte pro Schritt.
  Jenseits von ±13 % bleibt die Lastkurve unverändert. `lighterStepPercent` und
  `harderStepPercent` zeigen die statischen Beträge zum Nachbargang in Prozentpunkten,
  `null` bedeutet kein Nachbargang oder ungültige Daten.
- `requestedGradePercent` ist der gehaltene, geglättete Modellwert. `null` heißt
  keine Anforderung. Innerhalb der aktiven Rampe gilt je Sekunde höchstens ein
  Schritt von maximal einem Prozentpunkt, nur mit neuem Leistungspaket.
  Stimmen Wunsch und Vorgabe überein, beginnt die Sekunde nicht von vorn.
  Nach einer wegen niedriger Kadenz gesperrten Erhöhung gilt der volle Takt.
  **Ausnahme beim Wiederantritt** ist die direkte Entlastung auf 0, auch von 3 %.
  Die Grenze gilt weder für die Folge der Antworten noch für die Bremswirkung.

## Antritt und Unterbrechung

Nur in laufender freier Fahrt mit ausdrücklicher Freigabe aktivieren. Vor dem ersten
Leistungspaket ausgeschaltet lassen. `nowMs` und `powerAtMs` nutzen dieselbe monotone
Uhr. Nur echte neue Wattwerte erneuern die Messzeit. Bei 0 W oder gemessenen 0 U/min
entfällt jede Anforderung. Beim Wiederantritt mit frischer Leistung beginnt die Rampe
erneut bei 0. Unter 45 gemessenen U/min blockiert das Modell Erhöhungen. Diese
technische Schwelle ist ein Versuch. Ohne Kadenz entfällt der Schutz, eine geschätzte
Animationskadenz darf ihn nicht ersetzen.

Beide Prüfattrappen übergeben `confirmation` mit Zeit und Wert der letzten Antwort,
bis zur ersten Bestätigung ausdrücklich `null`. Ohne dieses Feld rechnet die reine
Funktion nur die Rampe ohne Antwortzeiten.

- Bei bestätigter positiver Last reicht zum Entlasten das erste positive Paket mit
  neuerer Messzeit als das vorherige Paket. So wird der Messverzug nicht zweimal
  abgewartet. Sonst muss die Messzeit nach der letzten Beobachtung des Freilaufs liegen.
- Eine offene Anfrage bleibt offen. Eine alte Erhöhung kann noch beim Rollen
  wirksam werden. Die Null folgt frühestens im nächsten freien Takt mit mindestens
  einer Sekunde Abstand zur letzten Anfrage. Eine bereits bestätigte Null genügt.
- Vor jeder Erhöhung müssen der Ausgangswert bestätigt und die Messzeit jünger
  als diese Bestätigung sein. Ab bestätigter Null verstreicht mindestens ein
  Rampentakt (1 s), auch beim Start. Die Wartezeit ist eine Versuchswahl.
  Der Prüfstand kennt keine gemessene Bremskraft.

Pause, Stillstand, Abbruch oder Wechsel sofort mit `running: false` melden.
Zielmodus, fehlerhafte Daten, Zeitrücklauf, Leistungslücken ab 4,5 s und `failed`
sperren ebenfalls bis zum Ausschalten und erneuten Freigeben. `pending` hält die Rampe.
Die [Testattrappe](simulation.test.ts) bildet Erlaubnis, einzelne offene Anfrage,
Fehler und die 30-s-Frist nach [FTMP §4.4.14](https://www.bluetooth.com/specifications/specs/html/?src=FTMP_v1.0.1/out/en/index-en.html)
nach. Nach Fristablauf endet die simulierte Verbindung. [FTMS §4.16.2.18](https://www.bluetooth.com/specifications/specs/html/?src=ftms-v1-0-1_1756429637/FTMS_v1.0.1/out/en/index-en.html)
beschreibt für 0x11 Wind, Steigung und zwei Widerstandsbeiwerte. Die Byteprüfungen
belegen weder Geräteunterstützung noch die tatsächliche Last oder deren Rückgabe.

[RideEngine](../ride/README.md) erhält unverändert gemessene Watt und den echten
Streckengrad. Gefälle kann das Rad durch Schwerkraft beschleunigen. Dabei entsteht
bei 0 W keine zusätzliche Arbeit. Es gibt keine Regelung auf Leistung, Puls oder Kadenz.

## Virtuelle Rollenprobe

Im Projektverzeichnis nach `npm ci` einmal **`node tools/freeride/run.mjs`** ausführen.
Die [Durchfahrten](../../tools/freeride/probe.ts) laufen nur auf Abruf. Ausgabe im Terminal.
Alle Angaben sind Versuchsannahmen, keine Daten einer Person oder eines Geräts.

- Alle fünf Runden ab Meter 0 mit Kurvenbremse am Haxterberg, je 250 und 2.000 ms
  Antwortzeit, Haxterberg zusätzlich ohne Kadenzmeldung. Alle 12 s ein Gang, alle
  drei Minuten 2 s Freilauf. Die Kurbel holt mit 40 U/min pro Sekunde wieder auf.
  Die [Modellrolle](../../tools/freeride/roller.ts) rechnet alle 50 ms mit 50/19,
  2,105 m Umfang, 12 kg äquivalenter Schwungmasse und 97 % Wirkungsgrad.
  Das Kurbelmoment beträgt 20 + 0,55 × (85 − U/min) Nm, begrenzt auf 0 bis 34 Nm.
  Die Bremse folgt der bestätigten Steigung mit 0,8 s Zeitkonstante. Für ihre Kraft
  gelten 80 kg, Crr 0,004, Luftterm 0,196 × v² und die Kleinwinkelnäherung.
- Die Kurbelarbeit pro 250 ms ergibt die Watt für [Telemetry](../training/telemetry.ts)
  und die Fahrt (72 + 8 kg, FTP-Platzhalter nur für Zonen). Eine zweite Engine bekommt
  nur dieselben Watt. Zeit, Tempo, Weg, Steigung, Höhengewinn und Arbeit müssen nach
  jedem Schritt exakt übereinstimmen. Der Streckengrad bleibt in beiden unverändert.
  P95 bezeichnet das 95. Perzentil der absoluten Differenz zwischen Wunsch und Bremse
  bei positiver Leistung, umgerechnet auf 85 U/min. Die Kadenzspanne der Runden
  lässt die ersten 15 s ab Start und nach jeder Tretpause aus. Das Wattpaket gilt
  ab Intervallbeginn. Die Abweichung ist ein Lastvergleich bei gleicher Drehzahl.
  Sie wird weder auf die Kurbelarbeit aufgeschlagen noch an die Engine übergeben.
- Früher fielen bei meterweiser Abtastung an der Havel auf 1.345 m und am
  Haxterberg auf 2.196 m Gänge zusammen. Jetzt bleiben alle 13 rechnerisch getrennt.
  Bei 85 U/min sind das 5,7 bis 9,5 W je Wechsel. Gibt der Fahrer nach, sinkt die
  Kadenz. Auf der Ebene von G7 auf G8 ergeben sich dann 192 → 195 W und 79 → 78 U/min.
  Schon ein anderer physischer Gang verändert die Grundlast stark.
- Im geprüften 12-s-Takt erreichte die Bremse auf den drei Prüfsteigungen 90 % jedes
  Schrittes spätestens nach 2,25 bzw. 4,00 s. Bei vier Wechseln pro Sekunde
  bestätigte das Modell in sechs Sekunden nur sechs bzw. zwei Änderungen.
  In Gang 1 bergab und Gang 13 bergauf endet die Geländewirkung bereits bei ±4 %.
  Es gibt keinen Schub bergab.

### Wiederantritt am Haxterberg

[288 Gegenproben](../../tools/freeride/restart.ts) halten das Gelände bei Meter 11.222
und G13 fest. Nach 60 s wird für 1 s ausgesetzt. Kombiniert werden Antworten nach
0,25/1/2/4 s, Paketalter 0,25/1/4 s einschließlich Messintervall, 50/15, 50/19 und
50/25, Schwungmassen 8/16 kg, Aufholen mit 20/40 U/min je Sekunde und Zeitkonstanten
0,8/2 s. Die Bremse folgt erst ab Bestätigung exponentiell dem neuen Wert.
Die Paketfolge ist lückenlos und geordnet. Die Uhr des Prüfstands kennt die
Messzeit genau. Empfangszeit allein könnte diese Prüfung nicht leisten.

Vom Ende des ersten Intervalls mit Kurbelarbeit bis zur bestätigten Null vergehen
0,25 bis 7,75 s. Bei der ersten erneuten Erhöhung auf 1 % wirken noch bis zu
1,82 % an der Modellbremse, bei ihrer Bestätigung bis zu 1,61 %. Die Bremse kann
also trotz höherer Vorgabe weiter nachlassen. Mit 50/15 sinkt die Kadenz vor
dem Ausrollen bis auf 33 U/min, mit 50/25 liegt sie bei rund 80. Die 45er-Schwelle
verhindert weder das Absinken noch eine schon offene Erhöhung. Am Haxterberg
lag das P95 der Durchfahrt bei 2 s Antwortzeit zunächst bei 27,05 W, mit Prüfung
der Messzeit nach der Bestätigung bei 29,03 W und ohne Wartezeit für unveränderte
Vorgaben bei 28,68 W. Dabei ändern sich auch Tempo und Messorte.

### Vergleich bei festem Verlauf

Die [Gegenprobe](../../tools/freeride/replay.ts) zeichnet pro Runde einmal den Verlauf
mit 180 W, denselben Schaltzeiten und Tretpausen auf. Das sind synthetische Eingaben,
kein Wattziel. Für die Rampe kommen die Pakete mit 0,25/1/4 s Alter ab Fensterbeginn
an, die Antworten nach 0,25/1/2/4 s. Gang und Strecke gelten zum aktuellen Zeitpunkt.
Ab der ersten Meldung zählen alle Fenster mit **aktuell** positiver Leistung,
auch wenn gerade noch 0 W gemeldet sind. Ausgewertet werden Mittelwert und P95
des absoluten Lastfehlers zum begrenzten Wunsch am Fensterende.

Die [zweite Rechnung](../../tools/freeride/load.ts) summiert Hub-, Roll- und
Luftarbeit je Umdrehung. Mit 50/19 und konstant 85 U/min bleiben bei 0 % schon
123,05 W Grundlast. Die Bremse folgt der analytischen Sprungantwort ab Anfrage
oder ab Bestätigung. Im [Gegenfall](../../tools/freeride/load.test.ts) bleibt die
alte Vorgabe sogar nach einer Antwort erhalten. Keine Variante misst Bremskraft.

Am Haxterberg bei 2 s Antwortzeit, 0,25 s Paketalter und Wirkung ab Antwort sinkt
der mittlere Fehler ohne leere Wartetakte von 9,03 auf 9,02 W. Das P95 steigt bei
identischem Verlauf von 28,47 auf 28,78 W. Mehr Anfragen und eine frühere Reaktion
auf einzelne Schaltungen ergeben keine durchgehend bessere Lastfolge.

**Folge für die echte Probe** bleibt der [Lesetest](../../docs/Trainer-Simulation.md#empfehlung).
Die Rechnung beginnt mit angenommener Erlaubnis. Eine Bestätigung belegt keine Kraft.
Bei 2 oder 60 s Pause kann im angenommenen ungünstigen Fall die alte Last von 3 %
beim Antritt noch wirken, obwohl die neue Rampe schon 0 % verlangt. Erst nach
separater Freigabe wären Restlast, Reaktionszeit und die Unterscheidbarkeit einzelner
Schritte bei festem physischem Gang zu prüfen. Aus den Modellwerten folgt keine
Freigabe für eine Steuerung.
