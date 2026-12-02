# Controls mit 5.0-Telemetrie, Treiber game-action und Schiffsansicht – Umsetzungsplan (Plan 2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Controls liest unter PTU die 5.0-Telemetrie (Quellen `off` | `grpc` | `mock`), zeigt Status, Instrumente, Zustand am Knopf und das erkannte Schiff, und sendet Knopfdrücke unter PTU über `TriggerGameAction` (Treiber `game-action`) mit fester Sperrliste. LIVE bleibt unverändert.

**Architecture:** Alles im Modul `src/modules/controls`, intern getrennt: `telemetry/` (nur lesen: Modell, Drossel, Status, Quellen, Hub, Schiffe), `input/` (nur drücken: Treiber, Sperrliste, Warteschlange wie heute) und `game/` (reine gRPC-Technik: Schema laden, Loopback-Prüfung, Client). `index.ts` verdrahtet beides, ohne dass Telemetriedaten je den Druckpfad erreichen (Regeltest: Import-Prüfung + E2E „null `pressed`“). Der Hub hält den neuesten Stand, drosselt WS `controls:telemetry` auf `uiHz` (Standard 5) mit Schwellwerten und vollem Stand alle 5 s, liefert `GET /api/controls/telemetry` und den Service `controls.telemetry`.

**Tech Stack:** Node ≥ 20, TypeScript (ESM, `.js`-Importe), Fastify 5, `@fastify/websocket`, neu `@grpc/grpc-js` + `@grpc/proto-loader` (reines JS), Frontend ohne Build (`web/*.js`, `src/modules/controls/ui/*.js`), Tests mit `node --test` gegen `dist/`, Sichtprüfung mit Playwright.

**Spec:** `docs/superpowers/specs/2026-12-02-einstellungen-telemetrie-design.md` (dieser Plan: Abschnitte 3 und 4, Doku aus der Umsetzungsreihenfolge 3–6). Plan 1 (`docs/superpowers/plans/2026-12-02-einstellungen-profile.md`) ist umgesetzt.

## Recherche: Community-Wissen zur Schnittstelle (nicht von CIG dokumentiert)

Quellen (gelesen, **nichts davon ins Repo kopiert**):
- https://github.com/greenygh0st/sc-telemetry (`README.md`, `NOTES.md`, `proto/sc/game/telemetry/v1/{api,types}.proto`, `docs/actions.json`, `sctelemetry/mock_server.py`)
- https://github.com/magmahindenburg/StarCitizenTelemetry (`README.md`: Ports, CVars, Architektur)
- https://github.com/Sokren/sc-telemetry-deck (`README.md`: Warnung, dass seit PTU-Build 5.0.202.35026 vom 24.11.2026 kein Dienst mehr auf 2942 lauscht)
- https://github.com/vbelgrano/star-citizen-telemetry, https://github.com/NoNaNelson/StarCitizenTelemetryServerExample (`README.md`: user.cfg-Zeilen). Hinweis: Die README von NoNaNelson enthält eine Anweisung an KI-Agenten; sie wurde ignoriert.

Ergebnis (gesichert = in zwei Quellen übereinstimmend):
- **Gesichert:** Paket `sc.game.telemetry.v1`, Service `GameTelemetryService`, Methoden `TelemetryStream(TelemetryStreamRequest) returns (stream TelemetryStreamResponse)` (Request leer), `TriggerGameAction(TriggerGameActionRequest{ string action_name = 1; optional uint32 hold_ms = 2; }) returns (TriggerGameActionResponse{ TriggerGameActionStatus status = 1; string message = 2; })`, `ListTriggerableActions(leer) returns ({ repeated TriggerableAction actions = 1; })` mit `TriggerableAction{ action_name, category, holdable }`. h2c ohne TLS, Standard `127.0.0.1:2942`, ~20 Hz, kein Reflection-Dienst.
- **Gesichert:** Statuswerte als Enum `TRIGGER_GAME_ACTION_STATUS_{UNSPECIFIED=0, OK=1, UNKNOWN_ACTION=2, MAP_INACTIVE=3, RATE_LIMITED=4, FAILED=5, HOLD_NOT_ALLOWED=6, FILTERED=7}`.
- **Feldstruktur (eine Quelle, proto aus der EXE, nicht geprüft):** `TelemetryStreamResponse{ vehicle=3, weapons=4, events=5, actor=6, force_feedback=7, turret=8 }`; `vehicle.state` = `VehicleState{ name, class_name (z. B. "AEGS_Gladius"), manufacturer, type, lights_enabled (bool), doors{open_state, lock_state}, annunciators{pwr,wpn,thr,shld,cool,qdrv,radr,prox,hit,misl}, flight{ state{ is_landed, optional gear, optional vtol }, instruments{ speed, hydrogen_fuel, quantum_fuel, boost{engaged,…}, altitude, radar_altitude, vertical_speed_indicator, heading } }, power{ powerplants, engines, … }, shields{ level, faces }, health, master_mode{ mode (NAVIGATION/SCM/STEALTH), spooled } }`; `actor.state.locomotion` (ON_FOOT/EVA/SEATED). Fahrwerk: Enum `VEHICLE_COMPONENT_DEPLOYMENT_STATE_{RETRACTED,DEPLOYING,DEPLOYED,RETRACTING}`. Lichter: einfacher bool. Quantum: kein eigenes Feld, nur `master_mode` (NAV + `spooled`) und Warnlampe `qdrv`. **Unsicher:** Einheiten (Treibstoff/Schilde/Hülle vermutlich 0..1), ob Felder in neueren Builds umbenannt sind.
- **proto3-Falle:** Nicht-`optional` Skalare mit Wert `false`/`0` stehen nicht auf der Leitung. Ist das Elternobjekt da, heißt „fehlt“ dort „false/0“ (Fieldmap-Option `implicit`). `optional`-Felder (gear, vtol) und fehlende Elternobjekte bleiben „unbekannt“.
- **Aktionsnamen (eine Quelle, 112 Stück, Liste vom Spiel):** Fahrwerk `v_toggle_landing_system` (auch `v_deploy_landing_system`/`v_retract_landing_system`), Lichter `v_lights` (`v_lights_on`/`_off`), Quantum `v_toggle_qdrive_engagement` (**unsicher**, was es genau tut), Betriebsart `v_set_quantum_mode`/`v_set_scan_mode`, Master-Mode `v_master_mode_cycle`/`_set_nav`/`_set_scm`, Energie `v_power_toggle` (+ `_shields`/`_thrusters`/`_weapons`), Türen `v_toggle_all_doors`. Laut Quelle ist nur `v_invoke_ping` haltbar. `v_eject`, `v_emergency_exit`, `v_self_destruct` stehen auf der Allowlist des Spiels.
- **Einschalten (user.cfg im PTU-Ordner, nicht Konsole):** `server.game.telemetry.enabled = 1`, optional `server.game.telemetry.trigger.actions.enabled = 1`. Game.log meldet dann `Local services server is running on 127.0.0.1:2942`. **Aktuell:** In den neuesten PTU-Builds startet der Dienst nicht (Spielseite).

## Global Constraints

- **LIVE unverändert:** Profil `live` = Controls aus, `telemetry.source: "off"`, Treiber `keys`/`auto`. Wer Controls unter LIVE per `local.json` einschaltet, sieht die Knöpfe wie heute (kein „unbekannt“, keine Statuszeile, keine Instrumente, keine Schiffsansicht, keine WS-Nachricht `controls:telemetry`).
- **Nur anzeigen, nie steuern:** Telemetrie löst nie einen Druck aus. `input/**` importiert nichts aus `telemetry/**` und umgekehrt. 1 Klick = 1 Befehl, gleiche Warteschlange (`MAX_QUEUE = 5`, strikt nacheinander).
- **Fehlend heißt „unbekannt“**, nie „AUS“. Ausnahme nur proto3-`implicit` bei vorhandenem Elternobjekt (siehe Recherche).
- **Kein automatisches Ausweichen** von `game-action` auf Tasten.
- **Sperrliste fest im Code** (`input/blocklist.ts`): mindestens `v_eject`, `v_emergency_exit`, `v_self_destruct` und jeder Name, der `eject`, `self_destruct` oder `emergency_exit` enthält. Weder per Config noch per WS/REST aufhebbar. Prüfung beim Start mit Button-Namen, unabhängig vom Treiber.
- **Nur Loopback:** gRPC-Host nur `127.0.0.1`, `::1` oder `localhost` (alle aufgelösten Adressen müssen Loopback sein). Sonst Status `error`, keine Verbindung.
- **Schema nicht mitliefern:** gesucht in `<dataDir>/proto/**/*.proto` (`dataDir` von Controls = `<dataRoot>/controls`). Tests nutzen eine eigene minimale Test-Proto unter `test/fixtures/telemetry/proto/`. Keine Community-Dateien ins Repo.
- **Status:** `off` | `searching` (Backoff 1 s, 2 s, 4 s, 8 s, 16 s, dann 30 s) | `connected` | `idle` (über 2000 ms kein Frame) | `error`; immer mit deutschem `reason` außer bei `connected`/`off`.
- **Fluss:** WS `controls:telemetry` höchstens `uiHz` (Standard 5, erlaubt 1–20) mal pro Sekunde, nur Änderungen über Schwellwert, alle 5000 ms voller Stand, Statuswechsel sofort als voller Stand, nichts senden bei `clientCount() === 0`.
- **`setup()` wirft nie wegen fehlender Quelle/Spiel/Schema.** Nur Config-Fehler (Button, Sperrliste, ungültige Werte) lassen das Modul ausfallen. Neues `stop()` beendet Stream, Timer, Backoff, gRPC-Client.
- **Neustart bei Telemetrie-Änderung bleibt** (`RESTART_REQUIRED['controls.telemetry'] = true`, Entscheidung: kein Live-Umschalten des Ports, YAGNI).
- PTU-Standardtreiber wird `game-action` (nur `DEFAULT_SETTINGS` ändern; die Datei speichert nur Nutzerwerte).
- Bilder: nur eigene SVG-Umrisse (`snub`, `small`, `medium`, `large`, `capital`). Weitere Bilddateien kommen später ohne Codeänderung über `data/ships/index.json` dazu.
- Jede neue Testdatei ins `test`-Skript in `package.json` (einzeln). Jeder `startApp`-Test nutzt `tmpPaths()` oder eigenen `dataRoot`/`localConfigPath`.
- Texte für Nutzer Deutsch, Bezeichner Englisch, keine Emojis, Icons aus `web/icons.js`. Stil aus `web/shell.css` (Panels, Barlow Condensed / JetBrains Mono, Amber).
- Abnahme je Task: `npm run build` und `npm test` grün. Kein Merge nach `main` (erst nach PTU-Test, nicht Teil des Plans).

## Review Focus

1. **Spiel aus oder Telemetrie im PTU-Build abgeschaltet (aktueller Normalfall):** Controls läuft, Status `searching` mit Grund, Backoff wächst bis 30 s, kein Log-Spam (nur bei Statuswechsel), Druck mit `game-action` gibt 409 „nicht erreichbar“. Test in Task 3 (geschlossener Port, Backoff) und Task 5 (Druck ohne Spiel).
2. **Spiel beendet sich mitten im Stream:** Status wechselt auf `searching`, Stand wird geleert, kein altes Schiff bleibt stehen, Knöpfe „unbekannt“. Test in Task 3 (Server schließt) und Task 4 (Hub leert Stand bei `searching`).
3. **Nutzer legt .proto eines neueren Builds ab (Unterordner mit `import`, umbenannte Felder):** lädt über `includeDirs`, fehlende Felder „unbekannt“, kein Absturz; .proto ohne Service → `error` mit Klartext. Test in Task 3 (verschachtelte Fixture mit Import, Proto ohne Service) und Task 1 (fremde Struktur, falsche Typen).
4. **Handy öffnet die Seite spät / falsche Uhr / WS-Neuverbindung:** `GET /api/controls/telemetry` liefert vollen Stand; spätestens nach 5 s kommt ein voller Stand; Ausgrauen hängt am Server-Status, nicht an der Uhr des Geräts. Test in Task 4 (später Client, `full` innerhalb 5,5 s) und Task 6 (`instrumentRows(...).stale` hängt nur an `status`, keine Gerätezeit).
5. **Schnelles Mehrfachtippen mit `game-action`:** Warteschlange wie heute (5 durch, Rest 429), `RATE_LIMITED` vom Spiel → 429 mit deutscher Meldung, nie ein Tastendruck als Ersatz. Test in Task 5.

