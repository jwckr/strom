# Lokale Karte Düsseldorf – Uerdingen

[`cartography(xMin, zMin, xMax, zMax, detail)`](./index.ts) liefert acht SVG-`d`-Strings in [Kursmetern](../course/README.md), Osten = +x, Süden = +z. Leere Ebenen ergeben `''`. Keine DOM-, Renderer- oder Netzabhängigkeiten.

| Ebene            | Inhalt                                                                         |
| ---------------- | ------------------------------------------------------------------------------ |
| `major`          | Autobahnen, Schnellstraßen und primäre Straßen                                 |
| `minor`          | Sekundäre und tertiäre Straßen                                                 |
| `local`          | Ortsstraßen, Fußgängerzonen und ausgewählte Zufahrten und Feldwege             |
| `rail`           | Bahn, Stadtbahn, Straßenbahn und benannte Hafenbahngleise                      |
| `urban`          | Wohn-, Gewerbe-, Industrie- und Handelsflächen                                 |
| `parks`, `woods` | Parks, Gärten, größere Wiesen und weitere Grünflächen bzw. Wald                |
| `water`          | Hafenbecken, Seen und kleinere Gewässer. Den Rhein aus den Kursufern ergänzen. |

Flächen in der Reihenfolge `urban`, `parks`, `woods`, `water` mit `fill-rule="evenodd"` zeichnen, Linien darüber mit `fill="none"`. Die Abfrage wählt Gruppen nach ihrem Begrenzungsrechteck aus. Pfade und Innenringe dürfen über den Rand reichen. Den Ausschnitt über SVG-Viewport oder Clip-Pfad begrenzen, bei gedrehter Karte alle vier Ecken abdecken.

Für die Minimap (1,6 km / 200 px) `'near'` und für die Übersicht `'overview'` verwenden. Bis 6 km Kantenlänge hat die Stadtübersicht bei 500 px eine ähnliche Auflösung wie die Minimap. Darüber werden stärker vereinfachte Pfade ohne Wohnstraßen und Anschlussrampen verwendet. Die Drehbrücke bleibt enthalten. Das Rechteck x [−14000, 5000], z [−17500, 3500] lässt Platz für die quadratische Fernübersicht. Volle Details konzentrieren sich auf den Rheinkorridor und die Stadtstrecken. Die Karte dient der Orientierung in der Simulation.

## Quelle und Neuerzeugung

[© OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Die abgeleitete Datenbank [map.json](./map.json) steht unter der [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Bei Veröffentlichung die Datenbank zugänglich machen und den OSM-Hinweis in der Kartenansicht sichtbar verlinken. Siehe [Attributionshinweise der OSMF](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines).

Quelle ist [BBBike Düsseldorf](https://download.bbbike.org/osm/bbbike/Duesseldorf/), `Duesseldorf.osm.pbf`, Replikationszeit 19.12.2026 00:00 UTC. SHA-256 des verwendeten Auszugs ist `57737f15798da8724ca755312c148f03a219d078012610ea0178dce03123cea2`. Der Download wird aktualisiert. Für identische Ergebnisse denselben Stand verwenden.

```sh
uv run --python 3.13 tools/cartography/generate.py ~/.cache/rheinkurs/d.osm.pbf
npx vitest run src/cartography
```

Der [Generator](../../tools/cartography/generate.py) enthält die Python-Abhängigkeiten. PyOsmium liest den PBF direkt mit dünn besetztem Knotenindex und setzt Multipolygone zusammen. Shapely verbindet Wege, vereinigt Flächen je Ebene und vereinfacht sie vor der Rundung auf ganze Meter. Beide Detailstufen teilen identische Pfade. `bounds` enthält je Gruppe die vier Koordinaten in der Reihenfolge der API. Der Export braucht weder Kursdateien noch GPS-Tracks.

## Berlin und die Havel

Die [Havelkarte](./berlin.ts) verwendet die gleiche Ebenenabfrage in einem [eigenen Koordinatensystem](../../tools/berlin/README.md). Sie ist eine abgeleitete Datenbank aus [OpenStreetMap](https://www.openstreetmap.org/copyright) unter [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Die [SVG-Pfade](./havel.json) liegen zusammen mit dem Generator im Repository. Inseln, Havel, Seitenarme und Seen werden als zusammenhängende Flächen mit ausgesparten Innenringen gezeichnet. Die gesonderte Flussfläche aus den Düsseldorfer Kursufern entfällt.

```sh
cache="$HOME/.cache/strom-review/berlin-data"
"$cache/env/bin/python" tools/cartography/generate.py "$cache/berlin-west.osm.pbf" --region havel
```

Die Wege werden nach Straßentyp sortiert, räumlich beschnitten, zusammengefügt und in zwei Maßstäben vereinfacht. Der Havel-Ausschnitt umfasst x [−7100, 5350] und z [−5350, 9250]. Laden und Caching erfolgen pro Stadt unabhängig voneinander. Die Herkunftsangabe bleibt auch während der Fahrt sichtbar.

## Paderborn, Almetal und Seen

Die [Karte](./paderborn.ts) verwendet den Maspernplatz als Ursprung. Straßen, Gewässer, Wald und Siedlungen stammen aus dem Detmolder OSM-Auszug. Die abgeleitete [Datenbank](./paderborn.json) steht unter der [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/), © [OpenStreetMap-Mitwirkende](https://www.openstreetmap.org/copyright). Beide Paderborner Strecken nutzen dieselbe Karte. Der [größere Ausschnitt für die Seentour](../paderborn-course/Seentour.md#nachbau) reicht vom Almetal bis zu den nördlichen Seen.

## Paderborn · Seentour

Die [Offlinekarte](paderborn.json) nutzt den [Geofabrik-Auszug vom 27.12.2026](../paderborn-course/Seentour.md) und die
[Ufer der 3D-Szene](../paderborn/lakes.json). © [OpenStreetMap-Mitwirkende](https://www.openstreetmap.org/copyright),
[ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Die Breite von Gewässern, die nur als
Linie kartiert sind, ist wie in der Szene angenähert. Der Kartengenerator ergänzt die offenen
Abschnitte vor dem Vereinigen der Wasserflächen. Die Uferdaten vor der Karte neu erzeugen.

Für Fischteiche, Lippesee und die Gräfte von Schloss Neuhaus gilt auch in der Übersicht eine feinere Vereinfachung.
Der Generator behält dort Wasserflächen ab 900 m² und Innenringe über 405 m².
Die [Tests](index.test.ts) prüfen beide Maßstäbe. Beim Sichtvergleich lagen Fahrlinie und
Ufer auf den 24 von der Runde berührten Kilometerkacheln der digitalen Orthophotos von
[Geobasis NRW](https://www.wms.nrw.de/geobasis/wms_nw_dop?SERVICE=WMS&REQUEST=GetCapabilities).
Die Prüfsummen der Aufnahmen stimmten beim Abruf am 31.12.2026 mit der Quellenliste der Runde überein.

## Düsseldorf · Grafenberg

Die [Offlinekarte](grafenberg.json) nutzt den [Geofabrik-Auszug vom 27.12.2026](../grafenberg-course/README.md) und die
[Ufer der 3D-Szene](../grafenberg/ponds.json). © [OpenStreetMap-Mitwirkende](https://www.openstreetmap.org/copyright),
[ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Die Breite von Gewässern, die nur als
Linie kartiert sind, ist wie in der Szene angenähert. Der Kartengenerator ergänzt die offenen
Abschnitte vor dem Vereinigen der Wasserflächen. Die Uferdaten vor der Karte neu erzeugen.

Für Zooteich und die beiden Düsselarme gilt auch in der Übersicht eine feinere Vereinfachung.
Der Generator behält dort Wasserflächen ab 900 m² und Innenringe über 405 m².
Die [Tests](index.test.ts) prüfen beide Maßstäbe. Beim Sichtvergleich lagen Fahrlinie und
Ufer auf den 22 von der Runde berührten Kilometerkacheln der digitalen Orthophotos von
[Geobasis NRW](https://www.wms.nrw.de/geobasis/wms_nw_dop?SERVICE=WMS&REQUEST=GetCapabilities).
Die Prüfsummen der Aufnahmen stimmten beim Abruf am 31.12.2026 mit der Quellenliste der Runde überein.
