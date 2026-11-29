# Anleitung

Details zur Bedienung. Kurzüberblick und Installation: [README](../README.md).

## Tablet oder Handy verbinden

Im Fenster auf „Verbinden“ (oder Tray, „Gerät verbinden“) und den QR-Code mit dem Handy scannen. Das Gerät muss im selben WLAN sein wie der PC. Fragt die Windows-Firewall nach Netzwerkzugriff, für **private Netzwerke** erlauben.

Einstellungen, Zugangsschlüssel und Loadouts liegen unter `%APPDATA%\BlackHalo` (Ordner öffnen über das Tray-Menü) und bleiben bei Updates und beim Deinstallieren erhalten. Eigene Einstellungen gehören in `%APPDATA%\BlackHalo\config\local.json`.

## Tasten anpassen

Controls ist zur Zeit **gesperrt**: Das Menü ist ausgegraut, und das Tool sendet keine Tasten. Zum Testen einschalten: in der lokalen Config `"modules": { "controls": { "enabled": true } }`, dann das Tool neu starten.

Die Buttons stehen unter `modules.controls` in der Config. Eigene Buttons gehören in die lokale Config (`%APPDATA%\BlackHalo\config\local.json`). Dort ersetzt die Liste `buttons` die Standardliste komplett.

```json
{
  "modules": {
    "controls": {
      "target": { "process": "StarCitizen.exe" },
      "buttons": [
        { "id": "landing-gear", "label": "Fahrwerk", "key": "n" },
        { "id": "eject", "label": "Aussteigen", "key": "y", "hold": 1500 },
        { "id": "power", "label": "Energie", "key": "ralt+u" }
      ]
    }
  }
}
```

- **`key`:** eine Taste oder Kombination mit `+`, höchstens 4 Tasten. Namen wie in Star Citizens Keybinds (US-Layout): `a`–`z`, `0`–`9`, `f1`–`f24`, `lalt`/`ralt`, `lctrl`/`rctrl`, `lshift`/`rshift`, `space`, `enter`, `tab`, `escape`, `up`/`down`/`left`/`right`, `np_0`–`np_9`, `np_add` usw. (vollständige Liste in `src/modules/controls/input/keys.ts`). Kurzformen: `alt`, `ctrl`/`strg`, `shift`, `esc`.
- **US-Layout heißt:** Es zählt die Position der Taste, nicht die Beschriftung. Auf einer deutschen Tastatur ist `z` die Taste mit dem „Y“ und umgekehrt. Genau so erwartet es das Spiel.
- **`hold`:** Taste so viele Millisekunden halten (für Aktionen, die im Spiel „halten“ verlangen). Ohne `hold` gibt es einen kurzen Druck (50 ms).
- **`target.process`:** Programm, das die Tasten bekommt. Standard `StarCitizen.exe`, zum Testen z. B. `notepad.exe`.
- **`driver`:** `auto` (Standard: unter Windows echte Tasten, sonst `mock`), `windows` oder `mock` (nur protokollieren).
- Feintuning, nur falls nötig: `tapMs` (Dauer eines kurzen Drucks), `comboGapMs` (Pause zwischen den Tasten einer Kombination), `focusSettleMs` (Wartezeit nach dem Wechsel ins Spiel).

**So kommt der Tastendruck an:** Vor jedem Druck prüft das Tool, ob das Zielprogramm im Vordergrund ist, und holt es notfalls nach vorn (auch aus der Minimierung). Gelingt das nicht oder läuft es nicht, wird **nichts** gesendet, und die Oberfläche zeigt eine Meldung. Tasten landen nie in einem anderen Fenster. Mehrere Drücke laufen strikt nacheinander. Mehr als 5 wartende werden abgelehnt.

**Wichtig:** Läuft Star Citizen bzw. der RSI Launcher **als Administrator**, lässt Windows Tastendrücke von normalen Programmen nicht durch (ohne Fehlermeldung). Dann das Spiel normal starten, nicht als Administrator.

