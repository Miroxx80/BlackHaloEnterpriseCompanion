# Zentrale Einstellungen (Profile LIVE/PTU) – Umsetzungsplan (Plan 1)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eine zentrale Einstellung im Kern mit den Profilen `live` und `ptu`, die beim Start über die Config der Module gelegt wird, eine Seite „Einstellungen“, ein Profil-Chip in der Shell, Neustart beim Profilwechsel und ehrliche Hinweis-Chips in Mining und Navigation.

**Architecture:** `src/core/settings.ts` liest/prüft/schreibt `<dataRoot>/core/settings.json` und stellt den Service `core.settings` bereit, bevor Module starten. `loadConfig` bekommt eine Profil-Ebene zwischen `default.json` und `local.json`. Ein Profilwechsel speichert und ruft `requestRestart` (Option von `startApp`): unter `npm start` startet `src/core/runner.ts` die App im selben Prozess neu, in der Desktop-App meldet `serverEntry.ts` dem Supervisor `restart-request`. Das Modul `src/modules/settings` liefert REST, WS `settings:changed` und die Seite.

**Tech Stack:** Node ≥ 20, TypeScript (ESM, `.js`-Importe), Fastify 5, `@fastify/websocket`, Frontend ohne Build (`web/*.js`), Tests mit `node --test` gegen `dist/`.

**Spec:** `docs/superpowers/specs/2026-12-02-einstellungen-telemetrie-design.md` (dieser Plan: Abschnitte 1, 2, 5, 6 und „Entscheidungen des Teamleiters“; Telemetrie/Treiber-Logik ist Plan 2)

## Global Constraints

- Ohne `data/core/settings.json` verhält sich alles wie heute: Profil `live`, Controls `disabled`, keine Datei wird geschrieben, alle bestehenden Tests bleiben grün.
- Config-Reihenfolge (spätere gewinnen): `config/default.json` → **Profil** (`profiles[active].modules`) → `local.json` → Umgebungsvariablen → Overrides.
- Profil-Standardwerte (exakt):
  - `live`: `{ "languagePack": "standard", "modules": { "controls": { "enabled": false, "telemetry": { "source": "off" } } } }` (kein `driver`: LIVE behält `driver: "auto"` aus `default.json`)
  - `ptu`: `{ "languagePack": "standard", "modules": { "controls": { "enabled": true, "driver": "keys", "telemetry": { "source": "grpc", "grpc": { "port": 2942 } } } } }`
- PTU-Standardtreiber ist in Plan 1 `keys`, weil `game-action` erst mit Plan 2 kommt. Plan 2 stellt den Standard auf `game-action` um.
- **Die Datei speichert nur Werte, die der Nutzer selbst gesetzt hat** (plus `version`, `activeProfile`). Fehlende Felder kommen beim Laden aus den Standardwerten im Code. So greift ein geänderter Standard (z. B. Plan 2: PTU-Treiber `game-action`) auch bei Nutzern, die schon eine Datei haben. Test in Task 1: nach `update('ptu', { languagePack: 'standard' })` enthält die Datei kein `driver`.
- Erlaubte Werte stehen fest im Code (`CHANNELS`); ungültige Werte werden beim Laden feldweise auf den Profil-Standard gesetzt, nie übernommen. `starstrings` nur unter `live`.
- Schreiben atomar: `<file>.tmp` schreiben, dann `renameSync` (Muster `src/modules/dev/index.ts`).
- Rolle `hub`: keine Profil-Ebene, Service liefert Standardwerte, `update`/`switchProfile` werden abgelehnt, Modul `settings` nur `roles: ['companion']`.
- `local.json` überstimmt das Profil; die Seite zeigt den Schalter gesperrt („festgelegt in local.json“) und schreibt nie in `local.json`. Env und Overrides zählen nicht als Herkunft.
- Der Event-Bus merkt sich nichts; die Shell-API (`createApi`) hört nur `<modul>:…`. Wer den Profilstand braucht, holt ihn per REST bzw. über `api.profile()`/`api.onProfile()` (Task 5).
- Jede neue Testdatei wird im `test`-Skript in `package.json` eingetragen (Liste einzeln).
- Texte für Nutzer auf Deutsch, Bezeichner Englisch. Keine Emojis, Icons aus `web/icons.js`.
- Abnahme: `npm run build` und `npm test` grün.

## Review Focus

1. **Entwickler mit eigenem `data/core/settings.json` auf PTU startet `npm test`** → Tests hängen nicht vom Profil des Entwicklers ab (Smoke-Test bekommt einen eigenen `dataRoot`; Test in Task 2).
2. **Handbearbeitete `settings.json` mit falschen Typen** (`"port": "2942"`, `ptu` + `starstrings`, `activeProfile: "PU"`, `version: 2`) → kein Absturz, feldweise Standard, nichts davon übernommen (Test in Task 1).
3. **Doppelklick auf den Profilumschalter / zwei Geräte schalten gleichzeitig** → genau ein Neustart (Sperre im Service, Test in Task 1 und Task 4).
4. **Neustart, während Handy/Tablet per WebSocket verbunden sind** → Neustart läuft durch, alte Verbindung wird geschlossen, neue App antwortet (Test in Task 4).
5. **Ungültige Eingaben von der Seite** (Port `0`/`70000`/`"abc"`, Treiber `game-action` unter LIVE, unbekannter Schlüssel) → HTTP 400 mit deutscher Meldung, nichts gespeichert (Test in Task 3).

---

## Dateistruktur

