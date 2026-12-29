# Fahrer und Rennrad

Three.js erzeugt Geometrie, Stoff und Drucke im Speicher. Die eigenen Zeichen und Schriftzüge bestehen aus Vektorpfaden. Das Modell braucht weder DOM noch externe Dateien oder Webfonts.

## Fahrer

```ts
import { createRider, createJerseyPreview, DRINK_DURATION_S, type RiderStyle } from './rider'

const style: RiderStyle = {
  athlete: 'woman',
  jersey: '#ff4824',
  kit: 'rhein',
  bike: '#f5efdf',
  skin: '#bd7855',
  helmet: '#1c2028',
  build: 'regular',
  wheels: 'aero',
}
const rider = createRider(style)
scene.add(rider.root)
rider.update(dtSeconds, speedMps, cadenceRpm, effort)
```

Der Aufrufer platziert und dreht `root` in Metern. Die lokale Vorwärtsrichtung ist −Z, die Hochachse +Y. Der Ursprung liegt mittig zwischen den Reifenaufstandspunkten. Der Radstand beträgt 1,004 m. Für eine andere Person, andere Farben, Körperbau oder Felgen die Instanz mit `rider.dispose()` entfernen und neu anlegen.

Für `athlete: 'woman'` verwenden `createRider` und `createJerseyPreview` denselben taillierten Schnitt. `athlete: 'man'` und Profile ohne `athlete` verwenden den ursprünglichen Fahrer. Beide Varianten unterstützen `slim`, `regular` und `strong`, alle Hautfarben und alle Ausrüstungsoptionen. Der Trikotdruck ist für beide gleich. Wer fertige Vorschaubilder zwischenspeichert, sollte neben Entwurf und Farbe auch Person und Körperbau im Schlüssel berücksichtigen.

Die Fahrerin hat eine eigene Gesichtsform, Schulterbreite, Arm- und Beinkonturen sowie einen angepassten Hosenschnitt. Die Segmentlängen und Kontaktpunkte am Rad bleiben gleich. Die Mundmitte liegt bei beiden im lokalen Kopfkoordinatensystem ungefähr bei `(0, −0.068, −0.095)` m. Der Zopf sitzt unter dem Helmverschluss. Seine Spitze folgt der Schulter und schwingt mit der Trittbewegung leicht nach. Diese Bewegung nutzt die vorhandene Pose und braucht keinen eigenen Zeitschritt.

Die Laufräder integrieren die Fahrgeschwindigkeit. Kurbel und Schuhplatten folgen der Trittfrequenz, auch beim Rollen ohne Pedalbewegung. Die Zweigelenk-IK bestimmt Knie und Ellenbogen. Haut und Stoff sind in einer gebeugten Pose an dasselbe Skelett gebunden. Ein Hilfsknochen folgt der Winkelhalbierenden und erhält beim Beugen das Volumen um Kniescheibe und Ellenbogenspitze. Die beiden Wadenköpfe teilen sich einen weiteren Knochen, der die Muskelspannung abhängig vom Kniewinkel verändert. Die Belastung `effort` von 0 bis 1 steuert die Körperhaltung und das seitliche Wiegen. Für weiche Übergänge die Eingangswerte zeitlich glätten.

## Gemeinsame Fahrt

[Der Renderer](../world/renderer.ts) liest `Motion.companion` nur in der Live-Ansicht einschließlich Pause. Beide Distanzen laufen über die Rundennaht weiter. [Das Begleitrad](../world/companion.ts) folgt der vermessenen [Partnerspur](../world/partnerLane.ts) und blendet Figur, Schatten und Leuchten gemeinsam aus, wenn der Platz oder die Sicht von der geglätteten Kamera aus fehlt. Das Clubtrikot bleibt ohne persönlichen Aufdruck. Trittfrequenz, Freilauf und Haltung sind reine Animation aus Tempo, Tempoverlauf und Steigung. Bei Tempo null setzt die Figur den Fuß ab, auch wenn nur die Übertragung stockt und die Positionsvorhersage endet.

