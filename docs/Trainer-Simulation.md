# Steigung auf der Rolle spüren: Machbarkeit

Stand 29.12.2026. Entscheidungsvorlage mit virtuellem Prüfstand. Für diese Prüfung wurde kein Gerät verbunden.

## Empfehlung

**Die Rolle bleibt im Lesebetrieb.** Beim nächsten Test mit dem Gerät genügen zwei Angaben.

1. Typenschild oder Kaufbeleg ansehen und nur die Modellbezeichnung notieren, keine Seriennummer.
2. Bei der nächsten ohnehin geplanten FTMS-Kopplung über Chrome oder die aktuelle Mac-Suche einmal **Sensoren → Smarttrainer → Signal prüfen** öffnen und die Auskunft zur Steigung ansehen. Strom liest dabei `0x2ACC` und schreibt keine Vorgaben.

| Ergebnis                                | Folge                                                                                           |
| --------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Steigung gemeldet und Modell bekannt | Modell und Firmware abgleichen. Eine getrennte Prüfung im Stand planen                           |
| Steigung laut Gerät nicht steuerbar     | Vorhaben stoppen, kein Ersatz über ERG oder Widerstandsstufen                                   |
| Unbekannt                               | Bei CPS oder älterem Mac-Helfer fehlt die Abfrage. Auch eine FTMS-Antwort kann ausbleiben. |

## Istzustand

