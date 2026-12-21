// Telemetrie in Controls: Hub, REST, WS, Service, Button-Feld "state", Regeln.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { startApp } from './helpers/startApp.mjs';
import { createKeysMock } from './helpers/keysMock.mjs';
import { createTelemetryHub } from '../dist/modules/controls/telemetry/hub.js';
import { parseTelemetryConfig } from '../dist/modules/controls/telemetry/config.js';
import { parseFieldmap } from '../dist/modules/controls/telemetry/model.js';
import { startFakeGame, copyProto } from './helpers/fakeGame.mjs';
import { gameFlight } from './helpers/mockFlight.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const quiet = { debug() {}, info() {}, warn() {}, error() {} };
const bundledMap = parseFieldmap(JSON.parse(readFileSync('src/modules/controls/data/fieldmap.json', 'utf8')));

/** Ein gerade freier Loopback-Port (danach wieder geschlossen). */
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function until(fn, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('until: Zeit abgelaufen');
    await sleep(50);
  }
}

/** PTU-Profil (Standard: Telemetrie grpc); proto: Test-Schema in den Datenordner legen. */
function ptuRoot(controls = { driver: 'keys' }, { proto = true } = {}) {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-ctel-'));
  mkdirSync(join(dataRoot, 'core'), { recursive: true });
  writeFileSync(join(dataRoot, 'core', 'settings.json'), JSON.stringify({ version: 1, activeProfile: 'ptu', profiles: { ptu: { modules: { controls } } } }));
  if (proto) copyProto(dataRoot);
  return dataRoot;
}
const opts = (dataRoot, controls = { driver: 'mock' }) => ({
  overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls } },
  dataRoot,
  localConfigPath: join(dataRoot, 'local.json'),
});
/** Controls mit Tasten-Mock gegen das lokale Testspiel (echter gRPC-Weg, nicht vom Nutzer einstellbar). */
const gameOpts = (dataRoot, game, telemetry = {}) => opts(dataRoot, { driver: 'mock', telemetry: { ...telemetry, grpc: { port: game.port } } });
async function withApp(o, fn) {
  const app = await startApp(o);
  try { await fn(app); } finally { await app.stop(); }
}
async function withGame(fn) {
  const game = await startFakeGame({ frame: gameFlight });
  try { await fn(game); } finally { await game.close(); }
}
const get = async (app, path) => (await fetch(`http://127.0.0.1:${app.port}/api/controls${path}`)).json();
const status = async (app) => (await (await fetch(`http://127.0.0.1:${app.port}/api/modules`)).json()).modules.find((m) => m.id === 'controls');

function listen(app, ms) {
  return new Promise((resolve, reject) => {
    const msgs = [];
    const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
    ws.onmessage = (e) => msgs.push(JSON.parse(e.data));
    ws.onerror = () => reject(new Error('WS-Fehler'));
    setTimeout(() => { ws.close(); resolve(msgs); }, ms);
  });
}

test('Config: Standardwerte und Fehler', () => {
  assert.deepEqual(parseTelemetryConfig(undefined), { source: 'off', grpc: { host: '127.0.0.1', port: 2942 }, uiHz: 5, passphraseAuto: true });
  assert.throws(() => parseTelemetryConfig({ source: 'x' }), /source/);
  assert.throws(() => parseTelemetryConfig({ source: 'mock' }), /source muss "off" oder "grpc" sein/, 'die frühere Testquelle gibt es nicht mehr');
  assert.throws(() => parseTelemetryConfig({ grpc: { port: 0 } }), /port/);
  assert.throws(() => parseTelemetryConfig({ grpc: { port: 70000 } }), /port/);
  assert.throws(() => parseTelemetryConfig({ uiHz: 21 }), /uiHz/);
  assert.throws(() => parseTelemetryConfig({ grpc: { host: 5 } }), /host/);
});

