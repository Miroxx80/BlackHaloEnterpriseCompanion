// Controls-Robustheit: Kanal-Backoff, Client-Race, PTU-Standardkombination, Sperrliste, gRPC-Codes, Testmodus-Flag.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as grpc from '@grpc/grpc-js';
import { startApp } from './helpers/startApp.mjs';
import { createGameClient } from '../dist/modules/controls/game/client.js';
import { createGrpcSource } from '../dist/modules/controls/telemetry/grpc.js';
import { isBlockedAction } from '../dist/modules/controls/input/blocklist.js';
import { ActionError, createGameActionDriver } from '../dist/modules/controls/input/gameActionDriver.js';
import { parseCombo } from '../dist/modules/controls/input/keys.js';
import { startFakeGame, copyProto, FIXTURE_PROTO } from './helpers/fakeGame.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const silentLog = { debug() {}, info() {}, warn() {}, error() {} };
async function until(fn, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('until: Zeit abgelaufen');
    await sleep(50);
  }
}
const root = () => mkdtempSync(join(tmpdir(), 'bh-fw-'));
const opts = (dataRoot, controls) => ({
  overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { enabled: true, ...controls } } },
  dataRoot,
  localConfigPath: join(dataRoot, 'local.json'),
});
const base = (app) => `http://127.0.0.1:${app.port}/api/controls`;
const modStatus = async (app) => (await (await fetch(`http://127.0.0.1:${app.port}/api/modules`)).json()).modules.find((m) => m.id === 'controls');
const telemetry = async (app) => (await fetch(`${base(app)}/telemetry`)).json();

// Kanal-Backoff
test('Kanal bekommt kurze Reconnect-Backoff-Werte', async () => {
  const game = await startFakeGame();
  const client = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port: game.port });
  const c = await client.get();
  const o = c.getChannel().internalChannel.options;
  assert.equal(o['grpc.initial_reconnect_backoff_ms'], 1000);
  assert.equal(o['grpc.max_reconnect_backoff_ms'], 5000);
  client.close(); await game.close();
});

test('Spiel startet erst nach mehreren Fehlversuchen -> Quelle ist in wenigen Sekunden verbunden', async () => {
  const probe = await startFakeGame(); const port = probe.port; await probe.close();
  const client = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port });
  const src = createGrpcSource({ client, log: silentLog, backoff: () => 200 });
  const stats = [];
  src.start(() => {}, (s) => stats.push(s.status));
  await sleep(3500);
  assert.notEqual(stats.at(-1), 'connected');
  const game = await startFakeGame({ port });
  const t0 = Date.now();
  await until(() => stats.at(-1) === 'connected', 9000);
  assert.ok(Date.now() - t0 < 9000);
  await src.stop(); client.close(); await game.close();
});

// Client-Race
test('zwei gleichzeitige get() liefern denselben Client, nach close() ist kein Kanal offen', async () => {
  const game = await startFakeGame();
  const client = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port: game.port });
  const [a, b] = await Promise.all([client.get(), client.get()]);
  assert.equal(a, b);
  client.close();
  assert.equal(a.getChannel().getConnectivityState(false), grpc.connectivityState.SHUTDOWN);
  await game.close();
});

test('close() während get() läuft -> get wirft, neuer Kanal wird sofort geschlossen', async () => {
  const game = await startFakeGame();
  const client = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port: game.port });
  const p = client.get();
  client.close();
  await assert.rejects(p, /geschlossen/);
  await game.close();
});

// PTU-Standardkombination
test('PTU-Standard grpc + game-action in einer App: verbunden, Druck kommt an, stop räumt auf, Neustart des Spiels', async () => {
  const game = await startFakeGame({ actions: [{ action_name: 'v_lights', category: 'x', holdable: false }] });
  const port = game.port;
  const dataRoot = root();
  copyProto(dataRoot);
  const app = await startApp(opts(dataRoot, {
    driver: 'game-action', telemetry: { source: 'grpc', grpc: { port } },
    buttons: [{ id: 'lights', label: 'Licht', key: 'l', action: 'v_lights' }],
  }));
  let game2;
  try {
    await until(async () => (await telemetry(app)).status === 'connected');
    const r = await fetch(`${base(app)}/press/lights`, { method: 'POST' });
    assert.equal(r.status, 200);
    assert.deepEqual(game.triggers[0], { action_name: 'v_lights' });
    // Spiel beendet und neu gestartet: beides verbindet sich wieder
    await game.close();
    await until(async () => (await telemetry(app)).status !== 'connected');
    game2 = await startFakeGame({ port, actions: [{ action_name: 'v_lights', category: 'x', holdable: false }] });
    await until(async () => (await telemetry(app)).status === 'connected', 20000);
    await until(async () => (await (await fetch(`${base(app)}/layout`)).json()).available.lights === true, 20000);
    assert.equal((await fetch(`${base(app)}/press/lights`, { method: 'POST' })).status, 200);
    assert.equal(game2.triggers.length, 1);
  } finally {
    await app.stop();
    await game.close();
    await game2?.close();
  }
});

