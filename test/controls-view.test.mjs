import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyMessage, buttonState, stateLabel, instrumentRows, statusLine, isLive } from '../dist/modules/controls/ui/telemetryView.js';

const live = { source: 'grpc', status: 'connected', state: { 'vehicle.gear': 'deployed', 'vehicle.lights': false, 'vehicle.masterMode': 'nav', 'vehicle.spooled': true, 'vehicle.speed': 212.4, 'vehicle.quantumFuel': 0.8 }, hz: 20, seq: 1, ageMs: 10 };

test('Knopf-Zustand: Texte, unbekannt, source off -> nichts', () => {
  assert.deepEqual(buttonState({ state: 'vehicle.gear' }, live), { text: 'AUSGEFAHREN', tone: 'on' });
  assert.deepEqual(buttonState({ state: 'vehicle.lights' }, live), { text: 'AUS', tone: 'off' });
  assert.deepEqual(buttonState({ state: 'vehicle.masterMode' }, live), { text: 'QT BEREIT', tone: 'on' });
  assert.deepEqual(buttonState({ state: 'vehicle.doors' }, live), { text: 'unbekannt', tone: 'unknown' });
  assert.deepEqual(buttonState({ state: 'vehicle.gear' }, { ...live, status: 'idle' }), { text: 'unbekannt', tone: 'unknown' });
  assert.equal(buttonState({ state: 'vehicle.gear' }, { ...live, source: 'off', status: 'off' }), null);
  assert.equal(buttonState({}, live), null);
  assert.equal(buttonState({ state: 'vehicle.gear' }, null), null);
  assert.equal(stateLabel('vehicle.gear', 'deploying'), 'FÄHRT AUS');
});

test('applyMessage: full ersetzt, delta mischt und entfernt', () => {
  const s = applyMessage(null, { kind: 'full', ...live });
  const d = applyMessage(s, { kind: 'delta', seq: 2, changed: { 'vehicle.speed': 5 }, removed: ['vehicle.lights'], ageMs: 3 });
  assert.equal(d.state['vehicle.speed'], 5);
  assert.equal('vehicle.lights' in d.state, false);
  assert.equal(d.seq, 2);
  assert.equal(s.state['vehicle.speed'], 212.4);
  assert.equal(applyMessage(null, { kind: 'delta', seq: 1, changed: {}, removed: [], ageMs: 0 }), null);
});

test('Instrumente: Formate, fehlend, ausgegraut nur nach Server-Status', () => {
  const rows = Object.fromEntries(instrumentRows(live).map((r) => [r.id, r]));
  assert.equal(rows.speed.value, '212 m/s');
  assert.equal(rows.quantumFuel.value, '80 %');
  assert.equal(rows.hydrogenFuel.value, '–');
  assert.equal(rows.hydrogenFuel.tone, 'unknown');
  assert.equal(rows.speed.stale, false);
  assert.ok(instrumentRows({ ...live, status: 'idle' }).every((r) => r.stale));
  const full = Object.fromEntries(instrumentRows({ ...live, state: { 'vehicle.verticalSpeed': 5, 'vehicle.radarAltitude': 1234, 'vehicle.warnings': [{ name: 'QDRV' }, { name: 'HIT' }], 'vehicle.manufacturer': 'Aegis', 'vehicle.name': 'Avenger' } }).map((r) => [r.id, r]));
  assert.equal(full.verticalSpeed.value, '+5,0 m/s');
  assert.equal(full.radarAltitude.value, '1.234 m');
  assert.equal(full.warnings.value, 'QDRV, HIT');
  assert.equal(full.ship.value, 'Aegis Avenger');
  assert.equal(rows.mode.value, 'QT BEREIT');
  assert.equal(isLive(live), true);
});

test('Statuszeile', () => {
  assert.deepEqual(statusLine(live), { text: 'Telemetrie verbunden · 20 Hz', tone: 'ok' });
  assert.deepEqual(statusLine({ ...live, status: 'error', reason: 'Keine Schema-Datei gefunden: x' }), { text: 'Telemetrie-Fehler: Keine Schema-Datei gefunden: x', tone: 'bad' });
  assert.deepEqual(statusLine({ ...live, status: 'idle', reason: 'Kein Signal' }), { text: 'Telemetrie: Kein Signal', tone: 'warn' });
  assert.deepEqual(statusLine({ ...live, status: 'searching', reason: 'Spiel nicht gefunden' }), { text: 'Telemetrie sucht: Spiel nicht gefunden', tone: 'warn' });
  assert.deepEqual(statusLine(null), { text: 'Telemetrie aus', tone: 'off' });
});
