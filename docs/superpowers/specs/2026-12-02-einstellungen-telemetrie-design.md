# Design: Zentrale Einstellungen (Profile LIVE/PTU) und Telemetrie für SC 5.0

Stand: 2026-12-02 · umgesetzt, in `main` seit PR #12 (Version 0.3.3). Die Umsetzungspläne sind erledigt und entfernt (Git-Geschichte).

Nachtrag 2026-12-07 (Version 0.3.4, Aufräumen): Dies ist das Entwurfsdokument, der Code weicht inzwischen ab. Die Telemetrie-Quelle `mock` (Anzeige „Test“) ist aus dem Produkt entfernt, `source` ist nur noch `off` oder `grpc` (der Testflug liegt in `test/helpers/mockFlight.mjs`). `CHANNELS` hat keinen Ordnernamen (`channelFolder`) mehr, `get()` liefert `{ profile, label, dataVersion, languagePack }` ohne `channelFolder` und ohne `telemetry`. Neu als allgemeine Einstellung (nicht je Profil): `general.dev.enabled` in settings.json (Schalter „Dev-Modul anzeigen“ unter „Allgemein“, Standard aus). Aktueller Stand: `docs/ENTWICKLUNG.md` und `src/core/settings.ts`.

Nachtrag 2026-12-08 (Version 0.3.9): Seit 0.3.8 ist Controls an/aus nicht mehr je Profil, sondern wie alle Module ein allgemeiner Schalter unter „Allgemein“ (`general.modules.<id>.enabled`, Controls Standard aus, auch unter PTU); der Schalter „Dev-Modul anzeigen“ (`general.dev.enabled`) ist dort der Modul-Schalter „Dev“ (`general.modules.dev.enabled`). Alte Werte werden übernommen, `settings.json` hat `version: 2`. Seit 0.3.9 dazu `general.experimental.enabled` (Experimentelle Funktionen). Was unten zu Controls je Profil steht, gilt nicht mehr.

## Warum

Star Citizen 5.0 bringt eine Telemetrie-Schnittstelle, die Schiffs- und Spielerdaten liefert. Black Halo soll sie nutzen, zuerst für die Controls. 5.0 läuft vorerst nur im PTU. Zwischen LIVE (PU) und PTU unterscheidet sich vieles: Installationsordner (Game.log, user.cfg), Spieldaten (4.10 gegen 5.0), Telemetrie und das Sprachpaket. StarStrings von MrKraken gibt es nur für LIVE. Es ändert HUD-Texte und damit, was die Texterkennung lesen muss.

Deshalb braucht die Software **eine zentrale Stelle für Einstellungen, die für alle Module gilt**, mit einem eigenen Profil je Spielversion. Gleichzeitig soll es möglich sein, unter PTU schon mit Controls und 5.0-Telemetrie zu testen und zu entwickeln, während LIVE so bleibt, wie es ist.

## Ziele

1. **Kern-Einstellungen** mit Profilen `live` und `ptu`, manueller Wechsel, gültig für die ganze Software.
2. Je Profil: **Sprachpaket** (`standard` | `starstrings`; unter PTU nur `standard`), **Telemetrie-Optionen**, **welche Module laufen**.
3. **Standard-Verhalten:**
   - LIVE wie heute: Controls aus, Sprachpaket Standard.
   - PTU: Controls an, Telemetrie an (Quelle gRPC 5.0).
4. Seite **„Einstellungen“** für PC, Handy und Tablet.
5. **Controls wird unter PTU voll auf die 5.0-Telemetrie ausgelegt:** Controls liest die Telemetrie selbst, zeigt den Zustand am Knopf (z. B. Fahrwerk „AUSGEFAHREN“) und hat eine Instrumenten-Ansicht. Es gibt **kein eigenes Modul „Telemetrie“** (Entscheidung des Besitzers).
7. Alles lässt sich über GitHub vollständig zurücknehmen.

## Nicht-Ziele (dieses Projekt)

- 5.0-Spieldaten für Mining/Navigation, Wortlisten oder Training der OCR für StarStrings. Die Einstellung steht bereit, die Module melden nur ehrlich „für diese Kombination noch nicht ausgelegt“.
- Automatische Erkennung von LIVE/PTU (Entscheidung: manueller Wechsel).
- Telemetrie an den Hub/die Org schicken. Bleibt lokal.
- Game.log als Ersatzquelle (spätere Phase).

## Anti-Ziele (wäre ein Fehlschlag, auch wenn es läuft)