test('Hub (Fake-Uhr): idle nach 2 s, Stand leer bei searching, nichts senden ohne Clients, full bei Statuswechsel', async () => {
  let onFrame, onStatus;
  let clock = 1000;
  let clients = 0;
  const sent = [];
  const changes = [];
  const source = { start(f, s) { onFrame = f; onStatus = s; }, async stop() {} };
  const hub = createTelemetryHub({
    kind: 'grpc', source, fieldmap: bundledMap, uiHz: 20, send: (m) => sent.push(m), clientCount: () => clients, log: quiet, now: () => clock,
  });
  hub.onChange((s) => changes.push(s.state['vehicle.gear']));
  hub.start();
  try {
    onStatus({ status: 'connected' });
    const frame = (gear) => onFrame({ vehicle: { state: { flight: { state: { gear } } } } });
    frame('VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED');
    frame('VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED');
    await sleep(150);
    assert.equal(sent.length, 0, 'ohne Clients nichts senden');
    assert.equal(changes.length, 1, 'Listener nur bei echter Änderung');

    clients = 1;
    await until(() => sent.length >= 1);
    assert.equal(sent[0].kind, 'full');
    assert.equal(sent[0].state['vehicle.gear'], 'deployed');
    assert.equal(sent[0].status, 'connected');
    await sleep(150);
    assert.equal(sent.length, 1, 'ohne Änderung kein Delta');

    frame('VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED');
    await until(() => sent.length >= 2);
    assert.equal(sent[1].kind, 'delta');
    assert.deepEqual(sent[1].changed, { 'vehicle.gear': 'retracted' });
    assert.equal(changes.length, 2);

    clock += 2100;
    await until(() => sent.length >= 3);
    assert.equal(sent[2].kind, 'full');
    assert.equal(sent[2].status, 'idle');
    assert.equal(sent[2].state['vehicle.gear'], 'retracted', 'idle behält den Stand');
    assert.ok(sent[2].reason);

    onStatus({ status: 'searching', reason: 'weg' });
    await until(() => sent.length >= 4);
    assert.equal(sent[3].kind, 'full');
    assert.equal(sent[3].status, 'searching');
    assert.equal(sent[3].reason, 'weg');
    assert.deepEqual(sent[3].state, {});
    assert.deepEqual(hub.snapshot().state, {});
    assert.ok(sent[3].seq > sent[2].seq);
  } finally {
    await hub.stop();
  }
});

test('Hub: viele Frames ohne Clients, hz zählt nur die letzte Sekunde', async () => {
  let onFrame, onStatus;
  let clock = 0;
  const source = { start(f, s) { onFrame = f; onStatus = s; }, async stop() {} };
  const hub = createTelemetryHub({ kind: 'grpc', source, fieldmap: bundledMap, uiHz: 20, send() {}, clientCount: () => 0, log: quiet, now: () => clock });
  hub.start();
  try {
    onStatus({ status: 'connected' });
    for (let i = 0; i < 5000; i++) { clock += 10; onFrame({}); }
    assert.equal(hub.snapshot().hz, 100);
    clock += 1500;
    assert.equal(hub.snapshot().hz, 0);
  } finally {
    await hub.stop();
  }
});

test('Hub kind off: Status off, nie senden', async () => {
  const sent = [];
  const hub = createTelemetryHub({ kind: 'off', source: null, fieldmap: bundledMap, uiHz: 20, send: (m) => sent.push(m), clientCount: () => 3, log: quiet });
  hub.start();
  await sleep(120);
  await hub.stop();
  assert.equal(sent.length, 0);
  assert.equal(hub.snapshot().status, 'off');
  assert.equal(hub.snapshot().source, 'off');
});

test('PTU mit Telemetrie vom Testspiel: Controls läuft, GET liefert Stand und Status', async () => {
  const dataRoot = ptuRoot();
  await withGame((game) => withApp(gameOpts(dataRoot, game), async (app) => {
    assert.equal((await status(app)).state, 'running');
    const snap = await until(async () => {
      const s = await get(app, '/telemetry');
      return s.state['vehicle.gear'] === 'deployed' ? s : null;
    });
    assert.equal(snap.kind, 'full');
    assert.equal(snap.source, 'grpc');
    assert.equal(snap.status, 'connected');
    assert.ok(snap.hz > 0);
    const b = await get(app, '/layout');
    const all = b.layout.items.flatMap((i) => i.buttons ?? []);
    assert.equal(b.telemetry, 'grpc');
    assert.equal(all.find((x) => x.id === 'landing-gear').state, 'vehicle.gear');
    assert.equal(all.find((x) => x.id === 'scan-mode').state, 'actor.operatorMode');
    assert.equal(all.find((x) => x.id === 'scan-ping').state, undefined);
  }));
});