| Datei | Aufgabe |
|---|---|
| `src/core/types.ts` (ändern) | Typen und Konstante `CORE_SETTINGS_SERVICE` |
| `src/core/settings.ts` (neu) | `CHANNELS`, Standardwerte, `sanitizeSettings`, `createCoreSettings` (Laden, Prüfen, Speichern, Neustart-Anforderung) |
| `src/core/config.ts` (ändern) | Profil-Ebene, `localModuleSwitches` |
| `src/core/app.ts` (ändern) | Service bereitstellen, Profil in `/api/modules` und `core:hello`, Option `requestRestart` |
| `src/core/runner.ts` (neu) | Neustart im selben Prozess (`npm start`) |
| `src/main.ts` (ändern) | nutzt `createRunner` |
| `src/desktop/protocol.ts`, `serverEntry.ts`, `supervisor.ts` (ändern) | `restart-request` |
| `src/modules/controls/index.ts` (ändern) | Treiber `keys` = `auto`; `game-action` mit klarer Meldung (bis Plan 2) |
| `src/modules/settings/index.ts`, `ui/index.js` (neu) | REST, WS, Seite |
| `web/shell.js`, `web/index.html`, `web/shell.css`, `web/icons.js`, `web/ui.js` (ändern) | `api.patch`, `api.profile()`, `api.onProfile()`, Profil-Chip, Icon `settings`, `hintChip` |
| `web/profileHints.js` (neu) | reine Funktionen `profileLabel`, `profileHints` (ohne Importe, in Node testbar) |
| `src/modules/mining/ui/index.js`, `src/modules/navigation/ui/index.js` (ändern) | Hinweis-Chips im Seitenkopf |
| `test/settings-core.test.mjs`, `test/settings.test.mjs`, `test/restart.test.mjs`, `test/profile-hints.test.mjs` (neu) | Tests |
| `test/smoke.test.mjs`, `package.json`, `docs/ENTWICKLUNG.md`, `docs/ANLEITUNG.md` (ändern) | Modulliste, Testliste, Doku |

---

### Task 1: Kern-Einstellungen (`src/core/settings.ts`)

**Files:**
- Modify: `src/core/types.ts` (am Ende des Abschnitts zu `DEV_SETTINGS_SERVICE` einfügen)
- Create: `src/core/settings.ts`
- Create: `test/settings-core.test.mjs`
- Modify: `package.json` (Skript `test`: `test/settings-core.test.mjs` anhängen)

**Interfaces:**
- Consumes: `Role`, `Logger` aus `src/core/types.ts`
- Produces (in `types.ts`):

```ts
export type ProfileId = 'live' | 'ptu';
export type LanguagePack = 'standard' | 'starstrings';
export type ControlsDriver = 'game-action' | 'keys';
export type TelemetrySourceKind = 'off' | 'grpc' | 'mock';
export interface TelemetrySettings { source: TelemetrySourceKind; grpc?: { port: number } }
export interface ControlsProfile { enabled: boolean; driver?: ControlsDriver; telemetry: TelemetrySettings }
export interface ProfileSettings { languagePack: LanguagePack; modules: { controls: ControlsProfile } }
export interface SettingsFile { version: 1; activeProfile: ProfileId; profiles: Record<ProfileId, ProfileSettings> }
/** Aufgelöstes Profil, mit dem der Server gerade läuft. */
export interface ResolvedProfile { profile: ProfileId; label: string; channelFolder: string; dataVersion: string; languagePack: LanguagePack; telemetry: TelemetrySettings }
export interface ProfileView {
  id: ProfileId; label: string; channelFolder: string; dataVersion: string;
  languagePack: LanguagePack; languagePacks: LanguagePack[]; drivers: ControlsDriver[]; telemetrySources: TelemetrySourceKind[];
  modules: { controls: { enabled: boolean; enabledSource: 'profile' | 'local'; driver: ControlsDriver; telemetry: TelemetrySettings } };
}
export interface SettingsView { active: ProfileId; running: ProfileId; restartAvailable: boolean; current: ResolvedProfile; profiles: ProfileView[] }
export interface ProfilePatch { languagePack?: unknown; modules?: { controls?: { enabled?: unknown; driver?: unknown; telemetry?: { source?: unknown; grpc?: { port?: unknown } } } } }
export interface CoreSettingsService {
  get(): ResolvedProfile;
  profiles(): SettingsView;
  update(profileId: string, patch: ProfilePatch): { restart: boolean };
  switchProfile(id: string): { restart: boolean };
  onChange(fn: (p: ResolvedProfile) => void): () => void;
}
export const CORE_SETTINGS_SERVICE = 'core.settings';
```

- Produces (in `settings.ts`):
  - `export const CHANNELS: Record<ProfileId, { label: string; channelFolder: string; dataVersion: string; languagePacks: LanguagePack[]; drivers: ControlsDriver[]; telemetrySources: TelemetrySourceKind[] }>` mit `live: { label: 'LIVE', channelFolder: 'LIVE', dataVersion: '4.10', languagePacks: ['standard','starstrings'], drivers: ['keys'], telemetrySources: ['off'] }`, `ptu: { label: 'PTU', channelFolder: 'PTU', dataVersion: '5.0', languagePacks: ['standard'], drivers: ['game-action','keys'], telemetrySources: ['off','grpc','mock'] }`
  - `export const DEFAULT_SETTINGS: SettingsFile` (Werte aus Global Constraints, `activeProfile: 'live'`)
  - `export const RESTART_REQUIRED: Record<'languagePack' | 'controls.enabled' | 'controls.driver' | 'controls.telemetry', boolean>` = `{ languagePack: false, 'controls.enabled': true, 'controls.driver': true, 'controls.telemetry': true }`
  - `export class SettingsError extends Error {}` (Eingabefehler → HTTP 400)
  - `export function sanitizeSettings(raw: unknown): SettingsFile`
  - `export function createCoreSettings(opts: { role: Role; file: string; localSwitches: Record<string, boolean>; requestRestart?: () => void; restartDelayMs?: number; log: Logger }): { service: CoreSettingsService; moduleLayer(): Record<string, Record<string, unknown>> }`