Erst innerhalb von 200 m Luftlinie berechnet ein Worker den Druck und bei Bedarf das Spurprofil. Der Hauptthread baut das Modell mit `startRider` in Teilen auf und zeichnet zunächst pro Bild ein unsichtbares Teil für Shader und Puffer. Dadurch erscheint das Rad beim ersten Kontakt mit etwas Verzögerung. Blockiert der Browser den Worker, entstehen Druck und Profil lokal und können die Fahrt kurz unterbrechen. Ab 132 m bleibt das Rad unsichtbar, bis 28 m sind alle Details aktiv. Die zusätzliche Nahansicht kostet einschließlich Sonnenschatten bis zu 73 Zeichenaufrufe und rund 196.000 Dreiecke, in der Dämmerung einen weiteren Aufruf für beide Leuchten. Nur das eigene Rad wirft einen Lichtkegel auf die Straße. Bei Stilwechsel, fehlender Position oder Schließen der Welt werden auch unfertige Modelle freigegeben.

## Kurven

Der sechste Parameter `curvature` in `update` ist die vorzeichenbehaftete Krümmung der Fahrspur pro Meter, in Rechtskurven negativ. [Die Kurvenberechnung](../world/cornering.ts) vergleicht zwei acht Meter lange Abschnitte vor und hinter dem Rad. Die Neigung folgt `atan(v² · curvature / 9,81)` und geht weich in die bei den Begegnungstests geprüfte Grenze von 0,23 rad über. Lenker, Gabel, Bremse, Vorderrad und Blick folgen der Kurve. Der Kopf gleicht einen Teil der Neigung aus. Im Stand bleibt das Modell aufrecht. Diese Animation verändert weder Leistung noch Distanz oder die Steuerung des Trainers.

[fork.ts](fork.ts) enthält die Lenkachse, die Gabel und die vordere Bremse. Die Achse liegt in der Mitte des Steuerrohrs, 73° zur Straße. Alles Gelenkte dreht starr um sie, höchstens 2,3° bei 25 m Radius. Rahmen und Lenkgruppe teilen sich je Material ein Mesh mit zwei Knochen. Das spart Zeichenaufrufe. Neue Teile am Lenker oder an der Gabel zwischen `follow(true, …)` und `follow(false, …)` bauen. Beide Hände liegen über `hold` auf den gedrehten Griffen. Auch die Trinkbewegung beginnt und endet dort.

Die Vorderradachse liegt 6 mm hinter der Lenkachse. Echte Gabeln haben rund 45 mm Vorlauf. Das bleibt so, weil Radstand und Rahmenform festliegen. Beim größten Winkel wandert der Aufstandspunkt dadurch gut 4 mm zur Seite. Der Lichtkegel und der Lichtpunkt der Frontleuchte lenken nicht mit, die Leuchte selbst bewegt sich um höchstens 7 mm.

## Kette und Ritzel

Kette, Ritzel und Schaltröllchen folgen der Kurbel, nie dem Laufrad. Beim Rollen ohne Treten und in der Pause stehen sie am Rad still, während sich die Nabe weiterdreht. Zieht der Fuß die freie Kurbel im Halt zurück, läuft auch die Kette rückwärts.

[drive.ts](drive.ts) bewegt dafür nur die Farben auf dem bestehenden Mesh. Die geprüften Abstände, der Schatten und die Zahl der Zeichenaufrufe bleiben gleich. Jeder Eckpunkt trägt seine Zugehörigkeit und seine Stelle auf der Kette in `driveMark`. Einzig die 64 erhabenen Glieder der langen Trums wandern um höchstens eine halbe Teilung mit.

| Teil | Je Kurbelumdrehung | Abweichung vom Wälzkreis |
| --- | --- | --- |
| Kette | 50 der 110 Glieder, 12,8 mm Teilung | unter 1 % |
| Ritzel | 7/3 Umdrehungen, drei Schaltgassen je Ritzel | 0,7 % |
| Schaltröllchen | 17/4 Umdrehungen, das obere gegenläufig | 2,1 % |

