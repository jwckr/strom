# Fensterlicht zur Blauen Stunde

Die Instanzen von `loadTwin()`, `createLandmarks()` und `createCity()` haben
jeweils eine eigene Methode `setDusk(enabled: boolean): void`. Nach dem Aufbau
und bei jedem Lichtwechsel setzt die Szene `stage.setDusk?.(mode === 'dusk')`.
Der Standard ist `false`. Tag und Sonnenuntergang behalten die bisherigen
Farben. Auch eine erst später geladene Kachel liest denselben Schalter wie
das übrige Material der Stage. Am TWN1-Format und am Asset-Cache ändert sich nichts.

## Wo das Licht sitzt

- **Altstadt aus der Nähe.** In den 105 Relief-Fassaden leuchten 270 von 742
  Öffnungen. Die Auswahl entsteht einmal beim Bauen. Benachbarte Räume gehören
  zu Wohnungen, Büros oder Werkstätten. Helligkeit und Lichtfarbe stecken in
  den freien Foto-UVs der Scheiben und Laibungen. Die Lichtflächen enden an
  Fensterkreuzen, Vorhängen und Rollos. Unter den Markisen sitzen Pendelleuchten
  und Regale hinter der Scheibe. Die kleinsten Details blenden abhängig von der
  Pixelgröße aus.
- **Fotofassaden und Fernsicht.** Eine zweite UV-Projektion folgt den Wandkanten
  in Szenenmetern. So passen dieselben Fenster zu beiden Packungen des
  städtischen Fotoatlas. 266 beleuchtete Öffnungen auf 78 Relief-Wandstücken
  gehen in die Fernansicht über. Die vier beleuchteten Dachgauben bleiben am
  Nahmodell. Die Maske wird zwischen 305 und 355 m wirksam, das Relief blendet
  zwischen 340 und 400 m aus. Die ursprüngliche Fassade bleibt darunter erhalten.
  Auf weiteren 92 Wandstücken im Paket mit 204 Häusern liegen 554 Fenster und
  Eingänge. Ihre Lage und die Achsabstände stammen aus den entzerrten Fassadenfotos.
  Die Beschreibungen in [elevations.ts](../../src/twin/elevations.ts) enthalten
  die linke und rechte Wandkante als X/Z-Paar, die Fenstermitte von links und
  die Brüstungshöhe über dem Rhein. Verdeckte oder nicht eindeutig zuordenbare
  Flächen bleiben dunkel. Bei einem neuen Stadtmodell die Kanten erneut prüfen.
- **Landmarken.** Helligkeitsverläufe liegen im Nachkommateil des vorhandenen
  Materialattributs. Der Vertexshader trennt Oberflächenart und Licht wieder.
  Die beiden Ebenen des Rheinturmkorbs und das Foyer leuchten unterschiedlich.
  Der Lichtzeitpegel behält seinen eigenen Takt, seine Punkte und seine Farben.
  Er leuchtet nur zur Blauen Stunde und blendet beim Wechsel auf.
  Weitere Akzente liegen auf den Bögen des Schlossturms, an St. Lambertus,
  in den Foyers von Tonhalle und Landtag, im Stadttor und in den Fensterkästen
  der drei Zollhofhäuser.
- **Stadtkulisse.** Das vorhandene Farbmuster gruppiert Fenster benachbarter
  Büros oder Wohnungen. Der Kontrast sinkt mit der projizierten Fenstergröße.
  Der Effekt funktioniert auch ohne den optionalen Zwilling.

Die Belegung ist frei gestaltet und zeitlich stabil. Die Fenster beleuchten
keine anderen Objekte. Die Lichtstimmung von Himmel, Rhein und Straßenraum
steuert die Hauptszene.

## Kosten

Beide lokalen TWN1-Exporte ergeben dieselben Größen. Die Tabelle zählt die
Nutzdaten der GPU-Ressourcen einschließlich aller Mip-Stufen, ohne Treiber-Overhead.

| Bestandteil | Bytes |
| --- | ---: |
| Bisheriges TWN1 mit Relief und Fotoatlas | 95.563.452 |
| Zweites UV-Paar als zwei normalisierte Uint16 je Foto-Vertex | 330.696 |
| Gemeinsame R8-Maske mit 1024 × 1288 Texeln und Mip-Stufen | 1.758.505 |
| Gesamt | 97.652.653 |

