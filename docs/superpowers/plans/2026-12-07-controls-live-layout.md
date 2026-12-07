# Controls unter LIVE: Layout mit Gruppen und Bearbeitungsmodus – Umsetzungsplan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Die flache Knopfliste von Controls wird durch ein Layout aus Gruppen ersetzt (Vorlage je Profil, gespeichert je Profil auf dem PC), das man direkt auf der Controls-Seite bearbeitet.

**Architecture:** Das bestehende Button-Modell bleibt der Kern: `parseButtons` wird zu `parseLayout` (eine Prüffunktion für Vorlage, Datei und Speichern) in `layout.ts`; ein kleiner Speicher (`layoutStore.ts`) hält das aktuelle Layout, schreibt atomar und kennt eine Revision. `index.ts` sucht Knöpfe für Warteschlange und `press` im aktuellen Layout und bietet `GET/PUT/DELETE /api/controls/layout` plus WS `controls:layout` statt `GET /buttons`. Die Oberfläche rendert Normal- und Bearbeitungsansicht aus derselben Funktion; reine Logik (Layout-Operationen, Tastenaufnahme) liegt in importfreien, in Node testbaren Dateien.

**Tech Stack:** TypeScript (Node ≥ 20, Fastify, `node:test`), Browser-JS ohne Build (`/ui.js`, `web/shell.css`), Playwright nur für die Sichtprüfung (nicht in den Abhängigkeiten).

**Spec:** `docs/superpowers/specs/2026-12-07-controls-live-layout-design.md` · Entwürfe: `docs/superpowers/mockups/2026-12-07-controls-live.html`, `docs/superpowers/mockups/2026-12-07-controls-live-edit.html` (Datei mit `#dlg` zeigt den Dialog)

## Global Constraints

- Datenmodell wörtlich: `Layout { version: 1, groups: Group[] }`, `Group { id, label, code, buttons }`, `Button { id, label, key?, hold?, icon?, guarded?, note?, action?, state? }` (`action`/`state` nur PTU-relevant, aber überall erlaubt).
- Datei je Profil: `<dataDir>/layout-<profil>.json` (`dataDir` von Controls = `<dataRoot>/controls`). Fehlt sie oder ist sie ungültig: Vorlage. „Auf Standard zurücksetzen“ löscht die Datei.
- Vorlagen: `src/modules/controls/data/layouts/live.json`, `src/modules/controls/data/layouts/ptu.json` (PTU = die heutigen vier Standard-Buttons aus `config/default.json` als eine Gruppe). `buttons` wird aus `config/default.json` entfernt.
- Steht `buttons` in der Config (also aus `local.json` oder `overrides`), ersetzt es die Vorlage als eine Gruppe `{ id: "main", label: "Knöpfe", code: "KN" }`.
- Halten 10–10000 ms; Tastennamen wie `parseCombo` (`input/keys.ts`, US-Layout, max. 4 Tasten); Sperrliste `isBlockedAction` gilt für jedes Layout.
- Knopf ohne Taste ist erlaubt, zeigt „Taste fehlt“ und sendet nichts. Ausnahme: Treiber `game-action` (PTU), dort zählt `action`.
- Kein Neustart beim Speichern. Keine Tastenbelegung auf der Einstellungsseite (`src/modules/settings/**` bleibt unverändert).
- Controls unter LIVE bleibt standardmäßig aus (`DEFAULT_SETTINGS` in `src/core/settings.ts` unverändert).
- Im Bearbeitungsmodus sendet die Seite nie `controls:press`.
- Alle Texte Deutsch, Bezeichner Englisch. Jede neue Testdatei einzeln ins `test`-Skript von `package.json`. Jeder `startApp`-Test nutzt einen eigenen `dataRoot` (`tmpPaths()` oder `mkdtempSync`).
- Kein aufgeblähter Code: keine Parallelstrukturen zum Button-Modell, kein doppelter Zustand, keine ungenutzten Optionen/Exporte. Was durch das Layout überflüssig wird (`parseButtons`, `GET /buttons`, flache Liste in `ui/index.js`, `buttons` in `default.json`), wird entfernt, nicht daneben stehen gelassen.

## Review Focus

1. **AltGr auf deutscher Windows-Tastatur** kommt im Browser als `ControlLeft` + `AltRight` an: die Aufnahme muss `ralt+…` ergeben, nicht `lctrl+ralt+…`. → Test in Task 4.
2. **Kaputte oder von Hand verdorbene Layout-Datei** (kein JSON, `version: 2`, ungültige Taste): Controls startet trotzdem mit der Vorlage und schreibt eine Warnung ins Log; das nächste Speichern überschreibt die Datei. → Test in Task 2.
3. **Veraltete Seite drückt eine gelöschte Knopf-ID** (anderes Gerät hat den Knopf entfernt): 404 bzw. WS-Fehler „Unbekannter Button“, nichts wird gesendet. → Test in Task 3.
4. **Zwei Geräte bearbeiten gleichzeitig:** das zweite Speichern mit veralteter Revision bekommt 409 mit Meldung und aktuellem Stand, die Datei bleibt unverändert. → Test in Task 3.
5. **Entwickler mit `buttons` in `local.json` und gespeicherter Layout-Datei:** die Datei gilt; „Zurücksetzen“ führt zur `buttons`-Gruppe zurück, nicht zur LIVE-Vorlage. → Test in Task 3.

---

## Dateiübersicht

| Datei | Aufgabe |
|---|---|
| `src/modules/controls/layout.ts` (neu) | Typen, `parseLayout` (einzige Prüffunktion), `layoutToJson`, `layoutFromButtons`, `allButtons`, `LayoutError`, `num` (aus `index.ts` verschoben) |
| `src/modules/controls/layoutStore.ts` (neu) | Vorlage laden, Datei lesen/atomar schreiben/löschen, Revision, Konflikt |
| `src/modules/controls/data/layouts/live.json`, `ptu.json` (neu) | Vorlagen |
| `src/modules/controls/index.ts` | `parseButtons`/`Button`/`num`/`GET /buttons` raus; Store, REST `/layout`, WS `layout`, Druck über aktuelles Layout, Knopf ohne Taste |
| `config/default.json` | `buttons` entfernen |
| `web/shell.js` | `api.del` (DELETE) |
| `src/modules/controls/ui/layoutOps.js` (neu) | reine Layout-Operationen |
| `src/modules/controls/ui/keyCapture.js` (neu) | reine Abbildung `KeyboardEvent.code` → SC-Tastenname |
| `src/modules/controls/ui/index.js` | Gruppen rendern (Normal + Bearbeiten), Editierleiste, Speichern/Abbrechen/Zurücksetzen, Konflikt |
| `src/modules/controls/ui/dialogs.js` (neu) | Dialoge „Knopf ändern“, „Gruppe ändern“, Sicherheitsabfrage (`<dialog>`) |
| `src/modules/controls/ui/drag.js` (neu) | Ziehen per Pointer-Events |
| `web/shell.css` | Controls-Abschnitt: Gruppen, gesicherter Knopf, Bearbeitungsmodus, Dialog |
| `test/controls-layout.test.mjs` (neu) | Prüffunktion, Store, REST/WS |
| `test/controls-layout-ui.test.mjs` (neu) | `layoutOps.js`, `keyCapture.js` |
| bestehende Tests | `/buttons` → `/layout` (input, controls-telemetry, game-action, controls-fixwave, smoke, settings) |
| `docs/ENTWICKLUNG.md`, `docs/ANLEITUNG.md`, `docs/PROJEKT-BRIEFING.md` | nachziehen |

---

### Task 1: Layout-Modell, Prüffunktion und Vorlagen

**Files:**
- Create: `src/modules/controls/layout.ts`
- Create: `src/modules/controls/data/layouts/live.json`, `src/modules/controls/data/layouts/ptu.json`
- Create: `test/controls-layout.test.mjs`
- Modify: `package.json` (test-Skript: `test/controls-layout.test.mjs` anhängen)

