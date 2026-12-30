# Trainingsphasen und Pulszone über die Wattvorgabe

Reine Zustandsmaschine für ein Workout aus optionalem Warm-up, Hauptteil und optionalem
Cooldown. Sie bekommt Messwerte und Zeit, entscheidet über **angeforderte** Watt und führt
Buch. Sie spricht mit keinem Gerät, liest keine Uhr, speichert nichts und kennt weder
Fahrphysik noch Trittfrequenz. Alle Wattziele und Pulsgrenzen kommen von der fahrenden
Person. Das Modul schlägt keine vor.

## API

| Funktion                                | Aufgabe                                                                             |
| --------------------------------------- | ----------------------------------------------------------------------------------- |
| `planProblems(plan)`                    | Leere Liste oder `{ phase, field }` je unbrauchbarem Feld, für Formulare            |
| `createWorkout(plan, activeSeconds)`    | Neuer Zustand ab der übergebenen Aktivzeit. Unbrauchbarer Plan: `RangeError`        |
| `dispatch(state, event)`                | Liefert `{ state, refused? }`. Bei `refused` ist `state` unverändert derselbe       |
| `view(state)`                           | Momentaufnahme für die Oberfläche                                                   |
| `state.sections`                        | Gefahrene Abschnitte mit `from` und `to` in Aktivsekunden, der letzte läuft         |
| `state.requests`                        | Die letzten 200 Anforderungen mit Nummer, Grund und den Messwerten in diesem Moment |
| `storeWorkout(state)`                   | Begrenztes JSON für das Journal, verändert den Zustand nicht                        |
| `decodeWorkout(value)`                  | Prüft beliebige Daten: `{ ok: true, workout }` oder `{ ok: false, problem }`        |
| `restoreWorkout(stored, activeSeconds)` | Prüft und setzt fort, immer ausgeschaltet: `{ ok: true, state }` oder mit `problem` |

```ts
import { createWorkout, dispatch, planProblems, slowPacing, type Plan } from '../workout'

// Alle Zahlen sind Eingaben der fahrenden Person.
const plan: Plan = {
  warmup: { goal: { kind: 'power', watts: warmupWatts }, seconds: 600 },
  main: { goal: { kind: 'pulse', min, max, startWatts, pacing: slowPacing } }, // offen
  cooldown: { goal: { kind: 'power', watts: cooldownWatts }, seconds: 300 },
}
if (!planProblems(plan).length) state = createWorkout(plan, ride.frame.seconds)
```

Weitere Ziele: `{ kind: 'free' }` fährt ohne Vorgabe, `{ kind: 'power', watts }` hält ein
Wattziel. Warm-up und Cooldown erlauben nur diese beiden. Ohne `seconds` endet eine Phase
ausschließlich von Hand (`view.endsManually`). **Ein offener Hauptteil braucht deshalb einen
sichtbaren Cooldown-Knopf.** Nach dem Plan folgt `free`, die Vorgabe ist dann aus.

### Befehle

| Ereignis                                                | Wirkung                                                                                      |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `engage` mit `at`, `atMs`, `acceptedMaxWatts`, `device` | Einschalten nach Bestätigung genau dieser Wattgrenze. Während des Betriebs: neue Grenze      |
| `limit` mit `acceptedMaxWatts`                          | Grenze im Betrieb senken, sofort und ohne neue Bestätigung, auch im Stillstand               |
| `disengage`                                             | Vorgabe aus, Phasen laufen weiter                                                            |
| `next`, `cooldown` mit `at`                             | Nächste Phase oder Cooldown jetzt. `cooldown.phase` ergänzt einen ungeplanten                |
| `change` mit `at` und `now`, `main`, `cooldown`         | Änderung ab jetzt. `now` ersetzt den Rest der laufenden Phase, `cooldown: null` entfernt ihn |
| `adjust` mit `at` und `by` (1 oder −1)                  | Festwatt-Hauptteil im Betrieb um genau 1 W korrigieren, ohne neuen Abschnitt                 |
| `shift` mit `at` und `by` (1 oder −1)                   | Geregelten Watt- oder Pulshauptteil um eine Laststufe ändern                                 |
| `change` mit `at` und `plan`                            | Nur im freien Fahren nach dem Plan: weiterer Plan ab jetzt, immer ausgeschaltet              |
| `free`                                                  | Plan verlassen, sofort ohne Vorgabe weiterfahren                                             |
| `answer` mit `seq` und `ok`                             | Antwort der Rolle auf genau diese Anforderung                                                |
| `ended`                                                 | Rolle oder Transport hat die Steuerung beendet, etwa mit „Stopp“ an der Rolle                |

**`at` ist `view.section` aus dem Moment, den die Person gesehen hat**, nicht der Wert beim Absenden.
Ist der Abschnitt inzwischen vorbei, wird der Befehl mit `outdated` abgelehnt. `limit`, `disengage` und
`free` brauchen kein `at`, weil sie nie erhöhen.

**Vor jedem Befehl einen aktuellen `tick` senden**, denn Änderungen beginnen beim letzten Tick.
Höhere Watt entstehen nur in einem `tick` oder direkt in `engage`. Abschalten, Senken der Grenze und
`adjust` mit −1 wirken sofort im Befehl.

**Einzelne Watt mit `adjust`.** Der laufende Abschnitt behält Anfang, Dauer und Ende, nur sein Ziel ändert
sich. Cooldown, Wattgrenze und Freigabe bleiben. Die Zahl der Schritte ist nicht begrenzt.

