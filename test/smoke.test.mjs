import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp as startReal } from '../dist/core/app.js';
import { BLOCKED_PORTS, DEAD_PORT, pretendGameInFront, protectGame, startApp } from './helpers/startApp.mjs';
import { createKeysMock } from './helpers/keysMock.mjs';
import { tmpPaths } from './helpers/tmpApp.mjs';
import { lanInterfaces } from '../dist/core/net.js';
import { createSettingsStore } from '../dist/desktop/settings.js';
import { ensureToken } from '../dist/desktop/token.js';

// Controls und Dev sind im Standard aus (enabled: false); hier eingeschaltet, um die Module mitzuprüfen
const LOCAL = { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock', enabled: true }, dev: { enabled: true } } };

/** Kleiner WS-Client: sammelt Nachrichten und wartet gezielt auf einen Typ. */
function openWs(port, query = '') {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws${query}`);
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
        send: (type, payload) => ws.send(JSON.stringify({ type, payload })),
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

test('echte Module: REST, UI-Dateien und WebSocket', async () => {
  const app = await startApp({ overrides: LOCAL, ...tmpPaths('bh-smoke-') });
  const base = `http://127.0.0.1:${app.port}`;
  try {
    const mods = await (await fetch(`${base}/api/modules`)).json();
    const states = Object.fromEntries(mods.modules.map((m) => [m.id, m.state]));
    assert.deepEqual(states, { blueprints: 'running', controls: 'running', dev: 'running', mining: 'running', 'mining-location': 'running', navigation: 'running', pairing: 'running', settings: 'running', status: 'running' });
    assert.equal(mods.modules.find((m) => m.id === 'status').nav.within, 'settings', 'Status steht in den Einstellungen, nicht in der Navigation');
    assert.deepEqual(mods.modules.filter((m) => m.nav?.place === 'corner').map((m) => m.id), ['pairing', 'settings'], 'Verbinden und Einstellungen sind Symbole, keine Menüpunkte');

    const { layout } = await (await fetch(`${base}/api/controls/layout`)).json();
    assert.deepEqual(layout.items.filter((i) => i.type === 'folder').map((f) => f.id), ['start', 'flight', 'ship', 'power', 'defense']);

    assert.equal((await fetch(`${base}/api/status`)).status, 200);
    assert.equal((await fetch(`${base}/`)).status, 200);
    assert.equal((await fetch(`${base}/shell.js`)).status, 200);
    assert.equal((await fetch(`${base}/modules/controls/index.js`)).status, 200);
    assert.equal((await fetch(`${base}/modules/status/index.js`)).status, 200);
    assert.equal((await fetch(`${base}/modules/mining/index.js`)).status, 200);
    assert.equal((await fetch(`${base}/modules/navigation/index.js`)).status, 200);
    assert.equal((await fetch(`${base}/modules/dev/index.js`)).status, 200);
    assert.equal((await fetch(`${base}/modules/settings/index.js`)).status, 200);
    assert.equal((await fetch(`${base}/profileHints.js`)).status, 200);

    const ws = await openWs(app.port);
    const hello = await ws.next('core:hello');
    assert.equal(hello.payload.role, 'companion');

    ws.send('controls:press', { id: 'landing-gear' });
    const pressed = await ws.next('controls:pressed');
    assert.equal(pressed.payload.id, 'landing-gear');

    ws.send('controls:press', { id: 'gibt-es-nicht' });
    const err = await ws.next('controls:error');
    assert.match(err.payload.message, /Unbekannt/);

    // Kaputte Eingaben dürfen den Server nicht stören
    ws.send('controls:press', null);
    await ws.next('controls:error');
    ws.close();
  } finally {
    await app.stop();
  }
});

test('Standard: Controls aus (keine Tastendrücke, keine Oberfläche), Dev aus, Rest läuft', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-smoke-'));
  const app = await startApp({ overrides: { server: { host: '127.0.0.1', port: 0 } }, dataRoot, localConfigPath: join(dataRoot, 'local.json') });
  const base = `http://127.0.0.1:${app.port}`;
  try {
    const mods = await (await fetch(`${base}/api/modules`)).json();
    const controls = mods.modules.find((m) => m.id === 'controls');
    assert.equal(controls.state, 'disabled', 'Shell zeigt es nicht an');
    const dev = mods.modules.find((m) => m.id === 'dev');
    assert.equal(dev.state, 'disabled');
    assert.ok(mods.modules.filter((m) => m.id !== 'controls' && m.id !== 'dev').every((m) => m.state === 'running'));
    assert.equal((await fetch(`${base}/api/dev`)).status, 404);
    assert.equal((await fetch(`${base}/modules/dev/index.js`)).status, 404);
    assert.equal((await fetch(`${base}/api/controls/layout`)).status, 404);
    assert.equal((await fetch(`${base}/api/controls/press/landing-gear`, { method: 'POST' })).status, 404);
    assert.equal((await fetch(`${base}/modules/controls/index.js`)).status, 404);
  } finally {
    await app.stop();
  }
});