**Interfaces:**
- Consumes: `parseCombo`, `KeyCombo` (`input/keys.ts`), `isBlockedAction` (`input/blocklist.ts`), `BUTTON_STATE_FIELDS` (`telemetry/model.ts`) – dieselben Prüfungen wie heute in `parseButtons` (`index.ts:54-83`).
- Produces:
  - `export class LayoutError extends Error {}`
  - `export interface LayoutButton { id: string; label: string; combo?: KeyCombo; hold?: number; icon?: string; guarded?: boolean; note?: string; action?: string; state?: string }`
  - `export interface LayoutGroup { id: string; label: string; code: string; buttons: LayoutButton[] }`
  - `export interface Layout { version: 1; groups: LayoutGroup[] }`
  - `export function parseLayout(raw: unknown): Layout` – wirft `LayoutError`
  - `export function layoutFromButtons(buttons: unknown): unknown` – `{ version: 1, groups: [{ id: 'main', label: 'Knöpfe', code: 'KN', buttons }] }`
  - `export function layoutToJson(layout: Layout): unknown` – wie Datenmodell, `key` = `combo.spec`, leere Felder weggelassen
  - `export function allButtons(layout: Layout): LayoutButton[]`
  - `export function num(raw: unknown, name: string, min: number, max: number, fallback?: number): number | undefined` – unverändert aus `index.ts` verschoben (Task 3 importiert es für `parseOptions`)

- [ ] **Step 1: Failing Tests schreiben** in `test/controls-layout.test.mjs` (importiert `../dist/modules/controls/layout.js`, Vorlagen per `readFileSync('src/modules/controls/data/layouts/<p>.json')`):

```js
const live = JSON.parse(readFileSync('src/modules/controls/data/layouts/live.json', 'utf8'));
const ptu = JSON.parse(readFileSync('src/modules/controls/data/layouts/ptu.json', 'utf8'));
const L = (buttons, extra = {}) => ({ version: 1, groups: [{ id: 'g', label: 'G', code: 'GG', buttons, ...extra }] });

test('Vorlage LIVE: Gruppen, Reihenfolge, Tasten, Halten', () => {
  const l = parseLayout(live);
  assert.deepEqual(l.groups.map((g) => [g.id, g.code, g.label]), [
    ['start', 'ST', 'Start und Landung'], ['flight', 'FL', 'Flug'], ['ship', 'SC', 'Schiff'], ['power', 'EN', 'Energie'], ['defense', 'AB', 'Abwehr']]);
  const rows = l.groups.map((g) => g.buttons.map((b) => [b.id, b.combo?.spec, b.hold]));
  assert.deepEqual(rows, [
    [['flight-ready', 'ralt+r', 1000], ['landing-gear', 'n', undefined], ['vtol', 'k', undefined], ['landing-request', 'lalt+n', undefined], ['auto-land', 'n', 1000]],
    [['scm-nav', 'b', 600], ['decoupled', 'c', undefined], ['cruise', 'lalt+c', undefined]],
    [['lights', 'l', undefined], ['doors', 'ralt+o', undefined], ['doors-lock', 'ralt+k', undefined], ['mining-salvage', 'm', undefined], ['exit-seat', 'y', 1000]],
    [['ship-power', 'u', undefined], ['engines', 'i', undefined]],
    [['decoy', 'h', undefined]]]);
  assert.equal(l.groups[0].buttons[0].guarded, true);
  assert.equal(allButtons(l).filter((b) => b.guarded).length, 1);
  assert.equal(allButtons(l).find((b) => b.id === 'doors').note, 'Im Spiel belegen');
});

test('Vorlage PTU: die vier bisherigen Standard-Buttons als eine Gruppe', () => {
  const l = parseLayout(ptu);
  assert.equal(l.groups.length, 1);
  assert.deepEqual(l.groups[0].buttons.map((b) => [b.id, b.combo.spec, b.action, b.state]), [
    ['landing-gear', 'n', 'v_toggle_landing_system', 'vehicle.gear'], ['lights', 'l', 'v_lights', 'vehicle.lights'],
    ['quantum', 'b', 'v_toggle_qdrive_engagement', 'vehicle.masterMode'], ['scan', 'tab', 'v_set_scan_mode', undefined]]);
});

test('Prüffunktion: Knopf ohne Taste erlaubt, leere Gruppen und leeres Layout erlaubt', () => {
  assert.equal(parseLayout(L([{ id: 'a', label: 'A' }])).groups[0].buttons[0].combo, undefined);
  assert.deepEqual(parseLayout({ version: 1, groups: [] }).groups, []);
});

test('Prüffunktion: Fehler mit Ort', () => {
  for (const [raw, re] of [
    [{ version: 2, groups: [] }, /version muss 1 sein/],
    [L([{ id: 'x', label: 'X', key: 'alt+gibtsnicht' }]), /Button #1 \("x"\) in Gruppe "g".*Unbekannte Taste "gibtsnicht"/],
    [L([{ id: 'x', label: 'X', key: 'n', hold: 5 }]), /hold muss eine Zahl zwischen 10 und 10000 sein/],
    [L([{ id: 'x', label: 'X', key: 'n', hold: 10001 }]), /hold/],
    [L([{ id: 'x', label: 'X', icon: 'kein icon' }]), /icon muss ein Icon-Name sein/],
    [L([{ id: 'x', label: 'X', state: 'vehicle.gears' }]), /state "vehicle\.gears"/],
    [L([{ id: 'x', label: 'X', action: 'v_self_destruct' }]), /gesperrt/],
    [L([{ id: 'x', label: 'X' }, { id: 'x', label: 'Y' }]), /Button-ID "x" kommt doppelt vor/],
    [{ version: 1, groups: [{ id: 'a', label: 'A', code: 'AA', buttons: [{ id: 'x', label: 'X' }] }, { id: 'b', label: 'B', code: 'BB', buttons: [{ id: 'x', label: 'X' }] }] }, /Button-ID "x" kommt doppelt vor/],
    [{ version: 1, groups: [{ id: 'a', label: 'A', code: 'AA', buttons: [] }, { id: 'a', label: 'B', code: 'BB', buttons: [] }] }, /Gruppen-ID "a" kommt doppelt vor/],
    [L([], { code: 'G' }), /code/],
    [L([], { code: 'GGGG' }), /code/],
    [L([{ id: 'x', label: 'X'.repeat(41) }]), /label/],
    [L([{ id: 'x', label: 'X', note: 'n'.repeat(61) }]), /note/],
    [L([{ id: 'x y', label: 'X' }]), /id/],
    [L(Array.from({ length: 25 }, (_, i) => ({ id: `b${i}`, label: 'B' }))), /höchstens 24/],
    [{ version: 1, groups: Array.from({ length: 13 }, (_, i) => ({ id: `g${i}`, label: 'G', code: 'GG', buttons: [] })) }, /Höchstens 12 Gruppen/],
    [L([{ id: 'x', label: 'X', guarded: 'ja' }]), /guarded/],
  ]) assert.throws(() => parseLayout(raw), (e) => e instanceof LayoutError && re.test(e.message), String(re));
});

test('layoutToJson: Rundweg, Tastennamen normalisiert', () => {
  const l = parseLayout(L([{ id: 'a', label: 'A', key: 'Alt+N', hold: 150, guarded: true }, { id: 'b', label: 'B' }]));
  assert.deepEqual(layoutToJson(l), L([{ id: 'a', label: 'A', key: 'lalt+n', hold: 150, guarded: true }, { id: 'b', label: 'B' }]));
  assert.deepEqual(layoutToJson(parseLayout(layoutToJson(parseLayout(live)))), layoutToJson(parseLayout(live)));
});

test('layoutFromButtons: alte buttons-Liste als eine Gruppe', () => {
  const l = parseLayout(layoutFromButtons([{ id: 'kurz', label: 'Kurz', key: 'alt+n' }]));
  assert.deepEqual(l.groups.map((g) => [g.id, g.label, g.code, g.buttons.length]), [['main', 'Knöpfe', 'KN', 1]]);
});
```

- [ ] **Step 2: Tests laufen lassen, sie scheitern**

Run: `npm run build && node --test test/controls-layout.test.mjs`
Expected: FAIL (`Cannot find module .../dist/modules/controls/layout.js`)

- [ ] **Step 3: `layout.ts` und Vorlagen schreiben**

