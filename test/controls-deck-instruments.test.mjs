// Deck, Instrumente: Phasen aus Feldwerten (auch mit fehlenden Feldern), alle Zustände gezeichnet, Verlauf und Nachlauf.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { COLORS as C } from '../src/modules/controls/ui/deck/tokens.js';
import * as I from '../src/modules/controls/ui/deck/instruments.js';
import { FIELD_TILES, fieldTile } from '../src/modules/controls/ui/deck/fields.js';
import { createHistory, createTrail, createTrend, createTrip } from '../src/modules/controls/ui/deck/history.js';
import { assertSound, texts, words } from './controls-deck-svg.mjs';

const small = { compact: true };
const sound = (draw, data) => { for (const o of [{}, small]) assertSound(draw(data, o), JSON.stringify(data)); };

test('Boost: Phasen aus den vier Feldern', () => {
  const phase = (o) => I.boostPhase({ engaged: false, output: 0, reserves: 1, critical: false, ...o });
  assert.deepEqual(phase({}), { phase: 'idle', ratio: 1 });
  assert.deepEqual(phase({ engaged: true, output: 0.45 }), { phase: 'spool', ratio: 0.45 }, 'zeigt den Schub');
  assert.deepEqual(phase({ engaged: true, output: 1, reserves: 0.62 }), { phase: 'active', ratio: 0.62 }, 'zeigt den Vorrat');
  assert.deepEqual(phase({ engaged: true, output: 1, reserves: 0.12, critical: true }), { phase: 'low', ratio: 0.12 });
  assert.deepEqual(phase({ reserves: 0.6 }), { phase: 'recharge', ratio: 0.6 });
  assert.deepEqual(phase({ reserves: 0, critical: true }), { phase: 'recharge', ratio: 0 });
  assert.equal(phase({ critical: undefined, engaged: undefined }).phase, 'idle');
  for (const o of [{ output: undefined }, { reserves: undefined }, { reserves: NaN }]) assert.equal(phase(o).phase, null);
  assert.equal(I.boostPhase().phase, null);
});

test('Boost: gezeichnet', () => {
  const want = { idle: 'BOOST', spool: 'SPOOL', active: 'BOOST', low: 'BOOST LOW', recharge: 'RECHARGE' };
  for (const [phase, word] of Object.entries(want)) {
    assert.deepEqual(words(I.boost({ phase, ratio: 0.5 })), [word, '50%']);
    sound(I.boost, { phase, ratio: 1 });
  }
  for (const d of [{ phase: null, ratio: null }, { phase: 'idle', ratio: null }, {}]) assert.deepEqual(words(I.boost(d)), ['BOOST', '—', 'NO SIGNAL']);
  assert.deepEqual(words(I.boost({ label: 'NACHBRENNER', phase: 'low', ratio: 0.1 })), ['BOOST LOW', '10%'], 'Warnung geht vor eigener Beschriftung');
});

test('Quantum: Zustände aus den Feldern', () => {
  const q = (o) => I.quantumPhase({ inVehicle: true, quantum: 'idle', masterMode: 'nav', spool: 0, calibration: 0, ...o });
  assert.equal(q({ quantum: 'off' }).state, 'off');
  assert.equal(q({ masterMode: 'scm', spool: 1, calibration: 1 }).state, 'off', 'Springen nur in NAV');
  assert.deepEqual(q({}), { state: 'idle', destination: null });
  assert.deepEqual(q({ spool: 0.6 }), { state: 'spool', ratio: 0.6, word: 'SPOOLING' });
  assert.deepEqual(q({ spool: 1, calibration: 0.3, destination: 'Hurston' }), { state: 'spool', ratio: 0.3, word: 'CALIBRATING' });
  assert.equal(q({ spool: 1 }).state, 'idle', 'geladen, aber kein Ziel');
  assert.equal(q({ spool: 1, calibration: 1 }).state, 'ready');
  assert.deepEqual(q({ quantum: 'aligning', destination: ' Hurston ' }), { state: 'align', destination: 'HURSTON' });
  assert.equal(q({ quantum: 'cooldown' }).state, 'cooldown');
  assert.deepEqual(q({ quantum: 'traveling', eta: 252, distance: 40, trip: { start: 100, etaSeen: true } }),
    { state: 'travel', destination: 'UNMARKED', eta: 252, ratio: 0.6 });
});

