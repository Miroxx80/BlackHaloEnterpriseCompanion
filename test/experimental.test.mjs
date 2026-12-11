// Experimentelle Funktionen: allgemeiner Schalter (general.experimental.enabled), Registry, Service, Live-Broadcast.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCoreSettings, SettingsError } from '../dist/core/settings.js';
import { EXPERIMENTAL_FEATURES, isExperimentalFeature } from '../dist/core/experimental.js';
import { startApp } from './helpers/startApp.mjs';

const log = { debug() {}, info() {}, warn() {}, error() {} };
let file;
beforeEach(() => {
  file = join(mkdtempSync(join(tmpdir(), 'bh-exp-')), 'core', 'settings.json');
});
const make = (extra = {}) => createCoreSettings({ role: 'companion', file, localSwitches: {}, log, ...extra });

// Ausgeliefert wird derzeit keine experimentelle Funktion. Damit die Infrastruktur trotzdem mit Einträgen geprüft wird,
// trägt der Test zwei eigene ein (die Liste ist nur für TypeScript readonly; Einstellungen und Server lesen dieselbe).
const SHIPPED = [...EXPERIMENTAL_FEATURES];
const FEATURE_IDS = ['test.first', 'test.second'];
EXPERIMENTAL_FEATURES.push(...FEATURE_IDS.map((id) => ({ id, label: `Name ${id}`, description: `Beschreibung ${id}` })));

test('Registry: ausgelieferte Liste ist leer, nur eingetragene IDs sind bekannt', () => {
  assert.deepEqual(SHIPPED, []);
  // gilt für jeden künftigen Eintrag
  for (const f of SHIPPED) {
    assert.match(f.id, /^[a-z]+\.[A-Za-z]+$/);
    assert.ok(f.label.length > 0 && f.description.length > 0);
  }
  assert.equal(new Set(SHIPPED.map((f) => f.id)).size, SHIPPED.length);
  for (const id of FEATURE_IDS) assert.equal(isExperimentalFeature(id), true);
  for (const id of ['controls.shapeEditor', 'controls.groups', 'test.gibtsnicht', '']) assert.equal(isExperimentalFeature(id), false, id);
});

test('Leere Liste: Schalter bleibt bedienbar, keine Funktion frei', () => {
  const added = EXPERIMENTAL_FEATURES.splice(0);
  try {
    const { service, experimental } = make();
    service.updateGeneral({ experimental: { enabled: true } });
    assert.deepEqual(service.profiles().general.experimental, { enabled: true, enabledSource: 'settings', features: [] });
    for (const id of FEATURE_IDS) assert.equal(experimental.isOn(id), false);
  } finally {
    EXPERIMENTAL_FEATURES.push(...added);
  }
});

test('Standard: aus, Funktionen gelistet, nichts geschrieben', () => {
  const { service, experimental } = make();
  const view = service.profiles().general.experimental;
  assert.equal(view.enabled, false);
  assert.equal(view.enabledSource, 'settings');
  assert.deepEqual(view.features, EXPERIMENTAL_FEATURES);
  assert.equal(experimental.enabled(), false);
  for (const id of FEATURE_IDS) assert.equal(experimental.isOn(id), false);
  assert.equal(existsSync(file), false);
});

test('Einschalten: gespeichert, kein Neustart, Listener nur bei Änderung, Modul-Schalter bleiben', async () => {
  let restarts = 0;
  const { service, experimental } = make({ requestRestart: () => restarts++, restartDelayMs: 0 });
  const seen = [];
  experimental.onChange((v) => seen.push(v.enabled));
  service.updateGeneral({ modules: { dev: { enabled: true } } });
  await new Promise((r) => setTimeout(r, 10));
  restarts = 0;
  assert.deepEqual(service.updateGeneral({ experimental: { enabled: true } }), { restart: false });
  for (const id of FEATURE_IDS) assert.equal(experimental.isOn(id), true);
  assert.equal(experimental.isOn('gibtsnicht'), false, 'unbekannte ID nie frei');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).general, { modules: { dev: { enabled: true } }, experimental: { enabled: true } });
  // gleicher Wert: kein weiterer Aufruf; andere Änderungen behalten den Schalter
  service.updateGeneral({ experimental: { enabled: true } });
  service.update('live', { languagePack: 'starstrings' });
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).general.experimental.enabled, true);
  service.updateGeneral({ experimental: { enabled: false } });
  assert.deepEqual(seen, [true, false]);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(restarts, 0, 'experimentelle Funktionen wirken ohne Neustart');
  // nach einem Start neu eingelesen
  const again = make();
  assert.equal(again.experimental.enabled(), false);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).general.experimental.enabled, false);
});