- Gezählt wird ab `view.adjustable.watts`, dem Wunsch ohne verworfene oder unerreichbare Anteile. Auf grobem
  Raster bleibt die Anforderung darunter.
- Mehr wartet wie jede Erhöhung auf den nächsten `tick`, auf tretende Pedale und auf die offene Antwort.
- Weniger zählt gegen Schritte, die nur auf die Antwort der Rolle warten: `+++−` ergibt 2 W mehr. Hält
  dagegen fehlendes Treten oder der sanfte Wiederanstieg (`program.restart`) eine Erhöhung zurück, verwirft
  `−` sie ganz. Das Ziel ist dann höchstens die zuletzt bestätigte Vorgabe, und später steigt nichts nach.
- Abgelehnt wird mit `not-engaged` (aus oder erstes Ziel noch offen), `wrong-phase` (kein Hauptteil mit festen
  Watt), `outdated` und `invalid-limits` (Ende des Bereichs aus Wattgrenze und Rolle).
- **Rückblick:** `goal` eines Abschnitts ist nach Korrekturen das **letzte** Ziel, nicht das durchgehend
  gefahrene. Den Verlauf zeigen die `requests` mit Zeit und Grund `goal`. Nach mehr als 200 Anforderungen
  fehlen die ältesten, erkennbar an der ersten `seq` über 1.

**Schalten mit `shift`.** Ein Tastendruck ändert die angeforderten Watt über dieselbe Steuerung.
Die Stufe beträgt 5 W, abgerundet auf das Geräteraster, mindestens einen Geräteschritt.
Die Wattgrenze, das Minimum und die Schrittweite des Pulsprogramms begrenzen die Wahl.
Bei festen Watt zählt Hochschalten auch während der Rückkehr vom gewählten Ziel aus.
Herunterschalten geht von der aktuellen Last aus. Beim Pulsziel bleiben
Startleistung und Zone erhalten. Die Automatik beginnt ihre Wartezeiten am neuen Wert von vorn.
Ein leichterer Gang kann eine ausstehende Erhöhung zurücknehmen.
Zum Hochschalten müssen die vorherigen Watt bestätigt sein und die Pedale sich bewegen.
Nach einem Stopp kann der Fahrer ab der ersten bestätigten Stufe die Rückkehr zum früheren
Pulsniveau durch einen eigenen Schritt beenden.
Nur der ausdrücklich angeforderte Schritt darf im Zielbereich bis unter die obere Pulsgrenze
ausgelöst werden. Ein fehlender, veralteter oder zu hoher Puls verwirft ihn auch noch vor dem
Schreiben. Automatische Erhöhungen bleiben auf Messwerte unter der Zone beschränkt.

**Weiterer Plan in derselben Fahrt.** Nach Planende oder `free` lehnen `now`, `main` und `cooldown` mit
`finished` ab, `plan` beginnt dagegen einen neuen Plan. Alle gefahrenen Abschnitte bleiben, der erste neue
trägt `begunBy: 'rider'`. Ginge er dadurch als nächste Phase des alten Plans durch, etwa ein Hauptteil direkt
nach dem Warm-up, trägt er `'plan'`. `startsPlan(vorher, abschnitt)` erkennt beides, auch wenn der Anfang noch
im selben Moment angepasst oder übersprungen wird. Watt und Obergrenzen des alten Plans gelten nicht weiter,
und gesteuert wird erst nach einem neuen `engage`. Läuft noch ein Plan, ist die Antwort `wrong-phase`, ab
100 Abschnitten `too-many-changes`. Über `Workout` ist das `guideNow(plan, at)`.

**Was `change.now` mit den Watt macht.** Verglichen wird das neue Wattziel mit dem bisherigen aus
`view.goal`, bei Pulsphasen `startWatts`:

| Neuer Wert                             | Wirkung                                                                            |
| -------------------------------------- | ---------------------------------------------------------------------------------- |
| Gleich, nur Dauer, Puls oder Schritte  | Die angeforderten Watt bleiben, auch hochgeregelte und auch im begrenzten Cooldown |
| Niedriger                              | Senkt oder lässt die Watt stehen, erhöht nie. Eine frühere Obergrenze bleibt       |
| Höher                                  | Ausdrückliche Wahl: wird angefahren, eine frühere Obergrenze entfällt              |
| Feste Watt statt Puls oder nach `free` | Neue Wahl, wird angefahren. Nach `free` erst mit neuem `engage`                    |

- Das gilt über mehrere Änderungen, Ausschalten, erneutes `engage`, Neuladen und jedes Raster der Rolle.
- Ausgeschaltet wird mit den zuletzt in dieser Phase angeforderten Watt verglichen: 100 W gehalten, aus,
  160 W gewählt, auf 140 W korrigiert, `engage` ergibt 100 W. Ohne die Korrektur wären es 160 W. Das gilt
  auch, wenn nur die alte Wattgrenze bremste oder dazwischen `free` lag.
- Erreicht der Puls beim Übergang vom Aufwärmen zum Hauptteil bereits den gewählten Bereich,
  bleibt die erreichte Leistung stehen. Das gilt auch beim Überspringen und an beiden Grenzen.
  Eine noch ungesendete Erhöhung entfällt. Hat die Rolle die letzte Stufe schon erhalten,
  wartet Strom auf die Antwort, ohne auf den geplanten Startwert zurückzuspringen.
  Das gilt auch für die erste Wattvorgabe. Ist währenddessen eine manuelle Senkung
  vorgemerkt, folgt diese erst nach der Bestätigung. Der Startbefehl allein belegt noch keine
  versandte Wattvorgabe.
  Eine spätere Senkung der Startwatt gilt sofort, auch wenn seit dem Warm-up kein neuer Befehl nötig war.
  Nach dem Abschalten bleibt der ausdrücklich bestätigte Startwert für eine neue Freigabe maßgeblich.
