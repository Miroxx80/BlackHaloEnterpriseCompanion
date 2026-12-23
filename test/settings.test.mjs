// Profil-Ebene in der Config: settings.json -> Profil-Werte kommen bei den Modulen an.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as nodeModule from 'node:module';
import { startApp } from './helpers/startApp.mjs';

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
const mod = (mods, id) => mods.modules.find((m) => m.id === id);
const controls = (mods) => mod(mods, 'controls');
const dev = (mods) => mod(mods, 'dev');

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
  writeSettings(dataRoot, { version: 2, activeProfile: 'ptu', profiles: { ptu: { languagePack: 'standard', modules: { controls: { driver: 'keys', telemetry: { source: 'off' } } } } }, general: { modules: { controls: { enabled: true } } } });
  await withApp(opts(dataRoot), async (app) => {
    const mods = await modules(app);
    assert.equal(controls(mods).state, 'running');
    assert.equal(mods.profile.profile, 'ptu');
    const b = await (await fetch(`http://127.0.0.1:${app.port}/api/controls/layout`)).json();
    // Der Testhelfer ersetzt den Tasten-Treiber durch einen Mock
    assert.equal(b.driver, 'tasten-mock');
    assert.equal(b.testMode, false);
    assert.equal(b.profile, 'ptu');
    assert.equal(b.telemetry, 'off');
  });
});

test('Version 1 mit aktivem PTU (Controls dort im Standard an): Controls läuft mit dem Standardtreiber', async () => {
  const dataRoot = newRoot();
  writeSettings(dataRoot, { version: 1, activeProfile: 'ptu' });
  await withApp(opts(dataRoot), async (app) => {
    assert.equal(controls(await modules(app)).state, 'running');
  });
});

test('Version 2, PTU ohne Schalter: Controls aus (Standard für alle Profile)', async () => {
  const dataRoot = newRoot();
  writeSettings(dataRoot, { version: 2, activeProfile: 'ptu' });
  await withApp(opts(dataRoot), async (app) => {
    assert.equal(controls(await modules(app)).state, 'disabled');
  });
});

test('Profil ptu mit Standardwerten: Treiber game-action, Controls läuft', async () => {
  const dataRoot = newRoot();
  writeSettings(dataRoot, { version: 2, activeProfile: 'ptu', profiles: { ptu: { modules: { controls: { telemetry: { source: 'off' } } } } }, general: { modules: { controls: { enabled: true } } } });
  await withApp(opts(dataRoot), async (app) => {
    assert.equal(controls(await modules(app)).state, 'running');
    const b = await (await fetch(`http://127.0.0.1:${app.port}/api/controls/layout`)).json();
    assert.equal(b.driver, 'game-action');
  });
});

test('local.json überstimmt die Einstellungen', async () => {
  const dataRoot = newRoot();
  writeSettings(dataRoot, { version: 2, activeProfile: 'ptu', profiles: { ptu: { modules: { controls: { driver: 'keys' } } } }, general: { modules: { controls: { enabled: true } } } });
  writeFileSync(join(dataRoot, 'local.json'), JSON.stringify({ modules: { controls: { enabled: false } } }));
  await withApp(opts(dataRoot), async (app) => {
    assert.equal(controls(await modules(app)).state, 'disabled');
  });
});

test('local.json: Modul-Schalter, der kein true/false ist, wird ignoriert (Anzeige und Modul stimmen überein)', async () => {
  for (const bad of ['false', 0, null, 'true']) {
    for (const on of [false, true]) {
      const dataRoot = newRoot();
      writeSettings(dataRoot, { version: 2, activeProfile: 'live', general: { modules: { controls: { enabled: on }, mining: { enabled: !on } } } });
      writeFileSync(join(dataRoot, 'local.json'), JSON.stringify({ modules: { controls: { enabled: bad, driver: 'mock' }, mining: { enabled: bad } } }));
      await withApp(opts(dataRoot), async (app) => {
        const mods = await modules(app);
        const label = `${JSON.stringify(bad)}, Einstellung ${on}`;
        assert.equal(controls(mods).state, on ? 'running' : 'disabled', label);
        assert.equal(mod(mods, 'mining').state, on ? 'disabled' : 'running', label);
        const view = await (await send(app, 'GET', '')).json();
        assert.deepEqual(view.general.modules.controls, { label: 'Controls', enabled: on, enabledSource: 'settings' }, label);
        assert.equal((await fetch(`http://127.0.0.1:${app.port}/api/controls/layout`)).status, on ? 200 : 404, label);
      });
    }
  }
});