test('Rolle hub lädt Companion-Module nicht', async () => {
  const app = await startApp({ overrides: { ...LOCAL, role: 'hub' }, ...tmpPaths() });
  try {
    const mods = await (await fetch(`http://127.0.0.1:${app.port}/api/modules`)).json();
    const states = Object.fromEntries(mods.modules.map((m) => [m.id, m.state]));
    assert.deepEqual(states, { blueprints: 'skipped', controls: 'skipped', dev: 'running', mining: 'skipped', 'mining-location': 'skipped', navigation: 'skipped', pairing: 'skipped', settings: 'skipped', status: 'running' });
    assert.equal((await fetch(`http://127.0.0.1:${app.port}/api/controls/layout`)).status, 404);
  } finally {
    await app.stop();
  }
});

test('Token-Schutz für /api und /ws', async () => {
  const app = await startApp({ overrides: { ...LOCAL, security: { token: 'geheim' } }, ...tmpPaths() });
  const base = `http://127.0.0.1:${app.port}`;
  try {
    assert.equal((await fetch(`${base}/api/modules`)).status, 401);
    assert.equal((await fetch(`${base}/api/modules`, { headers: { 'x-bh-token': 'falsch' } })).status, 401);
    assert.equal((await fetch(`${base}/api/modules`, { headers: { 'x-bh-token': 'geheim' } })).status, 200);
    // Kodierte oder umgeschriebene Pfade dürfen den Schutz nicht umgehen
    for (const p of ['/%61pi/modules', '/%61pi/controls/layout', '//api/modules', '/./api/modules', '/API/modules']) {
      assert.notEqual((await fetch(`${base}${p}`)).status, 200, p);
    }
    assert.equal((await fetch(`${base}/%61pi/controls/press/landing-gear`, { method: 'POST' })).status, 401);
    assert.equal((await fetch(`${base}/`)).status, 200); // Shell bleibt frei

    // QR-Code enthält genau das Token, mit dem angefragt wurde
    const pair = await (await fetch(`${base}/api/pairing`, { headers: { 'x-bh-token': 'geheim' } })).json();
    assert.equal(pair.protected, true);
    for (const t of pair.targets) assert.match(t.qr, /^data:image\/svg\+xml/);

    await assert.rejects(openWs(app.port)); // ohne Token
    const ws = await openWs(app.port, '?token=geheim');
    await ws.next('core:hello');
    ws.close();
  } finally {
    await app.stop();
  }
});

test('ein defektes Modul reißt die anderen nicht mit', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bh-mods-'));
  const mk = (id, code) => {
    mkdirSync(join(dir, id));
    writeFileSync(join(dir, id, 'index.js'), code);
  };
  const manifest = (id, extra = '') =>
    `manifest: { id: '${id}', name: '${id}', version: '1.0.0', roles: ['companion'] ${extra}}`;

  // "broken" startet vor "good" (alphabetisch). Was broken vor dem Absturz anmeldet, muss weg sein.
  mk(
    'good',
    `export default { ${manifest('good')}, setup(ctx) {
      ctx.services.provide('leak', 'von good'); // wäre ein Fehler, wenn broken den Namen noch hielte
      ctx.http.get('/ping', async () => ({ ok: true }));
      ctx.http.get('/probe', async () => {
        globalThis.__bhLeak = false;
        ctx.events.emit('probe');
        return { leak: globalThis.__bhLeak, service: ctx.services.get('leak') };
      });
    } };`,
  );
  mk(
    'broken',
    `export default { ${manifest('broken')}, setup(ctx) {
      ctx.http.get('/ping', async () => ({ ok: true }));
      ctx.ws.on('x', () => {});
      ctx.services.provide('leak', 'von broken');
      ctx.events.on('probe', () => { globalThis.__bhLeak = true; });
      throw new Error('kaputt');
    } };`,
  );
  mk('child', `export default { ${manifest('child', ", dependsOn: ['broken']")}, setup() {} };`);
  mk('garbage', `export default { irgendwas: 1 };`);
  mk('syntax', `export default {{{`);
  mk('off', `export default { ${manifest('off')}, setup() { throw new Error('darf nicht laufen'); } };`);

  const app = await startApp({
    overrides: { ...LOCAL, modules: { off: { enabled: false } } },
    modulesDir: dir,
    dataRoot: join(dir, '_data'),
    localConfigPath: join(dir, '_data', 'local.json'),
  });
  const base = `http://127.0.0.1:${app.port}`;
  try {
    const mods = await (await fetch(`${base}/api/modules`)).json();
    const states = Object.fromEntries(mods.modules.map((m) => [m.id, m.state]));
    assert.deepEqual(states, {
      broken: 'failed',
      child: 'failed',
      garbage: 'failed',
      good: 'running',
      off: 'disabled',
      syntax: 'failed',
    });

    assert.equal((await fetch(`${base}/api/good/ping`)).status, 200);
    assert.equal((await fetch(`${base}/api/broken/ping`)).status, 503); // Teil-Routen werden gesperrt
    const child = mods.modules.find((m) => m.id === 'child');
    assert.match(child.error, /broken/);

    const probe = await (await fetch(`${base}/api/good/probe`)).json();
    assert.deepEqual(probe, { leak: false, service: 'von good' });

    assert.ok(existsSync(join(dir, '_data', 'good')), 'dataDir wird vor setup() angelegt');
  } finally {
    await app.stop();
  }
});

