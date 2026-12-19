// Treiber game-action, feste Sperrliste, Button-Feld "action", PTU-Standard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from './helpers/startApp.mjs';
import { BLOCKED_ACTIONS, isBlockedAction } from '../dist/modules/controls/input/blocklist.js';
import { ActionError, createGameActionDriver } from '../dist/modules/controls/input/gameActionDriver.js';
import { parseCombo } from '../dist/modules/controls/input/keys.js';
import { createGrpcActionTransport } from '../dist/modules/controls/input/actionTransport.js';
import { createGameClient } from '../dist/modules/controls/game/client.js';
import { allButtons, readLayout } from '../dist/modules/controls/layout.js';
import { createKeysMock } from './helpers/keysMock.mjs';
import { startFakeGame, copyProto, FIXTURE_PROTO, OFFICIAL_ACTIONS } from './helpers/fakeGame.mjs';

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
const buttons = async (app) => (await fetch(url(app, '/layout'))).json();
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
    assert.match(c.error, /Button #1 \("x"\).*Spiel-Aktion muss ein Aktionsname sein/);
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
  const keys = createKeysMock();
  const dataRoot = root();
  copyProto(dataRoot);
  try {
    await withApp({ ...opts(dataRoot, gameControls(game.port)), services: { 'controls.keysDriver': keys.factory } }, async (app) => {
      assert.equal((await post(app, '/press/gear')).status, 200);
      assert.deepEqual(game.triggers[0], { action_name: 'v_toggle_landing_system' });
      assert.equal((await post(app, '/press/ping')).status, 200);
      assert.equal(game.triggers[1].hold_ms, 500);
      // Ohne Spiel-Aktion geht der Knopf als Taste hinaus, nicht ans Spiel
      assert.deepEqual(keys.log, []);
      assert.equal((await post(app, '/press/nix')).status, 200);
      assert.deepEqual(keys.log, ['down x', 'up x']);
      assert.equal(game.triggers.length, 2);
      const b = await until(async () => {
        const r = await buttons(app);
        return r.available.gear === true ? r : null;
      });
      assert.equal(b.driver, 'game-action');
      assert.equal(b.available.ping, false);
      assert.equal(b.layout.items.flatMap((i) => i.buttons ?? []).find((x) => x.id === 'gear').action, 'v_toggle_landing_system');
    });
  } finally { await game.close(); }
});