Regeln, die der Implementierer nicht raten soll:
- `sanitizeSettings`: kein Objekt oder `version !== 1` → `DEFAULT_SETTINGS` (Kopie). Sonst feldweise: `activeProfile` nicht in `CHANNELS` → `'live'`; je Profil `languagePack` nicht in `CHANNELS[id].languagePacks` → Standard des Profils; `enabled` kein Boolean → Standard; `driver` nicht in `CHANNELS[id].drivers` → Standard des Profils (bei `live` weglassen); `telemetry.source` nicht in `telemetrySources` → Standard; `grpc.port` keine ganze Zahl 1–65535 → Standard (2942) bzw. weglassen, wenn der Standard keinen hat; unbekannte Schlüssel fallen weg.
- `createCoreSettings` liest die Datei nur bei `role === 'companion'`. Kaputtes JSON → `log.warn(...)`, Standardwerte, Datei bleibt unangetastet. Ohne Änderung wird nie geschrieben.
- `running` = `activeProfile` beim Erzeugen (fest für die Laufzeit). `get()` liefert `running` mit den aktuellen gespeicherten Werten (Sprachpaket, Telemetrie) dieses Profils.
- `moduleLayer()` = `profiles[running].modules` (Hub: `{}`).
- `profiles().profiles[i].modules.controls`: `enabled` = `localSwitches.controls` wenn gesetzt (dann `enabledSource: 'local'`), sonst Profilwert; `driver` = Profilwert oder `'keys'`.
- `update(profileId, patch)`: unbekanntes Profil, unbekannter Schlüssel, falscher Typ oder Wert außerhalb `CHANNELS` → `SettingsError` mit deutscher Meldung, nichts gespeichert. Erfolgreich: speichern (atomar, `mkdirSync(dirname(file), { recursive: true })`), Listener mit `get()` aufrufen (Fehler eines Listeners loggen, nicht werfen), `restart = profileId === running && ein geänderter Wert mit RESTART_REQUIRED true`. Schreibfehler → `Error` werfen, Zustand im Speicher unverändert.
- `switchProfile(id)`: unbekannt → `SettingsError`; speichern, Listener aufrufen; `restart = id !== running`. Neustart nur anfordern, wenn `requestRestart` gesetzt ist; dann genau einmal pro Laufzeit per `setTimeout(requestRestart, restartDelayMs ?? 100)` (zweiter Aufruf plant nicht erneut). Rückgabe `restart: true` nur, wenn ein Neustart angefordert ist oder schon ansteht.
- Hub: `get()` = Standard `live`, `update`/`switchProfile` werfen `SettingsError('Einstellungen gibt es nur auf dem Companion')`.
- `restartAvailable` in `profiles()` = `!!requestRestart && role === 'companion'`.

- [ ] **Step 1: Failing Tests schreiben** in `test/settings-core.test.mjs` (Import aus `../dist/core/settings.js`, Logger-Stub `{ debug(){}, info(){}, warn(){}, error(){} }`, Datei in `mkdtempSync`):

```js
test('Standard ohne Datei: live wie heute, nichts geschrieben', () => {
  const { service, moduleLayer } = createCoreSettings({ role: 'companion', file, localSwitches: {}, log });
  assert.deepEqual(service.get(), { profile: 'live', label: 'LIVE', channelFolder: 'LIVE', dataVersion: '4.10', languagePack: 'standard', telemetry: { source: 'off' } });
  assert.deepEqual(moduleLayer(), { controls: { enabled: false, telemetry: { source: 'off' } } });
  assert.equal(existsSync(file), false);
});
test('kaputte Datei -> Standard, Datei bleibt unverändert', () => { /* writeFileSync(file,'{kaputt'); get().profile === 'live'; readFileSync(file) === '{kaputt' */ });
test('ungültige Werte feldweise auf Standard', () => {
  const s = sanitizeSettings({ version: 1, activeProfile: 'ptu', profiles: { ptu: { languagePack: 'starstrings', modules: { controls: { enabled: 'ja', driver: 'turbo', telemetry: { source: 'grpc', grpc: { port: '2942' } }, extra: 1 } } }, live: { languagePack: 'starstrings' } } });
  assert.equal(s.activeProfile, 'ptu');
  assert.deepEqual(s.profiles.ptu, DEFAULT_SETTINGS.profiles.ptu);
  assert.equal(s.profiles.live.languagePack, 'starstrings');
  assert.deepEqual(sanitizeSettings({ version: 2, activeProfile: 'ptu' }), DEFAULT_SETTINGS);
  assert.equal(sanitizeSettings({ version: 1, activeProfile: 'PU' }).activeProfile, 'live');
});
test('update: PTU + StarStrings abgelehnt, nichts gespeichert', () => { /* assert.throws(() => service.update('ptu', { languagePack: 'starstrings' }), SettingsError); existsSync(file) === false */ });
test('update: LIVE-Sprachpaket ohne Neustart, Listener bekommt neuen Stand, atomar gespeichert', () => {
  // r = service.update('live', { languagePack: 'starstrings' }) -> r.restart === false
  // Listener aufgerufen mit get().languagePack === 'starstrings'; JSON.parse(readFileSync(file)).profiles.live.languagePack === 'starstrings'; existsSync(file + '.tmp') === false
});
test('update: Port/Treiber/unbekannte Schlüssel geprüft', () => {
  for (const patch of [{ modules: { controls: { telemetry: { grpc: { port: 0 } } } } }, { modules: { controls: { telemetry: { grpc: { port: 70000 } } } } }, { modules: { controls: { telemetry: { grpc: { port: 'abc' } } } } }, { foo: 1 }]) assert.throws(() => service.update('ptu', patch), SettingsError);
  assert.throws(() => service.update('live', { modules: { controls: { driver: 'game-action' } } }), SettingsError);
  assert.throws(() => service.update('live', { modules: { controls: { telemetry: { source: 'grpc' } } } }), SettingsError);
});
test('switchProfile: speichert, fordert genau einen Neustart an', async () => {
  let calls = 0;
  const { service } = createCoreSettings({ role: 'companion', file, localSwitches: {}, log, requestRestart: () => calls++, restartDelayMs: 0 });
  assert.deepEqual(service.switchProfile('ptu'), { restart: true });
  assert.deepEqual(service.switchProfile('ptu'), { restart: true });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls, 1);
  assert.equal(service.get().profile, 'live', 'läuft bis zum Neustart mit dem alten Profil');
  assert.equal(service.profiles().active, 'ptu');
  assert.equal(service.profiles().running, 'live');
});
test('switchProfile ohne requestRestart: gespeichert, restart false', () => { /* restartAvailable false */ });
test('update am laufenden Profil: Controls-Schalter verlangt Neustart, anderes Profil nicht', () => { /* running live: update('live',{modules:{controls:{enabled:true}}}).restart === true; update('ptu',{...enabled:false}).restart === false */ });
test('local.json-Schalter: Herkunft local', () => { /* localSwitches: { controls: true } -> profiles().profiles[0].modules.controls deepEqual { enabled: true, enabledSource: 'local', driver: 'keys', telemetry: { source: 'off' } } */ });
test('Hub: Standard, Änderungen abgelehnt, Datei nicht gelesen', () => { /* Datei mit activeProfile ptu; role 'hub' -> get().profile 'live', moduleLayer() {} , update/switchProfile throw SettingsError */ });
```