- Telemetrie löst selbst Tasten aus oder steuert Abläufe. Regel „Nur anzeigen, nie steuern“: Ein Klick bleibt genau ein Tastendruck.
- Ein veralteter oder fehlender Wert wird als „AUS“ angezeigt und verleitet zum Fehldruck. Fehlend heißt immer „unbekannt“.
- LIVE-Nutzer merken nach dem Update irgendeinen Unterschied, ohne etwas umgestellt zu haben.
- Die Telemetrie-Schnittstelle wird im LAN geöffnet oder ungeschützt weitergereicht.

## Rahmenbedingungen

- Stack wie gehabt: Node/TypeScript, Fastify, WebSocket, Frontend ohne Build. Electron-Hülle mit Server als eigenem Prozess (Supervisor kann ihn neu starten).
- Die Shell-API (`web/shell.js`, `createApi`) hört und sendet nur im eigenen WS-Namensraum `<modul>:…`.
- Der Event-Bus ist synchron und merkt sich nichts. Wer später lauscht, verpasst frühere Events.
- Telemetrie (Community-Wissen, von CIG nicht dokumentiert): gRPC über h2c, Standard `127.0.0.1:2942`, Server-Stream `TelemetryStream` mit ~20 Hz, Protobuf, leere Felder fehlen. Aktivieren im PTU per `user.cfg` (`server.game.telemetry.enabled = 1`). In den neuesten PTU-Builds zur Zeit abgeschaltet. Das Schema (`.proto`) steckt in der EXE. Wir ziehen es **nicht** selbst heraus.

## Ansätze (Entscheidung: A)

| | Ansatz | Bewertung |
|---|---|---|
| **A** | **Zentraler Dienst im Kern + Seite „Einstellungen“ als Modul** | Kann nicht abgeschaltet oder gelöscht werden, alle Module verlassen sich darauf. Der Kern wird etwas größer. **Gewählt.** |
| B | Alles in einem Modul „Einstellungen“ | Ist es aus oder defekt, kennt keiner mehr die Spielversion. |
| C | Desktop-Einstellungen (`desktop.json`) erweitern | Nur Electron-Fenster, Server und Handy kommen nicht heran. |

Für die Telemetrie: **Einbau in Controls** (Entscheidung des Besitzers). Ein eigenes Modul war vorgeschlagen, wird aber nicht gebaut. Die Trennung von Lesen und Drücken passiert innerhalb von Controls über eigene Unterordner und einen Regeltest (Abschnitt 3).

## Entwurf

### 1. Kern-Einstellungen (`src/core/settings.ts`)

- Datei: `<dataRoot>/core/settings.json` (Desktop: `%APPDATA%\BlackHalo\data\core\settings.json`). Fehlt sie oder ist sie kaputt, gelten die Standardwerte (= LIVE wie heute). Schreiben atomar (tmp + rename, wie im Modul `dev`).
- Inhalt:
  ```json
  {
    "version": 1,
    "activeProfile": "live",
    "profiles": {
      "live": { "languagePack": "standard", "modules": { "controls": { "enabled": false, "telemetry": { "source": "off" } } } },
      "ptu":  { "languagePack": "standard", "modules": { "controls": { "enabled": true, "telemetry": { "source": "grpc", "grpc": { "port": 2942 } } } } }
    }
  }
  ```
- **Erlaubte Werte stehen fest im Code** (`CHANNELS`): je Profil die Sprachpakete (`live`: standard, starstrings; `ptu`: standard), der Ordnername (`LIVE`/`PTU`) und die Spieldaten-Version. Ungültige Werte werden beim Laden auf den Standard zurückgesetzt, nie übernommen.
- **Wirkung auf die Module:** Beim Start legt der Kern den Abschnitt `profiles[active].modules` über `config.modules`. Reihenfolge: `default.json` → **Profil** → `local.json` → Umgebungsvariablen → Overrides. Damit gewinnt eine bewusst gesetzte `local.json` weiter, und Tests bleiben steuerbar.
- **Service** `core.settings` (Typ in `core/types.ts`, wie `DEV_SETTINGS_SERVICE`). Er wird vom Kern bereitgestellt, bevor Module starten:
  - `get()`: aktives Profil, aufgelöst: `{ profile, channelFolder, dataVersion, languagePack, telemetry }` (umgesetzt: `{ profile, label, dataVersion, languagePack }`, siehe Nachtrag oben)
  - `profiles()`: alle Profile mit den erlaubten Werten (für die Seite)
  - `update(profileId, patch)`: prüft gegen `CHANNELS` und speichert
  - `switchProfile(id)`: speichert und löst einen Neustart aus
  - `onChange(fn)`