test('Overrides gewinnen weiter (Tests bleiben steuerbar)', async () => {
  const dataRoot = newRoot();
  writeSettings(dataRoot, { version: 2, activeProfile: 'ptu' });
  await withApp(opts(dataRoot, { modules: { controls: { driver: 'mock', enabled: true } } }), async (app) => {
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
      ['PATCH', '/profiles/live', { modules: { controls: { driver: 'windows' } } }],
      ['PATCH', '/profiles/live', { modules: { controls: { telemetry: { grpc: { port: 0 } } } } }],
      ['PATCH', '/profiles/ptu', { modules: { controls: { telemetry: { source: 'mock' } } } }],
      ['PATCH', '/profiles/live', { modules: { dev: { enabled: true } } }],
      ['PATCH', '/profiles/live', { modules: { controls: { enabled: true } } }],
      ['PATCH', '/general', { modules: { dev: { enabled: 'ja' } } }],
      ['PATCH', '/general', { modules: { dev: { visible: true } } }],
      ['PATCH', '/general', { modules: { dev: true } }],
      ['PATCH', '/general', { modules: { settings: { enabled: false } } }],
      ['PATCH', '/general', { modules: { gibtsnicht: { enabled: false } } }],
      ['PATCH', '/general', { dev: { enabled: true } }],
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
    assert.deepEqual(view.general.modules.controls, { label: 'Controls', enabled: true, enabledSource: 'local' });
    assert.deepEqual(view.general.modules.dev, { label: 'Dev', enabled: false, enabledSource: 'settings' });
    assert.deepEqual(Object.keys(view.general.modules), ['controls', 'mining', 'mining-location', 'blueprints', 'navigation', 'pairing', 'status', 'dev']);
    assert.equal('enabled' in view.profiles[0].modules.controls, false, 'nicht mehr je Profil');
  });
});

test('Dev-Modul: local.json gewinnt und wird als gesperrt gemeldet', async () => {
  const dataRoot = newRoot();
  writeFileSync(join(dataRoot, 'local.json'), JSON.stringify({ modules: { dev: { enabled: true } } }));
  await withApp(opts(dataRoot), async (app) => {
    assert.equal(dev(await modules(app)).state, 'running');
    const view = await (await send(app, 'GET', '')).json();
    assert.deepEqual(view.general.modules.dev, { label: 'Dev', enabled: true, enabledSource: 'local' });
    // Speichern geht, wirkt aber nicht, solange local.json den Schalter festlegt
    const out = await (await send(app, 'PATCH', '/general', { modules: { dev: { enabled: false } } })).json();
    assert.equal(out.restart, false);
    assert.deepEqual(out.general.modules.dev, { label: 'Dev', enabled: true, enabledSource: 'local' });
  });
  await withApp(opts(dataRoot), async (app) => {
    assert.equal(dev(await modules(app)).state, 'running', 'local.json gewinnt weiter');
  });
});

test('alle Module aus: nur die Einstellungen laufen, ausgeschaltete Module ohne API und Oberfläche', async () => {
  const dataRoot = newRoot();
  const off = Object.fromEntries(['controls', 'mining', 'mining-location', 'blueprints', 'navigation', 'pairing', 'status', 'dev'].map((id) => [id, { enabled: false }]));
  writeSettings(dataRoot, { version: 2, activeProfile: 'live', general: { modules: off } });
  await withApp(opts(dataRoot), async (app) => {
    const mods = await modules(app);
    assert.deepEqual(Object.fromEntries(mods.modules.map((m) => [m.id, m.state])), {
      blueprints: 'disabled', controls: 'disabled', dev: 'disabled', mining: 'disabled', 'mining-location': 'disabled', navigation: 'disabled', pairing: 'disabled', settings: 'running', status: 'disabled',
    });
    const base = `http://127.0.0.1:${app.port}`;
    for (const p of ['/api/mining/ocr', '/api/mining-location/data', '/api/blueprints/data', '/api/navigation/data', '/api/pairing', '/api/status', '/api/dev', '/api/controls/layout']) {
      assert.equal((await fetch(base + p)).status, 404, p);
    }
    for (const id of ['controls', 'mining', 'mining-location', 'blueprints', 'navigation', 'pairing', 'status', 'dev']) {
      assert.equal((await fetch(`${base}/modules/${id}/index.js`)).status, 404, id);
    }
    assert.equal((await fetch(`${base}/modules/settings/index.js`)).status, 200);
    // wieder einschalten geht über die Einstellungen
    assert.equal((await send(app, 'PATCH', '/general', { modules: { mining: { enabled: true } } })).status, 200);
  });
  await withApp(opts(dataRoot), async (app) => {
    assert.equal(mod(await modules(app), 'mining').state, 'running');
  });
});

