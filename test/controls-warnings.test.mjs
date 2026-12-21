// Warnlampen: Normfeld vehicle.annunciators, Panel "warnings" und reine Darstellungslogik.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFieldmap, normalize, diff, ANNUNCIATOR_LAMPS } from '../dist/modules/controls/telemetry/model.js';
import { parseLayout, layoutToJson, LIMITS } from '../dist/modules/controls/layout.js';
import * as geometry from '../dist/modules/controls/ui/geometry.js';
import { warningLamps, WARNING_LAMPS } from '../dist/modules/controls/ui/telemetryView.js';
import { createGameClient } from '../dist/modules/controls/game/client.js';
import { createGrpcSource } from '../dist/modules/controls/telemetry/grpc.js';
import { startFakeGame, BUNDLED_PROTO } from './helpers/fakeGame.mjs';

const mapFile = fileURLToPath(new URL('../dist/modules/controls/data/fieldmap.json', import.meta.url));
const map = parseFieldmap(JSON.parse(readFileSync(mapFile, 'utf8')));
const withLamps = (annunciators) => ({ vehicle: { state: { annunciators } } });
const lampsOf = (annunciators) => normalize(withLamps(annunciators), map)['vehicle.annunciators'];

/** Feldnamen von VehicleAnnunciator in der Reihenfolge der offiziellen Proto. */
function protoLamps() {
  const proto = readFileSync(join(BUNDLED_PROTO, 'sc', 'game', 'telemetry', 'v1', 'types.proto'), 'utf8');
  const body = /message VehicleAnnunciator \{([\s\S]*?)\n\}/.exec(proto)[1];
  return [...body.matchAll(/^\s*AnnunciatorState (\w+) = \d+;/gm)].map((m) => m[1]);
}

const STATES = [
  [1, 'ANNUNCIATOR_STATE_NOMINAL', 'nominal'],
  [2, 'ANNUNCIATOR_STATE_OFF', 'off'],
  [3, 'ANNUNCIATOR_STATE_MINOR_FLASHING', 'minorFlashing'],
  [4, 'ANNUNCIATOR_STATE_MINOR_ON', 'minorOn'],
  [5, 'ANNUNCIATOR_STATE_MAJOR_FLASHING', 'majorFlashing'],
  [6, 'ANNUNCIATOR_STATE_MAJOR_ON', 'majorOn'],
];

// ---- Modell ----
test('Lampenliste: genau die Felder der Proto, in deren Reihenfolge, auch in der Oberfläche', () => {
  assert.deepEqual([...ANNUNCIATOR_LAMPS], protoLamps());
  assert.deepEqual([...ANNUNCIATOR_LAMPS], ['pwr', 'wpn', 'thr', 'shld', 'cool', 'qdrv', 'radr', 'prox', 'hit', 'misl']);
  assert.deepEqual(WARNING_LAMPS.map(([id]) => id), [...ANNUNCIATOR_LAMPS]);
  assert.deepEqual(WARNING_LAMPS.map(([, label]) => label), ANNUNCIATOR_LAMPS.map((l) => l.toUpperCase()));
});

test('vehicle.annunciators: alle 6 Zustände je Lampe, als Zahl und als Enum-Name', () => {
  for (const lamp of ANNUNCIATOR_LAMPS) {
    for (const [n, name, want] of STATES) {
      assert.deepEqual(lampsOf({ [lamp]: n }), { [lamp]: want }, `${lamp} = ${n}`);
      assert.deepEqual(lampsOf({ [lamp]: name }), { [lamp]: want }, `${lamp} = ${name}`);
    }
  }
});

test('vehicle.annunciators: alle Lampen zugleich, feste Reihenfolge, vehicle.warnings unverändert', () => {
  const s = normalize(withLamps({ misl: 6, hit: 5, prox: 4, radr: 3, qdrv: 2, cool: 1, shld: 5, thr: 1, wpn: 2, pwr: 1 }), map);
  assert.deepEqual(Object.keys(s['vehicle.annunciators']), [...ANNUNCIATOR_LAMPS]);
  assert.deepEqual(s['vehicle.annunciators'], {
    pwr: 'nominal', wpn: 'off', thr: 'nominal', shld: 'majorFlashing', cool: 'nominal',
    qdrv: 'off', radr: 'minorFlashing', prox: 'minorOn', hit: 'majorFlashing', misl: 'majorOn',
  });
  // vehicle.warnings wie bisher: nur aktive, schwere zuerst, sonst in der Reihenfolge der Daten
  assert.deepEqual(s['vehicle.warnings'], [
    { name: 'MISL', level: 'major', flashing: false }, { name: 'HIT', level: 'major', flashing: true }, { name: 'SHLD', level: 'major', flashing: true },
    { name: 'PROX', level: 'minor', flashing: false }, { name: 'RADR', level: 'minor', flashing: true },
  ]);
});