Ein Knopfdruck ist genau eine Tastenaktion, wie bei einem Stream Deck. Keine Automatik, keine Wiederholungen, keine Verbindung zwischen Texterkennung und Tastendrücken. Das Tool liest keinen Spielspeicher, schleust nichts ins Spiel ein und ändert keine Spieldateien. Tasten gehen über die normale Windows-Schnittstelle (`SendInput`).

## Mining Companion

Rechner für die Prospector: Steinwerte eingeben (oder einlesen), Loadout wählen. Das Tool sagt, ob der Stein brechbar ist, mit wie viel Laserleistung, und auf welche Entfernung (z. B. „45 % bei 39 m“). Reicht der Laser nur mit Gadget, steht dort „Machbar mit Gadget“. Der aktuelle Scan ist zwischen PC, Handy und zweitem Bildschirm synchron.

### Scan einlesen (OCR)

Das Tool liest das Scan-Panel aus einem Bild des Bildschirms (1920×1080, englisches HUD). Das Sichtfeld (FOV) ist egal: Das HUD wird mit dem FOV kleiner oder größer (bei FOV 100 etwa 0,87× so groß wie bei FOV 86), das Tool erkennt die Größe selbst (getestet mit FOV 86 und 100, künstlich nachgestellt etwa FOV 70–120).

- **Am PC einlesen** (Knopf im Rechner, z. B. am Handy, während du im Spiel bist): Die Desktop-App fotografiert den Hauptbildschirm und trägt die Werte ein. Star Citizen sollte im Modus „Randloses Fenster“ laufen, im exklusiven Vollbild kann die Aufnahme schwarz sein.
- Der Hotkey Alt+Shift+S kommt nicht an, solange das Spiel den Fokus hat. Im Spiel deshalb den Knopf am Handy nutzen.
- Alternativ im Rechner: „Screenshot einlesen“ (Bilddatei) oder ein Bild mit **Strg+V** einfügen.
- Unsichere Werte (v. a. 0/6/8/9) sind **gelb markiert**. Prüfen, ggf. korrigieren, dann „Alles geprüft“. Vor hellem Planetenboden ist mehr gelb. Bei einem anderen FOV als 86 ist ebenfalls mehr gelb: Die eigene Ziffernerkennung, die viele Zweifel bei FOV 86 ausräumt, ist nur dafür gelernt. Erkennt das Tool die Größe des Panels nicht sicher, ist alles gelb. Ein JPEG oder ein Bild in anderer Auflösung ergibt ebenfalls deutlich mehr gelb (die Kompression verändert die Ziffern); am besten „Am PC einlesen“ oder ein PNG in 1920×1080.
- **Führende 0:** Eine Zahl, die mit 0 und einer weiteren Ziffer beginnt („055“, „05.56“, „0972“), zeigt das HUD nie; das ist die durchgestrichene Null der HUD-Schrift statt einer 8. Das Tool ersetzt diese 0 durch eine 8 („055“ wird 855), wenn der Wert dann möglich ist (Qualität dreistellig, Resistenz bis 100 %, Masse passt zu SCU), und schreibt einen Hinweis dazu („Führende 0 durch 8 ersetzt …“). Das Feld bleibt **gelb**: Bitte prüfen, es könnte auch eine andere Ziffer sein (gemessen an 195 Scans: alle 8 Fälle mit bekanntem Wert waren eine 8). Grün wird es nur, wenn ein Vergleichsbild den Wert selbst sicher liest. Echte Nullen wie Resistenz „0“, Qualität „0“ (Inert) oder Instabilität „0.45“ bleiben, wie sie sind. Beginnt eine Resistenz oder Instabilität mit „00“ (doppelt gelesene Null, z. B. „00“ statt 0 %), ersetzt das Tool nichts. Bei Anteilen behält es die Lesung, wenn die Summe nur so auf 100 % kommt. Wurde Masse oder SCU ersetzt, bitte beide Werte prüfen.
- **Vergleichsbilder:** Bleiben nach „Am PC einlesen“ Felder gelb, nimmt die App danach automatisch noch 2 Bilder auf und liest sie genauso (die Werte stehen schon vorher da). Das Scan-Panel dafür noch etwa 2 s im Blick halten; leichte Bewegung hilft sogar, weil die Ziffern dann anders auf den Pixeln liegen. Grün wird ein gelbes Feld nur, wenn ein anderes Bild denselben Stein zeigt und genau dieses Feld dort sicher mit demselben Wert liest (bei Resistenz und Instabilität Wert und Farbe zusammen). Werte werden dabei nie geändert, es fällt nur die Markierung weg (gemessen an 11 Steinen: etwa 20 % weniger gelb, kein falscher Wert grün). Hast du ein Feld inzwischen selbst geändert, bleibt es, wie du es eingetragen hast. Nur mit Star Citizen im Vordergrund, nicht bei hochgeladenen Screenshots.
- Bilder werden standardmäßig **nicht** gespeichert. Wer beim Verbessern der Texterkennung hilft, schaltet im Menü **Dev** „OCR-Scans als Bild speichern“ ein. Dann liegen die letzten 60 Lesungen in `data\mining\ocr-samples` (Vergleichsbilder getrennt in `ocr-samples\witness`, die letzten 120), und „Alles geprüft“ legt den Scan mit Bildausschnitt in `data\mining\ocr-samples\confirmed` ab (bis 200 Stück, ca. 0,5 MB pro Scan). Im Menü Dev steht auch, wie viel Platz die Ordner belegen, und man kann sie dort leeren.
- Die Texterkennung (PaddleOCR) läuft lokal auf der CPU, ca. 0,5–0,7 s pro Bild (bei anderem FOV etwas länger, ohne Scan-Panel im Bild bis ~1 s).
- Ausschalten: in `config\local.json` unter `modules.mining` `"ocr": false`.

