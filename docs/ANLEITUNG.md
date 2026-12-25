# Anleitung

Details zur Bedienung. Kurzüberblick und Installation: [README](../README.md).

## Tablet, Handy oder Laptop verbinden

Im Fenster unten links auf das Handy-Symbol über „Verbunden“ klicken (oder Tray, „Gerät verbinden“) und den QR-Code mit dem Handy scannen. Am Handy sitzt das Symbol rechts in der unteren Leiste. Das Gerät muss im selben WLAN sein wie der PC. Fragt die Windows-Firewall nach Netzwerkzugriff, für **private Netzwerke** erlauben.

**Laptop oder PC ohne Kamera:** Unter „Verbinden“ steht im Kasten „Laptop oder PC ohne Kamera“ die Adresse, zum Beispiel `http://192.168.178.20:3000`. Tippe sie am Laptop im Browser ein, mit `http://` und der Zahl am Ende. Dort gibst du den sechsstelligen Code ein, der am PC danebensteht. Der Laptop bleibt danach verbunden, genau wie nach dem QR-Code.

- Der Code wechselt alle paar Minuten. Lass „Verbinden“ am PC offen, bis der Laptop verbunden ist, dann siehst du immer den aktuellen.
- Nach fünf falschen Eingaben ist die Eingabe eine Minute gesperrt, und am PC erscheint ein neuer Code.
- Lädt die Seite gar nicht: gleiches Netzwerk prüfen, `http://` statt `https://` und die Windows-Firewall am Gaming-PC (private Netzwerke erlauben).

