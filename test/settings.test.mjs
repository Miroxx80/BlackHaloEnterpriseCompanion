// Profil-Ebene in der Config: settings.json -> Profil-Werte kommen bei den Modulen an.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../dist/core/app.js';

const opts = (dataRoot, extra = {}) => ({
  overrides: { server: { host: '127.0.0.1', port: 0 }, ...extra },
  dataRoot,
  localConfigPath: join(dataRoot, 'local.json'),
});
const newRoot = () => mkdtempSync(join(tmpdir(), 'bh-settings-'));
const writeSettings = (dataRoot, obj, raw) => {
  mkdirSync(join(dataRoot, 'core'), { recursive: true });
  writeFileSync(join(dataRoot, 'core', 'settings.json'), raw ?? JSON.stringify(obj));
};
const modules = async (app) => (await fetch(`http://127.0.0.1:${app.port}/api/modules`)).json();
const controls = (mods) => mods.modules.find((m) => m.id === 'controls');
const dev = (mods) => mods.modules.find((m) => m.id === 'dev');

function hello(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const t = setTimeout(() => reject(new Error('Timeout auf core:hello')), 2000);
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === 'core:hello') {
        clearTimeout(t);
        ws.close();
        resolve(msg.payload);
      }
    };
    ws.onerror = () => reject(new Error('WS-Fehler'));
  });
}

async function withApp(o, fn) {
  const app = await startApp(o);
  try {
    await fn(app);
  } finally {
    await app.stop();
  }
}

test('ohne settings.json: wie heute (live, Controls aus, keine Datei)', async () => {
  const dataRoot = newRoot();
  await withApp(opts(dataRoot), async (app) => {
    const mods = await modules(app);
    assert.equal(controls(mods).state, 'disabled');
    assert.equal(dev(mods).state, 'disabled', 'Dev-Modul ist standardmäßig aus');
    assert.equal(mods.profile.profile, 'live');
    assert.equal((await hello(app.port)).modules !== undefined, true);
    assert.equal((await hello(app.port)).profile.profile, 'live');
  });
  assert.equal(existsSync(join(dataRoot, 'core', 'settings.json')), false);
});

test('Profil ptu: Werte kommen bei Controls an (Treiber keys -> läuft)', async () => {
  const dataRoot = newRoot();
  writeSettings(dataRoot, { version: 1, activeProfile: 'ptu', profiles: { ptu: { languagePack: 'standard', modules: { controls: { enabled: true, driver: 'keys', telemetry: { source: 'off' } } } } } });
  await withApp(opts(dataRoot), async (app) => {
    const mods = await modules(app);
    assert.equal(controls(mods).state, 'running');
    assert.equal(mods.profile.profile, 'ptu');
    const b = await (await fetch(`http://127.0.0.1:${app.port}/api/controls/buttons`)).json();
    assert.equal(b.driver, 'mock');
    assert.equal(b.telemetry, 'off');
  });
});

test('Profil ptu mit Standardwerten: Controls läuft mit dem Standardtreiber', async () => {
  const dataRoot = newRoot();
  writeSettings(dataRoot, { version: 1, activeProfile: 'ptu' });
  await withApp(opts(dataRoot), async (app) => {
    assert.equal(controls(await modules(app)).state, 'running');
  });
});

test('Profil ptu mit Standardwerten: Treiber game-action, Controls läuft', async () => {
  const dataRoot = newRoot();
  writeSettings(dataRoot, { version: 1, activeProfile: 'ptu', profiles: { ptu: { modules: { controls: { telemetry: { source: 'off' } } } } } });
  await withApp(opts(dataRoot), async (app) => {
    assert.equal(controls(await modules(app)).state, 'running');
    const b = await (await fetch(`http://127.0.0.1:${app.port}/api/controls/buttons`)).json();
    assert.equal(b.driver, 'game-action');
  });
});

