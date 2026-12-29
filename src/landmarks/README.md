# Düsseldorfer Landmarken

`createLandmarks()` liefert eine Gruppe für die vorhandene Szene. Die Anwendung ruft
`update(x, z, timeSeconds)` mit der horizontalen Kameraposition und der verstrichenen
Simulationszeit in Sekunden auf. `dispose()` entfernt die Gruppe und gibt ihre
Geometrien und Materialien frei. `locations` enthält neun Bezugspunkte, darunter
je einen für jedes Haus am Neuen Zollhof. Bei Flächenausschlüssen bitte die
Ausdehnung berücksichtigen, besonders beim Landtag mit seinen gebogenen Flügeln.
Für die Platzierung benachbarter Gebäude lässt sich einmalig je Kind von
`root` eine `THREE.Box3` mit `setFromObject(mesh, true)` bestimmen.

Die folgenden Intervalle umfassen auch Dachüberstände. Sie sind auf volle
Meter nach außen gerundet und eignen sich für eine grobe Vorauswahl.

| Standort | X in m | Z in m |
| --- | ---: | ---: |
| Rheinturm | −600 bis −563 | 1322 bis 1359 |
| Landtag NRW | −513 bis −381 | 1206 bis 1322 |
| Stadttor | −635 bis −583 | 1560 bis 1666 |
| Neuer Zollhof 1 | −918 bis −871 | 1526 bis 1595 |
| Neuer Zollhof 2 | −867 bis −818 | 1517 bis 1563 |
| Neuer Zollhof 3 | −844 bis −771 | 1469 bis 1523 |
| Schlossturm | 68 bis 83 | 282 bis 298 |
| St. Lambertus | 80 bis 144 | 171 bis 225 |
| Tonhalle | 136 bis 219 | −279 bis −202 |

Die Anker folgen `x = (lon - 6.77) * 69700` und `z = (51.23 - lat) * 111250`.
Das Erdgeschoss liegt meist bei y = 6 m, die Fundamente reichen bis y = 0 m.
Der Eingang des Landtags sitzt auf der erhöhten Terrasse bei y = 9,40 m.
Der Mittelpunkt des Plenarsaals und der Abstand zu den gebogenen Büros sind
an den Platz zwischen Parlamentsufer und Rückweg zur Rheinkniebrücke angepasst.
`tools/clearance/passages.test.ts` prüft die vollständige Geometrie aller
Detailstufen gegen die beiden Wege, einschließlich Eingangsstützen und Vordach.
Der Lichtzeitpegel zeigt ab Simulationsbeginn 19:24:37 Uhr an. In den sechs
Gruppen leuchten die Einer und Zehner von Sekunden, Minuten und Stunden von
unten nach oben. Die weißen Uhrpunkte und die farbigen Markierungen teilen
sich einen Zeichenaufruf. Zusammen belegen alle Standorte bei voller
Detailstufe 85.146 Dreiecke und 55 Punkte in elf Zeichenaufrufen pro Hauptpass.

Uhrpunkte, farbige Markierungen und rote Turmfeuer hängen am selben Schalter
`setDusk` wie Fenster und Laternen. Bei Tag und Sonnenuntergang sind sie aus.
Die Uhr zählt unsichtbar weiter. Nach dem Wechsel zur Blauen Stunde blendet sie in
`FADE_IN_MS` auf, bei Tageslicht erlischt sie sofort. Das Aufblenden folgt der
echten Zeit, damit es auch in der pausierten Wiedergabe läuft. Die Spiegelwerte in
`reflectionLights` haben immer dieselbe Helligkeit. `reflectionRevision` meldet dem
Wasser jede Stufe. Beim ersten Bild und nach Sprüngen ab 20 m steht das Licht
sofort. Wer für ein Prüfbild am selben Ort nur das Licht wechselt, wartet
die Blende ab.

Pro Standort gibt es ein indiziertes Mesh mit entfernungsabhängigem
`drawRange`. Die Glashaut des Stadttor-Atriums und der Lichtzeitpegel sind
separat. Das Material ergänzt den Standardshader des Three.js-WebGLRenderers
(r188) um eine vereinfachte Spiegelung von Himmel und Horizont. Beleuchtung,
Tonemapping und Nebel kommen aus der Hauptszene. Bei Three-Updates sollten
die Shader-Anpassungen in Chrome gegengeprüft werden.

## Landtag aus dem Sattel

[landtag.ts](./landtag.ts) ist für die Nahansicht bei 1.040–1.100 m und
1.950–2.080 m gebaut. Es bleibt ein Mesh mit dem gemeinsamen Material, ohne
Texturdatei, zusätzlichen Zeichenaufruf oder Download.

| Abstand zum Anker | Dreiecke | vorher |
| --- | ---: | ---: |
| unter 175 m | 22.674 | 10.302 |
| 175 bis 400 m | 14.056 | 9.774 |
| 400 bis 1.520 m | 6.868 | 5.170 |

Attribute und Index belegen 1,98 MB (vorher 0,80 MB).

- **Stein:** Der Shader zeichnet Quader von 0,99 × 0,496 m im Läuferverband mit
  offenen Fugen, Lagerung und Farbwechseln. Fugenhöhen und Raster schließen an
  die Verkleidung in `am-strom/parliament.ts` an. `bond` in `geometry.ts` gilt
  für Shader und Geometrie. Feine Anteile blenden unterhalb der Pixelgröße aus.
  Die Platten der Rheinterrasse sind mit offenen Fugen modelliert.