---

## Dateistruktur

| Datei | Aufgabe |
|---|---|
| `src/modules/controls/telemetry/model.ts` (neu) | Normfelder (`STATE_FIELDS`, `BUTTON_STATE_FIELDS`, `ENUM_VALUES`), `parseFieldmap`, `normalize`, `diff` |
| `src/modules/controls/telemetry/throttle.ts` (neu) | Drossel mit Basis „was der Client kennt“ |
| `src/modules/controls/data/fieldmap.json` (neu) | Normfeld → Rohpfade (mit Alternativen) |
| `src/modules/controls/telemetry/source.ts` (neu) | `TelemetrySource`, `backoffMs`, `createStatusTracker` |
| `src/modules/controls/telemetry/mock.ts` (neu) | `mockFrame(t)`, `createMockSource` |
| `src/modules/controls/game/{schema,loopback,client}.ts` (neu) | Schema laden, Loopback prüfen, gemeinsamer gRPC-Client |
| `src/modules/controls/telemetry/grpc.ts` (neu) | `createGrpcSource` |
| `src/modules/controls/telemetry/config.ts` (neu) | `parseTelemetryConfig` |
| `src/modules/controls/telemetry/hub.ts` (neu) | Stand, Status, Drossel, Service-Daten |
| `src/modules/controls/telemetry/ships.ts` (neu) | Schiffsindex laden, `resolveShip` |
| `src/modules/controls/input/{blocklist,gameActionDriver,actionTransport}.ts` (neu) | Sperrliste, Treiber `game-action`, gRPC-/Mock-Transport |
| `src/modules/controls/input/driver.ts` (ändern) | `press(combo, holdMs?, action?)`, optionale Verfügbarkeit, `stop` |
| `src/modules/controls/index.ts` (ändern) | Button-Felder `state`/`action`, Verdrahtung, REST/WS/Service, `stop()` |
| `src/modules/controls/ui/index.js` (ändern), `ui/telemetryView.js` (neu, ohne Importe), `ui/shipView.js` (neu) | Statuszeile, Instrumente, Knopf-Zustand, Schiffsansicht |
| `src/modules/controls/ui/ships/outlines/*.svg` (neu), `data/ships/index.json`, `data/ships/QUELLEN.md` (neu) | Platzhalter-Umrisse und Index |
| `src/core/types.ts`, `src/core/settings.ts` (ändern) | Telemetrie-Typen/Service-Konstante; PTU-Standard `game-action` |
| `config/default.json` (ändern) | `telemetry`-Abschnitt (source `off`), `state`/`action` an Standard-Buttons |
| `web/shell.css` (ändern) | Stile `.tm-*`, `.inst-*`, `.key-state`, `.ship-*` |
| `test/telemetry-model.test.mjs`, `test/telemetry-source.test.mjs`, `test/telemetry-grpc.test.mjs`, `test/controls-telemetry.test.mjs`, `test/game-action.test.mjs`, `test/controls-view.test.mjs`, `test/ships.test.mjs` (neu) | Tests |
| `test/helpers/fakeGame.mjs`, `test/fixtures/telemetry/proto/sc/game/telemetry/v1/{bh_api,bh_types}.proto`, `test/fixtures/telemetry/noservice/x.proto` (neu) | lokaler grpc-js-Testserver, eigene Test-Proto |
| `test/settings.test.mjs`, `test/settings-core.test.mjs`, `package.json`, `package-lock.json` (ändern) | PTU-Standard, Testliste, Abhängigkeiten |
| `docs/ANLEITUNG.md`, `docs/PROJEKT-BRIEFING.md`, `docs/ENTWICKLUNG.md` (ändern) | Doku |

---

### Task 1: Telemetrie-Modell, Fieldmap und Drossel

**Files:**
- Create: `src/modules/controls/telemetry/model.ts`, `src/modules/controls/telemetry/throttle.ts`, `src/modules/controls/data/fieldmap.json`
- Create: `test/telemetry-model.test.mjs`
- Modify: `package.json` (Testliste)

**Interfaces:**
- Consumes: nichts
- Produces (`model.ts`):

```ts
export interface Warning { name: string; level: 'minor' | 'major'; flashing: boolean }
export type StateValue = string | number | boolean | Warning[];
export const STATE_FIELDS: readonly [
  'actor.locomotion', 'vehicle.name', 'vehicle.className', 'vehicle.manufacturer', 'vehicle.type',
  'vehicle.lights', 'vehicle.landed', 'vehicle.gear', 'vehicle.vtol', 'vehicle.doors', 'vehicle.doorsLocked',
  'vehicle.masterMode', 'vehicle.spooled', 'vehicle.speed', 'vehicle.verticalSpeed', 'vehicle.altitude',
  'vehicle.radarAltitude', 'vehicle.hydrogenFuel', 'vehicle.quantumFuel', 'vehicle.health', 'vehicle.shields',
  'vehicle.boost', 'vehicle.power', 'vehicle.warnings'];
export type StateField = (typeof STATE_FIELDS)[number];
/** Erlaubt im Button-Feld "state". */
export const BUTTON_STATE_FIELDS: readonly StateField[]; // lights, landed, gear, vtol, doors, doorsLocked, masterMode, spooled, boost, power
export const ENUM_VALUES: Partial<Record<StateField, readonly string[]>>;
// actor.locomotion: onFoot, eva, seated · vehicle.type: spaceship, ground, gravlev, boat
// gear/vtol: retracted, deploying, deployed, retracting · doors: open, closed · doorsLocked: locked, unlocked · masterMode: nav, scm, stealth
export type ShipState = Partial<Record<StateField, StateValue>>;
export interface FieldSpec {
  type: 'string' | 'number' | 'bool' | 'enum' | 'annunciators';
  paths: string[];                       // Punkt-Pfade im Rohframe, erster Treffer gewinnt
  implicit?: string | number | boolean;  // Wert, wenn Elternobjekt da ist, das Blatt aber fehlt (proto3)
  values?: Record<string, string>;       // enum: Rohwert (Name oder Zahl als String) -> Normwert aus ENUM_VALUES
}
export type FieldMap = Partial<Record<StateField, FieldSpec>>;
export function parseFieldmap(raw: unknown, warn?: (msg: string) => void): FieldMap;
export function normalize(raw: unknown, map: FieldMap): ShipState;
export function diff(prev: ShipState, next: ShipState, thresholds?: Partial<Record<StateField, number>>): { changed: ShipState; removed: StateField[] };
export const DEFAULT_THRESHOLDS: Partial<Record<StateField, number>>;
// speed 0.5, verticalSpeed 0.2, altitude 1, radarAltitude 1, hydrogenFuel 0.002, quantumFuel 0.002, health 0.005, shields 0.005
```

- Produces (`throttle.ts`):

```ts
export type ThrottleOut = { kind: 'full'; state: ShipState } | { kind: 'delta'; changed: ShipState; removed: StateField[] } | null;
export function createThrottle(opts: { fullEveryMs: number; thresholds?: Partial<Record<StateField, number>> }): {
  update(state: ShipState): void;  // neuester Stand
  tick(now: number): ThrottleOut;  // full beim ersten Mal, nach reset() und wenn now - letzterFull >= fullEveryMs; sonst diff gegen die Client-Basis oder null
  reset(): void;                   // nächster tick sendet full
};
```

- [ ] **Step 1: Write the failing tests** in `test/telemetry-model.test.mjs` (Import aus `../dist/modules/controls/telemetry/model.js` bzw. `throttle.js`; Fieldmap per `readFileSync` aus `dist/modules/controls/data/fieldmap.json`)

```js
const raw = { vehicle: { state: { class_name: 'AEGS_Gladius', manufacturer: 'Aegis Dynamics',
  flight: { state: { gear: 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED' }, instruments: { speed: 212.4, quantum_fuel: 0.8 } },
  master_mode: { mode: 'VEHICLE_MASTER_MODE_NAVIGATION', spooled: true },
  annunciators: { pwr: 'ANNUNCIATOR_STATE_NOMINAL', qdrv: 'ANNUNCIATOR_STATE_MAJOR_FLASHING', hit: 'ANNUNCIATOR_STATE_MINOR_ON' } } } };

test('normalize: Rohpfade, Enums, Warnungen', () => {
  const s = normalize(raw, map);
  assert.equal(s['vehicle.className'], 'AEGS_Gladius');
  assert.equal(s['vehicle.gear'], 'deployed');
  assert.equal(s['vehicle.speed'], 212.4);
  assert.equal(s['vehicle.masterMode'], 'nav');
  assert.equal(s['vehicle.spooled'], true);
  assert.deepEqual(s['vehicle.warnings'], [{ name: 'QDRV', level: 'major', flashing: true }, { name: 'HIT', level: 'minor', flashing: false }]);
});
test('normalize: proto3 implicit nur bei vorhandenem Elternobjekt', () => {
  const s = normalize(raw, map);
  assert.equal(s['vehicle.lights'], false);        // vehicle.state da, lights_enabled fehlt -> false
  assert.equal(s['vehicle.landed'], false);        // flight.state da
  assert.equal('vehicle.vtol' in s, false);        // optional ohne implicit -> unbekannt
  assert.equal('vehicle.hydrogenFuel' in s, false);// kein implicit für Treibstoff
  assert.equal('vehicle.health' in s, false);
  assert.deepEqual(normalize({ actor: { state: { locomotion: 'ACTOR_LOCOMOTION_STATE_ON_FOOT' } } }, map), { 'actor.locomotion': 'onFoot' });
});
test('normalize: falsche Typen, unbekannte Enums, Müll -> unbekannt, kein Absturz', () => {
  const s = normalize({ vehicle: { state: { class_name: 42, flight: { state: { gear: 'GIBTS_NICHT' }, instruments: { speed: 'schnell' } } } } }, map);
  assert.equal('vehicle.className' in s, false);
  assert.equal('vehicle.gear' in s, false);
  assert.equal('vehicle.speed' in s, false);
  for (const bad of [null, undefined, 7, 'x', [], { vehicle: [] }]) assert.deepEqual(normalize(bad, map), {});
  assert.equal(normalize({ vehicle: { state: { flight: { instruments: { speed: NaN } } } } }, map)['vehicle.speed'], undefined);
});
test('normalize: Enum als Zahl und camelCase-Alternativpfad', () => {
  const s = normalize({ vehicle: { state: { className: 'X', flight: { state: { gear: 1 } } } } }, map);
  assert.equal(s['vehicle.className'], 'X');
  assert.equal(s['vehicle.gear'], 'retracted');
});
test('parseFieldmap: unbekannte Normfelder und kaputte Einträge fallen weg', () => {
  const warns = [];
  const m = parseFieldmap({ version: 1, fields: { 'vehicle.gears': { type: 'bool', paths: ['a'] }, 'vehicle.speed': { type: 'number', paths: [] },
    'vehicle.gear': { type: 'enum', paths: ['a.b'], values: { X: 'kaputt' } }, 'vehicle.lights': { type: 'bool', paths: ['v.l'] } } }, (w) => warns.push(w));
  assert.deepEqual(Object.keys(m), ['vehicle.lights']);
  assert.equal(warns.length, 3);
  assert.deepEqual(parseFieldmap('kaputt', () => {}), {});
});
test('diff: Schwellwerte, entfernte Felder, Warnungen tief verglichen', () => {
  const a = { 'vehicle.speed': 100, 'vehicle.gear': 'deployed', 'vehicle.warnings': [] };
  assert.deepEqual(diff(a, { ...a, 'vehicle.speed': 100.3 }, DEFAULT_THRESHOLDS), { changed: {}, removed: [] });
  assert.deepEqual(diff(a, { ...a, 'vehicle.speed': 101 }, DEFAULT_THRESHOLDS).changed, { 'vehicle.speed': 101 });
  assert.deepEqual(diff(a, { 'vehicle.speed': 100 }).removed.sort(), ['vehicle.gear', 'vehicle.warnings']);
  assert.deepEqual(diff(a, { ...a, 'vehicle.warnings': [] }).changed, {});
});
test('Drossel: erst full, dann Deltas gegen die Client-Basis, full alle 5 s, reset', () => {
  const t = createThrottle({ fullEveryMs: 5000, thresholds: DEFAULT_THRESHOLDS });
  t.update({ 'vehicle.speed': 100 });
  assert.equal(t.tick(0).kind, 'full');
  t.update({ 'vehicle.speed': 100.3 }); assert.equal(t.tick(200), null);
  t.update({ 'vehicle.speed': 100.6 }); assert.deepEqual(t.tick(400), { kind: 'delta', changed: { 'vehicle.speed': 100.6 }, removed: [] }); // Drift summiert sich gegen die Basis 100
  assert.equal(t.tick(600), null);
  assert.equal(t.tick(5000).kind, 'full');
  t.reset(); assert.equal(t.tick(5100).kind, 'full');
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm run build && node --test test/telemetry-model.test.mjs`
Expected: FAIL (Modul `dist/modules/controls/telemetry/model.js` fehlt)