- Eine reine Zeitänderung lässt auch die Wartezeiten der Pulsregelung weiterlaufen. Neue Pulsgrenzen
  oder Schritte beginnen sie neu.
- Wartet eine Erhöhung noch (`view.hold`), bleibt sie bei einer reinen Zeit- oder Pulsänderung bestehen.
  Ein niedrigerer Wert verwirft sie: 100 W angefordert, 150 W gewählt, vor der Erhöhung auf 140 W
  korrigiert bleibt bei 100 W. Schieberegler deshalb erst beim Loslassen senden.
- Beispiel Cooldown: Ziel 150 W, auf 100 W begrenzt (`limitedBy: 'earlier-request'`). 140 W lassen 100 W
  stehen, 80 W senken auf 80 W. Die Oberfläche zeigt deshalb Ziel **und** `requested.watts`. Für 120 W
  zuerst 100 W und dann 120 W als `change` senden, denn erhöht wird nur über das bisherige Ziel hinaus.
- Ein anderes `startWatts` ersetzt auch hochgeregelte Watt: Bei 170 W führen 120 → 130 zu 130 W. Für neue
  Pulsgrenzen `startWatts` deshalb unverändert mitgeben.

So bleibt bei neuen Pulsgrenzen das alte Ende der Phase:

```ts
const { section, goal, remainingSeconds } = view(state)
dispatch(state, {
  type: 'change',
  at: section,
  // `seconds` zählt ab jetzt. So bleibt das alte Ende.
  now: { goal: { ...goal, min: 122, max: 132 }, seconds: remainingSeconds ?? undefined },
})
```

### Einschalten

`engage` liefert im selben Aufruf das erste Ziel in `view.requested` oder lehnt ab. Es gibt kein
Vormerken: Kommt der Puls erst später, muss die Person erneut klicken.

| Ablehnung                                | Bedeutung                                                                             |
| ---------------------------------------- | ------------------------------------------------------------------------------------- |
| `free-phase`                             | Freie Phase, es gibt nichts zu steuern                                                |
| `no-pulse`, `above-zone`                 | Pulsphase ohne Puls ab 35 bpm von höchstens 3 s Alter oder mit Puls über `max`        |
| `release-pending`                        | Die letzte Freigabe ist noch unbeantwortet                                            |
| `needs-reconnect`                        | Die letzte Freigabe wurde abgelehnt. Erst nach neuer Verbindung wieder möglich        |
| `coarse-device`                          | Das Raster der Rolle ist gröber als `stepUpWatts`. Größeren Schritt bestätigen lassen |
| `stale`                                  | Letzter Tick älter als 1 s                                                            |
| `disconnected`, `not-riding`, `no-power` | Keine Verbindung, Pause, keine oder null Watt                                         |
| `invalid-limits`, `outdated`, `finished` | Unbrauchbare Grenzen, falscher Abschnitt, Plan zu Ende                                |

`dispatch` ist rein. Ob der Knopf gerade funktionieren würde, zeigt ein `engage` auf Probe, dessen
Ergebnis verworfen wird.

**Jede freie Phase schaltet aus** (`free-phase`), auch zwischen zwei Phasen mit Wattziel. Danach ist
ein neuer Klick nötig. `view.nextGoal` erlaubt es, das und einen Wattsprung vorher anzuzeigen.

## Anbindung an `Workout`

```ts
ride.subscribe(() => {
  const { powerW, heartRateBpm } = ride.signalsNow
  send({
    type: 'tick',
    atMs: performance.now(),
    activeSeconds: ride.frame.seconds,
    riding: ride.running,
    connected: ride.source === 'trainer' && ride.devices.trainer !== null,
    powerW,
    heartRateBpm,
    heartRateAgeSeconds, // seit dem letzten Paket, das diesen Puls geliefert hat
  })
})
```

- `signalsNow` lässt Watt nach 4,5 und Puls nach 7 Sekunden verfallen. Abgelaufene Werte als
  `undefined` weitergeben, nie durch null oder den letzten Wert ersetzen. Null Watt ist ein Messwert.
- `heartRateAgeSeconds` liefert `Telemetry` bisher nicht. **Ohne diesen Wert erhöht eine Pulsphase nie und
  lässt sich nicht einschalten.**
- `connected` meint die Datenverbindung zur Rolle, nicht die Steuersitzung. Die beginnt erst mit dem
  Einschalten, ihr Ende meldet `ended`. In der Probefahrt ist `connected` immer `false`. Jeder
  Abbruch braucht mindestens einen Tick mit `false`, auch wenn die Rolle sofort zurückkommt. Nur er
  erledigt eine offene oder abgelehnte Freigabe.
- Phasen zählen `frame.seconds`. Pausen verlängern sie nicht, Ausrollen zählt mit.
- `device` sind die gelesenen Grenzen der Rolle. Fehlen sie, die Vorgabe nicht anbieten.
- `engage` nur aus einem Klick mit angezeigter Wattgrenze, nie aus `resume()`, `reconnect()` oder
  der Wiederherstellung.

### Transport

Bezieht sich auf `PowerControl` aus `src/sensors/power.ts`, Stand `68507b9` auf `rhein/erg-zielwechsel`. Den
Adapter gibt es hier nicht.