- **Profilwechsel = Neustart des Servers.** Welche Module laufen, entscheidet sich beim Start. Ein sauberer Neustart ist einfacher und sicherer als Module im Betrieb an- und abzuschalten.
  - Desktop: Der Server meldet dem Supervisor `restart-request`, der Supervisor startet ihn neu (gibt es schon als `restart()`).
  - `npm start` ohne Electron: `main.ts` beendet die App und startet sie im selben Prozess neu.
  - Die Shell verbindet sich danach von selbst neu und lädt die Navigation neu.
- Änderungen innerhalb eines Profils (Sprachpaket, Telemetrie-Port) gehen über `onChange` ohne Neustart. Wo ein Modul das nicht kann, startet der Kern ebenfalls neu. Pro Option steht im Code, ob ein Neustart nötig ist.

### 2. Modul „Einstellungen“ (`src/modules/settings/`)

- Navigation: „Einstellungen“, weit unten (über „Dev“). Nur `companion`.
- Seite:
  - Profilwahl LIVE/PTU als deutlicher Umschalter, mit Hinweis „Tool startet kurz neu“.
  - Darunter die Optionen des Profils: Sprachpaket (unter PTU ausgegraut, mit Grund), Module an/aus (zur Zeit Controls), Telemetrie von Controls (Quelle, Port).
- REST: `GET /api/settings`, `PATCH /api/settings/profiles/:id`, `POST /api/settings/active`. WS-Broadcast `settings:changed`.
- Die Shell zeigt das aktive Profil dauerhaft in der Seitenleiste (z. B. Chip „PTU 5.0“), damit man nicht versehentlich im falschen Profil arbeitet.

### 3. Controls mit 5.0-Telemetrie (`src/modules/controls/`)

Alles bleibt im Modul Controls, intern sauber getrennt:

- `telemetry/` (nur Lesen, kennt den Treiber nicht):
  - `source.ts`: Interface `TelemetrySource { start(onFrame, onStatus); stop() }`
  - `mock.ts`: spielt einen Flug nach (Start, Fahrwerk hoch, QT, Landung) oder JSON-Aufnahmen
  - `grpc.ts`: `@grpc/grpc-js` + `@grpc/proto-loader`
  - `model.ts`: `ShipState`, alles optional, fehlend = unbekannt; `normalize(raw, fieldmap)`, `diff(prev, next)`
  - `throttle.ts`: Drossel und Änderungsfilter
- `input/` (nur Drücken, wie heute): bekommt nie Telemetriedaten.
- `data/fieldmap.json`: Normfeld → Liste möglicher Rohpfade. Neue Builds brauchen meist nur eine neue Map.
- **Config** `modules.controls.telemetry`: `source` (`off` | `grpc` | `mock`), `grpc.host` (nur Loopback: `127.0.0.1`, `::1`, `localhost`, auch nach Auflösung), `grpc.port`, `uiHz`. Kommt aus dem Profil.
- **Schema:** gesucht in `<dataDir>/proto/*.proto`. Fehlt es oder passt es nicht, gilt Status `error` mit Anleitung im Klartext. Kein Absturz. Das Schema legt der Nutzer ab (entschieden 2026-12-02, siehe `docs/PROJEKT-BRIEFING.md`).
- **Status:**
  - `off`
  - `searching`: Backoff 1 → 30 s
  - `connected`
  - `idle`: über 2 s keine Frames
  - `error`
- **Fluss:**
  - Quelle mit ~20 Hz
  - Controls hält den neuesten Stand
  - WS `controls:telemetry` gedrosselt auf 5 Hz, nur Änderungen mit Schwellwerten, alle 5 s ein voller Stand
  - Eine neu geöffnete Seite holt `GET /api/controls/telemetry`
  - Ohne verbundene Geräte wird nichts gesendet.