test('Rückgabecodes -> deutsche Meldungen und HTTP-Status', async () => {
  const table = [['UNKNOWN_ACTION', 409, /kennt die Aktion „v_toggle_landing_system“ nicht/], ['MAP_INACTIVE', 409, /nicht aktiv/], ['RATE_LIMITED', 429, /Zu schnell/],
    ['FAILED', 409, /nicht ausführen/], ['HOLD_NOT_ALLOWED', 409, /nicht halten/], ['FILTERED', 409, /blockiert die Aktion gerade \(z\. B\. Menü offen\)/], ['UNSPECIFIED', 409, /Unbekannte Antwort/]];
  let i = 0;
  const game = await startFakeGame({ actions: OFFICIAL_ACTIONS, trigger: () => ({ status: `TRIGGER_GAME_ACTION_STATUS_${table[i++ % table.length][0]}` }) });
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

test('Aufladen: Beginn beim Absenden, Abbruch bei Fehler, ohne Aktion und Taste nichts', async () => {
  let answer = 'OK';
  const game = await startFakeGame({ actions: [{ action_name: 'v_invoke_ping', category: 'x', holdable: true }], trigger: () => ({ status: `TRIGGER_GAME_ACTION_STATUS_${answer}` }) });
  const dataRoot = root();
  copyProto(dataRoot);
  const cfg = gameControls(game.port);
  cfg.buttons.push({ id: 'leer', label: 'Leer', hold: 500 });
  try {
    await withApp(opts(dataRoot, cfg), async (app) => {
      const ws = listen(app);
      await ws.ready;
      await until(async () => (await buttons(app)).available.ping === true); // Aktionsliste ist da
      const seen = () => ws.msgs.filter((m) => ['controls:charge', 'controls:pressed'].includes(m.type))
        .map((m) => (m.type === 'controls:charge' ? m.payload : `pressed ${m.payload.id}`));

      assert.equal((await post(app, '/press/ping')).status, 200);
      await until(() => seen().length >= 2);
      const expected = [{ preset: 'standard', id: 'ping', ms: 500 }, 'pressed ping'];
      assert.deepEqual(seen(), expected);

      answer = 'FAILED';
      assert.equal((await post(app, '/press/ping')).status, 409);
      await until(() => seen().length >= 4);
      expected.push({ preset: 'standard', id: 'ping', ms: 500 }, { preset: 'standard', id: 'ping', ms: 0 });
      assert.deepEqual(seen(), expected);

      // Ohne Aktion und Taste wird nichts gesendet. Das folgende pressed zeigt, dass alles davor angekommen ist
      answer = 'OK';
      assert.equal((await post(app, '/press/leer')).status, 409);
      assert.equal((await post(app, '/press/gear')).status, 200);
      await until(() => seen().includes('pressed gear'));
      assert.deepEqual(seen(), [...expected, 'pressed gear']);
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

test('Treiber direkt: gesperrte Aktion wird nie gesendet', async () => {
  const sent = [];
  const d = createGameActionDriver({ log: silentLog, transport: { list: async () => [], trigger: async (n) => (sent.push(n), { status: 'OK' }), close() {} } });
  await assert.rejects(d.press(parseCombo('y'), undefined, 'v_eject'), (e) => e instanceof ActionError && /gesperrt/.test(e.message));
  assert.deepEqual(sent, []);
  await d.stop();
});

test('Treiber direkt: Beginn wird vor dem Absenden gemeldet, ein Fehler dabei hält den Befehl nicht auf', async () => {
  const log = [];
  const d = createGameActionDriver({ log: silentLog, transport: { list: async () => [{ name: 'v_lights', holdable: true }], trigger: async (n, ms) => (log.push(`${n} ${ms}`), { status: 'OK' }) } });
  await until(() => d.availability());
  const onDown = () => {
    log.push('begonnen');
    throw new Error('Anzeige kaputt');
  };
  await d.press(parseCombo('y'), 500, 'v_lights', onDown);
  assert.deepEqual(log, ['begonnen', 'v_lights 500']);
  for (const action of [undefined, 'v_eject']) await assert.rejects(d.press(parseCombo('y'), 500, action, onDown), ActionError);
  assert.deepEqual(log, ['begonnen', 'v_lights 500']);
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

test('Passphrase: Aktionsliste und Befehl senden "authorization: Bearer <passphrase>"', async () => {
  const game = await startFakeGame({ passphrase: 'Pass-Wort-1', actions: [{ action_name: 'v_lights', category: 'x', holdable: true }] });
  const client = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port: game.port, passphrase: () => 'Pass-Wort-1' });
  try {
    const t = createGrpcActionTransport(client);
    assert.deepEqual(await t.list(), [{ name: 'v_lights', holdable: true }]);
    assert.deepEqual(await t.trigger('v_lights', 300), { status: 'OK', message: undefined });
    assert.deepEqual(game.calls.map((c) => [c.method, c.authorization]), [
      ['ListTriggerableActions', 'Bearer Pass-Wort-1'], ['TriggerGameAction', 'Bearer Pass-Wort-1']]);
  } finally { client.close(); await game.close(); }
});

test('Passphrase falsch -> 409 mit Hinweis, Aktionsliste wartet lange statt Schleife', async () => {
  const game = await startFakeGame({ passphrase: 'richtig' });
  const client = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port: game.port, passphrase: 'falsch' });
  const asked = [];
  const d = createGameActionDriver({ log: silentLog, transport: createGrpcActionTransport(client), backoff: (n) => { asked.push(n); return n === 5 ? 60000 : 10; } });
  try {
    await assert.rejects(d.press(parseCombo('y'), undefined, 'v_lights'),
      (e) => e instanceof ActionError && e.status === 409 && e.message === 'Passphrase fehlt oder ist falsch (im Spiel: Optionen > Comms)');
    await sleep(300);
    assert.deepEqual(asked, [5]);
    assert.equal(game.calls.filter((c) => c.method === 'ListTriggerableActions').length, 1);
    assert.equal(game.triggers.length, 0);
  } finally { await d.stop(); client.close(); await game.close(); }
});

test('RESOURCE_EXHAUSTED -> 429 mit Wartehinweis, Aktionsliste frühestens nach 1 s erneut', async () => {
  const game = await startFakeGame({ failWith: 8 });
  const client = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port: game.port });
  const d = createGameActionDriver({ log: silentLog, transport: createGrpcActionTransport(client), backoff: () => 10 });
  try {
    await assert.rejects(d.press(parseCombo('y'), undefined, 'v_lights'), (e) => e instanceof ActionError && e.status === 429 && /mindestens 1 s warten/.test(e.message));
    await sleep(700);
    assert.equal(game.calls.filter((c) => c.method === 'ListTriggerableActions').length, 1);
    await until(() => game.calls.filter((c) => c.method === 'ListTriggerableActions').length >= 2, 3000);
  } finally { await d.stop(); client.close(); await game.close(); }
});

test('Spiel nicht erreichbar: Hinweis auf fehlende Passphrase im Spiel', async () => {
  const d = createGameActionDriver({
    log: silentLog, refreshMs: 100000,
    transport: { list: async () => [], trigger: async () => { throw Object.assign(new Error('14 UNAVAILABLE'), { code: 14 }); } },
  });
  await assert.rejects(d.press(parseCombo('y'), undefined, 'v_lights'), (e) => e instanceof ActionError && /Spiel nicht erreichbar.*noch keine Passphrase/.test(e.message));
  await d.stop();
});

test('App: Spiel verlangt Passphrase, keine gesendet -> 409 mit Passphrase-Hinweis', async () => {
  const game = await startFakeGame({ passphrase: 'nur-im-spiel' });
  const dataRoot = root();
  try {
    await withApp(opts(dataRoot, gameControls(game.port)), async (app) => {
      const r = await post(app, '/press/gear');
      assert.equal(r.status, 409);
      const body = await r.text();
      assert.match(body, /Passphrase fehlt oder ist falsch/);
      assert.ok(!body.includes('nur-im-spiel'));
    });
  } finally { await game.close(); }
});

// ---- Halten nur bei haltbaren Aktionen ----
const dataFile = (p) => JSON.parse(readFileSync(new URL(`../src/modules/controls/data/${p}`, import.meta.url), 'utf8'));

/** Treiber mit festen Antworten auf trigger (der Reihe nach, letzte bleibt). list: Aktionsliste oder Fehler. */
function scripted(list, answers) {
  const sent = [];
  const transport = {
    list: async () => { if (list instanceof Error) throw list; return list; },
    trigger: async (n, ms) => {
      sent.push(ms === undefined ? n : `${n} ${ms}`);
      const a = answers.length > 1 ? answers.shift() : answers[0];
      if (a instanceof Error) throw a;
      return { status: a };
    },
  };
  const d = createGameActionDriver({ log: silentLog, transport, refreshMs: 100000, backoff: () => 100000 });
  let begun = 0;
  return { d, sent, begun: () => begun, press: (ms, action = 'v_x') => d.press(parseCombo('y'), ms, action, () => begun++) };
}

test('Vorlagen-Knöpfe mit Aktion und hold: nur haltbare Aktionen senden hold_ms, alle kommen beim Spiel an', async () => {
  const templates = readdirSync(new URL('../src/modules/controls/data/templates/', import.meta.url)).map((f) => dataFile(`templates/${f}`)).filter((t) => t.version === 2);
  const held = [dataFile('layouts/standard.json'), ...templates].flatMap(({ name, ...layout }) => allButtons(readLayout(layout))).filter((b) => b.action && b.hold);
  assert.ok(held.some((b) => b.action === 'v_master_mode_cycle') && held.some((b) => b.action === 'v_invoke_ping'));
  const holdable = new Set(OFFICIAL_ACTIONS.filter((a) => a.holdable).map((a) => a.action_name));
  const game = await startFakeGame({ actions: OFFICIAL_ACTIONS });
  const client = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port: game.port });
  const d = createGameActionDriver({ log: silentLog, transport: createGrpcActionTransport(client) });
  try {
    await until(() => d.availability());
    for (const b of held) {
      game.triggers.length = 0;
      let begun = 0;
      await d.press(b.combo, b.hold, b.action, () => begun++);
      const hold = holdable.has(b.action);
      assert.deepEqual(game.triggers, [hold ? { action_name: b.action, hold_ms: b.hold } : { action_name: b.action }], b.id);
      assert.equal(begun, hold ? 1 : 0, `${b.id}: Aufladen`);
    }
  } finally { await d.stop(); client.close(); await game.close(); }
});

test('App: SCM / NAV mit hold wird angetippt, ohne Aufladen-Anzeige; Ping hält weiter', async () => {
  const game = await startFakeGame({ actions: OFFICIAL_ACTIONS });
  const dataRoot = root();
  const cfg = gameControls(game.port);
  cfg.buttons.push({ id: 'mode', label: 'SCM / NAV', key: 'b', action: 'v_master_mode_cycle', hold: 500 });
  try {
    await withApp(opts(dataRoot, cfg), async (app) => {
      const ws = listen(app);
      await ws.ready;
      await until(async () => (await buttons(app)).available.mode === true);
      assert.equal((await post(app, '/press/mode')).status, 200);
      assert.equal((await post(app, '/press/ping')).status, 200);
      assert.deepEqual(game.triggers, [{ action_name: 'v_master_mode_cycle' }, { action_name: 'v_invoke_ping', hold_ms: 500 }]);
      await until(() => ws.msgs.filter((m) => m.type === 'controls:pressed').length === 2);
      assert.deepEqual(ws.msgs.filter((m) => m.type === 'controls:charge').map((m) => m.payload), [{ preset: 'standard', id: 'ping', ms: 500 }]);
      ws.close();
    });
  } finally { await game.close(); }
});

test('Aktionsliste fehlt: Halten versuchen, nur nach HOLD_NOT_ALLOWED einmal antippen, danach gemerkt', async () => {
  const s = scripted(new Error('keine Liste'), ['HOLD_NOT_ALLOWED', 'OK']);
  await s.press(500);
  assert.deepEqual(s.sent, ['v_x 500', 'v_x']);
  await s.press(500);
  assert.deepEqual(s.sent, ['v_x 500', 'v_x', 'v_x']);
  assert.equal(s.begun(), 0);
  await s.d.stop();

  const ok = scripted(new Error('keine Liste'), ['OK']);
  await ok.press(500);
  assert.equal(ok.begun(), 0, 'noch unklar, ob gehalten wird');
  await ok.press(500);
  assert.equal(ok.begun(), 1);
  assert.deepEqual(ok.sent, ['v_x 500', 'v_x 500']);
  await ok.d.stop();
});

test('Aktionsliste fehlt: nach jedem anderen oder unklaren Ausgang kein zweiter Versuch', async () => {
  const grpcError = (code) => Object.assign(new Error('gRPC'), { code });
  for (const answer of ['MAP_INACTIVE', 'RATE_LIMITED', 'FAILED', 'FILTERED', 'UNKNOWN_ACTION', 'UNSPECIFIED', 'UNBEKANNT_9', grpcError(4), grpcError(14), grpcError(13)]) {
    const s = scripted(new Error('keine Liste'), [answer, 'OK']);
    await assert.rejects(s.press(500), ActionError);
    assert.deepEqual(s.sent, ['v_x 500'], String(answer.code ?? answer));
    await s.d.stop();
  }
  // Auch der Versuch ohne Halten wird nicht wiederholt
  const s = scripted(new Error('keine Liste'), ['HOLD_NOT_ALLOWED', grpcError(4), 'OK']);
  await assert.rejects(s.press(500), ActionError);
  assert.deepEqual(s.sent, ['v_x 500', 'v_x']);
  await s.d.stop();
});

test('Liste sagt haltbar, Spiel lehnt ab: Meldung ohne zweiten Versuch, der nächste Druck tippt', async () => {
  const s = scripted([{ name: 'v_x', holdable: true }], ['HOLD_NOT_ALLOWED', 'OK']);
  await until(() => s.d.availability());
  await assert.rejects(s.press(500), (e) => e instanceof ActionError && /nicht halten/.test(e.message));
  await s.press(500);
  assert.deepEqual(s.sent, ['v_x 500', 'v_x']);
  await s.d.stop();
});

test('Aktionsliste fällt später aus: Haltbarkeit bleibt bekannt', async () => {
  let fail = false;
  const sent = [];
  const d = createGameActionDriver({
    log: silentLog, refreshMs: 20, backoff: () => 100000,
    transport: {
      list: async () => { if (fail) throw new Error('weg'); return [{ name: 'v_x', holdable: false }]; },
      trigger: async (n, ms) => (sent.push([n, ms]), { status: 'OK' }),
    },
  });
  await until(() => d.availability());
  fail = true;
  await until(() => d.availability() === null);
  await d.press(parseCombo('y'), 500, 'v_x');
  assert.deepEqual(sent, [['v_x', undefined]]);
  await d.stop();
});
