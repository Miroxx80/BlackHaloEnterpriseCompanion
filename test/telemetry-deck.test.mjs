// Telemetriefelder für das Deck: Fieldmap gegen die mitgelieferte Proto, Nullwerte, Auftrag, Versand, persönliche Werte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as protoLoader from '@grpc/proto-loader';
import { createGameClient } from '../dist/modules/controls/game/client.js';
import { createGrpcSource } from '../dist/modules/controls/telemetry/grpc.js';
import { createTelemetryHub } from '../dist/modules/controls/telemetry/hub.js';
import {
  BUTTON_STATE_FIELDS, DECK_FIELDS, DEFAULT_THRESHOLDS, GAUGE_FIELDS, normalize, parseFieldmap, PERSONAL_FIELDS,
} from '../dist/modules/controls/telemetry/model.js';
import { createThrottle } from '../dist/modules/controls/telemetry/throttle.js';
import { BUNDLED_PROTO, startFakeGame } from './helpers/fakeGame.mjs';

const rawMap = JSON.parse(readFileSync('src/modules/controls/data/fieldmap.json', 'utf8'));
const map = parseFieldmap(rawMap);
const quiet = { debug() {}, info() {}, warn() {}, error() {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(10); }
  return assert.fail('until: Zeit überschritten');
}

const def = protoLoader.loadSync('sc/game/telemetry/v1/api.proto', {
  keepCase: true, enums: String, longs: Number, defaults: false, oneofs: false, includeDirs: [BUNDLED_PROTO],
});
const stream = def['sc.game.telemetry.v1.GameTelemetryService'].TelemetryStream;
/** Durch die echte Proto: Nullwerte ohne "optional" fallen weg, wie beim Spiel. */
const wire = (frame) => stream.responseDeserialize(stream.responseSerialize(frame));
const read = (frame) => normalize(wire(frame), map, { personal: true });
const has = (s, f) => Object.hasOwn(s, f);