test('Einstellungen lassen sich auch über local.json nicht abschalten', async () => {
  const dataRoot = newRoot();
  writeFileSync(join(dataRoot, 'local.json'), JSON.stringify({ modules: { settings: { enabled: false } } }));
  await withApp(opts(dataRoot), async (app) => {
    assert.equal(mod(await modules(app), 'settings').state, 'running');
    assert.equal((await send(app, 'GET', '')).status, 200);
  });
});

test('Version 1: früherer Dev-Schalter je Profil und Controls des aktiven Profils werden allgemein übernommen', async () => {
  const dataRoot = newRoot();
  writeSettings(dataRoot, {
    version: 1,
    activeProfile: 'live',
    profiles: { live: { modules: { dev: { enabled: false }, controls: { enabled: true } } }, ptu: { modules: { dev: { enabled: true }, controls: { enabled: false } } } },
  });
  await withApp(opts(dataRoot), async (app) => {
    const mods = await modules(app);
    assert.equal(dev(mods).state, 'running', 'an, weil er unter PTU an war');
    assert.equal(controls(mods).state, 'running', 'an, weil er im aktiven Profil LIVE an war');
    const view = await (await send(app, 'GET', '')).json();
    assert.deepEqual(view.general.modules.dev, { label: 'Dev', enabled: true, enabledSource: 'settings' });
    assert.deepEqual(view.general.modules.controls, { label: 'Controls', enabled: true, enabledSource: 'settings' });
    assert.equal('dev' in view.profiles[0].modules, false);
  });
});

test('Modul-Schalter ohne Neustart-Zugang: gilt nach dem nächsten Start, ausgeschaltete Module laden gar nicht', async () => {
  const dataRoot = newRoot();
  const port = (app) => `http://127.0.0.1:${app.port}`;
  await withApp(opts(dataRoot), async (app) => {
    assert.equal(dev(await modules(app)).state, 'disabled');
    assert.equal((await fetch(`${port(app)}/api/dev`)).status, 404);
    const ws = await openWs(app.port);
    await ws.next('core:hello');
    const out = await (await send(app, 'PATCH', '/general', { modules: { dev: { enabled: true }, navigation: { enabled: false } } })).json();
    assert.equal(out.restart, false);
    assert.deepEqual(out.general.modules.dev, { label: 'Dev', enabled: true, enabledSource: 'settings' });
    assert.deepEqual((await ws.next('settings:changed')).payload.general.modules.navigation, { label: 'Sprunghilfen', enabled: false, enabledSource: 'settings' });
    ws.close();
    assert.deepEqual(JSON.parse(readFileSync(join(dataRoot, 'core', 'settings.json'), 'utf8')).general, { modules: { navigation: { enabled: false }, dev: { enabled: true } } });
    assert.equal(dev(await modules(app)).state, 'disabled', 'erst nach dem nächsten Start');
    assert.equal(mod(await modules(app), 'navigation').state, 'running', 'erst nach dem nächsten Start');
  });
  await withApp(opts(dataRoot), async (app) => {
    const mods = await modules(app);
    assert.equal(dev(mods).state, 'running');
    assert.equal(mod(mods, 'navigation').state, 'disabled');
    assert.equal((await fetch(`${port(app)}/api/dev`)).status, 200);
    assert.equal((await fetch(`${port(app)}/modules/dev/index.js`)).status, 200);
    // ausgeschaltet: weder API noch Oberfläche
    assert.equal((await fetch(`${port(app)}/api/navigation/data`)).status, 404);
    assert.equal((await fetch(`${port(app)}/modules/navigation/index.js`)).status, 404);
    // wieder an/aus
    assert.equal((await send(app, 'PATCH', '/general', { modules: { dev: { enabled: false }, navigation: { enabled: true } } })).status, 200);
  });
  await withApp(opts(dataRoot), async (app) => {
    assert.equal(dev(await modules(app)).state, 'disabled');
    assert.equal(mod(await modules(app), 'navigation').state, 'running');
  });
  // allgemein: gilt auch nach dem Wechsel auf PTU
  await withApp(opts(dataRoot), async (app) => {
    await send(app, 'PATCH', '/general', { modules: { dev: { enabled: true } } });
    await send(app, 'POST', '/active', { profile: 'ptu' });
  });
  await withApp(opts(dataRoot), async (app) => {
    const mods = await modules(app);
    assert.equal(mods.profile.profile, 'ptu');
    assert.equal(dev(mods).state, 'running');
  });
});

