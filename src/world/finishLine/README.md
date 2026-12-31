# Zielband

Drei schräge Bahnen liegen quer über der Fahrbahn, zwei schmale Fahnen daneben. Nach der Linie fährt man weiter. Vorhandene Zeit- oder Distanzziele gelten auch bei ausgeschaltetem „Ziellinie und Publikum“.

## Anbindung

[FinishScene](../finishScene.ts) erzeugt Band und [Publikum](../finishCrowd/README.md) beim Aufbau des Geländes. Für Fahrten ohne Ziel entfällt dieser Schritt. Die Welt teilt den Standort mit dem Fahrer, dem Rückblick und beiden Karten.

- `Motion.distanceM` zählt ab dem gewählten Startpunkt über Rundengrenzen weiter. `place` nimmt einen solchen absoluten Meterwert an. Damit zeigt die App auch bei mehreren Runden nur den letzten Zieleinlauf.
- Bei einer Distanz steht der Ort schon vor dem ersten Tritt fest. Bei zwei Zielen hat die Distanz Vorrang.
- [FinishPosition](../../training/finishPosition.ts) legt bei einem reinen Zeitziel den Ort einmalig fest, wenn die Prognose drei Sekunden stabil war, noch 6 bis 16 Sekunden verbleiben und die Linie 40 bis 120 m entfernt liegt. Die App fährt mit der mittleren Leistung der letzten drei Sekunden und der gespeicherten Masse von Rad und Fahrer auf dem echten Höhenprofil voraus. Sie berechnet nur die letzten 19 Sekunden des Zeitziels voraus, je vollständiger Messsekunde höchstens einmal. Fehlen Leistungsdaten, dient die Geschwindigkeitsänderung als Ersatz. Bleibt die Prognose unsicher, zählt die Uhr ohne Linie weiter. Nur bei diesem Zeitziel blendet die Szene das Band über eine aktive Sekunde ein.
- `finish.placement` enthält den Ort `at`, die Lage und Richtung `section` und die Standorte `masts`. Für die Karte reicht `course.position(at)`.

## Platzierung

Das Band liegt genau bei `metres`, die mittlere Bahn auf der Ziellinie. Es folgt Steigung und Kurve mit denselben Querschnitten wie die Straße.

| Strecke                           | Fahrbahn, links und rechts der Fahrlinie |
| --------------------------------- | ---------------------------------------- |
| Rheinrunde, Löricker Runde        | 2,00 m und 2,00 m                        |
| Haxterberg und Almetal, Seentour  | 2,00 m und 2,00 m                        |
| Grafenberger Bergrunde            | 2,00 m und 2,00 m                        |
| Große Schleife, gemeinsamer Deich | 4,10 m und 1,30 m, beide Richtungen      |
| Große Schleife, übrige Wege       | 1,60 m und 1,60 m, an Gabelungen 1,20 m  |
| Havelrunde                        | 3,00 bis 5,80 m und 1,50 bis 1,70 m      |

Die Banner sind 0,60 oder 0,40 m breit und enden rund 3 m über der Fahrbahn. Unter vier niedrigen Querungen der Seentour hängt die schmale Tafel ab 45 cm Höhe. Die Vermessung prüft den Platz bis 2,96 m für diese Stellung und bis 4,10 m für alle anderen. Auf Brücken steht der Mast innen am Geländer. Die Tafel beginnt dort bei 1,50 m und ragt über das Geländer hinaus, die Oberkante liegt bei 3,9 m. [mounts.ts](./mounts.ts) nennt für jede Stelle der Runden den geprüften Platz. Auf Brücken, ihren Rampen und am Kai steht jede Fußplatte ganz auf der Fahrbahnplatte oder dem Pflaster, nie auf dem tieferen Gelände daneben. Sonst richtet sich der Fuß nach der tiefsten Ecke der Platte im Gelände.

Ist neben der Linie nichts frei, rücken beide Banner gemeinsam um höchstens 9 m vor oder zurück. Das Band bleibt auf der Linie. Einen Platz ohne geprüften Freiraum gibt es dafür nicht: Im Zweifel stehen die Banner weiter auseinander, auf der großen Schleife bei 4624 m um bis zu 8,5 m. Auf 0,6 % der Rheinrunde, 0,4 % der Löricker Runde und 0,2 % der großen Schleife steht nur ein Banner. Mindestens eines ist immer da. Auf der Seentour haben alle 51.752 im Abstand von 50 cm geprüften Zielpositionen Platz für zwei Banner.

## Kosten