### Radar-Signatur

Oben im Mining-Bereich: Zahl vom Radar eintippen (z. B. 16.960), optional den Ort wählen. Das Tool zeigt, was dahinter steckt: Erz × Anzahl Steine (16.960 = Kupfer ×4), Bodenvorkommen (ROC 4000, Handabbau 3000, Bergung/Pflanzen 2000 je Teil), Wracks. Mehrdeutige Werte zeigen alle Möglichkeiten, sonst Kombinationen aus zwei Kontakten. Daten: Spieldaten 4.10.3 (scunpacked).

**Live lesen** (Knopf im Feld Radar-Signatur, nur mit der Desktop-App): Das Tool nimmt etwa 3–4x pro Sekunde den Bereich um das Fadenkreuz auf (nur diesen Ausschnitt, das geht in wenigen Millisekunden; früher etwa einmal pro Sekunde), findet die Signatur-Schilder nach einem Ping (am Pin links der Zahl) und zeigt sie mit Deutung auf allen Geräten. Gelesen wird doppelt: mit der Texterkennung (nur bekannte Signaturen) und mit einer eigenen Erkennung der Schild-Schrift. Eine Zahl zählt nur, wenn beide dieselbe lesen; liest nur einer der beiden eine Zahl oder widersprechen sie sich, zählt sie nicht. Sofort angezeigt wird sie nur, wenn beide deutlich sind, dieselbe Lesung auch um einen halben Pixel verschoben noch gilt und die Zahl keinen bekannten „Zwilling“ mit einer 1 mehr oder weniger hat (bei 17,200 gibt es 7,200, bei 2,000 gibt es 12,000; dort ist der typische Fehler eine überstrahlte oder zusätzliche 1). Sonst sammelt das Tool über mehrere Bilder: Angezeigt wird die Zahl, wenn sie am selben Schild in mindestens drei verschiedenen Blicken gelesen wurde (mindestens 0,6 s auseinander und mit sichtbar anderem Hintergrund rund um das Schild, wie beim Anfliegen; ein stehendes Bild zählt nur einmal, und HUD-Linien wie das Kursband zählen nicht als Hintergrund), kein Bild in den letzten 20 Sekunden eine leicht verwechselbare Zahl gelesen hat (eine Ziffer anders, eine 1 mehr oder weniger, oder beides) und keine verwechselbare Zahl schon angezeigt wird. Beim Anfliegen dauert das meist ein bis zwei Sekunden; schaut man still auf einen Kontakt vor dunklem Hintergrund, erscheinen solche Zahlen eventuell nicht. **Grenze:** Ein Lesefehler, der in jedem Bild gleich aussieht, wird so nicht abgefangen, z. B. eine führende 1, die ein heller Asteroid beim ganzen Anflug überstrahlt (17,200 als 7,200), oder ein heller Strich, der direkt vor der Zahl stehen bleibt (2,000 als 12,000). Bei Zahlen, die es auch mit einer 1 mehr oder weniger gibt, im Zweifel selbst hinschauen. Lieber nichts als eine falsche Zahl: Werte, die keine bekannte Signatur sind (z. B. zwei Kontakte auf einer Zahl), zeigt das Live-Lesen nicht, die bitte von Hand eintippen. Bei sehr kleiner Schrift hilft Heranzoomen (F), bis etwa 2,5-fach. Färbt sich das HUD bei starken G-Kräften rot, liest das Live-Lesen nichts; schon angezeigte Kontakte bleiben stehen. Grenzen: Der Pin links der Zahl muss farbig sein (orange, grün, blau; ein weißer Pin oder ein Hintergrund, der farbiger ist als der Pin, wird nicht gefunden), und die Schild-Schrift ist bisher nur an orangen Schildern (Prospector, 1920x1080, Aaron Halo) gelernt. Bei anderen HUD-Farben oder Auflösungen kann das Live-Lesen deshalb nichts anzeigen; dann bitte mit dem Dev-Schalter „Radar: alle Bilder speichern“ ein paar Bilder aufnehmen und schicken. Läuft nur, solange Star Citizen im Vordergrund ist. Tippen auf einen Eintrag übernimmt ihn ins Feld. Der gewählte **Ort** gilt auch fürs Live-Lesen und das Overlay, für alle Geräte gleich: Deutungen, die dort laut Spieldaten nicht vorkommen, fallen weg (im Aaron Halo z. B. ROC-Vorkommen und Pflanzen, 4.000 ist dort Bergung ×2). Passt keine Deutung zum Ort, steht das dabei (Ort falsch gewählt oder Lesefehler). Unter dem Knopf steht der Stand, z. B. „Live: läuft · 85 ms pro Bild (Aufnahme 3 per GDI, Erkennung 82) · 3,1 Bilder/s“. Das Lesen nimmt sich höchstens etwa ein Viertel eines Prozessorkerns; auf langsameren PCs sind es deshalb weniger Bilder pro Sekunde. Steht dort **„per Screenshot“** (Aufnahme ~700 ms, etwa 1 Bild pro Sekunde), klappt die schnelle Aufnahme gerade nicht, der Grund steht dahinter und im Log (`[Bildschirmaufnahme]`). Das Live-Lesen läuft dann im alten, langsameren Takt weiter (etwa 1 Bild pro Sekunde). Häufigste Ursache: Star Citizen im echten Vollbild statt „Randloses Fenster“ (Aufnahme schwarz oder „Bild eingefroren“); bitte auf Randloses Fenster stellen. Die App versucht es nach einer Minute von selbst wieder. Einstellungen unter `modules.mining`: `signatureIntervalMs` (angestrebter Abstand zweier Bilder, Standard 250, mindestens 100; die CPU-Grenze gilt immer), `signatureFastCapture` (Standard `true`; `false` = immer der alte, langsame Screenshot, falls die schnelle Aufnahme auf einem PC Probleme macht), `gameProcess` (Standard `StarCitizen.exe`).