test('Quantum: fehlende Felder werden nicht erfunden', () => {
  assert.equal(I.quantumPhase({ inVehicle: true }).state, 'none');
  assert.equal(I.quantumPhase({ inVehicle: true, spool: 0 }).state, 'unknown', 'Antrieb da, Zustand unbekannt');
  assert.equal(I.quantumPhase({ inVehicle: false }).state, 'unknown');
  assert.equal(I.quantumPhase().state, 'unknown');
  assert.equal(I.quantumPhase({ quantum: 'idle', masterMode: 'nav' }).state, 'idle');
  assert.deepEqual(I.quantumPhase({ quantum: 'traveling' }), { state: 'travel', destination: 'UNMARKED', eta: null, ratio: null });
  assert.equal(I.quantumPhase({ quantum: 'traveling', trip: { start: 5, etaSeen: true } }).state, 'cooldown', 'Ankunftszeit war da und ist weg');
  assert.deepEqual(words(I.quantum({ state: 'spool' })), ['QDRIVE', '—', 'SPOOLING']);
});

test('Quantum: gezeichnet', () => {
  const rows = {
    off: ['OFF', 'NAV MODE'], none: ['NO DRIVE', 'NOT FITTED'], idle: ['IDLE', 'NO TARGET'], spool: ['60%', 'SPOOLING'], ready: ['READY', 'TO JUMP'],
    align: ['ALIGN', 'HURSTON'], travel: ['4:12', 'HURSTON'], cooldown: ['COOLING', 'DRIVE'], unknown: ['—', 'NO DATA'],
  };
  for (const [state, want] of Object.entries(rows)) {
    const d = { state, ratio: 0.6, eta: 251.2, destination: state === 'align' || state === 'travel' ? 'HURSTON' : null };
    assert.deepEqual(words(I.quantum(d)), ['QDRIVE', ...want], state);
    sound(I.quantum, d);
    sound(I.quantum, { ...d, ratio: 1, eta: 36000, destination: 'EIN SEHR LANGER NAME EINES ZIELS' });
  }
  assert.ok(words(I.quantum({ state: 'travel', eta: null, ratio: null })).includes('RAMP UP'));
  assert.equal(I.countdown(3723), '1:02:03');
  assert.equal(I.countdown(-4), '0:00');
});

test('Modus: MASTR und OPER', () => {
  for (const [mode, word] of Object.entries({ nav: 'NAV', scm: 'SCM', stealth: 'SMP' })) {
    assert.equal(words(I.master({ mode }))[1], word);
    sound(I.master, { mode, spooled: false });
  }
  assert.ok(words(I.master({ mode: 'nav', spooled: false })).includes('SPOOLING'));
  assert.doesNotMatch(I.master({ mode: 'nav' }), /dk-spin/, 'fehlt spooled, läuft nichts um');
  const rows = { flight: 'FLIGHT', combat: 'GUNS', turret: 'TURRET', missile: 'MSL', scanning: 'SCAN', mining: 'MINE', salvage: 'SALV', refuel: 'FUEL', quantumNav: 'QT', inactive: 'OFF' };
  for (const [mode, word] of Object.entries(rows)) assert.deepEqual(words(I.operator({ mode })), ['OPER', word]);
  for (const mode of [undefined, null, 'toString']) {
    assert.deepEqual(words(I.operator({ mode })), ['OPER', '—', 'NO DATA']);
    assert.deepEqual(words(I.master({ mode })), ['MASTR', '—', 'NO DATA']);
  }
});