test('ungültige Config wird beim Start abgelehnt', async () => {
  await assert.rejects(startApp({ overrides: { server: { port: 'abc' } } }), /server\.port/);
  await assert.rejects(startApp({ overrides: { ...LOCAL, role: 'server' } }), /role/);
});

test('Testhelfer startApp: gesperrter Port -> beendet und neu gestartet', async () => {
  // Die Liste passt zu dem, was fetch hier wirklich sperrt (es wird keine Verbindung aufgebaut)
  const dispatcher = { dispatch() { throw new Error('nicht gesperrt'); } };
  for (const port of BLOCKED_PORTS) {
    await assert.rejects(fetch(`http://127.0.0.1:${port}/`, { dispatcher }), (e) => e.cause?.message === 'bad port', String(port));
  }

  // Erster Start absichtlich auf einem gesperrten Port (dem ersten freien aus der Liste)
  const ports = [];
  let blocked;
  const startOnce = async (options) => {
    if (blocked) {
      const app = await startReal(options);
      ports.push(app.port);
      return app;
    }
    for (const port of [6667, 6668, 6669, 6697, 10080]) {
      blocked = await startReal({ ...options, overrides: { ...options.overrides, server: { host: '127.0.0.1', port } } }).catch((err) => {
        if (err.code !== 'EADDRINUSE' && err.code !== 'EACCES') throw err;
      });
      if (blocked) break;
    }
    assert.ok(blocked, 'kein gesperrter Port frei');
    ports.push(blocked.port);
    return blocked;
  };
  let retries = 0;
  const app = await startApp({ overrides: LOCAL, ...tmpPaths() }, { startOnce, onRetry: () => retries++ });
  try {
    assert.ok(BLOCKED_PORTS.has(ports[0]));
    assert.equal(app.port, ports.at(-1));
    assert.equal(retries, ports.length - 1);
    assert.ok(retries >= 1);
    assert.equal((await fetch(`http://127.0.0.1:${app.port}/api/modules`)).status, 200);
    // Der erste Server ist wirklich zu: Der Port lässt sich wieder belegen
    const srv = createServer();
    await new Promise((resolve, reject) => srv.once('error', reject).listen(ports[0], '127.0.0.1', resolve));
    await new Promise((resolve) => srv.close(resolve));
  } finally {
    await app.stop();
  }

  // Immer gesperrt: klare Meldung statt Endlosschleife, jede gestartete App wird beendet
  let running = 0;
  const always = async () => (running++, { port: 6667, stop: async () => void running-- });
  await assert.rejects(startApp({}, { startOnce: always }), /gesperrter Port/);
  assert.equal(running, 0);
});