- Alle Muster wiederholen sich nach einer ganzen Kurbelumdrehung. Der Rückblick kennt nur den Winkel innerhalb einer Umdrehung. Neue Muster brauchen deshalb eine ganze Zahl von Wiederholungen je Umdrehung, sonst springen sie beim Überlauf.
- Die Rundung auf ganze Glieder steckt im kurzen Stück im Käfig zwischen den Röllchen. Dort sitzen die Glieder rund ein Viertel enger.
- Rückt ein Muster je Bild um mehr als seine halbe Teilung vor, scheint es rückwärts zu laufen. `clarity` blendet es vorher in seine mittlere Farbe über, ausgelegt auf 30 Bilder pro Sekunde. Einzelne Glieder verschwimmen so ab etwa 17 U/min. Dafür treten hellere Gruppen im Abstand von zehn Gliedern hervor. Sie und die Schaltgassen bleiben beim Treten sichtbar.
- Ein Standbild zeigt alle Glieder scharf. In `update` gilt `dtSeconds = 0` als Standbild, etwa in der pausierten Umkleide. Fahrt und Begleitrad übergeben `still = false`, weil auch zwei Bilder mit gleichem Zeitstempel `dt = 0` ergeben. Dort endet die Bewegung in der Pause mit der Trittfrequenz 0.
- Der Rückblick übergibt `seek` als letzten Wert `crankStep`: den Weg der Kurbel je Bild bei 60 Bildern pro Sekunde, im Standbild 0. `Playback` misst ihn über das zurückliegende Dreißigstel einer Sekunde auf dem Bildschirm, bei 4× also über 0,13 s der Fahrt. Trittfrequenz mal Abspielrate genügt nicht. Beim Einklicken, beim Zurückhaken und an Sekundengrenzen ändert sich das Tempo der Kurbel innerhalb eines Bildes. Bei 4× und üblicher Trittfrequenz verschwimmt die Kette dadurch ganz.
- In der Ferne mittelt der Shader die Streifen über die Pixelbreite. Dort bleibt ein ruhiges Grau.
- Die Übersetzung ist fest, die Kette liegt immer auf dem siebten Ritzel. Zum Tempo des Hinterrads passt die Drehzahl der Ritzel deshalb nicht genau.

## Trinken während der Fahrt

Der optionale fünfte Parameter `drinkPhase` gibt den Fortschritt einer einzelnen Trinkbewegung an. Der Aufrufer bestimmt Start und Pausen. Für die vorgesehene Dauer von 6,6 Sekunden zählt er die seit dem Auslösen vergangene Fahrzeit in Sekunden.

```ts
const drinkPhase = drinking ? Math.min(1, elapsedDrinkSeconds / DRINK_DURATION_S) : 0
rider.update(dtSeconds, speedMps, cadenceRpm, effort, drinkPhase)
```

Bei 0, bei 1 und ohne fünftes Argument gilt dieselbe normale Fahrhaltung. Die Pose lässt sich für Vorschauen direkt mit `dtSeconds = 0` ansteuern. Im Fahrbetrieb den Fortschritt kontinuierlich durchlaufen lassen. Ein Sprung auf 0 beendet die Bewegung sofort.

| Fortschritt | Bewegung |
| --- | --- |
| 0–0,157 | Die rechte Hand öffnet sich über dem Bremsgriff. Die rechte Schulter sinkt und die Finger schließen sich um den Flaschenhals. |
| 0,157–0,382 | Der Flaschenboden gleitet auf der Halterachse nach oben. Der Fahrer hebt die Flasche rechts an Knie und Lenker vorbei und richtet sich auf. |
| 0,382–0,602 | Das Mundstück folgt den Lippen durch drei Schlucke. |
| 0,602–1 | Der Fahrer kippt die Flasche zurück, setzt sie wieder ein und greift an den Lenker. |

Die Flasche am Unterrohr ist ein einzelnes Mesh im lokalen Bezugssystem des Rads. Beide Halter und die Reserveflasche bleiben am Rahmen. Die Steuerung in `drink.ts` verbindet die Halterachse über zwei Bézierkurven mit einem Punkt am bewegten Kopf. Die Finger bleiben beim Beugen des Handgelenks an der Flasche. Die Arm-IK löst die Ellenbogenposition für jede Pose neu. Zwei Formziele des Trikots verteilen die Drehung zwischen Hosenbund und Schultern. Während der einhändigen Fahrt nimmt das Wiegen im Sprint ab. Die linke Hand bleibt am Lenker, Kurbel und Laufräder laufen weiter.