test('Persönliche Werte: gesperrt, kein Wert, 0 und kein Auftrag sind verschiedene Bilder', () => {
  const contract = { title: 'DELIVER MEDICAL SUPPLIES', completed: 2, total: 5 };
  assert.deepEqual(words(I.crimestat({ level: 0, personalAvailable: true })), ['CRIMESTAT', '0', 'CLEAN']);
  assert.deepEqual(words(I.crimestat({ personalAvailable: true })), ['CRIMESTAT', '—', 'NO DATA']);
  assert.deepEqual(words(I.balance({ value: 0, personalAvailable: true })), ['UEC', '0']);
  assert.deepEqual(words(I.balance({ personalAvailable: true })), ['UEC', '—']);
  assert.deepEqual(words(I.mission({ personalAvailable: true })), ['MISSION', 'NO', 'CONTRACT']);
  assert.deepEqual(words(I.mission({})), ['MISSION', '—', 'NO DATA'], 'ohne Angabe nie "kein Auftrag" behaupten');
  for (const draw of [I.crimestat, I.balance, I.mission]) {
    // Alte Werte bleiben verborgen, sobald gesperrt ist
    assert.deepEqual(words(draw({ level: 3, value: 99, contract, personalAvailable: false })).slice(1), ['—', 'HIDDEN']);
  }
  assert.deepEqual([999, 9999, 12345, 999999, 1234567, 2.5e9].map((value) => words(I.balance({ value }))[1]), ['999', '9999', '12.3K', '999K', '1.23M', '2.50B']);
});

test('CrimeStat und Auftrag: gezeichnet', () => {
  const rows = [['CLEAN', C.crimeClean], ['WANTED', C.crimeLow], ['WANTED', C.crimeMid], ['WANTED', C.crimeHigh], ['HIGH', C.crimeHigh], ['HIGH', C.crimeHigh]];
  rows.forEach(([word, color], level) => {
    const t = texts(I.crimestat({ level }));
    assert.deepEqual([t[1].t, t[2].t, t[2].fill], [String(level), word, color]);
    sound(I.crimestat, { level });
  });
  const base = { title: 'Deliver <b>5</b> boxes', completed: 2, total: 5 };
  const s = I.mission({ contract: base });
  assert.equal(s.split(`fill="${C.gold}"`).length - 1, 2, 'zwei Rauten gefüllt');
  assert.doesNotMatch(s, /<b>/);
  const timed = { contract: { ...base, endsAt: 90_000 }, now: 0 };
  assert.ok(words(I.mission(timed)).includes('1:30'), 'Restzeit statt Titel');
  assert.ok(words(I.mission(timed, small)).includes('1:30'));
  assert.deepEqual(words(I.mission({ contract: { updating: true } })), ['MISSION', 'UPDATING']);
  assert.ok(words(I.mission({ contract: { title: '', completed: 0, total: 0 } })).includes('—'), 'keine sichtbaren Ziele');
  for (const c of [base, { ...base, total: 1 }, { ...base, total: 12 }, { ...base, total: 4e9, completed: 3e9 }, { title: '', completed: 0, total: 0 }, { updating: true }]) {
    sound(I.mission, { contract: c });
  }
});