- **Fenster:** Foyer und Erdgeschoss der Flügel haben Laibungen, Bronzerahmen,
  Pfosten und Kämpfer. Jede Scheibe steht bis zu einem halben Grad schräg,
  damit Spiegelungen an den Rahmen brechen. Die Reflexion ist synthetisch.
- **Tragwerk:** Die Pfeiler der Halle stehen radial und reichen in den Boden.
  Zwei davon ersetzen je ein Foyerfenster. Der Pfeiler über dem Haupteingang
  steht auf dem Vordach. Kragarme stützen die Obergeschosse.
- **Gründung:** Alle Wände beginnen bei lokal −6 m oder tiefer. Die drei
  Verbindungsbauten und die Hallenpfeiler endeten vorher auf Höhe 0 und standen
  stellenweise über dem Gelände.
- **Grundriss:** Die Projektion einschließlich Vordach und Auskragung ist
  unverändert. Unter der Auskragung liegt die Steinebene bei 60,05 statt 60,00 m
  Radius, damit sie 16 mm vor den glatten Wandfeldern aus `am-strom` steht.
- **Licht:** Das Gebäude wirft wie die übrigen Landmarken keinen Schatten in die
  Schattenkarte. Kontaktschatten sind in die Vertexfarben eingerechnet. In der
  Dämmerung leuchten Foyer, einzelne Büros und kleine Deckenlampen.

`landtag.test.ts` prüft Grundriss, Budget, Steinmaßstab, fünf Meter Freiraum,
Sichtlinien aller vier Kameras zum Fahrer, Gründung auf DGM1 und Ersatzgelände
sowie geschlossene Außenflächen. Für DGM1 `STROM_ASSETS` setzen.

Modellannahmen: Plattenmaß, Rahmenprofile, Geländer, Vordach, Scheibenneigung
und beleuchtete Räume sind nach Fotos geschätzt, nicht aufgemessen. Der
verschobene Standort und die vereinfachte Grundform bleiben erhalten.

## Maß- und Formreferenzen

Die Geometrien sind von Hand parametrisierte Annäherungen für Außenansichten.
Grundrisslage und Ausrichtung wurden mit Kartendaten von
[© OpenStreetMap-Mitwirkende, ODbL](https://www.openstreetmap.org/copyright)
abgeglichen. Die Standortwerte sind gerundet. Bei der Veröffentlichung die
Kartenattribution in der Anwendung berücksichtigen.

- [Rheinturm, Bauwerk und Plattformmaße](https://de.wikipedia.org/wiki/Rheinturm),
  [Betreiber](https://www.rheinturm.de/) und
  [Lichtzeitpegel](https://dus-illuminated.de/rheinturm/).
- [Architektur des Landtags NRW](https://www.landtag.nrw.de/home/besuch/haus-des-landtags/die-architektur.html)
  und [Luftansicht](https://de.wikipedia.org/wiki/Landtagsgeb%C3%A4ude_Nordrhein-Westfalen).
  [Landtag Intern 2023, S. 20–21](https://www.landtag.nrw.de/portal/WWW/dokumentenarchiv/Dokument?Id=ZLANIN23S1%7C20%7C21)
  belegt Cottaer Sandstein, nachgedunkelte Baubronze und Glas an der Fassade.
  Fotos zur Sichtprüfung von Verband, Lisenen und Rahmen, keine Bilddaten übernommen:
  [Platzseite 2016](https://commons.wikimedia.org/wiki/File:2016-07-07_Landtag_D%C3%BCsseldorf_01.jpg),
  [Rheinseite 2016](https://commons.wikimedia.org/wiki/File:2016-07-07_Landtag_D%C3%BCsseldorf_05.jpg),
  [Terrasse und Fensterrahmen 2016](https://commons.wikimedia.org/wiki/File:2016-07-07_Landtag_D%C3%BCsseldorf_23.jpg)
  und [Flügel 2021](https://commons.wikimedia.org/wiki/File:Landtag-Duesseldorf-2021.jpg).
- [Stadttor, Teilung der Geschosse](https://www.stadttor.de/gebaeude/aufteilung/)
  und [Höhe](https://www.visitduesseldorf.de/attraktionen/stadttor-f7e7cba8cf).
- [Neuer Zollhof, Höhenstaffel, Vorbaufenster und Materialfolge](https://www.baukunst-nrw.de/objekte/126-neuer-zollhof-am-medienhafen-gehry-bauten).
  Die Verformungen der einzelnen Fassaden sind künstlerisch angenähert.
- [Schlossturm, Geschosse und Doppelarkaden](https://www.baukunst-nrw.de/objekte/2029-schlossturm-duesseldorf).
- [St. Lambertus, Turmhelm](https://www.visitduesseldorf.de/attraktionen/basilika-st.-lambertus-kath.-8b18a5916f)
  und [Architektur](https://www.baukunst-nrw.de/index.php/objekte/2236-st-lambertus-duesseldorf).
- [Tonhalle, Baugeschichte](https://www.baukunst-nrw.de/objekte/1299-tonhalle-duesseldorf)
  und [Außenansichten](https://de.wikipedia.org/wiki/Tonhalle_D%C3%BCsseldorf).