test('local.json überstimmt das Profil', async () => {
  const dataRoot = newRoot();
  writeSettings(dataRoot, { version: 1, activeProfile: 'ptu', profiles: { ptu: { modules: { controls: { driver: 'keys' } } } } });
  writeFileSync(join(dataRoot, 'local.json'), JSON.stringify({ modules: { controls: { enabled: false } } }));
  await withApp(opts(dataRoot), async (app) => {
    assert.equal(controls(await modules(app)).state, 'disabled');
  });
});

test('Overrides gewinnen weiter (Tests bleiben steuerbar)', async () => {
  const dataRoot = newRoot();
  writeSettings(dataRoot, { version: 1, activeProfile: 'ptu' });
  await withApp(opts(dataRoot, { modules: { controls: { driver: 'mock' } } }), async (app) => {
    assert.equal(controls(await modules(app)).state, 'running');
  });
});

test('kaputte settings.json: Start wie heute', async () => {
  const dataRoot = newRoot();
  writeSettings(dataRoot, null, '{kaputt');
  await withApp(opts(dataRoot), async (app) => {
    const mods = await modules(app);
    assert.equal(controls(mods).state, 'disabled');
    assert.equal(mods.profile.profile, 'live');
  });
});

test('Hub: keine Profil-Ebene, profile null', async () => {
  const dataRoot = newRoot();
  writeSettings(dataRoot, { version: 1, activeProfile: 'ptu' });
  await withApp(opts(dataRoot, { role: 'hub' }), async (app) => {
    const mods = await modules(app);
    assert.equal(mods.profile, null);
    assert.equal(mods.role, 'hub');
  });
});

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
        close: () => ws.close(),
      });
  });
}
const send = (app, method, path, body, raw) =>
  fetch(`http://127.0.0.1:${app.port}/api/settings${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('REST: lesen, ändern, ungültige Eingaben abgelehnt, WS settings:changed', async () => {
  const dataRoot = newRoot();
  await withApp(opts(dataRoot), async (app) => {
    const view = await (await send(app, 'GET', '')).json();
    assert.equal(view.active, 'live');
    assert.equal(view.running, 'live');
    assert.equal(view.restartAvailable, false);
    assert.deepEqual(view.profiles.map((p) => p.id), ['live', 'ptu']);

    const ws = await openWs(app.port);
    await ws.next('core:hello');
    const res = await send(app, 'PATCH', '/profiles/live', { languagePack: 'starstrings' });
    assert.equal(res.status, 200);
    const out = await res.json();
    assert.equal(out.restart, false);
    assert.equal(out.current.languagePack, 'starstrings');
    const msg = await ws.next('settings:changed');
    assert.equal(msg.payload.current.languagePack, 'starstrings');
    ws.close();

    const file = join(dataRoot, 'core', 'settings.json');
    const before = readFileSync(file, 'utf8');
    const bad = [
      ['PATCH', '/profiles/ptu', { languagePack: 'starstrings' }],
      ['PATCH', '/profiles/ptu', { modules: { controls: { telemetry: { grpc: { port: 0 } } } } }],
      ['PATCH', '/profiles/ptu', { modules: { controls: { telemetry: { grpc: { port: 70000 } } } } }],
      ['PATCH', '/profiles/ptu', { modules: { controls: { telemetry: { grpc: { port: 'abc' } } } } }],
      ['PATCH', '/profiles/live', { modules: { controls: { driver: 'game-action' } } }],
      ['PATCH', '/profiles/ptu', { modules: { controls: { telemetry: { source: 'mock' } } } }],
      ['PATCH', '/profiles/live', { modules: { dev: { enabled: true } } }],
      ['PATCH', '/general', { dev: { enabled: 'ja' } }],
      ['PATCH', '/general', { dev: { visible: true } }],
      ['PATCH', '/general', { dev: true }],
      ['PATCH', '/general', { modules: { dev: { enabled: true } } }],
      ['PATCH', '/general', undefined, '[]'],
      ['PATCH', '/profiles/live', { foo: 1 }],
      ['PATCH', '/profiles/pu', {}],
      ['PATCH', '/profiles/live', undefined, '[]'],
      ['POST', '/active', { profile: 'pu' }],
    ];
    for (const [m, p, b, raw] of bad) {
      const r = await send(app, m, p, b, raw);
      assert.equal(r.status, 400, `${m} ${p} ${raw ?? JSON.stringify(b)}`);
      const body = await r.json();
      assert.match(body.error, /[a-zäöü]/i);
      assert.equal(readFileSync(file, 'utf8'), before);
    }
  });
});

test('Profilwechsel fordert den Neustart an', async () => {
  const dataRoot = newRoot();
  let calls = 0;
  await withApp({ ...opts(dataRoot), requestRestart: () => calls++ }, async (app) => {
    const r = await send(app, 'POST', '/active', { profile: 'ptu' });
    assert.equal(r.status, 200);
    const out = await r.json();
    assert.equal(out.restart, true);
    assert.equal(out.active, 'ptu');
    assert.equal(out.running, 'live');
    await sleep(300);
    assert.equal(calls, 1);
    assert.equal(JSON.parse(readFileSync(join(dataRoot, 'core', 'settings.json'), 'utf8')).activeProfile, 'ptu');
  });
});

test('local.json-Schalter auf der Seite als gesperrt gemeldet', async () => {
  const dataRoot = newRoot();
  writeFileSync(join(dataRoot, 'local.json'), JSON.stringify({ modules: { controls: { enabled: true } } }));
  await withApp(opts(dataRoot), async (app) => {
    const view = await (await send(app, 'GET', '')).json();
    const c = view.profiles.find((p) => p.id === 'live').modules.controls;
    assert.equal(c.enabledSource, 'local');
    assert.equal(c.enabled, true);
    assert.deepEqual(view.general.dev, { enabled: false, enabledSource: 'settings' });
  });
});

test('Dev-Modul: local.json gewinnt und wird als gesperrt gemeldet', async () => {
  const dataRoot = newRoot();
  writeFileSync(join(dataRoot, 'local.json'), JSON.stringify({ modules: { dev: { enabled: true } } }));
  await withApp(opts(dataRoot), async (app) => {
    assert.equal(dev(await modules(app)).state, 'running');
    const view = await (await send(app, 'GET', '')).json();
    assert.deepEqual(view.general.dev, { enabled: true, enabledSource: 'local' });
    // Speichern geht, wirkt aber nicht, solange local.json den Schalter festlegt
    const out = await (await send(app, 'PATCH', '/general', { dev: { enabled: false } })).json();
    assert.equal(out.restart, false);
    assert.deepEqual(out.general.dev, { enabled: true, enabledSource: 'local' });
  });
  await withApp(opts(dataRoot), async (app) => {
    assert.equal(dev(await modules(app)).state, 'running', 'local.json gewinnt weiter');
  });
});

test('Dev-Modul: früherer Schalter je Profil in settings.json wird allgemein übernommen', async () => {
  const dataRoot = newRoot();
  writeSettings(dataRoot, { version: 1, activeProfile: 'live', profiles: { live: { modules: { dev: { enabled: false } } }, ptu: { modules: { dev: { enabled: true } } } } });
  await withApp(opts(dataRoot), async (app) => {
    assert.equal(dev(await modules(app)).state, 'running', 'an, weil er unter PTU an war');
    const view = await (await send(app, 'GET', '')).json();
    assert.deepEqual(view.general.dev, { enabled: true, enabledSource: 'settings' });
    assert.equal('dev' in view.profiles[0].modules, false);
  });
});

test('Dev-Modul ohne Neustart-Zugang: Schalter gilt nach dem nächsten Start', async () => {
  const dataRoot = newRoot();
  await withApp(opts(dataRoot), async (app) => {
    assert.equal(dev(await modules(app)).state, 'disabled');
    assert.equal(dev(await modules(app)).nav.hideWhenDisabled, true, 'aus = nicht in der Navigation');
    assert.equal((await fetch(`http://127.0.0.1:${app.port}/api/dev`)).status, 404);
    const ws = await openWs(app.port);
    await ws.next('core:hello');
    const out = await (await send(app, 'PATCH', '/general', { dev: { enabled: true } })).json();
    assert.equal(out.restart, false);
    assert.deepEqual(out.general.dev, { enabled: true, enabledSource: 'settings' });
    assert.deepEqual((await ws.next('settings:changed')).payload.general.dev, { enabled: true, enabledSource: 'settings' });
    ws.close();
    assert.deepEqual(JSON.parse(readFileSync(join(dataRoot, 'core', 'settings.json'), 'utf8')).general, { dev: { enabled: true } });
    assert.equal(dev(await modules(app)).state, 'disabled', 'erst nach dem nächsten Start');
  });
  await withApp(opts(dataRoot), async (app) => {
    assert.equal(dev(await modules(app)).state, 'running');
    assert.equal((await fetch(`http://127.0.0.1:${app.port}/api/dev`)).status, 200);
    assert.equal((await fetch(`http://127.0.0.1:${app.port}/modules/dev/index.js`)).status, 200);
    // wieder aus
    assert.equal((await send(app, 'PATCH', '/general', { dev: { enabled: false } })).status, 200);
  });
  await withApp(opts(dataRoot), async (app) => {
    assert.equal(dev(await modules(app)).state, 'disabled');
  });
  // allgemein: gilt auch nach dem Wechsel auf PTU
  await withApp(opts(dataRoot), async (app) => {
    await send(app, 'PATCH', '/general', { dev: { enabled: true } });
    await send(app, 'POST', '/active', { profile: 'ptu' });
  });
  await withApp(opts(dataRoot), async (app) => {
    const mods = await modules(app);
    assert.equal(mods.profile.profile, 'ptu');
    assert.equal(dev(mods).state, 'running');
  });
});

