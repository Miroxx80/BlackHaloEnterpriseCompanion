# Entwicklung

Für die Entwickler des Tools (Mitarbeit nur nach Absprache, siehe [LICENSE](../LICENSE)). Bedienung für Nutzer: [README](../README.md) und [Anleitung](ANLEITUNG.md). Projektziele, Entscheidungen und Stand: [PROJEKT-BRIEFING.md](PROJEKT-BRIEFING.md).

## Starten (Windows)

Voraussetzung: [Node.js](https://nodejs.org) 20 oder neuer (LTS).

```
npm install
npm run desktop
```

Es öffnen sich ein Fenster und ein Icon im Tray. Fenster schließen beendet die App nicht, der Server läuft im Tray weiter.

- **Nutzerordner** `%APPDATA%\BlackHalo`: `config\local.json` (eigene Einstellungen, enthält den Zugangsschlüssel), `data\` (Moduldaten), `logs\blackhalo.log`, `desktop.json` (Fensterposition usw.).
- **`--hidden`** startet nur ins Tray (wird für den Autostart genutzt).
- Ohne Electron (z. B. für den Hub): `npm run dev`. Dann gilt `config/local.json` im Projektordner, die URLs stehen in der Konsole.
- Unter Linux: `ONNXRUNTIME_NODE_INSTALL=skip npm install` (sonst lädt onnxruntime CUDA-Dateien herunter).

Tests:
- `npm test`: Kern und Module
- `npm run test:desktop`: Desktop-App Ende-zu-Ende (braucht Playwright, wird sonst übersprungen). Playwright steht nicht in den Abhängigkeiten; z. B. in einem eigenen Ordner installieren (`npm i playwright`, ohne Browser: `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`) und mit `NODE_PATH=<ordner>/node_modules xvfb-run -a npm run test:desktop` starten. Der Overlay-Wachhund-Test dauert etwa 35 s (wartet auf den echten Wachhund).
- Schnelle Bereichsaufnahme von Hand prüfen (Linux): `xvfb-run -a -s "-screen 0 1920x1080x24 -nocursor" npx electron --no-sandbox . --hidden`, Live-Lesen einschalten; der Status zeigt „per X11“ und die Bilder pro Sekunde. Die Windows-Variante (GDI) lässt sich nur unter Windows testen.
- OCR messen: `npm run build`, dann `node scripts/ocr-eval.mjs <Ordner ocr-samples\confirmed>` (Trefferquote, unnötiges Gelb, falsche Werte ohne Markierung; `--engine=blackhalo` misst BlackHaloOCR wie in der App). Die Beispiele entstehen über „Alles geprüft“ im Mining-Rechner, aber nur, wenn das Dev-Modul läuft (Einstellungen, Allgemein, Schalter „Dev“, Standard aus) und im Menü Dev „OCR-Scans als Bild speichern“ an ist (Standard aus). Startwert ändern: `modules.dev.saveOcrSamples` in `config\local.json`, dazu `modules.dev.enabled: true` (ohne laufendes Dev-Modul gelten alle Dev-Schalter als aus, `DEV_DEFAULTS`).
- Vergleichsbilder messen: `npm run build`, dann `node scripts/ocr-witness-eval.mjs` (11 echte Steine mit je 4 Bildern aus `test/fixtures/hud/witness/stones.json`: gelb vorher/nachher und falsch bestätigte Felder für 1 + 2 Bilder wie in der App, 1 + 3, alle Paare und Vergleichsbilder von einem anderen Stein). Regel: `src/modules/mining/ocr/witness.ts`. Mit Dev-Schalter „OCR-Scans als Bild speichern“ (Dev-Modul an) werden auch die Vergleichsbilder als eigene Beispiele gespeichert, in `ocr-samples\witness` mit eigener Rotation (letzte 240; im Ergebnis `witnessOf`: Kennung des primären Bilds).

- **BlackHaloOCR** (eigenes Zeilen-OCR, seit 0.3.2 Standard, PaddleOCR wählbar; Messstand: `docs/research/mining-companion.md`, „BlackHaloOCR“):
  - Dateien: Modell und Zeichensatz in `src/modules/mining/data/ocr/blackhalo/` (`blackhalo-ocr-v4.onnx`, `charset.txt` mit Leerzeichen und ohne Zeilenumbruch; `sc_ocr.json` und `ores.txt` sind Material aus dem Paket, die App liest sie nicht; Herkunft in `data/ocr/HERKUNFT.md`). `scripts/copy-assets.mjs` kopiert den ganzen `data`-Ordner nach `dist`, electron-builder nimmt `dist/**/*` mit (`asar: false`), es ist also nichts weiter einzutragen. Leser: `src/modules/mining/ocr/blackhalo.ts` (`createBlackHaloReader`, `LineReader` mit Namen `BlackHaloOCR`).
  - Ablauf je Zeile: Ausschnitt auf die Schrift + 2 px zuschneiden (`fitToInk`/`inkBounds`: die Kästen der Detektion sind weiter, das Modell hat ~2 px Rand gelernt; Block um die mittlere Zeile, damit eine angeschnittene Nachbarzeile nicht gelesen wird), auf Höhe 32 bikubisch wie OpenCV skalieren (`resizeCubic`, reines TS, gegen cv2 5.1 geprüft), RGB / 127,5 - 1, Breite auf ein Vielfaches von 4. Ausgabe sind schon Log-Wahrscheinlichkeiten. `read`: gierig, nur die Zeichen der `ReadKind` (wie in `paddle.ts`, „m“ als „M“), Sicherheit = kleinste Zeichen-Wahrscheinlichkeit, Lage `at` wie bei PaddleOCR (`AT_SHIFT`). Jede Ziffer aus `LOOKALIKE_DIGITS` (0, 3, 5, 6, 8, 9) ist zweifelhaft, egal wie sicher, außer PaddleOCR liest im selben Ausschnitt genau denselben Text und hätte die Ziffer selbst nicht markiert (`confirm`); danach wie bei PaddleOCR die eigene Ziffernerkennung (nur 0/6/8/9) und alle Prüfungen der Pipeline. Erlaubte Zeichen je `ReadKind` und die Renormierung für `logProbs` teilen sich beide Leser (`READ_CHARSETS`, `renormLogProbs` in `engine.ts`). Ausschnitte mit Bruchteil- oder Nullgröße lesen nichts (`null`) statt abzustürzen. Beschriftungen des Panels (`'label'`) liest PaddleOCR (`fallback`; das Modell hat sie nie gelernt). Variante `'bright'`: dieselbe Streckung wie in `paddle.ts` auf jeden Farbkanal. `logProbs` mit demselben Vertrag wie PaddleOCR (renormiert über blank + Zeichen, `other`), die Lexikon-Lesung schreibt Signaturen schon mit Komma (`signatureFormats`).
  - Radar-Signaturen: `LineReader.signatureCrop = 'right-of-pin'`: `readSignatures` gibt dem Modell nur die Zahl, ab 2 px vor der ersten Ziffer (`PinMatch.digitLeft`), ohne Pin (PaddleOCR liest weiter mit 3 px Rand rundum). Schwellen, Stufen, Teilpixel-Probe und Sofort-Bestätigung (`strong` + `sure`) sind dieselben wie mit PaddleOCR. Je Erkennung verschieden ist nur der Tracker: `LineReader.confidentLookalikes` (BlackHaloOCR) -> `trackerOptionsFor(reader)` -> `kiloStrokeTwins` (alle Strichpaare auch zwischen zwei Werten auf ,000 als Zwillinge). `index.ts` setzt das beim Start und beim Umschalten (`tracker.configure`). 6/9 ist für beide Erkennungen ein Strichpaar (`STROKE_PAIRS`).
  - Umschalten (`index.ts`): `activeReader()` liefert je nach Einstellung PaddleOCR oder BlackHaloOCR, `readerNow()` lädt und prüft BlackHaloOCR vor dem Lesen (`load()`: Datei, `charset.txt`, Sitzung, Probe-Lesung mit Klassenzahl = Zeichen + 1; Fehler -> `BlackHaloLoadError`, deutsche Meldung ohne Pfad). Scheitert das, liest PaddleOCR (`engine` nur im Speicher auf PaddleOCR, gespeichert bleibt die Wahl), `GET /ocr` meldet `engines[0].available: false` und `error` (Reihenfolge: BlackHaloOCR, PaddleOCR), `ocr-engine` geht an alle Geräte; `POST /ocr/engine blackhalo` lädt neu (nach Ersetzen der Datei ohne Neustart) oder antwortet 409 mit dem Grund. Die Detektion ist immer PaddleOCR. Ein Live-Bild, während dessen umgeschaltet wurde, zählt nicht (`engineGen`); Vergleichsbilder lesen mit der Erkennung der ersten Lesung. Modellordner zum Ausprobieren: `modules.mining.blackHaloDir` (absoluter Pfad, Standard `data/ocr/blackhalo`). Gespeichert in `data/mining/ocr-engine.json`, Startwert `modules.mining.ocrEngine`, sonst BlackHaloOCR (seit 0.3.2; fehlt das Modell, PaddleOCR). API: `GET /api/mining/ocr` (`engine` = Name der aktiven Erkennung, `engineId`, `engines` mit `available`), `POST /api/mining/ocr/engine { engine: "paddle" | "blackhalo" }` (sendet `ocr-engine` an alle Geräte, leert die Live-Kontakte). Gespeicherte Dev-Beispiele tragen die Erkennung mit (`engine` im OCR-Ergebnis und in den Traces der Radar-Bilder).
  - Neues Modell (nach v4): Dateien in `data/ocr/blackhalo/` ersetzen (neuer Dateiname: `BLACKHALO_MODEL` in `blackhalo.ts`), gleicher Vertrag (Eingabe/Ausgabe/Zeichensatz; anderer Zeichensatz geht, solange `charset.txt` und Ausgabe zusammenpassen, das prüft der Leser beim Laden, sonst liest PaddleOCR). Referenzbilder des neuen Pakets nach `test/fixtures/blackhalo-ocr/` (`referenz.json`, `signaturwerte_aus_training.json`), `npm test`. Dann die Messungen wiederholen: HUD-Scans mit beiden Erkennungen (`node scripts/ocr-eval.mjs <Ordner> --engine=blackhalo`, ohne `--engine` PaddleOCR), Radar-Signaturen mit `OCR_ENGINE=blackhalo` gegen einen eingefrorenen Build (alle Suiten der Forschungsnotiz, auch die der Nachprüfung: 6/9-Überblendungen, Tausch-Paare, Werte auf ,000 untereinander, Einzelbild-Lesungen, skalierte Schilder; HUD auch verkleinert + JPEG, Dunst, andere Auflösungen) und erst danach `AT_SHIFT`, `LOOKALIKE_DIGITS` oder `trackerOptionsFor` ändern. Lernbilder und Messbilder möglichst trennen (sonst sind die Zahlen geschönt, siehe Forschungsnotiz).

## Release bauen und veröffentlichen

Auf einem **Windows-PC** im Projektordner (unter Linux/macOS bricht `npm run dist` ab, weil sonst die falsche Binary für die Tastendrücke eingepackt würde):

1. Version in `package.json` (`"version"`) erhöhen, z. B. `0.4.0`.
2. Bauen:

   ```
   npm install
   npm run dist
   ```

3. Auf GitHub ein Release mit Tag `v0.4.0` anlegen (Tag = Version mit `v` davor) und **alle drei Dateien** aus `release\` hochladen:
   - `BlackHalo-Setup-0.4.0.exe`
   - `BlackHalo-Setup-0.4.0.exe.blockmap`
   - `latest.yml`

   Ohne `latest.yml` findet der Update-Knopf die neue Version nicht. Das Release darf kein Entwurf und keine Vorabversion sein. Der Text des Releases erscheint im Tool als Änderungsnotiz.

Das Windows-Icon ist die fertige Datei `assets/icon.ico` (das Icon-Werkzeug von electron-builder stürzt unter Windows teils ab). Ändert sich das Logo `assets/icon.png`: `node scripts/make-ico.mjs`.

Zum Ausprobieren ohne Installer: `npm run dist:dir` erzeugt nur den Programmordner (`release\win-unpacked\BlackHalo.exe`).

Paketinhalt: Alle Muster stehen in `build.files` (auch die Ausschlüsse von onnxruntime für andere Plattformen). Kein `win.files` mit nur Ausschlüssen: Dann packt electron-builder unter Windows das ganze Projekt ein (`src/`, `test/`, `docs/`, `scripts/` …), so geschehen bis 0.3.2. `scripts/after-pack.cjs` prüft vor dem Installer: Version im Paket = Version im Projekt, keine Quellen im Paket, `dist/desktop/main.js`, `dist/main.js`, `web/index.html`, `config/default.json` vorhanden; sonst bricht `npm run dist` ab.

**Updates im Tool** (`src/desktop/updater.ts`, electron-updater): Beim Start sieht die installierte App einmal auf GitHub nach und meldet eine neue Version (Windows-Benachrichtigung, Hinweis in der Seitenleiste). Herunterladen und Installieren erst auf Knopfdruck: Seite „Status“ (auch vom Handy) oder Tray-Menü. Danach installiert sich die neue Version still und startet neu. In der Entwicklungsversion (`npm run desktop`) gibt es keine Updates.

## Spieldaten aktualisieren

Die Module bringen ihre Daten als `src/modules/<id>/data/dataset.json` mit. Erzeugt werden sie aus [scunpacked-data](https://github.com/StarCitizenWiki/scunpacked-data), optional mit einem Commit als Argument:

- `node scripts/mining-data.mjs`: Mining (Laser, Module, Gadgets, Erze, Signaturen). Die Oberfläche holt den Datensatz über `GET /api/mining/data`; dort stehen auch `limits` (`powerBonus`, `maxParts`, `pctSum`: Grenzen, die die Oberfläche schon beim Tippen prüft, dieselben wie im Server, aus `calc.ts` und `scanState.ts`).
- `node scripts/navigation-data.mjs`: Sprunghilfen (Orte in Stanton, Sternradius, Bänder des Aaron Halo). Das Skript prüft Namen, Quantum-Ziele und die Referenzroute ARC L1 -> CRU L4 gegen die Cornerstone-Karte und bricht bei Abweichungen ab. Die Monde von microTech liegen in scunpacked gespiegelt, das Skript korrigiert das.

**Wichtig:** Passen die neuen Daten zu einer anderen Spielversion, `dataVersion` des Kanals LIVE (bzw. PTU) in `CHANNELS` in `src/core/settings.ts` mitziehen. Sonst zeigen Mining und Navigation den LIVE-Nutzern einen Hinweis, dass Daten und Profil nicht zusammenpassen.

Referenzwerte für die Sprunghilfen: `test/fixtures/halo` (Abschrift der Cornerstone-Karten 3.16.1, siehe README dort).

## Architektur

```
Gaming-PC (Companion)                      Zentral (Hub, später)
  Node-Server                                 Node-Server, gleiche Codebasis
  - Module: controls, status, ...             - Module: org-storage, ...
  - Tastendrücke ans Spiel                    - gemeinsame Daten aller Mitglieder
  - Web-UI für Tablet/Handy im LAN
          \________ Verbindung über Internet ________/
```

Alle Mitglieder sitzen in getrennten Netzen. Deshalb gibt es zwei Rollen, die aus **derselben Codebasis** laufen und per `role` in der Config gewählt werden:

- **companion**: läuft auf dem Gaming-PC jedes Mitglieds. Löst Tastendrücke aus und liefert die Oberfläche an Tablet/Handy im eigenen Netz.
- **hub**: ein zentraler Server für alles, was die ganze Orga teilt (Org Storage, später evtl. Positions-Sync).

Jedes Modul sagt in seinem Manifest, in welcher Rolle es läuft.

### Desktop-App (`src/desktop`)

```
Electron-Hauptprozess (main.ts)
 ├─ Tray (tray.ts), Fenster (window.ts), Einstellungen (settings.ts), Log (log.ts)
 ├─ Supervisor (supervisor.ts) ──startet──> Server-Prozess (serverEntry.ts = Kern + Module)
 │                                           ▲            ▲
 └─ Fenster lädt http://127.0.0.1:<port> ────┘            └── Tablet/Handy im WLAN
```

- Der Server läuft in einem eigenen Prozess. Stürzt er ab, startet der Supervisor ihn neu (1 s, 2 s, 5 s, 10 s). Nach 5 Abstürzen in einer Minute gibt er auf und zeigt den Fehler im Fenster und im Tray.
- Das Fenster ist nur ein weiterer Client, wie das Tablet. Es sieht dieselbe Oberfläche. Beim Schließen wird es wirklich beendet (spart RAM neben dem Spiel). Position, Größe und Bildschirm werden gemerkt. Fehlt der Bildschirm, öffnet es auf dem Hauptbildschirm.
- Die Seite im Fenster hat keinen Zugriff auf Node oder Electron (kein Preload, Sandbox aktiv).
- **Overlay** (`overlay.ts`, Seite `src/modules/mining/ui/overlay.html`): durchsichtig, durchklickbar (`setIgnoreMouseEvents`), `focusable: false`, nur `showInactive`, von Aufnahmen ausgenommen (`setContentProtection`), `backgroundThrottling: false` (sonst zeichnet Chromium nicht mehr, sobald Windows das Fenster für verdeckt hält). Selbstheilung, jede mit Grund im Log (`WARN [desktop] Overlay: …`, Tabelle in der ANLEITUNG):
  - Ereignisse: `render-process-gone`/`unresponsive` -> neu aufbauen; `app` `child-process-gone` mit `type: 'GPU'` (in `main.ts`) -> nach 1,5 s neu aufbauen (durchsichtige Fenster bleiben nach einem Neustart des Grafikprozesses gern leer, ohne dass die Seite abstürzt); `did-fail-load` -> neu laden (2, 4, 8, 16, 30 s, dann alle 30 s; `ERR_ABORTED` zählt nicht; ins Log die ersten 5 einer Serie, danach einer je 5 min). Achtung: Electron 45 meldet nach `did-fail-load` auch `dom-ready` und `did-finish-load` (für seine Fehlerseite `chrome-error://`), eine Ladung gilt deshalb nur ohne `did-fail-load` als gelungen. HTTP-Fehler der Seite (`did-navigate` mit Code ≥ 400, z. B. 404 bei `modules.mining.enabled: false`) -> alle 60 s neu laden (ins Log der erste, dann einer je 5 min), kein Neuaufbau. Fenster von etwas anderem als `hide()` geschlossen (`closed`, Overlay soll an sein) -> nach 1 s neu öffnen; `screen` `display-metrics-changed`/`display-added`/`display-removed` (1 s gesammelt) und jede Prüfung -> Größe auf den Hauptbildschirm (2 px Spiel für Rundung), anderer Hauptbildschirm oder andere Skalierung -> neu aufbauen. Neuaufbau höchstens alle 10 s, nur einer wartet, und mit derselben Schleifen-Grenze wie der Wachhund (`allowHeal`); Ereignisse eines alten Fensters werden ignoriert.
  - Alle 5 s: Vordergrund und Sichtbarkeit setzen, `invalidate()` (einmal neu zeichnen), Herzschlag lesen. Herzschlag: Die Seite führt `window.__bhOverlay` (Takt alle 500 ms, WebSocket offen/zu seit, Schlüssel abgelehnt); der Hauptprozess liest ihn per `webContents.executeJavaScript` (kein Preload nötig, 3 s Zeitlimit). Regeln in `overlayWatchdog.ts` (ohne Electron, `test/overlay.test.mjs`): Befund (keine Antwort, Takt > 10 s alt, kein Herzschlag 15 s nach dem Laden, lädt > 30 s, verdeckt, Schlüssel abgelehnt, WebSocket > 20 s zu bei laufendem Server) muss 10 s bestehen (kein Befund bei gescheiterter Ladung oder HTTP-Fehler und, solange der Server nicht läuft, bei „lädt“/„kein Herzschlag“: das erneute Laden bzw. `setServer` beim Serverstart kümmert sich darum); dann neu laden, besteht er weiter, neu aufbauen; danach 20 s Ruhe; 60 s gesund -> wieder zuerst neu laden; mehr als 5 Heilungen in 10 min -> nur noch alle 5 min ein Versuch (eine ERROR-Zeile).
  - Seite: WebSocket mit wachsendem Abstand (1, 2, 5, 10 s), Verbindungsaufbau nach 10 s abgebrochen; nach jedem Verbinden ganzer Stand per REST, ebenso nach 30 s ohne Nachricht; nie verbunden -> REST zeigt, ob der Schlüssel abgelehnt wird. Jeder Eintrag einzeln geprüft (ein kaputter Eintrag verhindert die anderen nicht), Zeichnen in try/catch. `error`/`unhandledrejection` -> `console.error('[overlay] …')`; der Hauptprozess schreibt Konsolen-Fehler der Seite ins Log (`console-message`, eine Zeile, ohne Adresse und Schlüssel, gleiche Meldung einmal je Minute, höchstens 10 je Minute).
  - Ursache des Ausfalls im Nutzerbericht (ca. 5x am Tag, nur Tray Aus/An half) ist nicht belegt. Geprüft: Dev-Schalter ändern nur Server-Einstellungen und senden `dev:state`, das die Overlay-Seite nicht beachtet; Server-Neustart lädt das Overlay über `setServer` ohnehin neu. Wahrscheinlichste Kandidaten waren deshalb Fenster-/Grafikzustände ohne eigenes Ereignis (verdeckt gedrosselt, Grafikprozess, Bildschirmwechsel); die nächste Logzeile `Overlay: …` sagt, welcher.
- Neustart auf Wunsch: Wechselt der Nutzer das Profil (Einstellungen), am laufenden Profil eine Option mit Neustart (`RESTART_REQUIRED` in `core/settings.ts`: Controls-Treiber, Telemetrie) oder einen Modul-Schalter unter „Allgemein“ (`updateGeneral`, nur wenn sich der geltende Wert ändert; der Schalter „Experimentelle Funktionen“ startet nie neu), schickt der Server `restart-request` (`protocol.ts`, `serverEntry.ts` über `requestRestart`); der Supervisor startet ihn dann neu (nur im Zustand `running`, Logzeile `Server-Neustart auf Wunsch (Profilwechsel)`). Ohne Desktop-App (`npm start`) macht das `core/runner.ts` im selben Prozess. Kein automatischer Test für den Supervisor-Zweig (braucht Electron).
- Die Desktop-App läuft immer mit Zugangsschlüssel. Fehlt einer, wird er beim ersten Start erzeugt.
- Bildschirmaufnahme, zwei Wege (nur Bildschirm lesen, nie ins Spiel eingreifen):
  - **Screenshot** (`ocrCapture.ts`, Hauptprozess, `desktopCapturer`): ganzer Hauptbildschirm auf 1920x1080. Für „Am PC einlesen“ (Scan-Panel, Vergleichsbilder). Der Server fragt per Nachricht (`capture-request`). Kostet unter Windows ~0,7 s je Bild.
  - **Schnelle Bereichsaufnahme** (`regionCapture.ts`, `nativeCapture.ts`, `regionMath.ts`, im Server-Prozess): nur der Ausschnitt, unter Windows per GDI (BitBlt), unter Linux per X11, wenige ms. Für das Live-Lesen der Radar-Signaturen (`captureRegion`, RGB ohne PNG). Bei 1920x1080 pixelgleich zum Screenshot. Bei anderen Auflösungen bildet `regionMath.ts` (`referenceFrame`) genau die Geometrie des alten Wegs nach: Chromiums Vorschaubild behält das Seitenverhältnis; ist es 1920 breit (16:9 und breiter, z. B. 3440x1440 -> 1920x804), schneidet der alte Weg ungestreckt daraus aus, sonst (16:10, 4:3) streckt er auf 1920x1080. Ultrawide wird also gleichmäßig skaliert, bei 32:9 ist das Band unten abgeschnitten (310 statt 352 Zeilen). Unter Xvfb gemessen: mittlere Abweichung zum Screenshot 1–1,8 Kanalwerte (Rundung der Flächenmittelung), bei 1920x1080 0. Öffnet beim ersten Bild, schließt nach 30 s ohne Anfrage. Fehler oder mehrmals schwarzes Bild: diese Anfrage per Screenshot, 60 s lang ausgesetzt, Meldung einmal im Log (`[Bildschirmaufnahme] …`). Eingefrorene Aufnahme (je Bereich getrennt verfolgt, höchstens 8 Bereiche, damit sich Radar-Band und Scan-Panel nicht gegenseitig zurücksetzen): 3 s lang bitgleiche Bilder -> einmal mit einem Screenshot vergleichen; anders -> „Bild eingefroren“, ausgesetzt wie bei einem Fehler; gleich (Spiel steht wirklich still) -> weiter schnell, nächster Vergleich nach doppelter Zeit (bis 60 s). Unter Linux (X11) eigener Fehler-Handler (Xlib beendet sonst den Prozess bei BadMatch), Größe per `XGetGeometry` bei jeder Aufnahme; mehrere Monitore: X11 liest das ganze Wurzelfenster, der alte Weg nur den Hauptbildschirm. Der Video-Stream von Chromium (`getUserMedia`/`getDisplayMedia`) wurde gemessen und verworfen: Er liefert I420 (Farbe je 2x2 Pixel), damit fiel die Signatur-Erkennung am Prüfsatz von 19 auf 4 gelesene Schilder.
  - Takt des Live-Lesens: `src/modules/mining/livePacing.ts` (Ziel 250 ms je Bild, höchstens ein Viertel CPU-Kern, gemessen mit `process.cpuUsage`; nach Fehlern 0,6 s, bei weiteren doppelt so lang bis 5 s). Bitgleiches Bild wie zuvor (`core/frameHash.ts`): nicht neu gelesen, zählt im Tracker nicht zur Bestätigung. Tracker (`ocr/tracker.ts`, über `ocr/signatures.ts` exportiert: `SignatureTracker`, `DEFAULT_TRACKER`; „immer etwas zeigen“ seit 2026-11-29): `readSignatures` liefert Lesungen mit Stufe (`tier`: `strong` = die frühere Lesung, `firm`, `weak`), Lesungen nur der Klasse „Bodenvorkommen/Bergung“ (`exact: false`, `kilo`: beide Leser sehen „,000“, die Zahl ist uneins; `LexiconResult.kilo`, `TagReading.kilo`), Kandidaten eines Lesers allein (`options.hints`, mit `loose` nur zum Anzeigen: `LOOSE_HINT`; vom Lexikon allein nur an Stellen, die nach Schild aussehen: Tausender-Trenner mit 3 Ziffern oder Schild-Zeile der Schild-Schrift, `tagShaped`, damit die Entfernung zum Stein beim Minen wie „320m“ keinen Kontakt erzeugt), die Pins aller Schilder (`options.pins`, „Schild noch da“) und je Lesung den Hintergrund ums Schild (`look`, `signatureLook`/`lookDiff`). Das Live-Lesen geht über `liveFrame` (lesen, Kandidaten, Pins und Wiederholung an den Tracker). Der Tracker bildet je Schild einen Kontakt (Zuordnung nach Lage und verwandtem Wert) und zeigt ihn sofort: `state: 'uncertain'` mit `alternatives` (beobachtete Werte plus ungesehene Zwillinge `twinsOf`: 1 mehr/weniger, zwischen zwei Erzen jedes Strichpaar 8/6, 5/6, 3/8, 8/0, 9/0, 6/0, 8/9 (`oreStrokeTwins`), über die Klassengrenze jede Ziffer, Doppelfehler aus der 1 und 8/6, 5/6; alle Werte auf ,000 als ein Eintrag `value: null`; zuerst, was ein Leser im Fenster gelesen oder gemeldet hat, dann locker Gemeldetes, dann ungesehene Zwillinge, je nach Beleg; höchstens `maxAlternatives` 3, Rest `more`), oder `state: 'confirmed'` (`kind` `exact`/`class`). Bestätigt wird ein Wert mit `strong`+`sure` oder 3 verschiedenen Blicken auf diesen Kontakt (`minLooks`, `lookMinMs`, `lookMinBg`), ohne Zwilling und ohne Gegenkandidaten im Fenster (über die Klassengrenze, systematisches Paar, zwei Werte auf ,000 für die Zahl; sonst Übergewicht `domLooks`); die Klasse über alle Werte auf ,000 zusammen, aufgehalten von jedem Erz-Wert am Kontakt (gelesen, gemeldet, locker, oder Erz-Zwilling eines Werts auf ,000; gilt auch für die genaue Zahl eines Werts auf ,000). Bestätigt wird nur ein Wert, der im selben Bild beobachtet wurde. Wieder unsicher: widersprechende Lesung beider Leser, systematischer Zwilling eines Lesers, bei der Klasse jeder Erz-Wert am Kontakt (gelesen, gemeldet oder locker), oder der bestätigte Wert fehlt 2 Bilder und 1 s lang, während dort andere Werte stehen (`offFrames`/`offMs`). Zuordnung (`match`): gleicher Wert bis `sameReach` 2 x `trackPx` + `trackPxPerS` x Sekunden, ein nur verwechselbarer bis `trackPx` + `trackPxPerS` x Sekunden, aber nur `trackPx`, wenn ein genau bestätigter Kontakt weg ist (`goneFrames` ohne Pin oder `absentMs`; nicht für die Klasse); ein Kontakt, an dessen Stelle noch ein anderer Pin steht, nimmt keine Gruppe von woanders, und zwei Schilder übereinander ersetzen sich nicht. Ende eines Kontakts: ganz andere Signatur an derselben Stelle (`replaceFrames`), weg (kein Pin, `goneFrames`/`goneMs`) und ein neuer nicht verwandter Kontakt erscheint, oder `holdMs` (45 s) ohne Beobachtung; ein so beendeter Kontakt lebt `holdMs` lang wieder auf, wenn an seiner Stelle ein gleicher oder verwechselbarer Wert kommt (`retired`), und wechseln sich zwei an derselben Stelle ab, halten die Werte des anderen aus der anderen Klasse die Bestätigung auf (`contested`); die Bestätigung lebt nur mit auf, wenn der bestätigte Wert selbst wiederkommt. Zeit: `index.ts` gibt eine monotone Uhr (`liveClock`, an der Wanduhr ausgerichtet), der Tracker läuft zusätzlich nie rückwärts (`mono`). `isKnown` ist live die Menge `knownSignatures` (nicht `matchSignature`, ~40 µs je Aufruf; `twinsOf` fragt je neuem Wert einige hundert Nachbarn). `votes()` liefert je Kontakt die Entscheidung mit Kandidaten (`cands`) und Grund (`why`, z. B. `twin:17080`, `cross:12000`, `few-looks`). Feste Anzeigen werden nach Zeit erkannt (2 min, Lücken bis 3 s erlaubt, in 80 % der Bilder gelesen). Die API (`/api/mining/signature/live`, WebSocket `signatures`) gibt je Kontakt `state`, `kind`, `value`, `more` und `alternatives` aus (je mit Deutung: `kind` `value` oder `class`, `label` kurz „2× Beryl“, bei der Klasse `label` und `note` aus `kiloClass` je nach Ort), bestätigt mit genauem Wert dazu `candidates` und gegebenenfalls `outOfPlace`. Eine fertige Zeile je Kontakt (früher `label` am Kontakt) gibt es nicht mehr, die Oberfläche setzt sie aus den Alternativen zusammen; sie zeigt unsichere gelb mit „?“, Tippen auf eine Alternative übernimmt ihren Wert (die Klasse keinen und lässt das Feld, wie es ist). Das Overlay (`/api/mining/overlay`, WebSocket `overlay`) bekommt je Kontakt nur `{ id, text, sure, x, y, lastSeen }`: eine Zeile mit der wahrscheinlichsten Deutung, nie Alternativen (`overlayLabel` in `src/modules/mining/overlayText.ts`; bestätigt: beste Deutung bzw. Klasse, unsicher: vorderste Alternative). `sure` (normale Schrift, sonst schräg) nur bei `state: 'confirmed'` und (Klasse oder beste Deutung mit Anteil ≥ `OVERLAY_SURE_WEIGHT` 0,95) und nicht `outOfPlace`; `overlay.html` zeichnet nur noch `text` in einer Farbe (#ffd28c, 19 px). Dev-Schalter `saveSignatureFramesDense`: jedes Bild mit Trace (`repeat`, `hints`, `votes` mit `bgDiff`) nach `data/mining/signature-frames-dense` (1.200 Bilder, ~350 MB, PNG-Kompression 3, Speichern läuft neben dem Lesen her, höchstens 3 ausstehend, sonst `skippedBefore` im nächsten Trace; rotiert beim ersten Bild nach dem Start und dann alle 25). Messstand und Zahlen: `docs/research/mining-companion.md`, „Mehrbild-Prinzip“ und „Immer etwas zeigen“.
  - **Live lesen des Scan-Panels** (seit Mining 0.3.0, Schalter „Live lesen“ im Kasten „01 Scan“): Regeln rein rechnerisch in `src/modules/mining/liveScan.ts` (`LiveScanVoter`), Ablauf in `index.ts` (Abschnitt „Live lesen des Scan-Panels“). Jede Lesung ist `readScan` wie „Am PC einlesen“ (gleiche Erkennung, gleiche Pipeline), auf dem Ausschnitt `PROSPECTOR_1080.wide` (schnelle Bereichsaufnahme, sonst Screenshot), als RGB mit seiner Lage (`readScan` setzt ihn in ein schwarzes 1920x1080-Bild, dieselben Pixel wie früher das PNG) und mit der Panel-Lage der letzten Lesung als Hinweis (`hint`: nur die Beschriftungen dort lesen, bei jedem Zweifel volle Suche). Takt seit Mining 0.3.1 (`ScanScheduler` in `livePacing.ts`): alle ~250 ms eine Prüfung mit dem Änderungsdetektor (`panelChange.ts`, wenige ms), gelesen wird bei Änderung (sobald das Bild stillsteht), solange die Abstimmung offen ist, und selten ohne Anlass; alles in einem CPU-Konto (`CpuWindow`, 0,3 Kern in jedem 10-s-Fenster). Ohne schnelle Aufnahme wie bis 0.3.0 `scanPause` nach jeder Lesung. Der Detektor entscheidet nur, wann gelesen wird, nie was übernommen wird. Nie zwei Lesungen gleichzeitig (`scanBusy`); wartet, solange „Am PC einlesen“ aufnimmt oder Vergleichsbilder laufen; bitgleiches Bild wie zuvor wird nicht gelesen. Liest nur, wenn mindestens ein Gerät die Mining-Seite offen hat (WebSocket `scan-watch { on }` beim Öffnen, bei Verbindung und alle 10 s, gilt 25 s) und Star Citizen vorne ist; sonst `pausiert: …`, nachgesehen alle 2 s. Eine Lesung, während der umgeschaltet, ausgeschaltet oder von Hand eingelesen wurde, zählt nicht.
    - Abstimmung: Übernommen wird nur ein **Paar** aufeinanderfolgender Lesungen (`stablePair`: `sameRock` aus `witness.ts`, sicher gelesene Resistenz/Instabilität/Farben gleich), mit Markierungen aus `confirmByWitnesses(neu, [vorher])`, also genau der Regel der Vergleichsbilder: Gelb wird nur grün, wenn die andere Lesung denselben Wert sicher hat. Zwei gleiche Lesungen statt drei, weil die Vergleichsbild-Regel mit einem Zeugen gemessen keinen falsch grünen Wert erzeugt; drei hätten den Wechsel nur um ~3 s verzögert.
    - Neuer Stein (`rockChanged`): Masse, SCU oder (bei gleicher Zeilenzahl) ein Wert der Erz-Zeilen im übernommenen Stein und im Paar sicher (unmarkiert) und anders, oder ≥ 2 Zahlen (Masse, SCU, Anteile, Qualität), die in beiden Lesungen des Paars stabil und **deutlich** anders sind (`clearlyDiffer`: gleiche Länge ≥ 2 abweichende Stellen, andere Länge nur bei anderen ersten 2 Zeichen; eine verlesene Ziffer ist kein Steinwechsel). Dann ersetzt das Paar alles (`replace` mit neuer `ocrSample`-Kennung). Unklar (Hinweis auf Unterschied, aber weder sicher neu noch sicher derselbe, `sameRockStrict`): erst nach `UNCLEAR_REPLACE` (2) solchen Paaren und nur, wenn der Nutzer am Stein nichts angefasst hat.
    - Derselbe Stein: feldweise `merge`, nur Verbesserungen: gelbes Feld mit gleichem sicheren Wert -> grün; anderer Wert nur, wenn er in beiden Lesungen sicher ist (`sureTwice`); leeres gelbes Feld bekommt einen gelben Vorschlag; Resistenz/Instabilität nur zusammen mit ihrer Farbe und beidseitig sicher.
    - Nie überschrieben: Felder, die der Nutzer für den aktuellen Stein getippt, gewählt oder entmarkt hat (`userOps` aus `POST /scan`: `set`/`part`/`addPart`/`removePart`, `unmark` nur mit passender `ocrSample`, `replace` = alles; `reset` vergisst den Stein, die nächste Lesung füllt neu) und Felder, die nicht mehr dem zuletzt Geschriebenen entsprechen (`written`). Kein Panel: nichts ändern.
    - Hinweise (`notes`) und Dev-Diagnose nur einmal je Stein (`sample`); Dev-Beispiele mit `saveOcrSamples` einmal je Stein, mit `live: true`. Verlauf: `commitScan(…, 'ocr-live')`.
    - Takt seit Mining 0.3.1 (`ScanScheduler` in `livePacing.ts`, Begründung im Kopf dort): alle `tickMs` (250 ms) eine Prüfung = Bereichsaufnahme + `ChangeDetector.check` (`panelChange.ts`, wenige ms: Helligkeit über dem Hintergrund, ausgerichtet ±16 px, Streifen einer Textzeile, `CHANGE_THRESHOLD` 0,025; `changed` gegen den Fingerabdruck der letzten Lesung, `steady` gegen die vorige Prüfung). `decide` liest mit Grund `nachsehen` (erste Lesung, ohne Anlass nach `blindMs` 4 s mit Platz für `blindReserve` 3 Lesungen, spätestens nach `blindMaxMs` 30 s), `entscheiden` (Abstimmung offen: noch kein Paar, Stein unklar, oder Folge-Lesungen nach einer Änderung bis `changeReads` 3), `Änderung` (sobald das Bild eine Prüfung lang stillsteht, spätestens nach `settleMaxMs` 1 s, nach einer Lesung in ein bewegtes Bild, die weder Neues noch dasselbe las, 2 s), `verbessern` (gelbe Felder nach `improveMs` 2 s, Reserve 3, nach `improveIdle` 2 ergebnislosen nicht mehr). CPU-Konto `CpuWindow`: in jedem 10-s-Fenster höchstens `cpuShare` x 10 s für Lesungen und Prüfungen (Prüfungen bekommen ihren Anteil eines ganzen Fensters vorab); Kosten einer Lesung = teuerste der letzten 10 mit Panel, getrennt warm (die Lesung davor fand ein Panel, also mit `hint`) und kalt (volle Suche); jede Reserve-Lesung zählt wie die teuerste beider Arten (vorher 1 s). Passen zwei Lesungen nicht in 80 % des Platzes neben den Prüfungen (langsamer PC, Lesung ab ~1,1 s, oder kleiner `scanLiveCpuShare`), gilt der alte Takt (`slowPc`: nach jeder Lesung (CPU + 2 Prüfungen) / Anteil − Dauer, dazwischen keine Prüfungen; im Mittel genau der Anteil, über 10 s höchstens Konto plus eine Lesung). Fehlalarme des Detektors: Liest eine Lesung wegen `Änderung` dasselbe wie die davor (`LiveScanVoter.repeats`), keine Folge-Lesungen; kam nach einer Änderung bis zur Entscheidung nichts in die Felder, zählt sie als Fehlalarm; nach `falseAlarms` (2) hintereinander nur noch `Änderung` mit Platz für `alarmReserve` (1) weitere Lesung (Simulation mit dauerndem Fehlalarm: 12 statt 16 Lesungen je 40 s, ~0,19 statt ~0,27 Kern). Strengeres Paar: Bei einer Lesung wegen `Änderung` vergisst die Abstimmung die vorige (`forgetPair`), und eine Lesung in ein Bild, das sich seit der letzten Lesung geändert hat oder nicht stillstand (`moved`), bildet nur ein Paar, wenn sie jeden sicher gelesenen Wert genauso liest (`sureAgree`): Zwei Zwischenstände hochzählender Werte werden so nie grün. Ohne schnelle Aufnahme (Screenshot, auch ein einzelner Rückfall) keine Prüfung: gelesen wird, wenn das Konto es zulässt (`decideSlow`), danach `scanPause` wie bis 0.3.0 (max(300 ms, Ziel − Dauer, CPU / Anteil − Dauer), mindestens 1,5 s); nach Fehlern wie beim Radar. CPU-Grenze per Config `modules.mining.scanLiveCpuShare` (0,1..1, Standard 0,3). Gemessen (Xeon 2,3 GHz, 4 Kerne): Lesung mit Panel ~0,7 s CPU (bis 0.3.0 ~0,8–1,0 s, jetzt mit `hint`), ohne Panel ~0,3 s, Prüfung wenige ms. Radar und Scan lesen nebeneinander (gemessen je 20 s: Radar 2,52 -> 2,54 und 2,38 -> 2,66 Bilder/s, also unverändert; eine gemeinsame Spur, in der nie beides gleichzeitig läuft, kostete das Radar ~17 %). Weil `process.cpuUsage` den ganzen Prozess zählt, verteilt `SharedCpu` die CPU: Ein Radar-Bild, in das eine Scan-Lesung fiel, nimmt für seinen Takt den letzten sauberen CPU-Wert; eine Scan-Lesung zieht die sauberen Radar-Bilder ab, die ganz in ihr liefen (vorher zählte sie sie mit, das Konto war bei laufendem Radar nach zwei Lesungen voll und die dritte wartete ~10 s). Höchstens also 0,3 Kern Scan zusätzlich zum Radar (~0,25), in der Simulation über die 11 echten Steine im Mittel 0,08–0,12 Kern Scan.
    - API: `GET /api/mining/scan/live` (`on`, `status`, `phase`, `appliedAt`, `sample`, `notes`, `diag`, `ms`, `cpuMs`, `method`), `POST /api/mining/scan/live { on: boolean }` (400 bei anderem Inhalt, 501 ohne Bildschirmaufnahme, 409 wenn die Texterkennung aus ist), WebSocket `scan-live` (an alle Geräte, nur bei Änderung). Nur Anzeige: keine Tasten, keine Steuerung.
    - Tests: `test/live-scan.test.mjs` (Paar-Regel, Gelb bleibt gelb, kein Panel, Verbesserungen, Nutzereingaben, Steinwechsel, Takt, Steine-Simulation aus `test/fixtures/hud/witness/stones.json`: 11 Steine x 4 Bilder, alle Reihenfolgen, A -> kein Panel -> B: kein falsch grüner Wert, 0 falsche Wechsel, Wechsel erkannt 1532/1760 ohne bzw. 1212/1760 mit Nutzereingabe; API mit Ersatz-Bildschirm gegen `POST /ocr`), `test/capture.test.mjs` (eingefroren je Bereich).

### Kern (`src/core`)

| Datei | Aufgabe |
|---|---|
| `moduleLoader.ts` | Findet Module, prüft sie, sortiert nach `dependsOn`, startet sie isoliert; `modules.<id>.enabled: false` = Status `disabled`, `setup()` läuft nicht (keine Routen, keine Oberfläche, nicht in der Navigation) |
| `ws.ts` | WebSocket-Router mit Namensräumen pro Modul |
| `events.ts` | Event-Bus und Service-Registry für lose Kopplung zwischen Modulen |
| `config.ts` | `config/default.json`, dann Einstellungen (Controls-Werte des Profils und allgemeine Modul-Schalter aus `data/core/settings.json`, nur Companion), dann `config/local.json`, dann Umgebungsvariablen, dann Overrides; `localModuleSwitches` liest Modul-Schalter aus `local.json`, `localExperimental` den Schalter `experimental.enabled` |
| `settings.ts` | Zentrale Einstellungen mit Profilen LIVE/PTU (Service `core.settings`) und allgemeinen Werten für alle Profile: Modul-Schalter `general.modules.<id>.enabled` für jedes Modul außer `settings` (`SWITCHABLE_MODULES` in `types.ts`, Standard alle an außer `controls` und `dev`; `updateGeneral`, REST `PATCH /api/settings/general` mit `{ "modules": { "<id>": { "enabled": true } } }`, Neustart, wenn sich ein geltender Wert ändert). Je Profil nur Sprachpaket, Controls-Treiber und Telemetrie. Datei `version: 2`; eine Datei mit `version: 1` (bis 0.3.7) wird übernommen: Controls bekommt den Wert, der im aktiven Profil galt (Nutzerwert, sonst damaliger Standard LIVE aus/PTU an), Dev den aus `general.dev.enabled` bzw. je Profil. Dazu `general.experimental.enabled` (Standard aus, optional, deshalb weiter `version: 2`; `PATCH /api/settings/general` mit `{ "experimental": { "enabled": true } }`, kein Neustart). Die Datei speichert nur Nutzerwerte, Standardwerte stehen im Code |
| `experimental.ts` | Registry der experimentellen Funktionen (`EXPERIMENTAL_FEATURES`) und Service `core.experimental`, siehe [Experimentelle Funktionen](#experimentelle-funktionen) |
| `app.ts` | Server, Token-Schutz, statische Dateien; ignoriert `modules.settings.enabled: false` (Einstellungen nie abschaltbar) |
| `runner.ts` | Hält die App und startet sie im selben Prozess neu (`npm start`: Profilwechsel); parallele Neustarts teilen sich einen |

### Stabilität

- Ein Modul, das beim Laden oder Starten fehlschlägt, wird als `failed` markiert. Alle anderen laufen weiter. Seine Routen antworten dann mit 503, und alles, was es vorher angemeldet hat (WebSocket-Handler, Services, Event-Handler), wird zurückgenommen.
- Module haben getrennte Namensräume für REST (`/api/<id>/...`) und WebSocket (`<id>:<name>`). Sie können sich nicht gegenseitig überschreiben.
- WebSocket-Nachrichten sind auf 64 KB begrenzt, kaputtes JSON wird abgefangen.
- Optionaler Zugriffsschutz: `security.token` in `config/local.json` setzen. Dann brauchen `/api` und `/ws` das Token. Die URL mit `?token=...` merkt sich der Browser.

### Config, Umgebungsvariablen, Datenordner

Reihenfolge (spätere gewinnen, `src/core/config.ts`): `config/default.json` → Einstellungen aus `data/core/settings.json` (nur Companion) → lokale Config → Umgebungsvariablen → Overrides von `startApp`. Lokale Config: `config/local.json` im Projekt (`npm start`/`npm run dev`), in der Desktop-App `%APPDATA%\BlackHalo\config\local.json`.

| Schlüssel | Bedeutung |
|---|---|
| `role` | `companion` (Standard) oder `hub` |
| `server.host`, `server.port` | Standard `0.0.0.0`, `3000` (`0` = freier Port, z. B. in Tests) |
| `security.token` | Zugangsschlüssel (Desktop-App: wird beim ersten Start erzeugt) |
| `experimental.enabled` | legt den Schalter „Experimentelle Funktionen“ fest (nur `true`/`false`, sonst Warnung und ignoriert) |
| `modules.<id>.enabled` | legt den Modul-Schalter fest (wie oben; `settings` lässt sich nicht abschalten) |
| `modules.controls.*` | `buttons` (Vorgabe, siehe unten), `driver`, `telemetry.source`/`telemetry.grpc.host`/`telemetry.grpc.port`/`telemetry.uiHz` (1–20, Standard 5), `tapMs`, `comboGapMs`, `focusSettleMs`; `target.process` wird ignoriert |
| `modules.mining.*` | `ocr` (`false` = Texterkennung aus), `ocrEngine`, `blackHaloDir`, `gameProcess`, `signatureIntervalMs`, `signatureFastCapture`, `scanLiveCpuShare` |
| `modules.dev.*` | Startwerte der Dev-Schalter (`saveOcrSamples`, `saveSignatureSamples`, `saveSignatureFrames`, `saveSignatureFramesDense`, `DEV_DEFAULTS`) |

Umgebungsvariablen: `BH_ROLE`, `BH_PORT`, `BH_TOKEN` (überstimmen die Config), `BH_DEBUG` (DEBUG-Zeilen im Log), `BH_USER_DIR` (Nutzerordner der Desktop-App statt `%APPDATA%\BlackHalo`, für Tests).

Datenordner (`data/` bzw. `%APPDATA%\BlackHalo\data\`, je Modul `data/<id>/`):

| Datei/Ordner | Inhalt |
|---|---|
| `core/settings.json` | Profil, Optionen je Profil, Modul-Schalter, Experimentelle Funktionen (`version: 2`) |
| `controls/buttons-live.json`, `buttons-ptu.json` | Buttons je Profil (mit `.bak`) |
| `controls/layouts/<uuid>-<profil>.json` | Anordnung je Gerät und Profil (mit `.bak`) |
| `controls/shapes.json` | Bibliothek eigener Formen (mit `.bak`) |
| `controls/proto/`, `controls/fieldmap.json` | Schema-Dateien des Spiels (legt der Nutzer ab), eigene Fieldmap (optional) |
| `mining/loadouts.json`, `scan.json`, `ocr-engine.json`, `signature-location.json` | Loadouts, aktueller Scan, gewählte Texterkennung, Ort fürs Live-Lesen |
| `mining/ocr-samples/` (`confirmed/`, `witness/`), `signature-samples/`, `signature-frames/`, `signature-frames-dense/` | Dev-Beispiele (nur mit Dev-Modul und Schalter) |
| `dev/settings.json` | Dev-Schalter |

### API-Übersicht

Alle Pfade unter `/api/<modul>` (Token wie oben), WebSocket-Nachrichten `<modul>:<name>`. Details stehen beim jeweiligen Abschnitt.

| Modul | REST | WebSocket |
|---|---|---|
| Kern | `GET /api/modules` (`role`, `version`, `profile`, `experimental`, `modules`) | `core:hello` (beim Verbinden, gleicher Inhalt), `core:experimental`, `core:error` |
| `settings` | `GET /`, `PATCH /profiles/:id` (`languagePack`, `modules.controls.driver`/`telemetry`), `PATCH /general` (`modules`, `experimental`), `POST /active { profile }`; Antwort jeweils mit `restart` | `settings:changed` |
| `controls` | `GET /buttons`, `GET /keys`, `POST /buttons`, `PATCH`/`DELETE /buttons/:id`, `GET /presets`, `POST /presets/:id`, `POST /press/:id`, `GET`/`PUT`/`DELETE /canvas`, `GET /canvas/devices`, `GET`/`POST /shapes`, `PUT`/`PATCH`/`DELETE /shapes/:id`, `GET /telemetry` | an alle: `buttons`, `canvas`, `shapes`, `pressed { id, label }`, `availability` (je Button: Aktion im Spiel verfügbar, `null` = unbekannt), `telemetry`; vom Gerät: `press { id }` (Fehler als `controls:error` nur an dieses Gerät) |
| `mining` | `GET /data`, `GET /signature?value=…&location=…`, `GET`/`PUT /loadouts` (mit `revision`, 409 bei veraltetem Stand), `GET`/`POST /scan` (`{ ops, origin, base }`), `POST /calc`, `POST /ocr[?apply=1]` (Bild als Body), `POST /ocr/capture`, `GET /ocr`, `POST /ocr/engine`, `GET`/`POST /signature/live` (`{ on?, location? }`), `GET`/`POST /scan/live`, `GET`/`POST /overlay` (`{ visible }`) | an alle: `scan`, `loadouts`, `ocr-engine`, `ocr-samples`, `ocr-witness`, `signatures`, `scan-live`, `overlay`; vom Gerät: `scan-watch { on }` |
| `navigation` | `GET /data`, `GET /halo?from=…&to=…`, `GET /suggest?from=…&band=…&limit=…` | – |
| `pairing` | `GET /` (Adressen mit QR-Code) | – |
| `status` | `GET /`, `GET /update`, `POST /update { action: "check" \| "install" }` (501 ohne Desktop-App) | `status:update` |
| `dev` | `GET /`, `POST /settings` (nur bekannte Schalter, `true`/`false`), `POST /clear { store }` | `dev:state` |

Desktop-App intern (Server-Prozess ↔ Hauptprozess, `src/desktop/protocol.ts`): `capture-request`, `restart-request`, `ready`.

## Ein Modul hinzufügen

1. Ordner `src/modules/<id>/` anlegen (Ordnername = ID).
2. `index.ts` mit einem Default-Export:

```ts
import type { BhModule } from '../../core/types.js';

const mod: BhModule = {
  manifest: {
    id: 'meinmodul',
    name: 'Mein Modul',
    version: '0.1.0',
    roles: ['companion'],            // oder ['hub'] oder beides
    nav: { label: 'Mein Modul', icon: 'module', description: 'Kurzbeschreibung' },  // Navigation (Icon-Namen: web/icons.js; optional order: Position, Standard 0; ausgeschaltet steht es nicht in der Navigation)
    ui: true,                        // hat einen Ordner ui/
  },
  setup(ctx) {
    ctx.http.get('/hallo', async () => ({ ok: true }));      // GET /api/meinmodul/hallo
    ctx.ws.on('ping', (_p, client) => client.send('pong'));  // meinmodul:ping -> meinmodul:pong
  },
};
export default mod;
```

3. Optional `ui/index.js` mit `export function mount(root, api) { ... }` (optional eine Aufräum-Funktion zurückgeben). Die API bietet `get(path)`, `post(path, body)`, `put(path, body)`, `patch(path, body)`, `send(name, payload)`, `on(name, handler)` und `meta` (Nummer, Name, Beschreibung für den Seitenkopf). Dazu `experimental(id)` und `onExperimental(fn)` (siehe [Experimentelle Funktionen](#experimentelle-funktionen)), `profile()` (aktives Profil `{ profile, label, dataVersion, ... }` oder `null` im Hub) und `onProfile(fn)` (Aufruf bei jeder Änderung; `profileLabel(p)` aus `/profileHints.js` liefert z. B. „PTU 5.0“). Die Navigation erscheint automatisch.
   Für das Aussehen gibt es gemeinsame Bausteine: `import { el, icon, pageHead, panel, button, chip, notice } from '/ui.js'` und die Klassen in `web/shell.css` (Design „Industrial“: `.panel`, `.btn`, `.field`, `.input`, `.select`, `.seg`, `.note`, `.alert`, `.kv` ...). Keine Emojis, Icons kommen aus `web/icons.js`.
4. Optional Einstellungen unter `modules.<id>` in der Config. Sie kommen als `ctx.config` an.
   Für eigene Dateien gibt es `ctx.dataDir` (`data/<id>/`). Der Ordner existiert schon, wenn `setup()` läuft.
5. `npm run dev`.

**Ein Modul entfernen:** Ordner löschen oder `"enabled": false` unter `modules.<id>` setzen. Soll der Nutzer es unter Einstellungen → Allgemein schalten können, die ID in `SWITCHABLE_MODULES` (`src/core/types.ts`) und Standard und Name in `src/core/settings.ts` (`DEFAULT_SETTINGS.general`, `MODULE_LABELS`) eintragen, die Erklärung in `src/modules/settings/ui/index.js` (`MODULE_TEXTS`). Am Kern ändert sich nichts. `npm run build` leert `dist/` vorher, damit gelöschte Module nicht aus einem alten Build weiterlaufen.

Module sollen sich nicht gegenseitig importieren. Für Zusammenarbeit gibt es `ctx.events` (Ereignisse) und `ctx.services` (bereitgestellte Funktionen, z. B. `dev.settings` von `dev`).

## Experimentelle Funktionen

Neue Funktionen lassen sich in einer normalen Version mitliefern und hinter dem Schalter **Einstellungen → Allgemein → Experimentelle Funktionen** verstecken (Standard aus, für alle Profile, `general.experimental.enabled` in `data/core/settings.json`, festlegbar mit `"experimental": { "enabled": … }` in `local.json`). Ein Schalter für alles, keine Auswahl je Funktion. Wirkt ohne Neustart auf allen Geräten.

1. Eintrag in `EXPERIMENTAL_FEATURES` (`src/core/experimental.ts`): `id` (`"<modul>.<name>"`), `label` (kurz, steht unter „Aktuell:“ in den Einstellungen), `description`. Die Einstellungsseite listet die Einträge von selbst.
2. Server (Modul): `const ex = ctx.services.require<ExperimentalService>(EXPERIMENTAL_SERVICE)` (`core.experimental`). `ex.isOn('controls.shapeEditor')` prüft bei jedem Zugriff (z. B. eine Route antwortet sonst mit 403/404), `ex.onChange(fn)` meldet Änderungen (Abmelden in `stop()`). `ex.enabled()` und `ex.view()` (`{ enabled, enabledSource, features }`) gibt es auch. Im Hub immer aus.
3. Oberfläche: `api.experimental('controls.shapeEditor')` (true/false) und `api.onExperimental(({ enabled, features }) => …)`; wird beim Verlassen der Seite abgemeldet. Die Shell holt den Stand aus `/api/modules` und `core:hello` und hört auf `core:experimental` (`{ enabled, features: [ids] }`, nur bei Änderung des geltenden Werts).
4. Gesperrtes immer auch im Server prüfen, nicht nur in der Oberfläche ausblenden.
5. Wird die Funktion fester Bestandteil oder fällt sie weg: Eintrag entfernen und die Abfragen löschen. Gespeicherte Daten der Funktion müssen das überstehen.

Zurzeit eingetragen: `controls.shapeEditor` (siehe [Eigene Formen](#eigene-formen-shapests-uishapegeometryjs)) und `controls.groups` (siehe [Gruppenrahmen](#gruppenrahmen-uigroupgeometryjs); der Server lehnt dann neue Rahmen und geänderte Titel/Stile in `PUT /canvas` mit 403 ab).

Tests: `test/experimental.test.mjs`.

## Controls: Buttons-Konfiguration für Entwickler

Standard aus, für alle Profile gleich (Schalter unter Einstellungen → Allgemein, `general.modules.controls.enabled`; Treiber und Telemetrie je Profil, Standardwerte in `src/core/settings.ts`, `DEFAULT_SETTINGS`). Reihenfolge: `config/default.json`, dann Einstellungen, dann `local.json`. Ausgeschaltete Module zeigt die Shell nicht. Das Ziel der Tasten ist fest `StarCitizen.exe` (`TARGET_PROCESS` in `src/modules/controls/index.ts`); ein `target.process` aus der Config wird mit einer Warnung im Log ignoriert. Siehe [Anleitung, Tasten anpassen](ANLEITUNG.md#tasten-anpassen). Treiber und Tastennamen: `src/modules/controls/input/`.

### Aufbau des Moduls (`src/modules/controls`)

- `telemetry/`: lesen. `config.ts` (Config prüfen), `model.ts` (Normfelder, Fieldmap-Auswertung, Diff), `source.ts` (Schnittstelle einer Quelle, Status-Automat), `grpc.ts` (Quelle `grpc`; `off` = keine Quelle), `hub.ts` (Zustand, Status, WS `controls:telemetry`), `throttle.ts`, `ships.ts` (Schiff -> Bild).
- `game/`: Verbindung zum Spiel. `client.ts` (gRPC-Client), `schema.ts` (sucht `<dataDir>/proto/**/*.proto`), `loopback.ts` (nur lokale Adressen), `backoff.ts`.
- `input/`: drücken. Treiber `mock`, `windows`, `game-action` (`gameActionDriver.ts`, `actionTransport.ts`), `blocklist.ts` (feste Sperrliste), `sequence.ts`, `keys.ts`.
- `ui/`: Knöpfe und freie Fläche (`index.js`), `canvasLayout.js` (reine Rechenfunktionen der Anordnung, in Node getestet), `telemetryView.js` (Statuszeile, Instrumente), `shipView.js` (Schiffsansicht), `ships/` (Umrisse).
- `buttons.ts`: Buttons je Profil (Speicher, Prüfung, Vorlagen; siehe unten).
- `canvas.ts`: gespeicherte Anordnung je Gerät und Profil (siehe unten).
- `shapes.ts`: Bibliothek eigener Button-Formen, `ui/shapeGeometry.js`: Geometrie dazu (Server und Browser, siehe [Eigene Formen](#eigene-formen-shapests-uishapegeometryjs)).
- `ui/groupGeometry.js`: Modell und Regeln der Gruppenrahmen (Server und Browser, siehe [Gruppenrahmen](#gruppenrahmen-uigroupgeometryjs)).
- `ui/buttonDefs.js`: reine Hilfsfunktionen des Button-Dialogs (Tastenerfassung `keyFromCode`/`comboOf`, `normalizeKeySpec`, Formen), in Node getestet.
- `data/`: `fieldmap.json`, `presets.json` (Vorlagen mit Quellen), `ships/index.json`, `ships/QUELLEN.md`.

Regel: `input/**` importiert nichts aus `telemetry/**` und umgekehrt (Regeltest). Telemetrie löst nie einen Druck aus. `dataDir` von Controls ist `<dataRoot>/controls`. Eine Änderung an `controls.telemetry` braucht einen Neustart.

### Eigene Buttons (`buttons.ts`)

Bedienung: [Anleitung, Buttons anlegen, ändern, löschen](ANLEITUNG.md#buttons-anlegen-ändern-löschen-je-profil). Buttons gelten je Profil für alle Geräte; die Anordnung (Position, ausgeblendet) bleibt je Gerät. Tests: `test/controls-buttons.test.mjs`.

**Speicher** `createButtonStore`: Datei `<dataDir>/buttons-<live|ptu>.json` (`dataDir` = `<dataRoot>/controls`), atomar (`.tmp`, umbenennen), vorheriger lesbarer Stand als `.bak`. Ohne Datei (und ohne lesbare Sicherung) gelten die Config-Buttons (`modules.controls.buttons`, beim Start weiter mit `parseButtons` streng geprüft); geschrieben wird erst bei der ersten Änderung. Profil nur vom Server (`core.settings`), je Profil im Speicher zwischengehalten.

```json
{ "version": 1, "updatedAt": "2026-12-07T17:38:00.000Z",
  "buttons": [ { "id": "landing-gear", "label": "Fahrwerk", "key": "n", "action": "v_toggle_landing_system", "icon": "gear", "state": "vehicle.gear" },
               { "id": "b-k3x9q2mz", "label": "Landeerlaubnis", "key": "lalt+n", "icon": "tower", "shape": "rund" } ] }
```

**Prüfung** (`checkButtonFields`, deutsche Meldungen): erlaubte Felder nur `label`, `key`, `hold`, `icon`, `state`, `action`, `shape` (die ID vergibt der Server: `b-` + 8 Zeichen `a-z0-9`, nie mit `@`/`#`; IDs aus Config/Datei: 1–64 Zeichen ohne Leerraum und ohne die Zeichen aus `BAD_CHARS`, `buttonKey` gilt weiter). `label` wie Überschriften (`checkText` aus `canvas.ts`, 1–40 Zeichen). `key` über `parseCombo` (Tastentabelle des Treibers, gespeichert normalisiert, z. B. `alt+N` → `lalt+n`). `hold` ganze Zahl 10–10000. `icon` muss in `web/icons.js` existieren (`hasIcon`; der Server lädt die Datei per `import()`, sie darf deshalb beim Laden kein DOM anfassen; die Auswahl im Dialog ist `BUTTON_ICONS`). `state` aus `BUTTON_STATE_FIELDS`. `action` `/^[a-z][a-z0-9_]{1,63}$/` und nicht gesperrt (`isBlockedAction`). `shape` aus `BUTTON_SHAPES` = `eckig` (Standard, in der Datei weggelassen), `schraeg`, `rund`, `abgerundet` (ASCII, damit Werte in Datei, CSS und URLs unproblematisch sind) oder `custom:<id>` für eine eigene Form aus `shapes.json` (muss existieren, `hasShape`; Vorlagen nur Standardformen). Höchstens 64 Buttons (`MAX_BUTTONS`, sonst 409). Beim **Laden** fallen ungültige Einträge mit Warnung weg (unbekanntes Symbol: nur das Symbol); aus der Config wird `hold` gerundet und eine zu lange Beschriftung gekürzt.

**API** (Präfix `/api/controls`):

- `GET /buttons`: `{ driver, target, testMode, telemetry, profile, limits: { buttons, label }, shapes, customShapes, stateFields, buttons: [{ id, label, keys, hold?, icon?, state?, action?, shape, available }] }` (`customShapes`: alle eigenen Formen, auch bei ausgeschaltetem Schalter, damit benutzte Formen dargestellt werden).
- `GET /keys`: `{ keys: [Tastennamen], aliases: { alt: "lalt", … } }` (`KEY_NAMES`, `KEY_ALIASES` aus `input/keys.ts`).
- `POST /buttons`: neuer Button (Felder wie oben, Body höchstens 8 KB, 413 sonst), Antwort wie ein Eintrag aus `GET /buttons`. Mit eigener Form (`custom:<id>`) nur bei eingeschaltetem Schalter, sonst 403.
- `PATCH /buttons/:id`: nur die angegebenen Felder; `null` löscht `hold`, `icon`, `state`, `action` bzw. setzt `shape` zurück. 404 bei unbekannter ID. Ändert sich `shape`, prüft der Server die neue Belegung gegen alle gespeicherten Anordnungen des Profils (409 bzw. `?relocate=1`, siehe [Konflikte](#konflikte-und-neu-platzieren)); eine eigene Form wählen nur mit eingeschaltetem Schalter (sonst 403), zurück zu einer Standardform geht immer.
- `DELETE /buttons/:id`: überall löschen (404, wenn unbekannt). Einträge in Anordnungen fallen beim Laden still weg.
- `GET /presets`: `{ presets: [{ id, name, description, source: [Text], buttons }] }`.
- `POST /presets/:id` mit `{ "mode": "add" | "replace" }`: `add` überspringt Buttons, die es schon gibt (`isDuplicate`: gleiche Aktion, oder gleiche Taste, wenn einer keine Aktion hat), `replace` ersetzt alle. Antwort `{ added: [ids], removed: [ids], skipped: [Beschriftungen], buttons }`. 404 unbekannte Vorlage, 400 sonstiger Body.
- Nach jeder Änderung WS `controls:buttons` mit `{ profile, removed }`; die Oberfläche holt dann `GET /buttons` neu (auch während des Bearbeitens: neue Buttons bekommen einen freien Platz, gelöschte verschwinden aus dem Arbeitsstand).

**Drücken:** `POST /press/:id` und WS `controls:press` nehmen nur die ID; Taste, Halten und Aktion kommen aus dem Speicher (`store.get`), Felder im Body werden ignoriert (Test).

**Vorlagen** `data/presets.json` (mit `scripts/copy-assets.mjs` kopiert), geprüft mit `parsePresets` (gleiche Regeln wie oben, Symbol Pflicht, Quelle Pflicht); ein Fehler in der Datei leert nur die Vorlagen-Liste (Log). Tasten = Standardbelegung (Tastatur) aus `defaultProfile.xml` von Star Citizen 4.10.2, gegengeprüft mit 4.7 und einer älteren 4.x; Quellen-Texte unter `sources`. Aktionen mit `activationMode="delayed_press"` (Schwelle 0,25 s) haben `hold: 500`. Weggelassen: Maus-Belegungen, nicht eindeutige Doppelbelegungen (z. B. `ralt+n`, Ziel-Durchschalten), standardmäßig unbelegte Aktionen. Beim Aktualisieren: neue `defaultProfile.xml` (aus `Data.p4k`, `Data/Libs/Config`) mit den Einträgen vergleichen, Quelle und Abrufdatum anpassen.

### Freie Anordnung (`canvas.ts`, `ui/canvasLayout.js`)

Bedienung: [Anleitung, Controls-Seite frei anordnen](ANLEITUNG.md#controls-seite-frei-anordnen-je-gerät). Die Anordnung ändert nur Lage und Aussehen; Tasten und Aktionen kommen ausschließlich aus dem Button-Speicher (`buttons.ts`). Erlaubte IDs liefert `known` als Funktion (Buttons des Profils + Panels), weil sich Buttons zur Laufzeit ändern. Die Grenzen in `canvas.ts` und `ui/canvasLayout.js` müssen zusammenpassen (Tests in `test/controls-canvas.test.mjs`).

**API** (Präfix `/api/controls`, Token wie überall):

- `GET /canvas?device=<uuid>`: Anordnung des Geräts im laufenden Profil; ohne Datei `{ version: 1, cell: 24, name: "", updatedAt: null, items: {}, decor: {}, hidden: [] }`.
- `PUT /canvas?device=<uuid>`: Body `{ version: 1, name?, items, decor?, hidden? }` (höchstens 64 KB), Antwort ist der gespeicherte Stand mit `updatedAt` vom Server. `items: {}` heißt automatische Anordnung der nicht ausgeblendeten Elemente (so speichert „Zurücksetzen“); stehen alle Buttons und Panels in `hidden`, bleibt die Fläche leer („Alles löschen“).
- `DELETE /canvas?device=<uuid>`: löscht Datei und Sicherung im laufenden Profil; 404, wenn es keine gibt.
- `GET /canvas/devices`: `{ devices: [{ device, name, updatedAt, items }] }` aller gespeicherten Anordnungen im laufenden Profil, neueste zuerst; `items` ist die Anzahl der Einträge (Elemente und Gestaltung), sonst nichts. Liest still (keine Warnung je Aufruf) und listet auch Geräte, von denen nur noch die `.bak` da ist (lassen sich so löschen); unlesbare mit `items: 0`.

Fehler kommen als `400 { error }` mit deutscher Meldung (auch kaputtes JSON, `__proto__`, 413 bei zu großem Body). `403 { error }`, wenn ein Gruppenrahmen neu ist oder Titel/Stil ändert, obwohl `controls.groups` aus ist (siehe [Gruppenrahmen](#gruppenrahmen-uigroupgeometryjs)); geprüft wird erst auf 400, dann auf 403.

**Datei** `<dataDir>/layouts/<uuid>-<live|ptu>.json` (`dataDir` = `<dataRoot>/controls`), atomar geschrieben (`.tmp`, umbenennen), vorheriger lesbarer Stand als `.bak`:

```json
{ "version": 1, "cell": 24, "name": "PC links", "updatedAt": "2026-12-07T17:38:00.000Z",
  "items": { "lights": { "x": 0, "y": 2, "w": 8, "h": 6 }, "@log": { "x": 55, "y": 0, "w": 13, "h": 16 } },
  "decor": { "#h-start123": { "x": 0, "y": 0, "w": 12, "h": 2, "text": "Start & Landung" }, "#l-ab12cd34": { "x": 0, "y": 9, "w": 20, "h": 1 },
             "#g-flug0001": { "x": 22, "y": 0, "w": 20, "h": 12, "text": "Flug", "style": "dashed" } },
  "hidden": [] }
```

- Einheiten sind Rasterzellen (24 px), `x + w` und `y + h` höchstens 400. `items`: Buttons unter ihrer ID (beginnt sie mit `@` oder `#`, mit vorangestelltem `@`, `buttonKey`), feste Elemente `@log`, `@telemetry`, `@ship` (die beiden letzten nur mit Telemetrie).
- `decor`: Überschrift `#h-`, Trennlinie `#l-` bzw. Gruppenrahmen `#g-` plus 8 Zeichen `a-z0-9`. Überschrift mit `text` (getrimmt 1 bis 60 Zeichen, reiner Text mit mindestens einem sichtbaren Zeichen; keine Steuerzeichen, Zeilenumbrüche, unsichtbaren Zeichen wie Nullbreite/BOM/Wortverbinder, Schreibrichtungszeichen inkl. U+200E/U+200F/U+061C, einzelnen Surrogate oder mehr als drei Akzente hintereinander; gilt auch für `name`; die Oberfläche setzt ihn nur als Text), Größe 3×1 bis 80×4. Linie ohne `text`, genau 1 Zelle dick und mindestens 2 lang (`w = 1`: senkrecht). Höchstens 100 Überschriften und Linien, dazu höchstens 20 Gruppenrahmen (getrennt gezählt; Felder und Regeln siehe [Gruppenrahmen](#gruppenrahmen-uigroupgeometryjs)).
- `hidden`: auf diesem Gerät ausgeblendete Buttons und Panels (Schlüssel wie in `items`; Panels seit 0.3.9 für „Alles löschen“). Nur bekannte Elemente (ein Telemetrie-Panel nur mit Telemetrie), jedes einmal, nicht zugleich in `items`, höchstens so viele wie Elemente; sonst 400. Beim Laden fallen unbekannte (z. B. überall gelöschte Buttons, Panels bei ausgeschalteter Telemetrie) still weg. `items: {}` mit allen Buttons und Panels in `hidden` ist die leere Arbeitsfläche („Alles löschen“): Die Oberfläche hat dann keine Elemente, `completeLayout([])` bleibt leer (keine Standardanordnung). Unter 0.3.8 fallen Panels in `hidden` weg und erscheinen dort auf dem ersten freien Platz.
- `name`: getrimmt höchstens 40 Zeichen, gleiche Zeichenregeln, leer erlaubt. `updatedAt` setzt nur der Server (im PUT ein unbekanntes Feld).

**Prüfung beim Speichern** (`parseCanvas`): nur bekannte Felder und IDs, ganze Zahlen, Grenzen je Art, keine Überlappung zwischen allen Einträgen (Elemente und Gestaltung; Buttons mit eigener Form nach ihrer Maske, alles andere als Rechteck), sonst 400 (`überlappt "<id>"`) und nichts geschrieben. Reihenfolge: `hidden`, `items`, Überschriften und Linien, Gruppenrahmen zuletzt (jeder gegen alles bisher Platzierte und die vorigen Rahmen). Beim **Laden** fallen ungültige, unbekannte oder überlappende Einträge still weg (ebenfalls nach Masken; die Oberfläche setzt fehlende Elemente mit `completeLayout` neu); ist die Datei unlesbar, gilt `.bak`, sonst die automatische Anordnung. Höchstens 200 Dateien (`MAX_LAYOUT_FILES`); vorhandene Geräte speichern weiter.

**Pfade** entstehen nur aus der geprüften UUID (`isDeviceId`, kleingeschrieben) und der Profil-ID des Servers, nie aus anderen Eingaben. Die Geräteliste liest nur Dateinamen, die genau `<uuid>-<profil>.json` entsprechen.

**Geräte-Kennung:** Browser und Handy erzeugen sie einmal und halten sie im `localStorage` (`bh-device-id`, UUID v4 auch ohne `crypto.randomUUID` per http). Die Desktop-App erzeugt sie einmal in `desktop.json` (`deviceId`, `src/desktop/settings.ts`) und lädt die Oberfläche mit `?token=…&device=…` (`shellUrl`); `web/shell.js` entfernt beide aus der Adresszeile. Die Kennung nimmt es nur im Desktop-Fenster an (User-Agent mit `Electron/`), hält sie dort unter eigenem Schlüssel (`bh-desktop-device-id`, für Neuladen ohne Parameter) und gibt sie als `api.deviceId` an die Module; Browser und Handy ignorieren `?device=`, sonst könnte ein Link ihre eigene Kennung durch die eines anderen Geräts ersetzen. Grund für die feste Kennung: Der `localStorage` hängt am Origin (inkl. Port), ein Portwechsel würde sonst eine neue Kennung erzeugen.

**Oberfläche:** Nur `pressButton` sendet (nur die ID), und nie im Bearbeiten-Modus, während des Speicherns oder solange ein Dialog offen ist (Inhalt der Elemente ist dann zusätzlich `inert`). Die Tastenerfassung im Button-Dialog (`buttonDialog`) hört nur auf `keydown`/`keyup` am Knopf „Taste drücken“, solange er aktiv ist und den Fokus hat, verhindert die Standardaktion (Tab, Esc, Alt) und schreibt nur den Namen ins Feld; `KeyboardEvent.code` → Tastenname (`keyFromCode`), AltGr (Strg links + Alt rechts) zählt als `ralt`. Formen über `data-shape` am Knopf und `clip-path` (`--clip`, `--clip-in`, `--clip-focus` in `shell.css`): `clip-path` schneidet auch die Trefferfläche zu, Überlappung rechnet bei Standardformen weiter mit dem Rechteck. Eigene Formen siehe [Darstellung](#eigene-formen-shapests-uishapegeometryjs). Button-Löschen: „Ausblenden“ ändert nur den Arbeitsstand (`workHidden`, gespeichert mit „Fertig“), „Überall löschen“ ruft sofort `DELETE /buttons/:id`. „Alles löschen“ (`clearAll`, nach Rückfrage) setzt `workHidden` auf alle Buttons und Panels und leert `work` samt aller `decor`-Einträge; `render()` kommt mit leerer Fläche aus, „Anordnen“ bleibt sichtbar, solange Buttons oder Panels geladen sind (`canArrange`), `emptyNote` erklärt das Zurückholen. Werkzeugleiste am gewählten Element (`.cv-deco-tools`): Lage aus der reinen Funktion `toolbarSpot(layout, id, occ, { cols, inner })` (innen oben rechts ab 6 × 2 Zellen bzw. im Beschriftungsfeld einer eigenen Form; sonst außen unten/oben/rechts/links nur auf 4 × 2 freien Zellen nach Masken und höchstens bis zur Fensterbreite bzw. genutzten Breite; sonst kompakt mit 24-px-Werkzeugen innen). `placeTools` setzt sie bei jedem `render()` im Bearbeiten-Modus als `data-tools` (eine CSS-Regel je Modus, `--tb-t`/`--tb-r` für innen), die Brücke für den Mauszeiger gibt es nur außen. So liegt die Leiste nur auf eigener oder freier Fläche und ein Klick trifft nie ein fremdes Element. Ein Zeiger (Finger, Mausknopf), der beim Anordnen oder Speichern aufgesetzt wurde, sendet auch nach dem Ende des Modus nicht; nach seinem Loslassen bleibt `pressButton` noch 600 ms gesperrt (`gestureLocked`, der Klick kommt erst nach `pointerup`). Die Fläche liegt in einem eigenen seitlichen Scrollbereich (`.cv-wrap`), die Seite wird nie breiter als das Fenster; Auto-Scroll scrollt seitlich diesen Bereich, senkrecht die Seite, und jeder Rand ist erst scharf, wenn der Zeiger auf ihn zu bewegt wurde (`SCROLL_ARM`). Touch und Fenster bis 520 px: Ziehen und Größe bleiben in der Fensterbreite (`keepInside`); die großen Touch-Griffe nur am gewählten Element. `fitWidth` skaliert samt Abstand (`GAP` bleibt) und ordnet bei starkem Stauchen neu an (`REFLOW_FACTOR`, `reflow`). Ziehen über Pointer-Events; Touch zieht am Griff sofort, sonst erst nach 400 ms langem Drücken (bis dahin scrollt der Finger, `touch-action` nur an den Griffen `none`). Auto-Scroll per `requestAnimationFrame` am Rand des sichtbaren Bereichs (unter der festen Kopfleiste, über der Tab-Leiste am Handy). Reine Funktionen in `canvasLayout.js`: `autoLayout` (am Handy zwei Buttons je Reihe, `tileFor`), `completeLayout` (gespeichert + fehlende + Gestaltung), `fitWidth` und `pushDown` („An Breite anpassen“), `resizeBy`/`rotateLine` (Linien behalten ihre Richtung), `defaultDeviceName`.

### Gruppenrahmen (`ui/groupGeometry.js`)

Experimentell (`controls.groups`, siehe [Experimentelle Funktionen](#experimentelle-funktionen)). Ein Rahmen mit Titelleiste im Hintergrund; was ganz darin liegt, gehört dazu. Tests: `test/controls-groups.test.mjs`. Ab Controls 0.7.0.

**Eine Quelle der Wahrheit:** `ui/groupGeometry.js` (reines JavaScript, Typen in `groupGeometry.d.ts`) enthält Konstanten, Regeln und Mitgliedschaft; `canvas.ts` und `canvasLayout.js` importieren dieselben Funktionen.

**Modell:** `decor["#g-xxxxxxxx"] = { x, y, w, h, text, style }`. `text`: Titel, Pflicht, Regeln wie bei Überschriften, höchstens 40 Zeichen (`GROUP_TEXT_MAX`). `style`: `solid`, `dashed` oder `hazard` (`GROUP_STYLES`, Pflicht). Keine Farbe, keine weiteren Felder. Größe 6×5 bis 80×100 (`GROUP_LIMITS`), höchstens 20 (`MAX_GROUPS`, getrennt von den 100 Überschriften und Linien). Titelleiste: die oberen 2 Zeilen (`GROUP_TITLE_H`, 48 px), Körper: der Rest (`titleRect`, `bodyRect`).

**Mitgliedschaft** wird nicht gespeichert, sondern aus der Lage abgeleitet: Mitglied ist jedes andere Element (Button, Panel, Überschrift, Linie), dessen Rechteck ganz im Körper liegt (`membersOf`, `groupOf`, `membership`). Die Regeln machen das eindeutig; 0.3.8 kann die Datei unverändert lesen.

**Regeln** (`pairConflict(a, b)`, `a`/`b` = `{ rect, mask, group }`, symmetrisch):

- I1: zwei Nicht-Rahmen teilen keine belegte Zelle (Masken eigener Formen zählen).
- I2: ein Element liegt ganz im Körper eines Rahmens oder schneidet sein Rechteck nicht (Titelleiste und Überstehen damit ausgeschlossen). Eigene Formen zählen hier mit ihrem Rechteck, nicht mit der Maske (eindeutig, nur strenger).
- I3: Rahmen schneiden sich nicht (Berühren erlaubt, keine Verschachtelung). Rahmen in der Fläche, Grenzen wie oben.
- Abstand (`gap`) bei Suchen: das vergrößerte Rechteck wird mit denselben Regeln geprüft, also auch Abstand zum Rahmenrand.

**Zwei Modi:** Regelmodus (`canPlace`, `collisions`, `parseCanvas`, `layoutConflicts`) prüft genau I1, I2, I3. Solid-Modus (`solidConflict`, Option `groupsSolid`): Rahmen belegen ihr ganzes Rechteck. Er gilt für jede automatische Platzierung (`findFree` standardmäßig, `findFreeBlock`, `placeNewButtons`, fehlende Elemente in `completeLayout`, Ausweichen in `relocateLayout`/`resolveOverlaps`/`pushDown`): Die Automatik legt nie etwas in einen Rahmen.

**Server** (`canvas.ts`): Rahmen werden nach allen anderen Einträgen geprüft. Beim Speichern 400 z. B. `Gruppenrahmen "#g-…": "lights" ragt in den Rahmen …` oder `überlappt Gruppenrahmen "#g-…"`; beim Laden fällt nur der Rahmen weg, sein Inhalt bleibt. `relocateLayout` (Neu-Platzieren nach Formänderung) arbeitet in zwei Stufen: erst je Rahmen dessen Mitglieder unter sich (`fixed` bleibt, sonst Lesereihenfolge; ohne Platz sucht `findSpot` im Körper, `x0`/`y0`/`maxY`), Mitglieder ohne Platz im Körper wandern auf die oberste Ebene; dann die oberste Ebene mit Rahmen samt Inhalt als Block (Solid-Modus). `apply()` prüft danach streng. **Schalter:** `put(device, raw, { groupEdits })`; mit `groupEdits: false` (`controls.groups` aus) muss jeder Rahmen im Body schon gespeichert sein, mit gleichem `text` und `style` (sonst `CanvasError` mit `status` 403). Verschieben, Größe ändern und Löschen gehen immer, damit eine Anordnung nie festsitzt; `planChange.apply` ändert Titel und Stil nie und läuft ohne diese Prüfung.

**Oberfläche** (`canvasLayout.js`): Rahmen und Inhalt sind ein Block.
- `completeLayout(…)` → `{ layout, texts, groups }` (`groups`: Map id → `{ text, style }`), gleiche Reihenfolge wie der Server (Test: Server nachsichtig = Oberfläche); `autoLayout` erzeugt nie Rahmen. Ist kein Element gespeichert (`items` leer, z. B. nach „Alles löschen“ und danach nur Überschriften oder Rahmen angelegt), aber `decor` vorhanden, kommt die automatische Anordnung der Elemente als geschlossener Block so weit nach unten, bis sie mit `GAP` Abstand frei liegt (spätestens unter allen Gestaltungselementen, nie in einen Rahmen); so fallen Überschriften und Rahmen nie weg.
- `pushDown(layout, cols, gap, occ, members?)`: nur die oberste Ebene (Rahmen als Rechteck); verschiebt sich ein Rahmen, wandert sein Inhalt mit.
- `fitWidth`: Rahmen skalieren wie andere Elemente, ihr Inhalt wird in Körper-Koordinaten an die neue Breite angepasst (bei gleicher Breite unverändert), die Höhe wächst mit. `reflow` (starkes Stauchen): Rahmen so breit wie die Fläche, Inhalt darin neu angeordnet, Rahmen als Block auf den ersten freien Platz. Würde ein Rahmen größer als 80×100, wird er aufgelöst (Inhalt bleibt als freie Elemente).
- `resolveOverlaps`: zwei Stufen wie `relocateLayout` (Test: gleiche Ergebnisse).
- `moveGroupBy(layout, gid, dx, dy)`, `canMoveGroup(layout, gid, rect)`: Verschieben mit Inhalt; erlaubt nur, wenn das neue Rechteck in der Fläche liegt und weder ein Nicht-Mitglied noch einen anderen Rahmen schneidet (strenger als I2, ein Rahmen schluckt beim Verschieben nichts). Größe ändern prüft `canPlace` im Regelmodus (Inhalt abschneiden geht nicht, Vergrößern über ein Element nimmt es auf).
- `collapseView(layout, collapsed)` → `{ view, hiddenIds }`: Ansicht mit eingeklappten Rahmen (nur Titelleiste, Inhalt verborgen). Darunterliegendes rückt nur nach oben, wenn kein anderes sichtbares Element die frei werdenden Zeilen irgendwo über die ganze Breite schneidet; dann ist garantiert nichts überlappend (Beweis im Code, Zufallstest).
- `toolbarSpot`: Von Rahmen zählt nur die Titelleiste; ein Rahmen selbst bekommt seine Leiste innen in der Titelleiste.
- `keyStep(layout, id, kind, dx, dy, resize, occ)`: Pfeiltasten (mit Umschalt: Größe). Ist ein Schritt nur wegen der Rahmenregel ungültig (Element halb im Rahmen), geht es in derselben Richtung bis zur ersten gültigen Lage weiter (ganz hinein unter die Titelleiste oder ganz hinaus); ein wachsender Rahmen wächst, bis angeschnittene Elemente ganz im Körper liegen. Nie über ein gewöhnliches Element oder einen anderen Rahmen hinweg; Schrumpfen springt nie. Rahmen verschieben weiter mit `canMoveGroup`.
- `groupGrips(layout, gid, occ, { cols })` → `{ s, e, se }` je `'out' | 'in' | 'thin'`: Lage der großen Größen-Griffe am Finger (eine Zelle außen nur auf freien Zellen, sonst innen auf freiem Rand, sonst schmaler Streifen innen), von `placeTools` als `data-grip-*` gesetzt.

**Bedienung** (`ui/index.js`, `web/shell.css`):
- Knoten `.cv-item.cv-group` (`makeGroupNode`): `.cv-group-frame` (Rand, Stil über `data-style`), Titelleiste als `<button class="cv-group-title">` (48 px, `aria-expanded`, `aria-label` „Gruppe „X“ einklappen/ausklappen“), Werkzeuge `edit-group` (Stift) und `delete`. z-Ordnung: Rahmen `z-index: 0`, alle anderen `.cv-item` 1. Der Rahmen hat `pointer-events: none`; Zeiger fangen nur Titelleiste, Griff, Größen-Griffe und Werkzeuge (beim Anordnen die Schutzschicht `::after` nur über der Titelleiste). Am Finger liegen die großen Größen-Griffe nach `groupGrips` außen nur auf freien Zellen, sonst innen auf freiem Rand (sie fangen nie die Berührung eines Nachbarn ab). Beim Anordnen reserviert die Titelleiste rechts nur Platz für die Werkzeuge, solange sie zu sehen sind (`:hover`/`:focus-within`); der volle Titel steht im `title` der Titelleiste. Die Titelleiste ist kein `.key` und geht nie über `pressButton`.
- Anordnen: `work`/`workGroups` kommen aus dem vollen Layout (`shown`), nie aus der eingeklappten Ansicht; der Titel-Knopf ist `inert`. Ziehen am Rahmen (ohne Kante) trägt die Mitglieder mit (`drag.carry`, `membersOf`, Klasse `is-carried`, Prüfung `canMoveGroup`, Übernahme `moveGroupBy`); Größe und alle anderen Elemente prüfen `canPlace`. `failText` nennt den Grund (Rahmen halb geschnitten, Inhalt abgeschnitten, belegt). Neuer Rahmen: `defaultSize('group')` auf einer leeren Stelle (`findFree` im Solid-Modus mit Rahmen-ID, erst mit `GAP`, dann ohne).
- Normalmodus: `render()` rechnet bei jedem Aufruf `collapseView(layout, collapsed)`; verborgene Mitglieder bekommen `hidden`, Lage, Lesereihenfolge und Flächengröße folgen der Ansicht. Lag der Fokus auf eingeklapptem Inhalt, geht er an die Titelleiste. `collapsed` liegt in `localStorage` unter `bh-cv-collapsed-<profil>` (JSON-Array; jeder Zugriff in try/catch, ohne Speicher nur für die Sitzung) und wird nach jedem Laden der Anordnung um IDs ohne Rahmen bereinigt (`pruneCollapsed`).
- Schalter (`onGroupSwitch`, über `api.onExperimental`): blendet Menüpunkt und Stift (`.cv-groups-locked`) aus bzw. ein. Beim Ausschalten während des Anordnens: offenen Rahmen-Dialog schließen, Rahmen ohne gespeicherten Eintrag aus `work` entfernen (Inhalt bleibt), Titel/Stil auf `saved` zurück, Meldung. So wird „Fertig“ nie mit 403 abgelehnt.

**Abwärts:** 0.3.8 lässt `#g-` beim Laden weg (alte Regex); der Inhalt bleibt, wo er ist. Speichert man dort, sind die Rahmen weg.

### Eigene Formen (`shapes.ts`, `ui/shapeGeometry.js`)

Experimentell (`controls.shapeEditor`, siehe [Experimentelle Funktionen](#experimentelle-funktionen)). Eine Bibliothek für beide Profile; ein Button benutzt eine Form mit `shape: "custom:<id>"`. Tests: `test/controls-shapes.test.mjs`.

**Eine Quelle der Wahrheit:** `ui/shapeGeometry.js` ist reines JavaScript ohne DOM und läuft im Browser und auf dem Server (Typen in `shapeGeometry.d.ts`). Gerechnet wird nur mit `+ - * /` und `Math.sqrt` (Bögen über den rationalen Parameter `u = tan(ψ/2)`, `ARC_SEGMENTS` Stücke), damit Server, Desktop und Handy bitgenau dieselbe Maske bekommen. Nie eine zweite Implementierung in TS oder CSS anlegen.

**Modell** (Zellen des Entwurfsrahmens, y nach unten):

```json
{ "id": "s-k3x9q2mz", "name": "Haus", "w": 14, "h": 10,
  "points": [ { "x": 0, "y": 2 }, { "x": 6, "y": 0 }, { "x": 11, "y": 1, "bulge": 3 }, { "x": 11, "y": 10 }, { "x": 4, "y": 10 }, { "x": 4, "y": 6 }, { "x": 0, "y": 6 } ],
  "label": { "x": 5, "y": 3, "w": 5, "h": 3 } }
```

- `points`: 3 bis 32 Eckpunkte auf ganzen Zellen (Betrag höchstens 64), Umlaufrichtung egal. Der Umriss muss einfach sein (Kanten und Bögen kreuzen oder berühren sich nicht).
- `bulge` an Punkt i: Kante zu Punkt i+1 ist ein Kreisbogen; Wert = Pfeilhöhe in Zellen, Vielfaches von 0,25 (`BULGE_STEP`), positiv nach außen, negativ nach innen (bezogen auf das Polygon der Sehnen), höchstens ein Halbkreis.
- Normalisiert: Der Server verschiebt um ganze Zellen auf `0,0` und setzt `w`/`h` auf den engsten Rahmen (aufgerundet, Bögen eingeschlossen). Rahmen 2 bis 32 Zellen je Seite, Fläche mindestens 2 Zellen² und 20 % des Rahmens.
- `label` (optional): Beschriftungsfeld in ganzen Zellen des Rahmens, ganz in der Form. Ohne: größtes Rechteck aus vollen Zellen (bei gleicher Fläche: größere kürzere Seite, dann weiter oben, dann weiter links), sonst das ganze Rechteck.
- Name: 1 bis 40 Zeichen (Regeln wie Überschriften), eindeutig ohne Groß-/Kleinschreibung. Höchstens 50 Formen (`MAX_SHAPES`).

**Belegung (Maske):** Ein Button mit eigener Form und W × H Zellen belegt die Zellen von `shapeMask(shape, W, H)` (die Form wird auf das Rechteck gestreckt). Eine Zelle ist belegt, wenn eine Kante des Umrisses durch ihr Inneres läuft (um `EDGE_EPS` verkleinert) oder sie ganz in der Form liegt. Bögen und Schrägen belegen damit ihre ganzen Zellen, eine Kante genau auf der Rasterlinie nicht die Nachbarzelle. Invariante (getestet): Fläche, Rand, Fokusring und Klickfläche liegen nur in belegten Zellen, das Beschriftungsfeld nur in vollen Zellen. Zwei Elemente teilen sich nie eine Zelle (`occupiedOverlap(a, maskA, b, maskB)`; `null` = ganzes Rechteck, für alle Standardformen, Panels und Gestaltung). Abstand beim Platz-Suchen über `growMask(mask, w, h, gap)`. Ohne eigene Formen ist jede Anordnung genau wie bisher (Prüfsumme gegen 0.3.8 im Test).

**Belegungsfunktion** `Occupancy = (id, w, h) => Uint8Array | null` (Schlüssel wie in `items`): Server `occupancyOf(buttons, shapeOf)` in `index.ts`, Oberfläche `occ` in `ui/index.js`. Sie geht in `parseCanvas` (`{ occ }`), `layoutConflicts`, `relocateLayout` (`canvas.ts`) und in alle Rechenfunktionen von `canvasLayout.js` (`collisions(…, { occ, self, gap })`, `canPlace`, `findFree`, `findFreeBlock`, `completeLayout`, `autoLayout`, `placeNewButtons`, `pushDown`, `reflow`, `fitWidth`, `resolveOverlaps`), jeweils als letzter, optionaler Parameter.

**Speicher** `createShapeStore`: `<dataDir>/shapes.json` `{ version: 1, updatedAt, shapes: [...] }`, atomar mit `.bak`; beim Laden fallen ungültige Einträge mit Warnung weg (kaputte Datei → Sicherung → leer). `prepareCreate(raw)` / `prepareUpdate(id, raw, { partial })` prüfen (`checkShapeGeometry` plus Name), `save(shape)` schreibt. Erlaubte Felder im Body: `name`, `points`, `label` (`null` löscht `label`).

**API** (Präfix `/api/controls`; alles außer `GET` nur mit eingeschaltetem Schalter, sonst `403 { error }`):

- `GET /shapes`: `{ experimental, limits: { shapes, name, frameMin, frameMax, pointsMin, pointsMax, bulgeStep }, shapes: [{ ...Form, usedBy: [{ profile, id, label }] }] }`.
- `POST /shapes`: `{ name, points, label? }`, Body höchstens 16 KB; Antwort die gespeicherte (normalisierte) Form. 400 Geometrie/Name (deutsche Meldung), 409 Name doppelt oder 50 erreicht.
- `PUT /shapes/:id` (Name und Geometrie ganz) und `PATCH /shapes/:id` (nur angegebene Felder). Ändert sich die Geometrie einer benutzten Form, prüft der Server alle gespeicherten Anordnungen beider Profile (409 / `?relocate=1` wie unten). 404 unbekannt.
- `DELETE /shapes/:id`: 404 unbekannt, 409 `{ error, buttons: [{ profile, id, label }] }` solange ein Button sie benutzt (erst andere Form geben).
- WS: `controls:shapes` `{ ids }` nach jeder Änderung (Oberfläche lädt `GET /buttons` neu), `controls:canvas` `{ profile, devices }` nachdem Anordnungen neu platziert wurden (betroffene Geräte laden ihre Anordnung neu, außerhalb des Bearbeitens).

#### Konflikte und Neu-Platzieren

Eine neue oder geänderte Form kann in gespeicherten Anordnungen (aller Geräte, beide Profile bei geänderter Form) Zellen anderer Elemente überdecken. Ablauf (`canvas.planChange(profile, occ, fixed)` → `{ conflicts, apply() }`):

1. Ohne `?relocate=1`: `409 { error, relocate: "relocate=1", conflicts: [{ profile, device, name, pairs: [[a, b]], moved: [ids], unplaced: [ids], names: { id: "„Beschriftung“" } }] }`, nichts geschrieben. Die Oberfläche fragt „Form überdeckt andere Elemente“ → „Betroffene Elemente neu platzieren“ und schickt dieselbe Anfrage mit `?relocate=1`.
2. Mit `?relocate=1` (`relocateLayout`, deterministisch): Die Buttons mit der Form bleiben (`fixed`), die anderen Elemente bleiben, wo sie nicht überlappen; die betroffenen werden in Lesereihenfolge neu gesetzt: freier Platz ab ihrer alten Zeile mit 1 Zelle Abstand, sonst von oben, sonst ohne Abstand. Erst werden die Anordnungen geschrieben, dann Button bzw. Form, danach WS.
3. Kein freier Platz (nur bei extrem dichten, ineinander verschachtelten Anordnungen): `relocateLayout` meldet die Elemente in `unplaced`, der Konflikt trägt `unplaced: [ids]`. Dann gibt es mit und ohne `?relocate=1` dieselbe 409, aber **ohne** `relocate` (die Oberfläche bietet Neu-Platzieren nur an, wenn `relocate` gesetzt ist); die Meldung nennt Beschriftung und Gerät. Nichts wird geschrieben, `apply()` wirft in diesem Fall `CanvasError`.

**Sicherheitsnetz beim Laden:** Der Server lässt überlappende Einträge (alte Datei, Handarbeit, gelöschte Form) still weg, die Oberfläche setzt sie mit `completeLayout` neu; beim Bearbeiten löst `resolveOverlaps` nach jedem Neuladen der Buttons Überlappungen auf. Eine fehlende Form wird als Rechteck dargestellt und belegt das ganze Rechteck.

**Darstellung** (`ui/index.js`, `web/shell.css`): `.key[data-shape="custom"]` mit SVG (`.key-shape-fill`, Rand `.key-shape-edge` mit `vector-effect: non-scaling-stroke`, 1 px sichtbar innen, Fokusring 3 px innen), Pfad aus `svgPathOf`. `.cv-item.is-custom` hat `--shape-clip` (`clipPathOf`, Prozent-Polygon) als `clip-path` auf Knopf und Bearbeiten-Hinterlegung, das Element selbst `pointer-events: none`, damit ein Klick in der Aussparung beim Nachbarn landet. Beschriftung, Griff, Größen-Griff und Größenanzeige liegen im Beschriftungsfeld (`--lb-x`, `--lb-y`, `--lb-w`, `--lb-h` in Zellen, aus `labelBox`). Der Knopf ist dafür selbst `container-type: size`: Die Größenstufen (`@container`) richten sich nach seiner Inhaltsbox (= Beschriftungsfeld minus 8 px), nicht nach dem ganzen Rechteck; unter 60 px Höhe fällt das Symbol weg und die Beschriftung nimmt die ganze Höhe, unter 44 px wird sie kleiner (2 Zeilen). Die Beschriftung bleibt immer sichtbar. Senden weiter nur über `pressButton`.

**Formen-Editor** (`ui/shapeEditor.js` rein, `ui/shapeEditorView.js` DOM; Tests `test/controls-shape-editor.test.mjs`):

- `shapeEditor.js` ohne DOM: Entwurf `{ w, h, points, label }` in Zellen des Rahmens, jede Funktion gibt einen neuen Entwurf zurück (unverändert = dasselbe Objekt). `movePoint`/`nudgePoint` (rasten ein, begrenzen angrenzende Wölbungen), `insertPoint` (Kante wird gerade), `deletePoint` (Kante davor wird gerade, mindestens `POINTS_MIN`), `setBulge`/`toggleArc`/`bulgeAt`/`bulgeLimit` (Raster `BULGE_STEP`, höchstens Halbkreis, außen nach dem Umlaufsinn wie in `shapeGeometry.js`; **Invariante:** Punkte und Bögen liegen immer im Rahmen, angezeigter Rahmen = Zeichenfläche. `setBulge` begrenzt auf den Rahmen und macht dabei nie einen Bogen zur Linie; `toggleArc` vergrößert an einer Rahmenkante den Rahmen um den Bogen (links/oben rückt der Entwurf nach), beim größten Rahmen wölbt es nach innen; nach Punkt-Änderungen begrenzt `fitBulges` alle Bögen, weil ein gekippter Umlaufsinn „außen“ wechselt), `edgeFrame`/`edgeHandle` (Griff am Scheitel), `setFrame`/`minFrame`/`fitFrame`, `setLabel`, `templateState` (Vorlagen füllen den Rahmen, Bögen abgerundet aufs Raster, damit nichts hinausragt), `evaluate` (= `checkShapeGeometry` plus Lage im Entwurf, Maske, Beschriftungsfeld), `toPayload` (`label: null` entfernt ein eigenes Feld), `copyName`, Verlauf (`createHistory`, `historyPush`, `historyUndo`, `historyRedo`, `HISTORY_MAX`), `editorKey` (Tasten → Aktion) und `maskOutline` (Umriss belegter Zellen als SVG-Pfad, auch für das gewählte Element auf der Arbeitsfläche, `.cv-mask`). Keine eigene Geometrie: Prüfung, Maske und Beschriftungsfeld nur aus `shapeGeometry.js`.
- `openShapeEditor({ host, api, shape, usedBy })` → `{ done, close() }`: eigenes modales `<dialog class="cv-dialog se-dialog">` (bis 1180 px breit, bis 620 px Fensterbreite ganzer Bildschirm). Zeichenfläche = SVG plus Griff-Ebene aus `<button>`s (`.se-h`, `data-kind` `pt`/`mid`/`lbl`/`lbl-se`, 44 px bei `pointer: coarse`); Griffe werden nie im DOM umsortiert (Reihenfolge über `z-index`), sonst springen Fokus und Auswahl. Ziehen über Pointer-Events mit Capture an der Fläche; ein Zug ist ein Schritt im Verlauf (Abschluss bei `pointerup`). Doppelklick auf einen Kantengriff wird selbst erkannt (`DOUBLE_TAP_MS`), weil Pointer-Capture `dblclick` auf die Fläche umlenkt. Der Dialog ist oben verankert (die Zeichenfläche springt nicht, wenn sich seine Höhe ändert), die Fußleiste mit Speichern/Abbrechen ist `sticky`, die SVG-Ebene hat `pointer-events: none` und `overflow: hidden` (nur die Griffe nehmen Zeiger an). Hinweise (`flash`: Rahmen nicht übernommen, Bogen am Rahmen, Kante zu kurz) stehen 4 s in der Statuszeile, auch wenn dazwischen neu gezeichnet wird. Speichern `POST /shapes` bzw. `PUT /shapes/:id`; 409 mit `relocate` → Rückfrage in einer Leiste im Editor (kein zweiter Dialog) → dieselbe Anfrage mit `?relocate=1`.
- Tasten: Der Editor stoppt `keydown`/`keyup` (`stopPropagation`), nichts erreicht die Arbeitsfläche. Esc (auch `cancel` des Dialogs) bricht einen Zug ab (`cancelDrag`: Zwischenstand verworfen, nichts im Verlauf) bzw. fragt bei Änderungen „verwerfen?“. In Eingabefeldern gelten die Editor-Tasten nicht (dort Rückgängig des Felds); Strg+Z/Y sonst überall im Editor, Entf und Pfeile nur auf der Zeichenfläche.
- Senden: `pressButton` sendet nicht, solange `activeEditor` gesetzt oder irgendein `<dialog open>` da ist.
- Einbindung in `ui/index.js`: „Formen verwalten …“ im Menü „Element hinzufügen“ (`openShapeLibrary`, Liste über `openDialog`), im Button-Dialog „Eigene Form …“ mit Bibliothek und „Neue Form …“ (`buildShapes`, `newShapeFromDialog`). `onShapeSwitch` (an `api.onExperimental` und beim Start) blendet die Einträge ohne Neuladen ein und aus. **Entscheidung:** Wird der Schalter ausgeschaltet, während der Editor offen ist, schließt er sich mit Hinweis und verwirft ungespeicherte Änderungen (Speichern ginge ohnehin nicht mehr, der Server antwortet 403); die Bibliothek schließt sich, der Button-Dialog zeigt nur noch die aktuelle eigene Form (`shapeWatchers`). Vorhandene Formen bleiben dargestellt und bedienbar.
- Arbeitsfläche: Ändert sich die Geometrie einer benutzten Form (WS `controls:shapes`), gelten deren Buttons in `resolveOverlaps` als fest, andere weichen aus.

### Fieldmap aktualisieren

`data/fieldmap.json` ordnet die Normfelder (`vehicle.gear`, `vehicle.speed` ...; Liste `STATE_FIELDS` in `telemetry/model.ts`) Pfaden im Telemetrie-Frame zu: `fields.<Normfeld>` mit `type` (`string`, `number`, `bool`, `enum`, `annunciators`), `paths` (Pfade im Frame, der erste vorhandene gilt), bei `enum` `values` (Name oder Zahl -> Normwert) und optional `implicit` (Wert, wenn nur das Elternobjekt fehlt, proto3-Standard). Eine eigene Datei `<dataDir>/fieldmap.json` überstimmt die mitgelieferte (ganz, nicht feldweise); ist sie unlesbar oder leer, gilt die mitgelieferte. Die Datei wird beim Start gelesen. Pfade stammen aus öffentlicher Community-Doku und sind im PTU nicht geprüft.

### Schiffsbilder

`data/ships/index.json`: `outlines` (Größenklasse -> Umriss) und `ships` (Klassenname -> `size`, `image`). Neues Bild: Datei nach `ui/ships/` legen, im Eintrag `image` (Pfad relativ zu `ui/ships`) sowie `source` und `license` setzen, dasselbe in `data/ships/QUELLEN.md` eintragen. Keine Codeänderung nötig. Fan-Kit-Bilder erst nach geklärter Vereinbarung.

### Telemetrie ohne Spiel testen

- Eine Test-Quelle im Produkt gibt es nicht mehr (`source` nur `off` oder `grpc`; die frühere Quelle `mock`, Anzeige „Test“, ist entfernt, `"mock"` in `local.json` lässt Controls beim Start scheitern, in `settings.json` fällt es auf den Standard zurück).
- Testflug `test/helpers/mockFlight.mjs`: `mockFrame(t)` erzeugt Rohframes eines 60-s-Flugs wie die gRPC-Quelle (zu Fuß, Start, Quantum-Sprung, Landung) für Fieldmap-Tests, `gameFlight(i)` Frames für das Testspiel (nur Felder der Test-Proto).
- Testspiel `test/helpers/fakeGame.mjs` (`startFakeGame`, `copyProto`): lokaler gRPC-Server nur auf Loopback, mit eigener Test-Proto unter `test/fixtures/telemetry/proto/`. Keine Community-Dateien im Repo. Frames, Verzögerung, Aktionsliste und Antwort auf `TriggerGameAction` sind einstellbar.
- `test/helpers/tmpApp.mjs` (`tmpPaths()`): eigener `dataRoot` und eigene `localConfigPath` je Test. Jeder `startApp`-Test muss das nutzen, sonst landen Daten im echten Nutzerordner.
- Jede neue Testdatei einzeln ins `test`-Skript in `package.json` eintragen.

### Quellen der Recherche

Öffentliche Community-Doku zur Spiel-Telemetrie (u. a. greenygh0st/sc-telemetry) für Dienstname `sc.game.telemetry.v1.GameTelemetryService` und Feldpfade; Details und Entscheidungen in `docs/superpowers/specs/2026-12-02-einstellungen-telemetrie-design.md`. Nichts davon ist im PTU geprüft.
