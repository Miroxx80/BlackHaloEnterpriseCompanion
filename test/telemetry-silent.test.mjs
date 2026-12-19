// Telemetrie oder Befehle sind im Spiel ausgeschaltet: Der Stream bleibt stumm, die Aktionsliste ist leer. Das Tool muss
// sagen, welcher Schalter fehlt, und nach dem Einschalten von selbst weitermachen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from './helpers/startApp.mjs';
import { deckOf, withDeckApp } from './helpers/deckApp.mjs';
import { startFakeGame, FIXTURE_PROTO } from './helpers/fakeGame.mjs';
import { createGameClient } from '../dist/modules/controls/game/client.js';
import { createGrpcSource } from '../dist/modules/controls/telemetry/grpc.js';
import { createGameActionDriver } from '../dist/modules/controls/input/gameActionDriver.js';
import { parseCombo } from '../dist/modules/controls/input/keys.js';
import { applyMessage, statusLine } from '../dist/modules/controls/ui/telemetryView.js';

const silentLog = { debug() {}, info() {}, warn() {}, error() {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) assert.fail('until: Zeit abgelaufen');
    await sleep(20);
  }
}
const TELEMETRY_HINT = /sendet keine Telemetrie: im Spiel unter Optionen > „Comms, FOIP, VR & Head Tracking“ ganz unten „Game Telemetry“ auf „Yes“.*server\.game\.telemetry\.enabled = 1 in die user\.cfg/;
const ACTIONS_HINT = /nimmt keine Befehle an: im Spiel unter Optionen > „Comms, FOIP, VR & Head Tracking“ ganz unten „Game Telemetry Actions“ auf „Yes“.*server\.game\.telemetry\.trigger\.actions\.enabled = 1 in die user\.cfg/;
const LIGHTS = [{ action_name: 'v_lights', category: 'x', holdable: false }];

async function withSource(gameOpts, srcOpts, fn) {
  const game = await startFakeGame(gameOpts);
  const client = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port: game.port });
  const src = createGrpcSource({ client, log: silentLog, backoff: () => 60_000, silentMs: 100, ...srcOpts });
  const stats = [];
  const frames = [];
  src.start((f) => frames.push(f), (s) => stats.push(s));
  const streams = () => game.calls.filter((c) => c.method === 'TelemetryStream').length;
  try { await fn({ game, src, stats, frames, streams }); } finally { await src.stop(); client.close(); await game.close(); }
}

test('stummer Stream: Anleitung statt ewig „Verbinde“, der Stream bleibt offen; kommt ein Bild, sofort verbunden', async () => {
  await withSource({ silent: true }, {}, async ({ game, stats, streams }) => {
    await until(() => stats.at(-1)?.status === 'error');
    assert.match(stats.at(-1).reason, TELEMETRY_HINT);
    await sleep(400);
    assert.equal(streams(), 1, 'nicht neu geöffnet');
    assert.equal(game.openStreams(), 1);
    assert.equal(game.calls.length, 2, 'einmal nachgefragt, dann Ruhe');
    game.setSilent(false);
    await until(() => stats.at(-1).status === 'connected', 500);
    assert.deepEqual(stats.map((s) => s.status), ['searching', 'error', 'connected']);
    assert.equal(streams(), 1);
  });
});

test('stummer Stream wird nur selten neu geöffnet, ohne dass der Status flackert; stop beendet alles', async () => {
  await withSource({ silent: true }, { silentMs: 50, reopenMs: 300 }, async ({ game, src, stats, streams }) => {
    await until(() => streams() === 3, 3000);
    assert.deepEqual(stats.map((s) => s.status), ['searching', 'error']);
    assert.equal(game.openStreams(), 1, 'der alte ist geschlossen');
    await src.stop();
    const n = game.calls.length;
    await sleep(500);
    assert.equal(game.calls.length, n);
  });
});

test('Telemetrie im Betrieb ausgeschaltet: nach dem Neuöffnen kommt die Anleitung', async () => {
  await withSource({}, { silentMs: 50, reopenMs: 300 }, async ({ game, stats }) => {
    await until(() => stats.at(-1)?.status === 'connected');
    game.setSilent(true);
    await until(() => stats.at(-1).status === 'error', 2000);
    assert.match(stats.at(-1).reason, TELEMETRY_HINT);
  });
});