## Anhalten und Losfahren

`grounded` ist ein optionaler Parameter von `update` und `seek`. Bei 0 oder ohne Angabe gilt die Fahrhaltung unverändert, und der Ablauf kostet nur wenige Vergleiche pro Bild. Bei 1 steht die Figur über dem Oberrohr. Der linke Fuß steht flach auf der Fahrbahn, der rechte bleibt eingeklickt und beide Hände bleiben an den Griffen. Das Rad lehnt sich um 0,055 rad zum Standbein.

```ts
rider.update(dt, speedMps, cadenceRpm, effort, drinkPhase, curvature, bank, grounded, metres, still)
rider.seek(at, speedMps, cadenceRpm, effort, curvature, bank, drinkPhase, grounded, behind, crankStep)
```

| Fortschritt | Bewegung |
| --- | --- |
| 0–0,17 | Die linke Ferse dreht nach außen, die Schuhplatte löst sich und hebt 14 mm vom Pedal ab. |
| 0,13–0,44 | Der Fuß geht seitlich am Pedal vorbei. |
| 0,22–0,80 | Die Hüfte kommt nach vorn aus dem Sattel. Der Fuß schwingt neben der Kurbel zum Boden. |
| ab 0,58 | Der rechte Fuß zieht die freie Kurbel bei Bedarf rückwärts in die Startstellung, bei unveränderten Laufrädern. |
| 0,80–1 | Der Ballen setzt auf, danach die Ferse. Das Gewicht geht auf das Standbein. |

Mit der Flasche in der Hand hält das Rad zur selben Zeit an, nur die Haltung ist anders. Der rechte Oberschenkel stünde beim Aufstehen im Weg der Flasche. Die Figur bleibt deshalb vorn auf dem Sattel, neigt das Rad um 0,18 rad und stützt sich auf die linke Fußspitze. Das rechte Knie bleibt innen, neben dem greifenden Unterarm. Sobald die Flasche im Halter sitzt (`besideBottle`), geht die Hüfte über das Oberrohr und die Ferse senkt sich. Die Schuhplatte bleibt dabei auf ihrer Stelle. Der Schuh dreht um sie, die Spitze wandert um höchstens 6 mm.

Beim Losfahren läuft der Fortschritt zurück. Bis 0,80 bleibt der Schuh auf seiner Stelle der Straße, die Ferse hebt sich und das Rad rollt nach vorn weg. Danach schwingt das Bein nach und klickt auf dem bewegten Pedal ein. [halt.ts](halt.ts) enthält den Ablauf ohne Three.js.

### Einbinden während der Fahrt

```ts
const halt = new LiveHalt()
// in jedem Bild
const speedMps = moving ? frame.speedMps : 0
halt.step(now, distanceM, speedMps, { ready, powerW, gradePercent, atRest })
rider.update(halt.seconds, speedMps, spin, effort, drinkPhase, bend, bank, halt.grounded, halt.metres, false)
```

- `LiveHalt.step` genau einmal pro Bild mit der Strecke aufrufen, die auch `root` bewegt. Es misst die echte Zeit und den echten Weg seit dem letzten Bild. Ein für die Kamera gekürztes `dt` oder Tempo mal Zeit lässt den Fuß bei Rucklern und beim Pausieren rutschen. Ohne `metres` rechnet `update` mit Tempo mal Zeit.
- `ready` gilt vor der ersten aktiven Sekunde und liefert sofort 1, solange das Rad steht.
- Ohne Messwert `powerW` weglassen. Steht das Rad während der Fahrt, bleibt dann der letzte Wert stehen. Ein Funkausfall allein löst kein Anhalten aus. Rollt das Rad ohne Messwert, geht ein bereits gelöster Fuß zurück aufs Pedal.
- In einer Pause Tempo 0 übergeben, `powerW` weglassen und `atRest: pausedAtRest({ moving, speedMps: frame.speedMps })` setzen. Stand das Rad beim Pausieren schon, kommt der Fuß noch ganz herunter. Rollte es noch, bleibt der letzte Wert stehen und kein Fuß geht zum Boden. Nach dem Neuladen oder aus einem Menü heraus steht die Figur bei `atRest` ab dem ersten Bild.
- 0 W allein genügen nicht zum Anhalten. Die Bewegung beginnt höchstens 1,2 Sekunden vor dem rechnerischen Stillstand im Freilauf, der Fuß berührt den Boden erst am stehenden Rad. Bergab ohne Leistung rollt das Rad weiter. Eine Trinkbewegung verzögert den Halt nicht.
- Die Rollreibung in `halt.ts` muss zu [physics.ts](../ride/physics.ts) passen.