### Overlay über dem Spiel

Tray-Menü, „Overlay über dem Spiel“, oder vom Handy (Mining, „Overlay“). Ein durchsichtiges, durchklickbares Fenster über dem Hauptbildschirm (Star Citizen im Modus „Randloses Fenster“). Beim Live-Lesen steht die Deutung jeder Radar-Signatur direkt neben dem Marker. Kein Eingriff ins Spiel, nur Anzeige. Das Overlay ist von Bildschirmaufnahmen ausgenommen, damit die eigene Texterkennung es nicht mitliest.

**Wenn das Overlay ausfällt:** Es heilt sich selbst, meist innerhalb von 10–30 Sekunden. Erst wenn es danach immer noch leer bleibt: Tray-Menü, „Overlay über dem Spiel“ aus und wieder an. Jede Heilung steht mit Grund im Log (Tray-Menü, „Log-Ordner öffnen“, `blackhalo.log`, Zeilen mit `Overlay`). Bitte bei Problemen diese Zeilen schicken, sie zeigen die Ursache:

| Logzeile (Anfang) | Bedeutung | Was die App tut |
| --- | --- | --- |
| `Overlay: Darstellung beendet (…)` | Darstellung der Overlay-Seite abgestürzt (z. B. Grafiktreiber-Reset, Speicher) | Fenster neu aufbauen |
| `Overlay: Fenster reagiert nicht` | Seite hängt | Fenster neu aufbauen |
| `Hilfsprozess beendet: GPU …` und `Overlay: Grafikprozess beendet …` | Grafikteil der App abgestürzt; durchsichtige Fenster bleiben danach oft leer | Fenster neu aufbauen |
| `Overlay: Laden fehlgeschlagen …` | Seite nicht geladen (Server kurz weg oder gestoppt) | erneut laden, Abstand wächst 2, 4, 8, 16 bis 30 s; ins Log nur die ersten 5 Versuche, danach einer alle 5 Minuten. Nach dem Serverstart lädt das Overlay sofort neu |
| `Overlay: Seite geladen (nach … Fehlschlägen)` | Server wieder erreichbar | – |
| `Overlay: Seite nicht verfügbar (HTTP 404 …)` | Server läuft, hat die Overlay-Seite aber nicht (Mining-Modul ausgeschaltet oder nicht geladen) | jede Minute nachsehen (im Log nur alle 5 Minuten), sonst nichts; in `config\local.json` prüfen, ob `modules.mining` `"enabled": false` steht, sonst Server-Log nach einem Fehler beim Laden des Mining-Moduls durchsehen |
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