- [ ] **Step 2: Test laufen lassen, muss fehlschlagen**

Run: `npm run build && node --test test/settings-core.test.mjs`
Expected: FAIL (`Cannot find module .../dist/core/settings.js`)

- [ ] **Step 3: Typen in `src/core/types.ts` und `src/core/settings.ts` implementieren** (Regeln oben; Schreiben wie `dev/index.ts`: `writeFileSync(tmp, JSON.stringify(next, null, 2)); renameSync(tmp, file)`; vor dem Speichern `structuredClone`, erst nach erfolgreichem Schreiben übernehmen).

- [ ] **Step 4: Test laufen lassen, muss bestehen**

Run: `npm run build && node --test test/settings-core.test.mjs`
Expected: PASS, alle Tests

- [ ] **Step 5: `test/settings-core.test.mjs` im `test`-Skript von `package.json` anhängen, `npm test` grün**

- [ ] **Step 6: Commit**

```bash
git add src/core/types.ts src/core/settings.ts test/settings-core.test.mjs package.json
git commit -m "feat(core): zentrale Einstellungen mit Profilen live/ptu"
```

---

### Task 2: Profil-Ebene in der Config und Einbau in den Kern

**Files:**
- Modify: `src/core/config.ts` (`loadConfig`, neue Funktion `localModuleSwitches`, Kommentar zur Reihenfolge)
- Modify: `src/core/app.ts` (`CreateAppOptions`, `startApp`)
- Modify: `src/modules/controls/index.ts` (`createDriver`)
- Modify: `test/smoke.test.mjs` (eigener `dataRoot`)
- Create: `test/settings.test.mjs`
- Modify: `package.json`, `docs/ENTWICKLUNG.md` (Kern-Tabelle: Zeile `settings.ts`, Zeile `config.ts` mit neuer Reihenfolge)

**Interfaces:**
- Consumes: `createCoreSettings`, `CORE_SETTINGS_SERVICE`, `ResolvedProfile` (Task 1)
- Produces:
  - `loadConfig(rootDir: string, overrides?: Json, localConfigPath?: string, layers?: { profileModules?: Record<string, unknown> }): AppConfig` – Profil-Ebene direkt nach `default.json` per `deepMerge(cfg, { modules: layers.profileModules })`
  - `localModuleSwitches(localConfigPath: string): Record<string, boolean>` – je Modul-ID, wenn `local.json` `modules.<id>.enabled` als Boolean setzt; fehlende/kaputte Datei → `{}`
  - `CreateAppOptions.requestRestart?: () => void` (wird an `createCoreSettings` durchgereicht)
  - `GET /api/modules` und `core:hello` liefern zusätzlich `profile: ResolvedProfile | null` (`null` bei Rolle `hub`)
  - Controls: Treiber `keys` verhält sich wie `auto`; `game-action` wirft beim Start `Treiber "game-action" (Befehle über die 5.0-Schnittstelle) ist noch nicht eingebaut. In den Einstellungen den Treiber "keys" wählen.`; Meldung für unbekannte Treiber nennt `auto, keys, mock, windows`.

Ablauf in `startApp`: `base = loadConfig(rootDir, overrides, localPath)`; `dataRoot` bestimmen; `settings = createCoreSettings({ role: base.role, file: join(dataRoot, 'core', 'settings.json'), localSwitches: localModuleSwitches(localPath), requestRestart: options.requestRestart, log: createLogger('settings') })`; `config = base.role === 'companion' ? loadConfig(rootDir, overrides, localPath, { profileModules: settings.moduleLayer() }) : base`; `services.provide(CORE_SETTINGS_SERVICE, settings.service)` vor `loadModules`. `localPath` = `options.localConfigPath ?? join(rootDir, 'config', 'local.json')`.

- [ ] **Step 1: Failing Tests schreiben** in `test/settings.test.mjs` (Helfer wie in `dev.test.mjs`: `opts(dataRoot, extra)` mit `server: { host: '127.0.0.1', port: 0 }`, `localConfigPath: join(dataRoot, 'local.json')`; `writeSettings(dataRoot, obj)` legt `core/settings.json` an):

```js
test('ohne settings.json: wie heute (live, Controls aus, keine Datei)', async () => {
  // startApp({ dataRoot, localConfigPath }) ohne overrides für controls
  // mods.modules controls.state === 'disabled'; mods.profile.profile === 'live'; existsSync(join(dataRoot,'core','settings.json')) === false
  // core:hello per WS enthält profile.profile === 'live'
});
test('Profil ptu: Werte kommen bei Controls an (Treiber keys -> läuft)', async () => {
  // writeSettings: { version:1, activeProfile:'ptu', profiles:{ ptu:{ languagePack:'standard', modules:{ controls:{ enabled:true, driver:'keys', telemetry:{ source:'off' } } } } } }
  // controls 'running'; GET /api/controls/buttons -> driver === 'mock' (Linux)
});
test('Profil ptu mit Standardwerten: Controls läuft mit Treiber keys', async () => {
  // writeSettings({ version:1, activeProfile:'ptu' }) -> controls.state === 'running'
});
test('Profil ptu mit Treiber game-action (noch nicht eingebaut): Controls meldet klar, warum es nicht startet', async () => {
  // writeSettings({ version:1, activeProfile:'ptu', profiles:{ ptu:{ modules:{ controls:{ driver:'game-action' } } } } }) -> controls.state === 'failed', error matcht /game-action/
});
test('local.json überstimmt das Profil', async () => {
  // writeSettings activeProfile ptu (driver keys); local.json { modules: { controls: { enabled: false } } } -> controls 'disabled'
});
test('Overrides gewinnen weiter (Tests bleiben steuerbar)', async () => {
  // activeProfile ptu (Standard), overrides { modules: { controls: { driver: 'mock' } } } -> controls 'running'
});
test('kaputte settings.json: Start wie heute', async () => { /* '{kaputt' -> controls 'disabled', profile 'live' */ });
test('Hub: keine Profil-Ebene, profile null', async () => {
  // overrides { role: 'hub' }, settings.json activeProfile ptu -> mods.profile === null, mods.role === 'hub'
});
```

