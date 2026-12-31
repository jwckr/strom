# Grafenberger Bergrunde

22,04 km ab dem ARAG-Tower, 165 m Anstieg, rund 38 bis 125 m über NHN. Die Runde verbindet zwei längere Anstiege mit der Abfahrt durch den Aaper Wald. Sie führt über den Zoopark, Staufenplatz und die Rennbahn nach Gerresheim, über den Pillebach und die Bergische Landstraße nach Knittkuhl und am Segelfluggelände Wolfsaap vorbei zurück zum Mörsenbroicher Ei. Für die Orientierung gibt es [25 Abschnittsanfänge](index.ts) und eine [eigene Offlinekarte](../cartography/grafenberg.ts) im Düsseldorfer Koordinatensystem.

Die [städtische Tour D5](https://www.duesseldorf.de/fileadmin/Amt66/RADschlag/Home/Touren_D-2019/TourD_5-2019-low.pdf) und der [Streckenplan des Grand Départ 2017](https://www.duesseldorf.de/fileadmin/Amt13/grand_depart/pdf/Handzettel.pdf) waren Anregungen. Für Strom wurden die Wege einzeln in OpenStreetMap ausgewählt. Der Rundkurs weicht von beiden Vorlagen ab. Der Anstieg an der Fahneburgstraße nutzt die Richtung der damaligen Bergwertung. Die Zeitnahme in Strom endet am höchsten Punkt der eigenen Fahrlinie.

| Bergwertung          |   Beginn |    Kuppe | Höhengewinn | Höhe der Kuppe |
| -------------------- | -------: | -------: | ----------: | -------------: |
| Côte de Grafenberg   |  5,07 km |  6,57 km |      60,9 m | 102,8 m ü. NHN |
| Bergische Landstraße | 10,71 km | 13,33 km |      57,8 m | 125,5 m ü. NHN |

## Messung und Vereinfachung

- [276 gerichtete Wegstücke](../../tools/grafenberg/itinerary.py) bilden einen einfachen Ring. Das Vorzeichen bestimmt die Richtung. 51 Abschnitte verwenden nur einen Teil des Weges. Die Wegkette misst vor dem Glätten 22.603,62 m. Die Prüfung umfasst Einbahnstraßen, Fahrradfreigabe, Wegklassen, Oberflächenwechsel, Sperren, Verbindungen und Abbiegebeschränkungen im verwendeten Datenstand.
- Die Fahrbahn im Spiel ist durchgehend vier Meter breit. Schmale Verbindungen und enge Straßenquerungen sind zum Fahren mit Verfolgerkamera aufgeweitet. Ein seitlicher Versatz um 70 cm nach rechts, lokale Korrekturen nahe Hauswänden und eine umlaufende Glättung halten auch den Übergang von Runde zu Runde fahrbar. Der Bogen steht rund 38 m hinter der letzten Einmündung.
- Gegenüber der OSM-Achse liegen die 5.801 Stützpunkte im Mittel 0,93 m und zu 95 % höchstens 2,67 m seitlich versetzt. Die größte Abweichung beträgt 11,40 m bei km 4,49 an der Ernst-Poensgen-Allee. Der kleinste Kurvenradius beträgt 20,1 m bei km 9,21. Zum nächsten Gebäudering bleiben mindestens 4,36 m. Neun Wartehäuschen liegen näher als vier Meter an der Mittellinie. Sie werden bei der Platzierung gesondert behandelt.
- Der Höhenverlauf folgt dem DGM1. Für die Fahrt werden Messrauschen und kurze Rampen geglättet. An den Widerlagern der Brücken über die Innere Nördliche Düssel (km 1,34), die Nördliche Düssel (km 3,17) und den Pillebach (km 9,64) wird interpoliert. Die mittlere absolute Abweichung vom DGM1 einschließlich der Brücken beträgt 7 cm, das 95. Perzentil 23 cm und das Maximum 2,06 m auf der Pillebachbrücke. Die größte Steigung eines einzelnen Liniensegments ist 6,62 % bei km 5,33. Das größte Gefälle beträgt 6,97 % bei km 17,92.
- Die drei Belagsklassen umfassen 17,48 km befestigte Fahrbahn, 2,51 km Pflaster und 2,05 km verdichteten oder ungebundenen Weg. Fehlende Angaben zählen zur ersten Klasse. Befestigte, aber schadhafte Stellen wie am Grütersaaper Weg sind geglättet. Die Strecke dient dem Indoortraining. Zufahrtsrechte, Straßenverkehr und der aktuelle Wegezustand werden im Spiel nicht abgebildet.

[route.json](route.json) enthält zuerst einen absoluten Punkt und anschließend Differenzen in Millimetern in der Reihenfolge Ost, Süd, Höhe. Das Raster verwendet `x = (lon − 6,77) · 69700`, `z = (51,23 − lat) · 111250`, `y = NHN − 27,7 m`. Der erste Punkt ist am Ende nicht wiederholt. `Path` schließt die letzte Kante. Die Ziffern in `decks` und `surfaces` bezeichnen Stützpunkte nach der Glättung.

Vor engen Kurven wie auf der Abfahrt am Dachsbergweg bei km 18,50 bremst das virtuelle Rad wie am Haxterberg.
Die [Kurvengrenze](../world/cornerSpeed.ts) richtet sich nach dem Radius und gilt auch für die
Zielprognose und beim Fortsetzen einer Fahrt. Die Leistung der Rolle bleibt davon unberührt.

## Quellen

© [OpenStreetMap-Mitwirkende](https://www.openstreetmap.org/copyright), [Geofabrik Düsseldorf](https://download.geofabrik.de/europe/germany/nordrhein-westfalen/duesseldorf-regbez.html), Auszug vom 27.12.2026, 21:21:36 UTC. Die abgeleiteten Strecken-, Karten- und Ortsdaten stehen unter [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).

[Geobasis NRW, DGM1](https://www.opengeodata.nrw.de/produkte/geobasis/hm/dgm1_tiff/dgm1_tiff/), [DL-DE Zero 2.0](https://www.govdata.de/dl-de/zero-2-0). 81 GeoTIFFs in EPSG:25832 mit einem Meter Gitterweite, Ost 345 bis 353 und Nord 5676 bis 5684. Sechs Kacheln stammen von 2020 und 75 von 2022.

[Nachbau und Prüfsummen](../../tools/grafenberg/README.md) · [Landschaft und Stadt](../grafenberg/README.md)