test('Änderung mit Neustart am laufenden Profil fordert den Neustart genau einmal an', async () => {
  const dataRoot = newRoot();
  let calls = 0;
  await withApp({ ...opts(dataRoot), requestRestart: () => calls++ }, async (app) => {
    const r = await send(app, 'PATCH', '/profiles/live', { modules: { controls: { enabled: true } } });
    assert.equal((await r.json()).restart, true);
    const r2 = await send(app, 'PATCH', '/profiles/live', { modules: { controls: { enabled: false } } });
    assert.equal((await r2.json()).restart, true);
    const r3 = await send(app, 'PATCH', '/general', { dev: { enabled: true } });
    assert.equal((await r3.json()).restart, true);
    await sleep(300);
    assert.equal(calls, 1);
  });
});

test('Änderung ohne Neustart-Zugang meldet restart:false und plant nichts', async () => {
  const dataRoot = newRoot();
  await withApp(opts(dataRoot), async (app) => {
    const r = await send(app, 'PATCH', '/profiles/live', { modules: { controls: { enabled: true } } });
    const out = await r.json();
    assert.equal(out.restart, false);
    assert.equal(out.restartAvailable, false);
  });
});

test('Änderung am anderen Profil oder am Sprachpaket startet nicht neu', async () => {
  const dataRoot = newRoot();
  let calls = 0;
  await withApp({ ...opts(dataRoot), requestRestart: () => calls++ }, async (app) => {
    assert.equal((await (await send(app, 'PATCH', '/profiles/ptu', { modules: { controls: { enabled: false } } })).json()).restart, false);
    assert.equal((await (await send(app, 'PATCH', '/general', { dev: { enabled: false } })).json()).restart, false, 'Dev bleibt aus: kein Neustart');
    assert.equal((await (await send(app, 'PATCH', '/profiles/live', { languagePack: 'starstrings' })).json()).restart, false);
    await sleep(300);
    assert.equal(calls, 0);
  });
});

test('bootId: stabil innerhalb eines Starts, neu bei jedem Start', async () => {
  const dataRoot = newRoot();
  let first;
  await withApp(opts(dataRoot), async (app) => {
    const a = (await (await send(app, 'GET', '')).json()).bootId;
    const b = (await (await send(app, 'GET', '')).json()).bootId;
    assert.equal(typeof a, 'string');
    assert.ok(a.length > 0);
    assert.equal(a, b);
    first = a;
  });
  await withApp(opts(dataRoot), async (app) => {
    assert.notEqual((await (await send(app, 'GET', '')).json()).bootId, first);
  });
});