Ein Mesh, ein Material, keine Textur, 79 KB Puffer. 400 bis 880 Dreiecke in einem Zeichenaufruf, unter 45 m dazu einer für den Schatten. Alle Puffer entstehen einmal. `place` schreibt sie in etwa 1 ms neu (CPU unter Linux), `update` prüft nur Abstände. Das Band fehlt ab 130 m, die Banner ab 340 m. Diese Werte stehen in `range`.

## Prüfung

```sh
nice -n 18 npx vitest run src/world/finishLine --maxWorkers=1
```

Der Test vergleicht das Band auf allen Runden mit den Dreiecken der echten Fahrbahn. Außerdem prüft er alle 5 m die Banner gegen Fahrbahn, Fahrkameras und die freie Kamera im Rückblick.

`footing.test.ts` liest die Ecken aller Fußplatten aus dem fertigen Mesh und sucht darunter Straße, Brücke, Kai oder Gelände. Das Ersatzgelände prüft er immer, das DGM1 nur mit `STROM_ASSETS` oder den Daten in `public`.

Nach Änderungen an Strecke, Bauwerken, Bäumen, Fußwegen, Radmodellen oder Begegnungen die Tabelle neu erzeugen. Der Lauf liest die kompletten Szenen und dauert je Runde 15 bis 60 s.

Für die Grafenberger Bergrunde müssen die [Straßenfassaden](../../../tools/welcome/README.md#grafenberger-bergrunde) im verwendeten Datenordner liegen. Ein leeres Ausgabeverzeichnis wählen. Ohne die Fassaden überspringt die Vermessung diese Runde. Mit den Fassaden erfasst sie automatisch beide Varianten. Die Messreihen `grafenberg.*` und `grafenberg-offline.*` bleiben getrennt. Nur Plätze, die in beiden Varianten frei sind, kommen in die Tabelle.

Für die Seentour muss `paderborn/seentour.bin` vorliegen. Die Vermessung erfasst dann automatisch beide Gebäudevarianten und schreibt getrennte Messreihen für `seentour` und `seentour-offline`. Nur Plätze, die in beiden Varianten frei sind, kommen in die Tabelle. Für jeden Lauf einen leeren Ausgabeordner verwenden. Ohne Stadtmodell überspringt die Vermessung diese Runde.

```sh
export STROM_ASSETS="$HOME/.cache/strom-assets" STROM_FINISH_OUT="$HOME/.cache/strom-zielband"
nice -n 18 npx vitest run src/world/finishLine/survey.test.ts --maxWorkers=1
STROM_FINISH_WRITE=1 nice -n 18 npx vitest run src/world/finishLine/mounts.test.ts --maxWorkers=1
```

Mit `-t Haxterberg` oder `-t Seentour` in beiden Aufrufen lässt sich eine Paderborner Runde einzeln erneuern. Ohne `STROM_FINISH_WRITE` prüft der zweite Befehl die vorhandene Tabelle. Die Vermessung hat ein Raster von 5 cm. `.deck` enthält nur Bauteile, `.floor` auch das Gelände. Ältere Ergebnisse ohne `.deck` passen nicht mehr. Berücksichtigt sind feste Bauten, Bäume, Fußwege, der Autoverkehr auf den Brücken und in Eichkamp sowie die Kameras.

Die Mast- und Publikumsprüfung vermessen zusätzlich den Gegenverkehr mit 60 Hz. Sie lassen den Fahrer am Beginn jeder Begegnung warten, bis auch das zweite Rad vorbeigefahren ist. Die Platzsuche reserviert die Projektion der animierten Radmodelle einschließlich Schräglage, 25 cm Längszugabe und 10 cm seitlicher Zugabe auf allen nahen Streckenabschnitten derselben Höhe. Die Reservierung gilt für den tatsächlichen Standort, auch wenn ein Mast ausweicht. Sie ist eine konservative Stichprobe und entsteht nur bei der Vermessung.

Am gemeinsamen Deich fährt der erste Pendler bis 16 m über die Rundengrenze zurück. Dort folgt er weiter der Gegenlinie. Die linke Tafel steht deshalb ab 36.879 m bis zum Rundenende 4,80 m von der Fahrlinie entfernt. `traffic.test.ts` prüft die bewegten Modellpunkte unabhängig von der Tabelle der Reservierungen gegen beide vollständigen Masten und die Reichweite des Publikums.

**Grenzen:** Außerhalb von Grafenberg und Seentour gilt die Tabelle für die Welt mit vollständigem Datenpaket. Im Ersatzgelände stehen die Fußplatten ebenfalls fest, einzelne Büsche oder Böschungen können ein Banner aber berühren. Farben und Lesbarkeit im fertigen Bild sind noch nicht am Bildschirm geprüft.
