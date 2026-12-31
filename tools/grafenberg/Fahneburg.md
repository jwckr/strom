# Böschungen der Fahneburgstraße

[Geobasis NRW](https://www.opengeodata.nrw.de/produkte/geobasis/), DGM1 und DOM1, Kachel 32/348/5680 von 2022, [DL-DE Zero 2.0](https://www.govdata.de/dl-de/zero-2-0). Beide Prüfsummen entsprechen [sources.sha256](sources.sha256). Das DOM1 dient nur dem Abgleich des Bewuchses. Die [Fahrlinie](../../src/grafenberg-course/README.md) beruht auf © OpenStreetMap-Mitwirkende, ODbL 1.0.

Nach [prepare.py](README.md) und dem Erzeugen der Fahrlinie liest [fahneburg.py](fahneburg.py) ausschließlich das DGM1 und die lokale Linie. Ohne `--check` schreibt es [fahneburgBanks.json](../../src/grafenberg/fahneburgBanks.json) neu. Die Ausgabe verwendet Prettier aus `npm ci`.

```sh
uv run tools/grafenberg/fahneburg.py "$cache" --check
npx vitest run src/grafenberg/fahneburgBanks.test.ts
```

[Gelände](../../src/grafenberg/fahneburgBanks.ts) um Station 5.250 m. 3.050 bilineare DGM-Proben einschließlich Rand, NHN minus 27,7 m, auf Zentimeter gerundet. Spalten von West nach Ost in 2-m-Schritten. Erster Wert je Spalte ist die nördliche z-Koordinate in Metern, danach Höhen im Abstand von 2 m nach Süden. Die Abfragen folgen der Diagonale des vorhandenen Nahnetzes. Die letzten 10 m in Längsrichtung und 4 m quer führen zurück zum Bestand. Die halben Ausdehnungen von 110 und 24 m beziehen sich auf die lokale Tangente und den seitlichen Abstand zur Linie.

Das Planum bis 4,9 m bleibt erhalten. Modelliert sind links der Übergang ab 6,3 m, rechts das Querprofil des Parkstreifens und der Übergang zum Garten ab 9,5 m. Diese Abstände lassen Platz für die schrägen Dreieckskanten am Bankett und an den Pflasterplatten. Der Rand liegt bei 7,8 m im Straßenmodell. An dieser Stelle ergeben 201 DGM-Proben im Meterabstand einen Median von 10 cm über der Fahrlinie. Einzelne Parkstände und die Übergänge sind unvermessen.

## Höhenvergleich

Alle 0,5 m von 5.150 bis 5.350 m, je Seite 6 bis 20 m Querabstand in 0,5-m-Schritten, je 11.629 Punkte. Gleiche Positionen über `offset(course.at(s), side)` im DGM1, in `field.ground` und auf den aus den Netzknoten interpolierten Dreiecken. Mittlere absolute Abweichung zum DGM1 in Metern. Die Prüfung misst den Verlust durch die Modellierung. Die Quellen selbst haben ebenfalls Messfehler.

| Seite  | Höhenabfrage vorher | Höhenabfrage nachher | Nahnetz vorher | Nahnetz nachher |
| ------ | ------------------: | -------------------: | -------------: | --------------: |
| Links  |               0,312 |                0,133 |          0,307 |           0,133 |
| Rechts |               0,146 |                0,065 |          0,144 |           0,065 |

Die linke Seite schließt die [Wegterrasse](../../src/grafenberg/hillPaths.ts) ein. Ohne ihre Querneigung beträgt der mittlere absolute Netzfehler 10,0 cm.

Rechts zwischen 5.215 und 5.235 m, 12 bis 20 m neben der Linie, sinkt der mittlere Netzfehler von 32,5 auf 13,5 cm. Der Knoten (3908, −2412) lag 66 cm über dem Mittel der vier direkten Nachbarn. Im DGM1 und im neuen Netz sind es rund 8 cm. Das Plateau selbst liegt bei 5.220 m und 18 m Abstand laut DGM1 etwa 3 m über der Fahrbahn. Die größten Restfehler im gesamten Prüffeld liegen links bei 5.205,5 m und 13,5 m Abstand (−0,94 m), rechts bei 5.230 m und 16 m Abstand (+1,11 m). Das 2-m-Netz kann steile Kanten nur annähern.

Vor der Ergänzung der Wegterrasse sank an den neun linken Gehölzpositionen aus `wood.json` im Prüffeld die mittlere Abweichung des Bodens von 8,7 auf 2,0 cm. Kronenüberhang im DOM1 erlaubt keine genaue Bestimmung der Stammfüße. Standorte und Baumformen bleiben unverändert.
