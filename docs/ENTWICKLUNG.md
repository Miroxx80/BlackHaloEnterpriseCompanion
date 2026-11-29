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
- OCR messen: `npm run build`, dann `node scripts/ocr-eval.mjs <Ordner ocr-samples\confirmed>` (Trefferquote, unnötiges Gelb, falsche Werte ohne Markierung). Die Beispiele entstehen über „Alles geprüft“ im Mining-Rechner, aber nur, wenn im Menü Dev „OCR-Scans als Bild speichern“ an ist (Standard aus). Startwert ändern: `modules.dev.saveOcrSamples` in `config\local.json`.
- Vergleichsbilder messen: `npm run build`, dann `node scripts/ocr-witness-eval.mjs` (11 echte Steine mit je 4 Bildern aus `test/fixtures/hud/witness/stones.json`: gelb vorher/nachher und falsch bestätigte Felder für 1 + 2 Bilder wie in der App, 1 + 3, alle Paare und Vergleichsbilder von einem anderen Stein). Regel: `src/modules/mining/ocr/witness.ts`. Mit Dev-Schalter „OCR-Scans als Bild speichern“ werden auch die Vergleichsbilder als eigene Beispiele gespeichert, in `ocr-samples\witness` mit eigener Rotation (letzte 120; im Ergebnis `witnessOf`: Kennung des primären Bilds).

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

**Updates im Tool** (`src/desktop/updater.ts`, electron-updater): Beim Start sieht die installierte App einmal auf GitHub nach und meldet eine neue Version (Windows-Benachrichtigung, Hinweis in der Seitenleiste). Herunterladen und Installieren erst auf Knopfdruck: Seite „Status“ (auch vom Handy) oder Tray-Menü. Danach installiert sich die neue Version still und startet neu. In der Entwicklungsversion (`npm run desktop`) gibt es keine Updates.

## Spieldaten aktualisieren

