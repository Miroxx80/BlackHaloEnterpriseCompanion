// Treiber game-action: Knopf mit Spiel-Aktion -> nur Spielschnittstelle, ohne -> nur Taste. Nie ein Ausweichen.
// Gegen das lokale Testspiel und einen Tasten-Mock; es werden nie echte Tasten gesendet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers/startApp.mjs';
import { createKeysMock } from './helpers/keysMock.mjs';
import { startFakeGame } from './helpers/fakeGame.mjs';
import { tmpPaths } from './helpers/tmpApp.mjs';
import { TargetError } from '../dist/modules/controls/input/foreground.js';
import { createGameActionDriver } from '../dist/modules/controls/input/gameActionDriver.js';
import { parseCombo } from '../dist/modules/controls/input/keys.js';
import { createRoutedDriver } from '../dist/modules/controls/input/routedDriver.js';

const silentLog = { debug() {}, info() {}, warn() {}, error() {} };
const OPTIONS = { timing: { tapMs: 1, comboGapMs: 0 } };
const ACTIONS = [{ action_name: 'v_lights', category: 'x', holdable: true }];
const BUTTONS = [
  { id: 'spiel', label: 'Licht', key: 'l', action: 'v_lights' },
  { id: 'spiel-halten', label: 'Licht halten', key: 'l', action: 'v_lights', hold: 150 },
  { id: 'taste', label: 'Taste', key: 'alt+n' },
  { id: 'taste-halten', label: 'Taste halten', key: 'f', hold: 150 },
  { id: 'leer', label: 'Leer' },
];

async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('until: Zeit abgelaufen');
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** App mit Testspiel (game: Optionen) und Tasten-Mock. fn bekommt press(id) -> { status, error }, layout() und beide Seiten. */
async function withGame(gameOpts, fn, { driver = 'game-action', keys = createKeysMock(), grpc, dead = false } = {}) {
  const game = await startFakeGame({ actions: ACTIONS, ...gameOpts });
  if (dead) await game.close();
  const app = await startApp({
    overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { enabled: true, driver, telemetry: { source: 'off', grpc: { port: game.port, passphraseAuto: false, ...grpc } }, buttons: BUTTONS } } },
    services: { 'controls.keysDriver': keys.factory },
    ...tmpPaths('bh-route-'),
  });
  const base = `http://127.0.0.1:${app.port}/api/controls`;
  const press = async (id) => {
    const r = await fetch(`${base}/press/${id}`, { method: 'POST' });
    return { status: r.status, error: (await r.json()).error };
  };
  const layout = async () => (await fetch(`${base}/layout`)).json();
  try {
    await fn({ app, game, keys, press, layout });
  } finally {
    await app.stop();
    await game.close();
  }
}

/** Sammelt charge und pressed über den WebSocket. */
async function listen(app) {
  const seen = [];
  const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
  ws.onmessage = (e) => {
    const { type, payload } = JSON.parse(e.data);
    if (type === 'controls:charge') seen.push(`charge ${payload.id} ${payload.ms}`);
    if (type === 'controls:pressed') seen.push(`pressed ${payload.id}`);
  };
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  return { seen, send: (id) => ws.send(JSON.stringify({ type: 'controls:press', payload: { id } })), close: () => ws.close() };
}

test('mit Aktion nur Spiel, ohne nur Taste, ohne beides 409; Tasten-Treiber erst beim ersten Tastenknopf', () =>
  withGame({}, async ({ app, game, keys, press, layout }) => {
    assert.equal((await press('spiel')).status, 200);
    assert.deepEqual(game.triggers, [{ action_name: 'v_lights' }]);
    assert.deepEqual([keys.log, keys.created], [[], 0]);

    assert.equal((await press('taste')).status, 200);
    assert.equal((await press('taste')).status, 200);
    assert.deepEqual([keys.log, keys.created], [['down lalt+n', 'up lalt+n', 'down lalt+n', 'up lalt+n'], 1]);
    assert.equal(game.triggers.length, 1);

    const leer = await press('leer');
    assert.equal(leer.status, 409);
    assert.match(leer.error, /weder eine Spiel-Aktion noch eine Taste hinterlegt/);
    assert.deepEqual([keys.log.length, game.triggers.length], [4, 1]);

    const b = await until(async () => {
      const v = await layout();
      return v.available.spiel === true ? v : null;
    });
    assert.deepEqual([b.driver, b.testMode, b.available.taste], ['game-action', false, null]);
    await app.stop();
    assert.equal(keys.stopped, 1);
  }));