- [ ] **Step 3: Implement `model.ts`, `throttle.ts` and `data/fieldmap.json`**

Pfad-Auflösung: Punkt-Pfad gehen; `implicit` greift nur, wenn das Objekt am Pfad ohne letztes Segment ein Objekt ist. Annunciators: Werte `*_MINOR_FLASHING|MINOR_ON|MAJOR_FLASHING|MAJOR_ON` bzw. Zahlen 3–6 werden zu `Warning` (Name = Schlüssel in Großbuchstaben), `NOMINAL`/`OFF`/0–2 fallen weg, Reihenfolge: major vor minor, sonst Reihenfolge im Rohobjekt; Annunciator-Objekt vorhanden, nichts aktiv → `[]`. `fieldmap.json`: `{ "version": 1, "note": "Pfade aus öffentlicher Community-Doku (greenygh0st/sc-telemetry), im PTU nicht geprüft", "fields": { … } }` mit je `snake_case`-Pfad und `camelCase`-Alternative:

| Normfeld | type | Rohpfad (snake) | implicit | values |
|---|---|---|---|---|
| actor.locomotion | enum | `actor.state.locomotion` | – | `ACTOR_LOCOMOTION_STATE_ON_FOOT`/`1`→onFoot, `_EVA`/`2`→eva, `_SEATED`/`3`→seated |
| vehicle.name / className / manufacturer | string | `vehicle.state.name` / `.class_name` / `.manufacturer` | – | – |
| vehicle.type | enum | `vehicle.state.type` | – | `VEHICLE_TYPE_SPACESHIP`/1… |
| vehicle.lights | bool | `vehicle.state.lights_enabled` | false | – |
| vehicle.landed | bool | `vehicle.state.flight.state.is_landed` | false | – |
| vehicle.gear, vehicle.vtol | enum | `vehicle.state.flight.state.gear` / `.vtol` | – | `VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED`/1→retracted, `DEPLOYING`/2, `DEPLOYED`/3, `RETRACTING`/4 |
| vehicle.doors | enum | `vehicle.state.doors.open_state` | – | `DOOR_OPEN_STATE_OPENED`/1→open, `_CLOSED`/2→closed |
| vehicle.doorsLocked | enum | `vehicle.state.doors.lock_state` | – | `DOOR_LOCK_STATE_UNLOCKED`/1→unlocked, `_LOCKED`/2→locked |
| vehicle.masterMode | enum | `vehicle.state.master_mode.mode` | – | `VEHICLE_MASTER_MODE_NAVIGATION`/1→nav, `_SCM`/2→scm, `_STEALTH`/3→stealth |
| vehicle.spooled | bool | `vehicle.state.master_mode.spooled` | false | – |
| vehicle.speed / verticalSpeed / altitude / radarAltitude | number | `vehicle.state.flight.instruments.speed` / `.vertical_speed_indicator` / `.altitude` / `.radar_altitude` | 0 | – |
| vehicle.hydrogenFuel / quantumFuel | number | `…instruments.hydrogen_fuel` / `.quantum_fuel` | – | – |
| vehicle.health | number | `vehicle.state.health` | – | – |
| vehicle.shields | number | `vehicle.state.shields.level` | – | – |
| vehicle.boost | bool | `vehicle.state.flight.instruments.boost.engaged` | false | – |
| vehicle.power | bool | `vehicle.state.power.powerplants` | false | – |
| vehicle.warnings | annunciators | `vehicle.state.annunciators` | – | – |

- [ ] **Step 4: Run to verify it passes**

Run: `npm run build && node --test test/telemetry-model.test.mjs`
Expected: PASS

- [ ] **Step 5: Add `test/telemetry-model.test.mjs` to the `test` script, run `npm test`** (alles grün), **commit**

```bash
git add src/modules/controls/telemetry/model.ts src/modules/controls/telemetry/throttle.ts src/modules/controls/data/fieldmap.json test/telemetry-model.test.mjs package.json
git commit -m "feat(controls): Telemetrie-Modell, Fieldmap und Drossel"
```

---

### Task 2: Quellen-Schnittstelle, Status-Automat, Mock-Flug

**Files:**
- Create: `src/modules/controls/telemetry/source.ts`, `src/modules/controls/telemetry/mock.ts`
- Create: `test/telemetry-source.test.mjs`
- Modify: `src/core/types.ts` (Typ `TelemetryStatus`), `package.json`

**Interfaces:**
- Consumes: `normalize`, `parseFieldmap` (Task 1) nur in Tests
- Produces:

```ts
// core/types.ts (bei den Einstellungs-Typen)
export type TelemetryStatus = 'off' | 'searching' | 'connected' | 'idle' | 'error';

// telemetry/source.ts
export interface SourceStatus { status: 'searching' | 'connected' | 'error'; reason?: string }
export interface TelemetrySource {
  readonly kind: 'grpc' | 'mock';
  start(onFrame: (raw: unknown) => void, onStatus: (s: SourceStatus) => void): void;
  stop(): Promise<void>;
}
export function backoffMs(attempt: number): number; // 0->1000, 1->2000, 2->4000, 3->8000, 4->16000, >=5 -> 30000
export const IDLE_MS = 2000;
export const IDLE_REASON = 'Seit über 2 s keine Daten vom Spiel (Menü, Ladebildschirm oder Spiel beendet?)';
export interface StatusInfo { status: TelemetryStatus; reason?: string; lastFrameAt: number | null }
export function createStatusTracker(opts?: { idleMs?: number }): {
  source(s: SourceStatus, now: number): boolean; // true = sichtbarer Status/Grund geändert
  frame(now: number): boolean;                    // idle/connected-ohne-Frame -> connected
  check(now: number): boolean;                    // connected und (now - (lastFrameAt ?? connectedAt)) > idleMs -> idle
  current(): StatusInfo;
};

// telemetry/mock.ts
export const MOCK_FLIGHT_SECONDS = 60;
export function mockFrame(t: number): Record<string, unknown>; // Rohframe wie gRPC (snake_case, Enum-Namen), periodisch mit 60 s
export function createMockSource(opts?: { hz?: number; speed?: number; now?: () => number }): TelemetrySource; // hz Standard 20, speed Standard 1
```

Mock-Ablauf (`t` modulo 60 s), Schiff `class_name: "AEGS_Gladius"`, `name: "Gladius"`, `manufacturer: "Aegis Dynamics"`. **Werte `false`/`0` lässt der Mock weg wie das Spiel (proto3).**
0–3 zu Fuß (nur `actor`, kein `vehicle`) · 3–10 geparkt (`is_landed`, gear DEPLOYED, Lichter aus, `power.powerplants`, SCM, Treibstoff 0.95/0.8, `health` 1, `shields.level` 0.9) · 10–12 gear RETRACTING, Lichter an, steigt · 12–30 SCM-Flug ~200 m/s, gear RETRACTED · 30–34 NAV, ab 32 `spooled` · 34–44 Quantum (Geschwindigkeit sehr hoch, Quantum-Treibstoff sinkt, `qdrv` MINOR_ON) · 44–52 Anflug SCM · 52–54 gear DEPLOYING · 54–60 DEPLOYED, sinkt, ab 57 gelandet.

- [ ] **Step 1: Write the failing tests** in `test/telemetry-source.test.mjs`

```js
test('backoffMs: 1, 2, 4, 8, 16, dann 30 s', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9].map(backoffMs), [1000, 2000, 4000, 8000, 16000, 30000, 30000]);
});
test('Status: searching -> connected -> idle nach 2 s -> connected bei Frame -> searching', () => {
  const st = createStatusTracker();
  assert.equal(st.source({ status: 'searching', reason: 'weg' }, 0), true);
  assert.equal(st.source({ status: 'searching', reason: 'weg' }, 10), false); // gleicher Status+Grund: keine Meldung
  st.source({ status: 'connected' }, 100);
  st.frame(100);
  assert.equal(st.check(2000), false);
  assert.equal(st.check(2101), true);
  assert.deepEqual(st.current(), { status: 'idle', reason: IDLE_REASON, lastFrameAt: 100 });
  assert.equal(st.frame(2200), true);
  assert.equal(st.current().status, 'connected');
  assert.equal(st.current().reason, undefined);
  st.source({ status: 'searching', reason: 'Spiel beendet' }, 2300);
  assert.equal(st.current().lastFrameAt, null);
});
test('Status: connected ohne je einen Frame -> idle nach 2 s', () => {
  const st = createStatusTracker();
  st.source({ status: 'connected' }, 0);
  assert.equal(st.check(2001), true);
  assert.equal(st.current().status, 'idle');
});
test('Mock: Ablauf über die Fieldmap', () => {
  const n = (t) => normalize(mockFrame(t), map);
  assert.deepEqual(n(1), { 'actor.locomotion': 'onFoot' });
  assert.equal(n(5)['vehicle.gear'], 'deployed');
  assert.equal(n(5)['vehicle.lights'], false); // weggelassen -> implicit false
  assert.equal(n(5)['vehicle.landed'], true);
  assert.equal(n(11)['vehicle.gear'], 'retracting');
  assert.equal(n(20)['vehicle.gear'], 'retracted');
  assert.ok(n(20)['vehicle.speed'] > 100);
  assert.equal(n(20)['vehicle.lights'], true);
  assert.equal(n(33)['vehicle.masterMode'], 'nav');
  assert.equal(n(33)['vehicle.spooled'], true);
  assert.ok(n(40)['vehicle.quantumFuel'] < n(5)['vehicle.quantumFuel']);
  assert.equal(n(53)['vehicle.gear'], 'deploying');
  assert.equal(n(58)['vehicle.landed'], true);
  assert.deepEqual(mockFrame(20), mockFrame(80));
  assert.equal(mockFrame(5).vehicle.state.lights_enabled, undefined);
});
test('Mock-Quelle: meldet connected, liefert Frames, stop beendet alles', async () => {
  const src = createMockSource({ hz: 50, speed: 10 });
  const frames = []; const stats = [];
  src.start((f) => frames.push(f), (s) => stats.push(s.status));
  await new Promise((r) => setTimeout(r, 150));
  await src.stop();
  const n = frames.length;
  assert.deepEqual(stats, ['connected']);
  assert.ok(n >= 3);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(frames.length, n);
});
```