### Gemeldete Trittfrequenz

Anzeige, Aufzeichnung und Export behalten den Messwert unverändert. Im Sattel folgt auch die Figur jeder gemeldeten Trittfrequenz, bei jeder Leistung und jedem Tempo. Erst bei `grounded > 0` begrenzt `update` sie:

| Zustand | Kurbel der Figur |
| --- | --- |
| `grounded = 0` | folgt der übergebenen Trittfrequenz |
| 0 bis 0,14 | geht stufenlos in die Begrenzung über, beim Losfahren umgekehrt |
| ab 0,14, Rad steht | dreht nicht vorwärts und geht ab 0,58 in die Startstellung |
| ab 0,14, Rad rollt | höchstens eine Umdrehung je 2,6 m Weg |

Vorwärts gedreht würde die Kurbel das stehende Hinterrad antreiben. 55 U/min bei 0 W sind auf der Rolle möglich, auf der Straße nicht. Die Begrenzung im Halt hängt deshalb nur am Tempo. Kommt wieder Leistung, rollt das Rad an und die Kurbel läuft mit.

### Geschätzte Trittfrequenz

Ohne gemeldete Kadenz schätzt [pedalSpeed](../training/cadence.ts) sie aus dem Rollentempo. Von Hand gedreht läuft die Rolle bei wenigen Watt schnell, das Rad auf der Straße aber kaum. `plausibleCadence` begrenzt die Schätzung deshalb bis 25 W auf eine Umdrehung je 2,6 m Weg und blendet die Grenze bis 75 W weich aus. Fahrt und Rückblick benutzen dieselbe Funktion. Nur dort ist bekannt, ob ein Wert gemeldet oder geschätzt ist. Danach nicht noch einmal begrenzen.

### Einbinden im Rückblick

`seek` zeigt genau die übergebene Kurbelstellung und kennt keine Vorgeschichte. Für jeden aufgezeichneten Halt liefert `groundedAt(seconds, from, until)` den Fortschritt und `trailAt(seconds, from, until, metresAt)` den Rückstand des Fußes in Metern. `from` ist der Beginn des Anhaltens, `until` das Losfahren, `metresAt` die Strecke zu einem Zeitpunkt auf derselben Kurve, die auch `root` bewegt.

```ts
rider.seek(at, speedMps, cadenceRpm, effort, bend, bank, drinkPhase,
  groundedAt(seconds, from, until), trailAt(seconds, from, until, metresAt), crankStep)
```

Die Kurbelstellung in `at.phase` darf im Halt nicht aus der gemeldeten Trittfrequenz aufsummiert werden. Zwischen `from` und `until + HALT_OUT_S` vorab `turnCrank(phase, dt, cadenceRpm, speedMps, grounded)` in Schritten von 1/60 s verwenden und ab dort mit der erreichten Stellung weiterzählen. Ohne `behind` schleift der Fuß beim Losfahren im Rückblick.

## Bodenkontakt

Die Naben liegen 340 mm über der lokalen Kontaktfläche, bei `z = ±0,502 m`. Felgen, Speichen und Bremsscheiben rotieren. Die profillose Karkasse hat eine leicht abgeflachte Aufstandsfläche und bleibt relativ zur Gabel ausgerichtet. Damit bleibt der tiefste Punkt auch zwischen zwei Speichenstellungen bei `y = 0`. Rotierende Beschriftungen gehören auf die Felge.

Den Ursprung direkt auf die Fahrbahn setzen. Ein zusätzlicher Höhenversatz am Elternobjekt erhöht den Abstand beider Räder zum Boden um denselben Betrag. Die Szene ist für die Ausrichtung zur Fahrbahn und den Kontaktschatten zuständig.

