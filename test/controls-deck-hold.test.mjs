// "Halten solange gedrückt" und Drücke auf Deck-Kacheln: Zustandsmaschine im Client, Prüfung und Grenzen im Server, beide Treiber.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HOLD_MS } from '../dist/modules/controls/deckLayout.js';
import { createHold, HOLD_LIMITS } from '../src/modules/controls/ui/deck/hold.js';
import { deckOf, until, withDeckApp } from './helpers/deckApp.mjs';

// ---- Client ----
function machine() {
  const t = { now: 1000 };
  return Object.assign(createHold({ now: () => t.now }), { wait: (ms) => { t.now += ms; } });
}

test('Loslassen liefert genau einen Druck mit der gemessenen Zeit, begrenzt auf 50 ms bis 10 s', () => {
  const h = machine();
  for (const [held, ms] of [[430.4, 430], [0, 50], [10, 50], [10000, 10000], [60000, 10000]]) {
    assert.equal(h.down('scan', 1), true);
    h.wait(held);
    assert.deepEqual(h.up(1), { id: 'scan', ms });
    assert.equal(h.up(1), null, 'nie doppelt');
  }
  assert.deepEqual(HOLD_LIMITS, HOLD_MS, 'gleiche Grenzen wie im Server');
});

test('Abbruch sendet nichts: danach ist auch das Loslassen wirkungslos', () => {
  const h = machine();
  for (const pointer of [1, undefined]) { // weggerutscht oder pointercancel dieses Zeigers; Fokus, Seite, Dialog für alle
    h.down('scan', 1);
    h.wait(500);
    h.cancel(pointer);
    assert.equal(h.active(), null);
    assert.equal(h.up(1), null);
  }
  assert.equal(h.down('scan', 1), true, 'der nächste Druck geht wieder');
});

test('Zweiter Finger und Tastenwiederholung stören den laufenden Druck nicht', () => {
  const h = machine();
  h.down('scan', 1);
  h.wait(100);
  assert.equal(h.down('ptt', 2), false);
  assert.equal(h.down('scan', 1), false);
  h.cancel(2);
  assert.equal(h.up(2), null);
  h.wait(100);
  assert.deepEqual(h.active(), { id: 'scan', ms: 200 });
  assert.deepEqual(h.up(1), { id: 'scan', ms: 200 });
});