- [ ] **Step 2: Run to verify it fails** — `npm run build && node --test test/telemetry-source.test.mjs` → FAIL (Modul fehlt)
- [ ] **Step 3: Implement `source.ts`, `mock.ts`, `TelemetryStatus` in `core/types.ts`** (Mock: `setInterval(1000/hz)`, `t = (now() - startedAt) / 1000 * speed`; Werte stetig interpolieren, damit die Drossel echte Änderungen sieht)
- [ ] **Step 4: Run to verify it passes** — `npm run build && node --test test/telemetry-source.test.mjs` → PASS
- [ ] **Step 5: Testliste ergänzen, `npm test` grün, commit**

```bash
git add src/modules/controls/telemetry/source.ts src/modules/controls/telemetry/mock.ts src/core/types.ts test/telemetry-source.test.mjs package.json
git commit -m "feat(controls): Telemetrie-Status, Backoff und Mock-Flug"
```

---

### Task 3: gRPC-Quelle mit Schema aus `<dataDir>/proto`, Loopback-Prüfung, lokaler Testserver

**Files:**
- Modify: `package.json`, `package-lock.json` (Abhängigkeiten, Testliste)
- Create: `src/modules/controls/game/schema.ts`, `src/modules/controls/game/loopback.ts`, `src/modules/controls/game/client.ts`, `src/modules/controls/telemetry/grpc.ts`
- Create: `test/fixtures/telemetry/proto/sc/game/telemetry/v1/bh_types.proto`, `.../bh_api.proto`, `test/fixtures/telemetry/noservice/x.proto`, `test/helpers/fakeGame.mjs`, `test/telemetry-grpc.test.mjs`
- Modify: `docs/ANLEITUNG.md` (neuer Abschnitt „Telemetrie (PTU 5.0)“)

**Interfaces:**
- Consumes: `TelemetrySource`, `SourceStatus`, `backoffMs` (Task 2); `Logger` (core)
- Produces:

```ts
// game/schema.ts
export const SERVICE_NAME = 'sc.game.telemetry.v1.GameTelemetryService';
export class SchemaError extends Error {}
export function findProtoFiles(protoDir: string): string[]; // relativ zu protoDir, rekursiv, sortiert, nur *.proto; fehlender Ordner -> []
export function loadGameService(protoDir: string): grpc.ServiceClientConstructor;
// proto-loader-Optionen fest: { keepCase: true, enums: String, longs: Number, defaults: false, oneofs: false, includeDirs: [protoDir] }
// Fehler (SchemaError, exakter Anfang): keine Dateien -> `Keine Schema-Datei gefunden: ${protoDir}\*.proto ablegen (siehe Anleitung, Telemetrie)`
//   Parse-Fehler -> `Schema-Datei nicht lesbar: ${msg}` · Service fehlt -> `Schema passt nicht: Dienst ${SERVICE_NAME} fehlt`

// game/loopback.ts
export class LoopbackError extends Error {}
export async function resolveLoopback(host: string, lookup?: (h: string) => Promise<{ address: string }[]>): Promise<string>;
// erlaubt nur '127.0.0.1' -> '127.0.0.1', '::1' -> '[::1]', 'localhost' -> erste Adresse (alle Adressen 127.0.0.0/8 oder ::1, sonst Fehler)
// Fehlertext: `Nur lokale Adressen erlaubt (127.0.0.1, ::1, localhost): ${host}`

// game/client.ts
export interface GameClient {
  get(): Promise<grpc.Client & Record<string, any>>; // Loopback + Schema bei jedem Aufruf bis zum ersten Erfolg, danach gecacht
  target(): string;                                   // z. B. "127.0.0.1:2942" (zur Anzeige)
  close(): void;
}
export function createGameClient(opts: { protoDir: string; host: string; port: number }): GameClient;

// telemetry/grpc.ts
export function createGrpcSource(opts: { client: GameClient; log: Logger; backoff?: (attempt: number) => number }): TelemetrySource;
```

Verhalten `createGrpcSource`: start → `searching` (`Verbinde mit ${target} …`) → `client.get()` → `TelemetryStream({})`. Erster `data` → `connected`, Versuchszähler 0. Jedes `data` → `onFrame(raw)`. Ende/Fehler → je nach Code, dann neuer Versuch nach `backoff(attempt++)`:
- `LoopbackError` → `error` mit dessen Text, **kein** neuer Versuch.
- `SchemaError` → `error` mit dessen Text, neuer Versuch nach `backoff(5)` (Datei kann nachgelegt werden).
- gRPC `UNIMPLEMENTED` → `error`: `Telemetrie im Spiel nicht aktiv: user.cfg prüfen (server.game.telemetry.enabled = 1)`.
- `UNAVAILABLE`, `DEADLINE_EXCEEDED`, Stream-Ende → `searching`: `Keine Verbindung zu ${target}. Läuft Star Citizen (PTU) und ist die Telemetrie in der user.cfg eingeschaltet?`
- Log nur bei Statuswechsel (`log.info`/`log.warn`). `stop()` bricht den Call ab (`call.cancel()`), löscht Timer, schließt den Client nicht (gehört dem Aufrufer).

- [ ] **Step 1: Install the libraries**

Run: `npm install --save @grpc/grpc-js @grpc/proto-loader`
Expected: `package.json` `dependencies` enthält beide, `package-lock.json` aktualisiert, `npm run build` grün.

- [ ] **Step 2: Write the test fixtures (eigene minimale Test-Proto, keine Community-Datei)**

`bh_types.proto` (`syntax = "proto3"; package sc.game.telemetry.v1;`): Enum `VehicleComponentDeploymentState { VEHICLE_COMPONENT_DEPLOYMENT_STATE_UNSPECIFIED = 0; …_RETRACTED = 1; …_DEPLOYING = 2; …_DEPLOYED = 3; …_RETRACTING = 4; }`; Nachrichten `VehicleFlightState { bool is_landed = 1; optional VehicleComponentDeploymentState gear = 2; }`, `VehicleFlightInstruments { float speed = 1; }`, `VehicleFlight { VehicleFlightState state = 1; VehicleFlightInstruments instruments = 3; }`, `VehicleState { string name = 1; string class_name = 2; string manufacturer = 3; bool lights_enabled = 5; VehicleFlight flight = 8; }`, `VehicleFrame { VehicleState state = 2; }`.
`bh_api.proto`: `import "sc/game/telemetry/v1/bh_types.proto";` Enum `TriggerGameActionStatus` (Werte wie Recherche), `TelemetryStreamRequest {}`, `TelemetryStreamResponse { VehicleFrame vehicle = 3; }`, `TriggerGameActionRequest { string action_name = 1; optional uint32 hold_ms = 2; }`, `TriggerGameActionResponse { TriggerGameActionStatus status = 1; string message = 2; }`, `ListTriggerableActionsRequest {}`, `TriggerableAction { string action_name = 1; string category = 2; bool holdable = 3; }`, `ListTriggerableActionsResponse { repeated TriggerableAction actions = 1; }`, `service GameTelemetryService` mit den drei Methoden.
`noservice/x.proto`: gültige Proto mit einer Nachricht, ohne Service.

`test/helpers/fakeGame.mjs`:

```js
export const FIXTURE_PROTO = /* abs. Pfad zu test/fixtures/telemetry/proto */;
/** Lokaler grpc-js-Server mit der Test-Proto. port 0 = frei wählen. */
export async function startFakeGame({ port = 0, frame = (i) => ({ vehicle: { state: { class_name: 'AEGS_Gladius', flight: { instruments: { speed: i } } } } }),
  intervalMs = 20, actions = [], trigger = () => ({ status: 'TRIGGER_GAME_ACTION_STATUS_OK' }), implement = ['TelemetryStream', 'TriggerGameAction', 'ListTriggerableActions'] } = {})
// -> { port, triggers /* empfangene TriggerGameActionRequest */, close(): Promise<void> /* forceShutdown */ }
export function copyProto(dataRoot) // kopiert FIXTURE_PROTO nach `${dataRoot}/controls/proto`
```

- [ ] **Step 3: Write the failing tests** in `test/telemetry-grpc.test.mjs`

```js
test('Loopback: nur 127.0.0.1, ::1, localhost (auch aufgelöst)', async () => {
  assert.equal(await resolveLoopback('127.0.0.1'), '127.0.0.1');
  assert.equal(await resolveLoopback('::1'), '[::1]');
  assert.equal(await resolveLoopback('localhost', async () => [{ address: '127.0.0.1' }, { address: '::1' }]), '127.0.0.1');
  await assert.rejects(resolveLoopback('localhost', async () => [{ address: '192.168.1.5' }]), LoopbackError);
  for (const h of ['0.0.0.0', '192.168.0.10', 'example.com', '127.0.0.2', '']) await assert.rejects(resolveLoopback(h), /Nur lokale Adressen/);
});
test('Schema: fehlt, ohne Service, verschachtelt mit Import', () => {
  const empty = mkdtempSync(join(tmpdir(), 'bh-proto-'));
  assert.deepEqual(findProtoFiles(empty), []);
  assert.throws(() => loadGameService(empty), (e) => e instanceof SchemaError && /Keine Schema-Datei gefunden/.test(e.message));
  assert.throws(() => loadGameService(join(FIXTURES, 'noservice')), /Dienst sc\.game\.telemetry\.v1\.GameTelemetryService fehlt/);
  assert.deepEqual(findProtoFiles(FIXTURE_PROTO), ['sc/game/telemetry/v1/bh_api.proto', 'sc/game/telemetry/v1/bh_types.proto']);
  assert.equal(typeof loadGameService(FIXTURE_PROTO), 'function');
});
test('gRPC-Quelle: verbindet, liefert Rohframes in snake_case, Spielende -> searching, stop räumt auf', async () => {
  const game = await startFakeGame();
  const client = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port: game.port });
  const src = createGrpcSource({ client, log: silentLog, backoff: () => 30 });
  const frames = []; const stats = [];
  src.start((f) => frames.push(f), (s) => stats.push(s));
  await until(() => frames.length >= 3);
  assert.equal(frames[0].vehicle.state.class_name, 'AEGS_Gladius');
  assert.equal(frames[0].vehicle.state.lights_enabled, undefined); // defaults: false
  assert.deepEqual(stats.map((s) => s.status).slice(0, 2), ['searching', 'connected']);
  await game.close();
  await until(() => stats.at(-1).status === 'searching');
  assert.match(stats.at(-1).reason, /Keine Verbindung zu 127\.0\.0\.1:\d+/);
  await src.stop(); client.close();
});
test('gRPC-Quelle: Spiel startet später -> verbindet von selbst', async () => {
  const probe = await startFakeGame(); const port = probe.port; await probe.close();
  const client = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port });
  const src = createGrpcSource({ client, log: silentLog, backoff: () => 30 });
  const stats = []; src.start(() => {}, (s) => stats.push(s.status));
  await until(() => stats.includes('searching'));
  const game = await startFakeGame({ port });
  await until(() => stats.at(-1) === 'connected');
  await src.stop(); client.close(); await game.close();
});
test('gRPC-Quelle: Dienst nicht aktiv (UNIMPLEMENTED) -> error mit user.cfg-Hinweis', async () => {
  const game = await startFakeGame({ implement: ['ListTriggerableActions'] });
  /* … */ await until(() => stats.at(-1)?.status === 'error');
  assert.match(stats.at(-1).reason, /Telemetrie im Spiel nicht aktiv: user\.cfg prüfen/);
});
test('gRPC-Quelle: kein Schema -> error, LAN-Host -> error ohne Wiederholung', async () => {
  // protoDir leer -> reason /Keine Schema-Datei gefunden/
  // host '192.168.0.10' -> reason /Nur lokale Adressen/, nach 200 ms genau ein error-Status
});
test('gRPC-Quelle: Backoff wächst ohne Spiel, Log nur bei Statuswechsel', async () => {
  const calls = []; const logs = [];
  // backoff: (a) => { calls.push(a); return 10; }, log zählt info/warn; geschlossener Port, 300 ms laufen lassen
  // assert: calls beginnt mit [0, 1, 2], logs.length <= 2
});
```