## Farben und Trikots

Farbangaben sind sRGB-Hexstrings wie `'#2a7f55'`. Die Entwürfe `solid` und `club` verwenden `jersey` als Grundfarbe. Die übrigen Entwürfe haben feste Paletten. Die Ausrüstung ist bei jedem Entwurf frei kombinierbar.

| `kit` | Entwurf |
| --- | --- |
| `solid` oder weggelassen | Frei gewählte Grundfarbe mit heller oder dunkler Schrift |
| `rhein` | Rot und Elfenbein, 1288 als Jahr der Stadterhebung, Düsseldorf und eine Schrägseilbrücke über den Rückentaschen |
| `leader` | Siegergelb mit goldenen Linien, schwarzem Ärmelband und Lorbeer |
| `tide` | Nachtblau mit aquamarinfarbenen Strömungslinien |
| `alpine` | Creme und Rostrot mit Retrostreifen, Schreibschrift und Bergsilhouette |
| `violet` | Flieder bis Tiefviolett mit Höhenlinien |
| `club` | Frei wählbare Grund- und Akzentfarbe, fließende Bögen über den Taschen und optionaler Rückendruck |

### Clubtrikot

```ts
import { callSign, raceNumber } from './rider/club'

const club: RiderStyle = {
  ...style,
  kit: 'club',
  clubColor: '#10393d',
  trimColor: '#ffb676',
  callsign: callSign('M.Ö.'),
  raceNumber: raceNumber('007'),
}
```

`clubColor` hält die Grundfarbe des Clubtrikots getrennt vom einfarbigen Trikot. Ohne diesen Eintrag verwendet die Grafik `jersey`. `trimColor` färbt unter anderem Kragenkante, Ärmelband und Taschenmotiv. Ohne gültigen Akzent wählt der Druck für eine dunkle Grundfarbe Mint und für eine helle Grundfarbe Petrol. Der Schriftkontrast richtet sich nach der Helligkeit des Grundstoffs. Bei mittleren Tönen hellt sich der Stoff hinter der Schrift sanft auf oder dunkelt ab.

Beim ersten Öffnen schlägt [die Umkleide](../ui/fitting.ts) als Startmotiv „Rhein“ und „759“ vor. Eine leere Eingabe entfernt den jeweiligen Druck. Die Ausrüstung bleibt im lokalen Profil. Die Aufzeichnung und ihre Messdatenexporte enthalten keinen Trikotnamen. Der Rückblick verwendet die aktuelle Ausrüstung.

Die reinen Funktionen in [club.ts](club.ts) nehmen `unknown` an. Für fehlende Werte und andere Typen als Strings liefern sie `''`. `callSign` lässt maximal zwölf Zeichen aus A–Z, Ä, Ö, Ü, 0–9, Punkt, Bindestrich und Leerzeichen zu. Es setzt Großbuchstaben, schreibt ß und ẞ als SS und fasst Leerzeichen vor der Längenbegrenzung zusammen. `raceNumber` behält die ersten vier Ziffern als String samt führender Nullen. Der Druck normalisiert beide Felder auch beim direkten Aufruf. Ohne Kürzel und Nummer stehen das Wellenzeichen und die Wortmarke über den drei Rückentaschen.

Die Netzeinsätze werden an den Schulterblättern breiter. Die Mitte bleibt für den Druck dicht gewebt. Der Saum schlägt an der Hüfte weiter nach innen um und liegt so auch in der gebeugten Fahrhaltung über der Hose. Ein Raster aus 4 × 4 Teilpunkten pro Texel glättet die Konturen zeilenweise im bestehenden Atlas. Der Schnitt benötigt keine zusätzlichen Meshes oder Texturen.

### Ausrüstung

| Optionale Farbe | Teil | Ohne Angabe |
| --- | --- | --- |
| `bib` | Hose, Einsätze und Beinabschlüsse | Anthrazit `#292d39` mit dunkleren Einsätzen |
| `socks` | Socken | Wollweiß `#f2f1e9` |
| `shoes` | Oberschuh | Wollweiß `#f2f1e9` |
| `gloves` | Handschuhe und Polster | Graphit `#20232e` mit dunklen Polstern |
| `tape` | Lenkerband und Wicklungen | Graphit `#23252b` |
| `bottle` | Beide Flaschenkörper | Helles `#e7e6df` am Unterrohr und dunkles `#505560` am Sitzrohr |