test('vehicle.annunciators: fehlend, UNSPECIFIED, unbekannt, Müll', () => {
  // Ohne Objekt kein Feld (kein Fahrzeug oder Spiel sendet keine Lampen)
  assert.equal('vehicle.annunciators' in normalize({ vehicle: { state: { class_name: 'X' } } }, map), false);
  assert.equal('vehicle.annunciators' in normalize(withLamps(null), map), false);
  assert.equal('vehicle.annunciators' in normalize(withLamps('MAJOR_ON'), map), false);
  // Leeres Objekt: alle Lampen ohne Zustand
  assert.deepEqual(lampsOf({}), {});
  // proto3 ohne Standardwerte: fehlende Lampe = kein Zustand; 0/UNSPECIFIED, Unbekanntes und fremde Lampen fallen weg
  assert.deepEqual(lampsOf({ pwr: 0, wpn: 'ANNUNCIATOR_STATE_UNSPECIFIED', thr: 7, shld: 'KAPUTT', cool: true, qdrv: null, foo: 6, hit: 'ANNUNCIATOR_STATE_MAJOR_ON' }), { hit: 'majorOn' });
  assert.deepEqual(lampsOf({ PWR: 6 }), {}, 'Feldnamen klein wie in der Proto');
});

test('Fieldmap: Typ "lamps" wird geprüft und gelesen', () => {
  assert.deepEqual(map['vehicle.annunciators'], { type: 'lamps', paths: ['vehicle.state.annunciators'] });
  const warns = [];
  const m = parseFieldmap({ fields: { 'vehicle.annunciators': { type: 'lampen', paths: ['a'] } } }, (w) => warns.push(w));
  assert.deepEqual(m, {});
  assert.equal(warns.length, 1);
});

test('diff: Lampen tief verglichen', () => {
  const a = { 'vehicle.annunciators': { pwr: 'nominal', shld: 'off' } };
  assert.deepEqual(diff(a, { 'vehicle.annunciators': { pwr: 'nominal', shld: 'off' } }), { changed: {}, removed: [] });
  assert.deepEqual(diff(a, { 'vehicle.annunciators': { pwr: 'nominal', shld: 'majorOn' } }).changed, { 'vehicle.annunciators': { pwr: 'nominal', shld: 'majorOn' } });
  assert.deepEqual(diff(a, {}).removed, ['vehicle.annunciators']);
});