const FULL = {
  header: { sequence: 1 },
  game: { state: 'GAME_STATE_IN_GAME', menu_open: true, debug: { fps: 87.5, server: { fps: 29.5 } } },
  turret: { light_amplification: true },
  weapons: { settings: { staggered_fire: true, precision_lines: true, use_single_pips: true, use_lag_pips: true, use_fading_pips: true, magnified_ui: true, gimbals_locked: true } },
  vehicle: { state: {
    lights_enabled: true, health: 0.5, shields: { level: 0.75, faces: [1, 0.5] },
    doors: { open_state: 'DOOR_OPEN_STATE_CLOSED', lock_state: 'DOOR_LOCK_STATE_LOCKED' },
    annunciators: { hit: 'ANNUNCIATOR_STATE_NOMINAL' },
    master_mode: { mode: 'VEHICLE_MASTER_MODE_NAVIGATION', spooled: true },
    power: { powerplants: true, engines: true, weapons: true, coolers: true, life_support: true, gravity_generators: true, sensors: true, shield_generators: true, shield_emitters: true },
    quantum_travel: {
      state: 'QUANTUM_TRAVEL_STATE_TRAVELING', spool_ratio: 1, calibration_ratio: 0.5, destination: { id: 'geheim-id', display_name: 'Hurston' },
      eta_seconds: 252, remaining_distance_m: 3.5e10,
    },
    flight: {
      state: { gear: 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED', vtol: 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED' },
      settings: {
        ...Object.fromEntries(['coupled', 'esp', 'gravity_compensation', 'g_safe', 'cruise_mode', 'speed_limiter', 'proximity_assist', 'proximity_assist_landing',
          'stability', 'core', 'wind_compensation', 'command_behaviour'].map((k) => [`ifcs_${k}`, { enabled: true, active: true }])),
        ifcs_spacebreak_enables_boost: true, ifcs_g_safe_disabled_by_boost: true,
      },
      instruments: {
        speed: 212, hydrogen_fuel: 0.5, quantum_fuel: 0.25, g_meter: { current: 1.5, max: 6 }, atmospheric_density: 0.5,
        boost: { engaged: true, output: 0.5, reserves: 0.25, critical: true },
      },
    },
  } },
  actor: {
    vitals: {
      health: { current: 50, max: 100 }, oxygen: { current: 0.5, max: 1 }, hunger: { current: 75, max: 100 }, thirst: { current: 25, max: 100 },
      body_temperature: { current: 36.5, max: 100 }, heart_rate: 60, gravity: 1, pressure: 0.5, intoxication_level: 2,
    },
    environment: { external_temperature: -62, ambient_radiation_rate: 0.5, breathable_atmosphere: true },
    state: {
      locomotion: 'ACTOR_LOCOMOTION_STATE_SEATED', crew_role: 'ACTOR_CREW_ROLE_PILOT', operator_mode: 'ACTOR_OPERATOR_MODE_FLIGHT',
      uec_balance: 987654321012, crime_stat: 3, player_name: 'GeheimerPilot', seat_name: 'geheimer-sitz',
      location: { hierarchy: [{ id: 'geheim-ort', display_name: 'Geheimort' }] },
      tracked_contract: { revision: 7, details: {
        contract_id: 'geheim-auftrag', title: 'Geheimtitel', giver_name: 'Geheimgeber', current_objective: { text: 'Geheimziel' },
        objectives_completed: 2, objectives_total: 5, ends_at_unix_ms: 1797700000000,
      } },
    },
  },
};
const NEW_VALUES = {
  'vehicle.lightAmp': true, 'vehicle.powerAll': true, 'vehicle.gForce': 1.5, 'vehicle.airDensity': 0.5,
  'vehicle.boostReserves': 0.25, 'vehicle.boostOutput': 0.5, 'vehicle.boostCritical': true,
  'vehicle.ifcs.proximityLanding': 'on', 'vehicle.ifcs.gSafeOffInBoost': true, 'vehicle.ifcs.brakeBoost': true, 'vehicle.ifcs.surfaces': 'on', 'vehicle.ifcs.windComp': 'on',
  'vehicle.quantumSpool': 1, 'vehicle.quantumCalibration': 0.5, 'vehicle.quantumDestination': 'Hurston', 'vehicle.quantumEta': 252, 'vehicle.quantumDistance': 3.5e10,
  'weapons.staggered': true, 'weapons.precisionLines': true, 'weapons.singlePip': true, 'weapons.lagPip': true, 'weapons.pipFade': true, 'weapons.magnified': true,
  'actor.health': 0.5, 'actor.oxygen': 0.5, 'actor.hunger': 0.75, 'actor.thirst': 0.25, 'actor.bodyTemp': 36.5, 'actor.heartRate': 60, 'actor.intoxication': 2,
  'actor.gravity': 1, 'actor.pressure': 0.5, 'environment.radiation': 0.5, 'environment.breathable': true, 'environment.temperature': -62,
  'actor.crimeStat': 3, 'actor.balance': 987654321012, 'actor.contract': { title: 'Geheimtitel', completed: 2, total: 5, endsAt: 1797700000000 },
  'game.fps': 87.5, 'game.serverFps': 29.5, 'actor.dead': false,
};

/** Hub mit einer Quelle von Hand, ohne Timer-Abhängigkeit: snapshot() zeigt den Stand sofort. */
function handHub({ personal = true, log = quiet, send = () => {} } = {}) {
  let onFrame, onStatus;
  const t = { personal };
  t.hub = createTelemetryHub({
    kind: 'grpc', source: { start(f, s) { onFrame = f; onStatus = s; }, async stop() {} }, fieldmap: map, uiHz: 20,
    send, clientCount: () => 1, wantsPersonal: () => t.personal, log,
  });
  t.hub.start();
  onStatus({ status: 'connected' });
  t.frame = (f) => onFrame(wire(f));
  t.status = (s) => onStatus(s);
  t.state = () => t.hub.snapshot().state;
  return t;
}

