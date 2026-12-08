# Anleitung

Details zur Bedienung. Kurzüberblick und Installation: [README](../README.md).

## Tablet oder Handy verbinden

Im Fenster auf „Verbinden“ (oder Tray, „Gerät verbinden“) und den QR-Code mit dem Handy scannen. Das Gerät muss im selben WLAN sein wie der PC. Fragt die Windows-Firewall nach Netzwerkzugriff, für **private Netzwerke** erlauben.

Einstellungen, Zugangsschlüssel und Loadouts liegen unter `%APPDATA%\BlackHalo` (Ordner öffnen über das Tray-Menü) und bleiben bei Updates und beim Deinstallieren erhalten. Eigene Einstellungen gehören in `%APPDATA%\BlackHalo\config\local.json`.

## Tasten anpassen

Controls ist im Standard **aus** (nicht im Menü, das Tool sendet keine Tasten). Einschalten unter **Einstellungen**, Abschnitt **Allgemein** (gilt für LIVE und PTU gleich); ein Eintrag in der lokalen Config (`"modules": { "controls": { "enabled": … } }`) überstimmt den Schalter. Tasten gehen immer nur an **StarCitizen.exe**; das Ziel ist fest und nicht einstellbar.

Buttons legt man am einfachsten direkt auf der Controls-Seite an, ändert und löscht sie dort (siehe [Buttons anlegen, ändern, löschen](#buttons-anlegen-ändern-löschen-je-profil)), auch vom Handy aus. Die Liste `buttons` unter `modules.controls` in der Config ist nur noch die **Vorgabe**: Sie gilt, bis auf der Seite zum ersten Mal ein Button angelegt, geändert, gelöscht oder eine Vorlage geladen wird. Ab dann gilt je Profil die Datei `buttons-live.json` bzw. `buttons-ptu.json` im Datenordner, und eine Änderung der Config-Liste wirkt nicht mehr. In der lokalen Config (`%APPDATA%\BlackHalo\config\local.json`) ersetzt `buttons` die Standardliste komplett:

```json
{
  "modules": {
    "controls": {
      "buttons": [
        { "id": "landing-gear", "label": "Fahrwerk", "key": "n" },
        { "id": "eject", "label": "Aussteigen", "key": "y", "hold": 1500 },
        { "id": "power", "label": "Energie", "key": "ralt+u" }
      ]
    }
  }
}
```

- **`key`:** eine Taste oder Kombination mit `+`, höchstens 4 Tasten. Namen wie in Star Citizens Keybinds (US-Layout): `a`–`z`, `0`–`9`, `f1`–`f24`, `lalt`/`ralt`, `lctrl`/`rctrl`, `lshift`/`rshift`, `space`, `enter`, `tab`, `escape`, `up`/`down`/`left`/`right`, `np_0`–`np_9`, `np_add` usw. (vollständige Liste in `src/modules/controls/input/keys.ts`). Kurzformen: `alt`, `ctrl`/`strg`, `shift`, `esc`. Gesperrt sind Kombinationen, die Windows selbst verarbeitet statt Star Citizen: Alt+Tab, Alt+Esc, Alt+F4, Alt+Leertaste, Strg+Esc, Strg+Umschalt+Esc und Strg+Alt+Entf (auch mit rechter Alt-/Strg-Taste). Solche Buttons lehnt die Seite ab, in der Config oder einer Datei fallen sie mit Warnung im Log weg.
- **US-Layout heißt:** Es zählt die Position der Taste, nicht die Beschriftung. Auf einer deutschen Tastatur ist `z` die Taste mit dem „Y“ und umgekehrt. Genau so erwartet es das Spiel.
- **`hold`:** Taste so viele Millisekunden halten (für Aktionen, die im Spiel „halten“ verlangen). Ohne `hold` gibt es einen kurzen Druck (50 ms).
- **Ziel:** Tasten gehen nur an `StarCitizen.exe`, fest eingebaut. Ein früher möglicher Eintrag `target.process` (z. B. `notepad.exe` zum Testen) wird ignoriert, das Log meldet das beim Start einmal als Warnung.
- **`action`:** Aktionsname des Spiels (z. B. `v_lights`) für den Treiber `game-action`. Ein Knopf kann `key` und `action` zugleich haben. Der Name besteht aus Kleinbuchstaben, Ziffern und `_`.
- **`state`:** Zeigt am Knopf einen Telemetrie-Wert an (nur Anzeige, löst nie etwas aus). Erlaubt sind die Felder aus `BUTTON_STATE_FIELDS` (`src/modules/controls/telemetry/model.ts`).
- **`driver`:** `game-action` (Standard unter PTU: Befehle gehen über die Schnittstelle des Spiels, keine Tasten), `keys`/`auto` (unter Windows echte Tasten, sonst `mock`), `windows` oder `mock` (nur protokollieren). Es gibt **kein Ausweichen**: Ist das Spiel mit `game-action` nicht erreichbar, kommt eine Meldung, es werden nie ersatzweise Tasten gesendet. Ein Knopf ohne `action` lässt sich mit `game-action` nicht drücken.
- **Gesperrte Aktionen:** `v_eject`, `v_emergency_exit`, `v_self_destruct` und jeder Name, der `eject`, `self_destruct` oder `emergency_exit` enthält, lassen sich nicht eintragen. Steht so eine Aktion in der Config, startet das Modul nicht; im Button-Dialog lehnt der Server sie ab. Die Sperre ist fest im Programm und gilt für jeden Treiber.
- **„nicht verfügbar“ am Knopf:** Das Spiel bietet die Aktion nicht an (Spielversion geändert oder Name falsch).
- Feintuning, nur falls nötig: `tapMs` (Dauer eines kurzen Drucks), `comboGapMs` (Pause zwischen den Tasten einer Kombination), `focusSettleMs` (Wartezeit nach dem Wechsel ins Spiel).

**So kommt der Tastendruck an:** Vor jedem Druck prüft das Tool, ob das Zielprogramm im Vordergrund ist, und holt es notfalls nach vorn (auch aus der Minimierung). Gelingt das nicht oder läuft es nicht, wird **nichts** gesendet, und die Oberfläche zeigt eine Meldung. Tasten landen nie in einem anderen Fenster. Mehrere Drücke laufen strikt nacheinander. Mehr als 5 wartende werden abgelehnt.

**Wichtig:** Läuft Star Citizen bzw. der RSI Launcher **als Administrator**, lässt Windows Tastendrücke von normalen Programmen nicht durch (ohne Fehlermeldung). Dann das Spiel normal starten, nicht als Administrator.

Ein Knopfdruck ist genau eine Tastenaktion bzw. ein Befehl, wie bei einem Stream Deck. Keine Automatik, keine Wiederholungen, keine Verbindung zwischen Texterkennung und Tastendrücken. Das Tool liest keinen Spielspeicher, schleust nichts ins Spiel ein und ändert keine Spieldateien. Tasten gehen über die normale Windows-Schnittstelle (`SendInput`).

### Buttons anlegen, ändern, löschen (je Profil)

Buttons gelten je Profil (LIVE/PTU) für **alle Geräte** gleich: Ein Button, den man am Handy anlegt, erscheint auch am PC und am Tablet (an einem freien Platz). Wo er liegt und wie groß er ist, bleibt je Gerät (siehe unten). Alles geht nur im Bearbeiten-Modus (**Anordnen**); dabei wird **nie** etwas ans Spiel gesendet, auch nicht beim Erfassen einer Taste.

- **Neu:** **Element hinzufügen** → **Button**. Im Dialog:
  - **Beschriftung:** 1 bis 40 Zeichen, reiner Text (keine Steuer- oder unsichtbaren Zeichen, auch keine, die wie Leerraum aussehen). Emoji gehen, auch zusammengesetzte wie 👨‍👩‍👧. Lange Beschriftungen kürzt der Button auf zwei bis drei Zeilen („…“), damit „Halten · 1,5 s“ darunter sichtbar bleibt.
  - **Taste:** Namen eintippen (z. B. `n`, `lalt+n`, `f1`, `np_1`; Kurzformen wie `alt+n` oder `Strg+Entf` werden umgerechnet) oder **Taste drücken** antippen und die Taste bzw. Kombination auf der Tastatur drücken (am Handy mit Bluetooth-Tastatur). Unter dem Feld steht, was gesendet wird, z. B. „Gesendet wird `lalt+z` (gedrückt: Alt + Y)“: Es zählt die Position der Taste wie im Spiel (US-Layout), deshalb ist die deutsche „Y“-Taste `z`. **Esc** bricht die Erfassung ab (der Dialog bleibt offen); Tab, Alt und Entf lassen sich erfassen. Nicht sendbare Tasten (z. B. Windows-Taste) meldet das Feld. Ein Modifikator allein (z. B. nur `lalt`) geht auch: drücken und loslassen.
  - **Halten (ms):** optional, 10 bis 10000; leer = kurzer Druck. Nötig für Aktionen, die im Spiel „lang drücken“ verlangen (z. B. Autolandung, NAV/SCM-Wechsel: 500 ms).
  - **Zustand anzeigen:** optional, nur Anzeige aus der Telemetrie (z. B. Fahrwerk ausgefahren).
  - **Spiel-Aktion:** optional, nur für den Treiber `game-action` (PTU), z. B. `v_lights`.
  - **Symbol** und **Form** (siehe unten).
- **Ändern:** Button anwählen, im Werkzeug darunter den **Stift**, oder Doppelklick, oder mit der Tastatur Enter bzw. F2. Änderungen gelten sofort für alle Geräte.
- **Löschen:** Button anwählen und im Werkzeug den **Papierkorb** (oder Entf bzw. Rücktaste). Zwei Wege:
  - **Nur auf diesem Gerät ausblenden:** Der Button verschwindet nur hier (z. B. am Handy, wenn der Platz knapp ist); andere Geräte behalten ihn. Gespeichert mit **Fertig**, **Abbrechen** holt ihn zurück. Wieder zeigen: **Element hinzufügen** → **Ausgeblendete Buttons** → **Einblenden**.
  - **Überall löschen …:** löscht den Button im Profil für alle Geräte, nach einer Rückfrage. Das gilt sofort; **Abbrechen** holt ihn nicht zurück.
- **Formen:** **Eckig** (Standard, abgeschrägte Ecke), **Schräg** (Parallelogramm), **Rund** (Kreis bei quadratischer Größe, sonst Pille) und **Abgerundet**. Geklickt wird nur innerhalb der sichtbaren Form; außerhalb (z. B. in den Ecken eines runden Buttons) passiert nichts. Platz und Überlappung rechnet die Anordnung weiter mit dem Rechteck um die Form, deshalb können sich zwei Buttons auch mit Formen nie überlagern. Einen Kreis bekommt man, indem man den Button quadratisch zieht (z. B. 6×6 Zellen). Eigene Formen mit Aussparungen und Bögen: siehe [Eigene Button-Formen (experimentell)](#eigene-button-formen-experimentell).
- **Höchstens 64 Buttons** je Profil.

**Vorlagen** (**Vorlage laden …** in der Werkzeugzeile): fertige Sätze mit der **Standardbelegung** von Star Citizen (Tastatur):

| Vorlage | Buttons |
|---|---|
| Flug & Landung | Fahrwerk `n`, Landeerlaubnis `lalt+n`, Autolandung `n` (500 ms halten), VTOL `k`, Lichter `l`, Flugbereit `ralt+r`, Energie an/aus `u`, Entkoppelt `c`, NAV/SCM `b` (500 ms halten), Sternenkarte `f2` |
| Kampf | Gimbal-Modus `g`, Zielart wechseln `ralt+g`, Täuschkörper `h`, Störsender `j`, Raketen +1 `g` (im Raketenmodus), Raketen zurück `lalt+g`, Ziel lösen `lalt+t`, Schilde an/aus `o`, Waffen an/aus `p`, Energie Waffen + `f5`, Energie Schilde + `f7`, Energie zurück `f8` |
| Mining | Mining-Modus `m`, Scan-Modus `v`, Radar-Ping `tab`, Modul 1–3 `lalt+1`–`lalt+3`, Fracht abwerfen `lalt+j`, Lichter `l` |
| Salvage & Fracht | Salvage-Modus `m`, Scan-Modus `v`, Gimbal-Modus `g`, Gimbal zurück `lalt+g`, Alle Köpfe `lalt+s`, Kopf links/rechts `lalt+a`/`lalt+d`, Strahl links/rechts `ralt+a`/`ralt+d`, Zerbrechen `ralt+w`, Zersetzen `ralt+s`, Halterungen `ralt+k` |

- **Hinzufügen** ergänzt nur, was fehlt: Ein Button mit derselben Spiel-Aktion (oder derselben Taste, wenn einer keine Aktion hat) wird übersprungen.
- **Ersetzen …** löscht nach einer Rückfrage alle Buttons des Profils (auf allen Geräten) und legt die der Vorlage an.
- Neue Buttons bekommen freie Plätze ohne Überlappung, zusammen als geschlossener Block in Reihen (nicht einzeln in Lücken verteilt). Nach **Ersetzen** liegen sie wie bei der automatischen Anordnung oben links, wenn dort Platz ist, sonst als Block darunter bzw. daneben. Die Anordnung wird wie immer mit **Fertig** gespeichert; andere Geräte legen neue Buttons genauso ab.
- Quelle der Belegung: die Standard-Belegungsdatei des Spiels (`defaultProfile.xml`) aus Star Citizen 4.10.2, gegengeprüft mit 4.7; Details in `src/modules/controls/data/presets.json`. **Nicht** in den Vorlagen, weil standardmäßig auf der Maus oder nicht eindeutig: Quantum-Sprung (linke Maustaste lang), Mining-Laser und Laserart (Maus), Raketen abfeuern (Maus), Andocken (`ralt+n` ist zugleich „Ladezone anfragen“), Ziele durchschalten (gleiche Taste für Weiter und Zurücksetzen), Türen (standardmäßig ohne Taste). Wer die Belegung im Spiel geändert hat, passt die Tasten danach im Button-Dialog an.

### Controls-Seite frei anordnen (je Gerät)

Auf der Seite „Controls“ ist die ganze Fläche unter dem Seitenkopf frei belegbar, ähnlich wie in einem CAD-Programm, am PC, am Tablet und am Handy. Jeder Button, die **Rückmeldung** und unter PTU mit Telemetrie die **Instrumente** (Statuszeile und Anzeigen) und das **Schiff** sind eigene Rechtecke, die sich frei verschieben und in der Größe ändern lassen. Dazu kommen **Überschriften** und **Trennlinien** zum Gliedern. Der Inhalt passt sich an die Größe an; ist ein Rechteck zu klein, scrollt sein Inhalt.

Die Anordnung ändert nur Lage und Aussehen. Welche Taste oder Aktion ein Button auslöst, steht in der Button-Liste des Profils (siehe oben, gilt für alle Geräte); ausgeblendete Buttons gehören zur Anordnung des Geräts.

**Anordnen** (oben rechts) startet den Bearbeiten-Modus. Ein feines Raster (24 px) wird sichtbar, alles rastet darauf ein. Im Bearbeiten-Modus wird **nie** etwas gesendet, auch nicht per Klick, Antippen oder Enter. **Fertig** speichert, **Abbrechen** verwirft alles seit dem Start des Bearbeitens.

- **Verschieben mit der Maus:** Element irgendwo anfassen und ziehen. **Größe:** am rechten Rand, am unteren Rand oder an der Ecke unten rechts ziehen.
- **Verschieben per Touch (Handy, Tablet):** am Griff oben links (⠿) ziehen oder das Element etwa eine halbe Sekunde gedrückt halten, bis es orange umrandet ist, und dann ziehen. Einfach wischen scrollt die Seite wie gewohnt, auch im Bearbeiten-Modus. **Größe per Touch:** Element antippen (es wird orange umrandet), dann erscheinen am rechten Rand, am unteren Rand und an der Ecke große Griffe, die etwas über den Rand ragen. Sie erscheinen nur am gewählten Element, damit sie keine Nachbarn verdecken. Am Handy und Tablet bleibt beim Ziehen alles innerhalb der Bildschirmbreite.
- **Tastatur:** Element mit Tab wählen, Pfeiltasten verschieben (die Seite scrollt mit), mit Umschalt ändern sie die Größe. Entf löscht (bei Buttons mit der Frage „ausblenden oder überall löschen“), Enter oder F2 bearbeitet einen Button bzw. den Text einer Überschrift, R dreht eine Linie.
- **Am Rand automatisch scrollen:** Zieht man ein Element an den oberen, unteren, linken oder rechten Rand des Fensters, scrollt es mit, je näher am Rand, desto schneller; beim Loslassen hört es auf. Nach rechts und unten wächst die Fläche dabei mit. Ein Element, das schon nahe am Rand liegt, nur anzufassen, scrollt noch nicht: Erst wenn man es ein Stück auf den Rand zu bewegt.
- Elemente dürfen sich nie überlappen (auch Überschriften und Linien nicht) und nicht links oder oben aus der Fläche ragen: Die Vorschau wird dann rot, beim Loslassen springt das Element zurück. So können nie zwei Buttons gleichzeitig getroffen werden.
- Grenzen: Buttons mindestens 4×3 Zellen, Panels mindestens 8×6, Überschriften 3×1 bis 80×4, alles höchstens 80×60 Zellen.

Werkzeuge in der Zeile unter dem Kopf (am Handy seitlich wischen):

- **Element hinzufügen:** „Button“ (siehe oben), „Überschrift“ (Text eingeben, z. B. „Start & Landung“, höchstens 60 Zeichen), „Trennlinie“ oder „Ausgeblendete Buttons“. Das neue Element erscheint an einer freien Stelle im sichtbaren Bereich. Wählt man eine Überschrift oder Linie an, erscheinen darunter ihre Werkzeuge: **Text ändern** (auch Doppelklick), bei der Linie **Drehen** (waagerecht/senkrecht), und **Löschen**; an einem Button **Bearbeiten** und **Löschen**. Panels (Rückmeldung, Instrumente, Schiff) lassen sich nicht löschen. Eine Linie ändert ihre Länge am Griff an ihrem Ende. Höchstens 100 Überschriften und Linien.
- **Vorlage laden …:** Buttons mit der Standardbelegung des Spiels (siehe oben).
- **An Breite anpassen:** streckt oder staucht alle Elemente waagerecht auf die Breite dieses Fensters (Höhen bleiben, Abstände zwischen Buttons auch); was danach überlappen würde, rutscht mit Abstand nach unten. Ist das Fenster viel schmaler (z. B. eine PC-Anordnung auf dem Handy), wird stattdessen neu angeordnet: in der bisherigen Reihenfolge, zwei Buttons je Reihe, Überschriften und Linien über die ganze Breite, Panels in ihrer normalen Größe darunter. Praktisch nach einem Wechsel der Fenstergröße oder nach dem Übernehmen von einem anderen Gerät. Ohne diesen Knopf bleiben gespeicherte Positionen beim Ändern der Fenstergröße, wie sie sind; ist die Anordnung breiter als das Fenster, lässt sich die Fläche seitlich scrollen (die Seite selbst bleibt so breit wie das Fenster), und **Fertig** fragt vor dem Speichern nach.
- **Von Gerät übernehmen …:** listet die gespeicherten Anordnungen der anderen Geräte (Name, Zeitpunkt, Anzahl der Elemente) und kopiert die gewählte hierher. Buttons, die es hier nicht gibt, fallen weg; neue bekommen einen freien Platz. Dort lässt sich auch die **gespeicherte Anordnung eines anderen Geräts löschen** (zweimal tippen: „Löschen“, „Wirklich löschen?“), z. B. von einem alten Handy.
- **Zurücksetzen:** nach einer Rückfrage wieder die automatische Anordnung für dieses Gerät (Überschriften und Linien werden entfernt, ausgeblendete Buttons wieder gezeigt). Sie richtet sich danach wieder nach der Fensterbreite.
- **Gerät:** Name dieses Geräts, mit dem Stift änderbar (höchstens 40 Zeichen). Vorgeschlagen wird z. B. „PC (Desktop-App)“, „Android-Handy“, „iPad“. Der Name erscheint in der Liste „Von Gerät übernehmen“.

Alles aus dieser Liste wird erst mit **Fertig** gespeichert. Ausnahme: Anlegen, Ändern und „Überall löschen“ von Buttons sowie Vorlagen gelten sofort für das ganze Profil (nur ihre Plätze auf diesem Gerät kommen mit **Fertig**).

**Automatische Anordnung:** Ohne eigene Anordnung verteilt die Seite die Elemente nach der Fensterbreite: Buttons oben in Reihen (am Handy zwei nebeneinander), darunter Instrumente und Schiff (nebeneinander, wenn Platz ist), die Rückmeldung rechts daneben oder darunter.

**Je Gerät:** Die Anordnung gilt nur für das Gerät, auf dem sie eingerichtet wurde (PC-Fenster, Tablet, Handy, zweiter Bildschirm), und je Profil (LIVE/PTU). Jedes Gerät hat eine zufällige Kennung: Die Desktop-App merkt sie sich in ihren Einstellungen (`%APPDATA%\BlackHalo\desktop.json`, `deviceId`), deshalb findet das PC-Fenster seine Anordnung auch nach einem Wechsel des Server-Ports wieder. Handy und Browser behalten die Kennung im Browser-Speicher.

- Im Browser geht die Kennung verloren, wenn die Website-Daten gelöscht werden, privat gesurft wird oder die Adresse wechselt (anderer Name, andere IP oder anderer Port, z. B. `http://192.168.…:3000` statt `:3001`). Das Gerät beginnt dann mit der automatischen Anordnung; die alte Anordnung liegt aber noch auf dem PC: **Anordnen**, **Von Gerät übernehmen …**, alten Eintrag wählen, **Fertig**. Danach kann der alte Eintrag gelöscht werden. Erlaubt der Browser gar keinen Speicher, sagt der Bearbeiten-Modus das in einem Hinweis.

**Bleibt über Updates erhalten:** Gespeichert wird auf dem PC im Datenordner, nicht im Programmordner: `%APPDATA%\BlackHalo\data\controls\layouts\<Kennung>-live.json` bzw. `-ptu.json` (bei `npm start` unter `data\controls\layouts\`), je Gerät und Profil eine Datei mit Name, Zeitpunkt, Positionen, Überschriften, Linien und ausgeblendeten Buttons. Die Buttons selbst liegen je Profil in `%APPDATA%\BlackHalo\data\controls\buttons-live.json` bzw. `buttons-ptu.json` (ebenfalls mit `.bak`). Der vorherige Stand bleibt jeweils als `.bak` daneben liegen; ist die Datei beschädigt, gilt die Sicherung, sonst die automatische Anordnung. Kommen neue Buttons hinzu (auf einem anderen Gerät angelegt), rücken sie auf den ersten freien Platz; Einträge zu gelöschten Buttons werden ignoriert. Gespeichert werden höchstens 200 Dateien; ist die Grenze erreicht, kann nur ein neues Gerät nicht mehr speichern (alte Geräte unter „Von Gerät übernehmen …“ löschen). Button-IDs in der Config sind frei wählbar, auch `log` oder `ship`: Die festen Elemente heißen in der Datei `@log`, `@telemetry` und `@ship`.

### Eigene Button-Formen (experimentell)

Nur mit **Einstellungen → Allgemein → Experimentelle Funktionen** an. Damit lassen sich eigene Umrisse zeichnen, z. B. ein Button mit schrägem Dach, rundem Rand rechts und einer Aussparung unten links, in die ein kleinerer Button passt. Die Formen liegen in einer **Bibliothek für LIVE und PTU** (höchstens 50) und gelten auf allen Geräten.

**Wo:** im Bearbeiten-Modus (**Anordnen**) unter **Element hinzufügen** → **Formen verwalten …**, und im Button-Dialog unter **Form** → **Eigene Form …**. Ohne den Schalter sind beide Einträge weg.

**Formen verwalten:** Liste mit Vorschau, Name, Größe und wie viele Buttons die Form benutzen. **Neue Form …**, **Bearbeiten**, **Duplizieren** (Name „… (Kopie)“), **Umbenennen** und **Löschen**. Eine Form, die noch ein Button benutzt, lässt sich nicht löschen; die Liste nennt dann diese Buttons (erst dort eine andere Form wählen).

**Der Editor** (am Handy ganzer Bildschirm, sonst ein großes Fenster):

- **Rahmen** Breite × Höhe in Zellen (2 bis 32), mit Raster. Punkte rasten immer auf den Rasterlinien ein. **Einpassen** legt den Rahmen eng um die Form; gespeichert wird ohnehin der engste Rahmen.
- **Eckpunkte** (große Quadrate) mit Maus oder Finger ziehen. Mit der Tastatur: Punkt mit Tab wählen, Pfeiltasten verschieben ihn um eine Zelle, **Entf** löscht ihn (mindestens 3 Punkte bleiben, höchstens 32).
- **Kanten:** Der kleine Griff in der Mitte einer Kante fügt beim Ziehen einen neuen Punkt ein. **Linie / Bogen** in der Werkzeugzeile (oder Doppelklick bzw. zweimal Antippen auf den Griff) macht aus der gewählten Kante einen Bogen; dessen Griff liegt dann am Scheitel und ändert beim Ziehen die Wölbung (nach außen oder innen, höchstens ein Halbkreis). Bei gewähltem Bogen ändern die Pfeiltasten die Wölbung.
- **Rückgängig / Wiederholen:** Knöpfe in der Werkzeugzeile oder **Strg+Z**, **Strg+Y** bzw. **Strg+Umschalt+Z**.
- **Vorlage:** Rechteck, Schräg, Rund, Abgerundet, jeweils so groß wie der Rahmen. Ersetzt den Entwurf, Rückgängig holt ihn zurück.
- **Beschriftungsfeld:** **Automatisch** (größtes Rechteck aus ganzen Zellen in der Form) oder **Eigenes** (verschieben und in der Größe ändern, nur innerhalb der Form). Dort stehen Symbol, Taste und Beschriftung.
- **Vorschau** mit Beispiel-Beschriftung und Taste. **Rot umrandet** sind die Zellen, die die Form belegt: Dort darf kein anderes Element liegen; in den freien Zellen (z. B. der Aussparung) schon.
- Ist die Form ungültig (z. B. Kanten kreuzen sich, zu schmal) oder fehlt der Name, steht der Grund unter der Vorschau und **Speichern** ist gesperrt. Ist der Name schon vergeben, sagt das der Editor nach **Speichern** und bleibt offen.
- **Abbrechen**, das X oder **Esc** schließen; mit ungespeicherten Änderungen kommt vorher „Ungespeicherte Änderungen verwerfen?“.

**Benutzen:** Button bearbeiten → **Form** → **Eigene Form …** → Form wählen (oder **Neue Form …**, die danach gleich gewählt ist) → **Speichern**. Der Button ist so groß wie vorher; die Form wird auf seine Größe gestreckt. Größe ändern geht wie immer am Rand; die belegten Zellen werden dabei neu berechnet, und wo sie auf ein anderes Element träfen, kommt „Geht nicht“. Einen anderen Button zieht man einfach in die Aussparung; neue Buttons nutzen freie Aussparungen auch beim automatischen Platzieren. Beim gewählten Button mit eigener Form zeigt eine rote Linie, welche Zellen er belegt. Geklickt wird nur innerhalb der Form: Ein Tipp in die Aussparung trifft den Button, der dort liegt, nie beide.

**Änderungen an einer benutzten Form** gelten sofort für alle Buttons damit, auf allen Geräten. Würde die geänderte Form in einer gespeicherten Anordnung (irgendeines Geräts) ein anderes Element überdecken, fragt der Editor „Form überdeckt andere Elemente“; **Betroffene Elemente neu platzieren** schiebt nur diese Elemente an einen freien Platz, die Buttons mit der Form bleiben liegen.

**Schalter aus:** Die Einträge verschwinden sofort, ohne neu zu laden. Buttons mit eigener Form behalten sie und werden weiter so gezeigt und bedient; im Button-Dialog bleibt die aktuelle eigene Form wählbar, eine andere aber nicht. Ist der Editor beim Ausschalten offen, schließt er sich mit einem Hinweis, **ungespeicherte Änderungen gehen dabei verloren**.

Solange der Editor oder ein Dialog offen ist, wird nie etwas ans Spiel gesendet, und Tasten im Editor gehen nicht an die Arbeitsfläche. Gespeichert wird in `%APPDATA%\BlackHalo\data\controls\shapes.json` (mit `.bak`).

## Mining Companion

Rechner für die Prospector: Steinwerte eingeben (oder einlesen), Loadout wählen. Das Tool sagt, ob der Stein brechbar ist, mit wie viel Laserleistung, und auf welche Entfernung (z. B. „45 % bei 39 m“). Reicht der Laser nur mit Gadget, steht dort „Machbar mit Gadget“. Der aktuelle Scan ist zwischen PC, Handy und zweitem Bildschirm synchron.

### Aufbau der Seite

- **PC (Fenster ab 1500 px breit):** drei Spalten nebeneinander, ohne Scrollen der Seite: links **Radar-Signatur**, in der Mitte **01 Scan** mit **02 Zusammensetzung**, rechts **03 Ergebnis**. Ist eine Spalte länger als das Fenster, scrollt nur sie. Oben eine Zeile mit Spieldaten, Texterkennung, Loadout und „Loadout bearbeiten“; der Loadout-Editor öffnet sich als Schublade von rechts über den Spalten (Esc oder Klick daneben schließt ihn).
- **Tablet quer (1100–1499 px):** links die Reiter **Radar** (mit Anzahl der Live-Kontakte) und **01 Scan**, rechts immer das Ergebnis, darüber kurz „Radar live“ (Tippen öffnet den Reiter Radar).
- **Handy, Tablet hochkant und schmale Fenster (unter 1100 px):** Reiter **Radar | Scan | Ergebnis**, die beim Scrollen oben stehen bleiben (gelber Punkt am Reiter Scan: Werte bitte prüfen). Unten steht eine **Ergebnis-Leiste** mit Urteil und Kernzahlen; Tippen öffnet den Reiter Ergebnis. Die Zusammensetzung lässt sich im Reiter Scan einklappen.
- Der zuletzt gewählte Reiter bleibt je Gerät gespeichert. Startet Live-Lesen (hier oder an einem anderen Gerät), springt die Seite auf den Reiter Radar (nicht, während gerade ein Scan-Feld bearbeitet wird).

### Scan einlesen (OCR)

Das Tool liest das Scan-Panel aus einem Bild des Bildschirms (1920×1080, englisches HUD). Das Sichtfeld (FOV) ist egal: Das HUD wird mit dem FOV kleiner oder größer (bei FOV 100 etwa 0,87× so groß wie bei FOV 86), das Tool erkennt die Größe selbst (getestet mit FOV 86 und 100, künstlich nachgestellt etwa FOV 70–120).

- **Am PC einlesen** (Knopf im Kopf des Kastens „01 Scan“, z. B. am Handy, während du im Spiel bist): Die Desktop-App fotografiert den Hauptbildschirm und trägt die Werte ein. Star Citizen sollte im Modus „Randloses Fenster“ laufen, im exklusiven Vollbild kann die Aufnahme schwarz sein.
- Der Hotkey Alt+Shift+S kommt nicht an, solange das Spiel den Fokus hat. Im Spiel deshalb den Knopf am Handy nutzen.
- Alternativ im Rechner: „Screenshot“ (Bilddatei einlesen) oder ein Bild mit **Strg+V** einfügen.
- Unsichere Werte (v. a. 0/6/8/9) sind **gelb markiert**, die Leiste „Werte bitte prüfen“ zählt sie. Prüfen, ggf. korrigieren (ein geändertes Feld ist nicht mehr gelb); „Alles geprüft“ nimmt die übrigen Markierungen weg. Vor hellem Planetenboden ist mehr gelb. Bei einem anderen FOV als 86 ist ebenfalls mehr gelb: Die eigene Ziffernerkennung, die viele Zweifel bei FOV 86 ausräumt, ist nur dafür gelernt. Erkennt das Tool die Größe des Panels nicht sicher, ist alles gelb. Ein JPEG oder ein Bild in anderer Auflösung ergibt ebenfalls deutlich mehr gelb (die Kompression verändert die Ziffern); am besten „Am PC einlesen“ oder ein PNG in 1920×1080.
- **Führende 0:** Eine Zahl, die mit 0 und einer weiteren Ziffer beginnt („055“, „05.56“, „0972“), zeigt das HUD nie; das ist die durchgestrichene Null der HUD-Schrift statt einer 8. Das Tool ersetzt diese 0 durch eine 8 („055“ wird 855), wenn der Wert dann möglich ist (Qualität dreistellig, Resistenz bis 100 %, Masse passt zu SCU), und schreibt einen Hinweis dazu („Führende 0 durch 8 ersetzt …“). Das Feld bleibt **gelb**: Bitte prüfen, es könnte auch eine andere Ziffer sein (gemessen an 195 Scans: alle 8 Fälle mit bekanntem Wert waren eine 8). Grün wird es nur, wenn ein Vergleichsbild den Wert selbst sicher liest. Echte Nullen wie Resistenz „0“, Qualität „0“ (Inert) oder Instabilität „0.45“ bleiben, wie sie sind. Beginnt eine Resistenz oder Instabilität mit „00“ (doppelt gelesene Null, z. B. „00“ statt 0 %), ersetzt das Tool nichts. Bei Anteilen behält es die Lesung, wenn die Summe nur so auf 100 % kommt. Wurde Masse oder SCU ersetzt, bitte beide Werte prüfen.
- **Vergleichsbilder:** Bleiben nach „Am PC einlesen“ Felder gelb, nimmt die App danach automatisch noch 2 Bilder auf und liest sie genauso (die Werte stehen schon vorher da). Das Scan-Panel dafür noch etwa 2 s im Blick halten (der Hinweis steht da, solange es läuft); leichte Bewegung hilft sogar, weil die Ziffern dann anders auf den Pixeln liegen. Grün wird ein gelbes Feld nur, wenn ein anderes Bild denselben Stein zeigt und genau dieses Feld dort sicher mit demselben Wert liest (bei Resistenz und Instabilität Wert und Farbe zusammen). Werte werden dabei nie geändert, es fällt nur still die Markierung weg; wie viele Felder so bestätigt wurden, steht nur im Log (gemessen an 11 Steinen: etwa 20 % weniger gelb, kein falscher Wert grün). Hast du ein Feld inzwischen selbst geändert, bleibt es, wie du es eingetragen hast. Nur mit Star Citizen im Vordergrund, nicht bei hochgeladenen Screenshots.
- **Live lesen** (Schalter im Kopf des Kastens „01 Scan“, links neben „Am PC einlesen“, nur mit der Desktop-App; gilt für alle Geräte): Die App liest das Scan-Panel selbst, ohne dass du einen Knopf drückst. Gelesen wird wie bei „Am PC einlesen“ (dieselbe Texterkennung), nur ein Ausschnitt um das Panel. Unter dem Kopf steht kurz, was gerade passiert: „Live · liest“ (Panel da, Werte noch nicht stabil), „Live · übernommen 12:03:04“ (Uhrzeit der letzten Übernahme), „Live · kein Panel“ oder „Live · pausiert: …“ (Star Citizen nicht im Vordergrund, keine Mining-Seite offen). Regeln:
  - In die Felder kommt ein Stein erst, wenn **zwei Lesungen hintereinander** zusammenpassen (gleicher Stein, sicher gelesene Werte gleich). Gelb bleibt gelb wie beim Knopf; ein gelbes Feld wird grün, wenn die andere Lesung genau diesen Wert sicher gelesen hat. Bei weiteren Lesungen desselben Steins wird nur verbessert (gelb → grün, leeres gelbes Feld bekommt einen Vorschlag), nie verschlechtert. Resistenz/Instabilität ändern sich mit einem Modul am Stein; die übernimmt die App nur, wenn Wert und Farbe zweimal sicher gelesen sind.
  - **Was du tippst, wählst oder mit „Alles geprüft“ bestätigst, bleibt** für diesen Stein, egal was danach gelesen wird.
  - **Eingaben vor dem ersten gelesenen Stein** (nach dem Start oder „Scan leeren“, z. B. Masse schon von Hand eingetragen): Liest die App sicher etwas deutlich anderes (anderer Stein), ersetzt sie die Felder ganz. Sonst bleiben deine Eingaben, aber grün nur, wo die App genau denselben Wert liest; alles andere wird gelb zum Prüfen. Nach „Alles geprüft“ bleibt alles stehen, nur sicher anders gelesene Felder werden gelb.
  - **Neuer Stein:** Liest die App zweimal deutlich andere Werte (z. B. andere Masse und SCU), ersetzt sie die Felder ganz, auch deine Eingaben zum alten Stein. Eine einzelne verlesene Ziffer zählt nicht als neuer Stein. Ist sie nicht sicher, bleibt im Zweifel der alte Stein stehen; dann einfach „Am PC einlesen“ drücken.
  - **Kein Panel** (Stein verlassen, Blick weg): Die Werte bleiben stehen.
  - Hinweise zum Lesen (z. B. „Bitte … prüfen“) erscheinen einmal je Stein, nicht bei jeder Lesung; rein technische nur mit Dev-Modul.
  - Takt: etwa alle 2–3 s; die App nimmt sich dafür höchstens knapp ein Drittel eines CPU-Kerns (eine Lesung kostet ~0,8 s Rechenzeit). Auf einem langsamen PC lässt sich das in `config\local.json` mit `"modules": { "mining": { "scanLiveCpuShare": 0.2 } }` weiter senken (0,1 bis 1). Läuft gleichzeitig das Live-Lesen der Radar-Signaturen, hat das Radar Vorrang (es wird nicht langsamer, der Scan liest dann etwas seltener). Nie zwei Lesungen des Scan-Panels gleichzeitig: „Am PC einlesen“ oder „Screenshot“ wartet kurz, bis eine laufende Live-Lesung fertig ist, und Live lesen pausiert, solange eine Lesung per Knopf läuft.
  - Nur Anzeige: Live lesen drückt keine Tasten und steuert nichts im Spiel. Ohne offene Mining-Seite (an PC, Tablet oder Handy) liest es nicht; der Schalter bleibt an und es geht weiter, sobald die Seite wieder offen ist.
- Bilder werden standardmäßig **nicht** gespeichert. Wer beim Verbessern der Texterkennung hilft, schaltet unter „Einstellungen“ → „Allgemein“ das Modul „Dev“ ein und danach im Menü **Dev** „OCR-Scans als Bild speichern“ (siehe Abschnitt Menü „Dev“ unten). Dann liegen die letzten 120 Lesungen in `data\mining\ocr-samples` (Vergleichsbilder getrennt in `ocr-samples\witness`, die letzten 240), und „Alles geprüft“ legt den Scan mit Bildausschnitt in `data\mining\ocr-samples\confirmed` ab (bis 200 Stück, ca. 0,5 MB pro Scan). Nur dann bittet die Leiste auch ohne gelbe Felder ums Bestätigen („… dann bestätigen“), und technische Hinweise zum Scan (z. B. Panel ein paar Pixel verschoben, HUD eines anderen FOV erkannt und umgerechnet) stehen im Log. In der Anzeige erscheinen solche rein informativen Hinweise nur, wenn das Dev-Modul an ist (markiert mit „Dev:“); Hinweise, bei denen du etwas tun musst (Panel nicht gefunden, „Bitte … prüfen“), stehen immer da. Im Menü Dev steht auch, wie viel Platz die Ordner belegen, und man kann sie dort leeren.
- Die Texterkennung läuft lokal auf der CPU, ca. 0,5–0,8 s pro Bild (bei anderem FOV etwas länger, ohne Scan-Panel im Bild bis ~1 s).
- **Texterkennung wählen** (kleine Auswahl „Texterkennung“ oben im Seitenkopf neben „Spieldaten“, gilt für alle Geräte und bleibt nach einem Neustart): **BlackHaloOCR (Standard)** oder **PaddleOCR**. BlackHaloOCR ist unser eigenes, auf die Schrift des Star-Citizen-HUD gelerntes Modell (Version 4 vom 01.12.2026, in der App ab 0.3.3), seit 0.3.2 der Standard; PaddleOCR ist das allgemeine Modell, das vorher Standard war. Wer schon einmal gewählt hat, behält seine Wahl. Umschalten wirkt sofort, ohne Neustart, für „Screenshot einlesen“, „Am PC einlesen“ und das Live-Lesen der Radar-Signaturen (dort beginnt die Liste dann neu, der Live-Status zeigt kurz „Texterkennung gewechselt – Liste neu“ und immer, welche Erkennung liest). Welche Erkennung liest, zeigt die Auswahl (und das Log nach jedem Einlesen). Was zu erwarten ist:
  - Es liest deutlich mehr Felder richtig (an unseren 122 Scans 95 % statt 90 %; als JPEG ist der Abstand größer, 93 % statt 83 %, bei FOV 100 ähnlich, 90 % statt 86 %). Gelb markiert ist etwa gleich viel: Das Modell verwechselt 0, 6, 8 und 9 manchmal und ist sich dabei trotzdem „sicher“. Deshalb ist jede 0, 3, 5, 6, 8 und 9 gelb, außer PaddleOCR liest im selben Feld genau dasselbe ohne Zweifel oder die eigene Ziffernerkennung bestätigt sie. Die 3 und die 5 kamen dazu, nachdem in einem Test mit verkleinertem und stark komprimiertem Bild eine Qualität 652 ohne Markierung als 552 gelesen wurde. Mit dieser Regel gab es in unseren Messungen keinen falschen Wert ohne Markierung mehr (Ausnahme bei beiden Erkennungen: unter sehr starkem künstlichem Dunst fehlte in einem Scan eine ganze Zeile der Zusammensetzung, ohne Markierung; bei hellem Hintergrund also prüfen, ob alle Zeilen da sind). Die Regeln sind aber an genau diesen Scans eingestellt worden. Gelbe Felder bitte wie gewohnt prüfen.
  - Radar-Signaturen: Die Regeln sind dieselben wie mit PaddleOCR (zwei Erkennungen müssen sich einig sein, Unsicheres steht mit „?“ da). Mit BlackHaloOCR wird an unseren Aufnahmen öfter und schneller „sicher“ gelesen. In künstlichen Angriffs-Tests (eine Zahl schrittweise in eine sehr ähnliche überblendet) wurden mit BlackHaloOCR zunächst falsche Werte sicher angezeigt: 8.390 als 8.360 (6 und 9 verwechselt) und bei Bodenvorkommen die Zahl 6.000 als 9.000. Seitdem gelten 6/9 und bei BlackHaloOCR alle Verwechslungen von 0, 6, 8 und 9 auch zwischen Bodenvorkommen-Zahlen als „Zwillinge“, die nie allein sicher werden; danach kam in keinem Test mehr ein falscher Wert sicher vor. Solche Zahlen stehen deshalb öfter mit „?“ und der Alternative da.
  - **Wichtig, ehrlich gesagt:** Das Modell wurde sehr wahrscheinlich zum Teil mit genau den Bildern gelernt, an denen wir es gemessen haben (unsere Scans und Radar-Flüge). An diesen Bildern sieht es deshalb besser aus, als es an neuen Bildern sein wird. Wie gut es wirklich ist, zeigt sich erst im Spiel mit neuen Steinen und Signaturen. Gelernt und geprüft nur mit 1920×1080, Prospector, FOV 86 und 100; vor hellem Planetendunst ist es unsicherer, und 8 Erznamen (Laranite, Lindinium, Ouratite, Riccite, Savrilium, Stileron, Torite, Tungsten) hat es nie gesehen.
  - Startwert ohne Auswahl: BlackHaloOCR, oder `modules.mining.ocrEngine` in `config\local.json` (`"paddle"` oder `"blackhalo"`); die Auswahl in der App gilt danach. Fehlt das Modell, steht BlackHaloOCR als „nicht installiert“ da und PaddleOCR liest. Ist die Modelldatei beschädigt oder passt nicht (z. B. nach einem halben Kopieren), steht dort „lädt nicht“ mit dem Grund, und PaddleOCR liest weiter; nach dem Ersetzen der Datei einfach BlackHaloOCR neu wählen.
  - Das Modell gehört Miroxx80 (Black Halo Enterprises): keine kommerzielle Nutzung, Nutzung nur mit diesem Tool, siehe `data\ocr\blackhalo\LICENSE.txt`.
- Ausschalten: in `config\local.json` unter `modules.mining` `"ocr": false`.

### Radar-Signatur

Linke Spalte im Mining-Bereich (Tablet und Handy: Reiter „Radar“): Zahl vom Radar eintippen (z. B. 16.960), optional den Ort wählen. Das Tool zeigt, was dahinter steckt: Erz × Anzahl Steine (16.960 = Kupfer ×4), Bodenvorkommen (ROC 4000, Handabbau 3000, Bergung/Pflanzen 2000 je Teil), Wracks. Mehrdeutige Werte zeigen alle Möglichkeiten, sonst Kombinationen aus zwei Kontakten. Daten: Spieldaten 4.10.3 (scunpacked).

**Live lesen** (Knopf im Kopf des Kastens Radar-Signatur, nur mit der Desktop-App): Das Tool nimmt etwa 3–4x pro Sekunde den Bereich um das Fadenkreuz auf (nur diesen Ausschnitt, das geht in wenigen Millisekunden), findet die Signatur-Schilder nach einem Ping (am Pin links der Zahl) und zeigt sie mit Deutung auf allen Geräten. Gelesen wird doppelt: mit der Texterkennung (nur bekannte Signaturen; PaddleOCR oder BlackHaloOCR, siehe „Texterkennung wählen“ oben) und mit einer eigenen Erkennung der Schild-Schrift. **Es steht immer etwas da**, sobald an einem Schild irgendetwas Plausibles gelesen wird; es gibt zwei Arten von Einträgen:

- **Sicher** (normaler Eintrag, ohne Zeichen): die Zahl und ihre Deutung, z. B. „11.565 3× Titanium“. Das zeigt das Tool nur, wenn beide Erkennungen dieselbe Zahl lesen, sie mehrfach bei wechselndem Hintergrund (beim Anfliegen) oder einmal sehr deutlich gelesen wurde und an diesem Schild nichts Verwechselbares dagegen spricht.
- **Unsicher** (gelb, gestrichelter Rahmen, „?“ vorn): die Möglichkeiten, die in Frage kommen, als Deutung, z. B. „? 4× Iron oder 2× Beryl oder Bodenvorkommen/Bergung“, die Zahlen klein darunter (17.080 / 7.080 / …,000). Zuerst steht, was eine Erkennung an diesem Schild tatsächlich gelesen hat (das Häufigste vorn), danach Zahlen, die keine Erkennung gelesen hat, die aber ein typischer Lesefehler genau so aussehen ließe; höchstens drei, ein „…“ heißt: es gibt noch mehr. Solche Lesefehler sind: eine führende 1, die ein heller Asteroid überstrahlt oder die abgeschnitten ist (17.080 / 7.080), ein Strich direkt vor der Zahl (2.000 / 12.000), ein verwischter oder überstrahlter Strich einer Ziffer (8 und 6, 5 und 6, 3 und 8, 6 und 9, 9/8/6 und 0: 3.870 / 3.370, 16.960 / 16.900, 8.390 / 8.360). Deshalb kann auch bei einem Erz „Bodenvorkommen/Bergung“ als Möglichkeit dastehen (17.080 mit einem Strich vor der Zahl und verwischter 8 sähe aus wie 117.000). Zahlen mit so einem Zwilling werden nie „sicher“, auch wenn sie noch so oft gelesen werden: Ein Fehler, der in jedem Bild gleich aussieht, lässt sich nicht durch Mehrheit ausschließen. Dann bitte selbst hinschauen.

**Bodenvorkommen/Bergung:** Alle Signaturen, die auf „,000“ enden (2.000, 4.000, 48.000 …), sind ROC-Vorkommen, Handabbau, Bergung (Wrackteile, ein Wrack) oder Pflanzen; kein Schiffs-Erz endet so. Das Live-Lesen fasst sie zu einem Eintrag „Bodenvorkommen/Bergung“ zusammen und zeigt die genaue Zahl nur, wenn auch die sicher gelesen ist (sonst „…,000“). Mit gewähltem Ort im All heißt der Eintrag „Bergung“ (Boden gibt es dort nicht). Mischen sich ein Erz und „,000“, steht beides da, z. B. „? 3× Ice oder Bodenvorkommen/Bergung“; ein Erz wird nie still als Bodenvorkommen gezeigt und umgekehrt.

**Wie lange ein Eintrag stehen bleibt:** bis an derselben Stelle eine ganz andere Signatur gelesen wird (keine der Möglichkeiten passt mehr), bis das Schild weg ist und eine neue, ganz andere Signatur auftaucht (Schiff gedreht; stehen mehrere Schilder im Bild, endet nur der Eintrag, dessen Schild verschwunden ist), bis eine der Möglichkeiten sicher ist (dann wird er zum normalen Eintrag), oder spätestens 45 Sekunden nach der letzten Lesung an diesem Schild. Ein sicherer Eintrag wird wieder unsicher, wenn das Tool dort später mit beiden Erkennungen eine widersprechende Zahl liest, wenn dort etwa eine Sekunde lang nur noch andere Zahlen gelesen werden (die sichere nicht mehr), oder bei „Bodenvorkommen/Bergung“, sobald dort eine Erz-Zahl auftaucht. Ein sicherer Eintrag springt nie zu einem anderen Schild.

**Tippen:** Tippen auf eine Möglichkeit (oder einen sicheren Eintrag) übernimmt die Zahl ins Feld oben. Bei „Bodenvorkommen/Bergung“ ohne sichere Zahl wird keine Zahl eingesetzt (was im Feld steht, bleibt), dort steht nur der Hinweis. Werte, die keine bekannte Signatur sind (z. B. zwei Kontakte auf einer Zahl), kann das Live-Lesen nicht lesen; die bitte von Hand eintippen (es zeigt dann eventuell eine ähnliche bekannte Zahl als unsicher). Bei sehr kleiner Schrift hilft Heranzoomen (F), bis etwa 2,5-fach. Färbt sich das HUD bei starken G-Kräften rot, liest das Live-Lesen nichts; schon angezeigte Kontakte bleiben stehen. Grenzen: Der Pin links der Zahl muss farbig sein (orange, grün, blau; ein weißer Pin oder ein Hintergrund, der farbiger ist als der Pin, wird nicht gefunden), und die Schild-Schrift ist bisher nur an orangen Schildern (Prospector, 1920x1080, Aaron Halo) gelernt. Bei anderen HUD-Farben oder Auflösungen kann das Live-Lesen deshalb nichts anzeigen; dann bitte mit dem Dev-Schalter „Radar: alle Bilder speichern“ ein paar Bilder aufnehmen und schicken (Menü „Dev“; vorher unter „Einstellungen“ → „Allgemein“ das Modul „Dev“ einschalten). Läuft nur, solange Star Citizen im Vordergrund ist. Der gewählte **Ort** gilt auch fürs Live-Lesen und das Overlay, für alle Geräte gleich: Deutungen, die dort laut Spieldaten nicht vorkommen, fallen weg (im Aaron Halo z. B. ROC-Vorkommen und Pflanzen, 4.000 ist dort Bergung ×2; der Eintrag „Bodenvorkommen/Bergung“ heißt dort „Bergung“). Passt keine Deutung zum Ort, steht das in der Liste dabei (Ort falsch gewählt oder Lesefehler); im Overlay ist die Zeile dann schräg. Unter dem Knopf steht der Stand, z. B. „Live: läuft · 85 ms pro Bild (Aufnahme 3 per GDI, Erkennung 82) · 3,1 Bilder/s“. Das Lesen nimmt sich höchstens etwa ein Viertel eines Prozessorkerns; auf langsameren PCs sind es deshalb weniger Bilder pro Sekunde. Steht dort **„per Screenshot“** (Aufnahme ~700 ms, etwa 1 Bild pro Sekunde), klappt die schnelle Aufnahme gerade nicht, der Grund steht dahinter und im Log (`[Bildschirmaufnahme]`). Das Live-Lesen läuft dann im alten, langsameren Takt weiter (etwa 1 Bild pro Sekunde). Häufigste Ursache: Star Citizen im echten Vollbild statt „Randloses Fenster“ (Aufnahme schwarz oder „Bild eingefroren“); bitte auf Randloses Fenster stellen. Die App versucht es nach einer Minute von selbst wieder. Einstellungen unter `modules.mining`: `signatureIntervalMs` (angestrebter Abstand zweier Bilder, Standard 250, mindestens 100; die CPU-Grenze gilt immer), `signatureFastCapture` (Standard `true`; `false` = immer der alte, langsame Screenshot, falls die schnelle Aufnahme auf einem PC Probleme macht), `gameProcess` (Standard `StarCitizen.exe`).

### Overlay über dem Spiel

Tray-Menü, „Overlay über dem Spiel“, oder in der App (Mining, Knopf „Overlay an/aus“ im Kopf des Kastens Radar-Signatur neben „Live lesen“; nur sichtbar, wenn die Desktop-App läuft). Ein durchsichtiges, durchklickbares Fenster über dem Hauptbildschirm (Star Citizen im Modus „Randloses Fenster“). Beim Live-Lesen steht neben jedem Marker eine kurze Zeile mit der wahrscheinlichsten Deutung, z. B. „3× Beryl“ oder „Bodenvorkommen/Bergung“ (im All „Bergung“), ohne Zahl und ohne weitere Möglichkeiten, damit das Overlay andere Anzeigen im HUD nicht verdeckt. Normale Schrift: sicher (bestätigt und zu mindestens 95 % diese Deutung). Schräge Schrift: noch nicht sicher, oder die Deutung passt nicht zum gewählten Ort. Alle Möglichkeiten und die Zahlen stehen in der Live-Liste der App bzw. auf dem Handy. Kein Eingriff ins Spiel, nur Anzeige. Das Overlay ist von Bildschirmaufnahmen ausgenommen, damit die eigene Texterkennung es nicht mitliest.

**Wenn das Overlay ausfällt:** Es heilt sich selbst, meist innerhalb von 10–30 Sekunden. Erst wenn es danach immer noch leer bleibt: Tray-Menü, „Overlay über dem Spiel“ aus und wieder an. Jede Heilung steht mit Grund im Log (Tray-Menü, „Log-Ordner öffnen“, `blackhalo.log`, Zeilen mit `Overlay`). Bitte bei Problemen diese Zeilen schicken, sie zeigen die Ursache:

| Logzeile (Anfang) | Bedeutung | Was die App tut |
| --- | --- | --- |
| `Overlay: Darstellung beendet (…)` | Darstellung der Overlay-Seite abgestürzt (z. B. Grafiktreiber-Reset, Speicher) | Fenster neu aufbauen |
| `Overlay: Fenster reagiert nicht` | Seite hängt | Fenster neu aufbauen |
| `Hilfsprozess beendet: GPU …` und `Overlay: Grafikprozess beendet …` | Grafikteil der App abgestürzt; durchsichtige Fenster bleiben danach oft leer | Fenster neu aufbauen |
| `Overlay: Laden fehlgeschlagen …` | Seite nicht geladen (Server kurz weg oder gestoppt) | erneut laden, Abstand wächst 2, 4, 8, 16 bis 30 s; ins Log nur die ersten 5 Versuche, danach einer alle 5 Minuten. Nach dem Serverstart lädt das Overlay sofort neu |
| `Overlay: Seite geladen (nach … Fehlschlägen)` | Server wieder erreichbar | – |
| `Overlay: Seite nicht verfügbar (HTTP 404 …)` | Server läuft, hat die Overlay-Seite aber nicht (Mining-Modul ausgeschaltet oder nicht geladen) | jede Minute nachsehen (im Log nur alle 5 Minuten), sonst nichts; unter „Einstellungen“ → „Allgemein“ und in `config\local.json` prüfen, ob Mining aus ist, sonst Server-Log nach einem Fehler beim Laden des Mining-Moduls durchsehen |
| `Overlay: Fenster wurde von außen geschlossen` | etwas anderes als das Tray hat das Overlay-Fenster geschlossen (z. B. ein anderes Programm oder „Task beenden“) | nach 1 s neu öffnen |
| `Overlay: Seite steht …` / `Seite antwortet nicht` / `Overlay-Skript läuft nicht` / `Seite lädt seit …` | Wachhund: Overlay-Seite arbeitet nicht mehr | Seite neu laden, hilft das nicht, Fenster neu aufbauen |
| `Overlay: keine Verbindung zum Server seit …` | Server läuft, aber das Overlay ist nicht mit ihm verbunden | Seite neu laden (holt Adresse und Schlüssel neu) |
| `Overlay: Zugangsschlüssel abgelehnt` | Overlay hat einen alten Zugangsschlüssel | Seite neu laden |
| `Overlay: Seite gilt als verdeckt …` | Windows hält das Overlay für verdeckt, es zeichnet nicht | Seite neu laden, dann neu aufbauen |
| `Overlay: Größe passte nicht zum Hauptbildschirm …` | Auflösung, Skalierung oder Monitor geändert | Fenster wieder auf den Hauptbildschirm legen |
| `Overlay: Hauptbildschirm geändert …` / `Größe ließ sich nicht anpassen …` | anderer Hauptbildschirm oder andere Skalierung | Fenster neu aufbauen |
| `Overlay: "immer im Vordergrund" verloren` / `Fenster war unsichtbar` | Spiel oder ein anderes Fenster hat sich davor geschoben | wieder nach vorn, ohne dem Spiel den Fokus zu nehmen |
| `Overlay-Seite: …` | Fehlermeldung aus der Overlay-Seite selbst (gleiche Meldung höchstens einmal pro Minute) | nur Hinweis für die Fehlersuche |
| `Overlay: … wiederholt; neuer Aufbau in …` / `… Heilungen in 600 s ohne Erfolg …` | Heilung hilft nicht dauerhaft | Fenster höchstens alle 10 s neu; nach 5 Heilungen in 10 Minuten (gleich welcher Art) nur noch alle 5 Minuten ein Versuch |

Der Zugangsschlüssel steht nie im Log (`token=***`). Die Dev-Schalter (Menü „Dev“, sichtbar erst, wenn das Modul „Dev“ unter „Einstellungen“ → „Allgemein“ an ist) wirken nicht auf das Overlay: Sie ändern nur, was der Server speichert. Das Ein- oder Ausschalten eines Moduls startet den Server kurz neu; das Overlay lädt danach von selbst neu.

## Sprunghilfen: Aaron Halo

Der Aaron Halo ist der Asteroidengürtel in Stanton (rund 19,7 bis 21,3 Gm vom Stern). Er ist in 10 Bänder geteilt, Band 5 ist das dichteste, Band 1 fast leer. Ein Quantum-Sprung, dessen gerade Strecke den Gürtel kreuzt, lässt sich mitten im Band abbrechen.

1. Unter **Sprunghilfen** Start und Ziel wählen (der Pfeil-Knopf tauscht beide). Die Auswahl merkt sich jedes Gerät.
2. Oben steht die Empfehlung, z. B. **„Bei 13,2 Gm abbrechen“**, darunter, zwischen welchen Restentfernungen du im Band bist.
3. Im Spiel den Sprung zum Ziel planen und starten. Sobald die Restentfernung im HUD den Wert zeigt, aus dem Quantum-Sprung gehen.

- Die Tabelle zeigt alle Bänder in der Reihenfolge der Route. „Abbrechen bei“ ist der Wert in Gm, wie ihn das HUD zeigt (eine Nachkommastelle). „Im Band“ ist der Bereich der Restentfernung, in dem du im Band bist.
- Manche Routen kreuzen den Gürtel zweimal (hinein und wieder hinaus), diese Zeilen sind als „2. Durchquerung“ markiert.
- „über dem Band“ / „unter dem Band“: Die Route kreuzt den Gürtel zu hoch oder zu tief, dort ist kaum etwas. Das passiert z. B. bei den Gateways.
- Führt die Route durch einen Planeten oder den Stern, erscheint eine Warnung. Im Spiel ist so ein Sprung evtl. gesperrt.
- **Ziele vom Start aus:** Band wählen (Standard 5). Die Liste zeigt die kürzesten Routen vom Start, die dieses Band innerhalb seiner Dicke kreuzen (ohne Routen durch einen Planeten oder Mond). Antippen setzt das Ziel. Die Empfehlung oben gilt für das gewählte Band, solange die Route es kreuzt.
- Gelb markierte Werte sind knapp: Das Band ist dort schmaler als ein HUD-Schritt (0,1 Gm).
- Unter 1 Gm vor dem Ziel zeigt das HUD keine Gm mehr. Bänder, die erst so kurz vor dem Ziel kommen (z. B. auf dem Weg zur Wikelo Emporium Selo Station, die selbst in Band 4 liegt), stehen in der Tabelle mit „–“ und den Bereich in Mm (1 Mm = 1.000 km).
- Im Spiel bestätigt (4.10): MIC-L1 Shallow Frontier Station -> Hurston, Abbruch bei 13,2 Gm, sehr dichter Bereich.
- Daten: Positionen aus den Spieldaten 4.10.3, Bänder aus der Vermessung von CaptSheppard / Cornerstone (Alpha 3.16.1).

## Einstellungen: Profil LIVE/PTU

Unter „Einstellungen“ wählst du das Profil: **LIVE** (Spieldaten 4.10) oder **PTU** (Spieldaten 5.0). Welches läuft, zeigt der Kasten „LIVE 4.10“ bzw. „PTU 5.0“ oben in der Seitenleiste. Beim Wechsel startet das Tool kurz neu, die Seite verbindet sich danach von selbst wieder.

Unter **Allgemein** stehen Optionen, die für beide Profile gleich gelten: ein Schalter **An/Aus je Modul** (Controls, Mining, Sprunghilfen, Verbinden, Status, Dev). Ein ausgeschaltetes Modul wird gar nicht geladen und steht nicht im Menü. Standard: alle an, außer **Controls** (sendet Tasten ans Spiel, erst bewusst einschalten) und **Dev** (siehe Abschnitt Menü „Dev“). Die Einstellungen selbst lassen sich nicht abschalten, sonst käme man nicht mehr an die Schalter (auch `modules.settings.enabled` in `local.json` wird ignoriert). „Verbinden“ aus: neue Geräte lassen sich nicht koppeln, gekoppelte bleiben verbunden. „Status“ aus: kein Hinweis auf neue Versionen. Steht `modules.<id>.enabled` für ein Modul in `local.json`, ist sein Schalter hier gesperrt („festgelegt in local.json“). Nur `true` oder `false` zählen; ein anderer Wert (z. B. `"false"` in Anführungszeichen, `0`, `null`) wird mit Warnung im Log ignoriert, dann gilt der Schalter hier.

**Experimentelle Funktionen** (unter Allgemein, unter den Modul-Schaltern, Standard **aus**): schaltet neue Funktionen frei, die noch getestet werden. So können mehr Leute sie ausprobieren, ohne dass es dafür eine eigene Version braucht. Welche Funktionen der Schalter gerade freischaltet, steht direkt darunter („Aktuell: …“); zurzeit der **Formen-Editor für Controls-Buttons**. Experimentelle Funktionen können sich von Version zu Version ändern oder wieder verschwinden; was man damit anlegt, ist nicht garantiert. Der Schalter gilt für alle Profile und wirkt **sofort auf allen verbundenen Geräten**, ohne Neustart. Mit `"experimental": { "enabled": true }` (oder `false`) in `local.json` ist er festgelegt und hier gesperrt („festgelegt in local.json“); ein anderer Wert als `true`/`false` wird mit Warnung im Log ignoriert.

Bis 0.3.7 stand der Controls-Schalter je Profil (Standard LIVE aus, PTU an). Beim ersten Start von 0.3.8 übernimmt das Tool den Wert, der im damals aktiven Profil galt, als allgemeinen Schalter; den Dev-Schalter übernimmt es unverändert.

Die Kästen **PU (LIVE)** und **PTU** enthalten die Optionen je Profil:

- **Sprachpaket:** Standard oder StarStrings. StarStrings gibt es nur für LIVE, unter PTU ist es gesperrt.
- **Controls-Treiber, Telemetrie-Quelle und Port:** erscheinen, wenn das Profil mehrere Möglichkeiten hat (PTU). Telemetrie-Quelle ist **Aus** oder **gRPC** (Standard unter PTU); den Port gibt es nur bei gRPC. Die frühere Quelle „Test“ gibt es nicht mehr, wer sie gewählt hatte, bekommt wieder den Standard (gRPC). **Achtung:** Mit dem Treiber „game-action“ gehen Befehle dann wieder ans Spiel statt nur ins Protokoll (das Log sagt es beim Start).

Modul-Schalter, Treiber und Telemetrie wirken erst nach einem Neustart (der Schalter für experimentelle Funktionen nicht). Schaltet man ein Modul ein oder aus oder ändert Treiber oder Telemetrie am laufenden Profil, startet das Tool dafür kurz von selbst neu.

Die Einstellungen gelten für alle Geräte und bleiben nach Neustart und Update erhalten (`data\core\settings.json`).

## Telemetrie (PTU 5.0)

Unter PTU kann das Spiel seinen Zustand (Fahrwerk, Licht, Geschwindigkeit …) über eine lokale Schnittstelle melden. Das Tool zeigt diese Werte nur an, es steuert damit nichts.

1. **Im Spiel einschalten:** Lege im PTU-Ordner eine Datei `user.cfg` an (oder ergänze sie) mit `server.game.telemetry.enabled = 1`. Für Befehle zusätzlich `server.game.telemetry.trigger.actions.enabled = 1` (die zweite Zeile nur, wenn du das willst). Starte das Spiel neu. Im `Game.log` steht dann `Local services server is running on 127.0.0.1:2942`.
2. **Schema ablegen:** Das Tool liefert keine `.proto`-Dateien mit. Lege die Schema-Dateien des Spiels nach `%APPDATA%\BlackHalo\data\controls\proto\` (Unterordner sind erlaubt, z. B. `sc\game\telemetry\v1\…`). Bei `npm start` liegt der Ordner unter `data\controls\proto\`.
3. **Statusmeldungen:**
   - „Verbinde mit 127.0.0.1:2942 …“ / „Keine Verbindung zu …“: Das Tool sucht das Spiel und versucht es mit wachsenden Pausen (1, 2, 4, 8, 16, dann 30 s) erneut. Läuft Star Citizen (PTU) und ist die Telemetrie in der `user.cfg` eingeschaltet?
   - „Keine Schema-Datei gefunden …“ oder „Schema passt nicht …“: Die Schema-Dateien fehlen oder enthalten den Dienst `sc.game.telemetry.v1.GameTelemetryService` nicht. Nach dem Ablegen genügt es zu warten, das Tool prüft von selbst erneut.
   - „Telemetrie im Spiel nicht aktiv: user.cfg prüfen …“: Das Spiel läuft, bietet den Dienst aber nicht an.
   - „Nur lokale Adressen erlaubt …“: Der eingestellte Host ist nicht 127.0.0.1, ::1 oder localhost. Andere Adressen lehnt das Tool immer ab.
4. **Nur lokal:** Die Schnittstelle bleibt auf diesem Rechner (nur 127.0.0.1). Schalte **nie** `grpc.client.server.external` ein.
5. **Hinweis:** In manchen PTU-Builds ist die Telemetrie vom Spiel abgeschaltet. Dann bleibt der Status „sucht“.

## Menü „Dev“

Schalter für die Entwicklung des Tools. Für normales Spielen alles auf „Aus“ lassen.

Das Menü ist standardmäßig aus und steht dann nicht in der Navigation. Einschalten: unter „Einstellungen“, Abschnitt „Allgemein“, den Schalter „Dev“ auf „An“ stellen. Das Tool startet kurz neu, danach steht „Dev“ ganz unten in der Navigation. Der Schalter gilt allgemein, für LIVE und PTU gleich. Ist das Dev-Modul aus, speichert das Tool keine Bilder, auch wenn darin vorher ein Schalter an war; die Schalter bleiben gespeichert und gelten wieder, sobald das Menü an ist.

- **OCR-Scans als Bild speichern:** Trainingsdaten für die Texterkennung (siehe Mining).
- **Radar-Bilder speichern:** Bilder vom Live-Lesen der Radar-Signaturen, wenn ein Schild neu erscheint oder eine Zahl neu bestätigt wird (die letzten 120).
- **Radar: alle Bilder speichern (Fehlersuche):** beim Live-Lesen alle 3 Sekunden das Bild, auch wenn keine Zahl erkannt wurde, dazu eine Liste aller gefundenen Textkästen mit dem gelesenen Text und dem Grund, warum sie verworfen wurden (`data\mining\signature-frames`, die letzten 200). Nur zum Einsammeln von Problemfällen, danach wieder aus.
- **Radar: jedes Bild speichern (dicht, für Mehrbild-Messung):** beim Live-Lesen jedes Bild (etwa 3–4 pro Sekunde) mit allen Kästen, Lesungen, den Möglichkeiten je Eintrag und der Entscheidung, ob eine Zahl über mehrere Bilder bestätigt wurde und warum (noch) nicht (`data\mining\signature-frames-dense`, die letzten 1.200 Bilder, gut 5 Minuten, etwa 350 MB). Wofür: Damit lässt sich messen, wie gut die Bestätigung über mehrere Bilder bei echtem Anflug arbeitet. So geht's: einschalten, ein paar Kontakte pingen und anfliegen (gern auch vor hellen Asteroiden), wieder ausschalten, den Ordner schicken. Das Speichern läuft neben dem Lesen her und kann die Bildrate etwas senken. Ausschalten löscht nichts; „Gespeicherte Bilder“ leert den Ordner.
- **Gespeicherte Bilder:** Größe der Ordner und Knopf zum Leeren. Die bestätigten Scans (Trainingsdaten) sind ein eigener Ordner und bleiben beim Leeren der übrigen erhalten.

Die Schalter gelten für alle Geräte und bleiben nach einem Neustart oder Update erhalten (`data\dev\settings.json`).