Die Module bringen ihre Daten als `src/modules/<id>/data/dataset.json` mit. Erzeugt werden sie aus [scunpacked-data](https://github.com/StarCitizenWiki/scunpacked-data), optional mit einem Commit als Argument:

- `node scripts/mining-data.mjs`: Mining (Laser, Module, Gadgets, Erze, Signaturen).
- `node scripts/navigation-data.mjs`: Sprunghilfen (Orte in Stanton, Sternradius, Bänder des Aaron Halo). Das Skript prüft Namen, Quantum-Ziele und die Referenzroute ARC L1 -> CRU L4 gegen die Cornerstone-Karte und bricht bei Abweichungen ab. Die Monde von microTech liegen in scunpacked gespiegelt, das Skript korrigiert das.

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
- Die Desktop-App läuft immer mit Zugangsschlüssel. Fehlt einer, wird er beim ersten Start erzeugt.
- Bildschirmaufnahme, zwei Wege (nur Bildschirm lesen, nie ins Spiel eingreifen):
  - **Screenshot** (`ocrCapture.ts`, Hauptprozess, `desktopCapturer`): ganzer Hauptbildschirm auf 1920x1080. Für „Am PC einlesen“ (Scan-Panel, Vergleichsbilder). Der Server fragt per Nachricht (`capture-request`). Kostet unter Windows ~0,7 s je Bild.
  - **Schnelle Bereichsaufnahme** (`regionCapture.ts`, `nativeCapture.ts`, `regionMath.ts`, im Server-Prozess): nur der Ausschnitt, unter Windows per GDI (BitBlt), unter Linux per X11, wenige ms. Für das Live-Lesen der Radar-Signaturen (`captureRegion`, RGB ohne PNG). Bei 1920x1080 pixelgleich zum Screenshot. Bei anderen Auflösungen bildet `regionMath.ts` (`referenceFrame`) genau die Geometrie des alten Wegs nach: Chromiums Vorschaubild behält das Seitenverhältnis; ist es 1920 breit (16:9 und breiter, z. B. 3440x1440 -> 1920x804), schneidet der alte Weg ungestreckt daraus aus, sonst (16:10, 4:3) streckt er auf 1920x1080. Ultrawide wird also gleichmäßig skaliert, bei 32:9 ist das Band unten abgeschnitten (310 statt 352 Zeilen). Unter Xvfb gemessen: mittlere Abweichung zum Screenshot 1–1,8 Kanalwerte (Rundung der Flächenmittelung), bei 1920x1080 0. Öffnet beim ersten Bild, schließt nach 30 s ohne Anfrage. Fehler oder mehrmals schwarzes Bild: diese Anfrage per Screenshot, 60 s lang ausgesetzt, Meldung einmal im Log (`[Bildschirmaufnahme] …`). Eingefrorene Aufnahme: 3 s lang bitgleiche Bilder -> einmal mit einem Screenshot vergleichen; anders -> „Bild eingefroren“, ausgesetzt wie bei einem Fehler; gleich (Spiel steht wirklich still) -> weiter schnell, nächster Vergleich nach doppelter Zeit (bis 60 s). Unter Linux (X11) eigener Fehler-Handler (Xlib beendet sonst den Prozess bei BadMatch), Größe per `XGetGeometry` bei jeder Aufnahme; mehrere Monitore: X11 liest das ganze Wurzelfenster, der alte Weg nur den Hauptbildschirm. Der Video-Stream von Chromium (`getUserMedia`/`getDisplayMedia`) wurde gemessen und verworfen: Er liefert I420 (Farbe je 2x2 Pixel), damit fiel die Signatur-Erkennung am Prüfsatz von 19 auf 4 gelesene Schilder.
  - Takt des Live-Lesens: `src/modules/mining/livePacing.ts` (Ziel 250 ms je Bild, höchstens ein Viertel CPU-Kern, gemessen mit `process.cpuUsage`; nach Fehlern 0,6 s, bei weiteren doppelt so lang bis 5 s). Bitgleiches Bild wie zuvor (`core/frameHash.ts`): nicht neu gelesen, zählt im Tracker nicht zur Bestätigung. Tracker (`ocr/signatures.ts`, `SignatureTracker`, `DEFAULT_TRACKER`, Mehrbild-Prinzip seit 2026-11-29): `readSignatures` liefert Lesungen mit Stufe (`tier`: `strong` = die frühere Lesung, `firm`, `weak`), dazu Widerspruchs-Kandidaten (`options.hints`) und je Lesung den Hintergrund ums Schild (`look`, `signatureLook`/`lookDiff`: Rand von einer Pinhöhe um die Platte, am Pin ausgerichtet, ohne dünne helle HUD-Striche wie das Kursband). Das Live-Lesen geht über `liveFrame` (lesen, Kandidaten und Wiederholung an den Tracker; ein bitgleiches Bild ist auch mit Dev-Schaltern eine Wiederholung). Sofort angezeigt wird nur `strong` + `sure` ohne bekannten 1-Zwilling; sonst braucht ein Wert 3 verschiedene Blicke in 20 s auf derselben Spur (Wert und Lage, `trackPx`/`trackPxPerS`; `minLooks`; ein Blick ist neu, wenn er ≥ 600 ms nach jedem gezählten kommt und sein Hintergrund um ≥ 5 abweicht: `lookMinMs`, `lookMinBg`), davon einer `firm`, bei 1-Zwillingen zwei `strong` (`twinStrongLooks`), und keinen verwechselbaren Wert (`conflictingSignatures`: eine Ziffer anders, eine 1 mehr/weniger oder beides) im Fenster, weder als Lesung noch als Kandidat, und keinen solchen schon angezeigten. `votes()` liefert die Entscheidung je Lesung (für die Dev-Bilder). Feste Anzeigen werden nach Zeit erkannt (2 min, Lücken bis 3 s erlaubt, in 80 % der Bilder gelesen). Dev-Schalter `saveSignatureFramesDense`: jedes Bild mit Trace (`repeat`, `hints`, `votes` mit `bgDiff`) nach `data/mining/signature-frames-dense` (1.200 Bilder, ~350 MB, PNG-Kompression 3, Speichern läuft neben dem Lesen her, höchstens 3 ausstehend, sonst `skippedBefore` im nächsten Trace; rotiert beim ersten Bild nach dem Start und dann alle 25). Messstand und Zahlen: `docs/research/mining-companion.md`, „Mehrbild-Prinzip“.

### Kern (`src/core`)

| Datei | Aufgabe |
|---|---|
| `moduleLoader.ts` | Findet Module, prüft sie, sortiert nach `dependsOn`, startet sie isoliert |
| `ws.ts` | WebSocket-Router mit Namensräumen pro Modul |
| `events.ts` | Event-Bus und Service-Registry für lose Kopplung zwischen Modulen |
| `config.ts` | `config/default.json`, dann `config/local.json`, dann Umgebungsvariablen |
| `app.ts` | Server, Token-Schutz, statische Dateien |

### Stabilität

- Ein Modul, das beim Laden oder Starten fehlschlägt, wird als `failed` markiert. Alle anderen laufen weiter. Seine Routen antworten dann mit 503, und alles, was es vorher angemeldet hat (WebSocket-Handler, Services, Event-Handler), wird zurückgenommen.
- Module haben getrennte Namensräume für REST (`/api/<id>/...`) und WebSocket (`<id>:<name>`). Sie können sich nicht gegenseitig überschreiben.
- WebSocket-Nachrichten sind auf 64 KB begrenzt, kaputtes JSON wird abgefangen.
- Optionaler Zugriffsschutz: `security.token` in `config/local.json` setzen. Dann brauchen `/api` und `/ws` das Token. Die URL mit `?token=...` merkt sich der Browser.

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
    nav: { label: 'Mein Modul', icon: 'module', description: 'Kurzbeschreibung' },  // Navigation (Icon-Namen: web/icons.js; optional order: Position, Standard 0)
    ui: true,                        // hat einen Ordner ui/
  },
  setup(ctx) {
    ctx.http.get('/hallo', async () => ({ ok: true }));      // GET /api/meinmodul/hallo
    ctx.ws.on('ping', (_p, client) => client.send('pong'));  // meinmodul:ping -> meinmodul:pong
  },
};
export default mod;
```

3. Optional `ui/index.js` mit `export function mount(root, api) { ... }` (optional eine Aufräum-Funktion zurückgeben). Die API bietet `get(path)`, `post(path, body)`, `put(path, body)`, `send(name, payload)`, `on(name, handler)` und `meta` (Nummer, Name, Beschreibung für den Seitenkopf). Die Navigation erscheint automatisch.
   Für das Aussehen gibt es gemeinsame Bausteine: `import { el, icon, pageHead, panel, button, chip, notice } from '/ui.js'` und die Klassen in `web/shell.css` (Design „Industrial“: `.panel`, `.btn`, `.field`, `.input`, `.select`, `.seg`, `.note`, `.alert`, `.kv` ...). Keine Emojis, Icons kommen aus `web/icons.js`.
4. Optional Einstellungen unter `modules.<id>` in der Config. Sie kommen als `ctx.config` an.
   Für eigene Dateien gibt es `ctx.dataDir` (`data/<id>/`). Der Ordner existiert schon, wenn `setup()` läuft.
5. `npm run dev`.

**Ein Modul entfernen:** Ordner löschen oder `"enabled": false` unter `modules.<id>` setzen. Am Kern ändert sich nichts. `npm run build` leert `dist/` vorher, damit gelöschte Module nicht aus einem alten Build weiterlaufen.

Module sollen sich nicht gegenseitig importieren. Für Zusammenarbeit gibt es `ctx.events` (Ereignisse) und `ctx.services` (bereitgestellte Funktionen, z. B. `input` von `controls`).

## Controls: Buttons-Konfiguration für Entwickler

Im Standard gesperrt (`config/default.json`: `"enabled": false`). Ausgeschaltete Module mit Oberfläche zeigt die Shell ausgegraut und ohne Link. Siehe [Anleitung, Tasten anpassen](ANLEITUNG.md#tasten-anpassen). Treiber und Tastennamen: `src/modules/controls/input/`.