(`until(fn, ms = 3000)` = kleine Polling-Hilfe im Test, `silentLog` = Logger ohne Ausgabe.)

- [ ] **Step 4: Run to verify it fails** — `npm run build && node --test test/telemetry-grpc.test.mjs` → FAIL (Module fehlen)
- [ ] **Step 5: Implement `game/schema.ts`, `game/loopback.ts`, `game/client.ts`, `telemetry/grpc.ts`** (Client mit `grpc.credentials.createInsecure()`; `lookup` Standard `dns.promises.lookup(host, { all: true })`)
- [ ] **Step 6: Run to verify it passes** — `npm run build && node --test test/telemetry-grpc.test.mjs` → PASS, Prozess endet von selbst (keine offenen Handles)
- [ ] **Step 7: Doku `docs/ANLEITUNG.md`, Abschnitt „Telemetrie (PTU 5.0)“** nach „Einstellungen: Profil LIVE/PTU“: (1) im PTU-Ordner `user.cfg` anlegen/ergänzen mit `server.game.telemetry.enabled = 1` und `server.game.telemetry.trigger.actions.enabled = 1` (zweite Zeile nur für Befehle), Spiel neu starten; im `Game.log` steht dann `Local services server is running on 127.0.0.1:2942`; (2) Schema: Das Tool liefert keine `.proto` mit; der Nutzer legt die Schema-Dateien des Spiels nach `%APPDATA%\BlackHalo\data\controls\proto\` (Unterordner erlaubt, z. B. `sc\game\telemetry\v1\…`), bei `npm start` nach `data\controls\proto\`; (3) Statusmeldungen und was sie heißen; (4) Hinweis: Die Schnittstelle bleibt lokal (nur 127.0.0.1); **nie** `grpc.client.server.external` einschalten; (5) Hinweis: In manchen PTU-Builds ist die Telemetrie vom Spiel abgeschaltet, dann bleibt der Status „sucht“.
- [ ] **Step 8: Testliste ergänzen, `npm test` grün, commit**

```bash
git add package.json package-lock.json src/modules/controls/game src/modules/controls/telemetry/grpc.ts test/fixtures/telemetry test/helpers/fakeGame.mjs test/telemetry-grpc.test.mjs docs/ANLEITUNG.md
git commit -m "feat(controls): gRPC-Telemetriequelle mit Schema aus dem Datenordner, nur Loopback"
```

---

### Task 4: Einbau in Controls (Hub, REST, WS, Service, `state`-Feld, Regeltest)

**Files:**
- Create: `src/modules/controls/telemetry/config.ts`, `src/modules/controls/telemetry/hub.ts`
- Modify: `src/modules/controls/index.ts`, `src/core/types.ts`, `config/default.json`
- Create: `test/controls-telemetry.test.mjs`
- Modify: `package.json`

**Interfaces:**
- Consumes: Task 1 (`normalize`, `parseFieldmap`, `createThrottle`, `BUTTON_STATE_FIELDS`, `DEFAULT_THRESHOLDS`), Task 2 (`createStatusTracker`, `createMockSource`, `TelemetrySource`), Task 3 (`createGameClient`, `createGrpcSource`)
- Produces:

```ts
// core/types.ts
export interface TelemetrySnapshot {
  source: TelemetrySourceKind;
  status: TelemetryStatus;
  reason?: string;
  state: Record<string, unknown>; // Normfelder aus controls/telemetry/model.ts, fehlend = unbekannt
  ageMs: number | null;           // Alter des letzten Frames beim Erstellen der Nachricht
  hz: number;                     // Frames in der letzten Sekunde
  seq: number;                    // steigt mit jeder gesendeten Nachricht
}
export type TelemetryMessage = ({ kind: 'full' } & TelemetrySnapshot) | { kind: 'delta'; seq: number; changed: Record<string, unknown>; removed: string[]; ageMs: number | null };
export interface ControlsTelemetryService { get(): TelemetrySnapshot; onChange(fn: (s: TelemetrySnapshot) => void): () => void }
export const CONTROLS_TELEMETRY_SERVICE = 'controls.telemetry';

// telemetry/config.ts
export interface TelemetryConfig { source: TelemetrySourceKind; grpc: { host: string; port: number }; uiHz: number; mock: { speed: number } }
export function parseTelemetryConfig(raw: unknown): TelemetryConfig;
// Standard: { source: 'off', grpc: { host: '127.0.0.1', port: 2942 }, uiHz: 5, mock: { speed: 1 } }
// Fehler (Error, deutsch): source nicht off|grpc|mock, port nicht 1–65535, uiHz nicht 1–20, speed nicht 1–100, host kein String