- [ ] **Step 2: Test laufen lassen, muss fehlschlagen**

Run: `npm run build && node --test test/settings.test.mjs`
Expected: FAIL (`profile` fehlt in `/api/modules`, ptu-Werte kommen nicht an)

- [ ] **Step 3: `config.ts`, `app.ts`, `controls/index.ts` wie unter Interfaces umsetzen**

- [ ] **Step 4: Smoke-Test unabhängig vom Profil des Entwicklers machen** – in `test/smoke.test.mjs` im Test „echte Module…“ `startApp({ overrides: LOCAL, dataRoot: mkdtempSync(join(tmpdir(), 'bh-smoke-')) })` (Review Focus 1).

- [ ] **Step 5: Tests laufen lassen**

Run: `npm run build && node --test test/settings.test.mjs test/smoke.test.mjs`
Expected: PASS

- [ ] **Step 6: `test/settings.test.mjs` ins `test`-Skript, Doku-Zeilen in `docs/ENTWICKLUNG.md` (Kern-Tabelle), `npm test` grün**

- [ ] **Step 7: Commit**

```bash
git add src/core/config.ts src/core/app.ts src/modules/controls/index.ts test/settings.test.mjs test/smoke.test.mjs package.json docs/ENTWICKLUNG.md
git commit -m "feat(core): Profil-Ebene in der Config, Service core.settings"
```

---

### Task 3: Modul „Einstellungen“ – REST und WebSocket

**Files:**
- Create: `src/modules/settings/index.ts`
- Modify: `test/settings.test.mjs` (Tests anhängen)
- Modify: `test/smoke.test.mjs` (deepEqual der Modulliste um `settings: 'running'` ergänzen, UI-Datei `/modules/settings/index.js` → 200 erst in Task 5)

**Interfaces:**
- Consumes: `CoreSettingsService`, `SettingsError`, `CORE_SETTINGS_SERVICE`, `SettingsView`
- Produces:
  - Manifest: `{ id: 'settings', name: 'Einstellungen', version: '0.1.0', roles: ['companion'], nav: { label: 'Einstellungen', icon: 'settings', description: 'Profil und Optionen', order: 90 }, ui: true }`
  - `GET /api/settings` → `SettingsView`
  - `PATCH /api/settings/profiles/:id` (Body `ProfilePatch`) → `SettingsView & { restart: boolean }`; `SettingsError` → 400 `{ error }`; Body kein Objekt → 400; anderer Fehler → 500 `{ error: 'Einstellungen nicht gespeichert: …' }`
  - `POST /api/settings/active` (Body `{ profile: 'live' | 'ptu' }`) → `SettingsView & { restart: boolean }`; Fehler wie oben
  - WS-Broadcast `settings:changed` mit `SettingsView` bei jedem `onChange` (über `ctx.ws.broadcast('changed', service.profiles())`)
- Hinweis: `src/modules/settings/ui/index.js` entsteht in Task 5. Bis dahin meldet der Loader „ui: true, aber … existiert nicht“ als Warnung; das ist erlaubt. Alternativ in diesem Task eine Platzhalter-`ui/index.js` mit `export function mount(root) { root.textContent = 'Einstellungen'; }` anlegen (empfohlen, damit die Warnung nicht erscheint).

- [ ] **Step 1: Failing Tests anhängen** in `test/settings.test.mjs`:

```js
test('REST: lesen, ändern, ungültige Eingaben abgelehnt, WS settings:changed', async () => {
  // startApp(opts(dataRoot)); ws = openWs(port) (Helfer aus smoke.test.mjs kopieren)
  // GET /api/settings -> active 'live', running 'live', restartAvailable false, profiles.map(p=>p.id) deepEqual ['live','ptu']
  // PATCH /api/settings/profiles/live { languagePack: 'starstrings' } -> 200, restart false, current.languagePack 'starstrings'
  // ws.next('settings:changed') -> payload.current.languagePack === 'starstrings'
  // je 400 + nichts gespeichert (Datei-Inhalt vorher == nachher):
  //   PATCH ptu { languagePack: 'starstrings' }, PATCH ptu { modules:{controls:{telemetry:{grpc:{port:0}}}} }, port 70000, port 'abc',
  //   PATCH live { modules:{controls:{driver:'game-action'}} }, PATCH live { foo: 1 }, PATCH /profiles/pu {}, PATCH live mit Body '[]'
  //   POST /api/settings/active { profile: 'pu' }
  // Fehlermeldungen sind deutsch (assert.match(body.error, /[a-zäöü]/i) und nicht leer)
});
test('Profilwechsel fordert den Neustart an', async () => {
  // let calls = 0; startApp({ ...opts(dataRoot), requestRestart: () => calls++ })
  // POST /api/settings/active { profile: 'ptu' } -> 200, restart true, active 'ptu', running 'live'
  // nach 300 ms: calls === 1; JSON.parse(readFileSync(core/settings.json)).activeProfile === 'ptu'
});
test('local.json-Schalter auf der Seite als gesperrt gemeldet', async () => {
  // local.json { modules: { controls: { enabled: true } } } -> GET /api/settings: profiles[live].modules.controls.enabledSource === 'local', enabled === true
});
```