test('Testspiel liefert jedes Deck-Feld mit richtigem Wert', async () => {
  const game = await startFakeGame({ frame: (i) => ({ ...FULL, header: { sequence: i + 1 } }) });
  const client = createGameClient({ protoDir: BUNDLED_PROTO, host: '127.0.0.1', port: game.port });
  const sent = [];
  const hub = createTelemetryHub({
    kind: 'grpc', source: createGrpcSource({ client, log: quiet }), fieldmap: map, uiHz: 20,
    send: (m) => sent.push(m), clientCount: () => 1, wantsPersonal: () => true, log: quiet,
  });
  hub.start();
  try {
    // Stand eines Clients: voller Stand, danach Deltas
    const client1 = () => sent.reduce((s, m) => (m.kind === 'full' ? { ...m.state } : { ...s, ...m.changed }), {});
    const state = await until(() => (has(client1(), 'actor.health') ? client1() : null));
    assert.deepEqual(DECK_FIELDS.filter((f) => !has(state, f)), []);
    for (const [f, v] of Object.entries(NEW_VALUES)) assert.deepEqual(state[f], v, f);
    assert.doesNotMatch(JSON.stringify(sent), /GeheimerPilot|geheimer-sitz|Geheimort|geheim-|Geheimgeber|Geheimziel/, 'nicht angezeigte Angaben verlassen den Server nie');
  } finally {
    await hub.stop(); client.close(); await game.close();
  }
});

test('Fieldmap: jeder Pfad steht in der Proto, implicit genau bei Zahlen und Schaltern ohne "optional"', () => {
  const types = { ...def };
  const msg = (name) => types[Object.keys(types).find((k) => k === name || k.endsWith(`.${name}`))]?.type;
  const lookup = (path) => {
    let cur = stream.responseType.type;
    let f;
    let optional;
    for (const seg of path.split('.')) {
      f = cur.field.find((x) => x.name === seg);
      assert.ok(f, `${path}: ${seg} fehlt in der Proto`);
      optional = cur.oneofDecl.some((o) => o.name === `_${seg}`); // so bildet proto3 "optional" ab
      cur = f.type === 'TYPE_MESSAGE' ? msg(f.typeName.replace(/^\./, '')) ?? msg(f.typeName.split('.').at(-1)) : null;
    }
    return { f, optional, msg: cur };
  };
  for (const name of Object.keys(NEW_VALUES)) {
    if (name === 'actor.dead') continue;
    const spec = map[name];
    const snake = rawMap.fields[name].paths.filter((p) => !/[A-Z]/.test(p));
    for (const p of snake) {
      const { f, optional, msg: leaf } = lookup(p);
      const message = f.type === 'TYPE_MESSAGE';
      assert.equal(spec.implicit !== undefined, !message && !optional && f.type !== 'TYPE_STRING', `${name}: implicit`);
      if (spec.type === 'allTrue') assert.deepEqual([...spec.keys].sort(), leaf.field.map((x) => x.name).sort(), 'alle Stromschalter der Proto');
    }
  }
});

test('Nullwerte: vorhandener Elternteil ergibt 0 oder aus, optional bleibt ohne Wert', () => {
  const s = read({
    vehicle: { state: { quantum_travel: { state: 'QUANTUM_TRAVEL_STATE_IDLE' }, power: {},
      flight: { settings: { ifcs_wind_compensation: {} }, instruments: { boost: {}, g_meter: { max: 6 } } } } },
    weapons: { settings: {} },
    actor: { vitals: { health: { current: 0, max: 100 }, oxygen: { max: 1 }, body_temperature: { max: 100 } }, environment: {}, state: {} },
    game: { debug: { server: {} } },
  });
  for (const f of ['vehicle.gForce', 'vehicle.airDensity', 'vehicle.boostReserves', 'vehicle.boostOutput', 'vehicle.quantumSpool', 'vehicle.quantumCalibration',
    'actor.health', 'actor.oxygen', 'actor.bodyTemp', 'actor.heartRate', 'actor.intoxication', 'actor.gravity', 'actor.pressure', 'environment.radiation', 'environment.temperature',
    'actor.crimeStat', 'actor.balance', 'game.fps', 'game.serverFps']) assert.equal(s[f], 0, f);
  for (const f of ['vehicle.lightAmp', 'vehicle.powerAll', 'vehicle.boostCritical', 'vehicle.ifcs.gSafeOffInBoost', 'vehicle.ifcs.brakeBoost', 'weapons.staggered',
    'weapons.magnified', 'environment.breathable']) assert.equal(s[f], false, f);
  assert.equal(s['vehicle.ifcs.windComp'], 'unavailable');
  for (const f of ['vehicle.quantumDestination', 'vehicle.quantumEta', 'vehicle.quantumDistance', 'actor.contract', 'actor.hunger', 'actor.thirst', 'vehicle.ifcs.surfaces']) {
    assert.equal(has(s, f), false, f);
  }
  assert.equal(read({ vehicle: { state: { quantum_travel: { eta_seconds: 0, remaining_distance_m: 0 } } } })['vehicle.quantumEta'], 0, 'gesetzte 0 ist ein Wert');
});