Einstellungen, Zugangsschlüssel und Loadouts liegen unter `%APPDATA%\BlackHalo` (Ordner öffnen über das Tray-Menü) und bleiben bei Updates und beim Deinstallieren erhalten. Eigene Einstellungen gehören in `%APPDATA%\BlackHalo\config\local.json` (alle Schlüssel und die Dateien im Datenordner: [Entwicklung, Config und Datenordner](ENTWICKLUNG.md#config-umgebungsvariablen-datenordner)).

## Tasten anpassen

Controls ist im Standard **aus** (nicht im Menü, das Tool sendet keine Tasten). Einschalten unter **Einstellungen**, Abschnitt **Allgemein** (gilt für LIVE und PTU gleich); ein Eintrag in der lokalen Config (`"modules": { "controls": { "enabled": … } }`) überstimmt den Schalter. Tasten gehen immer nur an **StarCitizen.exe**; das Ziel ist fest und nicht einstellbar.

### Deck

Controls besteht aus dem Deck: quadratische Kacheln auf festen Seiten. Sie zeigen Zustände und Werte direkt an und passen sich PC, Tablet und Handy selbst an. Die Beschriftungen sind englisch und kurz, wie im Cockpit; am PC zeigt der Mauszeiger bei Schaltern, Anzeigen und Warnlampen den deutschen Namen. Im Spiel ist das Deck noch nicht geprüft.

- **Anlegen musst du nichts:** Beim ersten Öffnen von Controls legt das Tool das Deck aus der Vorlage an, je eins für LIVE und PTU.
- **Voll nutzbar** ist es mit Telemetrie und dem Treiber „Spielaktion“, beides ist Standard (siehe [Telemetrie](#telemetrie-sc-50)). Im Spiel müssen dafür **Game Telemetry** und **Game Telemetry Actions** an sein.
- **Tasten bitte im Spiel prüfen:** Die Tasten der Vorlage stammen aus Star Citizen 4.10 und sind unter 5.0 noch nicht geprüft. Sie zählen beim Treiber „Tasten“ und bei Kacheln ohne Spiel-Aktion.

### Seiten, Auto-Seite und Vollbild

| Seite | Inhalt |
|---|---|
| PILOT | Boost, Tempo, Schilde, Hülle, Treibstoff, Warnlampen, Fahrwerk, Licht, Quantum |
| SHIP | Energie, Türen, Fahrwerk, Geschütze |
| WEP | Warnlampen, Waffen-Einstellungen |
| IFCS | Flughilfen, G-Kraft, Tempobegrenzer |
| SELF | Gesundheit, Umgebung, CrimeStat, Auftrag, Kontostand, mobiGlas, Helm |
| SOCIAL | Funk, Headtracking, VR und die Ordner SIGNAL, HAPPY, HOSTILE, MOOD mit Emotes |
| MINE, SALV, SCAN | Mining, Salvage, Scannen |

- **Seite wechseln:** Reiter antippen, eine Seiten-Kachel (z. B. SHIP) drücken oder mit Finger bzw. Stift nach links oder rechts wischen. Mit der Tastatur wählen `1` bis `9` den Reiter, wenn das Deck den Fokus hat (vorher einen Reiter anklicken).
- **Ordner** öffnen sich über ihre Kachel, „Zurück“ (Kachel mit „BACK“ oder Pfeil) schließt sie wieder.
- **Nach einem Seitenwechsel** nimmt das Deck 0,3 s lang keinen Druck an. So trifft ein zweiter Tipp nicht die neue Kachel unter dem Finger.
- **Am Handy** gibt es eine kompakte Ansicht mit eigener Auswahl (15 statt 32 Plätze), damit die Kacheln groß genug bleiben. WEP, IFCS und die Ordner haben keine eigene Handy-Fassung, dort stehen ihre Kacheln untereinander zum Scrollen. SOCIAL zeigt am Handy eine Auswahl der Emotes; Funk, Headtracking, VR und die Ordner liegen im zusätzlichen Reiter **COMMS**. Im Querformat stehen die Reiter links, und der Knopf mit den drei Punkten holt Auto-Seite, Vollbild und Bearbeiten.
- **Auto-Seite** (nur mit Telemetrie, Standard an): Das Deck blättert nach der Situation im Spiel, sobald sie 1 s lang anliegt: Pilotensitz → PILOT, Crew-Sitz → SHIP, Geschützsitz → WEP, zu Fuß und EVA → SELF, im Mining-, Salvage- und Scan-Modus → MINE, SALV, SCAN. Eine von Hand gewählte Seite bleibt, bis sich die Situation ändert. Im Menü, beim Laden, nach dem Tod, beim Bearbeiten und solange ein Finger aufliegt, blättert es nicht. Der Schalter gilt je Gerät und Profil. Blättern löst nie etwas im Spiel aus.
- **Vollbild** blendet die Navigation aus, noch einmal drücken beendet es. Kann der Browser kein echtes Vollbild (z. B. auf dem iPhone), bleibt nur seine eigene Leiste stehen.
- **Bildschirm wach halten** kann das Deck nur am PC selbst. Am Handy und Tablet erlaubt der Browser es über WLAN nicht: Stelle dort die Bildschirmsperre im Gerät länger ein.

### Was die Kacheln zeigen

- **Schalter** (Tastenkappe mit Leuchte, z. B. GEAR): grün = an bzw. ausgefahren, graue Leuchte = aus. Gelb pulsierend heißt: fährt gerade aus oder ein, oder wartet nach deinem Druck höchstens 3 s auf die Antwort des Spiels. So lange sendet ein weiterer Druck nichts.
- **Anzeigen und Warnlampen** senden in der Vorlage nichts. Ausnahme ist **G METER** auf der Seite IFCS: Ein Druck setzt den Höchstwert zurück. „—“ heißt: kein Wert, nie 0.
- **MASTR** wechselt zwischen SCM und NAV (mit dem Treiber „Spielaktion“ nur, solange die Telemetrie den Modus meldet, sonst ist die Kachel gesperrt), **OPER** schaltet den Betriebsmodus weiter, **QDRIVE** zeigt und schaltet den Quantum-Antrieb.
- **Kachel mit dem Zeichen** (rechts unten): zeigt den Spielzustand. Antippen wechselt zu den Bildern pro Sekunde von Spiel und Server und sendet nichts. „DEBUG OFF“ heißt, dass das Spiel diese Zahl nicht liefert.

| Text auf der Kachel | Bedeutung |
|---|---|
| WARTET | Das Tool arbeitet noch einen anderen Druck ab oder hat noch keine Antwort. Drücke laufen nacheinander, warten schon 5, lehnt das Tool weitere ab. |
| NO KEY | Beim gewählten Treiber ist nichts zum Senden hinterlegt, meist fehlt beim Treiber „Tasten“ die Taste. |
| NO CMD | Das Spiel bietet diese Aktion gerade nicht an. Steht das überall, ist wahrscheinlich **Game Telemetry Actions** aus. |
| NO DATA | Das Spiel meldet dazu keinen Wert. Ein Schalter sendet dann nichts, solange die Telemetrie läuft. |
| N/A | Das gibt es in diesem Schiff nicht. |
| INOP | Der letzte Druck hat nicht geklappt, die Meldung nennt den Grund. |
| STALE | Vom Spiel kommen keine neuen Daten, gezeigt wird der letzte Wert. |
| OFFLINE | Keine Verbindung zum Spiel oder zum PC. |
| PASSPHRASE | Die Passphrase fehlt oder stimmt nicht (siehe [Telemetrie](#telemetrie-sc-50)). |
| HIDDEN | Persönlicher Wert, gerade nicht freigegeben (siehe unten). |

Ist deine Spielfigur gestorben, färbt sich das Deck rot, bis zum Respawn, höchstens 30 s. Auf kleinen Kacheln fehlen manche Nebentexte wie „NO DATA“; dann zeigt ein gestrichelter Rahmen, dass kein Wert da ist. Ist die Telemetrie ausgeschaltet, haben Schalter keine Leuchte, lassen sich aber drücken.

### Halten und nicht umkehrbare Aktionen

**Halten, solange gedrückt:** LIM UP, LIM DN, PTT, PTT PROX, SELF CAM und SCAN (mit „HOLD“ oder einem kleinen Pfeil markiert) messen, wie lange du drückst. **Gesendet wird erst beim Loslassen**, dann genauso lange (0,05 bis 10 s).

- **Echtes Sprechen geht mit PTT deshalb nicht:** Der Befehl kommt erst an, wenn du die Kachel loslässt. Nimm zum Sprechen die Taste am PC.
- Rutscht der Finger von der Kachel, wechselt die Seite oder reißt die Verbindung ab, wird nichts gesendet.
- Während das Tool eine Taste hält, warten alle anderen Kacheln. Erlaubt das Spiel bei einer Aktion kein Halten, tippt das Tool sie nur an.

**Nicht umkehrbar** (rotes Symbol) sind EJECT (Schleudersitz), DESTRUCT (Selbstzerstörung), EXT SEAT (Notausstieg) und JETTISON (Fracht-Abwurf). Halte die Kachel **eine Sekunde** gedrückt, bis sie sich rot gefüllt hat, und lass dann los. Kurzes Antippen löst nichts aus. Willst du es dir anders überlegen, zieh den Finger von der Kachel. Beim Treiber „Tasten“ trägst du die Taste erst unter „Bearbeiten“ ein.

In Decks aus Version 0.4.2 waren diese vier Kacheln gesperrt. Sie sind jetzt ohne dein Zutun benutzbar, Beschriftung, Aussehen und Platz bleiben.

### Kacheln bearbeiten

**Bearbeiten** (oben rechts) antippen, dann die Kachel. Solange das läuft oder ein Dialog offen ist, geht **nichts** ans Spiel. Gespeichert wird erst mit **Fertig**, **Abbrechen** verwirft alles.

**Kachel ändern** (gilt **auf allen Seiten**, auf denen sie liegt):

- **Beschriftung:** höchstens 40 Zeichen.
- **Taste:** eintippen oder **Aufnehmen** und die Taste bzw. Kombination auf der Tastatur drücken. `Esc` oder ein Klick daneben bricht die Aufnahme ab, die bisherige Taste bleibt dann.
- **Spiel-Aktion:** optional, Aktionsname des Spiels, z. B. `v_lights`. Mit Aktion geht die Kachel über die Schnittstelle des Spiels, ohne sendet sie ihre Taste (siehe [Tasten, Treiber und Sperren](#tasten-treiber-und-sperren)).
- **Auslösen:** **Tippen**, **Feste Zeit** (0,1 bis 10 Sekunden, das Tool hält die Taste für dich) oder bei reinen Befehlen **Gedrückt** (halten, solange gedrückt).
- **Aussehen:** Hintergrund, Randfarbe, Rand (durchgezogen, gestrichelt, gestreift), Stärke (dünn, mittel, dick) und Leuchten (nach innen, in der Randfarbe). Farben wählst du aus der Palette oder als eigene Farbe, die Vorschau oben im Dialog zeigt das Ergebnis. **Aussehen zurücksetzen** stellt alles auf Standard.
  - Zustände haben Vorrang vor deinen Farben: STALE, OFFLINE, INOP, PASSPHRASE, die rote Färbung nach dem Tod und Hinweise wie NO KEY liegen darüber. Die aktive Seiten-Kachel bleibt hellblau.
  - Die Schrift hat keine eigene Farbe. Auf **hellem** Hintergrund werden zu blasse Schrift und Symbole automatisch schwarz. Die Tastenkappe eines Schalters bleibt dunkel.
  - Sehr dicke Ränder können lange Beschriftungen berühren; nimm dann „Mittel“ oder „Dünn“.

Warnlampen, Seiten und andere Kacheln, die nie etwas senden, haben nur Beschriftung und Aussehen.

**Plätze ändern** (gilt **nur für die gezeigte Seite und Ansicht**, große und kompakte Ansicht haben eigene Plätze):

- **Verschieben und tauschen:** Kachel mit Maus, Finger oder Stift auf einen anderen Platz ziehen. Ein belegter Platz **tauscht**. Mit der Tastatur schiebt **Alt + Pfeiltaste** die ausgewählte Kachel, `Esc` bricht ein laufendes Ziehen ab.
- **Auf eine andere Seite:** Kachel auf einen Reiter ziehen und kurz halten. Die Seite wechselt, dann auf einen Platz dort ablegen.
- **Leeren** (im Dialog) nimmt die Kachel nur von dieser Seite.
- **Platz füllen:** Auf einem freien Platz steht ein Plus. Es öffnet den Katalog mit allen Kacheln, die auf der Seite noch fehlen, mit Suchfeld. Eine Kachel darf auf mehreren Seiten liegen.
- **Eigene Kachel:** Im Katalog auf **Neue Kachel anlegen** tippen und die Art wählen: **Taste** (sendet Taste oder Spiel-Aktion), **Schalter** (zusätzlich mit dem Zustand aus dem Spiel) oder **Anzeige** (ein Wert aus dem Spiel, z. B. als Monitor, Zahl, Balken oder Ring). Danach stellst du Taste, Spiel-Aktion und Aussehen ein.
- **Andere Seite bearbeiten:** Reiter antippen oder wischen, oder im Dialog einer Seiten- oder Ordner-Kachel **Seite öffnen**.

**Zurück zur Vorlage:** Weicht eine Kachel ab, steht in ihrem Dialog **Auf Vorlage zurücksetzen**. Fürs ganze Deck auf einmal gibt es keinen Knopf (siehe [Sicherungen](#mehrere-geräte-und-sicherungen)).

**Nicht möglich:** einzelne Kacheln größer oder kleiner machen und eigene Seiten anlegen.

**Ungespeicherte Änderungen:** Wechselst du beim Bearbeiten auf eine andere Seite des Tools, fragt es „Änderungen verwerfen?“. Mit **Weiter bearbeiten** bleibt alles, wie es ist, mit **Verwerfen** sind die Änderungen weg. Beim Schließen des Programmfensters kommt dieselbe Frage. Beim Neuladen oder Schließen im Browser fragt der Browser selbst nach; manche Handy-Browser (z. B. Safari auf dem iPhone) tun das nicht. **Nicht** gefragt wird bei „Beenden“ im Tray-Menü, beim Installieren eines Updates und beim Herunterfahren von Windows. Meldet „Fertig“ „Keine Verbindung zum PC“, sind deine Änderungen noch da: Verbindung prüfen und noch einmal „Fertig“ drücken.

**Treiber „Tasten“:** In der Vorlage haben nur 22 Kacheln eine Taste (z. B. GEAR, LIGHTS, ATC), alle anderen Befehle zeigen „NO KEY“. Trage eine Taste ein oder nimm den Treiber „Spielaktion“. Die Tasten stammen aus Star Citizen 4.10 und sind unter 5.0 nicht geprüft.

### Persönliche Werte

**Kontostand** (UEC), **CrimeStat** und **Auftrag** (MISSION) überträgt der PC nur, solange mindestens ein Gerät eine Deck-Seite mit einer dieser Kacheln zeigt: in der Vorlage SELF, in der großen Ansicht auch SCAN. Dann gehen aber alle drei Werte an **alle verbundenen Geräte**, auch an die, die gerade etwas anderes zeigen. Das endet, sobald kein Gerät sie mehr zeigt, z. B. nach einem Seitenwechsel oder wenn der Bildschirm ausgeht. Verschwindet ein Gerät ohne Abmeldung aus dem WLAN, kann es etwas dauern, bis der PC das merkt. Willst du das nie, leere diese Kacheln auf SELF und SCAN, in der großen und in der kompakten Ansicht. Im Log stehen die Werte nicht.

Die übrigen Werte, auch Gesundheit und Umgebung, gehen an alle verbundenen Geräte, sobald die Telemetrie läuft.

### Mehrere Geräte und Sicherungen

Alle Geräte zeigen dasselbe Deck. Änderungen wirken nach „Fertig“ sofort überall, nach einem Verbindungsabriss holt sich jedes Gerät den aktuellen Stand neu. Ändert ein anderes Gerät das Deck, während du es bearbeitest, erscheint „Layout wurde auf einem anderen Gerät geändert.“ mit der Wahl „Neu laden“ oder „Meine Änderungen behalten“. Wechselt jemand währenddessen das **Profil**, gehen ungespeicherte Änderungen verloren.

Gespeichert wird auf dem PC in `%APPDATA%\BlackHalo\data\controls\`, im Ordner `presets-live\` bzw. `presets-ptu\`. Vor jedem Speichern bleibt der vorige Stand als `.bak` daneben liegen; ist die Datei beschädigt, gilt beim Start die Sicherung.

**Ganzes Deck neu aus der Vorlage:** Tool beenden (Tray, „Beenden“), im Ordner des Profils die `.json`-Datei des Decks samt `.bak` an einen anderen Ort verschieben und das Tool starten. Beim nächsten Öffnen von Controls entsteht ein neues Deck.

### Nach dem Update auf 0.4.0

**Vor dem Update** von 0.3.13 oder älter das Tool beenden (Tray, „Beenden“) und den Ordner `%APPDATA%\BlackHalo\data` kopieren. Ältere Versionen können das Deck nicht lesen. Willst du zurück, brauchst du diese Sicherung. Gib sie nicht weiter: Eine eigene Telemetrie-Passphrase steht darin im Klartext.

Ist Controls an, verbindet sich das Tool seitdem auch unter LIVE lokal mit dem Spiel und liest die Passphrase automatisch aus dem Spielprofil. Abschalten unter „Einstellungen“ im Kasten des Profils: Telemetrie-Quelle „Aus“ und Treiber „Tasten“.

### Nach dem Update auf 0.4.1

Controls besteht seitdem nur noch aus dem Deck. Freie Layouts mit Knöpfen und Ordnern und die Vorlagen Kampf, Mining und Salvage gibt es in der Oberfläche nicht mehr.

- **Dein Deck bleibt, wie es ist.** Neue Monitor-Anzeigen (BOOST bis Q FUEL) und ENG auf PILOT kommen nur in ein neues Deck oder wenn du die einzelne Kachel auf die Vorlage zurücksetzt.
- **Alte freie Layouts** (zum Beispiel „Tablet quer“) werden nicht mehr angezeigt. Ihre Dateien bleiben unverändert liegen, das Tool ändert und löscht sie nicht.

### Nach dem Update auf 0.4.3

Einstellungen, Decks und Loadouts bleiben, wie sie sind. Gekoppelte Geräte bleiben verbunden.

- **EJECT, DESTRUCT, EXT SEAT und JETTISON** sind jetzt benutzbar, auch in deinem bestehenden Deck. Zum Auslösen eine Sekunde gedrückt halten, dann loslassen.
- **Laptops ohne Kamera** verbindest du mit Adresse und sechsstelligem Code (Menü „Verbinden“).

### Nach dem Update auf 0.4.2

Zwei Reiter sind neu, drei Dinge sind umgezogen. Einstellungen, Decks und Loadouts bleiben, wie sie sind.

- **Neu im Menü:** „Mining Location“ und „Blueprints“. Wer sie nicht braucht, schaltet sie unter „Einstellungen“ → „Allgemein“ aus.
- **Status und Updates** stehen jetzt in den Einstellungen ganz oben.
- **Verbinden und Einstellungen** öffnest du über die Symbole unten links über „Verbunden“.

### Tasten, Treiber und Sperren

- **Tastennamen:** eine Taste oder Kombination mit `+`, höchstens 4 Tasten. Namen wie in Star Citizens Keybinds (US-Layout): `a`–`z`, `0`–`9`, `f1`–`f24`, `lalt`/`ralt`, `lctrl`/`rctrl`, `lshift`/`rshift`, `space`, `enter`, `tab`, `escape`, `up`/`down`/`left`/`right`, `np_0`–`np_9`, `np_add` usw. (vollständige Liste in `src/modules/controls/input/keys.ts`). Kurzformen: `alt`, `ctrl`/`strg`, `shift`, `esc`.
- **US-Layout heißt:** Es zählt die Position der Taste, nicht die Beschriftung. Auf einer deutschen Tastatur ist `z` die Taste mit dem „Y“ und umgekehrt. Genau so erwartet es das Spiel, und so trägt es auch „Aufnehmen“ ein.
- **Gesperrte Kombinationen:** Alt+Tab, Alt+Esc, Alt+F4, Alt+Leertaste, Strg+Esc, Strg+Umschalt+Esc und Strg+Alt+Entf (auch mit rechter Alt-/Strg-Taste). Windows verarbeitet sie selbst statt Star Citizen. „Fertig“ meldet den Grund und speichert nicht.
- **Treiber:** je Profil unter „Einstellungen“ im Kasten des Profils:
  - **Spielaktion** (`game-action`, Standard unter LIVE und PTU): Eine Kachel mit Spiel-Aktion geht über die Schnittstelle des Spiels, eine ohne sendet ihre Taste. Was gilt, steht je Kachel fest. Es gibt **kein Ausweichen**: Ist das Spiel nicht erreichbar oder lehnt es die Aktion ab, kommt eine Meldung, und es wird nie ersatzweise die Taste gesendet.
  - **Tasten** (`keys`): Jede Kachel sendet ihre Taste, auch wenn sie eine Spiel-Aktion hat.
- **Nicht umkehrbare Aktionen:** `v_eject`, `v_emergency_exit`, `v_self_destruct` und `v_jettison_volatile_cargo` lassen sich eintragen. Die Sekunde Gedrückthalten gilt nur für die vier Kacheln im Deck. Trägst du eine dieser Aktionen bei einer anderen Kachel oder einem eigenen Knopf ein, löst schon das Antippen aus.
- **„NO CMD“ auf der Kachel:** Das Spiel bietet die Aktion nicht an (Spielversion geändert oder Name falsch). Bietet es gar keine an, sind Befehle im Spiel ausgeschaltet; dann nennt die Statuszeile den Schalter (siehe [Telemetrie](#telemetrie-sc-50)).

**So kommt der Tastendruck an:** Vor jeder Taste prüft das Tool, ob Star Citizen im Vordergrund ist, und holt es notfalls nach vorn (auch aus der Minimierung). Gelingt das nicht oder läuft es nicht, wird **nichts** gesendet, und die Oberfläche zeigt eine Meldung. Tasten landen nie in einem anderen Fenster. Mehrere Drücke laufen strikt nacheinander. Mehr als 5 wartende werden abgelehnt.

**Wichtig:** Läuft Star Citizen bzw. der RSI Launcher **als Administrator**, lässt Windows Tastendrücke von normalen Programmen nicht durch (ohne Fehlermeldung). Dann das Spiel normal starten, nicht als Administrator.

Ein Knopfdruck ist genau eine Tastenaktion bzw. ein Befehl, wie bei einem Stream Deck. Keine Automatik, keine Wiederholungen, keine Verbindung zwischen Texterkennung und Tastendrücken. Das Tool liest keinen Spielspeicher, schleust nichts ins Spiel ein und ändert keine Spieldateien. Tasten gehen über die normale Windows-Schnittstelle (`SendInput`).

### Für Entwickler: lokale Config

Unter `modules.controls` in `%APPDATA%\BlackHalo\config\local.json`, wirkt nach einem Neustart:

- **`driver`:** überstimmt die Einstellung. `game-action`, `keys`/`auto` (unter Windows echte Tasten, sonst `mock`), `windows` oder `mock` (nur protokollieren).
- **`tapMs`** (Dauer eines kurzen Drucks, Standard 50), **`comboGapMs`** (Pause zwischen den Tasten einer Kombination), **`focusSettleMs`** (Wartezeit nach dem Wechsel ins Spiel): Feintuning, nur falls nötig.
- Ein früher möglicher Eintrag `target.process` wird ignoriert, das Log meldet das beim Start als Warnung.

## Mining Companion

**Stand unter Star Citizen 5.0:** Die Spieldaten sind noch die von 4.10.3, Werte können abweichen; darauf weist die Seite mit „Spieldaten 4.10, Profil LIVE 5.0 …“ hin. Texterkennung und Overlay sind unter 5.0 noch nicht geprüft.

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
  - In die Felder kommt ein Stein erst, wenn **zwei Lesungen hintereinander** zusammenpassen (gleicher Stein, sicher gelesene Werte gleich) und die Werte **seit mindestens 3 s** gleich gelesen werden. Ein Wert, der erst kürzer so dasteht, bleibt gelb, bis er 3 s gleich gelesen wird. Gelb bleibt gelb wie beim Knopf; ein gelbes Feld wird grün, wenn die andere Lesung genau diesen Wert sicher gelesen hat. Bei weiteren Lesungen desselben Steins wird nur verbessert (gelb → grün, leeres gelbes Feld bekommt einen Vorschlag), nie verschlechtert. Resistenz/Instabilität ändern sich mit einem Modul am Stein; die übernimmt die App nur, wenn Wert und Farbe zweimal sicher gelesen sind. Liest sie dort zweimal sicher einen anderen Wert oder eine andere Farbe, ohne den neuen Wert sicher zu kennen, wird das Feld gelb (der alte Wert bleibt stehen, prüfen).
  - **Was du tippst, wählst oder mit „Alles geprüft“ bestätigst, bleibt** für diesen Stein, egal was danach gelesen wird.
  - **Eingaben vor dem ersten gelesenen Stein** (nach dem Start oder „Scan leeren“, z. B. Masse schon von Hand eingetragen): Liest die App sicher etwas deutlich anderes (anderer Stein), ersetzt sie die Felder ganz. Sonst bleiben deine Eingaben, aber grün nur, wo die App genau denselben Wert liest; alles andere wird gelb zum Prüfen. Nach „Alles geprüft“ bleibt alles stehen, nur sicher anders gelesene Felder werden gelb.
  - **Neuer Stein:** Liest die App zweimal deutlich andere Werte (z. B. andere Masse und SCU), ersetzt sie die Felder ganz, auch deine Eingaben zum alten Stein. Eine einzelne verlesene Ziffer zählt nicht als neuer Stein. Ist sie nicht sicher, bleibt im Zweifel der alte Stein stehen; dann einfach „Am PC einlesen“ drücken.
  - **Kein Panel** (Stein verlassen, Blick weg): Die Werte bleiben stehen.
  - Hinweise zum Lesen (z. B. „Bitte … prüfen“) erscheinen einmal je Stein, nicht bei jeder Lesung; rein technische nur mit Dev-Modul.
  - Takt: Die App sieht etwa 4x pro Sekunde nach, ob sich im Panel etwas geändert hat (neuer Stein, Werte erscheinen, Modul verstellt; das kostet nur wenige Millisekunden), und liest dann sofort, sobald das Bild kurz stillsteht. Neue Werte stehen so meist nach 3–5 s in den Feldern (Median ~4,7 s; bis App 0.3.8: oft 5–10 s); schneller geht es nicht, weil ein Wert erst nach 3 s gleicher Lesung zählt. Zählen die Werte beim Einblenden hoch, übernimmt sie erst die Endwerte: Ein Zwischenstand, der bis zu 3 s stehen bleibt, wird nie grün (bleibt ein Zwischenstand länger stehen, ist er vom Endwert nicht zu unterscheiden). Ändert sich nichts, liest sie etwa alle 5 s nach (falls sie eine Änderung übersieht, z. B. ein Modul nur die Farbe ändert). In jedem Zeitraum von 10 s nimmt sie sich höchstens knapp ein Drittel eines CPU-Kerns (eine Lesung kostet ~0,7 s Rechenzeit), auch auf einem langsamen PC; im Mittel weniger: steht das Panel unverändert da, etwa ein Siebtel eines Kerns (Nachlesen alle ~5 s), ohne Panel weniger. Nur eine einzelne Lesung, die allein schon mehr kostet als die Grenze (sehr langsamer PC oder sehr kleiner Wert unten), kommt dann höchstens einmal je 10 s. Auf einem langsamen PC lässt sich das in `config\local.json` mit `"modules": { "mining": { "scanLiveCpuShare": 0.2 } }` weiter senken (0,1 bis 1); auf einem langsamen PC (typische Lesung, also das Mittel der letzten Lesungen ohne den teuersten Ausreißer, ab ~1,15 s Rechenzeit; bis App 0.3.10 entschied die teuerste der letzten 10, deshalb fiel auch ein normaler PC oft in den festen Takt) oder mit kleinem Wert liest sie in festem Takt wie bis App 0.3.8 (im Median etwas später als dort, dafür hält auch dann jedes 10-s-Fenster die Grenze). Läuft gleichzeitig das Live-Lesen der Radar-Signaturen, hat das Radar Vorrang (es wird nicht langsamer, der Scan liest dann etwas seltener). Nie zwei Lesungen des Scan-Panels gleichzeitig: „Am PC einlesen“ oder „Screenshot“ wartet kurz, bis eine laufende Live-Lesung fertig ist, und Live lesen pausiert, solange eine Lesung per Knopf läuft.
  - **Leistung** (Auswahl „Live lesen“ im Kopf der Mining-Seite neben „Texterkennung“, gilt für alle Geräte, bleibt nach einem Neustart): **Sparsam** (Standard) liest wie oben beschrieben. **Power** liest nach einer erkannten Änderung im Panel sofort und zeigt die Werte des neuen Steins nach ~1 s an, alle gelb (vorher ~4–10 s bis zur ersten Anzeige). Danach liest sie etwa 1-mal pro Sekunde weiter (höchstens 5 Lesungen), bis alles grün ist, das Panel weg ist, wieder derselbe Stein dasteht oder zwei Lesungen nichts Neues mehr bringen, dann wieder sparsam. Grün wird ein Wert in beiden Modi nur nach denselben Regeln wie oben (zwei Lesungen, 3 s gleich); Power macht Felder nur früher gelb sichtbar, nie früher grün. Ein grünes Feld, das nach einer Änderung im Panel nicht mehr sicher gleich gelesen wird, wird in Power sofort gelb. Deine Eingaben bleiben auch in Power stehen; während eine neue Anzeige noch nicht bestätigt ist, sind sie gelb, bis die App entschieden hat (gleicher Stein: wieder wie vorher; anderer Stein: wie unter „Neuer Stein“). Schaust du nur kurz auf einen anderen Stein und dann zurück, kommt der vorige Stand zurück; Felder, die die App dabei nicht sicher gleich liest, stehen gelb zum Prüfen. Eine Eingabe, die ein anderes Gerät noch zum alten Stein schickt, nachdem Power schon den neuen anzeigt, wird abgelehnt; das Gerät meldet es deutlich und lädt den aktuellen Stand. Schaltest du während einer gelben Anzeige auf Sparsam, gilt das erst, wenn die App entschieden hat. Konnte die Einstellung nicht gespeichert werden, sagt die Seite es (sie gilt dann bis zum Neustart). Zählen die Werte beim Einblenden hoch, flackern die gelben Felder mit den Zwischenständen; das ist gewollt. CPU: kurz bis ~0,9 Kern, in jedem 10-s-Fenster höchstens ~0,6 Kern (doppelter Wert von `scanLiveCpuShare`), im Mittel nur wenig mehr als Sparsam, weil der schnelle Takt nur nach einem neuen Stein läuft (ein Fehlalarm des Änderungsmelders, bei dem derselbe Stein dasteht, beendet ihn sofort; nach zwei Läufen ohne neuen Stein wartet Power, bis wieder einer übernommen ist). Power gilt nur mit schneller Bildschirmaufnahme; ohne sie und auf einem langsamen PC (Lesungen im Median über 1,5 s) liest Power wie Sparsam. Die CPU-Zahlen stehen im Tooltip der Auswahl. Im Spiel noch nicht geprüft.
  - **Zeitleiste im Log** (beide Modi): Jede Lesung nach einer erkannten Änderung, bis die App entschieden hat, und jede Lesung, die Felder ändert, steht als Zeile `Live-Zeitleiste` in `%APPDATA%\BlackHalo\logs\blackhalo.log`, z. B. `Live-Zeitleiste power E3 L2 Folge @12:03:04.512 t+1040 Lesung 820 ms CPU 700 ms -> Vorschau grün 0/9 (+0) gelb 9 · Folge in 410 ms`. Felder: Modus; `E` Nummer der Episode (Steinwechsel) und `L` Lesung darin (`-` außerhalb); Grund (`Änderung`, `Folge` im schnellen Takt, `entscheiden`, `verbessern`, `nachsehen`); Uhrzeit des Beginns; `t+` ms seit der Änderung; Dauer und Rechenzeit der Lesung; Ergebnis (`neu` übernommen, `besser` verbessert, `Vorschau neu`/`Vorschau` gelbe Anzeige, `wartet`, `unklar`, `gleich`, `Fehlalarm`, `verworfen` usw.); Anzahl grüner Felder von allen gefüllten, `(+n)`/`(-n)` so viele grüne mehr/weniger als vor der Lesung, Anzahl gelber; am Ende, wann die nächste schnelle Lesung kommt oder warum der schnelle Takt endete (`Ende: alles grün`, `gleicher Stein`, … `, weiter sparsam`). Höchstens 3000 Zeilen je Einschalten von „Live lesen“. So lässt sich nach einer Runde Mining ablesen, wann ein Stein gelb und wann grün war, und Sparsam und Power auf derselben Route vergleichen.
  - **Power im Spiel testen:** Mining-Seite offen lassen (Handy, Tablet oder zweiter Bildschirm), „Live lesen“ an, oben „Live lesen: Power“ wählen (die Statuszeile im Kasten „01 Scan“, z. B. „Live · liest“, endet dann mit „· Power“). Mehrere Steine nacheinander scannen: direkt von Stein zu Stein, einmal mit Blick weg und zurück zum selben Stein, einmal mit Modul am Stein, und an einem Stein einen Wert selbst tippen. Erwartet: neue Werte nach ~1 s gelb, nach ~4 s grün; nie ein grüner Wert, der nicht stimmt; deine Eingabe bleibt stehen (höchstens gelb). Fällt etwas auf, Uhrzeit notieren (z. B. „12:03 Masse grün falsch“). Danach dieselbe Route mit „Sparsam“. Schicken: die Datei `%APPDATA%\BlackHalo\logs\blackhalo.log` (Textdatei; wurde die App dazwischen neu gestartet und war die Datei über 5 MB, auch `blackhalo.old.log` daneben) mit den notierten Uhrzeiten. Sehr hilfreich ist dazu eine kurze Bildschirmaufnahme des Scan-Panels, während ein paar Steine einblenden (z. B. Xbox Game Bar, Win+Alt+R): Daran sehen wir, ob die Werte beim Hochzählen zwischendurch stehen bleiben und wie lange.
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

### Ort automatisch erkennen

Unter der Ortsauswahl im Kasten Radar-Signatur, Standard an. Das Tool übernimmt den Ort aus dem Standort, den Star Citizen über die Telemetrie meldet, aber nur bei eindeutigem Treffer. Darunter steht, welcher Ort erkannt ist oder warum keiner. Voraussetzung: Das Modul Controls ist an und die Telemetrie läuft (siehe [Telemetrie](#telemetrie-sc-50)).

- **Kein eindeutiger Ort:** Es gilt deine Wahl aus der Liste. Wählst du jetzt einen Ort, bleibt die Automatik an und übernimmt wieder, sobald sie einen Ort erkennt.
- **Falscher Ort erkannt:** Einfach selbst wählen. Das schaltet die Automatik aus, bis du den Haken wieder setzt.
- **Planeten und Monde** erkennt sie nur im Fahrzeug bis 15 km Höhe; steigst du dort aus, bleibt der Ort stehen. Der Name allein reicht nicht: Im Yela-Gürtel meldet das Spiel womöglich nur „Yela“, dort gibt es aber andere Erze als auf dem Mond.
- **Immer selbst wählen:** Yela-Gürtel / Terminus-Ring und die freien Pyro-Asteroiden (Cluster, RAB, RMB).

Noch nicht im Spiel geprüft: welche Namen das Spiel an Lagrange-Punkten und in Gürteln sendet und ob es im Yela-Gürtel eine Höhe unter 15 km meldet. Der Standort selbst bleibt auf dem PC; an die anderen Geräte geht nur der Ort aus der Liste, wie bei der Wahl von Hand.

### Serverleistung

Schmale Leiste über den Spalten: Server-FPS, Einstufung (gut, mäßig, schlecht) und Verlauf der letzten Minute; die gestrichelte Linie ist die Grenze zu „schlecht“. Ist der Server 5 Sekunden durchgehend schlecht, färbt sich die Leiste rot und im [Overlay](#overlay-über-dem-spiel) steht oben „Server langsam: … FPS“. Die Warnung endet, wenn er 5 Sekunden durchgehend besser ist. Die Anzeige liest nur und steuert nichts.

**Voraussetzungen:** Das Modul Controls ist an (Einstellungen → Allgemein, Telemetrie läuft), und im Spiel steht „Game Telemetry Debug Info“ auf Yes (Optionen, „Comms, FOIP, VR & Head Tracking“; oder `server.game.telemetry.debug.displayinfo = 1` in der `user.cfg`). Fehlt etwas davon, sagt die Leiste, was. Ohne Messwert gibt es keine Warnung.

**Grenzen:** Schraubenschlüssel in der Leiste. Standard: gut ab 20, schlecht unter 10 FPS. Diese Werte sind geschätzt, nicht belegt; am besten nach eigenen Erfahrungen anpassen. Sie gelten für alle Geräte und liegen in `server-perf.json` im Datenordner des Mining-Moduls. Am selben Ort in der Leiste lässt sich die Warnung im Overlay abschalten.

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
- Daten: Positionen aus den Spieldaten 4.10.3, Bänder aus der Vermessung von CaptSheppard / Cornerstone (Alpha 3.16.1). Unter 5.0 können die Werte abweichen, darauf weist die Seite hin.

## Mining Location

Zeigt, welches Material es an welchem Ort gibt. Oben wechselst du zwischen zwei Ansichten:

- **Orte:** je Ort alle Brocken nach Mining-Art (Schiff, Hand, Fahrzeug) mit Häufigkeit und Radar-Signatur. Antippen zeigt, was im Brocken steckt.
- **Materialien:** je Material die besten Fundorte zuerst. Ein Klick auf den Ort zeigt alles, was es dort gibt.

Filtern geht nach System, Mining-Art, Material und mit der Suche. Was die Prozentwerte bedeuten, steht unten auf der Seite. Der Stand ist 5.0.0: Die Zahlen stammen aus den Spieldaten 4.10.3 und sind am 23.12.2026 mit StarHead abgeglichen (geändert hat sich nur Euterpe). Nyx I, die QV Breaker Stations und die Hathor-Höhlen sind von [StarHead](https://star-head.de/database/mining/locations/) übernommen (Stand 23.12.2026). Nach einem Patch können die Werte abweichen.

## Blueprints

Alle Baupläne mit Materialien, Bauzeit und den Aufträgen, die sie bringen. Filtern geht nach Kategorie, Material und mit der Suche; je nach Kategorie kommen Art, Größe, Güte, Klasse, Gewicht und Hersteller dazu.

Ein Klick auf einen Bauplan öffnet den **Kalkulator**:

- **Materialqualität** (0 bis 1000) je Material einstellen, oder über die Knöpfe oben für alle auf einmal. Daneben steht sofort, wie sich die Werte ändern (grün besser, rot schlechter).
- **Ergebnis** zeigt Grundwert und fertigen Wert. Steht dort „–“, ist der Grundwert in den Spieldaten nicht eindeutig, dann gibt es nur die Änderung in Prozent. Wirken mehrere Materialien auf denselben Wert, multipliziert das Tool ihre Faktoren; ob das Spiel genauso rechnet, ist noch nicht geprüft.
- **Bedarf** rechnet Material und Bauzeit für die gewünschte Anzahl aus und zeigt, was beim Zerlegen zurückkommt.
- Ein Klick auf ein Material öffnet die Fundorte in „Mining Location“.

Unter **Aufträge** stehen die Missionen, die den Bauplan bringen können, mit System, Ruf und Chance. Die Chance ist gleichmäßig auf alle Baupläne der Belohnungsliste verteilt.

Der Stand ist 5.0.0 mit 1.721 Bauplänen: 1.634 aus den Spieldaten 4.10.3 und 87 ergänzte. Abgeglichen am 23.12.2026 mit [sc-craft.tools](https://sc-craft.tools/), [StarHead](https://star-head.de/database/crafting/) und dem [Citizen Starter Guide](https://citizen-starter-guide.com/star-citizen-blueprint-finder/): Rezepte, Bauzeiten, Qualitätswirkung, Grundwerte und Aufträge. Nicht veröffentlichte Aufträge aus den Spieldaten sind ausgeblendet. Bei Bauplänen mit ganz neuen Materialien fehlt die Rückgabe beim Zerlegen.

## Einstellungen: Profil LIVE/PTU

Die Einstellungen öffnest du über das **Zahnrad** unten in der Seitenleiste, neben dem Handy-Symbol (am Handy rechts in der unteren Leiste). Dort wählst du das Profil: **LIVE** für das normale Spiel oder **PTU** für Testversionen. Beide sind für Star Citizen 5.0 und können dasselbe (nur StarStrings gibt es allein für LIVE). Jedes Profil hat sein eigenes Deck und eigene Einstellungen für Sprachpaket, Treiber und Telemetrie. Welches läuft, zeigt der Kasten „LIVE 5.0“ bzw. „PTU 5.0“ oben in der Seitenleiste. Die Zahl ist die Spielversion; die Spieldaten für Mining und Sprunghilfen sind noch die von 4.10.3. Beim Wechsel startet das Tool kurz neu, die Seite verbindet sich danach von selbst wieder.

Ganz oben steht der Abschnitt **Status**: Version und Updates, Angaben zum Rechner (Laufzeit, verbundene Geräte, Tablet-URL) und der Zustand der Module. Ein Klick auf die Kopfzeile klappt ihn ein. Einen eigenen Menüpunkt „Status“ gibt es nicht mehr.

Unter **Allgemein** stehen Optionen, die für beide Profile gleich gelten: ein Schalter **An/Aus je Modul** (Controls, Mining, Mining Location, Blueprints, Sprunghilfen, Verbinden, Status, Dev). Ein ausgeschaltetes Modul wird gar nicht geladen und steht nicht im Menü. Standard: alle an, außer **Controls** (steuert das Spiel, erst bewusst einschalten) und **Dev** (siehe Abschnitt Menü „Dev“). Die Einstellungen selbst lassen sich nicht abschalten, sonst käme man nicht mehr an die Schalter (auch `modules.settings.enabled` in `local.json` wird ignoriert). „Verbinden“ aus: das Handy-Symbol fehlt, neue Geräte lassen sich nicht koppeln, gekoppelte bleiben verbunden. „Status“ aus: der Abschnitt oben fehlt, kein Hinweis auf neue Versionen. Steht `modules.<id>.enabled` für ein Modul in `local.json`, ist sein Schalter hier gesperrt („festgelegt in local.json“). Nur `true` oder `false` zählen; ein anderer Wert (z. B. `"false"` in Anführungszeichen, `0`, `null`) wird mit Warnung im Log ignoriert, dann gilt der Schalter hier.

**Experimentelle Funktionen** (unter Allgemein, unter den Modul-Schaltern, Standard **aus**): schaltet neue Funktionen frei, die noch getestet werden. So können mehr Leute sie ausprobieren, ohne dass es dafür eine eigene Version braucht. Welche Funktionen der Schalter gerade freischaltet, steht direkt darunter. **Zurzeit ist die Liste leer**, der Schalter bewirkt also nichts. Experimentelle Funktionen können sich von Version zu Version ändern oder wieder verschwinden; was man damit anlegt, ist nicht garantiert. Der Schalter gilt für alle Profile und wirkt **sofort auf allen verbundenen Geräten**, ohne Neustart. Mit `"experimental": { "enabled": true }` (oder `false`) in `local.json` ist er festgelegt und hier gesperrt („festgelegt in local.json“); ein anderer Wert als `true`/`false` wird mit Warnung im Log ignoriert.

Bis 0.3.7 stand der Controls-Schalter je Profil (Standard LIVE aus, PTU an). Beim ersten Start von 0.3.8 übernimmt das Tool den Wert, der im damals aktiven Profil galt, als allgemeinen Schalter; den Dev-Schalter übernimmt es unverändert.

Die Kästen **PU (LIVE)** und **PTU** enthalten die Optionen je Profil:

- **Sprachpaket:** Standard oder StarStrings. StarStrings gibt es nur für LIVE, unter PTU ist es gesperrt.
- **Controls-Treiber, Telemetrie-Quelle und Port:** in beiden Profilen. Treiber ist **Spielaktion** (Standard) oder **Tasten** (siehe [Tasten, Treiber und Sperren](#tasten-treiber-und-sperren)). Telemetrie-Quelle ist **Aus** oder **gRPC** (Standard); den Port und die Felder **Telemetrie-Passphrase**, **Automatisch aus dem Spielprofil lesen** und **Spielordner** gibt es bei Quelle gRPC oder Treiber „Spielaktion“, denn Befehle nutzen dieselbe Verbindung (siehe [Telemetrie](#telemetrie-sc-50)). Die frühere Quelle „Test“ gibt es nicht mehr, wer sie gewählt hatte, bekommt wieder den Standard (gRPC). **Achtung:** Mit dem Treiber „Spielaktion“ gehen Befehle dann wieder ans Spiel statt nur ins Protokoll (das Log sagt es beim Start).

Modul-Schalter, Treiber und Telemetrie wirken erst nach einem Neustart (der Schalter für experimentelle Funktionen nicht). Schaltet man ein Modul ein oder aus oder ändert Treiber oder Telemetrie am laufenden Profil, startet das Tool dafür kurz von selbst neu.

Die Einstellungen gelten für alle Geräte und bleiben nach Neustart und Update erhalten (`data\core\settings.json`).

## Telemetrie (SC 5.0)

Ab Star Citizen 5.0 kann das Spiel seinen Zustand (Fahrwerk, Licht, Geschwindigkeit …) über eine lokale Schnittstelle melden, in jedem Kanal (LIVE, PTU, EPTU, HOTFIX). Das Tool zeigt diese Werte nur an, es steuert damit nichts. Die Telemetrie gibt es in beiden Profilen (LIVE und PTU), sobald Controls eingeschaltet ist. Über dieselbe Schnittstelle gehen auch die Knöpfe mit Spiel-Aktion.

1. **Im Spiel einschalten:** Im Spiel **Optionen > Comms, FOIP, VR & Head Tracking** öffnen und ganz nach unten scrollen:
   - **Game Telemetry** auf **Yes**: schaltet die Telemetrie ein. Wirkt sofort.
   - **Game Telemetry Actions** auf **Yes**: nötig für Knöpfe mit Spiel-Aktion (Treiber „Spielaktion“, Standard). Knöpfe, die Tasten senden, brauchen es nicht.

   Stattdessen geht auch die Datei `user.cfg` im Ordner des Spielkanals (z. B. `…\StarCitizen\LIVE`), anlegen oder ergänzen und das Spiel neu starten:

   ```
   server.game.telemetry.enabled = 1
   server.game.telemetry.trigger.actions.enabled = 1
   ```

   Das Tool ändert selbst keine Spieldateien. Läuft die Schnittstelle, steht im `Game.log` `Local services server is running on 127.0.0.1:2942`.
2. **Passphrase:** Ohne Passphrase lässt das Spiel keine Verbindung zu. Du findest sie im Spiel unter **Optionen > Comms, FOIP, VR & Head Tracking**, ganz unten. Normalerweise musst du nichts tun: Unter „Einstellungen“ im Kasten des Profils (bei Quelle gRPC oder Treiber „Spielaktion“) steht **Automatisch aus dem Spielprofil lesen** im Standard auf **An**. Das Tool findet den Spielordner selbst und liest die Passphrase aus `<Spielordner>\USER\Client\*\Profiles\default\attributes.xml` (Eintrag `GameTelemetryPassphrase`). Erzeugt das Spiel eine neue Passphrase, gilt sie nach wenigen Sekunden.
   - **Telemetrie-Passphrase:** Hier kannst du sie selbst eintragen (1 bis 128 Zeichen, nur ASCII, keine Umlaute). Eine eigene Eingabe geht vor. Lehnt das Spiel sie ab (z. B. weil sie veraltet ist) und ist das automatische Lesen an, nimmt das Tool die aus dem Spielprofil. Das Feld zeigt sie nie an, nur „gesetzt“ oder „nicht gesetzt“. **Löschen** entfernt sie, dann gilt wieder das Spielprofil.
   - **Spielordner:** Ordner des Spielkanals, in dem `USER\Client\…` liegt. Leer heißt **automatisch**: Das Tool nimmt den Ordner des laufenden Spiels, egal auf welchem Laufwerk und in welchem Kanal. Läuft das Spiel nicht, sucht es auf den fest eingebauten Laufwerken unter `\Program Files\Roberts Space Industries\StarCitizen\` und `\Roberts Space Industries\StarCitizen\` nach LIVE, PTU, EPTU und HOTFIX. Ein eigener Eintrag gilt zuerst; liegt dort kein Profil mit Passphrase, sucht das Tool trotzdem selbst. Spielstart und Kanalwechsel bemerkt es ohne Neustart. Den gefundenen Ordner nennt das Log („Spielprofil mit Passphrase gefunden: …“).
   - **Speicherort:** Eine eigene Passphrase steht im Klartext in `%APPDATA%\BlackHalo\data\core\settings.json`. Das Tool schreibt sie nie ins Log und gibt sie über die Schnittstelle zu Handy und Tablet nie heraus.
3. **Schema:** Das offizielle Telemetrie-Schema von Cloud Imperium Games (`sc.game.telemetry.v1` aus dem Star Citizen SDK 0.2.0, Spielversion 5.0.0) ist mitgeliefert, du musst nichts ablegen. Nur wenn ein neuerer Patch das Schema ändert und das Tool noch nicht aktualisiert ist: Lege die neuen `.proto`-Dateien nach `%APPDATA%\BlackHalo\data\controls\proto\` (Unterordner sind erlaubt, z. B. `sc\game\telemetry\v1\…`; bei `npm start` unter `data\controls\proto\`). Liegen dort `.proto`-Dateien, nimmt das Tool diese statt der mitgelieferten. Wieder zurück: Ordner leeren. **Nach dem Update:** Das gilt auch für `.proto`-Dateien, die du für eine frühere Version selbst abgelegt hast. Leere den Ordner und starte das Tool neu, sonst nutzt es weiter die alten Dateien.
4. **Statusmeldungen:**
   - „Verbinde mit 127.0.0.1:2942 …“ / „Keine Verbindung zu …“: Das Tool sucht das Spiel und versucht es mit wachsenden Pausen (1, 2, 4, 8, 16, dann 30 s) erneut. Läuft Star Citizen (ab 5.0) und steht „Game Telemetry“ auf „Yes“ (Punkt 1)? Dieselbe Meldung kommt auch, solange das Spiel noch **keine Passphrase** hat (im Spiel unter „Optionen > Comms, FOIP, VR & Head Tracking“ nachsehen).
   - „Mit dem Spiel verbunden, aber es sendet keine Telemetrie …“: Im Spiel ist **Game Telemetry** aus. Auf **Yes** stellen, das Tool macht von selbst weiter (sofort, spätestens nach etwa einer Minute).
   - „Telemetrie verbunden … Das Spiel nimmt keine Befehle an …“ (auch als Meldung beim Drücken eines Knopfs): Werte kommen an, aber **Game Telemetry Actions** ist aus. Die Statuszeile zeigt das nur, wenn mindestens ein Layout des Profils einen Knopf mit Spiel-Aktion hat. Auf **Yes** stellen, nach wenigen Sekunden gehen die Knöpfe mit Spiel-Aktion.
   - „Passphrase fehlt oder ist falsch …“: Das Spiel lehnt die Verbindung ab. Passphrase im Spiel prüfen, eigene Eingabe korrigieren oder löschen, einen selbst eingetragenen Spielordner prüfen oder leeren. Das Tool versucht es danach nur noch alle 30 s, damit das Spiel nicht sperrt.
   - „Zu viele Fehlversuche mit der Passphrase …“: Das Spiel sperrt kurz, auch mit richtiger Passphrase. Das Tool wartet mindestens 1 s und versucht es dann von selbst erneut.
   - „Keine Schema-Datei gefunden …“ oder „Schema passt nicht …“: Die Dateien im eigenen Ordner `data\controls\proto\` sind unvollständig oder enthalten den Dienst `sc.game.telemetry.v1.GameTelemetryService` nicht. Ordner leeren (dann gilt das mitgelieferte Schema) oder richtige Dateien ablegen; das Tool prüft von selbst erneut.
   - „Telemetrie im Spiel nicht aktiv …“: Das Spiel läuft, bietet den Dienst aber nicht an. Siehe Punkt 1.
   - „Nur lokale Adressen erlaubt …“: Der eingestellte Host ist nicht 127.0.0.1, ::1 oder localhost. Andere Adressen lehnt das Tool immer ab.
5. **Spielzustand und „eingefroren“:** Die Statuszeile über dem Deck erscheint nur, wenn etwas zu tun ist; den Spielzustand zeigt sonst die Kachel mit dem Zeichen. Kommen über 2 s keine Daten (Menü, Ladebildschirm, Spiel beendet), steht dort „Seit über 2 s keine Daten vom Spiel …“. Sendet das Spiel im Spiel (nicht im Menü, nicht beim Laden) seit 5 s dasselbe Bild, meldet die Statuszeile „Telemetrie eingefroren“. Die Kacheln zeigen dann „STALE“ und den letzten Wert; sobald neue Bilder kommen, ist alles wieder normal.
6. **Nur lokal:** Die Schnittstelle bleibt auf diesem Rechner (nur 127.0.0.1). Schalte **nie** `grpc.client.server.external` ein.
7. **Hinweis:** Cloud Imperium kann die Schnittstelle mit jedem Patch ändern oder abschalten. In manchen Spielversionen ist die Telemetrie abgeschaltet, dann bleibt der Status „sucht“.

Für die mitgelieferten Schema-Dateien gilt die Lizenz von Cloud Imperium Games (Star Citizen Developer Terms and Licence), siehe `src/modules/controls/data/proto/sc/game/telemetry/v1/LICENSE` und [README, Hinweise](../README.md#hinweise).

## Menü „Dev“

Schalter für die Entwicklung des Tools. Für normales Spielen alles auf „Aus“ lassen.

Das Menü ist standardmäßig aus und steht dann nicht in der Navigation. Einschalten: unter „Einstellungen“, Abschnitt „Allgemein“, den Schalter „Dev“ auf „An“ stellen. Das Tool startet kurz neu, danach steht „Dev“ ganz unten in der Navigation. Der Schalter gilt allgemein, für LIVE und PTU gleich. Ist das Dev-Modul aus, speichert das Tool keine Bilder, auch wenn darin vorher ein Schalter an war; die Schalter bleiben gespeichert und gelten wieder, sobald das Menü an ist.

- **OCR-Scans als Bild speichern:** Trainingsdaten für die Texterkennung (siehe Mining).
- **Radar-Bilder speichern:** Bilder vom Live-Lesen der Radar-Signaturen, wenn ein Schild neu erscheint oder eine Zahl neu bestätigt wird (die letzten 120).
- **Radar: alle Bilder speichern (Fehlersuche):** beim Live-Lesen alle 3 Sekunden das Bild, auch wenn keine Zahl erkannt wurde, dazu eine Liste aller gefundenen Textkästen mit dem gelesenen Text und dem Grund, warum sie verworfen wurden (`data\mining\signature-frames`, die letzten 200). Nur zum Einsammeln von Problemfällen, danach wieder aus.
- **Radar: jedes Bild speichern (dicht, für Mehrbild-Messung):** beim Live-Lesen jedes Bild (etwa 3–4 pro Sekunde) mit allen Kästen, Lesungen, den Möglichkeiten je Eintrag und der Entscheidung, ob eine Zahl über mehrere Bilder bestätigt wurde und warum (noch) nicht (`data\mining\signature-frames-dense`, die letzten 1.200 Bilder, gut 5 Minuten, etwa 350 MB). Wofür: Damit lässt sich messen, wie gut die Bestätigung über mehrere Bilder bei echtem Anflug arbeitet. So geht's: einschalten, ein paar Kontakte pingen und anfliegen (gern auch vor hellen Asteroiden), wieder ausschalten, den Ordner schicken. Das Speichern läuft neben dem Lesen her und kann die Bildrate etwas senken. Ausschalten löscht nichts; „Gespeicherte Bilder“ leert den Ordner.
- **Gespeicherte Bilder:** Größe der Ordner und Knopf zum Leeren. Die bestätigten Scans (Trainingsdaten) sind ein eigener Ordner und bleiben beim Leeren der übrigen erhalten.

Die Schalter gelten für alle Geräte und bleiben nach einem Neustart oder Update erhalten (`data\dev\settings.json`).