## Shopvorschau

`createJerseyPreview(style: RiderStyle)` liefert `{ root: THREE.Group, dispose(): void }`. Das Trikot steht zentriert im Ursprung, mit Rücken zur Kamera auf +Z und Kragen nach +Y. Die Vorschau enthält nur das Kleidungsstück. Sie nutzt dieselben Schnittteile, Taschen und Drucke wie der Fahrer. Die Ärmel fallen entspannt nach außen. Es ist kein Animationsschritt nötig.

```ts
const card = createJerseyPreview({ ...style, kit: 'tide' })
cardScene.add(card.root)
const aspect = width / height
const halfHeight = Math.max(0.30, 0.39 / aspect)
const halfWidth = halfHeight * aspect
const camera = new THREE.OrthographicCamera(-halfWidth, halfWidth, halfHeight, -halfHeight, 0.01, 4)
camera.position.z = 1
renderer.render(cardScene, camera)
card.dispose()
```

Die Szene stellt Licht und Renderer bereit. Für transparente Karten `alpha: true`, `renderer.setClearColor(0, 0)` und einen leeren Szenenhintergrund verwenden. Die Höhe beträgt rund 0,53 m, die Breite je nach Statur rund 0,59 bis 0,72 m. Für statische Karten genügt ein Rendern pro Variante und Größe. Bei mehreren Karten möglichst einen gemeinsamen Renderer verwenden.

## Ressourcen und Tests

| Modell | Dreiecke mit `club` | Dreiecke mit anderen Trikots | Drawcalls |
| --- | ---: | ---: | ---: |
| Fahrer mit Aero-Laufrädern | 93.036 | 92.980 | 35 |
| Fahrer mit klassischen Laufrädern | 93.276 | 93.220 | 35 |
| Fahrerin mit Aero-Laufrädern | 99.132 | 99.076 | 36 |
| Fahrerin mit klassischen Laufrädern | 99.372 | 99.316 | 36 |
| Trikot allein | 9.942 | 9.886 | 1 |

Die Zahlen gelten für eine sichtbare Figur ohne Umgebung. Ein kompletter zusätzlicher Schattenpass verdoppelt sie. Die Geometriepuffer belegen inklusive Hand- und Trikotformzielen weniger als 4 MiB. Drei prozedurale Texturen für Haut, Gestrick und Carbongewebe verwenden je 128 × 128 Pixel und zusammen rund 256 KiB inklusive Mipmaps. Sie steuern Farbe und Rauheit und bleiben auf der bewegten Oberfläche verankert. Die Fahrerin nutzt zusätzlich eine prozedurale Textur mit 128 × 32 Pixeln für Farbe und Relief der Haarsträhnen.

Empfohlen sind Hemisphärenlicht, gerichtetes Licht mit Schatten, eine Umgebung für Reflexionen und ACES-Tonemapping. Stoff nutzt Glanz an flachen Blickwinkeln, Rahmen und Helm einen Klarlack über der Grundfarbe. Für WebGL erweitert `finishes.ts` die Three.js-Materialien mit `onBeforeCompile`. Die Haut erhält einen wärmeren Halbschatten, die Brille spiegelt den Horizont. Ohne Umgebungstextur nähert der Lack die Himmelsreflexion über den Reflexionswinkel an. Nach Three.js-Upgrades die Shader mit und ohne Umgebung in Chrome prüfen.

Ein UV-Atlas mit 2.048 × 1.024 Pixeln enthält Vorderteil, Rücken und beide Ärmel. Eine wiederholte Normalentextur mit 64 × 64 Pixeln bildet die Maschen ab. Beide nutzen Mipmaps und belegen zusammen rund 10,7 MiB pro Entwurf und WebGL-Kontext. Gleichzeitig aktive Instanzen mit demselben Entwurf teilen sich die Texturen. Bei `solid` zählt die gewählte Farbe zum Entwurf, bei `club` beide aufgelösten Farben sowie das normalisierte Kürzel und die Nummer. Diese Werte auch beim Zwischenspeichern von Vorschaubildern berücksichtigen. Jedes Modell nach Gebrauch mit `dispose()` entfernen. Die letzte Instanz entfernt den Eintrag aus dem Cache und gibt beide Texturen frei.