const STATUS = (s) => ({ trigger: () => ({ status: `TRIGGER_GAME_ACTION_STATUS_${s}` }) });
const FAILURES = [
  ['Spiel nicht erreichbar', {}, { dead: true }, 409, /nicht erreichbar/],
  ['Passphrase falsch', { passphrase: 'richtig' }, { grpc: { passphrase: 'falsch' } }, 409, /Passphrase fehlt oder ist falsch/],
  ['abgelehnt', STATUS('FAILED'), {}, 409, /nicht ausführen/],
  ['gefiltert', STATUS('FILTERED'), {}, 409, /blockiert/],
  ['unbekannte Aktion', STATUS('UNKNOWN_ACTION'), {}, 409, /kennt die Aktion/],
  ['Steuerung nicht aktiv', STATUS('MAP_INACTIVE'), {}, 409, /nicht aktiv/],
  ['zu schnell', STATUS('RATE_LIMITED'), {}, 429, /Zu schnell/],
  ['Halten nicht erlaubt', STATUS('HOLD_NOT_ALLOWED'), {}, 409, /nicht halten/],
  ['unbekannte Antwort', STATUS('UNSPECIFIED'), {}, 409, /Unbekannte Antwort/],
  ['Zeitüberschreitung', { delayMs: 2500 }, {}, 409, /nicht erreichbar/],
  ['gesperrt (RESOURCE_EXHAUSTED)', { failWith: 8 }, {}, 429, /warten/],
  ['interner Fehler im Spiel', { failWith: 13 }, {}, 409, /Code 13/],
  ['Methode fehlt', { implement: ['ListTriggerableActions'] }, {}, 409, /./],
  ['Aktionen im Spiel aus', { actions: [], ...STATUS('UNKNOWN_ACTION') }, {}, 409, /./],
];
for (const [name, gameOpts, opts, status, message] of FAILURES) {
  test(`kein Ausweichen, ${name}: keine Taste, Tastenknöpfe gehen weiter`, () =>
    withGame(gameOpts, async ({ keys, press }) => {
      for (const id of ['spiel', 'spiel-halten']) {
        const r = await press(id);
        assert.equal(r.status, status, `${id}: ${r.error}`);
        assert.match(r.error, message);
      }
      assert.deepEqual([keys.log, keys.created], [[], 0]);
      assert.equal((await press('taste')).status, 200);
      assert.deepEqual(keys.log, ['down lalt+n', 'up lalt+n']);
    }, opts));
}

test('Tastenweg scheitert: Meldung, kein Befehl ans Spiel', async () => {
  const keys = createKeysMock({ failWith: new TargetError('Star Citizen läuft nicht', 'not-running') });
  await withGame({}, async ({ game, press }) => {
    assert.deepEqual(await press('taste'), { status: 409, error: 'Star Citizen läuft nicht' });
    assert.equal(game.triggers.length, 0);
  }, { keys });
});

test('eine Warteschlange für beide Wege: Reihenfolge bleibt, auch wenn das Spiel langsam antwortet', async () => {
  const keys = createKeysMock();
  const trigger = () => (keys.log.push('spiel'), { status: 'TRIGGER_GAME_ACTION_STATUS_OK' });
  await withGame({ delayMs: 100, trigger }, async ({ app }) => {
    const ws = await listen(app);
    for (const id of ['spiel', 'taste', 'spiel', 'taste-halten', 'spiel']) ws.send(id);
    await until(() => ws.seen.filter((m) => m.startsWith('pressed')).length === 5);
    assert.deepEqual(keys.log, ['spiel', 'down lalt+n', 'up lalt+n', 'spiel', 'down f', 'up f', 'spiel']);
    ws.close();
  }, { keys });
});

test('Überlastschutz gilt für beide Wege zusammen: 8 gleichzeitig -> 5 durch, 3 abgelehnt', () =>
  withGame({ delayMs: 100 }, async ({ game, keys, press }) => {
    const res = await Promise.all(Array.from({ length: 8 }, (_, i) => press(i % 2 ? 'taste-halten' : 'spiel')));
    assert.deepEqual(res.map((r) => r.status).sort(), [200, 200, 200, 200, 200, 429, 429, 429]);
    assert.equal(game.triggers.length + keys.log.length / 2, 5);
  }));

