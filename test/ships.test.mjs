// Schiffserkennung, Schiffsindex, Auslieferung der Umrisse und Schiffsansicht.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from './helpers/startApp.mjs';
import { loadShipIndex, parseShipIndex, resolveShip } from '../dist/modules/controls/telemetry/ships.js';
import { startFakeGame, copyProto } from './helpers/fakeGame.mjs';
import { gameFlight } from './helpers/mockFlight.mjs';

const UI_DIR = 'dist/modules/controls/ui/ships';
const INDEX_FILE = 'dist/modules/controls/data/ships/index.json';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('resolveShip: exakt, Groß/klein, Präfix, unbekannt, ohne Schiff', () => {
  const idx = loadShipIndex(INDEX_FILE, UI_DIR);
  assert.deepEqual(resolveShip({ 'vehicle.className': 'AEGS_Gladius', 'vehicle.name': 'Gladius', 'vehicle.manufacturer': 'Aegis Dynamics' }, idx),
    { key: 'AEGS_Gladius', label: 'Aegis Dynamics Gladius', size: 'small', image: '/modules/controls/ships/outlines/small.svg', known: true });
  assert.equal(resolveShip({ 'vehicle.className': 'aegs_gladius' }, idx).key, 'AEGS_Gladius');
  assert.equal(resolveShip({ 'vehicle.className': 'AEGS_Gladius_PIR' }, idx).key, 'AEGS_Gladius');
  const u = resolveShip({ 'vehicle.className': 'XNAA_SanTokYai' }, idx);
  assert.equal(u.known, false); assert.equal(u.size, null); assert.equal(u.image, '/modules/controls/ships/outlines/medium.svg');
  assert.equal(resolveShip({ 'actor.locomotion': 'onFoot' }, idx), null);
  assert.equal(resolveShip({ 'vehicle.name': 'Foo Bar' }, idx).key, 'Foo Bar');
});

test('Schiffsindex: fehlende Datei -> Umriss, unsichere Pfade abgelehnt, neue Datei ohne Codeänderung', () => {
  const ui = mkdtempSync(join(tmpdir(), 'bh-ships-')); mkdirSync(join(ui, 'outlines'));
  for (const s of ['snub', 'small', 'medium', 'large', 'capital']) writeFileSync(join(ui, 'outlines', `${s}.svg`), '<svg/>');
  const raw = { version: 1, outlines: { snub: 'outlines/snub.svg', small: 'outlines/small.svg', medium: 'outlines/medium.svg', large: 'outlines/large.svg', capital: 'outlines/capital.svg' },
    ships: { A_One: { size: 'small', image: 'a_one.png' }, B_Two: { size: 'large', image: '../../secret.png' } } };
  const warns = []; let idx = parseShipIndex(raw, ui, (w) => warns.push(w));
  assert.equal(resolveShip({ 'vehicle.className': 'A_One' }, idx).image, '/modules/controls/ships/outlines/small.svg');
  assert.equal(idx.ships.B_Two.image, null); assert.ok(warns.length >= 1);
  writeFileSync(join(ui, 'a_one.png'), 'x'); idx = parseShipIndex(raw, ui);
  assert.equal(resolveShip({ 'vehicle.className': 'A_One' }, idx).image, '/modules/controls/ships/a_one.png');
});

test('Testspiel + Schiffsansicht: snapshot.ship und Umriss-Datei werden ausgeliefert', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-ship-'));
  mkdirSync(join(dataRoot, 'core'), { recursive: true });
  writeFileSync(join(dataRoot, 'core', 'settings.json'), JSON.stringify({ version: 1, activeProfile: 'ptu', profiles: { ptu: { modules: { controls: { driver: 'keys' } } } } }));
  copyProto(dataRoot);
  const game = await startFakeGame({ frame: gameFlight });
  const app = await startApp({
    overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock', telemetry: { grpc: { port: game.port } } } } },
    dataRoot, localConfigPath: join(dataRoot, 'local.json'),
  });
  try {
    const base = `http://127.0.0.1:${app.port}`;
    let snap;
    const end = Date.now() + 8000;
    for (;;) {
      snap = await (await fetch(`${base}/api/controls/telemetry`)).json();
      if (snap.ship?.key === 'AEGS_Gladius') break;
      assert.ok(Date.now() < end, 'Schiff nicht erkannt');
      await sleep(100);
    }
    const r = await fetch(base + snap.ship.image);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /svg/);
    for (const s of ['snub', 'small', 'medium', 'large', 'capital']) {
      assert.equal((await fetch(`${base}/modules/controls/ships/outlines/${s}.svg`)).status, 200, s);
    }
  } finally { await app.stop(); await game.close(); }
});

test('shipPanel/shipFields: Hinweise, ausgegraut, nie altes Schiff', async () => {
  const { shipPanel, shipFields, applyMessage } = await import('../dist/modules/controls/ui/telemetryView.js');
  const ship = { key: 'AEGS_Gladius', label: 'Aegis Dynamics Gladius', size: 'small', image: '/x.svg', known: true };
  assert.equal(shipPanel({ source: 'off', status: 'off', state: {}, ship: null }), null);
  assert.deepEqual(shipPanel({ source: 'grpc', status: 'searching', reason: 'weg', state: {}, ship: null }), { mode: 'hint', text: 'Keine Telemetrie: weg' });
  assert.equal(shipPanel({ source: 'grpc', status: 'connected', state: { 'actor.locomotion': 'onFoot' }, ship: null }).text, 'Kein Schiff erkannt (zu Fuß oder nicht im Sitz)');
  assert.equal(shipPanel({ source: 'grpc', status: 'idle', state: {}, ship }).stale, true);
  assert.equal(shipPanel({ source: 'grpc', status: 'connected', state: {}, ship }).stale, false);
  assert.equal(shipPanel({ source: 'grpc', status: 'searching', reason: 'weg', state: {}, ship }).mode, 'hint');
  assert.equal(shipPanel({ source: 'grpc', status: 'error', reason: 'x', state: {}, ship }).mode, 'hint');
  const unk = shipPanel({ source: 'grpc', status: 'connected', state: {}, ship: { ...ship, known: false, size: null } });
  assert.equal(unk.title, 'Aegis Dynamics Gladius (nicht in der Liste)');
  assert.equal(shipPanel({ source: 'grpc', status: 'connected', state: {}, ship }).title, 'Aegis Dynamics Gladius');
  const f = Object.fromEntries(shipFields({ state: { 'vehicle.gear': 'deployed', 'vehicle.lights': false, 'vehicle.landed': true } }).map((x) => [x.id, x]));
  assert.deepEqual(f.gear, { id: 'gear', label: 'Fahrwerk', text: 'AUSGEFAHREN', tone: 'on' });
  assert.equal(f.lights.text, 'AUS'); assert.equal(f.landed.text, 'GELANDET'); assert.equal(f.doors.text, 'unbekannt');
  assert.deepEqual(shipFields({ state: {} }).map((x) => x.id), ['gear', 'lights', 'doors', 'boost', 'mode', 'landed']);
  // Delta mit ship übernimmt Schiff, ohne ship behält es
  const s0 = applyMessage(null, { kind: 'full', source: 'grpc', status: 'connected', state: {}, ship, seq: 1, ageMs: 0, hz: 1 });
  const s1 = applyMessage(s0, { kind: 'delta', seq: 2, changed: {}, removed: [], ageMs: 0 });
  assert.equal(s1.ship.key, 'AEGS_Gladius');
  assert.equal(applyMessage(s1, { kind: 'delta', seq: 3, changed: {}, removed: [], ageMs: 0, ship: null }).ship, null);
});