- **Service** `controls.telemetry` (`get()`, `onChange()`), damit andere Module die Daten später lesen können, ohne dass ein zweites Modul nötig ist.
- **Knöpfe:** Neues optionales Button-Feld `"state": "vehicle.gear"`. Erlaubt sind nur Normfelder aus einer festen Liste. Ein Tippfehler bricht den Start des Moduls mit Button-Namen ab. Anzeige am Knopf: Zustand (z. B. „AUSGEFAHREN“, „AN“, „QT BEREIT“) oder grau „unbekannt“ (keine Telemetrie, Status `idle`, Feld fehlt). Ist `source: off`, sehen die Knöpfe aus wie heute. Standard-Buttons erhalten Zuordnungen (Fahrwerk, Lichter, Quantum).
- **Seite Controls:** Statuszeile der Telemetrie (mit Grund, z. B. „Telemetrie im Spiel nicht aktiv: user.cfg prüfen“) und ein Bereich **Instrumente**: Schiff, SCM/NAV, Geschwindigkeit, Vertikalspeed, Radarhöhe, Wasserstoff- und Quantum-Treibstoff, Hülle/Schilde, Fahrwerk/Lichter/Türen, Warnungen. Werte älter als 2 s werden ausgegraut.
- **Regel im Code:** Der Druckpfad (`press`) bekommt nie Telemetriedaten. Ein Test prüft: Viele Telemetrie-Änderungen erzeugen null Treiberaufrufe.
- `setup()` wirft nie wegen einer fehlenden Quelle. Ohne Spiel läuft Controls mit Status `searching`/`off`. Neues `stop()` beendet Stream, Timer und Backoff.

### 4. Befehle über die Schnittstelle und Schiffsansicht

**Treiber `game-action`** (`src/modules/controls/input/gameActionDriver.ts`) neben `mock` und `windows`, hinter dem bestehenden `InputDriver`-Gedanken:
- Button bekommt optional `"action": "<Aktionsname>"` zusätzlich zu `key`. Einstellung je Profil `modules.controls.driver`: `game-action` (Standard PTU) oder `keys`.
- Beim Verbinden `ListTriggerableActions` abfragen. Knöpfe ohne verfügbare Aktion werden als „nicht verfügbar“ angezeigt.
- **Feste Sperrliste im Code** (z. B. `v_eject`, `v_self_destruct` und alles Unwiderrufliche), weder per Config noch per WS aufhebbar. Sperrliste wird beim Start der Config geprüft (Fehler mit Button-Namen).
- Rückgabecodes (`OK`, `UNKNOWN_ACTION`, `MAP_INACTIVE`, `RATE_LIMITED`, `FAILED`, `HOLD_NOT_ALLOWED`, `FILTERED`) in verständliche Meldungen. Dieselbe Warteschlange wie heute (1 Klick = 1 Befehl).
- Kein automatisches Ausweichen auf Tastendrücke.

**Schiffsansicht** (Teil der Controls-Seite, nur wenn Telemetrie aktiv):
- Erkanntes Schiff (Hersteller + Modell aus der Telemetrie) → Bild über `data/ships/index.json` (Modell-Schlüssel → Datei, Größenklasse, Quelle/Lizenz).
- Kein Bild → eigener Umriss je Größenklasse (SVG im Projektstil). Kein Schiff / keine Telemetrie → klarer Hinweis, nie ein altes Schiff stehen lassen.
- Um das Bild: Zustandsfelder (Fahrwerk, Lichter, Türen, Boost …) im Stil des Projekts (`web/shell.css`, Panels, Barlow Condensed / JetBrains Mono). Darunter die Knopfleiste.
- **Bilder:** endgültig aus dem Fan Kit, sobald Vereinbarung geklärt (öffentliches Repo!). Platzhalter nur mit klarer freier Lizenz und Quellenangabe in `data/ships/QUELLEN.md`, sonst eigener Umriss.

### 5. Zurücknehmen

- Nach dem Merge: Der Pull Request lässt sich auf GitHub mit „Revert“ vollständig zurücknehmen.
- Daten bleiben verträglich: Ältere Versionen ignorieren `data/core/settings.json`. Ohne Datei verhält sich die neue Version wie heute (LIVE, Controls aus).

## Tests und Abnahme

- **Unit:**
  - Einstellungen: Standardwerte, kaputte Datei, ungültige Werte, PTU + StarStrings wird abgelehnt, Reihenfolge der Config-Ebenen.
  - Telemetrie in Controls: `normalize` mit fehlenden, unbekannten und falsch typisierten Feldern; Drossel/Delta mit Fake-Uhr; Statusübergänge; Loopback-Prüfung.
  - Controls: Allowlist, Zustand kommt auch an, wenn Telemetrie später startet oder aus ist, null Treiberaufrufe durch Telemetrie.
- **E2E** über `startApp`:
  - Profil `ptu` → Controls läuft mit Telemetrie (Mock).
  - Profil `live` → Controls `disabled` wie heute.
  - Profilwechsel löst einen Neustart aus.
  - gRPC gegen einen lokalen grpc-js-Testserver mit Test-Proto.