Grenzen als Konstanten: höchstens 12 Gruppen, höchstens 24 Knöpfe je Gruppe, `label` 1–40 Zeichen (Gruppe und Knopf), `note` ≤ 60, `id` (Gruppe und Knopf) `/^[A-Za-z0-9_-]{1,40}$/`, `code` `/^[A-Z0-9]{2,3}$/`, `guarded` nur `boolean`, `key` optional (wenn vorhanden: String, `parseCombo`). Icon-, State-, Action- und Sperrlisten-Prüfung wörtlich aus `parseButtons` übernehmen. Knopf-Ort im Text: `Button #<n> ("<id>") in Gruppe "<gid>": …` (bestehende Test-Regexe `/Button #1 \("x"\).*…/` bleiben gültig), Gruppe: `Gruppe #<n> ("<id>"): …`, Kopf: `Layout: version muss 1 sein`, `Layout: groups muss eine Liste sein`. Doppelte Knopf-IDs über alle Gruppen. `num` unverändert aus `index.ts` hierher verschieben und exportieren (in `index.ts` erst in Task 3 entfernen; bis dahin baut beides).

Vorlage `live.json` (Reihenfolge, Werte aus Step 1; Labels und Icons):

| Gruppe (id, code, label) | Knöpfe: id · label · icon · Extras |
|---|---|
| `start` `ST` „Start und Landung“ | `flight-ready` Flugbereit `power` `guarded: true` · `landing-gear` Fahrwerk `gear` · `vtol` VTOL `up` · `landing-request` Landeanfrage `target` · `auto-land` Auto-Landung `gear` |
| `flight` `FL` „Flug“ | `scm-nav` „SCM / NAV“ `quantum` · `decoupled` Entkoppelt `swap` · `cruise` Tempomat `up` |
| `ship` `SC` „Schiff“ | `lights` Lichter `lights` · `doors` „Türen & Rampe“ `door` `note: "Im Spiel belegen"` · `doors-lock` „Türen sperren“ `door` · `mining-salvage` „Mining / Salvage“ `mine` · `exit-seat` „Sitz verlassen“ `exit` |
| `power` `EN` „Energie“ | `ship-power` „Schiff an/aus“ `power` · `engines` Triebwerke `bolt` |
| `defense` `AB` „Abwehr“ | `decoy` Täuschkörper `shieldUp` |

`ptu.json`: Gruppe `{ id: "main", label: "Steuerung", code: "ST" }` mit den vier Buttons aus `config/default.json:16-48` (alle Felder übernehmen).

- [ ] **Step 4: Tests laufen lassen, sie bestehen**

Run: `npm run build && node --test test/controls-layout.test.mjs`
Expected: PASS (6 Tests)

- [ ] **Step 5: Commit**

```bash
git add src/modules/controls/layout.ts src/modules/controls/data/layouts test/controls-layout.test.mjs package.json
git commit -m "Controls: Layout-Modell mit Prüffunktion und Vorlagen LIVE/PTU"
```

---

### Task 2: Layout-Speicher je Profil

**Files:**
- Create: `src/modules/controls/layoutStore.ts`
- Test: `test/controls-layout.test.mjs` (erweitern)

**Interfaces:**
- Consumes: `parseLayout`, `layoutFromButtons`, `LayoutError`, `Layout` (Task 1); `Logger`, `ProfileId` (`core/types.ts`).
- Produces:
  - `export class LayoutConflictError extends Error {}`
  - `export function loadTemplate(moduleDir: string, profile: ProfileId, legacyButtons: unknown): Layout` – `legacyButtons !== undefined` → `parseLayout(layoutFromButtons(legacyButtons))`, sonst `parseLayout(JSON aus <moduleDir>/data/layouts/<profile>.json)`; Fehler werden geworfen (Modul fällt aus, wie heute bei kaputten `buttons`).
  - `export interface LayoutStore { readonly template: Layout; get(): Layout; rev(): string; save(raw: unknown, baseRev: unknown): Layout; reset(): Layout }`
  - `export function createLayoutStore(opts: { file: string; template: Layout; log: Logger }): LayoutStore`

- [ ] **Step 1: Failing Tests anhängen** (importiert `../dist/modules/controls/layoutStore.js`; `dir = mkdtempSync(...)`, `file = join(dir, 'layout-live.json')`, je Test neues `dir`; `const quiet = { debug() {}, info() {}, warn() {}, error() {} }`, `const log = quiet`):

```js
test('Store: ohne Datei Vorlage; save schreibt atomar, neue Revision; reset löscht Datei', () => {
  const s = createLayoutStore({ file, template: parseLayout(live), log });
  assert.equal(s.get().groups.length, 5);
  const r0 = s.rev();
  const saved = s.save(L([{ id: 'a', label: 'A', key: 'x' }]), r0);
  assert.equal(saved.groups[0].buttons[0].combo.spec, 'x');
  assert.notEqual(s.rev(), r0);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), L([{ id: 'a', label: 'A', key: 'x' }]));
  assert.equal(existsSync(`${file}.tmp`), false);
  // Neu erzeugt (wie nach Neustart): Datei gilt
  assert.equal(createLayoutStore({ file, template: parseLayout(live), log }).get().groups[0].id, 'g');
  const r1 = s.rev();
  assert.equal(s.reset().groups.length, 5);
  assert.equal(existsSync(file), false);
  assert.notEqual(s.rev(), r1);
});

test('Store: ungültiges Speichern und veraltete Revision ändern nichts', () => {
  const s = createLayoutStore({ file, template: parseLayout(live), log });
  const r = s.rev();
  assert.throws(() => s.save(L([{ id: 'x', label: 'X', action: 'v_eject' }]), r), LayoutError);
  assert.throws(() => s.save(L([]), 'alt'), LayoutConflictError);
  assert.throws(() => s.save(L([]), undefined), LayoutConflictError);
  assert.equal(existsSync(file), false);
  assert.equal(s.rev(), r);
});

test('Store: kaputte Datei -> Vorlage und Warnung', () => {
  for (const content of ['{kaputt', JSON.stringify({ version: 2, groups: [] }), JSON.stringify(L([{ id: 'x', label: 'X', key: 'gibtsnicht' }]))]) {
    writeFileSync(file, content);
    const warns = [];
    const s = createLayoutStore({ file, template: parseLayout(live), log: { ...quiet, warn: (m) => warns.push(m) } });
    assert.equal(s.get().groups.length, 5);
    assert.match(warns.join('\n'), /layout-live\.json.*Vorlage/);
  }
});

test('loadTemplate: Profil-Vorlage, alte buttons ersetzen sie', () => {
  const dir = 'dist/modules/controls';
  assert.equal(loadTemplate(dir, 'live', undefined).groups.length, 5);
  assert.equal(loadTemplate(dir, 'ptu', undefined).groups[0].buttons.length, 4);
  assert.deepEqual(loadTemplate(dir, 'live', [{ id: 'k', label: 'K', key: 'n' }]).groups.map((g) => g.id), ['main']);
  assert.throws(() => loadTemplate(dir, 'live', [{ id: 'x', label: 'X', key: 'alt+gibtsnicht' }]), /Button #1 \("x"\)/);
});
```

- [ ] **Step 2: Tests laufen lassen, sie scheitern**

Run: `npm run build && node --test test/controls-layout.test.mjs`
Expected: FAIL (`layoutStore.js` fehlt)

- [ ] **Step 3: `layoutStore.ts` schreiben**

Revision: `randomUUID()` beim Erzeugen und nach jedem `save`/`reset`. `save`: erst `parseLayout(raw)` (wirft `LayoutError`), dann `baseRev !== rev()` → `LayoutConflictError('Layout wurde auf einem anderen Gerät geändert')`, dann `mkdirSync(dirname(file), { recursive: true })`, `writeFileSync(file + '.tmp', JSON.stringify(layoutToJson(layout), null, 2))`, `renameSync`; erst danach Zustand übernehmen. `reset`: `rmSync(file, { force: true })`, Vorlage. Warnung beim Laden: `` `${file} ist ungültig (${msg}), es gilt die Vorlage.` ``.

- [ ] **Step 4: Tests laufen lassen, sie bestehen**

Run: `npm run build && node --test test/controls-layout.test.mjs`
Expected: PASS (10 Tests)

- [ ] **Step 5: Commit**