test('stummer Stream, das Spiel antwortet auch sonst nicht: keine falsche Anleitung, später neu fragen', async () => {
  await withSource({ silent: true, implement: ['TelemetryStream'] }, {}, async ({ stats }) => {
    await sleep(400);
    assert.deepEqual(stats.map((s) => s.status), ['searching']);
  });
});

test('Bilder kommen: es wird nie nachgefragt', async () => {
  await withSource({}, { silentMs: 50 }, async ({ game, frames }) => {
    await until(() => frames.length > 10);
    assert.deepEqual(game.calls.map((c) => c.method), ['TelemetryStream']);
  });
});

test('Treiber: leere Liste -> Hinweis, Druck nennt den Grund; nach dem Einschalten lädt die Liste nach', async () => {
  let list = [];
  let status = 'UNKNOWN_ACTION';
  const warned = [];
  const d = createGameActionDriver({
    log: { ...silentLog, warn: (m) => warned.push(m) }, refreshMs: 50,
    transport: { list: async () => list, trigger: async () => ({ status }) },
  });
  let changes = 0;
  d.onAvailability(() => changes++);
  await until(() => d.notice());
  assert.match(d.notice(), ACTIONS_HINT);
  assert.equal(d.availability(), null, 'über einzelne Knöpfe ist nichts bekannt');
  await assert.rejects(d.press(parseCombo('l'), undefined, 'v_lights'), (e) => e.status === 409 && ACTIONS_HINT.test(e.message));
  await sleep(200);
  assert.equal(warned.length, 1, 'nur beim Wechsel geloggt');
  list = [{ name: 'v_lights', holdable: false }];
  status = 'OK';
  await until(() => d.availability()?.v_lights === true, 1000);
  assert.equal(d.notice(), null);
  assert.equal(changes, 2);
  await d.press(parseCombo('l'), undefined, 'v_lights');
  await d.stop();
});

test('Statuszeile zeigt den Hinweis nur, solange die Telemetrie läuft', () => {
  const snap = applyMessage(null, { kind: 'full', source: 'grpc', status: 'connected', hz: 20, seq: 1, state: {}, notice: 'Schalter fehlt' });
  assert.deepEqual(statusLine(snap), { text: 'Telemetrie verbunden · 20 Hz · Schalter fehlt', tone: 'warn' });
  assert.equal(statusLine({ ...snap, status: 'error', reason: 'Telemetrie aus' }).text, 'Telemetrie-Fehler: Telemetrie aus');
});

test('App: erst alles aus, dann Telemetrie, dann Befehle einschalten, ohne Neustart des Tools', { timeout: 40_000 }, async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-silent-'));
  const game = await startFakeGame({ silent: true, trigger: () => ({ status: game.on ? 'TRIGGER_GAME_ACTION_STATUS_OK' : 'TRIGGER_GAME_ACTION_STATUS_FAILED' }) });
  const app = await startApp({
    overrides: {
      server: { host: '127.0.0.1', port: 0 },
      modules: { controls: { enabled: true, driver: 'game-action', telemetry: { source: 'grpc', grpc: { port: game.port } }, buttons: [{ id: 'licht', label: 'Licht', key: 'l', action: 'v_lights' }] } },
    },
    dataRoot,
    localConfigPath: join(dataRoot, 'local.json'),
  });
  const url = `http://127.0.0.1:${app.port}/api/controls`;
  const telemetry = async () => (await fetch(`${url}/telemetry`)).json();
  try {
    const off = await until(async () => { const s = await telemetry(); return s.status === 'error' && s; }, 10_000);
    assert.match(off.reason, TELEMETRY_HINT);
    game.setSilent(false);
    const on = await until(async () => { const s = await telemetry(); return s.status === 'connected' && s; });
    assert.match(on.notice, ACTIONS_HINT);
    const pressed = await fetch(`${url}/press/licht`, { method: 'POST' });
    assert.equal(pressed.status, 409);
    assert.match((await pressed.json()).error, ACTIONS_HINT);
    game.on = true;
    game.setActions(LIGHTS);
    const ready = await until(async () => { const s = await telemetry(); return s.notice === undefined && s; }, 10_000);
    assert.equal(ready.status, 'connected');
    assert.deepEqual((await (await fetch(`${url}/layout`)).json()).available, { licht: true });
    assert.equal((await fetch(`${url}/press/licht`, { method: 'POST' })).status, 200);
  } finally {
    await app.stop();
    await game.close();
  }
});