test('Testspiel über gRPC: Lampen kommen als Enum-Namen an und werden normalisiert', async () => {
  const game = await startFakeGame({ frame: () => ({ vehicle: { state: { class_name: 'AEGS_Gladius', annunciators: { pwr: 'ANNUNCIATOR_STATE_NOMINAL', shld: 'ANNUNCIATOR_STATE_MAJOR_FLASHING' } } } }) });
  const client = createGameClient({ protoDir: BUNDLED_PROTO, host: '127.0.0.1', port: game.port });
  const src = createGrpcSource({ client, log: { debug() {}, info() {}, warn() {}, error() {} }, backoff: () => 30 });
  const frames = [];
  try {
    src.start((f) => frames.push(f), () => {});
    const end = Date.now() + 3000;
    while (!frames.length && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
    assert.ok(frames.length, 'kein Bild vom Testspiel');
    assert.deepEqual(normalize(frames[0], map)['vehicle.annunciators'], { pwr: 'nominal', shld: 'majorFlashing' });
  } finally {
    await src.stop();
    client.close();
    await game.close();
  }
});

// ---- Layout ----
test('Panel "warnings": erlaubt, nur mit Telemetrie sichtbar, Maße gleich auf Server und Oberfläche', () => {
  const placed = { version: 2, items: [{ type: 'panel', id: 'warnings', x: 0, y: 0, w: 900, h: 200 }, { type: 'panel', id: 'log', x: 0, y: 210, w: 300, h: 210 }] };
  const layout = parseLayout(placed);
  assert.equal(JSON.stringify(layoutToJson(layout)), JSON.stringify(placed));
  assert.deepEqual(LIMITS, geometry.LIMITS);
  assert.ok(geometry.TELEMETRY_PANELS.includes('warnings'));
  assert.ok(geometry.SIZES.warnings.h >= LIMITS.panel.minH && geometry.SIZES.warnings.h <= LIMITS.panel.maxH);
  assert.equal(geometry.SIZES.warnings.h % geometry.GRID, 0);
  assert.deepEqual(geometry.visibleItems(layout, false).map((i) => i.id), ['log']);
  assert.deepEqual(geometry.visibleItems(layout, true).map((i) => i.id), ['warnings', 'log']);
  assert.throws(() => parseLayout({ version: 2, items: [{ type: 'panel', id: 'warnings' }, { type: 'panel', id: 'warnings' }] }), /Panel-ID "warnings" kommt doppelt vor/);
  assert.throws(() => parseLayout({ version: 2, items: [{ type: 'panel', id: 'warnings', x: 0, y: 0, w: 100, h: 200 }] }), /w muss eine Zahl zwischen 200/);
});

test('Alte Layouts ohne Warnlampen bleiben gleich', () => {
  const old = { version: 2, items: [{ type: 'panel', id: 'instruments' }, { type: 'panel', id: 'ship' }, { type: 'panel', id: 'log' }] };
  assert.equal(JSON.stringify(layoutToJson(parseLayout(old))), JSON.stringify(old));
});

// ---- Darstellung ----
const snap = (lamps, status = 'connected') => ({ source: 'grpc', status, state: lamps === undefined ? {} : { 'vehicle.annunciators': lamps }, hz: 20, seq: 1, ageMs: 5 });
const byId = (list) => Object.fromEntries(list.map((l) => [l.id, l]));

test('warningLamps: Farbe, Text und Blinken je Zustand', () => {
  const v = byId(warningLamps(snap({ pwr: 'off', wpn: 'nominal', thr: 'minorOn', shld: 'minorFlashing', cool: 'majorOn', qdrv: 'majorFlashing' })));
  const pick = ({ text, tone, blink }) => ({ text, tone, blink });
  assert.deepEqual(pick(v.pwr), { text: 'AUS', tone: 'off', blink: false });
  assert.deepEqual(pick(v.wpn), { text: 'OK', tone: 'nominal', blink: false });
  assert.deepEqual(pick(v.thr), { text: 'WARNUNG', tone: 'minor', blink: false });
  assert.deepEqual(pick(v.shld), { text: 'WARNUNG', tone: 'minor', blink: true });
  assert.deepEqual(pick(v.cool), { text: 'ALARM', tone: 'major', blink: false });
  assert.deepEqual(pick(v.qdrv), { text: 'ALARM', tone: 'major', blink: true });
  // Ohne gesendeten Zustand: "–", dunkel
  for (const id of ['radr', 'prox', 'hit', 'misl']) assert.deepEqual(pick(v[id]), { text: '–', tone: 'unknown', blink: false });
  assert.deepEqual(warningLamps(snap({})).map((l) => l.label), ['PWR', 'WPN', 'THR', 'SHLD', 'COOL', 'QDRV', 'RADR', 'PROX', 'HIT', 'MISL']);
  assert.equal(v.shld.title, 'Schilde');
});

test('warningLamps: eingefroren grau mit letztem Wert, blinkt nicht', () => {
  const v = byId(warningLamps(snap({ shld: 'majorFlashing', pwr: 'nominal' }, 'stale')));
  assert.deepEqual(v.shld, { id: 'shld', label: 'SHLD', title: 'Schilde', text: 'ALARM', tone: 'stale', blink: false });
  assert.deepEqual(v.pwr, { id: 'pwr', label: 'PWR', title: 'Energie', text: 'OK', tone: 'stale', blink: false });
  assert.equal(v.hit.tone, 'unknown');
});

test('warningLamps: ohne Telemetrie oder Wert alle "–" und dunkel', () => {
  const all = { shld: 'majorFlashing', pwr: 'nominal' };
  for (const s of [null, undefined, { source: 'off', status: 'off', state: { 'vehicle.annunciators': all } }, snap(all, 'idle'), snap(all, 'searching'), snap(all, 'error'), snap(undefined),
    snap(undefined, 'stale'), snap('kaputt'), snap(['shld']), snap(null), snap({ shld: 'blau' })]) {
    const lamps = warningLamps(s);
    assert.equal(lamps.length, 10);
    for (const l of lamps) assert.deepEqual({ text: l.text, tone: l.tone, blink: l.blink }, { text: '–', tone: 'unknown', blink: false }, JSON.stringify(s));
  }
});