**Erstes Ziel höchstens 400 W** (`FIRST_TARGET_LIMIT_W`). `engage` kennt diese Grenze nicht: Es nimmt 450 W an,
`activate` lehnt sie mit `invalid-target` ab, und ein `engage` auf Probe zeigt das nicht. Die Oberfläche muss
`acceptedMaxWatts` deshalb bei jedem Einschalten auf 400 W begrenzen, auch nach einer Pause. Mehr geht danach
mit einem zweiten `engage` im Betrieb.

Nach jedem `dispatch`:

- **Aus → an:** `activate` noch im Klick mit `view.requested.watts` und einem `AbortSignal` aufrufen und
  die `seq` dieser Anforderung merken.
- **Während `activate` läuft,** gibt es keine Session und Zieländerungen lassen sich nicht senden. Sie
  bleiben offen und werden nicht beantwortet. Vor `Start` und dem ersten Ziel prüft `allowIncrease`
  nochmals, ob Tritt, Puls und Obergrenze die Übernahme zulassen. Einen bereits gesendeten Befehl
  kann die App nicht zurückholen. Bei Erfolg im selben synchronen Schritt:
  1. Nur die gemerkte `seq` mit `ok: true` beantworten, nie `view.requested.seq`.
  2. Den Zustand neu lesen. Hat `view.requested` eine andere `seq`, dieses Ziel sofort mit
     `setTargetPower` senden und erst mit dessen eigenem Ergebnis beantworten.
  3. Ist die Vorgabe inzwischen aus, nichts senden, sondern freigeben.
- **Neue `requested.seq` im Betrieb:** nur die neueste übertragen. `confirmed` ist `ok: true`, `rejected`
  ist `ok: false`. `superseded` nicht beantworten, die spätere Bestätigung gilt mit. Bei `withheld`
  die noch offene Erhöhung mit ihrer Nummer zurücknehmen. Das Gerät behält den bestätigten Wert.
  Die nächste Entscheidung verwendet die aktuellen Messwerte. Bei `ended` ein `ended` senden.
- **An → aus:** sofort abbrechen und freigeben, an `control.on === false` gekoppelt. Kein offener Befehl
  darf das aufhalten. Das Ergebnis nach der Tabelle unten auf die `null`-Anforderung melden.
- Bei Status `releasing` oder `ended` ohne eigenen Befehl sofort `ended` senden.
- **Scheitert `activate`** mit `PowerControlError`, zuerst `ended` senden, falls die Vorgabe noch an ist.
  Danach die `null`-Anforderung nach der Tabelle beantworten, nicht die gemerkte `seq`.
- Jede `null`-Anforderung beantworten. Eine unbeantwortete sperrt das Einschalten bis zur nächsten
  Verbindung. Nach einem Verbindungsabbruch (`answer: 'lost'`) nichts nachsenden.

**Antwort auf die `null`-Anforderung.** `ok: true` heißt: Die App hält keine Steuerung mehr und darf auf dieser
Verbindung neu einschalten. Hat das Ergebnis oder der Fehler ein `handback`, zählt nur dieses:

| `handback`    | `ok`    | Bedeutung und Folge                                                                               |
| ------------- | ------- | ------------------------------------------------------------------------------------------------- |
| `reset`       | `true`  | Freigabe bestätigt                                                                                |
| `not-needed`  | `true`  | Weder Start noch Ziel gesendet, `Request Control` und `Reset` möglicherweise schon. Siehe unten   |
| `not-held`    | `true`  | Die Rolle führt uns nicht mehr. Das letzte Ziel kann weiter wirken: `uncertainW` anzeigen         |
| `stopped`     | `false` | **Keine Freigabe.** Zum Trennen und Neuverbinden auffordern, `uncertainW` anzeigen                |
| `unconfirmed` | `false` | Unbekannt, der Transport hat die Verbindung getrennt. Neu verbinden lassen, `uncertainW` anzeigen |

`not-needed` sagt nichts über ein älteres Ziel. `uncertainW` kann gesetzt sein, etwa mit 350 W aus einer
früheren Verbindung, und gehört dann angezeigt. Blieb eine Antwort der Rolle aus, liefert der nächste
Versuch `busy` oder `needs-reconnect`.

Ohne `handback` hat dieser Versuch nichts gesendet und `uncertainW` bleibt, wie es war. Dann entscheidet `code`:

| `code`                                                  | `ok`    | Folge                                                                     |
| ------------------------------------------------------- | ------- | ------------------------------------------------------------------------- |
| `needs-gesture`, `invalid-target`, `expired`, `aborted` | `true`  | Meldung zeigen. Ein neuer Klick ist sofort möglich                        |
| `busy`                                                  | `true`  | Sofort beantworten, außer es läuft noch eine eigene Rückgabe, siehe unten |
| `needs-reconnect`                                       | `false` | Zum Trennen und Neuverbinden auffordern                                   |
| `disconnected`                                          | keine   | Tick mit `connected: false` senden, er erledigt die Anforderung           |

- **`busy` heißt meist nicht, dass eine Rückgabe läuft.** Oft wartet nur ein Befehl einer beendeten Sitzung,
  etwa nach entzogener Erlaubnis oder in einem Kopplungsdialog. Auf ein `handback` zu warten, würde das
  Einschalten bis zur nächsten Verbindung sperren. Nur wenn ein eigenes `release()` oder ein abgebrochenes
  `activate()` noch kein Ergebnis hat, dieses abwarten und **dessen** `handback` melden.