Der Zugangsschlüssel steht nie im Log (`token=***`). Die Dev-Schalter (Menü „Dev“) wirken nicht auf das Overlay: Sie ändern nur, was der Server speichert.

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

## Menü „Dev“

Schalter für die Entwicklung des Tools. Für normales Spielen alles auf „Aus“ lassen.

- **OCR-Scans als Bild speichern:** Trainingsdaten für die Texterkennung (siehe Mining).
- **Radar-Bilder speichern:** Bilder vom Live-Lesen der Radar-Signaturen (die letzten 60).
- **Radar: alle Bilder speichern (Fehlersuche):** beim Live-Lesen alle 3 Sekunden das Bild, auch wenn keine Zahl erkannt wurde, dazu eine Liste aller gefundenen Textkästen mit dem gelesenen Text und dem Grund, warum sie verworfen wurden (`data\mining\signature-frames`, die letzten 200). Nur zum Einsammeln von Problemfällen, danach wieder aus.
- **Radar: jedes Bild speichern (dicht, für Mehrbild-Messung):** beim Live-Lesen jedes Bild (etwa 3–4 pro Sekunde) mit allen Kästen, Lesungen und der Entscheidung, ob eine Zahl über mehrere Bilder bestätigt wurde und warum nicht (`data\mining\signature-frames-dense`, die letzten 1.200 Bilder, gut 5 Minuten, etwa 350 MB). Wofür: Damit lässt sich messen, wie gut die Bestätigung über mehrere Bilder bei echtem Anflug arbeitet. So geht's: einschalten, ein paar Kontakte pingen und anfliegen (gern auch vor hellen Asteroiden), wieder ausschalten, den Ordner schicken. Das Speichern läuft neben dem Lesen her und kann die Bildrate etwas senken. Ausschalten löscht nichts; „Gespeicherte Bilder“ leert den Ordner.
- **Gespeicherte Bilder:** Größe der Ordner und Knopf zum Leeren. Die bestätigten Scans (Trainingsdaten) sind ein eigener Ordner und bleiben beim Leeren der übrigen erhalten.

Die Schalter gelten für alle Geräte und bleiben nach einem Neustart oder Update erhalten (`data\dev\settings.json`).
