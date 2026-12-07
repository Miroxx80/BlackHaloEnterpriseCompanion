// Treiber game-action, feste Sperrliste, Button-Feld "action", PTU-Standard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../dist/core/app.js';
import { BLOCKED_ACTIONS, isBlockedAction } from '../dist/modules/controls/input/blocklist.js';
import { ActionError, createGameActionDriver } from '../dist/modules/controls/input/gameActionDriver.js';
import { parseCombo } from '../dist/modules/controls/input/keys.js';
import { startFakeGame, copyProto } from './helpers/fakeGame.mjs';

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
const root = () => mkdtempSync(join(tmpdir(), 'bh-ga-'));
const opts = (dataRoot, controls) => ({
  overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { enabled: true, ...controls } } },
  dataRoot,
  localConfigPath: join(dataRoot, 'local.json'),
});
async function withApp(o, fn) {
  const app = await startApp(o);
  try { await fn(app); } finally { await app.stop(); }
}
const url = (app, p) => `http://127.0.0.1:${app.port}/api/controls${p}`;
const post = (app, p) => fetch(url(app, p), { method: 'POST' });
const buttons = async (app) => (await fetch(url(app, '/buttons'))).json();
const status = async (app) => (await (await fetch(`http://127.0.0.1:${app.port}/api/modules`)).json()).modules.find((m) => m.id === 'controls');

function listen(app) {
  const msgs = [];
  const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
  ws.onmessage = (e) => msgs.push(JSON.parse(e.data));
  return { msgs, ready: new Promise((r) => { ws.onopen = r; }), close: () => ws.close() };
}

test('Sperrliste: fest, case-insensitive, auch Varianten', () => {
  for (const n of ['v_eject', 'V_EJECT', 'v_self_destruct', 'v_emergency_exit', 'v_eject_seat_2']) assert.equal(isBlockedAction(n), true);
  for (const n of ['v_lights', 'v_toggle_landing_system', 'v_power_toggle']) assert.equal(isBlockedAction(n), false);
  assert.ok(Object.isFrozen(BLOCKED_ACTIONS));
});

