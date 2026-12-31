# Düsseldorf östlich der Bahn

Alle Schritte laufen offline nach dem ersten Download. Die Eingaben bleiben außerhalb des Projekts. Ein abweichender Hash bricht den Download ab. Bei einem neuen Datenstand sind Strecke, Sichtachsen, Standorte und Freiräume erneut zu prüfen. Für eine andere Ausgabe des Stadtmodells ist ein neuer Cache nötig.

## Reihenfolge

Ab der Projektwurzel mit `curl` und `uv`. Die Python-Abhängigkeiten stehen jeweils im Skript. `--twin` ist nur für den Export der fotografischen Fassaden nötig. Die unveränderten Quellen dürfen nach dem ersten Durchlauf schreibgeschützt sein.

```sh
cache="$HOME/.cache/strom-grafenberg"
uv run tools/grafenberg/prepare.py "$cache" --twin
uv run tools/grafenberg/generate.py "$cache" --check
uv run tools/grafenberg/check.py "$cache"
uv run tools/cartography/generate.py "$cache/stadt-261227.osm.pbf" --region grafenberg
uv run tools/grafenberg/landscape.py "$cache" --check
uv run tools/grafenberg/streets.py "$cache" --check
uv run tools/grafenberg/fahneburg.py "$cache" --check
uv run tools/grafenberg/fronts.py "$cache"
uv run tools/grafenberg/entrances.py "$cache"
```