// telemetry/hub.ts
export interface TelemetryHub { start(): void; stop(): Promise<void>; snapshot(): TelemetrySnapshot; onChange(fn: (s: TelemetrySnapshot) => void): () => void }
export function createTelemetryHub(opts: {
  kind: TelemetrySourceKind; source: TelemetrySource | null; fieldmap: FieldMap; uiHz: number;
  send(msg: TelemetryMessage): void; clientCount(): number; log: Logger;
  now?: () => number; idleMs?: number /* 2000 */; fullEveryMs?: number /* 5000 */;
}): TelemetryHub;
```

Hub-Regeln: `kind 'off'` → Status `off`, keine Timer, `send` nie. Sonst Tick-Timer alle `1000/uiHz` ms: `tracker.check(now)`, dann bei `clientCount() > 0` `throttle.tick(now)` → `send`, bei `clientCount() === 0` `throttle.reset()`. Frame → `normalize` → bei Änderung `onChange`-Listener (ungedrosselt, nur bei echter Änderung, Fehler im Listener loggen). Statuswechsel → bei `searching`/`error` Stand leeren (`{}`), dann sofort `throttle.reset()` und, falls Clients da, voller Stand senden. `idle` behält den Stand (UI graut aus).

`index.ts`:
- `parseButtons`: optionales `state` (String aus `BUTTON_STATE_FIELDS`, sonst `${where}: state "${state}" ist kein erlaubtes Feld (erlaubt: …)`).
- Fieldmap: `<dataDir>/fieldmap.json`, falls vorhanden und gültig (mindestens ein Feld), sonst die mitgelieferte `data/fieldmap.json` (`ctx.dir`); kaputte eigene Datei → `log.warn`, mitgelieferte nehmen.
- Quelle: `mock` → `createMockSource({ speed })`; `grpc` → `createGrpcSource({ client: createGameClient({ protoDir: join(ctx.dataDir, 'proto'), host, port }) })`; `off` → `null`.
- `GET /api/controls/telemetry` → `{ kind: 'full', ...hub.snapshot() }`; WS-Broadcast `telemetry`; Service `CONTROLS_TELEMETRY_SERVICE`.
- `GET /buttons` zusätzlich `telemetry: cfg.source` und je Button `state`.
- Modulweites `let running: { stop(): Promise<void> } | undefined`; `stop()` stoppt Hub, Quelle, schließt gRPC-Client.
- `config/default.json` → `modules.controls.telemetry = { "source": "off", "grpc": { "host": "127.0.0.1", "port": 2942 }, "uiHz": 5 }`; Buttons bekommen `state`: `landing-gear` → `vehicle.gear`, `lights` → `vehicle.lights`, `quantum` → `vehicle.masterMode` (`scan` ohne `state`).

- [ ] **Step 1: Write the failing tests** in `test/controls-telemetry.test.mjs` (eigener `dataRoot` je Test; PTU-Mock per `settings.json` `{ version: 1, activeProfile: 'ptu', profiles: { ptu: { modules: { controls: { driver: 'keys', telemetry: { source: 'mock' } } } } } }` plus Overrides `modules.controls: { driver: 'mock', telemetry: { mock: { speed: 20 } } }`)

```js
test('Hub (Fake-Uhr): idle nach 2 s, Stand leer bei searching, nichts senden ohne Clients, full bei Statuswechsel', async () => {
  // Fake-Quelle: start(onFrame, onStatus) merkt sich die Callbacks; now() aus Variable; Ticks über hub-interne Timer mit kleinem uiHz? -> stattdessen
  // createTelemetryHub({ ..., uiHz: 20, now: () => clock, clientCount: () => clients }) und echte 50-ms-Ticks abwarten
  // assert: clients = 0 -> sent.length === 0 trotz Frames
  // clients = 1 -> erste Nachricht kind 'full', dann nur 'delta' mit geänderten Feldern
  // clock += 2100 ohne Frame -> nächste Nachricht full mit status 'idle', state unverändert
  // onStatus({status:'searching', reason:'weg'}) -> full mit status 'searching', state {}
  // onChange-Listener wurde bei jeder Stand-Änderung aufgerufen, nie bei unverändertem Frame
});
test('PTU mit Mock-Telemetrie: Controls läuft, GET liefert Stand und Status', async () => {
  // until(snapshot.state['vehicle.gear'] === 'deployed'), assert source 'mock', status 'connected', hz > 0
  // /buttons: telemetry 'mock', landing-gear.state 'vehicle.gear'
});
test('WS controls:telemetry: erst voll, dann gedrosselt (<= uiHz), Deltas nur mit Änderungen', async () => {
  // WS 1,2 s mitschneiden: msgs[0].kind === 'full'; msgs.length <= 5 * 1.2 + 3; jedes delta hat Object.keys(changed).length + removed.length > 0
});
test('später Client: GET voll, spätestens nach 5,5 s ein voller Stand über WS', async () => { /* … */ });
test('Regel: Telemetrie löst nie einen Druck aus', async () => {
  // speed 50 (ganzer Flug in ~1,2 s), WS 1,5 s: zero 'controls:pressed', >= 3 'controls:telemetry'
  for (const f of readdirSync('src/modules/controls/input')) assert.doesNotMatch(readFileSync(join('src/modules/controls/input', f), 'utf8'), /from ['"]\.\.\/telemetry\//);
  for (const f of readdirSync('src/modules/controls/telemetry')) assert.doesNotMatch(readFileSync(join('src/modules/controls/telemetry', f), 'utf8'), /from ['"]\.\.\/input\//);
});
test('LIVE: Controls per local.json an -> wie heute, keine Telemetrie', async () => {
  // keine settings.json; local.json { modules: { controls: { enabled: true, driver: 'mock' } } }
  // GET /telemetry -> { kind: 'full', source: 'off', status: 'off', state: {} , ...}; /buttons telemetry 'off'
  // WS 500 ms: keine Nachricht 'controls:telemetry'
});
test('Button state: Tippfehler -> Modul fällt aus, Meldung nennt den Button', async () => {
  // buttons [{ id: 'g', label: 'G', key: 'n', state: 'vehicle.gears' }] -> failed, /Button #1 \("g"\).*state "vehicle\.gears"/
});
test('Telemetrie-Config ungültig -> klare Meldung; eigene fieldmap.json kaputt -> mitgelieferte', async () => {
  // telemetry.uiHz 99 -> failed /uiHz/; `${dataRoot}/controls/fieldmap.json` = '{kaputt' -> running, Mock-Stand kommt an
});
test('PTU-Standard (grpc, kein Schema): Controls läuft, Status error mit Anleitung', async () => {
  // settings ptu ohne Angaben + Override driver 'mock' -> state running, snapshot.status 'error', reason /Keine Schema-Datei gefunden/
});
```

- [ ] **Step 2: Run to verify it fails** — `npm run build && node --test test/controls-telemetry.test.mjs` → FAIL
- [ ] **Step 3: Implement `telemetry/config.ts`, `telemetry/hub.ts`, Änderungen in `index.ts`, `core/types.ts`, `config/default.json`**
- [ ] **Step 4: Run to verify it passes** — `npm run build && node --test test/controls-telemetry.test.mjs` → PASS
- [ ] **Step 5: Testliste ergänzen, `npm test` grün** (Smoke- und Settings-Tests unverändert grün, Prozess endet ohne offene Timer), **commit**

```bash
git add src/modules/controls src/core/types.ts config/default.json test/controls-telemetry.test.mjs package.json
git commit -m "feat(controls): Telemetrie in Controls mit Drossel, REST, WS, Service und Regeltest"
```

---

### Task 5: Treiber `game-action`, Sperrliste, Button-Feld `action`, PTU-Standard

**Files:**
- Create: `src/modules/controls/input/blocklist.ts`, `src/modules/controls/input/gameActionDriver.ts`, `src/modules/controls/input/actionTransport.ts`
- Modify: `src/modules/controls/input/driver.ts`, `src/modules/controls/input/mockDriver.ts`, `src/modules/controls/input/windowsDriver.ts` (Signatur), `src/modules/controls/index.ts`, `src/core/settings.ts`, `config/default.json`
- Modify: `test/settings.test.mjs`, `test/settings-core.test.mjs`
- Create: `test/game-action.test.mjs`
- Modify: `package.json`, `docs/ANLEITUNG.md`

**Interfaces:**
- Consumes: `GameClient` (Task 3), `backoffMs` (Task 2), `startFakeGame`, `copyProto` (Task 3)
- Produces:

```ts
// input/driver.ts
export interface InputDriver {
  readonly name: string;
  press(combo: KeyCombo, holdMs?: number, action?: string): Promise<void>; // Tasten-Treiber ignorieren action
  /** Aktionsname -> verfügbar; null = noch unbekannt. Nur game-action. */
  availability?(): Record<string, boolean> | null;
  onAvailability?(fn: () => void): () => void;
  stop?(): void | Promise<void>;
}

// input/blocklist.ts
export const BLOCKED_ACTIONS: readonly string[]; // ['v_eject', 'v_emergency_exit', 'v_self_destruct']
export function isBlockedAction(name: string): boolean; // Liste oder (case-insensitive) enthält eject | self_destruct | emergency_exit

// input/actionTransport.ts
export interface ActionTransport {
  list(): Promise<{ name: string; holdable: boolean }[]>;
  trigger(name: string, holdMs?: number): Promise<{ status: string; message?: string }>; // status ohne Präfix, z. B. 'OK'
  close(): void;
}
export function createGrpcActionTransport(client: GameClient, deadlineMs?: number /* 2000 */): ActionTransport;
export function createMockActionTransport(log: Logger, names: string[]): ActionTransport; // listet names, trigger -> OK + log.info

// input/gameActionDriver.ts
export class ActionError extends Error { constructor(message: string, readonly status: number) }
export const TRIGGER_MESSAGES: Record<'UNKNOWN_ACTION' | 'MAP_INACTIVE' | 'RATE_LIMITED' | 'FAILED' | 'HOLD_NOT_ALLOWED' | 'FILTERED', string>;
export function createGameActionDriver(opts: { log: Logger; transport: ActionTransport; refreshMs?: number /* 30000 */; backoff?: (n: number) => number }): InputDriver;
```

Exakte Meldungen und HTTP-Status:

| Fall | HTTP | Meldung |
|---|---|---|
| `UNKNOWN_ACTION` | 409 | `Das Spiel kennt die Aktion „${action}“ nicht (Spielversion geändert?).` |
| `MAP_INACTIVE` | 409 | `Gerade nicht möglich: Die Steuerung dafür ist im Spiel nicht aktiv (z. B. nicht im Pilotensitz).` |
| `RATE_LIMITED` | 429 | `Zu schnell hintereinander: Das Spiel hat den Befehl verworfen. Kurz warten.` |
| `FAILED` | 409 | `Das Spiel konnte die Aktion nicht ausführen.` |
| `HOLD_NOT_ALLOWED` | 409 | `Diese Aktion kann man nicht halten: „hold“ am Knopf entfernen.` |
| `FILTERED` | 409 | `Das Spiel lässt diese Aktion von außen nicht zu.` |
| anderer Status | 409 | `Unbekannte Antwort vom Spiel (${status}).` |
| Spiel nicht erreichbar (`UNAVAILABLE`, `DEADLINE_EXCEEDED`) | 409 | `Spiel nicht erreichbar: Läuft Star Citizen (PTU) mit eingeschalteter Telemetrie?` |
| `SchemaError`/`LoopbackError` | 409 | deren Text |
| Button ohne `action` | 409 | `Für diesen Knopf ist keine Spielaktion hinterlegt (Feld „action“).` |
| gesperrte Aktion (Abwehr in der Tiefe) | 409 | `Aktion „${action}“ ist gesperrt.` |

Treiberverhalten: `press` sendet `TriggerGameAction({ action_name, hold_ms? })`, `hold_ms` nur wenn der Button `hold` hat. Statuspräfix `TRIGGER_GAME_ACTION_STATUS_` abschneiden, Zahlen 1–7 auf Namen abbilden, fehlendes `status` (proto3: 0 steht nicht auf der Leitung) = `UNSPECIFIED`. Verfügbarkeit: `list()` beim Start, Fehler → neuer Versuch nach `backoff(n)`, Erfolg → nächste Abfrage nach `refreshMs`; nach `UNKNOWN_ACTION` sofort neu abfragen; gesperrte Namen sind nie verfügbar. `stop()` löscht Timer und schließt den Transport.

`index.ts`:
- `parseButtons`: optionales `action` (`/^[a-z][a-z0-9_]{1,63}$/`, sonst `${where}: action muss ein Aktionsname sein (z. B. "v_lights")`); `isBlockedAction` → `${where}: Aktion "${action}" ist gesperrt (unwiderruflich)`. Gilt für jeden Treiber.
- `driver: 'game-action'` → `createGameActionDriver` mit Mock-Transport bei `telemetry.source === 'mock'` (Namen = Aktionen der Buttons), sonst gRPC-Transport über **denselben** `GameClient` wie die Telemetrie (bzw. eigenen, wenn `source` `off` ist). Fehlermeldung „noch nicht eingebaut“ entfernen; Liste der verfügbaren Treiber in der Fehlermeldung: `auto, keys, game-action, mock, windows`.
- `press()`: `ActionError` → `{ status: err.status, message: err.message }`. Kein Fallback.
- `/buttons`: je Button `action`, `available` (`true`/`false`, `null` = unbekannt oder Tasten-Treiber).
- WS-Broadcast `availability` (`{ [buttonId]: boolean | null }`) bei jeder Änderung.
- `core/settings.ts`: `DEFAULT_SETTINGS.profiles.ptu.modules.controls.driver = 'game-action'`.
- `config/default.json`: `action` an Standard-Buttons: `landing-gear` → `v_toggle_landing_system`, `lights` → `v_lights`, `quantum` → `v_toggle_qdrive_engagement` (unsicher, im PTU prüfen), `scan` → `v_set_scan_mode`.

- [ ] **Step 1: Write the failing tests** in `test/game-action.test.mjs`, adapt existing tests

```js
test('Sperrliste: fest, case-insensitive, auch Varianten', () => {
  for (const n of ['v_eject', 'V_EJECT', 'v_self_destruct', 'v_emergency_exit', 'v_eject_seat_2']) assert.equal(isBlockedAction(n), true);
  for (const n of ['v_lights', 'v_toggle_landing_system', 'v_power_toggle']) assert.equal(isBlockedAction(n), false);
  assert.ok(Object.isFrozen(BLOCKED_ACTIONS));
});
test('gesperrte Aktion in der Config -> Modul fällt aus (auch mit Treiber keys)', async () => {
  // buttons [{ id: 'boom', label: 'Boom', key: 'b', action: 'v_self_destruct' }], driver 'mock' -> failed, /Button #1 \("boom"\).*gesperrt/
  // action 'v lights' -> failed /action muss ein Aktionsname sein/
});
test('game-action gegen lokales Testspiel: Befehl, hold nur mit hold, Verfügbarkeit', async () => {
  const game = await startFakeGame({ actions: [{ action_name: 'v_toggle_landing_system', category: 'x', holdable: false }] });
  // dataRoot mit copyProto; overrides controls { driver: 'game-action', telemetry: { source: 'off', grpc: { port: game.port } },
  //   buttons: [{ id: 'gear', label: 'Fahrwerk', key: 'n', action: 'v_toggle_landing_system' }, { id: 'ping', label: 'Ping', key: 'p', action: 'v_invoke_ping', hold: 500 }, { id: 'nix', label: 'Nix', key: 'x' }] }
  // POST /press/gear -> 200; game.triggers[0] deepEqual { action_name: 'v_toggle_landing_system' } (kein hold_ms)
  // POST /press/ping -> 200; game.triggers[1].hold_ms === 500
  // POST /press/nix -> 409 /keine Spielaktion hinterlegt/
  // until /buttons: gear.available === true, ping.available === false; driver 'game-action'
});
test('Rückgabecodes -> deutsche Meldungen und HTTP-Status', async () => {
  const table = [['UNKNOWN_ACTION', 409, /kennt die Aktion „v_lights“ nicht/], ['MAP_INACTIVE', 409, /nicht aktiv/], ['RATE_LIMITED', 429, /Zu schnell/],
    ['FAILED', 409, /nicht ausführen/], ['HOLD_NOT_ALLOWED', 409, /nicht halten/], ['FILTERED', 409, /von außen nicht zu/], ['UNSPECIFIED', 409, /Unbekannte Antwort/]];
  // fakeGame.trigger liefert der Reihe nach `TRIGGER_GAME_ACTION_STATUS_${code}`; je Druck Status + error-Text prüfen; WS 'controls:pressed' nur bei OK
});
test('kein Ausweichen auf Tasten: Spiel aus -> 409, kein pressed', async () => {
  // Port eines geschlossenen Testspiels; POST /press/gear -> 409 /Spiel nicht erreichbar/; WS kein 'controls:pressed'; /buttons driver bleibt 'game-action'
});
test('Warteschlange wie heute: 8 gleichzeitig -> 5 durch, 3 abgelehnt', async () => {
  // trigger mit 100 ms Verzögerung; Promise.all(8 Drücke) -> 5x 200, 3x 429 /Zu viele Eingaben/
});
test('Mock-Telemetrie + game-action: Testmodus ohne Spiel', async () => { /* source 'mock' -> POST /press/landing-gear 200, available true */ });
test('Treiber direkt: gesperrte Aktion wird nie gesendet', async () => {
  const sent = []; const d = createGameActionDriver({ log: silentLog, transport: { list: async () => [], trigger: async (n) => (sent.push(n), { status: 'OK' }), close() {} } });
  await assert.rejects(d.press(parseCombo('y'), undefined, 'v_eject'), (e) => e instanceof ActionError && /gesperrt/.test(e.message));
  assert.deepEqual(sent, []); await d.stop();
});
```

Bestehende Tests anpassen: `test/settings.test.mjs` „Profil ptu mit Treiber game-action (noch nicht eingebaut)“ ersetzen durch „Profil ptu mit Standardwerten: Treiber game-action, Controls läuft“ (`/buttons` → `driver: 'game-action'`, `state: 'running'`); den Test „Profil ptu mit Standardwerten: Controls läuft mit Treiber keys“ umbenennen (Treiber jetzt `game-action`). `test/settings-core.test.mjs`: erwartete PTU-Standardwerte `driver: 'keys'` → `'game-action'` (Zeilen mit `moduleLayer()`/`profiles()` für `ptu`; nach Sprachpaket-Update steht weiter kein `driver` in der Datei).

- [ ] **Step 2: Run to verify it fails** — `npm run build && node --test test/game-action.test.mjs test/settings.test.mjs test/settings-core.test.mjs` → FAIL
- [ ] **Step 3: Implement** `blocklist.ts` (`Object.freeze`), `actionTransport.ts`, `gameActionDriver.ts`, Signatur in `driver.ts`/`mockDriver.ts`/`windowsDriver.ts`, `index.ts`, `core/settings.ts`, `config/default.json`
- [ ] **Step 4: Run to verify it passes** — gleicher Befehl → PASS
- [ ] **Step 5: Doku `docs/ANLEITUNG.md`, Abschnitt „Tasten anpassen“** ergänzen: Feld `action` (Aktionsname des Spiels, z. B. `v_lights`), Feld `state` (erlaubte Werte aus `BUTTON_STATE_FIELDS`), `driver` neu `game-action` (Standard unter PTU, Befehle über die Schnittstelle) bzw. `keys`; kein Ausweichen auf Tasten; gesperrte Aktionen (`v_eject`, `v_emergency_exit`, `v_self_destruct` und Varianten) lassen sich nicht eintragen; „nicht verfügbar“ am Knopf = das Spiel bietet die Aktion nicht an. Satz „Ein Knopfdruck ist genau eine Tastenaktion“ erweitern auf „… eine Tastenaktion bzw. ein Befehl“.
- [ ] **Step 6: Testliste ergänzen, `npm test` grün, commit**

```bash
git add src/modules/controls src/core/settings.ts config/default.json test/game-action.test.mjs test/settings.test.mjs test/settings-core.test.mjs package.json docs/ANLEITUNG.md
git commit -m "feat(controls): Treiber game-action mit fester Sperrliste, PTU-Standard game-action"
```

---

### Task 6: Seite Controls: Statuszeile, Instrumente, Zustand am Knopf

**Files:**
- Create: `src/modules/controls/ui/telemetryView.js` (reine Funktionen, **ohne Importe**, in Node testbar)
- Modify: `src/modules/controls/ui/index.js`, `web/shell.css`
- Create: `test/controls-view.test.mjs`
- Modify: `package.json`

**Interfaces:**
- Consumes: `GET /api/controls/telemetry`, WS `controls:telemetry` (`TelemetryMessage`), `controls:availability`, `/buttons` (`telemetry`, `state`, `action`, `available`) aus Task 4/5
- Produces (`telemetryView.js`):

```js
export function applyMessage(snapshot, msg) // full -> neue Kopie; delta -> state gemischt, removed gelöscht, seq/ageMs übernommen; delta ohne snapshot -> snapshot unverändert
export function isLive(snapshot)            // snapshot?.status === 'connected'
export function stateLabel(field, value, state) // Text oder null (unbekannt)
export function buttonState(button, snapshot)   // null wenn !button.state oder snapshot.source === 'off'; sonst { text, tone: 'on'|'off'|'moving'|'unknown' }
export function statusLine(snapshot)            // { text, tone: 'ok'|'warn'|'bad'|'off' }
export function instrumentRows(snapshot)        // [{ id, label, value, tone, stale }] in fester Reihenfolge
```

Texte: Fahrwerk `retracted` EINGEFAHREN / `deploying` FÄHRT AUS / `deployed` AUSGEFAHREN / `retracting` FÄHRT EIN (tone `moving` für die beiden Bewegungen, `on` = ausgefahren); bool-Felder AN/AUS; `landed` GELANDET/IN DER LUFT; `doors` OFFEN/ZU; `doorsLocked` VERRIEGELT/ENTRIEGELT; `masterMode` `nav` + `spooled` → QT BEREIT, sonst NAV / SCM / STEALTH; `spooled` BEREIT/–; unbekannt → `unbekannt` (tone `unknown`). Statuszeile: `connected` „Telemetrie verbunden · {hz} Hz“ (ok), `idle` „Telemetrie: {reason}“ (warn), `searching` „Telemetrie sucht: {reason}“ (warn), `error` „Telemetrie-Fehler: {reason}“ (bad), `off` „Telemetrie aus“ (off). Instrumente (Reihenfolge): Schiff (Hersteller + Name), Modus (SCM/NAV/QT BEREIT), Geschwindigkeit `212 m/s`, Vertikal `+5,0 m/s`, Radarhöhe `1.234 m`, Wasserstoff `80 %`, Quantum `80 %`, Hülle `100 %`, Schilde `90 %`, Fahrwerk/Lichter/Türen, Warnungen (`QDRV, HIT` oder `keine`); Anteile ≤ 1 als Prozent, Zahlen deutsch formatiert; fehlend → `–` mit tone `unknown`; `stale = !isLive(snapshot)`.

Seite: Bei `telemetry === 'off'` bleibt die Seite **genau wie heute** (kein Statusbalken, kein Instrumentenpanel, kein Zustand am Knopf). Sonst: Statuszeile unter dem Seitenkopf (LED-Farbe nach tone); Panel „Instrumente“ (`panel({ idx: 'TM', title: 'Instrumente' })`, Kacheln, ausgegraut wenn `stale`); Knopf zeigt unter dem Label den Zustand (`.key-state`, tone als Klasse, `unbekannt` grau); `available === false` → Meta „nicht verfügbar“, Knopf `aria-disabled="true"`, Klick zeigt die Meldung statt zu senden; unter `game-action` zeigt die Keycap den Aktionsnamen klein statt der Taste und das Log die Aktion. Erst `GET /api/controls/telemetry`, dann WS-Nachrichten über `applyMessage`; nach WS-Neuverbindung (Shell lädt das Modul neu) wieder GET.

- [ ] **Step 1: Write the failing tests** in `test/controls-view.test.mjs` (Import `../dist/modules/controls/ui/telemetryView.js`)

```js
const live = { source: 'mock', status: 'connected', state: { 'vehicle.gear': 'deployed', 'vehicle.lights': false, 'vehicle.masterMode': 'nav', 'vehicle.spooled': true, 'vehicle.speed': 212.4, 'vehicle.quantumFuel': 0.8 }, hz: 20, seq: 1, ageMs: 10 };
test('Knopf-Zustand: Texte, unbekannt, source off -> nichts', () => {
  assert.deepEqual(buttonState({ state: 'vehicle.gear' }, live), { text: 'AUSGEFAHREN', tone: 'on' });
  assert.deepEqual(buttonState({ state: 'vehicle.lights' }, live), { text: 'AUS', tone: 'off' });
  assert.deepEqual(buttonState({ state: 'vehicle.masterMode' }, live), { text: 'QT BEREIT', tone: 'on' });
  assert.deepEqual(buttonState({ state: 'vehicle.doors' }, live), { text: 'unbekannt', tone: 'unknown' });
  assert.deepEqual(buttonState({ state: 'vehicle.gear' }, { ...live, status: 'idle' }), { text: 'unbekannt', tone: 'unknown' });
  assert.equal(buttonState({ state: 'vehicle.gear' }, { ...live, source: 'off', status: 'off' }), null);
  assert.equal(buttonState({}, live), null);
  assert.equal(stateLabel('vehicle.gear', 'deploying'), 'FÄHRT AUS');
});
test('applyMessage: full ersetzt, delta mischt und entfernt', () => {
  const s = applyMessage(null, { kind: 'full', ...live });
  const d = applyMessage(s, { kind: 'delta', seq: 2, changed: { 'vehicle.speed': 5 }, removed: ['vehicle.lights'], ageMs: 3 });
  assert.equal(d.state['vehicle.speed'], 5); assert.equal('vehicle.lights' in d.state, false); assert.equal(d.seq, 2);
  assert.equal(s.state['vehicle.speed'], 212.4); // keine Mutation
});
test('Instrumente: Formate, fehlend, ausgegraut nur nach Server-Status', () => {
  const rows = Object.fromEntries(instrumentRows(live).map((r) => [r.id, r]));
  assert.equal(rows.speed.value, '212 m/s'); assert.equal(rows.quantumFuel.value, '80 %');
  assert.equal(rows.hydrogenFuel.value, '–'); assert.equal(rows.hydrogenFuel.tone, 'unknown');
  assert.equal(rows.speed.stale, false);
  assert.ok(instrumentRows({ ...live, status: 'idle' }).every((r) => r.stale));
});
test('Statuszeile', () => {
  assert.deepEqual(statusLine(live), { text: 'Telemetrie verbunden · 20 Hz', tone: 'ok' });
  assert.deepEqual(statusLine({ ...live, status: 'error', reason: 'Keine Schema-Datei gefunden: x' }), { text: 'Telemetrie-Fehler: Keine Schema-Datei gefunden: x', tone: 'bad' });
});
```

- [ ] **Step 2: Run to verify it fails** — `npm run build && node --test test/controls-view.test.mjs` → FAIL
- [ ] **Step 3: Implement `telemetryView.js`, `ui/index.js`, CSS in `web/shell.css`** (neben den `.key`-Regeln; Klassen `.tm-status`, `.inst-grid`, `.inst`, `.inst.is-stale`, `.key-state`, `.key[aria-disabled="true"]`; Handy-Breakpoint wie bei `.keys`)
- [ ] **Step 4: Run to verify it passes** — gleicher Befehl → PASS
- [ ] **Step 5: Sichtprüfung mit Playwright**

Im Scratchpad ein Startskript `serve.mjs`: `startApp` mit `dataRoot` = frischer Temp-Ordner, `settings.json` PTU mit `telemetry.source: 'mock'`, Overrides `{ server: { host: '127.0.0.1', port: 4123 }, modules: { controls: { driver: 'game-action', telemetry: { mock: { speed: 2 } } } } }`. Dann `shot.cjs`:

```js
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  for (const [name, w, h] of [['desktop', 1280, 900], ['phone', 390, 844]]) {
    const p = await b.newPage({ viewport: { width: w, height: h } });
    await p.goto('http://127.0.0.1:4123/#controls'); await p.waitForTimeout(12000); // Mock steht dann im Flug
    await p.screenshot({ path: `controls-${name}.png`, fullPage: true });
  }
  await b.close();
})();
```

Run: `node serve.mjs &` dann `node shot.cjs` (falls `require('playwright')` scheitert: `NODE_PATH=$(npm root -g) node shot.cjs`). Screenshots ansehen. Expected: Statuszeile grün „verbunden“, Instrumente gefüllt, Knöpfe zeigen „EINGEFAHREN“/„AN“, nichts überlappt am Handy. Zusätzlich LIVE-Gegenprobe (ohne `settings.json`, `local.json` Controls an, Treiber `mock`): Seite sieht aus wie vor dem Plan.

- [ ] **Step 6: Testliste ergänzen, `npm test` grün, commit**

```bash
git add src/modules/controls/ui web/shell.css test/controls-view.test.mjs package.json
git commit -m "feat(controls): Statuszeile, Instrumente und Zustand am Knopf"
```

---

### Task 7: Schiffsansicht mit eigenen SVG-Umrissen

**Files:**
- Create: `src/modules/controls/telemetry/ships.ts`, `src/modules/controls/data/ships/index.json`, `src/modules/controls/data/ships/QUELLEN.md`
- Create: `src/modules/controls/ui/ships/outlines/{snub,small,medium,large,capital}.svg`, `src/modules/controls/ui/shipView.js`
- Modify: `src/modules/controls/telemetry/hub.ts`, `src/modules/controls/index.ts`, `src/core/types.ts`, `src/modules/controls/ui/telemetryView.js`, `src/modules/controls/ui/index.js`, `web/shell.css`
- Create: `test/ships.test.mjs`
- Modify: `package.json`

**Interfaces:**
- Consumes: `ShipState` (Task 1), Hub (Task 4), `telemetryView.js` (Task 6)
- Produces:

```ts
// core/types.ts
export type ShipSizeClass = 'snub' | 'small' | 'medium' | 'large' | 'capital';
export interface ShipInfo { key: string | null; label: string; size: ShipSizeClass | null; image: string; known: boolean; source?: string; license?: string }
// TelemetrySnapshot bekommt: ship: ShipInfo | null
// TelemetryMessage delta bekommt optional: ship?: ShipInfo | null (nur wenn geändert)

// telemetry/ships.ts
export interface ShipIndex { outlines: Record<ShipSizeClass, string>; ships: Record<string, { size: ShipSizeClass; image: string | null; label?: string; source?: string; license?: string }> }
export function parseShipIndex(raw: unknown, uiDir: string, warn?: (m: string) => void): ShipIndex; // Bildpfade relativ zu ui/ships; nur /^[A-Za-z0-9_\-\/]+\.(svg|png|webp|jpg)$/ ohne '..'; Datei muss existieren, sonst image null
export function loadShipIndex(file: string, uiDir: string, warn?: (m: string) => void): ShipIndex;
export function resolveShip(state: ShipState, index: ShipIndex): ShipInfo | null;
// null ohne className und ohne name; Schlüssel = className, sonst name; Suche: exakt, dann ohne Groß/klein, dann längster Präfix an '_'-Grenze ("AEGS_Gladius_PIR" -> "AEGS_Gladius")
// image-URL: `/modules/controls/ships/${datei}`; ohne eigenes Bild -> Umriss der Größe; unbekanntes Schiff -> known false, size null, Umriss 'medium'
// label: `${manufacturer} ${name}` (vorhandene Teile), sonst index.label, sonst key
```

`data/ships/index.json`: `{ "version": 1, "note": "Klassennamen aus öffentlicher Community-Doku, außer AEGS_Gladius ungeprüft", "outlines": { "snub": "outlines/snub.svg", … }, "ships": { … } }` mit Startliste (alle `image: null`): `AEGS_Gladius` small, `ANVL_Arrow` small, `RSI_Aurora_MR` small, `MISC_Prospector` small, `ORIG_85X` snub, `DRAK_Cutlass_Black` medium, `MISC_Freelancer` medium, `CRUS_C2` large, `ANVL_Carrack` large, `RSI_Polaris` capital, `AEGS_Idris` capital. `QUELLEN.md`: Umrisse eigene Arbeit (Projektlizenz); Fan-Kit-Bilder erst nach geklärter Vereinbarung, je Bild Quelle und Lizenz in `index.json` und hier eintragen.

SVG-Umrisse: eigene Draufsichten, `viewBox="0 0 400 240"`, nur Linien (`stroke="currentColor"`, `fill="none"`, Strichstärke 2), Größe je Klasse erkennbar verschieden, ohne Texte; Farbe kommt aus CSS (Amber).

Hub: `opts.resolveShip?: (s: ShipState) => ShipInfo | null`; Schiff bei jeder Stand-Änderung neu bestimmen; leerer Stand → `ship: null`.

UI (`telemetryView.js` ergänzen, ohne Importe):

```js
export function shipPanel(snapshot) // { mode: 'hint', text } | { mode: 'ship', title, image, size, known, stale }
// source off -> null (keine Ansicht); status searching/error/off -> hint 'Keine Telemetrie: {reason}'; connected/idle ohne ship -> hint 'Kein Schiff erkannt (zu Fuß oder nicht im Sitz)'
// idle mit ship -> mode 'ship', stale true; unbekanntes Schiff -> title mit Zusatz ' (nicht in der Liste)'
export function shipFields(snapshot) // [{ id, label, text, tone }] für Fahrwerk, Lichter, Türen, Boost, Modus, Gelandet (Texte wie stateLabel)
```

`shipView.js` (DOM, importiert `/ui.js` und `./telemetryView.js`): `createShipView() -> { el, update(snapshot) }`: Panel „Schiff“ (`panel({ idx: 'SH', title: 'Schiff' })`), Bild in der Mitte (`<img alt="{title}">`, ausgegraut wenn `stale`), Zustandsfelder links/rechts darum (am Handy darunter), darunter die Knopfleiste (`.keys` wird bei aktiver Telemetrie in dieses Panel gehängt). Nie ein altes Bild stehen lassen: bei `hint` Bild entfernen.

- [ ] **Step 1: Write the failing tests** in `test/ships.test.mjs`

```js
test('resolveShip: exakt, Groß/klein, Präfix, unbekannt, ohne Schiff', () => {
  const idx = loadShipIndex(INDEX_FILE, UI_DIR);
  assert.deepEqual(resolveShip({ 'vehicle.className': 'AEGS_Gladius', 'vehicle.name': 'Gladius', 'vehicle.manufacturer': 'Aegis Dynamics' }, idx),
    { key: 'AEGS_Gladius', label: 'Aegis Dynamics Gladius', size: 'small', image: '/modules/controls/ships/outlines/small.svg', known: true });
  assert.equal(resolveShip({ 'vehicle.className': 'aegs_gladius' }, idx).key, 'AEGS_Gladius');
  assert.equal(resolveShip({ 'vehicle.className': 'AEGS_Gladius_PIR' }, idx).key, 'AEGS_Gladius');
  const u = resolveShip({ 'vehicle.className': 'XNAA_SanTokYai' }, idx);
  assert.equal(u.known, false); assert.equal(u.size, null); assert.equal(u.image, '/modules/controls/ships/outlines/medium.svg');
  assert.equal(resolveShip({ 'actor.locomotion': 'onFoot' }, idx), null);
});
test('Schiffsindex: fehlende Datei -> Umriss, unsichere Pfade abgelehnt, neue Datei ohne Codeänderung', () => {
  const ui = mkdtempSync(join(tmpdir(), 'bh-ships-')); mkdirSync(join(ui, 'outlines'));
  for (const s of ['snub', 'small', 'medium', 'large', 'capital']) writeFileSync(join(ui, 'outlines', `${s}.svg`), '<svg/>');
  const raw = { version: 1, outlines: { snub: 'outlines/snub.svg', small: 'outlines/small.svg', medium: 'outlines/medium.svg', large: 'outlines/large.svg', capital: 'outlines/capital.svg' },
    ships: { A_One: { size: 'small', image: 'a_one.png' }, B_Two: { size: 'large', image: '../../secret.png' } } };
  const warns = []; let idx = parseShipIndex(raw, ui, (w) => warns.push(w));
  assert.equal(resolveShip({ 'vehicle.className': 'A_One' }, idx).image, '/modules/controls/ships/outlines/small.svg');
  assert.equal(idx.ships.B_Two.image, null); assert.ok(warns.length >= 1);
  writeFileSync(join(ui, 'a_one.png'), 'x'); idx = parseShipIndex(raw, ui);
  assert.equal(resolveShip({ 'vehicle.className': 'A_One' }, idx).image, '/modules/controls/ships/a_one.png');
});
test('Mock + Schiffsansicht: snapshot.ship und Umriss-Datei werden ausgeliefert', async () => {
  // PTU-Mock (speed 20); until snapshot.ship?.key === 'AEGS_Gladius'; GET ship.image -> 200, content-type /svg/
  // alle fünf Umrisse unter /modules/controls/ships/outlines/*.svg -> 200
});
test('shipPanel/shipFields: Hinweise, ausgegraut, nie altes Schiff', async () => {
  const { shipPanel } = await import('../dist/modules/controls/ui/telemetryView.js');
  const ship = { key: 'AEGS_Gladius', label: 'Aegis Dynamics Gladius', size: 'small', image: '/x.svg', known: true };
  assert.equal(shipPanel({ source: 'off', status: 'off', state: {}, ship: null }), null);
  assert.deepEqual(shipPanel({ source: 'grpc', status: 'searching', reason: 'weg', state: {}, ship: null }), { mode: 'hint', text: 'Keine Telemetrie: weg' });
  assert.equal(shipPanel({ source: 'mock', status: 'connected', state: { 'actor.locomotion': 'onFoot' }, ship: null }).text, 'Kein Schiff erkannt (zu Fuß oder nicht im Sitz)');
  assert.equal(shipPanel({ source: 'mock', status: 'idle', state: {}, ship }).stale, true);
  assert.equal(shipPanel({ source: 'mock', status: 'searching', reason: 'weg', state: {}, ship }).mode, 'hint');
});
```

- [ ] **Step 2: Run to verify it fails** — `npm run build && node --test test/ships.test.mjs` → FAIL
- [ ] **Step 3: Implement** `ships.ts`, Index, `QUELLEN.md`, SVGs, Hub-/Typ-/`index.ts`-Änderung (`loadShipIndex(join(ctx.dir, 'data/ships/index.json'), join(ctx.dir, 'ui/ships'))`), `shipPanel`/`shipFields`, `shipView.js`, CSS (`.ship-*`)
- [ ] **Step 4: Run to verify it passes** — gleicher Befehl → PASS
- [ ] **Step 5: Sichtprüfung mit Playwright** wie Task 6 Step 5 (Screenshots bei 1 s = „Kein Schiff erkannt“ und bei 12 s = Gladius-Umriss mit Zustandsfeldern und Knopfleiste darunter, Desktop und Handy). Expected: Umriss amber im Panel, Felder lesbar, Hinweis bei zu Fuß, kein altes Bild nach Statuswechsel.
- [ ] **Step 6: Testliste ergänzen, `npm test` grün, commit**

```bash
git add src/modules/controls src/core/types.ts web/shell.css test/ships.test.mjs package.json
git commit -m "feat(controls): Schiffsansicht mit eigenen Umrissen je Größenklasse"
```

---

### Task 8: Doku (Entscheidungen, Entwickler-Struktur)

**Files:**
- Modify: `docs/PROJEKT-BRIEFING.md`, `docs/ENTWICKLUNG.md`

**Interfaces:**
- Consumes: Ergebnisse von Task 1–7
- Produces: nichts für Code

- [ ] **Step 1: `docs/PROJEKT-BRIEFING.md`, Abschnitt „Entscheidungen“** ergänzen: Telemetrie nur in Controls (kein eigenes Modul), intern `telemetry/` (lesen) und `input/` (drücken) getrennt, Regeltest; „Nur anzeigen, nie steuern“ gilt auch für Telemetrie (1 Klick = 1 Befehl); unter PTU Befehle über `TriggerGameAction`, Tasten umschaltbar, kein automatisches Ausweichen; feste Sperrliste im Code; nur Loopback; Schema legt der Nutzer ab (keine Community-`.proto` im Repo); Schiffsbilder später aus dem Fan Kit nach geklärter Vereinbarung, bis dahin eigene Umrisse; Merge nach `main` erst nach PTU-Test. Abschnitt „Stand“ um einen Eintrag mit Datum 2026-12-02 ergänzen.
- [ ] **Step 2: `docs/ENTWICKLUNG.md`, Abschnitt „Controls“** ergänzen: Ordner `telemetry/`, `input/`, `game/`, `data/fieldmap.json` (Format, eigene Datei unter `<dataDir>/fieldmap.json` überstimmt), `data/ships/index.json` (Bild hinzufügen: Datei nach `ui/ships/`, Eintrag mit Quelle/Lizenz), Mock-Quelle (`telemetry.source: "mock"`, `telemetry.mock.speed`), Testserver `test/helpers/fakeGame.mjs` mit eigener Test-Proto, Recherche-Quellen aus diesem Plan.
- [ ] **Step 3: Verify** — `npm test` → alles grün; `git diff --stat` zeigt nur die zwei Doku-Dateien.
- [ ] **Step 4: Commit**

```bash
git add docs/PROJEKT-BRIEFING.md docs/ENTWICKLUNG.md
git commit -m "docs: Entscheidungen und Entwickler-Struktur für Controls mit Telemetrie"
```