- Nach `ok: false` lehnt `engage` mit `needs-reconnect` ab, bis ein Tick mit `connected: false` kam. Eine
  spätere andere Antwort ändert daran nichts.
- `uncertainW` steht im letzten Status der Session oder im `PowerControlError`. Die Zustandsmaschine kennt
  es nicht. Der Adapter behält es auch nach `ok: true` und nach einer Trennung, bis die Rolle ein neues
  Ziel oder einen `reset` bestätigt. Wortwahl: „Die Rolle hält möglicherweise noch 150 W“.

## Speichern

```ts
// Im selben synchronen Schritt wie der Stand der Fahrt und im selben Journal-Eintrag.
entry.workout = storeWorkout(state)

const restored = restoreWorkout(entry.workout, engine.frame.seconds)
if (restored.ok) state = restored.state
```

- `StoredWorkout` enthält Plan, Abschnitte, Anforderungen, Uhr und die Obergrenzen `ceilingWatts` und
  `heldWatts`. Vorgabe, bestätigte Grenze und Rolle fehlen absichtlich.
- `version` ist 2, solange die Phasen in der Reihenfolge eines einzigen Plans stehen. Erst eine andere
  Reihenfolge durch einen weiteren Plan ergibt `version: 3`. Ältere App-Versionen melden dann ein neueres
  Format, keinen Schaden.
- `decodeWorkout` nimmt das Ergebnis von `JSON.parse` oder IndexedDB, wirft nie, repariert nichts und
  entfernt unbekannte Felder. `problem` ist `version`, `plan`, `sections`, `requests` oder `limits`.
  Für Import und gespeicherte Fahrten allein verwendbar.