test('Fehlende Eltern: kein einziges neues Feld, nie 0', () => {
  for (const frame of [{}, { header: { sequence: 1 } }, { vehicle: {}, actor: {}, weapons: {}, game: {} }, { vehicle: { state: { flight: {} } } }]) {
    const s = read(frame);
    assert.deepEqual(Object.keys(NEW_VALUES).filter((f) => has(s, f)), [], JSON.stringify(frame));
  }
  const noDebug = read({ game: { state: 'GAME_STATE_IN_GAME' }, vehicle: { state: { flight: { instruments: { speed: 1 } } } } });
  for (const f of ['game.fps', 'game.serverFps', 'vehicle.gForce', 'vehicle.boostReserves', 'vehicle.quantumSpool', 'vehicle.powerAll']) assert.equal(has(noDebug, f), false, f);
  assert.equal(has(read({ game: { debug: { fps: 60 } } }), 'game.serverFps'), false);
});

test('Unbekannte Enum-Werte und falsche Typen: kein Wert', () => {
  const s = normalize({
    vehicle: { state: { quantum_travel: { state: 99, spool_ratio: 'viel', destination: { display_name: 5 } }, power: true } },
    actor: { vitals: { health: 100, oxygen: { current: 'x', max: 1 }, hunger: { current: 5, max: NaN }, thirst: { current: 5 }, heart_rate: Infinity },
      state: { locomotion: 'ACTOR_LOCOMOTION_STATE_FLIEGT', operator_mode: 10, tracked_contract: 'x', uec_balance: '5' }, environment: { breathable_atmosphere: 1 } },
    turret: { light_amplification: 'an' },
  }, map, { personal: true });
  assert.deepEqual(Object.keys(s).sort(), ['actor.crimeStat', 'actor.gravity', 'actor.intoxication', 'actor.pressure', 'environment.radiation', 'environment.temperature', 'vehicle.quantumCalibration',
    'vehicle.lights'].sort());
});

test('LAMP: Geschütz vor Schiff, auch wenn es dort aus ist; PWR ALL nur mit allen neun Schaltern', () => {
  const ship = { state: { flight: { settings: { flight_light_amplification: true } } } };
  assert.equal(read({ vehicle: ship })['vehicle.lightAmp'], true);
  assert.equal(read({ vehicle: ship, turret: {} })['vehicle.lightAmp'], false, 'aus im Geschütz fehlt im Bild');
  assert.equal(read({ turret: { light_amplification: true } })['vehicle.lightAmp'], true);
  assert.equal(normalize({ turret: { lightAmplification: true } }, map)['vehicle.lightAmp'], true, 'camelCase');
  const power = FULL.vehicle.state.power;
  assert.equal(normalize({ vehicle: { state: { power: Object.fromEntries(Object.keys(power).map((k) => [k.replace(/_(\w)/g, (_, c) => c.toUpperCase()), true])) } } }, map)['vehicle.powerAll'], true);
  for (const k of Object.keys(power)) {
    const s = read({ vehicle: { state: { power: { ...power, [k]: false } } } });
    assert.equal(s['vehicle.powerAll'], false, k);
    assert.equal(s['vehicle.power'], k !== 'powerplants', 'vehicle.power bleibt nur der Reaktor');
  }
});

test('actor.dead: nur bei belegter Gesundheit', () => {
  const dead = (health) => read({ actor: { vitals: health === undefined ? { heart_rate: 5 } : { health } } })['actor.dead'];
  assert.equal(dead({ current: 100, max: 100 }), false);
  assert.equal(dead({ current: 0.1, max: 100 }), false);
  assert.equal(dead({ current: 0, max: 100 }), true);
  assert.equal(dead({ current: 0, max: 0 }), undefined);
  assert.equal(dead(undefined), undefined);
});