test('WS controls:telemetry: erst voll, dann gedrosselt (<= uiHz), Deltas nur mit Änderungen', async () => {
  await withGame((game) => withApp(gameOpts(ptuRoot(), game), async (app) => {
    // erst messen, wenn Daten fließen (gRPC verbindet erst)
    await until(async () => (await get(app, '/telemetry')).status === 'connected');
    const msgs = (await listen(app, 1200)).filter((m) => m.type === 'controls:telemetry').map((m) => m.payload);
    assert.ok(msgs.length >= 2, `zu wenige Nachrichten: ${msgs.length}`);
    assert.equal(msgs[0].kind, 'full');
    assert.ok(msgs.length <= 5 * 1.2 + 3, `zu viele Nachrichten: ${msgs.length}`);
    for (const m of msgs.filter((x) => x.kind === 'delta')) assert.ok(Object.keys(m.changed).length + m.removed.length > 0);
    for (let i = 1; i < msgs.length; i++) assert.ok(msgs[i].seq > msgs[i - 1].seq);
  }));
});

test('später Client: GET voll, zweiter WS bekommt bei laufendem Strom spätestens nach 5,5 s ein full', async () => {
  await withGame((game) => withApp(gameOpts(ptuRoot(), game), async (app) => {
    const first = listen(app, 8000);
    await sleep(1500);
    const snap = await get(app, '/telemetry');
    assert.equal(snap.kind, 'full');
    assert.equal(snap.status, 'connected');
    const msgs = (await listen(app, 5500)).filter((m) => m.type === 'controls:telemetry').map((m) => m.payload);
    assert.ok(msgs.some((m) => m.kind === 'full'), 'kein full für den späten Client');
    await first;
  }));
});