test('Testhelfer startApp: ohne Port gilt ein toter Port, Tasten gehen an den Mock, auch mit Spielschnittstelle als Standard', async () => {
  const buttons = [{ id: 'licht', label: 'Licht', key: 'l', action: 'v_lights' }, { id: 'taste', label: 'Taste', key: 'k' }];
  const base = { server: { host: '127.0.0.1', port: 0 } };
  // Treiber und Telemetrie kommen allein aus den Standardwerten des Profils
  for (const profile of ['live', 'ptu']) {
    const keys = createKeysMock();
    const paths = tmpPaths();
    mkdirSync(join(paths.dataRoot, 'core'), { recursive: true });
    writeFileSync(join(paths.dataRoot, 'core', 'settings.json'), JSON.stringify({ version: 2, activeProfile: profile, general: { modules: { controls: { enabled: true } } } }));
    const app = await startApp({ overrides: { ...base, modules: { controls: { buttons } } }, ...paths, services: { 'controls.keysDriver': keys.factory } });
    try {
      const { driver, telemetry } = app.config.modules.controls;
      assert.deepEqual([driver, telemetry.source, telemetry.grpc.port], ['game-action', 'grpc', DEAD_PORT], profile);
      const press = async (id) => (await fetch(`http://127.0.0.1:${app.port}/api/controls/press/${id}`, { method: 'POST' })).status;
      assert.equal(await press('licht'), 409, 'Spiel nicht erreichbar');
      assert.deepEqual(keys.log, []);
      assert.equal(await press('taste'), 200);
      assert.deepEqual(keys.log, ['down k', 'up k']);
    } finally {
      await app.stop();
    }
  }

  // Ohne eigene Angabe ist ein Mock dabei, auch beim Treiber „Tasten“
  for (const driver of ['auto', 'keys', 'windows']) {
    const app = await startApp({ overrides: { ...base, modules: { controls: { enabled: true, driver } } }, ...tmpPaths() });
    try {
      assert.equal((await (await fetch(`http://127.0.0.1:${app.port}/api/controls/layout`)).json()).driver, 'tasten-mock', driver);
    } finally {
      await app.stop();
    }
  }
});

test('Testhelfer protectGame: genannte Ports bleiben, der des echten Spiels und der echte Tasten-Treiber sind gesperrt', () => {
  const grpc = (port) => ({ modules: { controls: { telemetry: { grpc: { port } } } } });
  const portOf = (o) => o.overrides.modules.controls.telemetry.grpc.port;
  const paths = tmpPaths();
  const saved = (activeProfile, port) => {
    mkdirSync(join(paths.dataRoot, 'core'), { recursive: true });
    writeFileSync(join(paths.dataRoot, 'core', 'settings.json'), JSON.stringify({ version: 2, activeProfile, profiles: { [activeProfile]: grpc(port) } }));
  };
  assert.equal(portOf(protectGame()), DEAD_PORT);
  assert.equal(portOf(protectGame(paths)), DEAD_PORT);
  saved('live', 4001);
  assert.equal(portOf(protectGame(paths)), 4001);
  writeFileSync(paths.localConfigPath, JSON.stringify(grpc(4002)));
  assert.equal(portOf(protectGame(paths)), 4002);
  assert.equal(portOf(protectGame({ ...paths, overrides: grpc(4003) })), 4003);

  assert.throws(() => protectGame({ overrides: grpc(2942) }), /echte Spiel/);
  writeFileSync(paths.localConfigPath, '{}');
  saved('ptu', 2942);
  assert.throws(() => protectGame(paths), /echte Spiel/);
  if (process.platform === 'win32') assert.throws(() => protectGame({ services: { 'controls.keysDriver': undefined } }), /Tasten-Treiber/);
});

test('Testhelfer pretendGameInFront: wirkt der Patch nicht auf weitere Aufrufe, klarer Fehler', { skip: process.platform !== 'win32' }, async () => {
  const real = () => ({ foreground: () => 7n, processName: () => 'explorer.exe' });
  const shared = real();
  await pretendGameInFront('StarCitizen.exe', { load: async () => shared });
  assert.equal(shared.processName(shared.foreground()), 'StarCitizen.exe');
  assert.equal(shared.processName(7n), 'explorer.exe');
  await assert.rejects(pretendGameInFront('StarCitizen.exe', { load: async () => real() }), /pretendGameInFront wirkt nicht/);
  let calls = 0;
  const once = async () => { if (calls++) throw new Error('weg'); return real(); };
  await assert.rejects(pretendGameInFront('StarCitizen.exe', { load: once }), /pretendGameInFront wirkt nicht/);
});