- [ ] **Step 2: Test laufen lassen, muss fehlschlagen**

Run: `npm run build && node --test test/settings.test.mjs`
Expected: FAIL (404 auf `/api/settings`)

- [ ] **Step 3: `src/modules/settings/index.ts` implementieren** (Service per `ctx.services.require<CoreSettingsService>(CORE_SETTINGS_SERVICE)`, `onChange` beim `stop()` abmelden).

- [ ] **Step 4: Modulliste im Smoke-Test ergänzen** (`settings: 'running'`).

- [ ] **Step 5: Tests laufen lassen**

Run: `npm run build && node --test test/settings.test.mjs test/smoke.test.mjs`
Expected: PASS

- [ ] **Step 6: `npm test` grün, Commit**

```bash
git add src/modules/settings test/settings.test.mjs test/smoke.test.mjs
git commit -m "feat(settings): REST und WS für die zentralen Einstellungen"
```

---

### Task 4: Neustart beim Profilwechsel (`npm start` und Desktop)

**Files:**
- Create: `src/core/runner.ts`
- Modify: `src/main.ts`
- Modify: `src/desktop/protocol.ts` (`ServerMessage` um `{ type: 'restart-request' }`)
- Modify: `src/desktop/serverEntry.ts` (`startApp({ ..., requestRestart: parent ? () => send({ type: 'restart-request' }) : undefined })`)
- Modify: `src/desktop/supervisor.ts` (in `child.on('message')`: `restart-request` → wenn `this.state === 'running'`: Logzeile `INFO Server-Neustart auf Wunsch (Profilwechsel)` und `void this.restart()`, sonst ignorieren)
- Create: `test/restart.test.mjs`
- Modify: `package.json`, `docs/ENTWICKLUNG.md` (Abschnitt Desktop-App: Neustart auf Wunsch; Kern-Tabelle: `runner.ts`)

**Interfaces:**
- Consumes: `startApp`, `BhApp`, `CreateAppOptions` (mit `requestRestart`, Task 2); `POST /api/settings/active` (Task 3)
- Produces:

```ts
export interface Runner {
  start(): Promise<BhApp>;
  /** Stoppt die laufende App und startet sie neu. Parallele Aufrufe teilen sich denselben Neustart. */
  restart(): Promise<BhApp>;
  stop(): Promise<void>;
  current(): BhApp | null;
}
export function createRunner(
  options: CreateAppOptions,
  hooks?: { onStarted?(app: BhApp): void; onRestartFailed?(err: unknown): void },
): Runner;
```

`createRunner` übergibt `startApp` die Optionen plus `requestRestart: () => { runner.restart().catch(hooks.onRestartFailed) }`. `src/main.ts`: `createRunner({}, { onStarted: (app) => /* bisherige Log-Zeilen Rolle/Lokal/Tablet */, onRestartFailed: (err) => { log.error('Neustart fehlgeschlagen:', err); process.exit(1); } })`; `shutdown` ruft `runner.stop()`. Bekanntes Risiko: Der Neustart im selben Prozess ruft `setup()` derselben (gecachten) Modul-Objekte erneut auf; modulweite Variablen (z. B. `src/modules/mining/index.ts:65-68`) müssen in `setup`/`stop` zurückgesetzt werden. Der Test unten prüft, dass alle Module nach dem Neustart wieder `running` sind.

Der Supervisor-Zweig braucht Electron und hat keinen automatischen Test (der Desktop-E2E-Test läuft nur mit Playwright). Er wird über `npm run build` (Typprüfung) und die Abnahme am PC geprüft.

- [ ] **Step 1: Failing Tests schreiben** in `test/restart.test.mjs`:

```js
test('Profilwechsel startet die App im selben Prozess neu', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-restart-'));
  let started = 0;
  const runner = createRunner({ overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock' } } }, dataRoot, localConfigPath: join(dataRoot, 'local.json') }, { onStarted: () => started++ });
  const first = await runner.start();
  try {
    const ws = new WebSocket(`ws://127.0.0.1:${first.port}/ws`);
    await new Promise((r) => (ws.onopen = r));
    const closed = new Promise((r) => (ws.onclose = r));
    const post = () => fetch(`http://127.0.0.1:${first.port}/api/settings/active`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ profile: 'ptu' }) });
    // zwei Klicks / zwei Geräte gleichzeitig; der zweite darf am schon stoppenden Server scheitern
    const [a] = await Promise.all([post(), post().catch(() => null)]);
    assert.equal((await a.json()).restart, true);
    await waitFor(() => runner.current() && runner.current() !== first, 10000);
    await closed; // alte WS-Verbindung wurde geschlossen
    const now = runner.current();
    const mods = await (await fetch(`http://127.0.0.1:${now.port}/api/modules`)).json();
    assert.equal(mods.profile.profile, 'ptu');
    assert.ok(mods.modules.every((m) => m.state === 'running'), JSON.stringify(mods.modules));
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(started, 2, 'genau ein Neustart');
  } finally {
    await runner.stop();
  }
});
test('runner.restart parallel: ein Neustart', async () => { /* Promise.all([runner.restart(), runner.restart()]) -> beide dasselbe BhApp, started === 2 */ });
```

(`waitFor(fn, ms)`: alle 50 ms prüfen, sonst `throw new Error('Timeout')`.)

- [ ] **Step 2: Test laufen lassen, muss fehlschlagen**

Run: `npm run build && node --test test/restart.test.mjs`
Expected: FAIL (`Cannot find module .../dist/core/runner.js`)

- [ ] **Step 3: `runner.ts`, `main.ts`, `protocol.ts`, `serverEntry.ts`, `supervisor.ts` wie oben umsetzen**

- [ ] **Step 4: Tests laufen lassen**

Run: `npm run build && node --test test/restart.test.mjs`
Expected: PASS

- [ ] **Step 5: `test/restart.test.mjs` ins `test`-Skript, Doku in `docs/ENTWICKLUNG.md`, `npm test` grün**

- [ ] **Step 6: Commit**

```bash
git add src/core/runner.ts src/main.ts src/desktop/protocol.ts src/desktop/serverEntry.ts src/desktop/supervisor.ts test/restart.test.mjs package.json docs/ENTWICKLUNG.md
git commit -m "feat(core): Neustart beim Profilwechsel (npm start und Desktop)"
```

---

### Task 5: Seite „Einstellungen“ und Profil-Chip in der Shell

**Files:**
- Create: `web/profileHints.js` (in diesem Task nur `profileLabel`; `profileHints` folgt in Task 6)
- Create/Replace: `src/modules/settings/ui/index.js`
- Modify: `web/shell.js` (`patch`, Profilstand, Chip, `createApi`)
- Modify: `web/index.html` (Chip-Platz in Seitenleiste und Kopfzeile)
- Modify: `web/shell.css` (`.profile-chip`, `.chip.is-warn`)
- Modify: `web/icons.js` (Icon `settings`)
- Create: `test/profile-hints.test.mjs`
- Modify: `test/smoke.test.mjs` (`/modules/settings/index.js` und `/profileHints.js` → 200), `package.json`, `docs/ENTWICKLUNG.md` (UI-API), `docs/ANLEITUNG.md` (kurzer Abschnitt „Einstellungen: Profil LIVE/PTU“)

**Interfaces:**
- Consumes: REST/WS aus Task 3, `profile` in `/api/modules` und `core:hello` (Task 2)
- Produces:
  - `web/profileHints.js`: `export function profileLabel(profile): string` → `` `${profile.label} ${profile.dataVersion}` `` (z. B. `"PTU 5.0"`), `''` bei `null`. Datei ohne Importe.
  - Shell-API (`createApi`) zusätzlich: `patch(path, body)`, `profile()` → aktuelles `ResolvedProfile | null`, `onProfile(fn)` → Aufruf bei jeder Änderung, beim Verlassen des Moduls automatisch entfernt (über `subs`).
  - Shell setzt den Profilstand aus `/api/modules` (vor `buildNav`), aus `core:hello` und aus `settings:changed` (`payload.current`), aktualisiert dann beide Chips und ruft die `onProfile`-Listener.
  - Chip: `<a class="profile-chip" id="profile-chip" href="#settings" hidden>` in `.rail` zwischen `.hazard-strip` und `nav`, ein zweiter (`id="profile-chip-top"`) in `.topbar` vor `#conn-pill`; Text `profileLabel(p)`, `aria-label="Aktives Profil: …"`, `data-profile="<id>"` (PTU in Amber hervorgehoben), `hidden` bei `null` (Hub). In der schmalen Leiste (< 900 px) nur `label` (z. B. „PTU“). CSS nach Stil von `.chip`.
  - Icon `settings` in `web/icons.js` (Schieberegler, 24er Raster, 2 px Strich).
- Seite (`ui/index.js`, Präfix `st-` für eigene Klassen, Bausteine aus `/ui.js`):
  - `pageHead(api, { title: 'Einstellungen' })`, `notice('note', 'Gilt für das ganze Tool und alle Geräte.')`.
  - Panel 01 „Profil“: `.seg` mit LIVE/PTU (`aria-pressed`), darunter Hinweis „Tool startet kurz neu“ (`restartAvailable`) bzw. „Gilt nach dem nächsten Start“; ist `active !== running`: Hinweis „Neustart ausstehend“.
  - Panel 02 „Optionen für <label>“ (Optionen des Profils `active`): Sprachpaket (Standard/StarStrings; Werte außerhalb `languagePacks` als `aria-disabled` mit Grund „StarStrings gibt es nur für LIVE“), Controls an/aus (bei `enabledSource === 'local'` gesperrt mit „festgelegt in local.json“), Treiber (nur wenn `drivers.length > 1`), Telemetrie-Quelle (nur wenn `telemetrySources.length > 1`) und Port (Zahlenfeld, nur bei `grpc`, speichert bei `change`).
  - Jede Änderung: `api.patch('/api/settings/profiles/<id>', patch)`; Fehler als Meldung unter dem Panel (`role="status"`). Antwort/Profilwechsel mit `restart: true` → „Tool startet neu …“ und `GET /api/settings` jede Sekunde (höchstens 30 s, Fehler während des Neustarts ignorieren), bis `running === active`, dann neu zeichnen.
  - `api.on('changed', render)` (andere Geräte).

- [ ] **Step 1: Failing Test schreiben** in `test/profile-hints.test.mjs`:

```js
import { profileLabel } from '../web/profileHints.js';
test('profileLabel', () => {
  assert.equal(profileLabel({ profile: 'ptu', label: 'PTU', dataVersion: '5.0' }), 'PTU 5.0');
  assert.equal(profileLabel({ profile: 'live', label: 'LIVE', dataVersion: '4.10' }), 'LIVE 4.10');
  assert.equal(profileLabel(null), '');
});
```

und im Smoke-Test: `assert.equal((await fetch(`${base}/modules/settings/index.js`)).status, 200)` sowie `assert.equal((await fetch(`${base}/profileHints.js`)).status, 200)`.

- [ ] **Step 2: Test laufen lassen, muss fehlschlagen**

Run: `npm run build && node --test test/profile-hints.test.mjs`
Expected: FAIL (`Cannot find module .../web/profileHints.js`)

- [ ] **Step 3: `web/profileHints.js`, Shell-Änderungen, Icon, CSS, HTML und die Seite umsetzen**

- [ ] **Step 4: Tests laufen lassen**

Run: `npm run build && node --test test/profile-hints.test.mjs test/smoke.test.mjs`
Expected: PASS

- [ ] **Step 5: Von Hand prüfen** – `npm run dev`, im Browser `http://localhost:3000/`: Chip „LIVE 4.10“ in der Seitenleiste, „Einstellungen“ über „Dev“; LIVE → StarStrings wählbar, PTU-Spalte gesperrt; Umschalten auf PTU → „Tool startet neu …“, Chip danach „PTU 5.0“, Controls-Eintrag gemäß Profil; Fensterbreiten 1280, 800 und 390 px. Danach zurück auf LIVE.