test('Regel: Telemetrie löst nie einen Druck aus', async () => {
  await withGame((game) => withApp(gameOpts(ptuRoot(), game), async (app) => {
    const msgs = await listen(app, 1500);
    assert.equal(msgs.filter((m) => m.type === 'controls:pressed').length, 0);
    assert.ok(msgs.filter((m) => m.type === 'controls:telemetry').length >= 3);
  }));
  for (const f of readdirSync('src/modules/controls/input')) assert.doesNotMatch(readFileSync(join('src/modules/controls/input', f), 'utf8'), /from ['"]\.\.\/telemetry\//);
  for (const f of readdirSync('src/modules/controls/telemetry')) assert.doesNotMatch(readFileSync(join('src/modules/controls/telemetry', f), 'utf8'), /from ['"]\.\.\/input\//);
});

test('LIVE mit Standardwerten: verbindet sich mit der Telemetrie wie PTU', () => withGame(async (game) => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-ctel-'));
  await withApp(opts(dataRoot, { enabled: true, telemetry: { grpc: { port: game.port } } }), async (app) => {
    await until(async () => (await get(app, '/telemetry')).status === 'connected');
    const b = await get(app, '/layout');
    assert.deepEqual([b.profile, b.driver, b.telemetry], ['live', 'game-action', 'grpc']);
  });
}));

test('LIVE: Adresse außerhalb dieses PCs abgelehnt, weder Telemetrie noch Befehl noch Taste', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-ctel-'));
  const keys = createKeysMock();
  const o = opts(dataRoot, { enabled: true, telemetry: { grpc: { host: '192.168.0.10' } }, buttons: [{ id: 'licht', label: 'Licht', key: 'l', action: 'v_lights' }] });
  await withApp({ ...o, services: { 'controls.keysDriver': keys.factory } }, async (app) => {
    const snap = await until(async () => {
      const s = await get(app, '/telemetry');
      return s.status === 'error' ? s : null;
    });
    assert.match(snap.reason, /Nur lokale Adressen/);
    const r = await fetch(`http://127.0.0.1:${app.port}/api/controls/press/licht`, { method: 'POST' });
    assert.equal(r.status, 409);
    assert.match((await r.json()).error, /Nur lokale Adressen/);
    assert.deepEqual(keys.log, []);
  });
});

test('LIVE mit Telemetrie aus: Controls läuft, keine Telemetrie', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-ctel-'));
  writeFileSync(join(dataRoot, 'local.json'), JSON.stringify({ modules: { controls: { enabled: true, driver: 'mock', telemetry: { source: 'off' } } } }));
  await withApp({ overrides: { server: { host: '127.0.0.1', port: 0 } }, dataRoot, localConfigPath: join(dataRoot, 'local.json') }, async (app) => {
    assert.equal((await status(app)).state, 'running');
    const snap = await get(app, '/telemetry');
    assert.equal(snap.kind, 'full');
    assert.equal(snap.source, 'off');
    assert.equal(snap.status, 'off');
    assert.deepEqual(snap.state, {});
    assert.equal((await get(app, '/layout')).telemetry, 'off');
    const msgs = await listen(app, 500);
    assert.equal(msgs.filter((m) => m.type === 'controls:telemetry').length, 0);
  });
});

test('Button state: Tippfehler -> Modul fällt aus, Meldung nennt den Button', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-ctel-'));
  const o = opts(dataRoot, { enabled: true, driver: 'mock', buttons: [{ id: 'g', label: 'G', key: 'n', state: 'vehicle.gears' }] });
  await withApp(o, async (app) => {
    const m = await status(app);
    assert.equal(m.state, 'failed');
    assert.match(m.error, /Button #1 \("g"\).*state "vehicle\.gears"/);
  });
});

test('Telemetrie-Config ungültig -> klare Meldung; eigene fieldmap.json kaputt -> mitgelieferte', async () => {
  const bad = ptuRoot();
  await withApp(opts(bad, { driver: 'mock', telemetry: { uiHz: 99 } }), async (app) => {
    const m = await status(app);
    assert.equal(m.state, 'failed');
    assert.match(m.error, /uiHz/);
  });
  const dataRoot = ptuRoot();
  mkdirSync(join(dataRoot, 'controls'), { recursive: true });
  writeFileSync(join(dataRoot, 'controls', 'fieldmap.json'), '{kaputt');
  await withGame((game) => withApp(gameOpts(dataRoot, game), async (app) => {
    assert.equal((await status(app)).state, 'running');
    await until(async () => (await get(app, '/telemetry')).state['vehicle.gear'] === 'deployed');
  }));
});

test('PTU-Standard ohne Nutzer-Schema -> mitgelieferte Proto: Controls läuft, sucht das Spiel', async () => {
  const dataRoot = ptuRoot({}, { proto: false });
  // Freier Port ohne Spiel: so stört ein zufällig laufendes Star Citizen auf 2942 den Test nicht
  const port = await freePort();
  await withApp(opts(dataRoot, { driver: 'mock', telemetry: { grpc: { port } } }), async (app) => {
    assert.equal((await status(app)).state, 'running');
    const snap = await until(async () => {
      const s = await get(app, '/telemetry');
      return s.status === 'searching' && /Keine Verbindung/.test(s.reason ?? '') ? s : null;
    }, 15000);
    assert.match(snap.reason, /Keine Verbindung/);
    assert.doesNotMatch(snap.reason, /Schema/);
    assert.equal(snap.source, 'grpc');
  });
});

test('Persönliche Werte: die App sendet sie nicht (keine Anzeige offen) und schreibt sie in keine Logzeile', async (t) => {
  const lines = [];
  for (const m of ['log', 'warn', 'error']) t.mock.method(console, m, (...a) => lines.push(a.map(String).join(' ')));
  process.env.BH_DEBUG = '1';
  t.after(() => { delete process.env.BH_DEBUG; });
  const game = await startFakeGame({ frame: (i) => ({ ...gameFlight(i), actor: {
    vitals: { health: { current: 100, max: 100 } },
    state: { uec_balance: 987654321012, crime_stat: 3, player_name: 'GeheimerPilot', location: { hierarchy: [{ id: 'x', display_name: 'Geheimort' }] },
      tracked_contract: { revision: 1, details: { title: 'Geheimauftrag', objectives_total: 2 } } },
  } }) });
  try {
    await withApp(gameOpts(ptuRoot(), game), async (app) => {
      const snap = await until(async () => { const s = await get(app, '/telemetry'); return s.state['actor.health'] === 1 ? s : null; });
      const msgs = await listen(app, 600);
      assert.ok(msgs.some((m) => m.type === 'controls:telemetry'));
      for (const text of [JSON.stringify(snap), JSON.stringify(msgs)]) assert.doesNotMatch(text, /987654321012|Geheim|crimeStat|actor\.contract/);
    });
  } finally {
    await game.close();
  }
  assert.ok(lines.length > 0, 'die App hat geloggt');
  for (const l of lines) assert.doesNotMatch(l, /987654321012|Geheim/);
});