test('Auftrag: Details bleiben bei gleicher revision, neue ohne Details meldet updating', async () => {
  const t = handHub();
  const track = (c) => t.frame({ actor: { state: { locomotion: 'ACTOR_LOCOMOTION_STATE_ON_FOOT', ...(c && { tracked_contract: c }) } } });
  const contract = () => t.state()['actor.contract'];
  try {
    track({ revision: 1 });
    assert.deepEqual(contract(), { updating: true }, 'Details noch nicht da');
    track({ revision: 1, details: { title: 'A', objectives_total: 3 } });
    const a = { title: 'A', completed: 0, total: 3 };
    assert.deepEqual(contract(), a, 'kein Zeitlimit: endsAt fehlt');
    for (let i = 0; i < 5; i++) track({ revision: 1 });
    assert.deepEqual(contract(), a);
    track(null);
    assert.equal(contract(), undefined, 'kein Auftrag');
    track({ revision: 1 });
    assert.deepEqual(contract(), a, 'derselbe Auftrag wieder verfolgt');
    track({ revision: 2 });
    assert.deepEqual(contract(), { updating: true });
    // Details kommen, während keine Anzeige offen ist
    t.personal = false;
    track({ revision: 2, details: { title: 'B', objectives_completed: 1, objectives_total: 2 } });
    for (const f of PERSONAL_FIELDS) assert.equal(has(t.state(), f), false, f);
    t.personal = true;
    track({ revision: 2 });
    assert.deepEqual(contract(), { title: 'B', completed: 1, total: 2 });
    // Neue Verbindung: revision kann von vorn zählen, alte Details gelten nicht mehr
    t.status({ status: 'searching', reason: 'weg' });
    t.status({ status: 'connected' });
    track({ revision: 2 });
    assert.deepEqual(contract(), { updating: true });
  } finally {
    await t.hub.stop();
  }
});

test('Persönliche Werte: ohne Anzeige nie gesendet, in keiner Logzeile', async () => {
  assert.deepEqual(PERSONAL_FIELDS.filter((f) => has(normalize(wire(FULL), map), f)), [], 'normalize liefert sie nur auf Anforderung');
  const lines = [];
  const log = Object.fromEntries(['debug', 'info', 'warn', 'error'].map((l) => [l, (...a) => lines.push(a.map((x) => (x instanceof Error ? x.stack : JSON.stringify(x))).join(' '))]));
  const secret = /987654321012|Geheim|geheim|Hurston/;
  const sent = [];
  const closed = createTelemetryHub({
    kind: 'grpc', source: { start(f, s) { s({ status: 'connected' }); f(wire(FULL)); }, async stop() {} }, fieldmap: map, uiHz: 20, send: (m) => sent.push(m), clientCount: () => 1, log,
  });
  closed.start();
  await until(() => sent.length > 0);
  await closed.stop();
  for (const m of sent) for (const f of PERSONAL_FIELDS) assert.equal(has(m.state ?? m.changed, f), false, f);
  // Offen und mit Fehlern bei Versand und Listener, damit wirklich geloggt wird
  const t = handHub({ log, send: () => { throw new Error('zu'); } });
  t.hub.onChange(() => { throw new Error('auch zu'); });
  t.frame(FULL);
  assert.equal(t.state()['actor.balance'], 987654321012);
  t.status({ status: 'error', reason: 'kaputt' });
  await t.hub.stop();
  assert.ok(lines.length >= 2, 'es wurde geloggt');
  for (const l of lines) assert.doesNotMatch(l, secret);
});

test('Versand: Rauschen bei 20 Bildern/s sendet nichts, leer und voll kommen genau an', () => {
  const throttle = createThrottle({ fullEveryMs: 5000, thresholds: DEFAULT_THRESHOLDS });
  const noisy = (n, over = {}) => ({
    ...FULL,
    actor: { ...FULL.actor, vitals: { ...FULL.actor.vitals, health: { current: 50 + n * 0.2, max: 100 }, oxygen: { current: 1 - Math.abs(n) * 0.001, max: 1 },
      body_temperature: { current: 36.5 + n * 0.04, max: 100 }, heart_rate: 60 + n * 0.4, gravity: 1 + n * 0.004, pressure: 0.5 + n * 0.0004 },
    environment: { external_temperature: -62 + n * 0.04, ambient_radiation_rate: 0.5 + n * 0.0004, breathable_atmosphere: true } },
    vehicle: { state: { ...FULL.vehicle.state, quantum_travel: { ...FULL.vehicle.state.quantum_travel, spool_ratio: 0.5 + n * 0.004, eta_seconds: 252 + n * 0.2, ...over } } },
  });
  const step = (frame, at) => { throttle.update(normalize(wire(frame), map)); return throttle.tick(at); };
  assert.equal(step(noisy(0), 0).kind, 'full');
  let sent = 0;
  for (let i = 1; i < 90; i++) if (step(noisy(Math.sin(i)), i * 50)) sent++;
  assert.equal(sent, 0);
  step(noisy(0, { spool_ratio: 0.995 }), 4600);
  assert.deepEqual(step(noisy(0, { spool_ratio: 1 }), 4650).changed, { 'vehicle.quantumSpool': 1 }, 'sprungbereit trotz Schwelle');
  assert.equal(step(noisy(0, { spool_ratio: 0.999 }), 4700), null, 'Zittern um 1 sendet nicht');
  assert.equal(step(noisy(0, { spool_ratio: 1 }), 4750), null);
});