test('Netzwerkadressen: ohne 169.254.x.x, virtuelle Adapter zuletzt', () => {
  const v4 = (address, internal = false) => ({ family: 'IPv4', address, internal });
  const result = lanInterfaces({
    'vEthernet (WSL)': [v4('172.20.0.1')],
    Ethernet: [v4('169.254.12.34')],
    WLAN: [v4('192.168.1.20'), { family: 'IPv6', address: 'fe80::1', internal: false }],
    'Loopback Pseudo-Interface 1': [v4('127.0.0.1', true)],
  });
  assert.deepEqual(result, [
    { name: 'WLAN', address: '192.168.1.20', virtual: false },
    { name: 'vEthernet (WSL)', address: '172.20.0.1', virtual: true },
  ]);
});

test('Zugangsschlüssel mit ungültigen Zeichen wird beim Start abgelehnt', async () => {
  for (const bad of ['…bleibt wie es ist…', 'mit leerzeichen', 'schlüssel', '„x“']) {
    await assert.rejects(startApp({ overrides: { ...LOCAL, security: { token: bad } } }), /security\.token enthält ungültige Zeichen/);
  }
});

test('Desktop: Zugangsschlüssel erzeugen, behalten, ungültigen ersetzen, kaputte Datei nicht anfassen', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bh-token-'));
  const file = join(dir, 'config', 'local.json');
  const read = () => JSON.parse(readFileSync(file, 'utf8'));
  const quiet = () => {};

  assert.equal(ensureToken(file, quiet), 'created');
  const first = read().security.token;
  assert.match(first, /^[A-Za-z0-9_-]{24}$/);
  assert.equal(ensureToken(file, quiet), 'kept');
  assert.equal(read().security.token, first);

  // Der Fall aus dem Windows-Test: Platzhalter aus der Anleitung übernommen. Andere Einträge bleiben erhalten.
  writeFileSync(file, JSON.stringify({ security: { token: '…bleibt wie es ist…' }, modules: { controls: { driver: 'mock' } } }));
  assert.equal(ensureToken(file, quiet), 'replaced');
  assert.match(read().security.token, /^[A-Za-z0-9_-]{24}$/);
  assert.deepEqual(read().modules, { controls: { driver: 'mock' } });

  writeFileSync(file, '{ kaputt');
  assert.equal(ensureToken(file, quiet), 'skipped');
  assert.equal(readFileSync(file, 'utf8'), '{ kaputt');
  writeFileSync(file, '[]');
  assert.equal(ensureToken(file, quiet), 'skipped');
});

test('Desktop: desktop.json übersteht den Neustart; eine Geräte-Kennung aus älteren Versionen stört nicht und fällt weg', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'bh-desktop-')), 'desktop.json');
  writeFileSync(file, JSON.stringify({ overlay: true, deviceId: '0b6f3c1e-8a2d-4f5b-9c7e-1d2e3f4a5b6c' }));
  const first = createSettingsStore(file);
  assert.equal(first.get().overlay, true);
  first.update({ alwaysOnTop: true });
  const again = createSettingsStore(file).get();
  assert.deepEqual([again.overlay, again.alwaysOnTop], [true, true]);
  assert.equal('deviceId' in JSON.parse(readFileSync(file, 'utf8')), false);
});

test('Updates: ohne Desktop-App "unsupported", mit Desktop-App an sie weitergeleitet', async () => {
  const opts = () => ({ overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock' } } }, ...tmpPaths('bh-upd-') });
  const plain = await startApp(opts());
  try {
    const base = `http://127.0.0.1:${plain.port}/api/status/update`;
    assert.equal((await (await fetch(base)).json()).status, 'unsupported');
    assert.equal((await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"action":"check"}' })).status, 501);
  } finally {
    await plain.stop();
  }
  let state = { status: 'idle', current: '0.2.0' };
  const listeners = new Set();
  const service = {
    state: () => state,
    check: async () => ((state = { status: 'available', current: '0.2.0', latest: '0.3.0' }), state),
    install: async () => ((state = { ...state, status: 'downloading', progress: 0 }), state),
    onChange: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
  };
  // Ein Neustart des Helfers zählt nicht mit
  const app = await startApp({ ...opts(), services: { 'desktop.update': service } }, { onRetry: () => listeners.clear() });
  try {
    const base = `http://127.0.0.1:${app.port}/api/status/update`;
    const post = (action) => fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action }) });
    assert.equal((await (await post('check')).json()).latest, '0.3.0');
    assert.equal((await (await post('install')).json()).status, 'downloading');
    assert.equal((await post('rm -rf')).status, 400);
    assert.equal(listeners.size, 1, 'Status-Modul hört auf Änderungen (für Handy und Seitenleiste)');
  } finally {
    await app.stop();
  }
});