test('Flug und Person: gezeichnet, ohne Wert "—"', () => {
  assert.deepEqual(words(I.speed({ value: 212.4, acceleration: 0.2 })), ['SPEED', 'M/S', '212', 'STEADY']);
  assert.ok(words(I.speed({ value: 24, acceleration: -3 })).includes('-3 M/S²'));
  assert.deepEqual(words(I.speed({ value: 24 })), ['SPEED', 'M/S', '24'], 'Beschleunigung unbekannt: nicht STEADY');
  assert.deepEqual([12_345, 250_000, 197e6].map((value) => words(I.speed({ value }, small))[1]), ['12.3K', '250K', '197M']);
  for (const [word, value] of [['VAC', 0], ['THIN', 0.1], ['MID', 0.5], ['DENSE', 1.2]]) {
    assert.deepEqual(texts(I.density({ value })).filter((t) => t.fill === C.value && /[A-Z]/.test(t.t)).map((t) => t.t), [word]);
  }
  assert.ok(words(I.bodyTemp({ value: 36.8 })).includes('NORMAL'));
  assert.deepEqual([34.8, 39.5].map((value) => words(I.bodyTemp({ value }))[2]), ['HYPO', 'HYPER']);
  assert.deepEqual([0, 0.4, 0.82, 2].map((value) => words(I.radiation({ value })).at(-1)), ['SAFE', 'WARNING', 'DANGER', 'CRITICAL']);
  assert.ok(words(I.gravity({ value: 0 })).includes('ZERO G') && words(I.gravity({ value: 1 })).includes('G FIELD'));
  const beats = (value) => I.heartRate({ value }).includes('q3-4 6 0');
  assert.ok(beats(74) && !beats(0), 'Nulllinie bei 0');
  const rows = [['speed', 'SPEED'], ['density', 'DENS'], ['heartRate', 'HEART RATE'], ['bodyTemp', 'BODYTMP'], ['radiation', 'RAD'], ['gravity', 'GRAV']];
  for (const [name, label] of rows) {
    for (const value of [undefined, null, NaN, '7', Infinity]) assert.deepEqual(words(I[name]({ value })), [label, '—'], `${name} ${value}`);
    for (const value of [0, -1, 0.004, 37, 1500, 4e9]) sound(I[name], { value, acceleration: 1234, label: 'Eine lange eigene Beschriftung' });
  }
});

test('Spiel: Zustand, Bildrate, nie ein alter Wert', () => {
  const st = (status, state, menuOpen) => I.gameState({ status, state, menuOpen });
  assert.deepEqual([st('connected', 'inGame'), st('connected', 'inGame', true), st('connected', 'frontEnd'), st('connected', 'loading')], ['game', 'paused', 'menu', 'loading']);
  assert.deepEqual([st('connected'), st('stale', 'inGame'), st('searching', 'inGame'), st('off'), I.gameState()], ['unknown', 'stale', 'offline', 'offline', 'offline']);
  const word = { loading: 'LOADING', menu: 'MENU', paused: 'PAUSED', starting: 'STARTING', stale: 'STALE' };
  for (const state of ['game', 'offline', 'unknown', undefined, ...Object.keys(word)]) {
    assert.deepEqual(words(I.status({ state })), word[state] ? [word[state]] : []);
    assert.equal(I.status({ state }).includes(`stroke="${C.accent}"`), ['game', 'loading', 'menu', 'paused'].includes(state), `${state}: blau nur mit Verbindung`);
    for (const view of ['mark', 'fps', 'serverFps']) sound(I.status, { state, view, fps: 144, serverFps: 30 });
  }
  assert.deepEqual(words(I.status({ state: 'game', view: 'fps', fps: 86.6 })), ['FPS', '87']);
  assert.deepEqual(words(I.status({ state: 'game', view: 'serverFps' })), ['SERVER FPS', 'DEBUG OFF']);
  assert.ok(words(I.status({ state: 'stale', view: 'fps', fps: 87 })).includes('—'));
});