```bash
git add src/modules/controls/layoutStore.ts test/controls-layout.test.mjs
git commit -m "Controls: Layout-Speicher je Profil mit Revision"
```

---

### Task 3: Server – REST/WS `layout`, Druck über aktuelles Layout, alte Wege entfernen

**Files:**
- Modify: `src/modules/controls/index.ts` (`Button`/`num`/`parseButtons` `:21-83` entfernen, `setup` `:153-263` umbauen)
- Modify: `config/default.json` (`buttons` `:16-48` entfernen)
- Modify: `web/shell.js` (`createApi`: `del`)
- Modify Tests: `test/input.test.mjs:135-137`, `test/controls-telemetry.test.mjs:169-171,222`, `test/game-action.test.mjs:37,92-97`, `test/controls-fixwave.test.mjs:104,157,172`, `test/smoke.test.mjs:50-51,100,114,128`, `test/settings.test.mjs:68,87`
- Test: `test/controls-layout.test.mjs` (erweitern)
- Modify: `docs/ENTWICKLUNG.md` (Abschnitt „Controls“), `docs/PROJEKT-BRIEFING.md`

**Interfaces:**
- Consumes: Task 1 (`allButtons`, `layoutToJson`, `LayoutError`, `num`, `LayoutButton`), Task 2 (`loadTemplate`, `createLayoutStore`, `LayoutConflictError`); `CORE_SETTINGS_SERVICE`, `CoreSettingsService` (`core/types.ts`).
- Produces (für die UI):
  - `GET /api/controls/layout` → `{ driver: string, target: string, testMode: boolean, telemetry: 'off'|'grpc', templateKeys: Record<string, string|null>, rev: string, layout: LayoutJson, available: Record<string, boolean|null> }`
  - `PUT /api/controls/layout` Body `{ layout: LayoutJson, rev: string }` → 200 `{ rev, layout, available }`; 400 `{ error }` (LayoutError, auch Body ohne Objekt); 409 `{ error, rev, layout, available }` (Konflikt); 500 bei Schreibfehler.
  - `DELETE /api/controls/layout` → 200 `{ rev, layout, available }`
  - WS `controls:layout` an alle nach PUT/DELETE: `{ rev, layout, available }`; WS `controls:availability` bleibt (Karte über die Knöpfe des aktuellen Layouts).
  - `POST /api/controls/press/:id`, WS `controls:press`, `controls:pressed`, `controls:error` unverändert, Suche in `allButtons(store.get())`.
  - Shell: `api.del(path)` (DELETE ohne Body).

- [ ] **Step 1: Failing Tests anhängen** (Helfer wie in `game-action.test.mjs`: `withApp`, `listen`; `opts(dataRoot, controls)` mit `overrides.modules.controls = { enabled: true, driver: 'mock', ...controls }`, `localConfigPath` im `dataRoot`; `requestRestart: () => { restarted = true }`; `url(app, p)` = `/api/controls${p}`, `getLayout(app)` = GET-JSON von `/layout`, `put(app, body)` = PUT-JSON auf `/layout`, `post(app, p)` = POST, `layoutFile = join(dataRoot, 'controls', 'layout-live.json')`):

```js
test('REST layout: GET Vorlage LIVE mit Standardtasten, PUT speichert ohne Neustart, WS an alle, Druck über neue ID', async () => {
  // LIVE (kein settings.json), local.json { modules: { controls: { enabled: true, driver: 'mock' } } }, kein buttons
  const g = await getLayout(app);
  assert.equal(g.layout.groups.length, 5);
  assert.equal(g.templateKeys['flight-ready'], 'ralt+r');
  assert.equal(g.available['lights'], null);
  const ws = listen(app); await ws.ready;
  const next = { version: 1, groups: [{ id: 'neu', label: 'Neu', code: 'NE', buttons: [{ id: 'neu-1', label: 'Neu', key: 'x' }, { id: 'ohne', label: 'Ohne Taste' }] }] };
  const r = await put(app, { layout: next, rev: g.rev });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.notEqual(body.rev, g.rev);
  assert.ok(existsSync(join(dataRoot, 'controls', 'layout-live.json')));
  assert.equal((await post(app, '/press/neu-1')).status, 200);
  const none = await post(app, '/press/ohne');
  assert.equal(none.status, 409);
  assert.match((await none.json()).error, /keine Taste/);
  assert.equal((await post(app, '/press/lights')).status, 404); // gelöschte ID (Review Focus 3)
  await sleep(100);
  assert.deepEqual(ws.msgs.filter((m) => m.type === 'controls:layout').map((m) => m.payload.rev), [body.rev]);
  assert.equal(ws.msgs.filter((m) => m.type === 'controls:pressed').map((m) => m.payload.id).join(), 'neu-1');
  assert.equal(restarted, false);
  assert.equal((await status(app)).state, 'running');
});

test('REST layout: 400 ohne Speichern (Sperrliste, Taste, kein Objekt), 409 bei veralteter Revision', async () => {
  const g = await getLayout(app);
  for (const layout of [L([{ id: 'x', label: 'X', action: 'v_eject' }]), L([{ id: 'x', label: 'X', key: 'gibtsnicht' }])]) {
    const r = await put(app, { layout, rev: g.rev });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /Button #1/);
  }
  assert.equal((await fetch(url(app, '/layout'), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '[]' })).status, 400);
  const ok = await (await put(app, { layout: L([]), rev: g.rev })).json();
  const stale = await put(app, { layout: L([{ id: 'y', label: 'Y' }]), rev: g.rev });   // Review Focus 4
  assert.equal(stale.status, 409);
  const sb = await stale.json();
  assert.match(sb.error, /anderen Gerät/);
  assert.equal(sb.rev, ok.rev);
  assert.deepEqual(JSON.parse(readFileSync(layoutFile, 'utf8')), L([]));
});

test('REST layout: DELETE -> Vorlage, Datei weg, WS', async () => {
  // nach einem PUT: DELETE -> 200, body.layout.groups.length === 5, body.rev neu, existsSync(layoutFile) === false,
  // genau eine WS-Nachricht controls:layout mit payload.rev === body.rev; GET danach liefert dieselbe rev
});

test('PTU: eigene Datei layout-ptu.json, Vorlage PTU; game-action: Knopf ohne Taste mit action löst aus', async () => {
  // settings.json activeProfile ptu, driver game-action, Testspiel (startFakeGame, copyProto) wie game-action.test.mjs
  // PUT { id:'licht', label:'Licht', action:'v_lights' } (ohne key) -> POST /press/licht 200, game.triggers[0].action_name === 'v_lights'
  // existsSync(join(dataRoot,'controls','layout-ptu.json')) === true, layout-live.json existiert nicht
});

test('alte buttons aus local.json: eine Gruppe; Datei gilt; DELETE führt zur buttons-Gruppe zurück', async () => {
  // local.json { modules: { controls: { enabled: true, driver: 'mock', buttons: [{ id:'k', label:'K', key:'n' }] } } }   (Review Focus 5)
  // GET -> groups ['main']; PUT L([{id:'a',label:'A',key:'x'}]) -> GET groups ['g']; DELETE -> groups ['main'], buttons[0].id 'k'
});
```

Bestehende Tests anpassen (gleiche Aussage, neuer Weg): `/buttons` → `/layout`; Listen über `b.layout.groups.flatMap((g) => g.buttons)`; `x.available` → `r.available[id]`; `smoke.test.mjs:50-51` → LIVE-Vorlage: `layout.groups.length === 5`, Knöpfe gesamt `16`; 404-Prüfungen und Token-Pfad (`/%61pi/controls/layout`) auf `/layout`.

- [ ] **Step 2: Tests laufen lassen, sie scheitern**

Run: `npm run build && node --test test/controls-layout.test.mjs test/smoke.test.mjs`
Expected: FAIL (`/api/controls/layout` 404)

- [ ] **Step 3: `index.ts` umbauen**

