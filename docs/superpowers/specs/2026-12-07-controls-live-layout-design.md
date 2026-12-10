# Design: Controls unter LIVE mit Standard-Vorlage und Bearbeitungsmodus

Stand: 2026-12-07 · Entwurf

Nachtrag 2026-12-09: Dies ist das Entwurfsdokument, umgesetzt auf Basis von 0.3.9. Der Code weicht in diesen Punkten ab (aktueller Stand: `docs/ENTWICKLUNG.md`, Abschnitt „Controls: Layout und Knöpfe“):

- Controls an/aus ist ein allgemeiner Schalter für beide Profile (Standard aus, auch unter PTU), nicht je Profil.
- Vorlage LIVE: Flugbereit ohne Halten, Auto-Landung und SCM / NAV 500 ms halten, „Halterungen“ statt „Türen sperren“ (`ralt+k`), dazu Scan-Modus (`v`) und Scan-Ping (`tab`). Vorlage PTU: „NAV/SCM“ statt Quantum-Modus, Scan-Modus auf `v`.
- Neu: Feld „Spiel-Aktion“ im Dialog unter PTU, Sicherung `.bak`, kurze Sperre nach dem Bearbeiten, Layout wird beim Wiederverbinden neu geladen, Ziel fest `StarCitizen.exe`.
- Abgelöst wird nicht die flache Knopfliste, sondern das Controls-System aus 0.3.6 bis 0.3.10 (freie Anordnung, Formen, Gruppenrahmen). Dessen Dateien werden nicht übernommen und nicht gelöscht.

## Warum

Controls ist unter LIVE bisher nur eine flache Liste von vier Knöpfen und standardmäßig aus. Es soll auch unter LIVE sinnvoll nutzbar sein: die wichtigsten Steuerungen geordnet, im Design der Software, und vom Nutzer frei anpassbar, weil viele Spieler eigene Tasten haben und die Standardbelegung von Star Citizen teils unsicher ist.

## Ziele

1. **Standard-Vorlage für LIVE** mit Gruppen (Reihenfolge, Tasten aus der Recherche; im Spiel zu prüfen):
   - **Start und Landung:** Flugbereit (`ralt+r`, halten 1000 ms, hervorgehobener „gesicherter“ Knopf), Fahrwerk (`n`), VTOL (`k`), Landeanfrage (`lalt+n`), Auto-Landung (`n`, halten 1000 ms)
   - **Flug:** SCM / NAV (`b`, halten 600 ms), Entkoppelt (`c`), Tempomat (`lalt+c`)
   - **Schiff:** Lichter (`l`), Türen & Rampe (keine Standardtaste; Vorschlag `ralt+o`, Hinweis „Im Spiel belegen“), Türen sperren (`ralt+k`), Mining / Salvage (`m`), Sitz verlassen (`y`, halten 1000 ms)
   - **Energie:** Schiff an/aus (`u`), Triebwerke (`i`)
   - **Abwehr:** Täuschkörper (`h`)
2. **Bearbeitungsmodus** direkt auf der Controls-Seite (Knopf „Bearbeiten“):
   - Knöpfe: umbenennen, Taste ändern („Aufnehmen“ am PC oder eintippen), Tippen/Halten, Symbol, verschieben (ziehen, auch zwischen Gruppen), neu anlegen, löschen.
   - Gruppen: umbenennen, verschieben, neu anlegen, löschen.
   - „Auf Standard zurücksetzen“ (mit Sicherheitsabfrage), „Abbrechen“, „Fertig“ (speichert).
   - Im Bearbeitungsmodus senden Knöpfe nichts ans Spiel.
3. **Ein Layout je Profil** (LIVE, PTU), gespeichert auf dem PC, damit auf allen Geräten gleich; Änderungen gehen per WebSocket sofort an alle Geräte.
4. Darstellung im bestehenden Design (Panels mit Kürzel, Knöpfe wie heute, Flugbereit mit Warnrahmen), auch auf dem Handy.

## Nicht-Ziele

- Keine Tastenbelegung auf der Einstellungsseite (Entscheidung des Besitzers). Dort bleibt nur „Controls an/aus“.
- Keine Änderung an Spieldateien (keine `actionmaps.xml` schreiben). Fehlende Tasten belegt der Nutzer im Spiel.
- Kein automatisches Erkennen der Spielbelegung.
- PTU: Verhalten wie bisher (Befehle, Telemetrie). PTU bekommt dieselbe Bearbeitungsfunktion für sein eigenes Layout, aber keine neue Vorlage.

## Anti-Ziele

- Ein Klick löst mehr als einen Tastendruck aus, oder etwas löst ohne Klick aus.
- Ein Knopf ohne Taste sendet trotzdem etwas.
- LIVE-Nutzer bekommen nach dem Update ungefragt eingeschaltete Controls (Controls unter LIVE bleibt aus, bis man es einschaltet).
- Aufgeblähter Code: keine Parallelstrukturen zum bestehenden Button-Modell, kein doppelter Zustand, keine ungenutzten Optionen. Vor dem Merge ein Aufräumdurchgang.

## Rahmen