test('hold.js und model.js: kein DOM, kein Netz, kein Timer', () => {
  for (const name of ['hold.js', 'model.js']) {
    const code = readFileSync(new URL(`../src/modules/controls/ui/deck/${name}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(code, /\bfetch\(|\bsend\(|WebSocket|document|window|addEventListener|setTimeout|setInterval/, name);
  }
});

// ---- Server ----
const DECK = deckOf({
  scan: { type: 'action', label: 'SCAN', action: 'v_scanning_trigger_scan', key: 'f', press: 'held' },
  starr: { type: 'action', label: 'STARR', action: 'v_lights', press: 'held' }, // laut Spiel nicht haltbar
  ping: { type: 'action', label: 'PING', action: 'v_invoke_ping', key: 'tab', hold: 60 },
  gear: { type: 'toggle', label: 'GEAR', field: 'vehicle.gear', action: 'v_toggle_landing_system', key: 'n' },
  taste: { type: 'action', label: 'TASTE', key: 'alt+n' },
  leer: { type: 'action', label: 'LEER' },
  master: { type: 'master', label: 'MASTR', action: 'v_master_mode_set_nav', actionNav: 'v_master_mode_set_scm', key: 'b' },
  eject: { type: 'locked', label: 'EJECT' },
  hit: { type: 'lamp', label: 'HIT', lamp: 'hit' },
  hull: { type: 'gauge', label: 'HULL', field: 'vehicle.health' },
});
const ACTIONS = [['v_scanning_trigger_scan', true], ['v_invoke_ping', true], ['v_lights', false], ['v_toggle_landing_system', false], ['v_master_mode_set_nav', false], ['v_master_mode_set_scm', false]]
  .map(([action_name, holdable]) => ({ action_name, category: 'x', holdable }));

/** press(id, ms) über REST -> { status, error }. Wartet, bis die Aktionsliste des Testspiels da ist. */
const withDeck = (fn, opts) => withDeckApp(async (t) => {
  const { preset } = await t.create('Deck', DECK);
  const press = async (id, ms) => {
    const { status, body } = await t.api('POST', `/press/${encodeURIComponent(id)}?preset=${preset}${ms === undefined ? '' : `&ms=${ms}`}`);
    return { status, error: body.error };
  };
  if (opts?.driver !== 'keys') await until(async () => (await t.api('GET', `/layout?preset=${preset}`)).body.available.scan === true, 'Aktionsliste');
  await fn({ ...t, preset, press });
}, { game: { actions: ACTIONS }, ...opts });

test('game-action: ms wird hold_ms, begrenzt; ohne ms kurz; nicht haltbare Aktion wird einmal getippt', () => withDeck(async ({ game, keys, press }) => {
  for (const ms of [700, 1, 99999, undefined]) assert.equal((await press('scan', ms)).status, 200);
  const a = 'v_scanning_trigger_scan';
  assert.deepEqual(game.triggers, [{ action_name: a, hold_ms: 700 }, { action_name: a, hold_ms: 50 }, { action_name: a, hold_ms: 10000 }, { action_name: a }]);
  game.triggers.length = 0;
  assert.equal((await press('starr', 700)).status, 200);
  assert.deepEqual(game.triggers, [{ action_name: 'v_lights' }]);
  assert.deepEqual(keys.log, [], 'nie ersatzweise eine Taste');
}));

test('Treiber „Tasten“: nur die Taste, so lange wie gemeldet; ohne Taste Meldung', () => withDeck(async ({ game, keys, press }) => {
  const t0 = performance.now();
  assert.equal((await press('scan', 200)).status, 200);
  assert.ok(performance.now() - t0 >= 190, 'zu kurz gehalten');
  assert.deepEqual(keys.log, ['down f', 'up f']);
  assert.match((await press('starr', 200)).error, /keine Taste hinterlegt/);
  assert.equal(keys.log.length, 2);
  assert.equal(game.calls.length, 0);
}, { driver: 'keys' }));

test('ms an jeder anderen Kachel und ungültiges ms: abgelehnt, nichts gesendet', () => withDeck(async ({ game, keys, press, connect, preset, api }) => {
  for (const id of ['ping', 'gear', 'taste', 'leer', 'master', 'master:nav']) {
    const r = await press(id, 500);
    assert.deepEqual([r.status, /keine frei wählbare Haltezeit/.test(r.error)], [400, true], id);
  }
  for (const ms of ['-5', 'abc', '1e3', '']) assert.equal((await press('scan', ms)).status, 400, ms);
  assert.equal((await api('POST', '/press/landing-gear?ms=500')).status, 400, 'auch im Standard');
  const ws = await connect();
  const bad = [null, '500', {}, [], true];
  for (const ms of bad) ws.send('press', { id: 'scan', preset, ms });
  ws.send('press', { id: 'gear', preset, ms: 500 });
  await until(() => ws.of('error').length === bad.length + 1);
  assert.deepEqual(ws.of('error')[0], { preset, id: 'scan', message: 'ms muss eine Zahl sein' });
  assert.deepEqual([game.triggers, keys.log, ws.of('pressed')], [[], [], []]);

  ws.send('press', { id: 'scan', preset, ms: 333.4 });
  await until(() => ws.of('pressed').length === 1);
  assert.deepEqual(game.triggers, [{ action_name: 'v_scanning_trigger_scan', hold_ms: 333 }]);
  assert.deepEqual(ws.of('charge'), [{ preset, id: 'scan', ms: 333 }]);
}));

test('Kachel mit Aktion -> Spiel, ohne -> Taste; MASTR je nach ID; feste Haltezeit bleibt', () => withDeck(async ({ game, keys, press }) => {
  for (const id of ['gear', 'master', 'master:nav', 'ping', 'taste']) assert.equal((await press(id)).status, 200, id);
  assert.deepEqual(game.triggers, [
    { action_name: 'v_toggle_landing_system' }, { action_name: 'v_master_mode_set_nav' }, { action_name: 'v_master_mode_set_scm' }, { action_name: 'v_invoke_ping', hold_ms: 60 },
  ]);
  assert.deepEqual(keys.log, ['down lalt+n', 'up lalt+n']);
}));

for (const driver of ['game-action', 'keys']) {
  test(`Gesperrte Kachel, Anzeigen und leere Kachel (${driver}): abgelehnt, nichts gesendet`, () => withDeck(async ({ game, keys, press, connect, preset }) => {
    const locked = await press('eject');
    assert.deepEqual([locked.status, locked.error], [409, '„EJECT“ ist gesperrt: Das Tool löst diese Aktion nie aus.']);
    assert.equal((await press('eject', 500)).status, 409);
    for (const id of ['hit', 'hull', 'hull:nav', 'constructor']) assert.equal((await press(id)).status, 404, id);
    assert.equal((await press('leer')).status, 409);
    const ws = await connect();
    ws.send('press', { id: 'eject', preset });
    await until(() => ws.of('error').length === 1);
    assert.deepEqual([ws.of('error')[0].id, ws.of('pressed')], ['eject', []]);
    assert.deepEqual([game.triggers, keys.log], [[], []]);
  }, { driver }));
}