- Profil: `ctx.services.get<CoreSettingsService>(CORE_SETTINGS_SERVICE)?.get().profile ?? 'live'`.
- `const store = createLayoutStore({ file: join(ctx.dataDir, \`layout-${profile}.json\`), template: loadTemplate(ctx.dir, profile, ctx.config.buttons), log: ctx.log })` – an der Stelle von `parseButtons` (vor dem Treiber, Tippfehler fallen weiter sofort auf). `templateKeys` einmal aus `store.template` berechnen.
- `press(button: LayoutButton)`: ganz vorn `if (!button.combo && driver.name !== 'game-action') return { status: 409, message: 'Für diesen Knopf ist keine Taste hinterlegt. Im Bearbeitungsmodus eine Taste festlegen.' }`. `enqueue` bekommt weiter `combo, hold, action`; Aufruf mit `button.combo!` und Kommentar „ohne Taste nur bei game-action, das die Taste nicht nutzt“.
- `availableMap()` über `allButtons(store.get())`; `view()` = `{ rev: store.rev(), layout: layoutToJson(store.get()), available: availableMap() }`; ein Helfer `publish()` sendet `ctx.ws.broadcast('layout', view())` und gibt `view()` zurück.
- Routen: `GET /layout`, `PUT /layout` (Body kein Objekt → 400 `'Erwartet { layout, rev }'`; `LayoutError` → 400; `LayoutConflictError` → 409 mit `{ error, ...view() }`; sonst 500 `'Layout nicht gespeichert: …'`), `DELETE /layout`. `GET /buttons` entfernen. `press`-Route und WS-Handler suchen in `allButtons(store.get())`.
- Startmeldung: `` `${n} Knöpfe in ${g} Gruppen (Layout ${profile}), Treiber: …, Telemetrie: …` ``.
- `config/default.json`: `buttons` löschen. `web/shell.js`: `const del = (path) => request('DELETE', path);` und in `createApi` `del` ergänzen.
- Doku: `docs/ENTWICKLUNG.md` Abschnitt „Controls“ – Überschrift „Controls: Layout und Knöpfe“, Datei je Profil, Vorlagen, Übernahme von `buttons`, REST/WS mit Revision und 409, `layout.ts` als einzige Prüffunktion; Modulaufbau um `layout.ts`, `layoutStore.ts`, `data/layouts/` ergänzen. `docs/PROJEKT-BRIEFING.md`: Entscheidungszeile 2026-12-07 (Layout je Profil, Bearbeitung auf der Controls-Seite, nicht in den Einstellungen).

- [ ] **Step 4: Alle Tests laufen lassen, sie bestehen**

Run: `npm test`
Expected: PASS, 0 failures

- [ ] **Step 5: Commit**

```bash
git add -A src/modules/controls/index.ts config/default.json web/shell.js test docs/ENTWICKLUNG.md docs/PROJEKT-BRIEFING.md
git commit -m "Controls: Layout per REST/WS, Druck über aktuelles Layout, flache Buttons-Liste entfernt"
```

---

### Task 4: Reine UI-Logik – Layout-Operationen und Tastenaufnahme

**Files:**
- Create: `src/modules/controls/ui/layoutOps.js`, `src/modules/controls/ui/keyCapture.js` (beide ohne Importe, wie `telemetryView.js`)
- Create: `test/controls-layout-ui.test.mjs`
- Modify: `package.json` (test-Skript)

**Interfaces:**
- Consumes: JSON-Form des Layouts aus Task 3 (`{ version, groups: [{ id, label, code, buttons: [{ id, label, key?, hold?, icon?, guarded?, note?, action?, state? }] }] }`).
- Produces (alle geben ein neues Layout zurück, Eingabe bleibt unverändert):
  - `findButton(layout, id) → { group, index, button } | null`
  - `moveButton(layout, id, groupId, index)` – Index auf gültigen Bereich begrenzt; im selben Gruppe zählt der Index nach dem Herausnehmen
  - `upsertButton(layout, groupId, button)` – ersetzt per `id`, sonst hinten anhängen
  - `removeButton(layout, id)`
  - `moveGroup(layout, groupId, delta)` – begrenzt, kein Fehler am Rand
  - `upsertGroup(layout, { id, label, code })` – ersetzt Name/Kürzel, sonst neue leere Gruppe hinten
  - `removeGroup(layout, groupId)`
  - `uniqueId(layout, label, fallback)` – Slug aus `label` (klein, ä→ae, ö→oe, ü→ue, ß→ss, sonst `-`, max. 32), bei Belegung `-2`, `-3` …; über Knopf- und Gruppen-IDs
  - `groupCode(label)` – erste zwei Buchstaben/Ziffern in Großbuchstaben (Umlaute wie oben), sonst `'GR'`
  - `keyName(code) → string | null`, `isModifierCode(code) → boolean`, `comboFromCodes(codes: string[]) → string | null`

- [ ] **Step 1: Failing Tests schreiben**

```js
const lay = () => ({ version: 1, groups: [
  { id: 'a', label: 'A', code: 'AA', buttons: [{ id: 'x', label: 'X' }, { id: 'y', label: 'Y' }, { id: 'z', label: 'Z' }] },
  { id: 'b', label: 'B', code: 'BB', buttons: [] }] });
const ids = (l) => l.groups.map((g) => `${g.id}:${g.buttons.map((b) => b.id).join('')}`).join(' ');

test('moveButton: innerhalb, zwischen Gruppen, begrenzt, Eingabe unverändert', () => {
  const l = lay();
  assert.equal(ids(moveButton(l, 'x', 'a', 2)), 'a:yzx b:');
  assert.equal(ids(moveButton(l, 'z', 'a', 0)), 'a:zxy b:');
  assert.equal(ids(moveButton(l, 'y', 'b', 0)), 'a:xz b:y');
  assert.equal(ids(moveButton(l, 'x', 'b', 99)), 'a:yz b:x');
  assert.equal(ids(l), 'a:xyz b:');
});
test('upsert/remove Knopf und Gruppe, moveGroup', () => {
  assert.equal(upsertButton(lay(), 'a', { id: 'y', label: 'Neu' }).groups[0].buttons[1].label, 'Neu');
  assert.equal(ids(upsertButton(lay(), 'b', { id: 'n', label: 'N' })), 'a:xyz b:n');
  assert.equal(ids(removeButton(lay(), 'y')), 'a:xz b:');
  assert.equal(ids(moveGroup(lay(), 'b', -1)), 'b: a:xyz');
  assert.equal(ids(moveGroup(lay(), 'a', -1)), 'a:xyz b:');
  assert.equal(ids(upsertGroup(lay(), { id: 'c', label: 'C', code: 'CC' })), 'a:xyz b: c:');
  assert.equal(upsertGroup(lay(), { id: 'a', label: 'Neu', code: 'NE' }).groups[0].buttons.length, 3);
  assert.equal(ids(removeGroup(lay(), 'a')), 'b:');
  assert.equal(findButton(lay(), 'z').index, 2);
  assert.equal(findButton(lay(), 'q'), null);
});
test('uniqueId und groupCode', () => {
  assert.equal(uniqueId(lay(), 'Türen & Rampe', 'knopf'), 'tueren-rampe');
  assert.equal(uniqueId(lay(), 'X', 'knopf'), 'x-2');
  assert.equal(uniqueId(lay(), 'A', 'gruppe'), 'a-2');
  assert.equal(uniqueId(lay(), '!!!', 'knopf'), 'knopf');
  assert.equal(groupCode('Übersicht'), 'UE');
  assert.equal(groupCode('—'), 'GR');
});
test('Tastenaufnahme: Codes -> SC-Namen (US-Position)', () => {
  assert.equal(keyName('KeyZ'), 'z');            // deutsche Taste "Y"
  assert.equal(keyName('Digit1'), '1');
  assert.equal(keyName('F13'), 'f13');
  assert.equal(keyName('Numpad5'), 'np_5');
  assert.equal(keyName('NumpadEnter'), 'np_enter');
  assert.equal(keyName('IntlBackslash'), 'oem_102');
  assert.equal(keyName('BracketLeft'), 'lbracket');
  assert.equal(keyName('ArrowUp'), 'up');
  assert.equal(keyName('PageDown'), 'pgdn');
  assert.equal(keyName('AltRight'), 'ralt');
  assert.equal(keyName('MetaLeft'), null);
  assert.equal(comboFromCodes(['AltLeft', 'KeyN']), 'lalt+n');
  assert.equal(comboFromCodes(['ControlLeft', 'AltRight', 'KeyO']), 'ralt+o'); // AltGr unter Windows (Review Focus 1)
  assert.equal(comboFromCodes(['AltRight']), 'ralt');
  assert.equal(comboFromCodes(['ShiftLeft', 'ControlLeft', 'AltLeft', 'KeyA', 'KeyB']), null); // mehr als 4
  assert.equal(comboFromCodes(['MetaLeft', 'KeyA']), null);
  assert.equal(isModifierCode('ShiftRight'), true);
  assert.equal(isModifierCode('KeyA'), false);
});
```