- Bestehende Tests anpassen (Modulliste im Smoke-Test). Neue Testdateien ins `test`-Skript eintragen.
- **Abnahme:** `npm run build` und `npm test` grün.
- **Am PC mit Star Citizen:**
  - Umschalten LIVE/PTU.
  - PTU mit eingeschalteter Telemetrie: Werte und Rate stimmen, Fahrwerk drücken → Anzeige folgt in unter 1 s.
  - Spiel zu → „unbekannt“.

## Umsetzungsreihenfolge

1. Kern-Einstellungen + Profil-Ebene in der Config + Neustart beim Wechsel + Tests
2. Modul „Einstellungen“ (Seite) + Profil-Chip in der Shell
2b. Hinweise in Mining/Navigation (Abschnitt 6)
3. Telemetrie in Controls mit Mock: Modell, Drossel, Status, Knopf-Zustand, Instrumente, Regeltest
4. gRPC-Quelle + Testserver + Anleitung (`docs/ANLEITUNG.md`: user.cfg, .proto ablegen)
5. Treiber `game-action` mit Sperrliste + Tests
5b. Schiffsansicht mit Platzhaltern
6. Doku: `PROJEKT-BRIEFING.md` (Entscheidungen), `ENTWICKLUNG.md`

### 6. Hinweise in bestehenden Modulen

Kein Sperren, nur ehrliche Hinweise. Mining/OCR und Signaturen zeigen einen Hinweis-Chip im Seitenkopf, wenn die Kombination nicht passt: „Spieldaten 4.10, Profil PTU 5.0: Werte können abweichen“ bzw. „Texterkennung ist auf das Standard-Sprachpaket gelernt“. Navigation zeigt den Hinweis zu den Spieldaten. Eigener Schritt in der Umsetzungsreihenfolge (nach 2).

## Entscheidungen des Teamleiters nach der Prüfung

- **Unter LIVE ändert sich nichts an Controls:** Im Profil `live` ist Controls aus und `telemetry.source` ist `off`. Wer Controls unter LIVE per `local.json` einschaltet, sieht die Knöpfe wie heute, ohne „unbekannt“.
- **Neue Einträge** „Einstellungen“ in der Navigation und der Profil-Chip sind gewollte Unterschiede (vom Besitzer verlangt).
- **`local.json` überstimmt das Profil:** Die Seite zeigt den Schalter gesperrt mit „festgelegt in local.json“. `profiles()` liefert dafür je Modul-Schalter die Herkunft (`profile` | `local`). Die Seite schreibt nie in `local.json`. Umgebungsvariablen und Overrides betreffen keine Modul-Schalter.
- **Rolle `hub`:** Kern-Einstellungen und Profil-Ebene gelten nur für `companion`. Der Hub startet wie bisher. Der Dienst gibt dort die Standardwerte zurück, `switchProfile` ist abgelehnt.

## Dem Umsetzer überlassen

Genaue Dateiaufteilung innerhalb der Module, CSS-Details nach dem bestehenden Stil (`web/shell.css`), Schwellwerte der Drossel, Texte der Statusmeldungen.

## Entscheidungen des Besitzers (2026-12-02)

- Zentrale Einstellungen für die ganze Software, Ansatz A (Kern + Seite).
- Profile LIVE und PTU, **manueller Wechsel**.
- Sprachpaket Standard/StarStrings, StarStrings nur unter LIVE.
- Unter PTU 5.0 Controls an und auf Telemetrie angepasst. LIVE bleibt wie heute (Controls aus).
- **Kein eigenes Modul „Telemetrie“:** Die Telemetrie wird vollständig in Controls umgesetzt.
- **Knöpfe senden unter PTU Befehle direkt über die Schnittstelle (`TriggerGameAction`)**, Tastendrücke bleiben als umschaltbarer zweiter Weg (Einstellung je Profil). Kein automatisches Ausweichen auf die Taste (Gefahr doppelter Auslösung).
- **LIVE wird nicht angefasst.** Kein Test über LIVE.
- **Schiffsansicht** im Control Panel unter PTU: automatisch erkanntes Schiff als Bild, Gestaltung passend zum bestehenden Projekt. Endgültige Bilder aus dem offiziellen Fan Kit (Vereinbarung und Inhalt liefert der Besitzer nach). Bis dahin Platzhalter.

## Annahmen des Teamleiters (bitte prüfen)

- Profilwechsel startet den Server kurz neu (wenige Sekunden), statt Module im Betrieb umzuschalten.
- Die Telemetrie-Schema-Datei legt der Nutzer selbst ab. Wir liefern keine Community-`.proto` mit (ToS-Grauzone).
- Telemetrie bleibt lokal.
- Eine `local.json` mit `modules.controls.enabled` überstimmt das Profil (für Entwickler).