// Sperrliste
test('Sperrliste erkennt Schreibweisen ohne Unterstrich', () => {
  for (const n of ['v_selfdestruct', 'v_emergencyexit', 'v_self-destruct', 'V_SelfDestruct', 'v_EJECT', 'v_Emergency Exit']) assert.equal(isBlockedAction(n), true, n);
  assert.equal(isBlockedAction('v_lights'), false);
});

test('gesperrte Variante in der Config -> Start scheitert mit Buttonname; Treiber sendet nie', async () => {
  for (const action of ['v_selfdestruct', 'v_emergencyexit']) {
    const dataRoot = root();
    const app = await startApp(opts(dataRoot, { driver: 'mock', telemetry: { source: 'off' }, buttons: [{ id: 'boom', label: 'B', key: 'b', action }] }));
    try {
      const c = await modStatus(app);
      assert.equal(c.state, 'failed');
      assert.match(c.error, /Button #1 \("boom"\).*gesperrt/);
    } finally { await app.stop(); }
  }
  const sent = [];
  const d = createGameActionDriver({ log: silentLog, transport: { list: async () => [], trigger: async (n) => (sent.push(n), { status: 'OK' }), close() {} } });
  for (const a of ['v_selfdestruct', 'v_emergencyexit', 'V_SelfDestruct', 'v_EJECT']) {
    await assert.rejects(d.press(parseCombo('y'), undefined, a), (e) => e instanceof ActionError && /gesperrt/.test(e.message));
  }
  assert.deepEqual(sent, []);
  await d.stop();
});

// gRPC-Codes
test('gRPC UNIMPLEMENTED -> 409 mit user.cfg-Hinweis, andere Codes -> 409 mit Code', async () => {
  const mk = (code) => createGameActionDriver({
    log: silentLog, refreshMs: 100000,
    transport: { list: async () => [{ name: 'v_lights', holdable: false }], trigger: async () => { throw Object.assign(new Error(`${code} X`), { code }); }, close() {} },
  });
  const d1 = mk(12);
  await assert.rejects(d1.press(parseCombo('y'), undefined, 'v_lights'), (e) => e instanceof ActionError && e.status === 409 && /user\.cfg/.test(e.message) && /telemetry\.enabled/.test(e.message));
  await d1.stop();
  const d2 = mk(7);
  await assert.rejects(d2.press(parseCombo('y'), undefined, 'v_lights'), (e) => e instanceof ActionError && e.status === 409 && /Das Spiel hat den Befehl abgelehnt \(Code 7\)/.test(e.message));
  await d2.stop();
});

// Testmodus-Flag
test('Tasten-Mock meldet testMode, game-action mit echtem Spiel nicht', async () => {
  const app = await startApp(opts(root(), { driver: 'mock', buttons: [{ id: 'l', label: 'L', key: 'l', action: 'v_lights' }] }));
  try {
    const b = await (await fetch(`${base(app)}/layout`)).json();
    assert.equal(b.driver, 'mock');
    assert.equal(b.testMode, true);
  } finally { await app.stop(); }
  // Die frühere Telemetrie-Quelle "mock" (Testmodus mit game-action) gibt es nicht mehr: Modul meldet den Fehler
  const app3 = await startApp(opts(root(), { driver: 'game-action', telemetry: { source: 'mock' } }));
  try {
    const m = await modStatus(app3);
    assert.equal(m.state, 'failed');
    assert.match(m.error, /telemetry\.source/);
  } finally { await app3.stop(); }
  const game = await startFakeGame();
  const dataRoot = root(); copyProto(dataRoot);
  const app2 = await startApp(opts(dataRoot, { driver: 'game-action', telemetry: { source: 'off', grpc: { port: game.port } }, buttons: [{ id: 'l', label: 'L', key: 'l', action: 'v_lights' }] }));
  try {
    assert.equal((await (await fetch(`${base(app2)}/layout`)).json()).testMode, false);
  } finally { await app2.stop(); await game.close(); }
});