Der Aufbau prüft das Limit von 100.000.000 Bytes vor der Zuweisung. Fehlt
Platz, entfällt die Fernmaske. Die CPU gibt die Pixel nach dem Hochladen oder
bei vorzeitigem Abbau frei. Nach Kontextverlust wird die Szene wie beim
Fotoatlas neu aufgebaut.

Die zehn TWN1-Meshes bleiben erhalten. Es gibt keine zusätzlichen Zeichenaufrufe,
Dreiecke, Lichtquellen, Schattenkarten oder Bildschirmpässe. Das Fotomaterial
liest bei Dämmerung pro Fragment einmal die gefilterte Maske. Nahmodell,
Landmarken und Stadtkulisse brauchen keine weiteren Texturen. Ein Wechsel setzt
nur eine Uniform pro Stage. Es gibt keine zusätzliche Arbeit im Update pro Bild.

## Prüfen

Die synthetischen Tests kommen ohne Cache aus. Mit `STROM_TWIN_TEST` prüft
Vitest zusätzlich die sechs Fotokacheln, jede eingemessene Fenstermitte und
das Speicherbudget einschließlich der Maske.

```sh
npm run typecheck
for pack in facades twin; do
  STROM_TWIN_TEST="$HOME/.cache/strom-assets/$pack/ufer.bin" \
    npx vitest run --maxWorkers=1 tools/fensterlicht tools/twin tools/city src/twin src/landmarks
done
```

Kontrollansichten in Szenenmetern bei 850 × 500 Pixeln, vertikaler Bildwinkel
in Grad. Die separate Prüfung unter Linux nutzte Chrome mit SwiftShader, den
HDR-Tagesfilm, einen vereinfachten Himmel und für die Dämmerung Belichtung
1,14. Vier Tagesbilder und zwei Sonnenuntergänge waren gegenüber dem Stand
vor dem Umbau bytegleich. Die Ansicht am Burgplatz blieb auch beim Wechsel
Tag → Blaue Stunde → Tag unverändert. Eine weitere Sichtprüfung lief im Eco-Modus.
Das sind Funktionsprüfungen, keine Bildratenmessung auf Metal.

| Blick | Kamera X/Y/Z | Ziel X/Y/Z | Winkel |
| --- | --- | --- | ---: |
| Gastronomie | 24 / 9,7 / 492 | 37 / 13,2 / 522 | 43 |
| Burgplatz | 43 / 9,5 / 340 | 79 / 17 / 383 | 42 |
| Schlossturm | −155 / 11 / 245 | 100 / 20 / 311 | 22 |
| Gegenüberliegendes Ufer | −513 / 12 / 370 | 31 / 22 / 512 | 9 |
| Mannesmannufer | −322 / 14 / 945 | −131 / 38 / 1037 | 30 |
| Turmkorb | −380 / 20 / 1090 | −581,8 / 178 / 1340,4 | 11 |

## Quellen

Alle Maße sind aus dem Projektbestand abgeleitet. Grundlage der Fotofassaden
ist das [3D-Stadtmodell Düsseldorf](https://www.duesseldorf.de/vermessung/service-infos-und-fachkunden/3d-stadtmodell),
Layer „Gebäude LoD2 texturiert“, Landeshauptstadt Düsseldorf, Vermessungs- und
Katasteramt, bearbeitet, [DL-DE Zero 2.0](https://www.duesseldorf.de/vermessung/3d-impressum).
Zur Auswahl und Verarbeitung siehe [Uferfassaden](../twin/README.md).
Die [Stadtkulisse](../city/README.md) nutzt das 3D-Gebäudemodell LoD2 von
Geobasis NRW, bearbeitet, DL-DE Zero 2.0. Die [Landmarken](../../src/landmarks/README.md)
sind die vorhandenen, im Projekt modellierten Bauwerke. Die Lichtgestaltung
kommt ohne zusätzliche externe Bilder, Modelle oder Netzwerkzugriffe aus.
