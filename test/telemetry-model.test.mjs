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
test('normalize: Lampenzahlen laut offizieller Proto (1 NOMINAL, 2 OFF, 3–6 Warnungen)', () => {
  const s = normalize({ vehicle: { state: { annunciators: { pwr: 1, wpn: 2, thr: 3, shld: 4, cool: 5, qdrv: 6, radr: 0, prox: 7 } } } }, map);
  assert.deepEqual(s['vehicle.warnings'], [
    { name: 'COOL', level: 'major', flashing: true }, { name: 'QDRV', level: 'major', flashing: false },
    { name: 'THR', level: 'minor', flashing: true }, { name: 'SHLD', level: 'minor', flashing: false },
  ]);
  const t = normalize({ vehicle: { state: { annunciators: { thr: 'ANNUNCIATOR_STATE_MINOR_FLASHING', shld: 'ANNUNCIATOR_STATE_MINOR_ON',
    cool: 'ANNUNCIATOR_STATE_MAJOR_FLASHING', qdrv: 'ANNUNCIATOR_STATE_MAJOR_ON', pwr: 'ANNUNCIATOR_STATE_OFF' } } } }, map);
  assert.deepEqual(t['vehicle.warnings'], s['vehicle.warnings']);
});
test('fieldmap: lädt vollständig, Pfade ohne Dubletten, Herkunft offizielle Proto', () => {
  const rawMap = JSON.parse(readFileSync(mapFile, 'utf8'));
  const warns = [];
  const m = parseFieldmap(rawMap, (w) => warns.push(w));
  assert.deepEqual(warns, []);
  assert.equal(Object.keys(m).length, Object.keys(rawMap.fields).length);
  for (const [k, spec] of Object.entries(m)) assert.equal(new Set(spec.paths).size, spec.paths.length, k);
  assert.match(rawMap.note, /offizielle Proto.*SDK 0\.2\.0.*SC 5\.0\.0/);
});
test('normalize: proto3 implicit nur bei vorhandenem Elternobjekt', () => {
  const s = normalize(raw, map);
  assert.equal(s['vehicle.lights'], false);
  assert.equal(s['vehicle.landed'], false);
  assert.equal('vehicle.vtol' in s, false);
  assert.equal(s['vehicle.hydrogenFuel'], 0);
  assert.equal('vehicle.altitude' in s, false);
  assert.equal('vehicle.shields' in s, false, 'Schiff ohne Schilde');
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

// ---- Spielzustand, IFCS (availability), Strom, Quantum, Rolle, Betriebsmodus, Gimbal ----
const avail = (enabled, active) => {
  const a = {};
  if (enabled) a.enabled = true;
  if (active) a.active = true;
  return a; // proto3 ohne Standardwerte: false fehlt
};

test('normalize: Spielzustand, Menü und Bildnummer', () => {
  const s = normalize({ header: { sequence: 4711 }, game: { state: 'GAME_STATE_IN_GAME', menu_open: true } }, map);
  assert.equal(s['frame.sequence'], 4711);
  assert.equal(s['game.state'], 'inGame');
  assert.equal(s['game.menuOpen'], true);
  assert.equal(normalize({ game: { state: 'GAME_STATE_FRONT_END' } }, map)['game.menuOpen'], false, 'menu_open fehlt = false');
  assert.equal(normalize({ game: { state: 2 } }, map)['game.state'], 'loading');
  assert.equal('game.state' in normalize({ game: { state: 'GAME_STATE_UNSPECIFIED' } }, map), false);
});

test('normalize: availability an/aus/nicht vorhanden, entkoppelt invertiert, fehlend = unbekannt', () => {
  const settings = {
    ifcs_coupled: avail(true, false), ifcs_esp: avail(true, true), ifcs_g_safe: avail(false, false), ifcs_gravity_compensation: avail(false, true),
    ifcs_cruise_mode: avail(true, false), ifcs_speed_limiter: avail(true, true), ifcs_proximity_assist: avail(true, false),
    ifcs_stability: avail(true, true), ifcs_core: avail(true, true),
  };
  const s = normalize({ vehicle: { state: { flight: { settings } } } }, map);
  assert.equal(s['vehicle.ifcs.decoupled'], 'on', 'coupled inaktiv = entkoppelt an');
  assert.equal(s['vehicle.ifcs.esp'], 'on');
  assert.equal(s['vehicle.ifcs.gSafe'], 'unavailable');
  assert.equal(s['vehicle.ifcs.gravityComp'], 'unavailable', 'enabled=false gilt auch bei active');
  assert.equal(s['vehicle.ifcs.cruise'], 'off');
  assert.equal(s['vehicle.ifcs.speedLimiter'], 'on');
  assert.equal(s['vehicle.ifcs.proximityAssist'], 'off');
  assert.equal(s['vehicle.ifcs.stability'], 'on');
  assert.equal(s['vehicle.ifcs.core'], 'on');
  const coupled = normalize({ vehicle: { state: { flight: { settings: { ifcs_coupled: avail(true, true) } } } } }, map);
  assert.equal(coupled['vehicle.ifcs.decoupled'], 'off');
  assert.equal('vehicle.ifcs.esp' in coupled, false, 'Nachricht fehlt: unbekannt, nicht "nicht vorhanden"');
  assert.equal(normalize({ vehicle: { state: { flight: { settings: { ifcs_coupled: {} } } } } }, map)['vehicle.ifcs.decoupled'], 'unavailable');
  assert.equal('vehicle.ifcs.decoupled' in normalize({ vehicle: { state: { flight: { settings: { ifcs_coupled: true } } } } }, map), false);
});

test('normalize: Strom je Gruppe, Quantum, Rolle, Betriebsmodus, Gimbal', () => {
  const s = normalize({
    vehicle: { state: { power: { powerplants: true, engines: true, shield_generators: true }, quantum_travel: { state: 'QUANTUM_TRAVEL_STATE_ALIGNING' } } },
    actor: { state: { crew_role: 'ACTOR_CREW_ROLE_GUNNER', operator_mode: 'ACTOR_OPERATOR_MODE_SALVAGE' } },
    weapons: { settings: { gimbals_locked: true } },
  }, map);
  assert.equal(s['vehicle.power'], true);
  assert.equal(s['vehicle.power.engines'], true);
  assert.equal(s['vehicle.power.weapons'], false, 'fehlt im vorhandenen power = false');
  assert.equal(s['vehicle.power.shields'], true);
  assert.equal(s['vehicle.power.lifeSupport'], false);
  assert.equal(s['vehicle.quantum'], 'aligning');
  assert.equal(s['actor.crewRole'], 'gunner');
  assert.equal(s['actor.operatorMode'], 'salvage');
  assert.equal(s['weapons.gimbalsLocked'], true);
  const n = normalize({ actor: { state: { operator_mode: 11, crew_role: 1 } }, weapons: { settings: {} } }, map);
  assert.equal(n['actor.operatorMode'], 'salvage');
  assert.equal(n['actor.crewRole'], 'pilot');
  assert.equal(n['weapons.gimbalsLocked'], false);
  assert.equal('vehicle.power.engines' in normalize({ vehicle: { state: {} } }, map), false, 'ohne power unbekannt');
});

test('normalize: echtes Bild über die mitgelieferte Proto (gleiche Lade-Optionen wie das Produkt)', async () => {
  const protoLoader = await import('@grpc/proto-loader');
  const protoDir = fileURLToPath(new URL('../src/modules/controls/data/proto', import.meta.url));
  const def = protoLoader.loadSync(['sc/game/telemetry/v1/api.proto'], {
    keepCase: true, enums: String, longs: Number, defaults: false, oneofs: false, includeDirs: [protoDir],
  });
  const stream = def['sc.game.telemetry.v1.GameTelemetryService'].TelemetryStream;
  const roundTrip = (frame) => stream.responseDeserialize(stream.responseSerialize(frame));
  // proto3 lässt 0 weg: leerer Tank und leere Schilde sind 0 %, eine nicht gesetzte Höhe und ein Schiff ohne Schilde unbekannt
  const fields = (state) => {
    const st = normalize(roundTrip(state === undefined ? { header: { sequence: 1 } } : { vehicle: { state } }), map);
    return ['vehicle.hydrogenFuel', 'vehicle.shields', 'vehicle.altitude'].map((f) => st[f]);
  };
  const flight = (instruments) => ({ flight: { instruments } });
  assert.deepEqual(fields({ ...flight({ hydrogen_fuel: 0 }), shields: { level: 0 } }), [0, 0, undefined]);
  assert.deepEqual(fields({ ...flight({ hydrogen_fuel: 0.5, altitude: 0 }), shields: { level: 0.25 } }), [0.5, 0.25, 0]);
  assert.deepEqual(fields(flight({ speed: 3, altitude: 120 })), [0, undefined, 120]);
  assert.deepEqual(fields({ class_name: 'X' }), [undefined, undefined, undefined], 'ohne Instrumente');
  assert.deepEqual(fields(undefined), [undefined, undefined, undefined], 'ohne Fahrzeug');
  const decoded = roundTrip({
    header: { sequence: 99 },
    game: { state: 'GAME_STATE_IN_GAME', menu_open: false },
    vehicle: { state: {
      flight: { settings: { ifcs_coupled: { enabled: true, active: false }, ifcs_esp: { enabled: false, active: false }, ifcs_g_safe: { enabled: true, active: true } } },
      power: { powerplants: true, engines: false, weapons: true },
      quantum_travel: { state: 'QUANTUM_TRAVEL_STATE_TRAVELING' },
    } },
    actor: { state: { crew_role: 'ACTOR_CREW_ROLE_PILOT', operator_mode: 'ACTOR_OPERATOR_MODE_MINING' } },
    weapons: { settings: { gimbals_locked: false } },
  });
  const s = normalize(decoded, map);
  assert.equal(s['frame.sequence'], 99);
  assert.equal(s['game.state'], 'inGame');
  assert.equal(s['game.menuOpen'], false);
  assert.equal(s['vehicle.ifcs.decoupled'], 'on');
  assert.equal(s['vehicle.ifcs.esp'], 'unavailable');
  assert.equal(s['vehicle.ifcs.gSafe'], 'on');
  assert.equal(s['vehicle.power.engines'], false);
  assert.equal(s['vehicle.power.weapons'], true);
  assert.equal(s['vehicle.quantum'], 'traveling');
  assert.equal(s['actor.crewRole'], 'pilot');
  assert.equal(s['actor.operatorMode'], 'mining');
  assert.equal(s['weapons.gimbalsLocked'], false);
});

test('parseFieldmap: availability und invert', () => {
  const warns = [];
  const m = parseFieldmap({ fields: {
    'vehicle.ifcs.esp': { type: 'availability', paths: ['a.b'] },
    'vehicle.ifcs.decoupled': { type: 'availability', paths: ['a.c'], invert: true },
    'vehicle.ifcs.core': { type: 'availability', paths: ['a.d'], invert: 'ja' },
    'vehicle.lights': { type: 'bool', paths: ['a.e'], invert: true },
  } }, (w) => warns.push(w));
  assert.deepEqual(Object.keys(m).sort(), ['vehicle.ifcs.decoupled', 'vehicle.ifcs.esp']);
  assert.equal(m['vehicle.ifcs.decoupled'].invert, true);
  assert.equal(m['vehicle.ifcs.esp'].invert, undefined);
  assert.equal(warns.length, 2);
});

test('parseFieldmap: gauge, allTrue und contract werden geprüft, actor.dead ist nie einstellbar', () => {
  const warns = [];
  const m = parseFieldmap({ fields: {
    'actor.health': { type: 'gauge', paths: ['a.h'], scale: 'ratio' },
    'actor.bodyTemp': { type: 'gauge', paths: ['a.t'] },
    'actor.oxygen': { type: 'gauge', paths: ['a.o'], scale: 'prozent' },
    'actor.heartRate': { type: 'number', paths: ['a.r'], scale: 'ratio' },
    'vehicle.powerAll': { type: 'allTrue', paths: ['a.p'] },
    'actor.contract': { type: 'string', paths: ['a.c'] },
    'vehicle.quantumDestination': { type: 'contract', paths: ['a.c'] },
    'actor.location': { type: 'string', paths: ['a.l'] },
    'vehicle.name': { type: 'location', paths: ['a.l'] },
    'actor.dead': { type: 'bool', paths: ['a.d'] },
  } }, (w) => warns.push(w));
  assert.deepEqual(Object.keys(m).sort(), ['actor.bodyTemp', 'actor.health']);
  assert.equal(warns.length, 8);
  const s = normalize({ a: { h: { current: 150, max: 100 }, t: { current: 36.5, max: 100 } } }, m);
  assert.deepEqual(s, { 'actor.health': 1, 'actor.bodyTemp': 36.5, 'actor.dead': false });
});