test('Datei: Version 2 ohne experimental gültig, ungültiger Wert fällt auf aus', () => {
  mkdirSync(join(file, '..'));
  writeFileSync(file, JSON.stringify({ version: 2, activeProfile: 'live', profiles: {}, general: { modules: { dev: { enabled: true } } } }));
  assert.equal(make().experimental.enabled(), false);
  assert.equal(make().moduleLayer().dev.enabled, true);
  writeFileSync(file, JSON.stringify({ version: 2, activeProfile: 'live', profiles: {}, general: { experimental: { enabled: 'ja' } } }));
  assert.equal(make().experimental.enabled(), false);
  writeFileSync(file, JSON.stringify({ version: 2, activeProfile: 'live', profiles: {}, general: { experimental: { enabled: true } } }));
  assert.equal(make().experimental.enabled(), true);
});

test('ungültige Patches mit deutscher Meldung abgelehnt, nichts gespeichert', () => {
  const { service } = make();
  const bad = [
    [{ experimental: { enabled: 'ja' } }, /true oder false/],
    [{ experimental: { enabled: 1 } }, /true oder false/],
    [{ experimental: { enabled: null } }, /true oder false/],
    [{ experimental: true }, /experimental muss ein Objekt sein/],
    [{ experimental: [] }, /experimental muss ein Objekt sein/],
    [{ experimental: { features: ['test.first'] } }, /Unbekannte Einstellung in experimental: features/],
    [{ experimental: { enabled: true }, foo: 1 }, /Unbekannte Einstellung in Allgemein: foo/],
    [{ experimental: { enabled: true }, modules: { dev: { enabled: 'ja' } } }, /true oder false/],
  ];
  for (const [patch, want] of bad) assert.throws(() => service.updateGeneral(patch), want, JSON.stringify(patch));
  assert.throws(() => service.updateGeneral({ experimental: 'x' }), SettingsError);
  assert.equal(existsSync(file), false);
  assert.deepEqual(service.updateGeneral({ experimental: {} }), { restart: false });
});

test('local.json legt fest: gesperrt, gespeicherter Wert wirkt nicht, kein Listener', () => {
  const { service, experimental } = make({ localExperimental: true });
  const seen = [];
  experimental.onChange((v) => seen.push(v.enabled));
  assert.deepEqual({ ...service.profiles().general.experimental, features: undefined }, { enabled: true, enabledSource: 'local', features: undefined });
  assert.equal(experimental.isOn('test.first'), true);
  service.updateGeneral({ experimental: { enabled: false } });
  assert.equal(experimental.enabled(), true);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).general.experimental.enabled, false, 'gespeichert, gilt ohne local.json');
  assert.deepEqual(seen, []);
});

test('Hub: immer aus, auch mit local.json', () => {
  const { experimental } = createCoreSettings({ role: 'hub', file, localSwitches: {}, localExperimental: true, log });
  assert.equal(experimental.enabled(), false);
  assert.equal(experimental.view().enabledSource, 'settings');
});

// --- über den Server ---
const opts = (dataRoot, extra = {}) => ({
  overrides: { server: { host: '127.0.0.1', port: 0 }, ...extra },
  dataRoot,
  localConfigPath: join(dataRoot, 'local.json'),
});
const newRoot = () => mkdtempSync(join(tmpdir(), 'bh-exp-app-'));