test('Hub: 20 Bilder/s ohne Änderung senden kein Delta', async () => {
  const sent = [];
  const t = handHub({ send: (m) => sent.push(m) });
  try {
    t.frame(FULL);
    await until(() => sent.some((m) => has(m.state ?? m.changed, 'actor.health')));
    const before = sent.length;
    for (let i = 0; i < 20; i++) { t.frame({ ...FULL, header: { sequence: i + 1 } }); await sleep(25); }
    assert.equal(sent.length, before);
  } finally {
    await t.hub.stop();
  }
});

test('DECK_FIELDS: ohne Dubletten und Interna, freies Layout unverändert', () => {
  assert.equal(new Set(DECK_FIELDS).size, DECK_FIELDS.length);
  assert.equal(DECK_FIELDS.includes('frame.sequence'), false);
  for (const f of Object.keys(NEW_VALUES)) {
    assert.ok(DECK_FIELDS.includes(f), f);
    assert.equal(BUTTON_STATE_FIELDS.includes(f) || GAUGE_FIELDS.includes(f), false, f);
  }
  for (const f of DECK_FIELDS) assert.ok(f === 'actor.dead' || map[f], f);
});

test('Standort: Kette nur über location(), nie im Stand oder in Nachrichten', async () => {
  const sent = [];
  const t = handHub({ send: (m) => sent.push(m) });
  const at = (location) => ({ actor: { state: { locomotion: 'ACTOR_LOCOMOTION_STATE_SEATED', ...(location && { location }) } } });
  const yela = [{ id: 'geheim-stanton', display_name: 'Stanton' }, { id: 'geheim-yela', display_name: 'Yela' }];
  let changes = 0;
  t.hub.onChange(() => changes++);
  try {
    assert.equal(t.hub.location(), null, 'noch kein Bild');
    t.frame(at({ hierarchy: yela }));
    assert.deepEqual(t.hub.location(), [{ id: 'geheim-stanton', name: 'Stanton' }, { id: 'geheim-yela', name: 'Yela' }]);
    const before = changes;
    t.frame(at({ hierarchy: yela }));
    assert.equal(changes, before, 'gleicher Ort: keine Meldung');
    t.frame(at({ hierarchy: yela.slice(0, 1) }));
    assert.equal(changes, before + 1, 'nur der Ort ist neu');
    assert.deepEqual(t.hub.location(), [{ id: 'geheim-stanton', name: 'Stanton' }]);
    t.frame(at({ hierarchy: [] }));
    assert.deepEqual(t.hub.location(), [], 'das Spiel nennt keinen Ort');
    t.frame(at());
    assert.equal(t.hub.location(), null, 'keine Angabe');
    t.frame(at({ hierarchy: yela }));
    assert.equal(has(t.state(), 'actor.location'), false);
    assert.doesNotMatch(JSON.stringify([t.hub.snapshot(), sent]), /geheim-|Yela/);
    t.status({ status: 'searching' });
    assert.equal(t.hub.location(), null, 'Verbindung weg');
  } finally {
    await t.hub.stop();
  }
});

test('Standort: falsche Form ergibt keinen Wert, camelCase geht', () => {
  const loc = (location) => normalize({ actor: { state: { location } } }, map)['actor.location'];
  for (const bad of ['Yela', { hierarchy: 'Yela' }, { hierarchy: ['Yela'] }]) assert.equal(loc(bad), undefined);
  assert.deepEqual(loc({ hierarchy: [{ id: 'a', displayName: 'A' }, {}] }), [{ id: 'a', name: 'A' }, { id: '', name: '' }]);
});