- Strom abonniert Messwerte und liest auf Wunsch `0x2ACC`. Den Control Point `0x2AD9` spricht nur die [Zielwatt-Ebene](../src/sensors/Zielwatt.md) an, nach ausdrücklicher Aktivierung der Wattregelung während der Fahrt. Für die Steigung gibt es keinen Befehl. Nur die [Rückgabe](../src/sensors/Zielwatt.md#rückgabe) sendet einmal `0x11` mit lauter Nullen, um ein Zielwatt abzulösen. `setGrade` und `releaseControl` sind in [index.ts](../src/sensors/index.ts) nur als optionale Typen deklariert und unbelegt.
- [features.ts](../src/sensors/features.ts) wertet vier Bits aus: Kadenz, Leistung, Zielleistung und Fahrradsimulation. Die Abfrage ist bisher [nur mit simulierten Geräten geprüft](../src/sensors/README.md). Die [Mac-Suche](../native/mac-ble/README.md) kann die Geräteangabe lesen. Sie setzt keine Trainingsvorgaben.
- Die [Fahrphysik](../src/ride/README.md) berechnet das virtuelle Tempo aus gemessener Leistung und Streckensteigung. Der Widerstand der Rolle ändert sich dadurch nicht.
- Beobachtet wurde `0x2AD2` mit Flags `0x0040`. Laut FTMS §4.9 stehen sie für Momentantempo und Momentanleistung. Die zehn Zusatzbytes sind nicht deklariert, ihre Bedeutung ist offen. **Aus diesem Paket folgt nichts über Steuerbarkeit oder Modell.**

## Welche Angaben zählen

Grundlage sind [FTMS 1.0.1][ftms] und die [UUID-Liste][uuid] der Bluetooth SIG.

| Lesbar                               | Aussage                                                                                | Grenze                                                                    |
| ------------------------------------ | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `0x2ACC`, zweites Feld, **Bit 13**   | Fahrradsimulation wird deklariert, Op-Code `0x11` ist dann Pflicht (§4.3.1.2, §4.16.1) | Eigenangabe. Belegt weder Wirkung noch Maximalsteigung                    |
| `0x2ACC`, zweites Feld, Bit 3        | Zielleistung (ERG)                                                                     | Kein Ersatz für Bit 13                                                    |
| `0x2ACC`, zweites Feld, Bits 1 und 2 | Neigungsziel und Widerstandsstufe                                                      | Andere Funktionen als die Simulation                                      |
| `0x2ACC`, erstes Feld, Bit 3         | Neigung als Messfunktion                                                               | Keine Steuerfunktion                                                      |
| `0x2AD9` und `0x2ADA` vorhanden      | Control Point und Status. Mit Control Point ist Status Pflicht (§4)                    | Vorhandensein allein sagt nicht, welche Befehle gehen                     |
| `0x2AD5`, `0x2AD6`, `0x2AD8`         | Bereiche für Neigung, Widerstandsstufe und Leistung (§4.12 bis 4.14)                   | **Kein Grenzwert für die Steigung in `0x11`.** Dafür nennt FTMS kein Feld |
| `0x180A` mit `0x2A24` und `0x2A26`   | Modellnummer und Firmware laut [DIS][dis]                                              | Optional ([FTMP §3.3][ftmp]). Strom fordert diesen Dienst bisher nicht an |

Die Seriennummer `0x2A25` ist für Webseiten [gesperrt][blocklist] und wird nicht benötigt.

## Welche Rolle ist es?

„HT“ steht bei Decathlon vor mehreren Modellen: [HT D100][d100z] und [HT D500][d500fr]. Der Name `VANRYSEL-HT` legt deshalb kein Modell fest.

| Modell    | Vom Hersteller belegt                                                     | Maximalsteigung                                                    |
| --------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| D100      | [Ausschließlich Bluetooth FTMS][d100fr], [600 W][d100vr]                  | 6 % laut [Zwift][zwift], nicht auf einer lesbaren Decathlon-Seite  |
| D500      | [Bluetooth FTMS, ANT+, 1500 W][d500pro] für Artikel 8551028               | [15 %][d500pro]. Für die Reihe von 2023 nennt [BikeRadar][br] 12 % |
| D900      | [Modell vorhanden][d500uk]                                                | 20 % nur laut [BikeRadar][br]                                      |
| RCR       | [Modell vorhanden][rcr]                                                   | Hier nicht aus einer Primärquelle geklärt                          |
| **D1000** | **Auf den geprüften Decathlon-Seiten und in der Websuche nicht gefunden** | Unbekannt. Kein Beweis, dass es das Modell nicht gibt              |

Die „12 %“ in der [D100-Hilfe][d100uk] sind ein allgemeines Beispiel, keine Angabe zum D100. Dort steht auch: Oberhalb der Maximalsteigung nimmt der Widerstand nicht weiter zu.

Zur Einordnung, meterweise aus unseren Strecken berechnet: Rheinrunde und Löricker Runde −4,6 bis +4,1 %, Große Rheinschleife −3,9 bis +3,7 %, Havelrunde −7,1 bis +6,4 %. Über 6 % liegen nur rund 200 m der Havelrunde.

**Offen bleibt:** Modell, Firmware, Inhalt von `0x2ACC`, tatsächliche Maximalsteigung, Verhalten bei Gefälle, Reaktionszeit und Widerstand nach einem Verbindungsabbruch.

## Typische Fehler

**Widerstand**

- FTMS überträgt mit `0x11` nur Wind, Steigung, Rollwiderstand und Luftwiderstand (§4.16.2.18). **Das Fahrergewicht fehlt.** Welche Masse die Rolle annimmt, ist unbekannt. „6 %“ muss sich also nicht wie 6 % anfühlen.
- Ein Erfolgscode bestätigt die Annahme der Werte, nicht die gespürte Kraft.
- Die Steuererlaubnis endet mit der Verbindung (§4.16.2.1). Einen neutralen Widerstand verspricht FTMS dabei nicht. `Reset` setzt Vorgaben auf Standardwerte, beendet aber ebenfalls die Erlaubnis.

**Virtuelle Physik**

- Das Welttempo muss weiter aus gemessener Leistung kommen. Das Rollentempo hängt am Gang und passt nicht dazu. Ein Steigungsaufschlag auf die Wattzahl würde den Berg doppelt zählen.
- Unser Modell nutzt CdA 0,32 m² und Crr 0,004. Crr passt als Rohwert 40. Das Feld `Cw` nennt FTMS „unitless“. Wie CdA dorthin umzurechnen ist, bleibt ungeklärt.
- Vorzeichen, Byte-Reihenfolge und Faktor 100 sind leicht zu verwechseln. Prüfwerte: +6,00 % ist `58 02`, −4,60 % ist `34 FE`.

**ERG**

- ERG hält Watt konstant, Simulation bildet eine Steigung nach. Ein widersprechender Befehl soll den vorherigen ablösen (§4.16.2.22). Beide nie gleichzeitig steuern.
- Bei fallender Trittfrequenz erhöht ERG den Widerstand, bis [Weitertreten schwer oder unmöglich wird][d100uk]. Ohne gelieferte Kadenz kann Strom das nicht zuverlässig erkennen. ERG gehört nicht in den ersten Schritt.

**Freilauf**

- 0 W heißt nicht Stillstand. Schwungrad, virtuelles Rad und Kurbel können unterschiedlich weiterlaufen.
- Für aktiven Antrieb bei Gefälle wurde kein Herstellerbeleg gefunden. Negative Werte nicht als Schub versprechen.
- Nach dem Rollen darf ein aufgestauter Steigungssprung nicht auf einmal ankommen.

## Plan

**A. Lesen.** Der Schritt aus der Empfehlung. Nur falls das Modell offen bleibt, separat eine Diagnose freigeben, die `0x2ACC` roh, vorhandene Bereiche, Modellnummer und Firmware liest.

**B. Rein simuliert, ohne Bluetooth.** Die [virtuelle Rollenprobe](../src/freeride/README.md#virtuelle-rollenprobe)
prüft Gänge, Last und Fahrphysik auf allen fünf Runden. Sie setzt eine Modellerlaubnis voraus.
Das Verhalten des echten Geräts bei Gefälle, Pause und Trennung bleibt offen.

Eine reine Funktion bildet aus Steigung und Grenzen den Sollwert, ein nachgebauter Control Point prüft den Ablauf. Abnahme:

- Bytes für 0, +6,00 und −4,60 %, Begrenzung, NaN und unendliche Werte
- Reihenfolge: Indications aktiv, `Request Control`, Erfolg, erst dann `0x11`. Immer nur ein offener Befehl
- Alle Fehlercodes, ausbleibende Antwort ([30 s laut FTMP §4.4.14.3][ftmp]), `Control Permission Lost` und Trennung führen zu „aus“, ohne automatischen Neustart
- Pause, Fahrtende, Streckenwechsel, Rückblick, Probefahrt, alte Messwerte und Freilauf senden keine neue Steigung
- Ohne Opt-in null Schreibzugriffe. Welttempo, Distanz und Export sind bei gleicher Leistung mit und ohne Steuerung identisch

**Befund zum Wiederantritt.** Bei 0 W oder 0 U/min gibt es keine neue Anforderung.
Die letzte Last kann bleiben, eine offene Erhöhung noch eintreffen. Bei erneutem
Tritt hat die Null im nächsten freien Sendetakt Vorrang. Im [Gegenbeispiel](../tools/freeride/roller.test.ts)
folgen 3 und 0 % im Abstand von einer Sekunde. Bei der Nullbestätigung liegen
noch 2,608 % an der Modellbremse an. Eine Sekunde später sind es bei 0,8 s
Zeitkonstante noch 0,747 %. Erst jetzt darf mit neuer Messung wieder 1 % angefordert
werden. Bei [langsameren Modellbremsen](../src/freeride/README.md#wiederantritt-am-haxterberg)
bleibt mehr Restlast. Bei Abbruch oder Trennung wird keine Null unterstellt oder
nachgesendet. Auch eine Zeitüberschreitung kann eine bereits angenommene,
unbestätigte Änderung am Gerät nicht ausschließen.

**C. Echter Opt-in.** Erst nach A, B und ausdrücklicher Freigabe:

- Standard aus. Zustimmung pro Verbindung, nie aus einer früheren Fahrt übernommen
- Nur bei Bit 13, vorhandenem Control Point und bestätigtem Modell
- Versuchsgrenzen im Modell sind 0 bis 3 %, mindestens 1 s zwischen Steigungsanfragen und höchstens 1 Prozentpunkt pro Sekunde innerhalb der aktiven Rampe. Die direkte Entlastung auf null beim Wiederantritt ist von der Schrittgröße ausgenommen. Keine Zusage für Bremskraft oder Abbruch, kein Gefälle, kein ERG
- Sichtbarer Ausschalter. Verhalten bei `Reset`, Trennung und gezogenem Netzstecker im Stand prüfen, bevor jemand damit fährt
- Anzeige „angefordert“ und „von der Rolle bestätigt“, nie „gespürte Steigung“

**Entscheidung vor einer Fahrt.** Der [zweite Modellversuch](../src/freeride/README.md#vergleich-bei-festem-verlauf)
trennt Messung, Eingang, Anfrage, Antwort und angenommene Wirkung. Schon eine
verspätete Nullmeldung kann den Freilauf verdecken. Eine gehaltene Steigung im
Modell und ein zuvor festgehaltenes Wattziel sind verschiedene Fälle.
Am Gerät fehlt weiterhin eine unabhängige Prüfung der Last bei
gleicher physischer Übersetzung und Drehzahl, einschließlich Grundlast bei 0 %,
verzögerter und ausbleibender Antwort, Freilauf und Wiederantritt. Messzeit und
Empfangszeit müssen unterscheidbar sein. Auch der Rückweg aus einer offenen
Anforderung und das Verhalten bei Abbruch müssen für das konkrete Modell geklärt
sein. Solange das offen ist, bleibt der nächste Schritt der Lesetest. Weder
Codeprüfungen noch die 13 rechnerisch getrennten Gänge belegen Fahrkomfort.

## Quellenlage

Abgerufen am 27.12.2026. FTMS, FTMP und DIS wurden als offizielle HTML-Fassung gelesen, der FTMS-PDF-Download lieferte 403. Ebenfalls 403: Decathlon-Produktseiten für D100 (IE, CH) und D900 (CH) sowie die deutsche D100-Hilfe. Zwift und BikeRadar sind hier Sekundärquellen. Eine öffentliche Decathlon-Dokumentation der zehn Zusatzbytes oder des Control-Point-Verhaltens wurde nicht gefunden.

[ftms]: https://www.bluetooth.com/specifications/specs/html/?src=ftms-v1-0-1_1756429637/FTMS_v1.0.1/out/en/index-en.html
[ftmp]: https://www.bluetooth.com/specifications/specs/html/?src=FTMP_v1.0.1/out/en/index-en.html
[dis]: https://www.bluetooth.com/specifications/specs/html/?src=DIS_v1.2/out/en/index-en.html
[uuid]: https://bitbucket.org/bluetooth-SIG/public/src/main/assigned_numbers/uuids/characteristic_uuids.yaml
[blocklist]: https://github.com/WebBluetoothCG/registries/blob/master/gatt_blocklist.txt
[d100fr]: https://support.decathlon.fr/van-rysel-d100-notice-reparation
[d100uk]: https://support.decathlon.co.uk/van-rysel-d100
[d100z]: https://support.decathlon.co.uk/van-rysel-d100-zwift-edition
[d100vr]: https://www.vanrysel.com/en-US/product/d100-connected-home-trainer_355194--m8883242
[d500fr]: https://support.decathlon.fr/van-rysel-d500-d900-notice-reparation
[d500uk]: https://support.decathlon.co.uk/van-rysel-d500-d900
[d500pro]: https://www.decathlonpro.fr/roadr-500-new-id-8551028.html
[rcr]: https://support.decathlon.fr/van-rysel-rcr-notice-reparation
[zwift]: https://www.zwift.com/us/news/33579-van-rysel-zwift-ready-smart-trainers-full-guide-to-the-d100-and-d500-indoor-trainers
[br]: https://www.bikeradar.com/news/2024-van-rysel-smart-trainer-range