`npx vitest run src/rider` prüft unter anderem die sieben Entwürfe und Ausrüstungsfarben, Zentrierung und Orientierung, Reifenkontakt, Pedal-, Lenker- und Ärmelkontakt, Bildratenunabhängigkeit und Ressourcenfreigabe. Für beide Felgensätze prüft der Test die tiefsten Reifenpunkte an 180 Kurbelstellungen je Umdrehung im Sitzen und im Sprint. Die Budgettests für den Fahrer zählen den Hauptdurchlauf und einen vollständigen Schattenpass.

`chainstay.test.ts` misst an den echten Netzen, dass sich Rahmen, Laufräder und Antrieb nicht durchdringen. Das Unterrohr läuft gerade vom Tretlager ins Steuerrohr und lässt dem Vorderreifen beider Radsätze in jeder Lenkstellung 7 bis 12 mm Luft. Seine Achse und der Abstand der Flasche stehen als `downTube` und `bottleOffset` in `bicycle.ts`. Wer sie ändert, muss auch den Weg der Flasche in `drink.ts` anpassen: Hand und Flasche gehen zwischen Unterrohr und Oberrohr nur mit wenigen Millimetern Spiel hindurch.

`drive.test.ts` prüft den Lauf von Kette, Ritzeln und Röllchen: Teilung und Übersetzungen, Freilauf, Pause, Halt, den Rückblick in beliebiger Reihenfolge, den Überlauf nach einer Kurbelumdrehung und das Ausblenden vor dem scheinbaren Rückwärtslauf. `../world/chainRest.test.ts` zeichnet Rückblick, Fahrt, Begleitrad und Umkleide über den echten Weg bis zu den Shaderwerten, bei allen Abspielraten mit 30 und 60 Bildern pro Sekunde. Die Farben selbst entstehen erst im Shader. Nach Änderungen daran eine Bildfolge in Chrome ansehen.

`fork.test.ts` misst an den bewegten Netzen, dass Gabel, Bremse und Vorderrad beider Radsätze in jeder Lenkstellung zusammenpassen: mindestens 7 mm Luft zum Reifen, Beläge höchstens 1 mm neben der Bremsscheibe und nur eine Befestigung an der linken Gabelscheide. Für beide Personen und alle Staturen prüft er die Hände auf den Griffen sowie den Platz für Schuhe und Knie.

`club.test.ts` prüft die Eingabegrenzen, die gedruckten Zeichen, die vier Kombinationen der beiden optionalen Felder, identische Grund- und Akzentfarben, die Linien an den Seitennähten und die Wiederverwendung des Atlas bei mehreren Anproben.

`halt.test.ts` misst für beide Personen und alle Staturen die Höhe der Schuhsohle, Beinlängen, Kniewinkel und Kontakte über den gesamten Übergang. Weitere Tests prüfen Bewegungssprünge bei 60 Bildern pro Sekunde, den Freilauf der Kurbel, 55 U/min bei 0 W im Stand, den Abstand des Schuhs zum Pedal, das Anfahren mit 60 bis 600 W ohne Schleifen, den Gleichlauf von Fahrt und Rückblick, den Halt mit der Flasche in der Hand samt Abstand zu Knie und Unterarm, den Fuß bei Bildern von 16 bis 250 ms und beim Pausieren sowie das Ausrollen mit der Fahrphysik auf ebener Strecke, bergauf und bergab.

`drink.test.ts` prüft die komplette Bewegung bei 60 Bildern pro Sekunde für alle drei Staturen. Die Tests messen unter anderem den Kontakt von Fingerspitzen und Mundstück, die Lage des Trikotbunds, die Bewegungsweite pro Bild sowie die Abstände zu Rahmen, Lenker und Knie. Für die Knieprüfung kombinieren sie 24 Kurbelstellungen mit 27 Phasen des Herausziehens und Anhebens.
