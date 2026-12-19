import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseFieldmap, normalize } from '../dist/modules/controls/telemetry/model.js';
import { backoffMs, createStatusTracker, IDLE_REASON, STALE_REASON } from '../dist/modules/controls/telemetry/source.js';
import { mockFrame } from './helpers/mockFlight.mjs';

const mapFile = fileURLToPath(new URL('../dist/modules/controls/data/fieldmap.json', import.meta.url));
const map = parseFieldmap(JSON.parse(readFileSync(mapFile, 'utf8')));

test('backoffMs: 1, 2, 4, 8, 16, dann 30 s', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9].map(backoffMs), [1000, 2000, 4000, 8000, 16000, 30000, 30000]);
});
test('Status: searching -> connected -> idle nach 2 s -> connected bei Frame -> searching', () => {
  const st = createStatusTracker();
  assert.equal(st.source({ status: 'searching', reason: 'weg' }, 0), true);
  assert.equal(st.source({ status: 'searching', reason: 'weg' }, 10), false);
  st.source({ status: 'connected' }, 100);
  st.frame(100);
  assert.equal(st.check(2000), false);
  assert.equal(st.check(2101), true);
  assert.deepEqual(st.current(), { status: 'idle', reason: IDLE_REASON, lastFrameAt: 100 });
  assert.equal(st.frame(2200), true);
  assert.equal(st.current().status, 'connected');
  assert.equal(st.current().reason, undefined);
  st.source({ status: 'searching', reason: 'Spiel beendet' }, 2300);
  assert.equal(st.current().lastFrameAt, null);
});
test('Status: connected ohne je einen Frame -> idle nach 2 s', () => {
  const st = createStatusTracker();
  st.source({ status: 'connected' }, 0);
  assert.equal(st.check(2001), true);
  assert.equal(st.current().status, 'idle');
});
test('Testflug: Ablauf über die Fieldmap', () => {
  const n = (t) => normalize(mockFrame(t), map);
  assert.deepEqual(n(1), { 'actor.locomotion': 'onFoot' });
  assert.equal(n(5)['vehicle.gear'], 'deployed');
  assert.equal(n(5)['vehicle.lights'], false);
  assert.equal(n(5)['vehicle.landed'], true);
  assert.equal(n(11)['vehicle.gear'], 'retracting');
  assert.equal(n(20)['vehicle.gear'], 'retracted');
  assert.ok(n(20)['vehicle.speed'] > 100);
  assert.equal(n(20)['vehicle.lights'], true);
  assert.equal(n(33)['vehicle.masterMode'], 'nav');
  assert.equal(n(33)['vehicle.spooled'], true);
  assert.ok(n(40)['vehicle.quantumFuel'] < n(5)['vehicle.quantumFuel']);
  assert.equal(n(53)['vehicle.gear'], 'deploying');
  assert.equal(n(58)['vehicle.landed'], true);
  assert.deepEqual(mockFrame(20), mockFrame(80));
  assert.equal(mockFrame(5).vehicle.state.lights_enabled, undefined);
});

test('Status eingefroren: dieselbe Bildnummer 5 s im Spiel -> stale, neue Nummer hebt sofort auf', () => {
  const st = createStatusTracker();
  st.source({ status: 'connected' }, 0);
  const play = (sequence) => ({ sequence, inPlay: true });
  st.frame(0, play(1));
  for (let t = 50; t < 5000; t += 50) assert.equal(st.frame(t, play(1)), false, `t=${t}`);
  assert.equal(st.current().status, 'connected');
  assert.equal(st.frame(5000, play(1)), true);
  assert.deepEqual(st.current(), { status: 'stale', reason: STALE_REASON, lastFrameAt: 5000 });
  assert.equal(st.frame(5050, play(1)), false, 'bleibt stale ohne neuen Wechsel');
  assert.equal(st.frame(5100, play(2)), true);
  assert.equal(st.current().status, 'connected');
  assert.equal(st.current().reason, undefined);
  // Uhr läuft ab der letzten Änderung
  assert.equal(st.frame(10099, play(2)), false);
  assert.equal(st.check(10100), true, 'auch über check (Timer)');
  assert.equal(st.current().status, 'stale');
});
test('Status eingefroren: im Menü, beim Laden oder ohne Bildnummer nie', () => {
  for (const mark of [{ sequence: 1, inPlay: false }, { inPlay: true }, undefined]) {
    const st = createStatusTracker();
    st.source({ status: 'connected' }, 0);
    for (let t = 0; t <= 20000; t += 100) st.frame(t, mark);
    assert.equal(st.check(20000), false);
    assert.equal(st.current().status, 'connected', JSON.stringify(mark));
  }
  // Menü auf: Uhr startet danach neu
  const st = createStatusTracker();
  st.source({ status: 'connected' }, 0);
  st.frame(0, { sequence: 7, inPlay: true });
  st.frame(4000, { sequence: 7, inPlay: false });
  st.frame(4100, { sequence: 7, inPlay: true });
  assert.equal(st.frame(9000, { sequence: 7, inPlay: true }), false);
  assert.equal(st.frame(9100, { sequence: 7, inPlay: true }), true);
});
test('Status eingefroren: idle hat Vorrang, danach beginnt die Uhr neu', () => {
  const st = createStatusTracker();
  st.source({ status: 'connected' }, 0);
  st.frame(0, { sequence: 1, inPlay: true });
  st.frame(5000, { sequence: 1, inPlay: true });
  assert.equal(st.current().status, 'stale');
  assert.equal(st.check(7001), true);
  assert.equal(st.current().status, 'idle');
  assert.equal(st.frame(8000, { sequence: 1, inPlay: true }), true);
  assert.equal(st.current().status, 'connected', 'nach idle zählt die Uhr neu');
  assert.equal(st.source({ status: 'connected' }, 8100), false);
});