function openWs(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const inbox = [];
    const waiters = [];
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      const i = waiters.findIndex((w) => w.type === msg.type);
      if (i >= 0) waiters.splice(i, 1)[0].resolve(msg);
      else inbox.push(msg);
    };
    ws.onerror = () => reject(new Error('WS-Fehler'));
    ws.onopen = () =>
      resolve({
        next: (type) =>
          new Promise((res, rej) => {
            const i = inbox.findIndex((m) => m.type === type);
            if (i >= 0) return res(inbox.splice(i, 1)[0]);
            const t = setTimeout(() => rej(new Error(`Timeout auf ${type}`)), 2000);
            waiters.push({ type, resolve: (m) => { clearTimeout(t); res(m); } });
          }),
        pending: (type) => inbox.some((m) => m.type === type),
        close: () => ws.close(),
      });
  });
}
const patchGeneral = (app, body) =>
  fetch(`http://127.0.0.1:${app.port}/api/settings/general`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('Server: Stand in /api/modules und core:hello, Änderung live an alle Geräte, ohne Neustart', async () => {
  const dataRoot = newRoot();
  let restarts = 0;
  const app = await startApp({ ...opts(dataRoot), requestRestart: () => restarts++ });
  try {
    const mods = await (await fetch(`http://127.0.0.1:${app.port}/api/modules`)).json();
    assert.deepEqual(mods.experimental, { enabled: false, features: [] });
    const a = await openWs(app.port);
    const b = await openWs(app.port);
    assert.deepEqual((await a.next('core:hello')).payload.experimental, { enabled: false, features: [] });
    await b.next('core:hello');

    const res = await patchGeneral(app, { experimental: { enabled: true } });
    assert.equal(res.status, 200);
    const out = await res.json();
    assert.equal(out.restart, false);
    assert.equal(out.general.experimental.enabled, true);
    for (const ws of [a, b]) assert.deepEqual((await ws.next('core:experimental')).payload, { enabled: true, features: FEATURE_IDS });
    assert.equal((await a.next('settings:changed')).payload.general.experimental.enabled, true);
    assert.deepEqual((await (await fetch(`http://127.0.0.1:${app.port}/api/modules`)).json()).experimental, { enabled: true, features: FEATURE_IDS });

    // andere Änderung: kein core:experimental
    await fetch(`http://127.0.0.1:${app.port}/api/settings/profiles/live`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ languagePack: 'starstrings' }) });
    await a.next('settings:changed');
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(a.pending('core:experimental'), false);

    const bad = await patchGeneral(app, { experimental: { enabled: 'an' } });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /true oder false/);
    a.close();
    b.close();
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(restarts, 0);
  } finally {
    await app.stop();
  }
  // bleibt nach einem Neustart
  const again = await startApp(opts(dataRoot));
  try {
    assert.equal((await (await fetch(`http://127.0.0.1:${again.port}/api/modules`)).json()).experimental.enabled, true);
  } finally {
    await again.stop();
  }
});

test('Server: local.json legt fest (gesperrt), ungültiger Wert wird ignoriert', async () => {
  const dataRoot = newRoot();
  writeFileSync(join(dataRoot, 'local.json'), JSON.stringify({ experimental: { enabled: true } }));
  let app = await startApp(opts(dataRoot));
  try {
    const view = await (await fetch(`http://127.0.0.1:${app.port}/api/settings`)).json();
    assert.equal(view.general.experimental.enabled, true);
    assert.equal(view.general.experimental.enabledSource, 'local');
    const out = await (await patchGeneral(app, { experimental: { enabled: false } })).json();
    assert.equal(out.general.experimental.enabled, true, 'local.json gewinnt');
  } finally {
    await app.stop();
  }
  writeFileSync(join(dataRoot, 'local.json'), JSON.stringify({ experimental: { enabled: 'true' } }));
  app = await startApp(opts(dataRoot));
  try {
    const view = await (await fetch(`http://127.0.0.1:${app.port}/api/settings`)).json();
    assert.deepEqual({ enabled: view.general.experimental.enabled, src: view.general.experimental.enabledSource }, { enabled: false, src: 'settings' }, 'gespeicherter Wert (aus) gilt');
  } finally {
    await app.stop();
  }
});

test('Hub: experimental immer aus', async () => {
  const dataRoot = newRoot();
  const app = await startApp(opts(dataRoot, { role: 'hub' }));
  try {
    assert.deepEqual((await (await fetch(`http://127.0.0.1:${app.port}/api/modules`)).json()).experimental, { enabled: false, features: [] });
  } finally {
    await app.stop();
  }
});