test('Felder: Maßstab der Telemetrie, Schwellen, ohne Wert "—"', () => {
  const show = (field, value) => words(fieldTile({ field, value, label: 'L' }))[1];
  const rows = [
    ['actor.health', 0.724, '72'], ['actor.health', 0.002, '1'], ['actor.health', 0, '0'], ['actor.oxygen', 1, '100'], ['actor.hunger', 0.824, '82.4'],
    ['actor.pressure', 1, '1013'], ['actor.pressure', 0, '0'], ['actor.bodyTemp', 36.8, '36.8°'], ['vehicle.hydrogenFuel', 0.73, '73'],
    ['vehicle.gForce', -0.04, '0.0'], ['environment.temperature', -62, '-62.0°'], ['environment.breathable', false, 'HAZARD'],
    ['actor.intoxication', 0, 'SOBER'], ['actor.locomotion', 'eva', 'EVA'], ['vehicle.ifcs.brakeBoost', false, 'OFF'], ['vehicle.ifcs.proximityLanding', 'unavailable', 'N/A'],
  ];
  for (const [field, value, want] of rows) assert.equal(show(field, value), want, `${field} ${value}`);
  const ink = (field, value) => texts(fieldTile({ field, value, label: 'L' }))[1].fill;
  assert.deepEqual([0.5, 0.2, 0.51].map((v) => ink('vehicle.quantumFuel', v)), [C.caution, C.danger, C.value]);
  assert.match(fieldTile({ field: 'actor.oxygen', value: 0.09, label: 'L' }), /dk-critical/);
  assert.ok(words(fieldTile({ field: 'vehicle.speed', value: 763, view: 'line', history: [0, 1] })).includes('763'));
  assert.ok(words(fieldTile({ field: 'actor.crimeStat', value: 2 })).includes('WANTED'));
  assert.ok(words(fieldTile({ field: 'actor.balance', value: 5, personalAvailable: false })).includes('HIDDEN'));
  for (const field of [...FIELD_TILES, 'quatsch', 'constructor']) {
    for (const value of [undefined, null, {}, 'toString', NaN]) {
      for (const o of [{}, small]) {
        const s = fieldTile({ field, value, label: 'L' }, o);
        assert.ok(words(s).includes('—'), `${field} ${value}`);
        assertSound(s, field);
      }
    }
  }
});

test('Felder: alle stehen in der Liste der Telemetrie', () => {
  const model = readFileSync(new URL('../src/modules/controls/telemetry/model.ts', import.meta.url), 'utf8');
  const list = /DECK_FIELDS[^=]*= \[([\s\S]*?)\];/.exec(model)[1];
  for (const field of FIELD_TILES) assert.ok(list.includes(`'${field}'`), field);
});

test('Verlauf: 48 Werte, Takt 250 ms, leer nach Verbindungsabbruch', () => {
  const h = createHistory({ size: 4, range: [0, 10] });
  assert.deepEqual(h.update(5, 0, 'connected'), [0.5]);
  assert.deepEqual(h.update(6, 100, 'connected'), [0.6], 'zwischen zwei Takten zählt der jüngste Wert');
  assert.deepEqual(h.update(7, 250, 'connected'), [0.6, 0.7]);
  assert.deepEqual(h.update(undefined, 500, 'connected'), [0.6, 0.7, null], 'fehlender Wert ist eine Lücke, keine 0');
  assert.deepEqual(h.update(8, 750, 'connected'), [0.6, 0.7, null, 0.8]);
  assert.deepEqual(h.update(9, 1000, 'connected'), [0.7, null, 0.8, 0.9]);
  assert.deepEqual(h.update(1, 1250, 'stale'), [0.7, null, 0.8, 0.9], 'eingefroren');
  for (const status of ['searching', 'error', 'off', undefined]) {
    h.update(5, 2000, 'connected');
    assert.deepEqual(h.update(5, 2250, status), [], String(status));
  }
  assert.deepEqual(h.update(3, 2500, 'connected'), [0.3], 'fängt neu an');
  const slow = createHistory({ range: [0, 10] });
  slow.update(5, 0, 'connected');
  assert.deepEqual(slow.update(6, 1000, 'connected'), [0.5, 0.5, 0.5, 0.5, 0.6], 'gedrosselter Zeitgeber');
  assert.equal(slow.update(6, 1e6, 'connected').filter((v) => v !== null).length, 1, 'lange Pause: Lücke');
  const auto = createHistory();
  let out;
  for (let i = 0; i < 100; i++) out = auto.update(100 + (i % 2) * 1e-3, i * 250, 'connected');
  assert.equal(out.length, 48);
  assert.ok(Math.max(...out) - Math.min(...out) < 0.01, 'Rauschen bleibt flach');
});