- [ ] **Step 2: Tests laufen lassen, sie scheitern**

Run: `npm run build && node --test test/controls-layout-ui.test.mjs`
Expected: FAIL (Module fehlen)

- [ ] **Step 3: Beide Dateien schreiben**

`layoutOps.js`: jede Funktion beginnt mit `structuredClone(layout)` und ändert die Kopie. `keyCapture.js`: Tabelle `code → Name` nur für Namen, die `input/keys.ts` kennt (Buchstaben, Ziffern, F1–F24, Numpad inkl. `NumpadAdd/Subtract/Multiply/Divide/Decimal→np_period/Enter`, Pfeile, `Home/End/PageUp/PageDown/Insert/Delete`, `Space/Enter/Tab/Backspace/Escape`, `Minus→minus`, `Equal→equals`, `BracketLeft/Right`, `Semicolon`, `Quote→apostrophe`, `Backquote→grave`, `Backslash`, `Comma`, `Period`, `Slash`, `IntlBackslash→oem_102`, `CapsLock/NumLock/ScrollLock`, Modifier `ControlLeft/Right→lctrl/rctrl`, `ShiftLeft/Right`, `AltLeft/Right`). `comboFromCodes`: enthält die Liste `AltRight`, fällt `ControlLeft` weg; Modifier in gegebener Reihenfolge vor der Haupttaste; `null` bei unbekanntem Code oder mehr als 4 Tasten.

- [ ] **Step 4: Tests laufen lassen, sie bestehen**

Run: `npm run build && node --test test/controls-layout-ui.test.mjs`
Expected: PASS (4 Tests)

- [ ] **Step 5: Commit**

```bash
git add src/modules/controls/ui/layoutOps.js src/modules/controls/ui/keyCapture.js test/controls-layout-ui.test.mjs package.json
git commit -m "Controls: reine Logik für Layout-Bearbeitung und Tastenaufnahme"
```

---

### Task 5: Normalansicht – Gruppen statt flacher Liste (LIVE und PTU)

**Files:**
- Modify: `src/modules/controls/ui/index.js` (Laden `:170-220` und Knopfbau ersetzen)
- Modify: `web/shell.css` (Controls-Abschnitt ab `:368`, Handy-Block `:568-571`)
- Create (nicht im Repo): `/tmp/claude-0/-home-user-BlackHaloEnterpriseCompanion/aead5937-cafb-52fb-92c2-3ebd2d3b4427/scratchpad/shots/shots.mjs`

**Interfaces:**
- Consumes: `GET /api/controls/layout`, WS `controls:layout`, `controls:availability`, `controls:pressed`, `controls:error` (Task 3).
- Produces (für Task 6, innerhalb `ui/index.js`): Zustand `{ data, layout, rev, available }`, eine Funktion `render()` die `.ctl-groups` neu aufbaut (Maps `els`, `byId`, `stateEls`, `metaEls` werden dabei neu gefüllt, danach `renderTelemetry()` und `refreshAvailability()`), `keyEl(button)` baut einen Knopf. Task 6 erweitert genau diese Funktionen um den Bearbeitungsmodus.

- [ ] **Step 1: Sichtprüfungs-Skript anlegen** `/tmp/claude-0/-home-user-BlackHaloEnterpriseCompanion/aead5937-cafb-52fb-92c2-3ebd2d3b4427/scratchpad/shots/shots.mjs` (außerhalb des Repos, wird nicht committet):

Startet `startApp` aus `/home/user/BlackHaloEnterpriseCompanion/dist/core/app.js` mit frischem `dataRoot` (`mkdtempSync`), `localConfigPath` = `<dataRoot>/local.json` mit `{ "modules": { "controls": { "enabled": true, "driver": "mock" } } }`, `overrides: { server: { host: '127.0.0.1', port: 0 } }`. Playwright per `createRequire(import.meta.url)('playwright')` (wie `test/desktop.test.mjs:13`), `chromium.launch()`. Seite `http://127.0.0.1:<port>/#controls`, warten auf `.ctl-groups .key`. Bilder mit `deviceScaleFactor: 2`, `fullPage: true`:
- `live.png` – Viewport 1440×1000
- `phone.png` – Viewport 390×844, `isMobile: true`, `hasTouch: true`
- `ptu.png` – zweiter Start mit `<dataRoot>/core/settings.json` `{ version: 1, activeProfile: 'ptu', profiles: { ptu: { modules: { controls: { driver: 'keys' } } } } }` (Statuszeile, Instrumente, Schiffspanel sichtbar, Gruppe darin)
Prüft: keine `pageerror`/`console.error`; Anzahl `.key` = 16 unter LIVE; genau ein `.key-guard`; Klick auf „Fahrwerk“ erzeugt Logzeile „Gesendet“.

Run: `npm run build && NODE_PATH=/opt/node-tools/node_modules node /tmp/claude-0/-home-user-BlackHaloEnterpriseCompanion/aead5937-cafb-52fb-92c2-3ebd2d3b4427/scratchpad/shots/shots.mjs`
Expected: FAIL (`.ctl-groups` erscheint nicht)

- [ ] **Step 2: `ui/index.js` umbauen**

- Laden über `api.get('/api/controls/layout')`; Chips wie bisher; `byId` aus `layout.groups.flatMap(...)`. `logSpec(b)` nutzt `b.key`.
- `render()`: erste Gruppe in voller Breite, übrige in `.ctl-rest` (CSS-Spalten). Gruppe = `panel({ idx: g.code, title: g.label })` mit `.keys` darin (`data-group`). Leere Seite: `el('p', { class: 'empty' }, 'Keine Knöpfe. Über „Bearbeiten“ Gruppen und Knöpfe anlegen.')`.
- `keyEl(b)`: Aufbau und `aria-label` wie bisher (`ui/index.js:185-208`); Taste fehlt (und nicht game-action mit `action`): Keycap `el('span', { class: 'keycap missing' }, 'Taste fehlt')`; `key-meta` zeigt Halten-Text, sonst `note`; `guarded` → Knopf in `el('div', { class: 'key-guard' }, key)`. Klick wie bisher (`api.send('press', …)`), Knopf ohne Taste wird trotzdem gesendet – der Server antwortet mit der Meldung (eine Stelle der Wahrheit).
- PTU: `ship.keysSlot.append(groupsEl)` statt `keys` (`setupTelemetry`).
- WS `layout`: `layout`, `rev`, `available` übernehmen, `render()`.
- Entfernen: alter Knopf-Loop, `keys`-Container, Text „Keine Buttons konfiguriert.“

- [ ] **Step 3: CSS** (Vorlage: Entwurf `2026-12-07-controls-live.html`, Klassen umbenannt): `.ctl-groups { display: grid; gap: 20px }`, `.ctl-rest { columns: 2; column-gap: 20px }`, `.ctl-rest > .panel { break-inside: avoid; margin-bottom: 20px }`, `.ctl-groups .keys` = `.cl-body .keys` (auto-fill 150px, Abstand 10px, Innenabstand 16px 18px 18px), `.key-guard { grid-column: span 2; grid-row: span 2; padding: 10px; background: var(--hazard); clip-path wie .guard }` mit `.key-guard .key` wie `.guard .key` (Fläche `--bg-deep`, Rand `--amber`, Label 26px, Icon 36px), `.keycap { white-space: nowrap }`, `.keycap.missing { color: var(--warn) }`. `@media (max-width: 760px) { .ctl-rest { columns: 1 } }`. Kein Haltebalken (`.hold-bar`), keine Fußzeile `.cl-foot`, kein Tag „Reihenfolge von links nach rechts“ aus dem Entwurf.

- [ ] **Step 4: Prüfen**

