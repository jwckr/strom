# Zielwatt über FTMS

[power.ts](./power.ts) stellt den Widerstand einer Rolle über den Fitness Machine Control Point auf eine Zielleistung. **Die Steuerung wurde bisher nur mit simuliertem GATT geprüft.** [PowerPanel](../ui/PowerPanel.tsx) gibt einen Startwert und die gewählte Obergrenze beim Klick an [TrainerDrive](../training/trainerDrive.ts) weiter. Ohne `activate` bleibt es beim Lesen.

## Ablauf

```tsx
const control = connection.powerControl // fehlt bei CPS, Puls, Kadenz und Mac-Suche
const support = await control?.inspect() // liest nur, vor dem Klick aufrufen

// Nur im Klick-Handler des Einschalters, ohne await davor:
async function turnOn(event: React.MouseEvent) {
  const abort = (abortRef.current = new AbortController()) // „Aus“ ruft abort() auf, auch vor dem Ende von activate()
  try {
    const session = await control.activate({
      event: event.nativeEvent,
      signal: abort.signal,
      targetW: 150,
      onChange,
    })
    const outcome = await session.setTargetPower(180)
    const handback = await session.release()
  } catch (error) {
    // PowerControlError: code, message, handback, uncertainW
  }
}
```

- **`inspect()`** liest Merkmale (`2ACC`, Bit 3), Leistungsbereich (`2AD8`) sowie Control Point (`2AD9`) und Status (`2ADA`). Es schreibt und abonniert nichts. Fehlt ein Teil, lautet das Ergebnis `{ supported: false, reason }` und die Rolle bleibt im Lesebetrieb. Bei `no-answer` ist die Eignung unbekannt. Die Merkmalsabfrage läuft nur einmal je Verbindung, nach einem Fehler dort hilft nur neu verbinden.
- **`activate()`** verlangt das native `click`-Ereignis des Einschalters. Es muss vom Browser stammen (`isTrusted`), neuer sein als die Verbindung und das letzte Sitzungsende und gilt nur einmal. Zusätzlich muss `navigator.userActivation.isActive` wahr sein. Sonst folgt `needs-gesture`. Tastendruck auf einen Button erzeugt ebenfalls ein solches `click`. Danach abonniert es Status und Indications, hebt [alte Ziele](#alte-ziele) auf und sendet `Start or Resume` und das erste Ziel. Scheitert ein Schritt, räumt es auf und lehnt mit einem `PowerControlError` ab.
- **Frist beim Einschalten:** 8 s ab dem Klick, bei `WorkoutPermission` ab `start()`, geprüft unmittelbar vor jedem Befehl und auch über die Wanduhr. Danach folgt `expired`. Ein noch offener Kopplungsdialog darf in Ruhe bestätigt werden, die Messung läuft weiter. Eingeschaltet wird erst mit dem nächsten Klick. Hält der Dialog den ersten Schreibzugriff auf, lautet die Antwort bis dahin `busy`, nach 30 s `needs-reconnect`.
- **`signal`** ist Pflicht und wirkt jederzeit. Vor dem ersten Befehl lehnt `activate()` sofort ab und es wird nichts geschrieben. Danach folgt die [Rückgabe](#rückgabe).
- **Erstes Ziel:** höchstens `FIRST_TARGET_LIMIT_W` (400 W) und höchstens das Maximum der Rolle, sonst `invalid-target`.
- **`setTargetPower()`** passt den Wert an Bereich und Schrittweite an und liefert den tatsächlich gesendeten `targetW`. Werte unter dem Minimum der Rolle werden **angehoben**, Werte über dem Maximum mit `invalid-target` abgelehnt. `fitTargetPower(range, watts)` zeigt das vorab. Immer nur ein Befehl ist unterwegs, von wartenden Zielen zählt das neueste. Das Promise wird nie abgelehnt.
- **`release()`** löst zuerst das Ziel ab und sendet dann `Reset`, siehe [Rückgabe](#rückgabe). `Reset` setzt Vorgaben auf die Standardwerte und gibt die Steuererlaubnis zurück. `reset` heißt das Ergebnis nur, wenn auch das alte Ziel nachweislich abgelöst ist, sonst `not-held`. Lehnt die Rolle rechtzeitig ab, folgt `Stop`. Bestätigt sie eines von beiden, laufen die Messwerte auf derselben Verbindung weiter. Ohne Antwort **trennt das Modul die Verbindung selbst**. Regulär nach 3 s, bei einer ausstehenden Antwort auf das Minimum nach höchstens 4 s und bei einem bereits gesendeten `Reset` ohne Hinweis auf höhere Last nach höchstens 5 s.
- **`onChange`** meldet nach erfolgreichem Einschalten jede Änderung, zuletzt genau einmal `phase: 'ended'` mit `reason` und `handback`. Endet auch die Verbindung, kommt es immer vor `onDisconnect`.
- **`onActivationReturn`** meldet die Rückgabe während eines abgebrochenen Starts. Die App liest dann `activationW` für das Warnfeld und die Wiederherstellung im selben Tab. Die Steuerung gilt weiter als abgebrochen, auch wenn `Start` später bestätigt wird.
- **`onReset`** meldet ein von der Rolle bestätigtes `Reset` dieses Versuchs, sofern kein früheres Ziel bekannt ist, das sie trotzdem halten könnte. Es kommt auch, wenn das Einschalten danach scheitert. Bei verspäteter Antwort kommt es erst nach dem Fehler.
- **`onResidual`** meldet ein Ziel über dem Minimum, wenn die Rolle nach dem Ende der Steuerung wieder eine Wattvorgabe sendet. Der bestehende Statuskanal hört bis zur Trennung weiter zu. Das Modul schreibt dabei nichts. Die App merkt sich die höchste mögliche Restlast je Rolle. Sie kann auch von einer zweiten App stammen.
- **`trainer`** am `powerControl` unterscheidet Rollen: ein Symbol, gleich über alle Verbindungen zu derselben Rolle bis zum Neuladen. Es trägt keine Berechtigung und wird nicht gespeichert.

Der Status unterscheidet vier Werte, keiner davon ist eine Messung:

- `confirmedW`: von der Rolle angenommen. Nach dem Ende leer.
- `requestedW`: gewünscht, wartet noch auf Versand oder Antwort.
- `uncertainW`: das **höchste** Ziel, das möglicherweise wirkt. Bleibt nach 350 W die Antwort auf 80 W aus, steht hier 350. Während der Steuerung nur gesetzt, solange eine Antwort fehlt. Während der Rückgabe auch gesetzt, wenn eine unerwartet gemeldete Last offen ist. Nach dem Ende gesetzt, wenn ein Ziel nicht nachweislich aufgehoben ist, auch eines aus einer früheren Verbindung derselben Seite oder ein höheres, das die Rolle selbst meldet. Ein bestätigtes `Reset` allein löscht es nicht, wohl aber ein neueres bestätigtes Ziel. Leer nach `reset`. Bleibt im letzten Status und im `PowerControlError` stehen.
- `deviceW`: letzte Zielmeldung der Rolle.

Eine neue Wattvorgabe kann auf eine frühere Antwort oder auf einen freien Bluetooth-Zugriff warten. Unmittelbar vor dem Schreiben prüft das Modul ihr Alter mit der Systemzeit und der monotonen Uhr. Ab 4,5 s ist der Wert veraltet. Das Modul verwirft ihn und gibt die Steuerung zurück, auch wenn nach dem Aufwachen zuerst die Antwort der Rolle eintrifft.

Auch nach der Bestätigung des vorigen Befehls kann dessen Browserzugriff noch laufen. Bis zum tatsächlichen Schreibaufruf ersetzt eine neuere Vorgabe in diesem Fall die wartende (`superseded`). Ist der Befehl schon auf dem Weg zur Rolle, wartet Strom seine Antwort ab.

Für die Steuerung zählt das Alter jedes einzelnen Messwerts seit seinem Eingang auf beiden Uhren. Ein Wattpaket ohne Puls und ein neues Bild verlängern die Gültigkeit des letzten Pulses nicht. Auch ein zweiter Pulssender ersetzt den in der Anzeige noch ausgewählten Gurt nicht. Ein Puls bis einschließlich 3 Sekunden und ein Tritt unter 4,5 Sekunden sind aktuell. Beim Wiederantritt müssen zwei Tritte auf beiden Uhren höchstens 2,5 Sekunden auseinanderliegen. Der Mindestabstand von 120 ms zählt nur auf der monotonen Uhr. Die Auswertung der gefahrenen Zeit behält ihre eigene Zeitachse.

Bei einer Fahrt prüft `allowIncrease` unmittelbar vor `Start`, vor dem ersten Ziel und vor jeder Erhöhung die aktuellen Messwerte und die freigegebene Obergrenze. Ein abgelehnter Start beendet die Übernahme. Bei einer zurückgehaltenen Erhöhung (`withheld`) bleibt die bisherige Bestätigung gültig. Absenkungen und die Rückgabe bleiben möglich.

## Ende der Steuerung

| Anlass                                                                                                                                       | `reason`                               | Danach                              |
| -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ----------------------------------- |
| `release()`, Abbruch über `signal`, Frist beim Einschalten                                                                                   | `released`, `aborted`, `expired`       | [Rückgabe](#rückgabe)               |
| Pause oder Stopp an der Rolle                                                                                                                | `stopped-on-device`                    | wie oben                            |
| Sicherheitsschlüssel oder Reset an der Rolle                                                                                                 | `stopped-on-device`, `reset-on-device` | nur `Reset`, bei Ablehnung `Stop`   |
| Rolle meldet Tempo, Steigung, Widerstandsstufe, Puls, Trittfrequenz oder Simulation als Ziel oder einen Spin-down                            | `overridden`                           | nur `Reset`, bei Ablehnung `Stop`   |
| Rolle meldet 3 s lang ein um mehr als 5 W (oder die Schrittweite) abweichendes Zielwatt. Eigene neue Ziele verlängern das auf höchstens 10 s | `overridden`                           | nur `Reset`, bei Ablehnung `Stop`   |
| Schreibfehler, unbekannter Fehlercode                                                                                                        | `failed`                               | [Rückgabe](#rückgabe)               |
| `Control Permission Lost` oder Fehlercode `05`                                                                                               | `permission-lost`                      | kein Befehl                         |
| Keine Bestätigung nach 10 s, Schreibzugriff über 30 s                                                                                        | `timeout`                              | kein Befehl, trennen                |
| `connection.disconnect()`                                                                                                                    | `disconnected`                         | [Rückgabe](#rückgabe), dann trennen |
| Funkabbruch                                                                                                                                  | `disconnected`                         | kein Befehl                         |

Die 3 s für das Schreiben umfassen auch einen noch unbeantworteten Befehl. Nur `0xFF` und Fehlercode `05` belegen, dass die Erlaubnis weg ist. Alles andere führt zur Rückgabe.

Das gilt, sobald `Start or Resume` geschrieben wurde. **Scheitert das Einschalten vorher, bleibt die Verbindung bestehen und die Messung läuft weiter:**

- Lehnt die Rolle `Request Control` ab oder scheitert dieser Schreibzugriff, folgt kein weiterer Befehl. `Reset` oder `Stop` könnten sonst die Sitzung einer anderen App treffen.
- Wurde die Erlaubnis erteilt, aber noch nichts gestartet, sendet das Modul nur `Reset`, nie `Stop`.
- Bleibt eine Antwort aus, folgt `not-needed`. Weitere Versuche brauchen dann eine neue Verbindung.

| `handback`    | Bedeutung                                                                                                                           | Verbindung   | Neues `activate()`                                                                                            |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------- |
| `reset`       | Altes Ziel abgelöst, `Reset` bestätigt. **Keine Messung des Widerstands**                                                           | bleibt       | nach neuem Klick                                                                                              |
| `not-held`    | Erlaubnis verweigert, entzogen oder [ohne Nachweis](#ohne-nachweis) zurückgegeben. Mit `uncertainW` **kann das Ziel weiter wirken** | bleibt       | nach neuem Klick. Fehlt noch die Antwort auf den letzten Befehl, bis zu 10 s `busy`, danach `needs-reconnect` |
| `stopped`     | nur angehalten, **Ziel kann wieder wirken**                                                                                         | bleibt       | erst nach Trennen und Wiederverbinden (`needs-reconnect`)                                                     |
| `unconfirmed` | unbekannt, **Ziel kann weiter wirken**                                                                                              | ist getrennt | erst nach Wiederverbinden                                                                                     |
| `not-needed`  | weder Start noch Ziel gesendet                                                                                                      | bleibt       | nach neuem Klick, nach fehlender Antwort `busy` oder `needs-reconnect`                                        |

**Schreibfehler ohne Antwort.** Lehnt der Browser einen schon begonnenen GATT-Schreibzugriff ab, bevor die passende Antwort eingeht, sperrt Strom diese Verbindung für jede neue Freigabe (`needs-reconnect`). Das gilt auch beim Wiederantritt, nach einem bestätigten `Reset` und nach einer später eintreffenden Antwort. Die Messung kann weiterlaufen. Die laufende Rückgabe darf mit Erlaubnis innerhalb der Schreibfrist noch andere Opcodes verwenden. Ein fehlgeschlagenes Wattziel schließt damit auch das Minimum aus. Ein gescheiterter erster `Reset` wird nicht wiederholt.

`powerControl.needsReconnect` zeigt die Sperre unabhängig von der Rückgabe an. Auch wenn nur die optionale Simulation ohne Antwort scheitert und Minimum und Reset bestätigt sind, verlangt Strom vor der nächsten Freigabe eine neue Verbindung und einen neuen Klick. Eine reine Geräteablehnung mit eindeutiger Antwort sperrt die Verbindung für sich genommen nicht.

Für die verwendeten Befehle enthält die Indication genau drei Bytes ([FTMS §4.16.2.22, Tabelle 4.24][ftms]). Auf `80 05 01` folgt weder die Wattzahl noch eine laufende Nummer. Strom zählt die erste passende Antwort, auch wenn der Browser den Schreibzugriff erst danach ablehnt. Nur `01` bestätigt Erfolg. Ein reservierter Ergebniscode gilt bei passender Form als abgeschlossene Antwort mit unklarer Wirkung. Wie bei einer ausdrücklichen Ablehnung setzt das voraus, dass die Rolle pro Befehl nur eine Antwort sendet. Doppelte Antworten mit gleichem Opcode wären nicht unterscheidbar.

Verbinden, Wiederverbinden und „gestartet“-Meldungen der Rolle lösen nie einen Befehl aus. Nach einem Timeout verlangt [FTMP §4.4.14.3][ftmp] eine neue Verbindung. Die Norm lässt 30 s Zeit, Strom gibt nach 10 s auf. Dann entfällt auch die restliche Rückgabe. Das Trennen beendet laut FTMS die Steuererlaubnis. Einen neutralen Widerstand verspricht die Norm dabei nicht.

## Rückgabe

Bei einem Praxistest hielt die Rolle die letzte Leistungsvorgabe nach dem Ausschalten der Regelung noch mehrere Minuten. Ob sie `Reset` damals bestätigt hat, ist nicht belegt. **Dass die folgenden Schritte an der echten Rolle helfen, ist ebenfalls noch nicht belegt.** Die Norm lässt die Lücke zu: `Reset` setzt Steuerwerte auf „ihre jeweiligen Standardwerte“ und nennt als Beispiele Tempo und Neigung, nicht die Zielleistung (§4.16.2.2). Deshalb löst die Rückgabe das Ziel ab, solange die Erlaubnis noch besteht:

| Schritt | Befehl                                  | Bedingung                                                             | Zweck                                                                                                                                                      |
| ------- | --------------------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1       | `Set Target Power` mit dem Minimum      | Ein höheres Ziel kann wirken, keines ist unbeantwortet                | Hält die Rolle ihr letztes Ziel, dann das kleinste. Der Befehl hat in dieser Sitzung schon funktioniert und erhöht nie                                     |
| 2       | `Set Indoor Bike Simulation Parameters` | Merkmal Bit 13                                                        | Widerspricht der Zielleistung, die Rolle soll sie dann abbrechen (§4.16.2.22). Wind, Steigung, Roll- und Luftwiderstand sind null, also ohne gewollte Last |
| 3       | `Reset`                                 | immer                                                                 | Standardwerte, Ende der Erlaubnis                                                                                                                          |
| 4       | `Stop`                                  | nur nach abgelehntem `Reset` oder gescheitertem Schreibzugriff darauf | Hält an, hebt das Ziel aber nicht auf                                                                                                                      |

- **Jeder Befehl geht höchstens einmal hinaus,** erst nach der Antwort auf den vorigen und nur mit bestätigter Erlaubnis. `Start or Resume` gehört nie dazu. Lehnt die Rolle Schritt 1 oder 2 ab, geht es mit dem nächsten weiter. Scheitert der Schreibzugriff, folgt gleich `Reset`.
- **`Control Permission Lost` oder Fehlercode `05`** beendet die Rückgabe sofort mit `not-held`, die Verbindung bleibt. Nur während `Reset` zählt `0xFF` als dessen mögliche Folge, dann entscheidet die Antwort.
- **Schreibfrist von 3 s.** Sie beginnt bei der Rückgabe, auch wenn noch eine andere Antwort aussteht. Unmittelbar vor jedem Schreiben prüft Strom die Zeit seitdem. Beim Aufwachen zählt die längere Dauer aus `performance.now` und Wanduhr. Springt die Wanduhr vor, endet die Frist im Zweifel zu früh.
- **Langsame Rolle.** Das Minimum hat Vorrang. Würde Strom darauf verzichten, könnte die volle Last trotz bestätigtem `Reset` stehen bleiben. Die zusätzliche Simulation beginnt nur, wenn nach der letzten Antwortzeit noch drei Antworten in die Frist passen (Simulation, `Reset`, gegebenenfalls `Stop`).
- **Antwort auf das Minimum.** Für eine bereits gesendete Absenkung lässt Strom der Rolle bis zu 2 s Zeit, längstens bis 4 s nach Beginn der Rückgabe. Die regulären 3 s werden dabei nie verkürzt. So bleibt eine langsame Bestätigung möglich. Gibt die Rolle erst beim Trennen nach, kann die Last dadurch bis zu 1 s länger anliegen. Nach einer Ablehnung gilt sofort wieder die ursprüngliche Frist.
- **Antwort auf den Reset.** Kann nach den bisherigen Bestätigungen und Meldungen kein Ziel über dem Minimum mehr wirken, bekommt das bereits gesendete `Reset` mindestens 2 s für seine Antwort. Bei einem offenen Wattschritt und je 1,4 s Verzögerung geht das Minimum nach 1,4 s hinaus und das `Reset` nach 2,8 s. Dessen Bestätigung nach 4,2 s erhält die Verbindung. Bleibt sie aus, trennt Strom nach 4,8 s. Für einen anschließenden `Stop` gilt die ursprüngliche Frist. Eine verlängerte Wartezeit erlaubt keinen weiteren Schreibzugriff.
- **Kein eigenes Ziel nach fremdem Eingriff:** Meldet die Rolle einen Reset, den Sicherheitsschlüssel oder eine andere Vorgabe, folgt nur `Reset`. Das gilt auch, wenn die letzte Meldung vor dem Ausschalten ein fremdes Zielwatt war, und für alles, was erst während der Rückgabe kommt. Ein schon gesendeter Schritt lässt sich dann nicht zurückholen, der nächste entfällt.
- **Pause oder Stopp:** Beendet sie die Steuerung, ist das eigene Ziel nur unterbrochen und alle Schritte laufen. Kommt sie erst während der Rückgabe, entfallen weitere Schritte vor `Reset`.
- **Die Reihenfolge zählt.** Zwischen dem Schreiben des Minimums und seiner Bestätigung kann noch ein altes Wattziel eintreffen. Ein passendes einmaliges Echo im Echofenster bleibt unberücksichtigt. Andernfalls bleibt die gemeldete Last offen, bis die Rolle noch in diesem Schritt das Minimum meldet. Nach dessen Bestätigung zählt jeder höhere Wert als mögliche Restlast, auch innerhalb des Echofensters und nach der Rückgabe. Ein vorm ersten eigenen Ziel gemeldeter Wert zählt ebenfalls, sobald das erste `Reset` geschrieben ist und die Übernahme abbricht. Auch die Rückgabe eines so früh abgebrochenen Versuchs hört auf Eingriffe. Ein fremdes Ziel während der Rückgabe verhindert den automatischen Wiederantritt.
- **Verspätetes Echo der Simulation:** Nach dem eigenen `0x11` gilt genau eine Meldung `0x12` mit lauter Nullen bis zu 3 s lang als eigene, auch in der nächsten Sitzung. Jede weitere, spätere oder abweichende beendet die Steuerung. War es doch eine fremde Vorgabe, verlangt sie jedenfalls keine Last.
- **`uncertainW` bleibt beim alten Ziel,** wenn `Reset` scheitert, auch nach bestätigtem Schritt 1 oder 2.
- **`Stop` steht nicht vor `Reset`,** weil die Norm dafür nur das Anhalten verspricht. Das Ziel kann danach wieder wirken, und eine Rolle könnte im Halt keine Messwerte mehr senden.

### Ohne Nachweis

`Reset` allein belegt nicht, dass ein Ziel weg ist. **Konnte ein Ziel über dem Minimum wirken und hat die Rolle Schritt 1 nicht bestätigt, endet die Rückgabe trotz bestätigtem `Reset` mit `not-held` und `uncertainW`.** Das betrifft langsame Rollen, zwei Ablehnungen, einen gescheiterten Schreibzugriff und jeden fremden Eingriff vor Schritt 1.

- Ein als fremd gewerteter Eingriff **während** der Rückgabe führt immer zu `not-held`. Ist das eigene Ziel schon abgelöst, bleibt `uncertainW` leer oder nennt das gemeldete fremde Zielwatt.
- `WorkoutPermission.start()` lehnt danach mit `needs-reconnect` ab und schreibt nichts. Ein neuer Klick darf nach einem bestätigten Reset auf derselben Verbindung einschalten, sofern kein Schreibfehler ohne Antwort vorlag. Bei `stopped` oder `unconfirmed` muss zuerst eine neue Funkverbindung hergestellt werden. Eine neue Verbindung allein erteilt keine Freigabe und entfernt keine Restlastwarnung.
- Auch das `Reset` beim [Einschalten](#alte-ziele) löscht ein bekanntes Restziel nicht. Das tut erst das bestätigte neue Ziel. Scheitert das Einschalten dazwischen, bleibt die Warnung stehen.
- Ohne altes Ziel genügt `Reset` wie bisher.

**Grenzen:** Eine Bestätigung belegt die Annahme, nicht den Widerstand. „Soll abbrechen“ ist in der Norm eine Empfehlung. Ohne Bit 13 kann das Minimum der Rolle als Ziel stehen bleiben. Der Simulationsmodus hat je nach Rolle eine Grundlast, die mit dem Tempo steigt. Bei Funkabbruch ist keine Rückgabe möglich.

## Freigabe vor der Fahrt

`authorizeWorkout()` gibt mit einem Klick eine Obergrenze und genau ein Workout auf dieser Verbindung frei. Erst `start()` schreibt, also erst beim Antritt. `coast()` reserviert vor der Rückgabe einen einzelnen Wiederantritt.

Meldet die Rolle noch beim erneuten Einschalten null Watt, bricht `TrainerDrive` mit `interruptedStroke` ab und gibt den Widerstand sofort zurück. Ausschließlich ein bestätigter Reset ohne Restlast lässt dann die ursprüngliche Wartefrist weiterlaufen. Ein Abbruch durch die fahrende Person, ein fremder Eingriff oder eine abgelaufene Freigabe erlauben keinen weiteren Versuch.

Auch ein Eingriff zwischen Abbruch und der Antwort auf die erste Steueranfrage beendet den Wiederantritt. Meldet eine zuvor gesteuerte Rolle während dieser Anfrage ein anderes Wattziel, bleibt es als mögliche Restlast sichtbar. Hat die App weder Start noch eine Vorgabe gesendet und lässt sich die Freigabe nicht erneut bestätigen (`not-needed`), zeigt sie den abgebrochenen Wiedereinstieg an. Sie wartet dann auf einen neuen Klick.

**Frist:** Gewartet wird höchstens 90 s (`pedalWindowMs`), ab dem Klick und ab `coast()`. `performance.now` kann im Ruhezustand stehen bleiben, deshalb zählt auch hier zusätzlich die Wanduhr und davon der spätere Wert. Danach folgt `expired`. Springt die Wanduhr vor, endet die Frist im Zweifel zu früh. Steht `performance.now` still und wird zugleich die Wanduhr zurückgestellt, ist die Pause nicht erkennbar.

**Eingriff während des Wartens:** Jede fremde Statusmeldung hebt die Freigabe endgültig auf. `revoked` nennt den Grund sofort. Das nächste `start()` schreibt nichts und lehnt damit ab. Danach hilft nur ein neuer Klick, neu verbinden ist nicht nötig.

| Meldung                                                           | `code` von `start()` |
| ----------------------------------------------------------------- | -------------------- |
| Sicherheitsschlüssel (`0x03`), Pause oder Stopp (`0x02`)          | `stopped-on-device`  |
| Reset (`0x01`)                                                    | `reset-on-device`    |
| Jede andere Vorgabe oder ein Spin-down (`0x05` bis `0x15`)        | `overridden`         |
| `Control Permission Lost` (`0xFF`)                                | `permission-lost`    |
| Funkabbruch. Auf der neuen Verbindung gibt es keine Freigabe mehr | `disconnected`       |

- **Auch in `start()` selbst** gilt das weiter. Vor dem eigenen `Reset` beendet jede fremde Meldung den Versuch, nach seiner Antwort auch eine Pause oder der Entzug der Erlaubnis. Bei einem manuellen Klick zählen Meldungen vor der ersten Erlaubnis noch zur vorherigen Sitzung. Der Sicherheitsschlüssel beendet jeden Versuch, sobald Strom die Meldung empfängt. Ein unmittelbar nach einer erteilten Erlaubnis gemeldeter Entzug verhindert in beiden Fällen jeden weiteren Befehl.
- **Eigene Echos** gelten jeweils einmal für höchstens 3 s. Dazu zählen das gesendete Wattziel bis zur Bestätigung des Minimums oder bis zum Ende der Steuerung, das Minimum selbst, `0x01` nach dem letzten `Reset`, die Simulation mit lauter Nullen und von `Reset` wiederhergestellte Vorgaben ohne Last. Ein früheres höheres Ziel im Wartezustand hebt die Freigabe auf.
- Während einer Rampe darf die Rolle noch die vorige Stufe melden. Bei der Rückgabe endet diese Toleranz. Weicht die letzte Meldung beim Anhalten auch nur um 1 W von der bestätigten und der gerade gesendeten Vorgabe ab, braucht der Wiederantritt einen neuen Klick. Ausgenommen ist ein passendes eigenes Echo. Während der Rückgabe gilt das auch für wiederholte oder verspätete Meldungen desselben Werts. Strom lässt dann weitere Vorgaben aus und sendet nur noch `Reset`.
- Die Reihenfolge zählt. Meldet die Rolle bei 180 W zunächst 175 W und bestätigt dann eine **danach gesendete** Änderung auf 120 W, senkt Strom beim Ausschalten wie gewohnt ab. Eine Meldung nach dem Schreiben prüft Strom weiter auf einen fremden Eingriff.
- Beispiel für die umgekehrte Reihenfolge. Strom sendet bei 180 W das neue Ziel von 90 W. Die Rolle meldet nach 399 ms wieder 180 W und bestätigt nach 400 ms den Befehl für 90 W. Die 180 W widersprechen dem neuen Ziel ab dem Zeitpunkt der Meldung. Beim Ausrollen braucht es eine neue Freigabe. Scheitert die Rückgabe, nennt die Warnung die möglichen 180 W. Ein einzelnes rechtzeitiges eigenes Echo lässt dagegen die normale Rückgabe zu. Auch in diesem Fall bleibt der höhere Wert für eine fehlgeschlagene Rückgabe erhalten.
- Geht „Aus“ noch vor der Antwort ein, zählt weiterhin die tatsächliche Bestätigung. Bei einer Ablehnung bleibt der früher gemeldete Wert als mögliche Last erhalten. Nach einer bestätigten neuen Vorgabe darf eine alte Meldung allein die Steuerung auch später nicht beenden. Derselbe Wert nach dem Schreiben ist eine neue Meldung.
- Wiederholte fremde Wattziele können trotz bestätigter eigener Befehle von einer zweiten Steuerung stammen. Während einer Rampe gilt ab der ersten Abweichung eine **gemeinsame Frist von zehn Sekunden**. Drei Sekunden ohne weiteren Widerspruch nach Rückkehr zu einer eigenen Vorgabe beenden die Serie. Ein einzelner überholter Wert allein löst diese Sperre nicht aus.
- Eine Antwort auf einen **vor** der Meldung gesendeten Befehl verschiebt die drei Sekunden nicht. Ein passender Status genau bei Ablauf kommt zu spät. Strom prüft zuerst die bisherige Frist und berücksichtigt das neue Paket bei der Rückgabe.
- Sendet Strom **nach** der Meldung einen Befehl und lehnt die Rolle ihn ab, gilt die ursprüngliche Frist weiter. Bei Erfolg zählt die Bestätigung sofort. Eine neuere Abweichung hat ihre eigene Frist, auch wenn sie im selben Moment wie die Antwort eintrifft.
- Jede Frist beginnt mit der zugehörigen Meldung. Strom prüft die Zeit seit dieser Meldung getrennt auf der laufenden Uhr und auf der Systemuhr. Die zuerst erreichte Grenze gilt auch dann, wenn der Mac geschlafen hat oder seine Uhr korrigiert wurde.
- Vor jedem weiteren aktiven Schreibzugriff prüft Strom die Fristen erneut. Bei Ablauf sperrt es auch den Wiederantritt, wartet auf eine schon ausstehende Antwort und gibt die Steuerung per `Reset` zurück. Das höchste gemeldete Ziel der abgelaufenen Serie bleibt für die Warnung erhalten. Ein bestätigter `Reset` belegt keine mechanische Entlastung.
- Beim Ausrollen kann Strom den Wiederantritt nach einem einzelnen, rechtzeitigen Echo einer früheren Stufe vormerken. Erst die bestätigte Entlastung und Rückgabe erlauben ihn. Schlägt die Rückgabe fehl, zählt die höhere Stufe weiterhin für die Warnung.
- Meldet die Rolle einen Anstieg von 25 auf 30 W und lehnt diesen Befehl anschließend ab, können trotzdem 30 W anliegen. Bei einem eigenen Echo und weiter gültiger Erlaubnis versucht Strom die Absenkung auch dann, wenn der Klick auf „Aus“ noch vor der Antwort lag. Ohne bestätigte Absenkung bleibt der Warnhinweis erhalten. Bei einem fremden Eingriff oder entzogener Erlaubnis schreibt Strom kein weiteres Wattziel.
- Meldet die Rolle während der Absenkung etwa erst 30 W und dann das angeforderte Minimum von 25 W, klärt dessen Bestätigung die mögliche Restlast. Die Sperre für den automatischen Wiederantritt bleibt bestehen. Fehlt die Bestätigung, bleibt die höhere mögliche Last in der Warnung.
- **„Gestartet“ (`0x04`)** hebt nichts auf. Eine Rolle kann es allein deshalb melden, weil wieder getreten wird.

**Grenzen:**

- **Vor dem ersten `start()` auf einer Verbindung hört das Modul die Rolle nicht.** Der Status (`2ADA`) lässt sich nur abonnieren, nicht nachträglich lesen. Das Abonnieren schreibt in die Rolle (CCCD) und kann einen Kopplungsdialog öffnen, vor dem Antritt ist beides ausgeschlossen. Ein Eingriff in dieser Zeit bleibt unbemerkt. `start()` fordert dann die Steuerung an und sendet `Reset` vor dem ersten Ziel, erkennt den früheren Eingriff aber nicht. Hat eine frühere Sitzung derselben Verbindung den Status schon abonniert, gilt der Schutz ab dem Klick.
- Meldet die Rolle einen Eingriff nicht, etwa die Übernahme durch eine zweite App, erfährt das Modul davon nichts. Es bleibt die Ablehnung von `Request Control` (`denied`).
- Statusmeldungen nennen keinen Urheber. Ein fremder Reset kann deshalb bis 3 s nach dem eigenen als dessen Echo durchgehen, sofern dieses noch aussteht. Dasselbe gilt für ein gleiches Zielwatt und für Vorgaben ohne Last. Während die Antwort auf `Reset` aussteht, können Pause und `0xFF` dessen Folge sein. Meldet die Rolle dagegen eine Last oder das Ziehen des Sicherheitsschlüssels, erlischt die Freigabe. Die App zeigt dazu einen Hinweis, auch ohne bekannte Wattzahl.
- Umgekehrt braucht eine Rolle, die beim Ausrollen selbst „angehalten“ meldet, `0xFF` erst nach der Antwort auf `Reset` sendet oder eine Vorgabe mit Last wiederherstellt, nach jeder Tretpause einen neuen Klick.

## Alte Ziele

Eine Rolle kann ein Ziel über das Trennen hinaus behalten, `Start or Resume` würde es wieder wirksam machen. Das kann auch von einem neu geladenen Tab oder einer anderen App stammen. Deshalb beginnt **jedes** Einschalten so, immer erst nach dem Klick:

1. `Request Control`, denn `Reset` verlangt die Erlaubnis.
2. `Reset`. Setzt die Vorgaben auf Standardwerte und beendet die Erlaubnis (§4.16.2.1, §4.16.2.2).
3. Erneut `Request Control`. Fehlt noch die separate Statusmeldung des Resets, wartet Strom bis zu zwei Sekunden ab der Antwort, höchstens drei Sekunden ab dem Schreiben von `Reset`. Eine passende Meldung beendet die Wartezeit sofort. Die Frist ist eine Wahl für den Start, keine gemessene Geräteeigenschaft.
4. Vor `Start or Resume` und nochmals vor dem neuen Ziel prüft Strom die Freigabe und die aktuellen Messwerte. Während der Wartezeit kann jederzeit abgebrochen werden.

Ohne bestätigtes `Reset` endet das Einschalten vor `Start or Resume` mit `failed`. Eine Rolle, die `Reset` nicht unterstützt, lässt sich mit Strom also nicht steuern. Sie ließe sich auch nicht verlässlich ausschalten. Bei einer solchen Ablehnung bleibt die erteilte Erlaubnis bis zum Trennen bestehen und kann andere Apps blockieren.

**Offen:** Bestätigt eine Rolle `Reset`, ohne ihr Ziel aufzuheben, kann `Start or Resume` nach einem Funkabbruch kurz das alte Ziel wecken, bis das neue ankommt. Nach einer vollständigen [Rückgabe](#rückgabe) ist höchstens das Minimum übrig.

Vor dem ersten Ziel zählt nur ein passendes Reset-Echo innerhalb von 3 s ab dem Schreiben. Beim Wiederantritt beendet ein weiterer oder späterer Reset den Versuch. **Ab dem Schreiben des ersten Wattziels beendet jeder Reset die Regelung**, auch wenn er noch vom Einschalten stammen könnte. Eine Pause und ein Entzug der Erlaubnis können jeweils einmal vor der Reset-Antwort zu diesem Reset gehören. Die Antwort selbst beendet diese Ausnahme sofort. Eine kurze Meldung der Standard-Widerstandsstufe mit einem Datenbyte ist einmal bis zur zweiten Erlaubnis im selben Echofenster zulässig. Eine neue Last beim Wiederantritt erfordert einen neuen Klick.

Bis zur ersten Zielbestätigung merkt sich Strom die höchste mögliche gemeldete Last. Während der anfängliche Reset noch läuft, kann die Rolle erst ihren alten Wert und dann das Minimum melden. Nach der Reset-Antwort genügt ein Statuspaket allein nicht mehr. Meldet die Rolle zum Beispiel 280 W und bleibt der erste Befehl für 60 W unbestätigt, warnt Strom auch nach einem Echo von 60 W weiter vor 280 W. Ein bestätigtes neues Ziel oder eine bestätigte Absenkung mit erfolgreicher Rückgabe löst die Warnung ab.

## Andere Bluetooth-Zugriffe

Während der Steuerung ruht die ergänzende CPS-Suche und wird danach nachgeholt. Fehlt der Rolle die Trittfrequenz über FTMS, kommt sie in dieser Zeit also nicht über CPS. Eine schon hängende Suche verzögert das Einschalten um höchstens 5 s und kann später nicht zwischen zwei Befehle geraten.

## Pflichten der App

- **Doppelklick und gehaltene Taste abfangen.** Ein zweiter echter Klick auf einen Umschalter schaltet nach „Aus“ sofort wieder ein. Das Modul kann ihn nicht von einer Absicht unterscheiden.

- Bei Pause, Fahrtende, Rückblick, Trainerwechsel und veralteten Leistungswerten `release()` aufrufen. Dieses Modul kennt weder Workout noch Messwertalter.
- `PowerControlError.inherited` kennzeichnet Watt aus einer früheren Fahrt, wenn der neue Versuch weder Start gesendet noch eine Last festgestellt hat. Eine solche Warnung bleibt der ursprünglichen Fahrt zugeordnet. Beim Verlassen während des Einschaltens liefert `activationW` die bereits bekannte mögliche Last bis zum ersten Sitzungsstatus.
- `uncertainW` nach dem Ende als möglichen Restwiderstand anzeigen, auch bei `stopped`.
- [TrainerDrive](../training/trainerDrive.ts) merkt sich Restziele **pro Rolle**. Nur ein bestätigtes Ziel, `onReset` oder das Ergebnis `reset` derselben Rolle löscht ihren Eintrag. `not-held` mit `uncertainW` zeigt es als mögliche Restlast an. `uncertainW` bleibt dort eine einzelne Zahl, das höchste mögliche Restziel aller Rollen. Bei `uncertainTargets` kennzeichnet `connected` die aktuell verbundene Rolle. `latest` bleibt auch bei einem Funkabbruch für die zuletzt verwendete Rolle gesetzt. Erst nach dem Wechsel auf eine andere steuerbare Rolle ordnet die Anzeige alte Restziele einem anderen Gerät zu.
- **Bewusstes Koppeln** über `TrainerDrive.pair()` melden, Funkabbruch und Demo über `connect(undefined)`. Eine gekoppelte Nur-Lese-Verbindung (CPS, Mac-Suche) trägt kein `trainer`, kann also dieselbe oder eine andere Rolle sein. `latest` ist danach `undefined` und die Anzeige spricht neutral von einer „zuvor gesteuerten Rolle“. Restziele und `handback` bleiben erhalten, nur der Rat zum Neuverbinden entfällt. Eine unbestätigte Rückgabe ohne bekannten Wattwert bleibt als neutrale Warnung stehen.
- Das Modul kann die Verbindung selbst beenden. `onDisconnect` deshalb nicht als reinen Funkabbruch melden, wenn `onChange` zuvor `unconfirmed` nannte.
- Das Ereignis des Einschalters übergeben, nicht das eines beliebigen anderen Klicks. Die Absicht hinter einem Klick kann das Modul nicht prüfen.
- Die Fristen laufen über Browser-Timer. In einem Hintergrundtab können sie sich verzögern.
- Beim Schließen des Tabs endet nur die Verbindung. Ein `Reset` ist dann nicht garantiert.
- **Beim Neuladen** kann die Seite verschwinden, bevor die Rolle antwortet. Ab dem Beginn der Rückgabe merkt sich der Tab deshalb für jede offene Fahrt die ausstehende Bestätigung oder das höchste mögliche Restziel. Das erneute Koppeln allein klärt diesen Hinweis nicht. Erst eine bestätigte neue Vorgabe ersetzt ihn. Ob es dieselbe Rolle ist, kann Strom nach dem Neuladen nicht feststellen. Beim Speichern, Verwerfen oder Löschen endet der Eintrag für diese Fahrt. In anderen Tabs oder bei blockiertem Sitzungsspeicher fehlt der Hinweis möglicherweise. Die Freigabe zur Steuerung gilt in keinem Fall weiter.
- **Ohne Kadenzsensor** funktioniert die Übertragung unverändert. Fällt die Trittfrequenz, erhöht eine Rolle im ERG-Betrieb jedoch den Widerstand, bis Weitertreten kaum möglich ist. Dieses Modul erkennt das nicht. Die Oberfläche braucht einen jederzeit erreichbaren Ausschalter.
- Der Control Point verlangt eine verschlüsselte Verbindung (FTMS §4). Der erste Zugriff kann deshalb einen Kopplungsdialog des Betriebssystems öffnen.

## Mac-Suche: nur Lesen

Der [lokale Helfer](../../native/mac-ble/README.md) abonniert ausschließlich Messwerte und hat bewusst keinen Schreibweg. Verbindungen darüber tragen kein `powerControl`. Zum Steuern die Rolle in Chrome verbinden.

## Abnahme an der Rolle

Erst nach ausdrücklicher Freigabe, zuerst im Stand, andere Trainings-Apps getrennt. Befehle, Antworten und Statusmeldungen samt Abständen hält das [Rollenprotokoll](./README.md#rollenprotokoll) fest:

1. `inspect()` ausführen, Leistungsbereich und Modell notieren. Bei `supported: false` endet die Abnahme.
2. Mit niedrigem Ziel (etwa 80 W) einschalten. Kopplungsdialog, Antwort auf `Start or Resume` und Antwortzeiten festhalten. Nimmt die Rolle `Reset` und danach ein zweites `Request Control` an? Meldet sie danach verspätet `0x01` oder `0xFF`, endet das Einschalten fälschlich. Dauert das Einschalten nahe 8 s oder eine Antwort nahe 3 s, die Fristen anpassen.
3. Bei ruhigem Tritt 80, 120, 100 W setzen. Die gemessene Leistung muss folgen, `confirmedW` allein genügt nicht. Eigene Statusmeldungen der Rolle notieren: Meldet sie zu Zielwatt auch Widerstandsstufen, beendet das die Steuerung fälschlich mit `overridden`.
4. `release()` im Tritt: Fällt der Widerstand ab und kommen weiter Messwerte? Danach stehen bleiben und nach 10 s und 60 s ruhig wieder antreten. Fühlt sich die Rolle frei an und folgt die gemessene Leistung dem Tritt? Zeigt sie im Stillstand weiter Watt, wiederholt sie nur den letzten Messwert. Dasselbe beim Trennen, beim Schließen des Tabs, bei ausgeschaltetem Bluetooth und bei gezogenem Netzstecker.
5. Aufhören zu treten, dann langsam wieder antreten. Meldet die Rolle dabei „angehalten“, endet die Steuerung und braucht einen neuen Klick. Nach der Rückgabe in einer Tretpause alle Statusmeldungen samt Abstand zu `Reset` notieren: Kommen eigene Echos später als 3 s oder doppelt, wird der [Wiederantritt](#freigabe-vor-der-fahrt) fälschlich abgelehnt.
6. Mit sinkender Trittfrequenz prüfen, wie stark die Rolle zuzieht und ob der Ausschalter rechtzeitig hilft.
7. Eine zweite App verbinden und die Steuerung übernehmen lassen. Strom muss das Ende melden und darf nicht zurückgreifen.
8. Bei laufendem Ziel die Verbindung kappen, neu verbinden und noch nicht einschalten: Behält die Rolle das alte Ziel? Danach mit niedrigem Ziel einschalten, der Widerstand darf dabei nicht kurz ansteigen.

**Offene Grenze:** Hält ein anderer Tab oder eine andere App die Funkverbindung offen, beendet das Trennen hier sie womöglich nicht. Eine verspätete Antwort auf ein altes Ziel ließe sich dann nicht von der auf ein neues unterscheiden, da FTMS-Antworten den Wert nicht nennen.

## Quellen

Rückgabe am 28.12.2026 am Wortlaut von FTMS 1.0.1 geprüft (§4.16.1, §4.16.2.1, §4.16.2.2, §4.16.2.6, §4.16.2.9, §4.16.2.18, §4.16.2.22). Zum Vergleich: [IndoorWarior][iw] wechselt beim Ausschalten ebenfalls in die Simulation und sendet nur ohne dieses Merkmal `Reset`. Für das beobachtete Verhalten der Rolle fehlt eine Bestätigung durch den Hersteller.

Am 27.12.2026 in der offiziellen HTML-Fassung gelesen: [FTMS 1.0.1][ftms] §4.3, §4.14, §4.16, §4.17 und [FTMP 1.0.1][ftmp] §4.4.14, §4.7, §6. Feldformat von `2AD8` laut [GATT Specification Supplement][gss].

`npx vitest run src/sensors/power.test.ts` prüft gegen eine simulierte Rolle, die Indications, Erlaubnis und einen einzelnen offenen Befehl erzwingt.

[ftms]: https://www.bluetooth.com/specifications/specs/html/?src=ftms-v1-0-1_1756429637/FTMS_v1.0.1/out/en/index-en.html
[ftmp]: https://www.bluetooth.com/specifications/specs/html/?src=FTMP_v1.0.1/out/en/index-en.html
[iw]: https://github.com/gbram895/IndoorWarior/blob/fde93c3315cf29e288b2a63ebdd7169627f9c2e1/web/index.html
[gss]: https://bitbucket.org/bluetooth-SIG/public/src/main/gss/org.bluetooth.characteristic.supported_power_range.yaml