test('Änderung mit Neustart fordert den Neustart genau einmal an', async () => {
  const dataRoot = newRoot();
  let calls = 0;
  await withApp({ ...opts(dataRoot), requestRestart: () => calls++ }, async (app) => {
    const r = await send(app, 'PATCH', '/general', { modules: { controls: { enabled: true } } });
    assert.equal((await r.json()).restart, true);
    const r2 = await send(app, 'PATCH', '/general', { modules: { controls: { enabled: false } } });
    assert.equal((await r2.json()).restart, true);
    const r3 = await send(app, 'PATCH', '/general', { modules: { dev: { enabled: true } } });
    assert.equal((await r3.json()).restart, true);
    await sleep(300);
    assert.equal(calls, 1);
  });
});

test('Änderung ohne Neustart-Zugang meldet restart:false und plant nichts', async () => {
  const dataRoot = newRoot();
  await withApp(opts(dataRoot), async (app) => {
    const r = await send(app, 'PATCH', '/general', { modules: { controls: { enabled: true } } });
    const out = await r.json();
    assert.equal(out.restart, false);
    assert.equal(out.restartAvailable, false);
  });
});

test('Änderung am anderen Profil oder am Sprachpaket startet nicht neu', async () => {
  const dataRoot = newRoot();
  let calls = 0;
  await withApp({ ...opts(dataRoot), requestRestart: () => calls++ }, async (app) => {
    assert.equal((await (await send(app, 'PATCH', '/profiles/ptu', { modules: { controls: { driver: 'keys' } } })).json()).restart, false);
    assert.equal((await (await send(app, 'PATCH', '/general', { modules: { dev: { enabled: false } } })).json()).restart, false, 'Dev bleibt aus: kein Neustart');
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

test('REST: Telemetrie-Passphrase nie in GET/PATCH/WS, nur passphraseSet; Löschen geht', async () => {
  const dataRoot = newRoot();
  const SECRET = 'pilot-vanguard-missile';
  const pass = (grpc) => ({ modules: { controls: { telemetry: { grpc } } } });
  for (const id of ['live', 'ptu']) {
    const grpcOf = (v) => v.profiles.find((p) => p.id === id).modules.controls.telemetry.grpc;
    await withApp(opts(dataRoot), async (app) => {
      const ws = await openWs(app.port);
      await ws.next('core:hello');
      const res = await send(app, 'PATCH', `/profiles/${id}`, pass({ passphrase: SECRET }));
      assert.equal(res.status, 200);
      const text = await res.text();
      assert.equal(text.includes(SECRET), false, 'PATCH-Antwort ohne Wert');
      assert.equal(grpcOf(JSON.parse(text)).passphraseSet, true);
      const msg = await ws.next('settings:changed');
      assert.equal(JSON.stringify(msg).includes(SECRET), false, 'WS ohne Wert');
      ws.close();

      const got = await (await send(app, 'GET', '')).text();
      assert.equal(got.includes(SECRET), false, 'GET ohne Wert');
      assert.deepEqual(Object.keys(grpcOf(JSON.parse(got))).sort(), ['gameDir', 'passphraseAuto', 'passphraseSet', 'port']);
      const file = join(dataRoot, 'core', 'settings.json');
      assert.equal(JSON.parse(readFileSync(file, 'utf8')).profiles[id].modules.controls.telemetry.grpc.passphrase, SECRET, 'gespeichert in settings.json');

      // ungültig: 400, Meldung ohne den Wert, Datei unverändert
      const before = readFileSync(file, 'utf8');
      for (const v of [' geheim-rand', 'x'.repeat(129), 'geheim-ümlaut', 5]) {
        const r = await send(app, 'PATCH', `/profiles/${id}`, pass({ passphrase: v }));
        assert.equal(r.status, 400, JSON.stringify(v));
        const body = await r.text();
        assert.equal(body.includes('geheim'), false, 'Wert nicht in der Fehlermeldung');
        assert.equal(readFileSync(file, 'utf8'), before);
      }

      const del = await (await send(app, 'PATCH', `/profiles/${id}`, pass({ passphrase: null }))).json();
      assert.equal(grpcOf(del).passphraseSet, false);
      assert.equal(readFileSync(file, 'utf8').includes(SECRET), false, 'gelöscht');
    });
  }
});

// ---- Seite „Einstellungen“ ohne Browser: /ui.js durch einfache Objekte ersetzt ----
const { registerHooks } = nodeModule; // fehlt in älteren Node-Versionen
const FAKE_UI = `data:text/javascript,${encodeURIComponent(`
  export const el = (tag, attrs, ...children) => ({
    tag, attrs: attrs ?? {}, children: children.flat(Infinity), classList: { add() {} }, addEventListener() {},
    append(...c) { this.children.push(...c); }, replaceChildren(...c) { this.children = c.flat(Infinity); }, contains: () => false,
  });
  export const panel = (_head, ...children) => el('section', {}, ...children);
  export const pageHead = () => el('header');
  export const notice = (_tone, text) => el('p', {}, text);
`)}`;

test('Seite: Port, Passphrase, Auto-Lesen und Spielordner bei Telemetrie gRPC oder Treiber Spielaktion', { skip: registerHooks ? false : 'node:module ohne registerHooks' }, async () => {
  registerHooks({ resolve: (specifier, context, next) => (specifier === '/ui.js' ? { url: FAKE_UI, shortCircuit: true } : next(specifier, context)) });
  const { mount } = await import('../dist/modules/settings/ui/index.js');
  const { el } = await import(FAKE_UI);
  let data;
  await withApp(opts(newRoot()), async (app) => { data = await (await fetch(`http://127.0.0.1:${app.port}/api/settings`)).json(); });

  const before = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { value: { getElementById: () => null, head: el('head'), activeElement: null }, configurable: true, writable: true });
  const walk = (n) => (n && typeof n === 'object' ? [n, ...n.children.flatMap(walk)] : [n]);
  try {
    for (const [source, driver, shown] of [['grpc', 'keys', true], ['grpc', 'game-action', true], ['off', 'game-action', true], ['off', 'keys', false]]) {
      const view = structuredClone(data);
      for (const p of view.profiles) {
        p.modules.controls.driver = driver;
        p.modules.controls.telemetry.source = source;
      }
      const root = el('main');
      const unmount = mount(root, { get: async (path) => (path === '/api/modules' ? { modules: [] } : view), on() {}, onConnect() {} });
      await new Promise((r) => setImmediate(r));
      const nodes = walk(root);
      const labels = nodes.map((n) => n?.attrs?.['aria-label']);
      assert.ok(labels.includes('Treiber PTU'), 'Seite gezeichnet');
      for (const name of ['PU (LIVE)', 'PTU']) {
        for (const label of ['Port', 'Telemetrie-Passphrase', 'Passphrase automatisch lesen', 'Spielordner']) {
          assert.equal(labels.includes(`${label} ${name}`), shown, `${label} ${name} bei ${source}/${driver}`);
        }
      }
      assert.ok(nodes.includes('Fernbedienung: Buttons am Handy oder Tablet, die Befehle oder Tasten an Star Citizen senden.'));
      unmount();
    }
  } finally {
    before ? Object.defineProperty(globalThis, 'document', before) : delete globalThis.document;
  }
});