Run: `npm test && NODE_PATH=/opt/node-tools/node_modules node /tmp/claude-0/-home-user-BlackHaloEnterpriseCompanion/aead5937-cafb-52fb-92c2-3ebd2d3b4427/scratchpad/shots/shots.mjs`
Expected: Tests PASS; Skript ohne Fehler, `live.png`, `phone.png`, `ptu.png` liegen in `/tmp/claude-0/-home-user-BlackHaloEnterpriseCompanion/aead5937-cafb-52fb-92c2-3ebd2d3b4427/scratchpad/shots/`. Bilder ansehen (Read-Tool): Gruppen wie Entwurf, Flugbereit mit Warnrahmen links in „Start und Landung“, Handy einspaltig, PTU mit Statuszeile/Instrumenten/Schiffspanel.

- [ ] **Step 5: Commit**

```bash
git add src/modules/controls/ui/index.js web/shell.css
git commit -m "Controls: Gruppen-Ansicht statt flacher Knopfliste"
```

---

### Task 6: Bearbeitungsmodus – Leiste, Dialoge, Ziehen, Speichern, Konflikt

**Files:**
- Modify: `src/modules/controls/ui/index.js`
- Create: `src/modules/controls/ui/dialogs.js`, `src/modules/controls/ui/drag.js`
- Modify: `web/shell.css`
- Modify: `docs/ANLEITUNG.md` (Abschnitt „Tasten anpassen“)
- Modify (nicht im Repo): `/tmp/claude-0/-home-user-BlackHaloEnterpriseCompanion/aead5937-cafb-52fb-92c2-3ebd2d3b4427/scratchpad/shots/shots.mjs`

**Interfaces:**
- Consumes: Task 4 (`layoutOps.js`, `keyCapture.js`), Task 5 (`render()`, `keyEl()`, Zustand), Task 3 (`PUT`/`DELETE /api/controls/layout`, `api.put`, `api.del`, 409-Body `{ error, rev, layout, available }`).
- Produces:
  - `dialogs.js`: `buttonDialog({ button, groups, groupId, index, count, templateKey, isNew }) → Promise<null | { remove: true } | { button, groupId, index }>`, `groupDialog({ group, isNew }) → Promise<null | { remove: true } | { label, code }>`, `confirmDialog(text, okLabel) → Promise<boolean>`; alle auf einem gemeinsamen internen `openDialog({ idx, title, body, foot })` mit `<dialog class="dlg">` + `showModal()`, beim Schließen aus dem DOM entfernt.
  - `drag.js`: `attachDrag(container, onDrop: (id, groupId, index) => void) → () => void` (abmelden).

- [ ] **Step 1: Sichtprüfungs-Skript erweitern** (schlägt vorerst fehl):
- `edit.png` (1440×1000): Klick „Bearbeiten“ → `.editbar` sichtbar, jeder Knopf hat `.grip`, „+ Knopf“ je Gruppe, „+ Gruppe“.
- Im Bearbeitungsmodus Klick auf „Fahrwerk“ öffnet den Dialog statt zu senden: danach steht im Log weiter „Noch keine Eingaben.“ bzw. keine neue Zeile (Anti-Ziel), Dialog schließen.
- `dialog.png`: Dialog „Knopf ändern“ für „Türen & Rampe“ (Feld „Taste“ mit Hinweis „Standard: ralt+o“, Tippen/Halten, Symbole).
- Aufnahme: „Aufnehmen“ klicken, `page.keyboard.down('Alt')`, `press('KeyN')`, `up('Alt')` → Feld zeigt `lalt+n`.
- Ziehen: Maus vom `.grip` von „Lichter“ in die Gruppe „Flug“ (`page.mouse.down/move(steps: 10)/up`), „Fertig“ → `GET /api/controls/layout` hat `lights` in `flight`.
- Konflikt: Seite im Bearbeitungsmodus, parallel per `fetch` PUT mit aktueller Revision → Hinweis „Layout wurde auf einem anderen Gerät geändert“ erscheint.
- Zurücksetzen: „Auf Standard zurücksetzen“ → Sicherheitsabfrage bestätigen → wieder 16 Knöpfe in Vorlagenordnung.
- `phone-edit.png` (390×844): Bearbeitungsmodus auf dem Handy.

Run: `npm run build && NODE_PATH=/opt/node-tools/node_modules node /tmp/claude-0/-home-user-BlackHaloEnterpriseCompanion/aead5937-cafb-52fb-92c2-3ebd2d3b4427/scratchpad/shots/shots.mjs`
Expected: FAIL („Bearbeiten“ fehlt)

- [ ] **Step 2: `dialogs.js` und `drag.js` schreiben**

`buttonDialog` (Markup nach Entwurf `…-edit.html#dlg`, Kürzel `KN`, Titel „Knopf ändern“ bzw. „Knopf anlegen“):
- „Name“ (`.input`, maxlength 40).
- „Taste“ mit `<small>Standard: <templateKey | keine></small>` (nur wenn der Knopf in der Vorlage steht): Textfeld (frei tippbar, leer = keine Taste) und Knopf „Aufnehmen“. Während der Aufnahme: Feld `.rec`, Text „Taste drücken …“; `keydown`/`keyup` am Dialog mit `preventDefault`, gehaltene Modifier-Codes sammeln; erste Nicht-Modifier-Taste oder Loslassen des letzten Modifiers ohne andere Taste → `comboFromCodes(…)`; `Escape` bricht ab; `null` → Hinweis „Diese Taste kennt das Spiel nicht“.
- „Auslösen“: `.seg` mit zwei `.seg-btn` (`aria-pressed`) „Tippen“/„Halten“; bei „Halten“ `<input type="number" step="0.1" min="0.1" max="10">` in Sekunden, Vorgabe 1,0 → `hold = Math.round(valueAsNumber * 1000)`.
- „Symbol“: Reihe von Icon-Knöpfen (`aria-pressed`) aus `['key','gear','lights','power','bolt','quantum','scan','mine','shieldUp','exit','door','target','up','swap','missile','ship']`.
- „Position“ (Tastatur-Alternative zum Ziehen): `select` mit den Gruppen, Knöpfe „Nach vorn“/„Nach hinten“ und Text „Platz <n> von <m>“.
- Fuß: „Löschen“ (nicht bei neu), „Abbrechen“, „Übernehmen“. Felder `action`, `state`, `guarded`, `note` werden unverändert aus `button` übernommen (nicht im Dialog).

`groupDialog`: „Name“ (maxlength 40), „Kürzel“ (2–3 Zeichen, beim Tippen groß; Vorgabe `groupCode(label)` bei neu), „Löschen“/„Abbrechen“/„Übernehmen“. `confirmDialog`: Text, „Abbrechen“, `okLabel`.

`attachDrag`: `pointerdown` auf `.grip` oder Knopf im Bearbeitungsmodus (nur Primärtaste/Touch), `setPointerCapture`; Ziehen beginnt nach 6 px; Ziel per `document.elementFromPoint` → nächster `.key[data-id]` (davor/danach nach Mittelpunkt in x) oder leere `.keys[data-group]` (ans Ende); Klassen `.dragging` am Knopf und `.drop-before`/`.drop-after` am Ziel; bei `pointerup` → `onDrop(id, groupId, index)`; `pointercancel` bricht ab; nach einem Ziehen den folgenden `click` unterdrücken. CSS `touch-action: none` nur auf `.editing .grip` und `.editing .key`.

- [ ] **Step 3: Bearbeitungsmodus in `ui/index.js`**