- [ ] **Step 6: Testdatei ins `test`-Skript, Doku (`ENTWICKLUNG.md`: `api.patch`, `api.profile()`, `api.onProfile()`; `ANLEITUNG.md`: Abschnitt Einstellungen), `npm test` grün**

- [ ] **Step 7: Commit**

```bash
git add web src/modules/settings/ui test/profile-hints.test.mjs test/smoke.test.mjs package.json docs/ENTWICKLUNG.md docs/ANLEITUNG.md
git commit -m "feat(settings): Seite Einstellungen und Profil-Chip in der Shell"
```

---

### Task 6: Hinweis-Chips in Mining und Navigation

**Files:**
- Modify: `web/profileHints.js` (Funktion `profileHints`)
- Modify: `web/ui.js` (Helfer `hintChip`)
- Modify: `src/modules/mining/ui/index.js` (Seitenkopf, `meta` ab Zeile ~228)
- Modify: `src/modules/navigation/ui/index.js` (Seitenkopf, `meta` ab Zeile ~219)
- Modify: `test/profile-hints.test.mjs`

**Interfaces:**
- Consumes: `api.profile()`, `api.onProfile(fn)` (Task 5), `data.build` aus `/api/mining/data` bzw. `/api/navigation/data` (z. B. `"4.10.3-LIVE.13165946"`)
- Produces:
  - `export function profileHints(profile, { dataBuild, ocr = false }): string[]` – leer bei `profile == null`. Datenversion = `/^(\d+\.\d+)/` aus `dataBuild`; weicht sie von `profile.dataVersion` ab: `` `Spieldaten ${ver}, Profil ${profile.label} ${profile.dataVersion}: Werte können abweichen` ``. Bei `ocr && profile.languagePack !== 'standard'`: `'Texterkennung ist auf das Standard-Sprachpaket gelernt'`. Reihenfolge: Daten, dann Texterkennung.
  - `web/ui.js`: `export function hintChip(text)` → `<span class="chip is-warn" role="note">` mit `icon('edge', 's')` und Text.
  - Mining: `profileHints(api.profile(), { dataBuild: data.build, ocr: true })`; Navigation: `ocr: false`. Die Chips stehen in einem eigenen Behälter im `meta` des Seitenkopfs und werden bei `api.onProfile` neu gezeichnet. Kein Sperren, nur Hinweis.

- [ ] **Step 1: Failing Tests anhängen** in `test/profile-hints.test.mjs`:

```js
const LIVE = { profile: 'live', label: 'LIVE', dataVersion: '4.10', languagePack: 'standard' };
const PTU = { profile: 'ptu', label: 'PTU', dataVersion: '5.0', languagePack: 'standard' };
const BUILD = '4.10.3-LIVE.13165946';
test('LIVE mit Standard-Sprachpaket: keine Hinweise (wie heute)', () => {
  assert.deepEqual(profileHints(LIVE, { dataBuild: BUILD, ocr: true }), []);
});
test('PTU 5.0 mit Daten 4.10: Spieldaten-Hinweis', () => {
  assert.deepEqual(profileHints(PTU, { dataBuild: BUILD }), ['Spieldaten 4.10, Profil PTU 5.0: Werte können abweichen']);
});
test('StarStrings: Hinweis nur mit OCR', () => {
  const ss = { ...LIVE, languagePack: 'starstrings' };
  assert.deepEqual(profileHints(ss, { dataBuild: BUILD, ocr: true }), ['Texterkennung ist auf das Standard-Sprachpaket gelernt']);
  assert.deepEqual(profileHints(ss, { dataBuild: BUILD }), []);
});
test('ohne Profil (Hub) oder ohne Build: nichts', () => {
  assert.deepEqual(profileHints(null, { dataBuild: BUILD, ocr: true }), []);
  assert.deepEqual(profileHints(PTU, { dataBuild: '' }), []);
});
```

- [ ] **Step 2: Test laufen lassen, muss fehlschlagen**

Run: `npm run build && node --test test/profile-hints.test.mjs`
Expected: FAIL (`profileHints` ist nicht exportiert)

- [ ] **Step 3: `profileHints`, `hintChip`, CSS `.chip.is-warn` (falls in Task 5 noch nicht) und Einbau in Mining/Navigation umsetzen**

- [ ] **Step 4: Tests laufen lassen**

Run: `npm run build && node --test test/profile-hints.test.mjs`
Expected: PASS

- [ ] **Step 5: Von Hand prüfen** – `npm run dev`: unter LIVE keine Hinweis-Chips; LIVE + StarStrings → Mining zeigt „Texterkennung …“ sofort (ohne Neustart), Navigation nicht; PTU → beide Seiten zeigen den Spieldaten-Hinweis. Danach zurück auf LIVE/Standard.

- [ ] **Step 6: `npm test` grün, Commit**

```bash
git add web/profileHints.js web/ui.js web/shell.css src/modules/mining/ui/index.js src/modules/navigation/ui/index.js test/profile-hints.test.mjs
git commit -m "feat: Hinweis-Chips in Mining und Navigation bei unpassendem Profil"
```

---

## Abnahme Plan 1

- `npm run build` und `npm test` grün (inklusive der vier neuen Testdateien im Skript).
- Ohne `data/core/settings.json`: Navigation wie heute plus „Einstellungen“ und Chip „LIVE 4.10“; Controls ausgegraut; keine Hinweis-Chips.
- Rücknahme: Ein Revert des Pull Requests entfernt alles; ältere Versionen ignorieren `data/core/settings.json`.

## Entscheidungen des Teamleiters

- PTU-Standardtreiber in Plan 1: `keys`. Plan 2 stellt auf `game-action` um; die Datei speichert nur gesetzte Werte, damit der neue Standard greift.
- LIVE ist festgelegt: nur Treiber `keys`, Telemetrie `off` (Besitzer: LIVE wird nicht angefasst).
- `telemetry.*` verlangt in Plan 1 einen Neustart; Plan 2 darf das ändern.
- Der Supervisor-Zweig (Electron) wird nur über die Typprüfung beim Build und von Hand am PC geprüft.