Die [drei Absätze an den Hangwegen](../../src/grafenberg/README.md#gehweg-an-der-b7-und-wilhelm-unger-straße) lassen sich aus dem unveränderten Höhenraster und zwei DGM1-Kacheln nachrechnen. Der [Export](terraces.test.ts) blendet dabei die berechneten Höhen aus. [Die Anpassung](terraces.py) prüft zuerst die beiden Quelldateien gegen die Prüfsummenliste. Beide Schritte schreiben nur neue Dateien.

```sh
mkdir -p .cache
run=$(mktemp -d .cache/terrassen.XXXXXXXX)
STROM_TERRACES_OUT="$run/grid.json" npx vitest run tools/grafenberg/terraces.test.ts
uv run tools/grafenberg/terraces.py "$cache" "$run/grid.json" "$run/result.json"
npx prettier --stdin-filepath src/grafenberg/terraces.json < "$run/result.json" > "$run/formatted.json"
cmp "$run/formatted.json" src/grafenberg/terraces.json
```

`generate.py` und `landscape.py` schreiben ohne `--check` die eingebundenen JSON-Dateien neu. Die Kartenkonturen lassen sich auch mit `--output` in eine separate Datei schreiben. Nach einer Änderung der Linie zuerst die Abschnittsanfänge, Brücken und Bergwertungen abgleichen, dann die Ortsdaten und die Tabellen für Tor und Publikum neu erzeugen.

- [prepare.py](prepare.py) prüft [178 Dateien](sources.sha256). Aus dem OSM-Extrakt werden vollständige Wege, zugehörige Knoten, Multipolygone und Abbiegebeschränkungen in ein lokales PBF übernommen. Maximal zwei Downloads laufen gleichzeitig.
- [generate.py](generate.py) folgt [itinerary.py](itinerary.py). Bei geteilten Wegen bezeichnen die beiden Knoten Anfang und Ende in Fahrtrichtung. [check.py](check.py) vergleicht den gerundeten Ring mit den vollständigen Quelldaten, prüft unabhängige Streckenabschnitte auf zu geringe Abstände und misst die Entfernung zu Gebäuden.
- [landscape.py](landscape.py) liest die fertige Fahrlinie. Gelände, Ufer, Bäume, Nebenstraßen, Leuchten und die einfache Stadt liegen gemeinsam mit der App vor. Die ausführliche Beschreibung der [Fahrstrecke](../../src/grafenberg-course/README.md) und der [Szenerie](../../src/grafenberg/README.md) enthält Messwerte und Grenzen.
- [streets.py](streets.py) erzeugt aus demselben Cache und dem Ergebnis von `landscape.py` die [Straßendaten](../../src/grafenberg/streets.json). Ohne `--check` wird nur diese Datei geschrieben. Nach einer Änderung der Fahrlinie oder der Reihenfolge von `sites.streets` erneut ausführen und die Abstände prüfen. Die Indizes der Nebenstraßen beziehen sich auf die quantisierten Stützpunkte in `sites.json`. Die Tabelle enthält keine Adressen.
- [fahneburg.py](Fahneburg.md) prüft das feinere Höhenprofil der beidseitigen Böschungen mit dem DGM1.
- [entrances.py](entrances.py) trennt kartierte Eingänge von geschätzten Wohnhauszugängen. Das Skript liest auch den unveränderten Geofabrik-Auszug, da im kleinen Stadtausschnitt einzelne Ladenpunkte fehlen. Die [Auswahl](../../src/grafenberg/entrances.json) enthält lokale Koordinaten in Dezimetern und die Richtung der Außennormalen in Grad von Ost nach Süd. [Kriterien und Prüfung](../../src/grafenberg/README.md#eingänge-der-wohnhäuser).
- [fronts.py](fronts.py) nutzt den [TWN1-Exporter](../twin/README.md). Der zusätzliche [Prüfsummensatz](twin.sha256) enthält 18 Indexdateien und 118 GLB-Kacheln einschließlich der Messstellen an den markanten Gebäuden. Für die straßennahen Fassaden werden 112 Kacheln ausgewertet. Das Skript ersetzt ausschließlich eindeutig zugeordnete Grundrisse. Es exportiert keine Adressen, Fotos als Einzeldateien oder sonstigen Sachattribute.

## Datengrundlage

Die Auszüge vom 27.12.2026 von [Geofabrik](https://download.geofabrik.de/europe/germany/nordrhein-westfalen/duesseldorf-regbez.html) beruhen auf © [OpenStreetMap-Mitwirkende](https://www.openstreetmap.org/copyright), ODbL 1.0. Der Berechnungsstand des Geofabrik-Auszugs steht in [der Streckenbeschreibung](../../src/grafenberg-course/README.md).

[Geobasis NRW](https://www.opengeodata.nrw.de/produkte/geobasis/) liefert DGM1, DOM1 und [digitale Orthophotos](https://www.wms.nrw.de/geobasis/wms_nw_dop?SERVICE=WMS&REQUEST=GetCapabilities) unter [DL-DE Zero 2.0](https://www.govdata.de/dl-de/zero-2-0). DGM1 von 2020 und 2022, DOM1 von 2022. Die RGB-Aufnahmen der 48 Kilometerquadrate stammen vom 7. April (36 Kacheln) und 20. Juni 2025 (12 Kacheln). Das Datum im Dateinamen bezeichnet den Bildflug. Der laufend aktualisierte WMS liefert nur den jeweils aktuellen Stand. Die gespeicherten Prüfsummen erkennen einen Wechsel.

Die [texturierten LoD2-Gebäude der Stadt Düsseldorf](https://duesseldorf.virtualcitymap.de/public/datasource-data/31cdc36b-6110-42c5-98c3-150940c98b7a/tileset.json) stammen aus dem vom [Vermessungs- und Katasteramt](https://www.duesseldorf.de/vermessung/3d-impressum) veröffentlichten Layer, Version `307309404745`, Abruf 28.12.2026. Gebäude und Luftbilder aus Düsseldorf in 3D, Landeshauptstadt Düsseldorf, Vermessungs- und Katasteramt, bearbeitet, DL-DE Zero 2.0.

Die optionale Datei `public/grafenberg/ufer.bin` bleibt außerhalb von Git. Der Name folgt dem Düsseldorfer TWN1-Lader. Die lokale Ausgabe hat 8.630.148 Bytes und SHA-256 `19d4cc9f51b145911f0f163a935adca9392a1e20bfd98884e9bb2af9142a0e9d`. Die WebP-Kodierung kann je nach verwendeter libwebp-Version abweichen. Datei vor dem Start des Entwicklungsservers bzw. vor dem Build ablegen. Das bestehende Datenpaket behält seine eigenen Prüfsummen.

## Straßenraum nachbauen

`sections` enthält Änderungen am ganzzahligen Streckenmeter. Links und rechts beziehen sich auf die Fahrt, auch bei rückwärts verwendeten OSM-Wegen. Nach dem Meter stehen die beiden Fahrbahnhälften in Dezimetern, die beiden Gehwegbreiten und die Markierung (0 keine, 1 Leitlinie, 2 Radstreifen). An Einmündungen und über Gleisen steht −1 anstelle der Gehwegbreite. Für die Einmündungen schneidet das Programm auf jeder Seite eine Messlinie 90 cm außerhalb der Fahrbahn mit den gepufferten Nebenstraßen. Wo der Gehweg einer Gleisachse näher als 95 cm kommt, entfällt der Hochbord einschließlich eines Meters Zuschlag an beiden Enden für die 1,75 m langen Straßenstücke. Die Fahrbahnbreite wird über vier Meter geglättet. Die 3D-Streckenmeter berücksichtigen die Steigung.

`widths` ergänzt die Nebenstraße am jeweiligen Index um Breite in Dezimetern und Zahl der darzustellenden Einbahnspuren. `links` enthält zusätzlich die Punkte kurzer Verbindungen und Abbiegespuren. `rails` speichert die Gleisachsen. Alle Grundrisse und Punkte sind Ost/Süd in Dezimetern, Winkel in Radiant. `yards` verwendet Anfang, Ende, Seite und Tiefe ab der Linie in Metern sowie die Grünkennung. `plots` unterscheidet Parkplätze, Inseln, Grün und Fußgängerflächen. In `furniture` kennzeichnen 0 bis 4 Poller, Papierkorb, Briefkasten, Radständer und Ampel.

Das Programm prüft vor der Belegung ein Rechteck von 5,10 × 2,36 m pro Auto, auch gegen die vollständigen Fußwege, Bäume, Gebäude, Gleise, Straßenmöbel und bereits belegte Plätze. Zusätzliche Fußgänger erhalten ausschließlich freie Teilstücke der kartierten Wege. Die [Tests](../../src/grafenberg/streetLife.test.ts) prüfen die gerundeten Fahrzeuglagen, Querschnitte und die im Abstand von sechs Metern eingeschalteten Detailstufen. Für Korridor und Kamera erfasst die statische Prüfung vor dem ersten Update alle Fahrzeuge auf einmal. Nach dem Nachbau auch die [Zieltabellen](../../src/world/finishLine/README.md) für beide Gebäudemodelle neu vermessen.