test('App: Hinweis auf ausgeschaltete Befehle nur, solange ein Layout einen Knopf mit Spiel-Aktion hat', { timeout: 40_000 }, async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-silent-'));
  const game = await startFakeGame({ trigger: () => ({ status: 'TRIGGER_GAME_ACTION_STATUS_FAILED' }) });
  game.setActions([]);
  const app = await startApp({
    overrides: {
      server: { host: '127.0.0.1', port: 0 },
      modules: { controls: { enabled: true, driver: 'game-action', telemetry: { source: 'grpc', grpc: { port: game.port } }, buttons: [{ id: 'licht', label: 'Licht', key: 'l', action: 'v_lights' }] } },
    },
    dataRoot,
    localConfigPath: join(dataRoot, 'local.json'),
  });
  const url = `http://127.0.0.1:${app.port}/api/controls`;
  const call = async (method, path, body) => {
    const r = await fetch(`${url}${path}`, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    assert.equal(r.status, 200, `${method} ${path}`);
    return r.json();
  };
  const notice = async () => (await call('GET', '/telemetry')).notice;
  try {
    await until(async () => { const s = await call('GET', '/telemetry'); return s.status === 'connected' && s.notice; }, 10_000);
    const { layout, rev } = await call('GET', '/layout');
    const keysOnly = structuredClone(layout);
    for (const b of keysOnly.items.flatMap((i) => i.buttons ?? [i])) delete b.action;

    const saved = await call('PUT', '/layout', { layout: keysOnly, rev });
    assert.equal(await notice(), undefined, 'reines Tastenlayout gespeichert');
    const tasten = await call('POST', '/layouts', { name: 'Tasten', layout: keysOnly });
    assert.equal(await notice(), undefined, 'reines Tastenlayout angelegt');
    const { preset } = await call('POST', '/layouts', { name: 'Befehle', layout });
    assert.match(await notice(), ACTIONS_HINT, 'Layout mit Aktion angelegt');
    await call('DELETE', `/layouts/${tasten.preset}`);
    assert.match(await notice(), ACTIONS_HINT, 'anderes Layout gelöscht');
    const pressed = await fetch(`${url}/press/licht?preset=${preset}`, { method: 'POST' });
    assert.equal(pressed.status, 409);
    assert.match((await pressed.json()).error, ACTIONS_HINT);
    await call('DELETE', `/layouts/${preset}`);
    assert.equal(await notice(), undefined, 'Layout mit Aktion gelöscht');
    await call('PUT', '/layout', { layout, rev: saved.rev });
    assert.match(await notice(), ACTIONS_HINT, 'Aktion wieder gespeichert');
  } finally {
    await app.stop();
    await game.close();
  }
});

test('App: der Hinweis erscheint auch, wenn nur ein Deck Spiel-Aktionen enthält', { timeout: 40_000 }, async () => {
  await withDeckApp(async ({ api, create }) => {
    const notice = async () => (await api('GET', '/telemetry')).body.notice;
    const { layout, rev } = (await api('GET', '/layout')).body;
    const keysOnly = structuredClone(layout);
    for (const b of keysOnly.items.flatMap((i) => i.buttons ?? [i])) delete b.action;
    assert.equal((await api('PUT', '/layout', { layout: keysOnly, rev })).status, 200);
    await until(async () => (await api('GET', '/telemetry')).body.status === 'connected', 10_000);

    // Wann die leere Liste angekommen ist, zeigt erst der Hinweis: Er kommt mit dem Deck und geht mit ihm
    const { preset } = await create('Deck', deckOf({ licht: { type: 'action', label: 'LICHT', action: 'v_lights' } }));
    assert.match(await until(notice, 10_000), ACTIONS_HINT);
    assert.equal((await api('DELETE', `/layouts/${preset}`)).status, 200);
    assert.equal(await notice(), undefined, 'ohne das Deck kein Hinweis');
    await create('Tastendeck', deckOf({ licht: { type: 'action', label: 'LICHT', key: 'l' } }));
    assert.equal(await notice(), undefined, 'Deck nur mit Tasten');
  }, { telemetry: 'grpc', game: { actions: [] } });
});