test('Halten: Haltezeit und Aufladen auf beiden Wegen', () =>
  withGame({}, async ({ app, game, keys, press, layout }) => {
    await until(async () => (await layout()).available.spiel === true);
    const ws = await listen(app);
    const t0 = performance.now();
    assert.equal((await press('taste-halten')).status, 200);
    assert.ok(performance.now() - t0 >= 140, 'Taste zu kurz gehalten');
    assert.equal((await press('spiel-halten')).status, 200);
    assert.deepEqual(game.triggers, [{ action_name: 'v_lights', hold_ms: 150 }]);
    assert.deepEqual(keys.log, ['down f', 'up f']);
    await until(() => ws.seen.length >= 4);
    assert.deepEqual(ws.seen, ['charge taste-halten 150', 'pressed taste-halten', 'charge spiel-halten 150', 'pressed spiel-halten']);
    ws.close();
  }));

test('Treiber „Tasten“: auch Knöpfe mit Aktion senden nur die Taste', () =>
  withGame({}, async ({ game, keys, press }) => {
    assert.equal((await press('spiel')).status, 200);
    assert.deepEqual(keys.log, ['down l', 'up l']);
    assert.match((await press('leer')).error, /keine Taste hinterlegt/);
    assert.equal(game.calls.length, 0);
  }, { driver: 'keys' }));

// ---- Weiche ohne App ----
const gameStub = (press = async () => {}) => ({ name: 'game-action', press, stopped: 0, stop() { this.stopped++; } });

test('Weiche: beliebiger Fehler des Spielwegs kommt unverändert an, ohne Tasten-Treiber', async () => {
  for (const err of [new Error('kaputt'), new TypeError('x'), new TargetError('y', 'not-running')]) {
    const keys = createKeysMock();
    const d = createRoutedDriver(gameStub(async () => { throw err; }), () => keys.factory(silentLog, OPTIONS));
    await assert.rejects(d.press(parseCombo('l'), undefined, 'v_lights'), (e) => e === err);
    assert.deepEqual([keys.log, keys.created], [[], 0]);
  }
});

test('Weiche: gesperrte Aktion wird weder ans Spiel noch als Taste gesendet', async () => {
  const sent = [];
  const keys = createKeysMock();
  const game = createGameActionDriver({ log: silentLog, transport: { list: async () => [], trigger: async (n) => (sent.push(n), { status: 'OK' }) } });
  const d = createRoutedDriver(game, () => keys.factory(silentLog, OPTIONS));
  await assert.rejects(d.press(parseCombo('y'), undefined, 'v_eject'), /gesperrt/);
  assert.deepEqual([sent, keys.log, keys.created], [[], [], 0]);
  await d.stop();
});

test('Weiche: ohne Tasten-Treiber gehen Spielknöpfe weiter, der nächste Tastendruck versucht es erneut', async () => {
  let actions = 0;
  let tries = 0;
  const keys = createKeysMock();
  const d = createRoutedDriver(gameStub(async () => { actions++; }), () => {
    if (++tries === 1) throw new Error('nur unter Windows');
    return keys.factory(silentLog, OPTIONS);
  });
  await assert.rejects(d.press(parseCombo('l')), /nur unter Windows/);
  await d.press(parseCombo('l'), undefined, 'v_lights');
  assert.equal(actions, 1);
  await d.press(parseCombo('l'));
  assert.deepEqual([tries, keys.log], [2, ['down l', 'up l']]);
});

test('Weiche: Verfügbarkeit und Hinweis vom Spielweg, stop an beide und ohne Tastenknopf nur ans Spiel', async () => {
  const keys = createKeysMock();
  const make = () => keys.factory(silentLog, OPTIONS);
  const game = { ...gameStub(), availability: () => ({ v_lights: true }), notice: () => 'aus', onAvailability: (fn) => (fn(), () => 'ab') };
  const d = createRoutedDriver(game, make);
  let told = 0;
  assert.equal(d.onAvailability(() => told++)(), 'ab');
  assert.deepEqual([d.name, d.availability(), d.notice(), told], ['game-action', { v_lights: true }, 'aus', 1]);
  await d.stop();
  assert.deepEqual([game.stopped, keys.created], [1, 0]);

  const used = createRoutedDriver(gameStub(), make);
  await used.press(parseCombo('l'));
  await used.stop();
  assert.equal(keys.stopped, 1);

  const broken = createRoutedDriver({ ...gameStub(), stop() { throw new Error('stop'); } }, make);
  await broken.press(parseCombo('l'));
  await assert.rejects(broken.stop(), /stop/);
  assert.equal(keys.stopped, 2, 'Tasten-Treiber wird trotzdem beendet');
});
