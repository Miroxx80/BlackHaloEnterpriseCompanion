import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseFieldmap, normalize } from '../dist/modules/controls/telemetry/model.js';
import { backoffMs, createStatusTracker, IDLE_REASON } from '../dist/modules/controls/telemetry/source.js';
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