- Bestehend: `src/modules/controls/index.ts` (Buttons aus `config.modules.controls.buttons`, `parseButtons`, Warteschlange, Treiber), `ui/index.js` (Seite), `web/shell.css` (`.key*`, `.panel*`), `src/core/settings.ts` (Profile, Neustart nur für `controls.enabled/driver/telemetry`).
- Sperrliste für Aktionen (`input/blocklist.ts`) gilt weiter für jedes Layout; PTU-Aktionen werden beim Speichern geprüft.
- Tastennamen im US-Layout wie in den SC-Keybinds (`input/keys.ts`, `parseCombo`).

## Entwurf

### Datenmodell
```
Layout { version: 1, groups: Group[] }
Group  { id, label, code (2–3 Zeichen, z. B. "ST"), buttons: Button[] }
Button { id, label, key?, hold?, icon?, guarded?, note?, action?, state? }   // action/state nur PTU
```
- Die Standard-Vorlagen liegen als Daten im Modul (`data/layouts/live.json`, `data/layouts/ptu.json` – PTU = heutige Standard-Buttons als eine Gruppe).
- Gespeichertes Layout je Profil: `<dataDir>/layout-<profil>.json`. Fehlt es oder ist es ungültig: Vorlage. „Auf Standard zurücksetzen“ löscht die Datei.
- `config.modules.controls.buttons` (bisheriger Weg) wird durch die Vorlage ersetzt; ein vorhandenes `buttons` in `local.json` wird als einzelne Gruppe übernommen, damit bestehende Entwickler-Setups weiterlaufen.
- Validierung wie heute in `parseButtons` (eine Prüffunktion für Vorlage, Datei und Speichern): eindeutige IDs, gültige Tastenkombination, Halten 10–10000 ms, Icon-Name, Sperrliste für `action`, Längen begrenzt. Knopf ohne Taste ist erlaubt (zeigt „Taste fehlt“, sendet nichts; unter PTU zählt `action`).

### Server
- `GET /api/controls/layout` → aktuelles Layout + Vorlagen-Markierung je Knopf (Standardtaste zum Anzeigen im Dialog).
- `PUT /api/controls/layout` → prüft, speichert atomar, sendet WS `controls:layout` an alle. Fehler → 400 mit deutscher Meldung, nichts gespeichert.
- `DELETE /api/controls/layout` → zurück zur Vorlage, WS `controls:layout`.
- Drücken unverändert über Button-ID (`controls:press`); die ID wird im aktuellen Layout gesucht. Kein Neustart beim Speichern.

### Oberfläche
- Normalansicht: Gruppen als Panels (zweispaltig ab Tablet, eine Spalte auf dem Handy; erste Gruppe über volle Breite), `guarded` = Warnrahmen und größer.
- Bearbeitungsmodus: Leiste mit Hinweis, „Auf Standard zurücksetzen“, „Abbrechen“, „Fertig“; Griffleiste, Ändern, Löschen je Knopf; „+ Knopf“ je Gruppe; Werkzeuge je Gruppe; „+ Gruppe“. Ziehen per Pointer-Events (Maus und Touch), zusätzlich Tastatur-bedienbar (Verschieben-Knöpfe im Dialog oder Pfeile).
- Dialog „Knopf ändern“: Name, Taste mit „Aufnehmen“ (Tastendruck im Browser → Tastenname im SC-Format), Standardtaste als Hinweis, Tippen/Halten (Dauer), Symbol, Löschen.
- Ein zweites Gerät, das gerade bearbeitet, wird bei fremden Änderungen gewarnt („Layout wurde auf einem anderen Gerät geändert“), nichts geht stillschweigend verloren.
- Unter PTU bleiben Statuszeile, Instrumente, Zustand am Knopf und Schiffsansicht; die Gruppen ersetzen die flache Knopfliste.

### Aufräumen vor dem Merge
- Durchgang mit dem Skill `simplify` und einer Prüfung auf überflüssigen Code über den ganzen Branch: tote Pfade, doppelte Logik, Parallelstrukturen, ungenutzte Exporte/CSS.

## Tests und Abnahme

- Prüffunktion: gültige/ungültige Layouts, Sperrliste, Knopf ohne Taste, doppelte IDs, Grenzen.
- REST: GET/PUT/DELETE, 400 ohne Speichern, WS-Broadcast, Vorlage nach DELETE, Druck über neue ID, Druck auf Knopf ohne Taste sendet nichts.
- Übernahme alter `buttons` aus `local.json`.
- Tastenaufnahme: Abbildung Browser-Taste → SC-Name (reine Funktion, getestet).
- Playwright: Normalansicht LIVE, Bearbeitungsmodus, Dialog, Handy. Bilder an den Besitzer.
- `npm run build` und `npm test` grün.

## Entscheidungen des Besitzers (2026-12-07)

- Controls unter LIVE mit geordneter Standard-Vorlage im Design der Software.
- Ergänzt: „Türen & Rampe“ (Vorschlag `ralt+o`, im Spiel belegen) und ein Knopf „Mining / Salvage“.
- Tastenbelegung nicht in den Einstellungen, sondern im Bearbeitungsmodus auf der Controls-Seite; Bereich frei anpassbar; „Auf Standard zurücksetzen“.
- Vor dem Merge aufräumen (Beschwerde über aufgeblähten Code).

## Annahmen des Teamleiters

- Controls unter LIVE bleibt aus, bis man es einschaltet.
- Ein Layout je Profil.
- Die Tasten der Vorlage sind aus Community-Quellen und im Spiel zu prüfen.