- Abgelehnt werden auch Zahlen über den [technischen Grenzen](#technische-grenzen).
- `restoreWorkout` prüft immer selbst. Ist die Fahrt weiter als das Workout, laufen die Phasen planmäßig
  nach. Ist das Workout weiter, wurden beide nicht gemeinsam gespeichert: `riding-time`, kein Zustand.
  Holt die Fahrt die Uhr später ein, wäre es wieder lesbar. Deshalb merkt sich die Fahrt die Ablehnung mit
  `workoutRejected`.
- Größe: höchstens 200 Anforderungen, ältere entfallen und ihre Nummern fehlen am Anfang. Abschnitte
  entfallen nie, dafür lehnt `change.now` ab 100 Abschnitten mit `too-many-changes` ab. Selbst voll
  ausgeschöpft bleibt der Eintrag unter 80 kB.

## Technische Grenzen

`signalBounds` beschreibt, was Funkformate und App tragen können. Es sind keine Trainings- oder Gesundheitswerte.

| Grenze               | Wert          | Wirkung darüber oder darunter                                        |
| -------------------- | ------------- | -------------------------------------------------------------------- |
| `maxPowerW`          | 4.500 W       | Messwert gilt als fehlend wie in `Telemetry`, die Vorgabe endet      |
| `maxHeartRateBpm`    | 255 bpm       | Messwert gilt als fehlend                                            |
| `minControlBpm`      | 35 bpm        | Darunter entscheidet nur die Regelung wie ohne Puls                  |
| `maxTargetWatts`     | 32.767 W      | Größter FTMS-Wert (`sint16`). `engage` lehnt mit `invalid-limits` ab |
| `minDeviceStepWatts` | 1 W           | Kleinster FTMS-Schritt. `engage` lehnt mit `invalid-limits` ab       |
| `maxRideSeconds`     | 365 Tage      | Fahrzeit unbrauchbar: `RangeError`, `clock-gap` oder `riding-time`   |
| `maxSeq`             | 1.000.000.000 | Gespeicherte Anforderungsnummer wird abgelehnt                       |

Für Pläne gilt unverändert nur `planProblems`. Übergroße Wattziele und Dauern bleiben dort zulässig,
angefordert wird trotzdem nie mehr als bestätigte Grenze und Gerätemaximum.

## Was die Oberfläche zeigen darf

| Feld                         | Bedeutung                                                                          |
| ---------------------------- | ---------------------------------------------------------------------------------- |
| `measured`                   | Einzige echte Messwerte: aktuelle Watt und Puls                                    |
| `requested`                  | Wunsch der App, `answer` ist `none`, `pending`, `confirmed`, `refused` oder `lost` |
| `confirmed`                  | Letzte angenommene Anforderung. Belegt keine Wirkung am Pedal                      |
| `control`                    | An mit bestätigter Grenze oder aus mit Grund                                       |
| `adjustable`                 | Ausgangswert und Bereich für `adjust`, `null` wenn es nicht möglich ist            |
| `pulse`, `hold`, `limitedBy` | Richtung der Regelung, Grund für eine ausbleibende Erhöhung, wirksame Grenze       |

Wortwahl: „angefordert 150 W“, „von der Rolle angenommen“, „gemessen 143 W“. `refused` bei
`watts: null` heißt, dass die Freigabe **nicht** bestätigt ist. Das braucht einen deutlichen Hinweis.
`lost` heißt, dass die Verbindung vor der Antwort endete.
`state.requests` enthält ausschließlich angeforderte Änderungen und gehört getrennt vom gemessenen Verlauf dargestellt.

## Regelung

- Nach der Freigabe regelt die App selbstständig. Bei einem Messwert von `min` bis `max`
  einschließlich bleiben die Watt bei der Pulsregelung gleich. Eigene Zieländerungen,
  Phasenwechsel, Wattgrenzen und Sicherheitsstopps gelten weiterhin.
- Ein automatischer Schritt nach oben braucht mindestens `upSeconds` Wartezeit und einen Puls unter `min`.
  Gesenkt wird frühestens nach `downSeconds` und nur bei einem Messwert über `max`.
  Einzelne Werte im Ziel dürfen eine laufende Korrektur unterbrechen, ohne die Wartezeit zu löschen.
- Der Schritt zählt ab der tatsächlichen Anforderung und wird auf das Raster abgerundet. Er überschreitet
  `stepUpWatts` und damit 10 W nie. Bei vorab freigegebenen Pulsprogrammen gilt das auch beim
  Übergang vom Warm-up und bei Änderungen der Startwatt. Nach einem Warm-up-Schritt liegen
  mindestens 3 s bis zur nächsten Erhöhung, im Hauptteil gilt außerhalb des Wiederantritts `upSeconds`.
- Normalerweise beginnt eine beendete Erhöhung erst unter `min − hysteresisBpm` erneut.
  Bei einer Senkung läuft die Wartezeit ab `max − hysteresisBpm` wieder zurück,
  spätestens aber 3 s nach dem letzten Wert über `max`. So führt ein einzelner Ausreißer
  am oberen Rand zu keiner Serie von Senkungen.
- Ein geführtes Warm-up merkt sich den Verlauf der letzten Messungen. Steigt der Puls
  weiter deutlich an, kann die nächste Stufe der Rampe warten. Beim Wechsel in den Hauptteil
  gilt dieser Anstieg nur mit aktuellem Puls. Der neue Abschnitt übernimmt keine Wartezeit.
  Ein gleichbleibender Puls nach einem einzelnen Sprung bremst die Rampe nicht dauerhaft.
- Bei `guidedPacing` müssen sich für eine automatische Erhöhung mindestens 10 s unter der Zone ergeben.
  Kurze Rückkehr ins Ziel zählt dagegen. Bleibt der Puls knapp unter `min`, beginnt nach 60 s
  wieder die normale Wartezeit für eine Erhöhung. Alte Messwerte zählen dabei keine Zeit, fehlende
  unterbrechen die Messfolge.
- Keine Erhöhung bei fehlendem Puls, null Watt, weniger als der Hälfte der Anforderung oder wenn die
  mittlere Leistung um mehr als 20 % (mindestens 10 W) abweicht. Die Wartezeit beginnt danach neu.
  Bis 50 W gemessener Leistung stört ein Überschuss nicht, weil Rollen so wenig oft nicht bremsen können.
- **Puls unter 35 bpm** (`signalBounds.minControlBpm`) behandelt die Regelung wie einen fehlenden: kein Einschalten,
  keine Erhöhung, neue Wartezeit, nach 15 s `pulse-lost`. Das ist eine technische Schwelle gegen Sensorfehler
  und keine medizinische Aussage. `view.measured`, `state.requests` und die Messreihe behalten den Wert.
  `hold: 'pulse-missing'` kann deshalb neben einem angezeigten Puls stehen, etwa als „Puls unplausibel“.
- Bei offener Antwort oder einem Puls älter als 3 s wartet eine fällige Erhöhung. Halten und Senken gehen weiter.
- Verspätete Ticks lösen höchstens einen Schritt aus. Überschüssige Zeit verfällt.
- Der Puls darf fehlen, wenn eine Pulsphase niedriger startet als die Vorgabe davor. Für einen
  höheren Startwert hält sie die bisherigen Watt und wartet auf einen frischen Puls bis höchstens `max`.
- Für ein Pulsziel muss die bestätigte Obergrenze mindestens die erste Wattstufe ab 25 W
  (`pacingBounds.minPulseWatts`) zulassen, auch wenn davor ein Warm-up läuft. Bei einer Rolle
  mit Stufen von 7, 12, 17 W und so weiter sind das 27 W. Eine kleinere Freigabe wird nie
  aufgerundet. Beim Absenken unter diese Grenze schaltet die Steuerung ab.
- Die Startleistung für den Pulsabschnitt wird ab 25 W geplant. Wie bei anderen Vorgaben
  rundet Strom sie auf die erreichbare Stufe **ab**. Ein niedrigerer Wert aus dem Warm-up oder
  vom Wiederantritt kann ebenfalls erhalten bleiben. Die automatische Absenkung endet an der
  ersten Stufe ab 25 W und erhöht eine schon niedrigere Last dabei nie. Null Watt wird nie angefordert.
- Ein Cooldown fordert höchstens die letzten Watt der Phase davor an, auch wenn die Vorgabe
  zwischendurch aus war oder die App neu geladen wurde. Nur ein höheres Ziel als das bisherige oder ein
  neues Ziel nach `free` hebt das auf. Beim geführten Ausrollen zählt eine aktive Sekunde zwischen
  zwei frischen Messwerten oberhalb des lockeren Bereichs für die Wattstufen anderthalbfach.
  Maßgeblich sind die Empfangszeiten zweier verschiedener Pakete derselben Verbindung. Ein
  einzelner hoher Wert, ein neuer Bildaufbau und ein Gerätewechsel zählen keine zusätzliche Zeit.
  Bei einer bestätigten Folge läuft die Abstufung für höchstens ein weiteres Messintervall
  (maximal eine Sekunde) gleichmäßig weiter. Diese Schätzung wird nie zur gezählten Zeit addiert.
  Bei fehlendem oder veraltetem Puls läuft die normale Abstufung weiter. Die Dauer bleibt gleich.
  Nach einer manuellen Pause und erneuter Freigabe bleiben die zeitlichen Stufen desselben Plans
  erhalten. Das erteilt keine automatische Startfreigabe. Ein neuer Plan erbt keine Rampe.
- Angefordert wird nie mehr als `acceptedMaxWatts` und das Gerätemaximum, abgerundet auf das Raster
  der Rolle. Ziele unter dem Geräteminimum werden auf dieses Minimum angehoben (`device-min`).

### Wiederantritt nach einem Halt

Gilt nur mit `program.restart`, also für eine vorab freigegebene Fahrt. Einschalten von Hand bleibt unverändert.

Der Wiederantritt braucht dieselbe Funkverbindung, eine bestätigte Entlastung und zwei frische Tretmeldungen.
Nach einem längeren, schwachen Ausrollen kann die Stoppregel für zu geringe Leistung zuerst greifen.
Dann verlangt die App weitere Hinweise auf einen Halt. Schon vor diesem letzten Messwert müssen
mindestens drei Sekunden mit null Watt vorliegen. Zusätzlich müssen mehrere Nullmeldungen über
mindestens zwei Sekunden eingetroffen sein. Ein einzelner Aussetzer reicht nicht.

Bei einem Pulsziel wartet die App auf einen aktuellen Wert unter oder an der Obergrenze.
Die ursprünglichen 90 Sekunden laufen währenddessen weiter. Solange die Rolle null Watt meldet,
darf der Puls kurz aussetzen. 15 Sekunden ab dem letzten brauchbaren Messwert beenden das Warten.
Schon zum ersten Tritt muss der Wert höchstens drei Sekunden alt sein.
Ein Eingriff am Gerät oder ein Widerruf beendet die Freigabe sofort.

Stoppt der Tritt noch während des erneuten Einschaltens, gibt die App die Steuerung gleich wieder
zurück. Nur nach bestätigter Rückgabe darf sie in der restlichen Wartezeit zwei neue Tretmeldungen
annehmen. Beim allerersten Start endet die Freigabe in diesem Fall.
Nach dem Wiederantritt unterscheidet `view.recovery` das Halten im Zielbereich vom sanften Einstieg.

- **Erste Watt:** etwa 60 % der Last vor dem Halt, nie mehr als diese Last und nie mehr als `acceptedMaxWatts`.
  Es zählt die letzte bestätigte Last, keine unbeantwortete Erhöhung. Das gilt auch, wenn während des Halts
  eine neue Phase begonnen hat (`rest`, nur im Speicher).
  Bei einem zweiten Halt auf dem Rückweg zählen die inzwischen bestätigten Watt für den Einstieg.
  Das frühere Ziel bleibt erhalten. Bei einem abgebrochenen Einschaltversuch ohne Bestätigung
  bleibt auch der Einstieg gleich.
  Der Abstand zum nächsten Schritt beginnt mit der Bestätigung der Rolle. Die Zeit für
  Übernahme und Start verkürzt die zwei Sekunden auf der leichten Stufe nicht. Für die
  Live-Steuerung trägt `answer.atMs` die Empfangszeit der Bestätigung auf derselben Uhr wie
  `tick.atMs`. Eine Simulation ohne diesen Zeitstempel nimmt eine sofortige Antwort an.
- **Später Halt im Cooldown.** Liegt der sanfte Einstieg unter dem gewählten Endwert,
  darf die Rolle nur bis dorthin zurückkehren. Es gilt weiter die niedrigere Grenze aus
  der Vorphase oder der Freigabe. Frühestens alle zwei Sekunden folgt ein Schritt bis
  5 W (oder eine Gerätestufe). Ohne Tritt, vor einer Bestätigung oder bei einem aktuell zu
  hohen Puls wartet die Steuerung. Eine übersprungene höhere Stufe wird nie nachgeholt.
- **Puls unter der Zone:** in Schritten bis 5 W (oder einem Rasterschritt) alle 2 s zurück zur früheren Last.
  Bei 2, 3 oder 4 W Raster sind es entsprechend 4, 3 oder 4 W je Schritt.
- **Puls in oder über der Zone:** keine Erhöhung. Kurz nach dem Halt stammt der Puls noch von der alten Last
  und sagt wenig über die jetzige. Die frühere Last bleibt deshalb gemerkt, statt durch die kleinere
  ersetzt zu werden. Fällt der Puls danach unter die Zone, folgt jeder Schritt erst nach 5 s
  (`comeback.lowSeconds`) ohne Unterbrechung darunter. Das gilt auch, wenn der Puls den Bereich nur kurz
  erreicht, während die Erhöhung noch auf die Verbindung wartet. Dann entfällt dieser ausstehende Schritt.
  Auch ein Tritt- oder Pulsausfall verwirft eine wartende Erhöhung. Eine kleinere Ersatzanforderung
  über der bestätigten Last bleibt eine Erhöhung und darf die Wartezeit nicht umgehen.
  Die fünf Sekunden laufen ab der ersten neuen Messung unterhalb des Bereichs. Eine bereits übertragene
  Vorgabe behält ihre echte Antwort.
- **Wieder bei der früheren Last:** Hatte sie den Puls vor dem Halt schon in die Zone gebracht, wartet der
  Rückweg dort auf den Puls. Ohne das Warten legt die Regelung wegen des trägen Pulses weitere Watt darauf und er
  steigt später über die Zone. Nach manuellem Herunterschalten zählt die niedrigere Last erst,
  wenn nach mindestens `upSeconds` die Rolle die Stufe bestätigt hat und ein frischer Puls in der Zone liegt.
  Sonst übernimmt sofort die normale Regelung.
- **Ende:** wenn der Puls bei der früheren Last in der Zone ist, wenn er `downSeconds` über der Zone lag (dann wird
  wie immer gesenkt) oder nach 240 s Fahrzeit seit dem Wiederantritt (`comeback.forgetSeconds`). Danach gilt nur noch
  die normale Regelung ab den jetzigen Watt. Ein weiterer Halt beginnt die 240 s neu.
- Hat der Pulsteil erst während des Halts begonnen, führt der Rückweg bis `startWatts`, aber nicht über die
  Last vor dem Halt hinaus.
- Bei einem Wechsel in eine vollständig höhere geführte Pulszone darf der Rückweg weiterlaufen,
  wenn die Rolle seit dem Wiederantritt ein Ziel bestätigt hat und die Startleistung gleich bleibt.
  Der letzte bestätigte Wert entscheidet, ob noch ein Schritt fehlt. Eine beim Eintritt in die Zone
  wartende Erhöhung verfällt auch bei einem Wechsel der Pulsgrenzen. Hat die Rolle den Befehl
  bereits erhalten, zählt weiterhin ihre Antwort.
  Die Frist bleibt gleich. Jeder Schritt erfordert erneut 5 s unter der neuen Zone. Das gilt auch für
  den ersten noch nicht übertragenen Schritt, selbst wenn der Puls durchgehend unter beiden Zonen lag.
  Ob die frühere Leistung auch für das neue Ziel reicht, muss die Regelung neu ermitteln.
  Bei einer niedrigeren oder überlappenden Zone entfällt der Rückweg.
- Solange der Rückweg läuft, ist `view.pulse` `null`. Beim Warten in der Zone ist auch `view.hold` `null`.

`slowPacing` (5 W nach 60 s, −5 W nach 30 s, 3 bpm) ist eine träge technische Voreinstellung und
keine Trainingsempfehlung. Sie muss ausdrücklich übergeben werden. Zulässig sind höchstens 10 W je
Erhöhung und mindestens 30 Sekunden Abstand. Senken darf nicht langsamer sein als Erhöhen.

## Abschaltung

Pause, Trennung, fehlende Wattmessung und Zeitlücken über 4,5 Sekunden wirken im selben Tick.
Null Watt führen nach 10 Sekunden zur Freigabe, weniger als die halbe Anforderung nach 20 Sekunden.
Bei einer Pulsregelung endet die Freigabe 15 Sekunden nach dem letzten brauchbaren Messwert.
Die sieben Sekunden, in denen das Cockpit den Wert noch anzeigt, zählen bereits mit.
Kurze Ruhezeiten des Rechners zählen auch dann, wenn die interne Uhr der Fahrt dabei steht.
Strom prüft den Zeitpunkt des letzten Pulspakets vor dem Einlesen des nächsten.
Die Systemzeit bleibt im Arbeitsspeicher und verändert weder Fahrzeit noch Export.
Das gilt auch vor dem ersten Tritt, beim Einrollen mit freigegebenem Pulsplan und beim Ausrollen
vor einem Halt. Ein neuer Puls genau an der Grenze erfordert eine neue Freigabe.
Werte unter 35 bpm oder ohne Messzeit verlängern die Frist nicht. Bei reinen Wattzielen und im Cooldown
beendet ein fehlender Puls die Freigabe nicht.

Eine abgelehnte Anforderung schaltet sofort ab, eine unbeantwortete nach 10 Sekunden. Beim Einschalten sind es
45 Sekunden, weil ein Kopplungsdialog dazwischenkommen kann. Bis zur ersten Antwort zählt zu wenig Leistung nicht, Stillstand schon.
Eine Grenze unter dem Geräteminimum schaltet ab (`limit-too-low`).

Jede Abschaltung fordert einmal `null` an und bleibt bestehen, auch wenn alle Werte zurückkehren oder
die nächste Phase beginnt. Erst ein neues `engage` schaltet wieder ein. Eine Pulsphase startet dann
nicht höher als zuletzt geregelt. Diese Zeiten sind technische Festlegungen in `timing` und an
keiner echten Rolle erprobt.

## Grenzen

- Ein falscher Puls ab 35 bpm ist nicht erkennbar, etwa ein eingefrorener oder halbierter Wert. Dann schützen
  nur langsame Schritte und die bestätigte Wattgrenze.
- Ohne Trittfrequenz ist sehr langsames Treten gegen hohen Widerstand nur an fallenden Watt erkennbar.
- Höhere Wattziele und ein höheres `startWatts` werden sofort angefahren, auch kurz nach einer Senkung.
- Ausdrückliche Wattziele werden nicht als Rampe angefahren. Wie schnell die Rolle folgt, bestimmt sie selbst.
- `null` beschreibt die Absicht. Welchen Widerstand die Rolle nach der Freigabe oder einem
  Verbindungsabbruch behält, ist [offen](../../docs/Trainer-Simulation.md).
- Meldungen zu Schmerzen, Schwindel oder gesundheitlichen Grenzen gibt es nicht.

`nice -n19 npx vitest run src/workout --maxWorkers=1` prüft Einzelfälle, 400 zufällige Fahrten
gegen die Schutzregeln (eigenes Zeitlimit von 120 s für ausgelastete Rechner), 300 Fahrten mit gestörtem
Puls, 500 Änderungsfolgen ein- und ausgeschaltet, 150 Fahrten mit einzelnen Watt, beschädigte Journaldaten und
mehrstündige synthetische Fahrten über `Workout`, `Telemetry` und `RideEngine`.