test('Nachlauf: bleibt kurz stehen, läuft nach, vergisst bei Abbruch', () => {
  const t = createTrail();
  assert.equal(t.update(0.8, 0, 'connected'), 0.8);
  assert.equal(t.update(0.5, 1000, 'connected'), 0.8);
  assert.equal(t.update(0.5, 1400, 'connected'), 0.8, 'hält rund 0,45 s');
  const mid = t.update(0.5, 1700, 'connected');
  assert.ok(mid < 0.8 && mid > 0.5);
  assert.equal(t.update(0.5, 9000, 'stale'), mid, 'eingefroren');
  assert.equal(t.update(0.5, 20_000, 'connected'), 0.5);
  assert.equal(t.update(0.9, 20_100, 'connected'), 0.9, 'nie unter dem Wert');
  t.update(0.2, 20_200, 'connected');
  assert.equal(t.update(0.2, 20_300, 'searching'), null);
  assert.equal(t.update(0.1, 20_400, 'connected'), 0.1);
  assert.equal(t.update(undefined, 20_500, 'connected'), null);
});

test('Beschleunigung aus dem Tempo', () => {
  const t = createTrend();
  assert.equal(t.update(100, 0, 'connected'), null);
  assert.equal(t.update(102, 200, 'connected'), null, 'noch zu kurz');
  assert.equal(t.update(105, 500, 'connected'), 10);
  for (let i = 6; i <= 30; i++) t.update(100 + i, i * 100, 'connected');
  assert.ok(Math.abs(t.update(131, 3100, 'connected') - 10) < 1e-9);
  assert.equal(t.update(0, 3200, 'searching'), null);
  assert.equal(t.update(50, 3300, 'connected'), null, 'nach Abbruch neu');
});

test('Sprungstrecke: Start gemerkt, nach der Reise vergessen', () => {
  const t = createTrip();
  assert.deepEqual(t.update({ quantum: 'aligning', distance: 5 }, 'connected'), { start: null, etaSeen: false });
  t.update({ quantum: 'traveling' }, 'connected');
  assert.deepEqual(t.update({ quantum: 'traveling', distance: 100, eta: 60 }, 'connected'), { start: 100, etaSeen: true });
  assert.deepEqual(t.update({ quantum: 'traveling', distance: 40 }, 'connected'), { start: 100, etaSeen: true });
  assert.deepEqual(t.update({ quantum: 'traveling', distance: 40 }, 'stale'), { start: 100, etaSeen: true });
  assert.deepEqual(t.update({ quantum: 'traveling' }, 'searching'), { start: null, etaSeen: false });
});

test('Zeichnen hat keinen Weg nach draußen', () => {
  for (const file of ['draw', 'tiles', 'instruments', 'fields', 'history', 'tokens', 'icons', 'metrics']) {
    const src = readFileSync(new URL(`../src/modules/controls/ui/deck/${file}.js`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(src, /\b(fetch|WebSocket|document|window|localStorage|setTimeout|setInterval|press|send)\b/, file);
    for (const [, from] of src.matchAll(/from '([^']+)'/g)) assert.match(from, /^\.\/[a-z]+\.js$/, `${file} bindet nur Nachbardateien ein`);
  }
});

test('Monitor: Wert, Leiste, kein Wert heißt kein Signal', async () => {
  const { monitor } = await import('../dist/modules/controls/ui/deck/monitor.js');
  const on = monitor({ label: 'HULL', text: '80%', ratio: 0.8 });
  assert.deepEqual(words(on), ['HULL', '80%']);
  assert.equal((on.match(/fill-opacity|opacity="0.95"/g) ?? []).length, 13, '13 von 16 Zellen leuchten');
  sound(monitor, { label: 'HULL', text: '80%', ratio: 0.8 });
  assert.deepEqual(words(monitor({ label: 'HULL', text: null })), ['HULL', '—', 'NO SIGNAL']);
  assert.deepEqual(words(monitor({ label: 'HULL', text: '0%', ratio: 0 })), ['HULL', '0%'], 'Null ist ein Wert');
  assert.deepEqual(words(monitor({ label: 'HULL', text: '12%', level: 'danger' }, { compact: true })), ['HULL', '12%']);
});