test('gesperrte Aktion in der Config -> Modul fällt aus (auch mit Treiber mock)', async () => {
  const dataRoot = root();
  await withApp(opts(dataRoot, { driver: 'mock', telemetry: { source: 'off' }, buttons: [{ id: 'boom', label: 'Boom', key: 'b', action: 'v_self_destruct' }] }), async (app) => {
    const c = await status(app);
    assert.equal(c.state, 'failed');
    assert.match(c.error, /Button #1 \("boom"\).*gesperrt/);
  });
  const dataRoot2 = root();
  await withApp(opts(dataRoot2, { driver: 'mock', telemetry: { source: 'off' }, buttons: [{ id: 'x', label: 'X', key: 'b', action: 'v lights' }] }), async (app) => {
    const c = await status(app);
    assert.equal(c.state, 'failed');
    assert.match(c.error, /action muss ein Aktionsname sein/);
  });
});

function gameControls(port) {
  return {
    driver: 'game-action',
    telemetry: { source: 'off', grpc: { port } },
    buttons: [
      { id: 'gear', label: 'Fahrwerk', key: 'n', action: 'v_toggle_landing_system' },
      { id: 'ping', label: 'Ping', key: 'p', action: 'v_invoke_ping', hold: 500 },
      { id: 'nix', label: 'Nix', key: 'x' },
    ],
  };
}

test('game-action gegen lokales Testspiel: Befehl, hold nur mit hold, Verfügbarkeit', async () => {
  const game = await startFakeGame({ actions: [{ action_name: 'v_toggle_landing_system', category: 'x', holdable: false }] });
  const dataRoot = root();
  copyProto(dataRoot);
  try {
    await withApp(opts(dataRoot, gameControls(game.port)), async (app) => {
      assert.equal((await post(app, '/press/gear')).status, 200);
      assert.deepEqual(game.triggers[0], { action_name: 'v_toggle_landing_system' });
      assert.equal((await post(app, '/press/ping')).status, 200);
      assert.equal(game.triggers[1].hold_ms, 500);
      const nix = await post(app, '/press/nix');
      assert.equal(nix.status, 409);
      assert.match((await nix.json()).error, /keine Spielaktion hinterlegt/);
      const b = await until(async () => {
        const r = await buttons(app);
        return r.buttons.find((x) => x.id === 'gear').available === true ? r : null;
      });
      assert.equal(b.driver, 'game-action');
      assert.equal(b.buttons.find((x) => x.id === 'ping').available, false);
      assert.equal(b.buttons.find((x) => x.id === 'gear').action, 'v_toggle_landing_system');
    });
  } finally { await game.close(); }
});

test('Rückgabecodes -> deutsche Meldungen und HTTP-Status', async () => {
  const table = [['UNKNOWN_ACTION', 409, /kennt die Aktion „v_toggle_landing_system“ nicht/], ['MAP_INACTIVE', 409, /nicht aktiv/], ['RATE_LIMITED', 429, /Zu schnell/],
    ['FAILED', 409, /nicht ausführen/], ['HOLD_NOT_ALLOWED', 409, /nicht halten/], ['FILTERED', 409, /von außen nicht zu/], ['UNSPECIFIED', 409, /Unbekannte Antwort/]];
  let i = 0;
  const game = await startFakeGame({ trigger: () => ({ status: `TRIGGER_GAME_ACTION_STATUS_${table[i++ % table.length][0]}` }) });
  const dataRoot = root();
  copyProto(dataRoot);
  try {
    await withApp(opts(dataRoot, gameControls(game.port)), async (app) => {
      const ws = listen(app);
      await ws.ready;
      for (const [code, http, re] of table) {
        const r = await post(app, '/press/gear');
        assert.equal(r.status, http, code);
        assert.match((await r.json()).error, re, code);
      }
      assert.equal(game.triggers.length, table.length);
      await sleep(100);
      assert.equal(ws.msgs.filter((m) => m.type === 'controls:pressed').length, 0);
      ws.close();
    });
  } finally { await game.close(); }
});

test('OK liefert WS controls:pressed', async () => {
  const game = await startFakeGame();
  const dataRoot = root();
  copyProto(dataRoot);
  try {
    await withApp(opts(dataRoot, gameControls(game.port)), async (app) => {
      const ws = listen(app);
      await ws.ready;
      assert.equal((await post(app, '/press/gear')).status, 200);
      await until(() => ws.msgs.some((m) => m.type === 'controls:pressed'));
      ws.close();
    });
  } finally { await game.close(); }
});

test('kein Ausweichen auf Tasten: Spiel aus -> 409, kein pressed', async () => {
  const dead = await startFakeGame();
  const port = dead.port;
  await dead.close();
  const dataRoot = root();
  copyProto(dataRoot);
  await withApp(opts(dataRoot, gameControls(port)), async (app) => {
    const ws = listen(app);
    await ws.ready;
    const r = await post(app, '/press/gear');
    assert.equal(r.status, 409);
    assert.match((await r.json()).error, /Spiel nicht erreichbar/);
    await sleep(100);
    assert.equal(ws.msgs.filter((m) => m.type === 'controls:pressed').length, 0);
    assert.equal((await buttons(app)).driver, 'game-action');
    ws.close();
  });
});

test('Warteschlange wie heute: 8 gleichzeitig -> 5 durch, 3 abgelehnt', async () => {
  const slow = await startFakeGame({ trigger: () => ({ status: 'TRIGGER_GAME_ACTION_STATUS_OK' }), delayMs: 100 });
  const dataRoot = root();
  copyProto(dataRoot);
  try {
    await withApp(opts(dataRoot, gameControls(slow.port)), async (app) => {
      const res = await Promise.all(Array.from({ length: 8 }, () => post(app, '/press/gear')));
      const codes = res.map((r) => r.status).sort();
      assert.deepEqual(codes, [200, 200, 200, 200, 200, 429, 429, 429]);
      const busy = res.find((r) => r.status === 429);
      assert.match((await busy.json()).error, /Zu viele Eingaben/);
    });
  } finally { await slow.close(); }
});

test('Mock-Telemetrie + game-action: Testmodus ohne Spiel', async () => {
  const dataRoot = root();
  await withApp(opts(dataRoot, {
    driver: 'game-action', telemetry: { source: 'mock' },
    buttons: [{ id: 'landing-gear', label: 'Fahrwerk', key: 'n', action: 'v_toggle_landing_system' }],
  }), async (app) => {
    assert.equal((await post(app, '/press/landing-gear')).status, 200);
    await until(async () => (await buttons(app)).buttons[0].available === true);
  });
});

test('Treiber direkt: gesperrte Aktion wird nie gesendet', async () => {
  const sent = [];
  const d = createGameActionDriver({ log: silentLog, transport: { list: async () => [], trigger: async (n) => (sent.push(n), { status: 'OK' }), close() {} } });
  await assert.rejects(d.press(parseCombo('y'), undefined, 'v_eject'), (e) => e instanceof ActionError && /gesperrt/.test(e.message));
  assert.deepEqual(sent, []);
  await d.stop();
});

test('Treiber: gesperrte Namen sind nie verfügbar, nach UNKNOWN_ACTION sofort neu abfragen', async () => {
  let lists = 0;
  const d = createGameActionDriver({
    log: silentLog, refreshMs: 100000,
    transport: { list: async () => (lists++, [{ name: 'v_eject', holdable: false }, { name: 'v_lights', holdable: false }]), trigger: async () => ({ status: 'UNKNOWN_ACTION' }), close() {} },
  });
  await until(() => d.availability());
  assert.deepEqual(d.availability(), { v_eject: false, v_lights: true });
  const before = lists;
  await assert.rejects(d.press(parseCombo('y'), undefined, 'v_lights'), (e) => e instanceof ActionError && e.status === 409);
  await until(() => lists > before);
  await d.stop();
});