- Zustand ergänzen: `editing` (bool), `draft` (Layout-Kopie), `baseRev`, `saving`. `render()` rendert `editing ? draft : layout`; kein zweiter Renderweg.
- „Bearbeiten“ als `pageHead`-Aktion (Icon `wrench`), im Bearbeitungsmodus ausgeblendet; Chip „Bearbeiten“ in `page-meta`.
- `.editbar` (unter dem Seitenkopf): Text „**Bearbeitungsmodus.** Knöpfe ziehen zum Verschieben, auch in andere Gruppen. Tippen zum Ändern.“, „Auf Standard zurücksetzen“ (`reset`), „Abbrechen“, „Fertig“ (`check`, primär).
- Je Knopf im Bearbeitungsmodus: `.grip`, `.k-tools` mit „Ändern“ (`wrench`) und „Löschen“ (`trash`, sofort aus `draft`, Abbrechen macht es rückgängig); Klick auf den Knopf öffnet `buttonDialog` und sendet nie. Je Gruppe: `.g-tools` „Ändern“, „Nach oben“ (`up`, `moveGroup(-1)`), „Löschen“ (bei Knöpfen in der Gruppe erst `confirmDialog('Gruppe „<label>“ mit <n> Knöpfen löschen?', 'Löschen')`); `.k-add` „Knopf“ je Gruppe (neuer Knopf `{ id: uniqueId(draft, 'Neuer Knopf', 'knopf'), label: 'Neuer Knopf', icon: 'key' }`, Dialog „Knopf anlegen“, Abbrechen legt nichts an); `.g-add` „+ Gruppe“.
- „Fertig“: `saving = true`, `api.put('/api/controls/layout', { layout: draft, rev: baseRev })`; Erfolg → übernehmen, Modus verlassen; 400 → `showAlert(err.message, { title: 'Nicht gespeichert', autoHide: false })`, Modus bleibt; 409 → Konflikt-Hinweis (unten). „Abbrechen“ → `draft` verwerfen, `render()`. „Zurücksetzen“ → `confirmDialog('Alle Gruppen und Knöpfe auf die Standard-Vorlage zurücksetzen? Eigene Änderungen gehen verloren.', 'Zurücksetzen')` → `api.del(...)` → übernehmen, Modus verlassen.
- WS `layout`: nicht im Bearbeitungsmodus oder während `saving` → übernehmen und rendern; im Bearbeitungsmodus mit `rev !== baseRev` → Hinweis in der Leiste „Layout wurde auf einem anderen Gerät geändert.“ mit „Neu laden“ (Entwurf verwerfen, neuen Stand übernehmen) und „Meine Änderungen behalten“ (`baseRev = neue rev`, Hinweis weg). Der 409-Body zeigt denselben Hinweis.
- Beim Verlassen der Seite (`return`-Funktion von `mount`): Drag abmelden, offenen Dialog schließen.

- [ ] **Step 4: CSS** (Vorlage: Entwurf `…-edit.html`): `.editbar` (wie Entwurf), `.editing .key` (gestrichelt, `cursor: grab`), `.editing .key-top .keycap { display: none }`, `.grip`, `.k-tools`, `.k-tool`, `.k-tool.del`, `.k-add`, `.g-tools`, `.g-add`, `.key.dragging { opacity: .5 }`, `.drop-before`/`.drop-after` (Bernstein-Strich links/rechts), `dialog.dlg` (Breite `min(460px, 92vw)`, ohne Rand/Innenabstand, `::backdrop { background: rgba(5,6,8,.72) }`), `.dlg-body`, `.dlg-row`, `.dlg-two`, `.dlg-foot`, `.dlg .seg { grid-template-columns: repeat(2, 1fr) }`, `.icon-pick` (38×38, `aria-pressed="true"` Bernstein), `.input.rec`. Vorhandene `.seg`/`.seg-btn`/`.input`/`.field-label`/`.btn` wiederverwenden, nichts davon kopieren.

- [ ] **Step 5: Anleitung** – `docs/ANLEITUNG.md` „Tasten anpassen“ neu: Controls unter LIVE aus, Einschalten in den Einstellungen; Anpassen über „Bearbeiten“ auf der Controls-Seite (Knöpfe/Gruppen ändern, ziehen, „Aufnehmen“, „Auf Standard zurücksetzen“); gespeichert je Profil am PC, gilt auf allen Geräten; Tasten der Vorlage aus Community-Quellen, im Spiel prüfen; fehlende Tasten (z. B. „Türen & Rampe“) im Spiel belegen; Tastennamen und US-Layout-Hinweis bleiben; `buttons` in `local.json` nur noch als Entwickler-Weg (wird eine Gruppe).

- [ ] **Step 6: Prüfen**

Run: `npm test && NODE_PATH=/opt/node-tools/node_modules node /tmp/claude-0/-home-user-BlackHaloEnterpriseCompanion/aead5937-cafb-52fb-92c2-3ebd2d3b4427/scratchpad/shots/shots.mjs`
Expected: Tests PASS; Skript ohne Fehler, alle Bilder vorhanden; Bilder ansehen und mit den Entwürfen vergleichen.

- [ ] **Step 7: Commit**

```bash
git add src/modules/controls/ui web/shell.css docs/ANLEITUNG.md
git commit -m "Controls: Bearbeitungsmodus mit Dialogen, Ziehen und Konflikt-Hinweis"
```

---

### Task 7: Aufräumdurchgang, Sichtprüfung, Abnahme

**Files:**
- Modify: was der Durchgang findet (nur Branch-Änderungen und durch sie überflüssig gewordener Code)

**Interfaces:**
- Consumes: alles aus Task 1–6.
- Produces: grüner Build/Test, Diff-Statistik mit Begründung, Bilder für den Besitzer.

- [ ] **Step 1: Skill `simplify` auf den Branch-Diff (`git diff main...HEAD`) anwenden** und die Funde umsetzen, die Verhalten nicht ändern.

- [ ] **Step 2: Gezielte Prüfungen – jede mit leerem Ergebnis bzw. erklärtem Treffer**

```bash
grep -rn "parseButtons\|/buttons\|Keine Buttons\|keysSlot.append(keys)" src web test docs --include=*.ts --include=*.js --include=*.mjs --include=*.md
grep -n '"buttons"' config/default.json
# jeder Export der neuen Dateien hat einen Nutzer außerhalb der Datei (Tests zählen nur für reine Logik)
for f in layout layoutStore; do grep -o "export [a-z]* [A-Za-z]*" src/modules/controls/$f.ts; done
grep -o "export function [A-Za-z]*" src/modules/controls/ui/layoutOps.js src/modules/controls/ui/keyCapture.js src/modules/controls/ui/dialogs.js src/modules/controls/ui/drag.js
# jede neue CSS-Klasse kommt im UI-Code vor
git diff main...HEAD -- web/shell.css | grep -o "^\+\.[a-z-]*" | sort -u
```

Für jeden Export/jede Klasse mit `grep -rn` den Nutzer nachweisen; ungenutztes löschen. Außerdem: doppelte Logik zwischen `layout.ts` und Rest von `index.ts` (z. B. `num` nur noch an einer Stelle), Kommentare ohne Wert, Entwurfs-Reste (`cl-*`, `hold-bar`, `seg2`, `dlg-back`), unbenutzte Imports (`tsc` meldet sie nicht immer: per Auge in den geänderten Dateien).

- [ ] **Step 3: Abnahme**

Run: `npm run build && npm test && git diff --stat main...HEAD`
Expected: 0 failures. Richtwerte (ohne Tests, Doku, Vorlagen-JSON): `layout.ts` ≲ 130 Zeilen, `layoutStore.ts` ≲ 70, `index.ts` netto ≲ +30, `ui/index.js` ≲ 340, `dialogs.js` ≲ 180, `drag.js` ≲ 70, `layoutOps.js` ≲ 90, `keyCapture.js` ≲ 50, `shell.css` ≲ +90. Überschreitungen im Bericht begründen oder kürzen.

- [ ] **Step 4: Sichtprüfung neu laufen lassen**

Run: `NODE_PATH=/opt/node-tools/node_modules node /tmp/claude-0/-home-user-BlackHaloEnterpriseCompanion/aead5937-cafb-52fb-92c2-3ebd2d3b4427/scratchpad/shots/shots.mjs`
Expected: ohne Fehler; Bilder `live.png`, `edit.png`, `dialog.png`, `phone.png`, `phone-edit.png`, `ptu.png` in `/tmp/claude-0/-home-user-BlackHaloEnterpriseCompanion/aead5937-cafb-52fb-92c2-3ebd2d3b4427/scratchpad/shots/` (deviceScaleFactor 2). Pfade an den Teamleiter melden, der sie dem Besitzer schickt.

- [ ] **Step 5: Commit**

```bash
git add -A src web test docs config package.json
git commit -m "Controls: Aufräumen nach Layout-Umbau"
```
