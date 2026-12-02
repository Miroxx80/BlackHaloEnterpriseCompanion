import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseFieldmap, normalize, diff, DEFAULT_THRESHOLDS } from '../dist/modules/controls/telemetry/model.js';
import { createThrottle } from '../dist/modules/controls/telemetry/throttle.js';

const mapFile = fileURLToPath(new URL('../dist/modules/controls/data/fieldmap.json', import.meta.url));
const map = parseFieldmap(JSON.parse(readFileSync(mapFile, 'utf8')));

const raw = { vehicle: { state: { class_name: 'AEGS_Gladius', manufacturer: 'Aegis Dynamics',
  flight: { state: { gear: 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED' }, instruments: { speed: 212.4, quantum_fuel: 0.8 } },
  master_mode: { mode: 'VEHICLE_MASTER_MODE_NAVIGATION', spooled: true },
  annunciators: { pwr: 'ANNUNCIATOR_STATE_NOMINAL', qdrv: 'ANNUNCIATOR_STATE_MAJOR_FLASHING', hit: 'ANNUNCIATOR_STATE_MINOR_ON' } } } };

test('normalize: Rohpfade, Enums, Warnungen', () => {
  const s = normalize(raw, map);
  assert.equal(s['vehicle.className'], 'AEGS_Gladius');
  assert.equal(s['vehicle.gear'], 'deployed');
  assert.equal(s['vehicle.speed'], 212.4);
  assert.equal(s['vehicle.masterMode'], 'nav');
  assert.equal(s['vehicle.spooled'], true);
  assert.deepEqual(s['vehicle.warnings'], [{ name: 'QDRV', level: 'major', flashing: true }, { name: 'HIT', level: 'minor', flashing: false }]);
});
test('normalize: proto3 implicit nur bei vorhandenem Elternobjekt', () => {
  const s = normalize(raw, map);
  assert.equal(s['vehicle.lights'], false);
  assert.equal(s['vehicle.landed'], false);
  assert.equal('vehicle.vtol' in s, false);
  assert.equal('vehicle.hydrogenFuel' in s, false);
  assert.equal('vehicle.health' in s, false);
  assert.deepEqual(normalize({ actor: { state: { locomotion: 'ACTOR_LOCOMOTION_STATE_ON_FOOT' } } }, map), { 'actor.locomotion': 'onFoot' });
});
test('normalize: falsche Typen, unbekannte Enums, Müll -> unbekannt, kein Absturz', () => {
  const s = normalize({ vehicle: { state: { class_name: 42, flight: { state: { gear: 'GIBTS_NICHT' }, instruments: { speed: 'schnell' } } } } }, map);
  assert.equal('vehicle.className' in s, false);
  assert.equal('vehicle.gear' in s, false);
  assert.equal('vehicle.speed' in s, false);
  for (const bad of [null, undefined, 7, 'x', [], { vehicle: [] }]) assert.deepEqual(normalize(bad, map), {});
  assert.equal(normalize({ vehicle: { state: { flight: { instruments: { speed: NaN } } } } }, map)['vehicle.speed'], undefined);
});
test('normalize: Enum als Zahl und camelCase-Alternativpfad', () => {
  const s = normalize({ vehicle: { state: { className: 'X', flight: { state: { gear: 1 } } } } }, map);
  assert.equal(s['vehicle.className'], 'X');
  assert.equal(s['vehicle.gear'], 'retracted');
});
test('parseFieldmap: unbekannte Normfelder und kaputte Einträge fallen weg', () => {
  const warns = [];
  const m = parseFieldmap({ version: 1, fields: { 'vehicle.gears': { type: 'bool', paths: ['a'] }, 'vehicle.speed': { type: 'number', paths: [] },
    'vehicle.gear': { type: 'enum', paths: ['a.b'], values: { X: 'kaputt' } }, 'vehicle.lights': { type: 'bool', paths: ['v.l'] } } }, (w) => warns.push(w));
  assert.deepEqual(Object.keys(m), ['vehicle.lights']);
  assert.equal(warns.length, 3);
  assert.deepEqual(parseFieldmap('kaputt', () => {}), {});
});
test('diff: Schwellwerte, entfernte Felder, Warnungen tief verglichen', () => {
  const a = { 'vehicle.speed': 100, 'vehicle.gear': 'deployed', 'vehicle.warnings': [] };
  assert.deepEqual(diff(a, { ...a, 'vehicle.speed': 100.3 }, DEFAULT_THRESHOLDS), { changed: {}, removed: [] });
  assert.deepEqual(diff(a, { ...a, 'vehicle.speed': 101 }, DEFAULT_THRESHOLDS).changed, { 'vehicle.speed': 101 });
  assert.deepEqual(diff(a, { 'vehicle.speed': 100 }).removed.sort(), ['vehicle.gear', 'vehicle.warnings']);
  assert.deepEqual(diff(a, { ...a, 'vehicle.warnings': [] }).changed, {});
});
test('Drossel: erst full, dann Deltas gegen die Client-Basis, full alle 5 s, reset', () => {
  const t = createThrottle({ fullEveryMs: 5000, thresholds: DEFAULT_THRESHOLDS });
  t.update({ 'vehicle.speed': 100 });
  assert.equal(t.tick(0).kind, 'full');
  t.update({ 'vehicle.speed': 100.3 }); assert.equal(t.tick(200), null);
  t.update({ 'vehicle.speed': 100.6 }); assert.deepEqual(t.tick(400), { kind: 'delta', changed: { 'vehicle.speed': 100.6 }, removed: [] });
  assert.equal(t.tick(600), null);
  assert.equal(t.tick(5000).kind, 'full');
  t.reset(); assert.equal(t.tick(5100).kind, 'full');
});
