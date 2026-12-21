// Automatischer Wechsel des Layouts nach der Situation im Spiel: Situation, Wahl des Layouts, Übergänge, Speicher, kein Tastendruck.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SITUATIONS, SETTLE_MS, situationOf, pickLayout, defaultMapping, readAutoSwitch, storeAutoSwitch, createSwitcher,
  pageSituation, pickPage, readAutoPage, storeAutoPage,
} from '../dist/modules/controls/ui/autoSwitch.js';

const snap = (state, status = 'connected') => ({ status, state });
const seated = (crewRole, operatorMode) => snap({ 'actor.locomotion': 'seated', 'actor.crewRole': crewRole, 'actor.operatorMode': operatorMode });

// ---- situationOf ----
test('situationOf: alle Situationen', () => {
  assert.equal(situationOf(seated('pilot', 'flight')), 'pilot');
  assert.equal(situationOf(seated('crew', 'inactive')), 'crew');
  assert.equal(situationOf(seated('gunner', 'turret')), 'gunner');
  assert.equal(situationOf(snap({ 'actor.locomotion': 'onFoot' })), 'foot');
  assert.equal(situationOf(snap({ 'actor.locomotion': 'eva' })), 'eva');
  assert.equal(situationOf(seated('pilot', 'mining')), 'mining');
  assert.equal(situationOf(seated('pilot', 'salvage')), 'salvage');
  assert.equal(situationOf(seated('pilot', 'scanning')), 'scan');
  assert.deepEqual(SITUATIONS.map((s) => s.id), ['pilot', 'crew', 'gunner', 'foot', 'eva', 'mining', 'salvage', 'scan']);
});

test('situationOf: Mining/Salvage/Scan gehen vor der Rolle, auch ohne Angabe zur Fortbewegung', () => {
  assert.equal(situationOf(seated('gunner', 'mining')), 'mining');
  assert.equal(situationOf(seated('crew', 'scanning')), 'scan');
  assert.equal(situationOf(snap({ 'actor.crewRole': 'pilot', 'actor.operatorMode': 'salvage' })), 'salvage');
  assert.equal(situationOf(snap({ 'actor.crewRole': 'gunner' })), 'gunner');
  // Andere Modi ändern die Rolle nicht
  for (const mode of ['combat', 'missile', 'quantumNav', 'refuel', 'flight', 'inactive']) assert.equal(situationOf(seated('pilot', mode)), 'pilot');
});

test('situationOf: zu Fuß und EVA gelten vor übrig gebliebener Rolle und Modus', () => {
  assert.equal(situationOf(snap({ 'actor.locomotion': 'onFoot', 'actor.crewRole': 'pilot', 'actor.operatorMode': 'mining' })), 'foot');
  assert.equal(situationOf(snap({ 'actor.locomotion': 'eva', 'actor.crewRole': 'gunner' })), 'eva');
});

test('situationOf: unbekannt -> null', () => {
  for (const s of [null, undefined, {}, { state: null }, snap({}), seated(undefined, undefined), seated('captain', 'flight'),
    snap({ 'actor.locomotion': 'swimming', 'actor.crewRole': 'pilot' }), snap({ 'actor.operatorMode': 'toString' }),
    snap({ 'actor.crewRole': '__proto__' })]) {
    assert.equal(situationOf(s), null, JSON.stringify(s));
  }
});

// ---- pickLayout ----
const presets = [{ id: 'standard', name: 'Standard' }, { id: 'm1', name: 'Mining' }, { id: 'k1', name: 'Kampf' }, { id: 'f1', name: 'Fuß' }, { id: 'p1', name: 'Pilot' }];

test('pickLayout: direkte Zuordnung', () => {
  const map = { mining: 'm1', gunner: 'k1', foot: 'f1', pilot: 'p1', crew: 'standard' };
  assert.equal(pickLayout('mining', map, presets), 'm1');
  assert.equal(pickLayout('gunner', map, presets), 'k1');
  assert.equal(pickLayout('crew', map, presets), 'standard');
});

test('pickLayout: Ersatz EVA -> Zu Fuß, Geschütz -> Crew -> Pilot', () => {
  assert.equal(pickLayout('eva', { foot: 'f1' }, presets), 'f1');
  assert.equal(pickLayout('eva', { foot: 'f1', eva: 'm1' }, presets), 'm1');
  assert.equal(pickLayout('gunner', { crew: 'k1', pilot: 'p1' }, presets), 'k1');
  assert.equal(pickLayout('gunner', { pilot: 'p1' }, presets), 'p1');
  assert.equal(pickLayout('crew', { pilot: 'p1' }, presets), 'p1');
  // Keine Ersatz-Situation für die anderen
  assert.equal(pickLayout('pilot', { crew: 'k1', foot: 'f1' }, presets), null);
  assert.equal(pickLayout('foot', { eva: 'f1' }, presets), null);
  assert.equal(pickLayout('mining', { pilot: 'p1' }, presets), null);
});

test('pickLayout: unbekannt, null oder fehlendes Layout -> kein Wechsel', () => {
  assert.equal(pickLayout(null, { pilot: 'p1' }, presets), null);
  assert.equal(pickLayout('dance', { dance: 'p1' }, presets), null);
  assert.equal(pickLayout('__proto__', {}, presets), null);
  assert.equal(pickLayout('mining', { mining: 'weg' }, presets), null);
  assert.equal(pickLayout('gunner', { gunner: 'weg', pilot: 'p1' }, presets), 'p1'); // gelöschtes zählt wie keins
  assert.equal(pickLayout('mining', {}, presets), null);
  assert.equal(pickLayout('mining', null, presets), null);
  assert.equal(pickLayout('mining', { mining: 'm1' }, null), null);
});

test('defaultMapping: nach Namen der Vorlagen, sonst leer', () => {
  assert.deepEqual(defaultMapping(presets), { mining: 'm1', gunner: 'k1' });
  assert.deepEqual(defaultMapping([{ id: 'standard', name: 'Standard' }, { id: 's', name: ' salvage ' }]), { salvage: 's' });
  assert.deepEqual(defaultMapping([{ id: 'standard', name: 'Standard' }]), {});
  assert.deepEqual(defaultMapping(undefined), {});
});

// ---- Speicher je Gerät ----
const hadStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
afterEach(() => (hadStorage ? Object.defineProperty(globalThis, 'localStorage', hadStorage) : delete globalThis.localStorage));
const fakeStorage = (impl) => Object.defineProperty(globalThis, 'localStorage', { value: impl, configurable: true, writable: true });

test('Speicher: je Profil, ohne Eintrag aus und vorbelegt, kaputter Eintrag stört nicht', () => {
  const data = new Map();
  fakeStorage({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)) });
  assert.deepEqual(readAutoSwitch('ptu', presets), { enabled: false, map: { mining: 'm1', gunner: 'k1' } });
  storeAutoSwitch('ptu', { enabled: true, map: { pilot: 'p1', bogus: 'x', crew: 5, foot: '' } });
  assert.deepEqual(JSON.parse(data.get('bh-controls-autoswitch-ptu')), { enabled: true, map: { pilot: 'p1' } });
  assert.deepEqual(readAutoSwitch('ptu', presets), { enabled: true, map: { pilot: 'p1' } });
  assert.deepEqual(readAutoSwitch('live', []), { enabled: false, map: {} });
  data.set('bh-controls-autoswitch-ptu', '{kaputt');
  assert.deepEqual(readAutoSwitch('ptu', []), { enabled: false, map: {} });
  data.set('bh-controls-autoswitch-ptu', JSON.stringify({ enabled: 'ja', map: ['x'] }));
  assert.deepEqual(readAutoSwitch('ptu', []), { enabled: false, map: {} });
});

test('Speicher: gesperrt stört nicht', () => {
  const blocked = () => { throw new Error('gesperrt'); };
  fakeStorage({ getItem: blocked, setItem: blocked });
  assert.deepEqual(readAutoSwitch('ptu', presets), { enabled: false, map: { mining: 'm1', gunner: 'k1' } });
  assert.doesNotThrow(() => storeAutoSwitch('ptu', { enabled: true, map: {} }));
});

// ---- Übergänge ----
/** Feste Uhr: run(situation, ms, opts) schreitet in 100-ms-Schritten und liefert alle Wechsel. */
function clock(settleMs = SETTLE_MS) {
  const sw = createSwitcher({ settleMs });
  let now = 0;
  const run = (situation, ms, { live = true, blocked = false } = {}) => {
    const out = [];
    for (let t = 0; t <= ms; t += 100) {
      const r = sw.step({ situation, live, blocked, now });
      if (r) out.push(r);
      if (t < ms) now += 100;
    }
    return out;
  };
  return { sw, run, now: () => now };
}

test('Übergang: erste bekannte Situation wechselt nach der Entprellung, dann nichts mehr ohne Änderung', () => {
  const { run } = clock();
  assert.deepEqual(run('pilot', 900), []);
  assert.deepEqual(run('pilot', 200), ['pilot']);
  assert.deepEqual(run('pilot', 5000), []); // jedes Bild dieselbe Situation: kein weiterer Wechsel
  assert.deepEqual(run('mining', 1500), ['mining']);
  assert.deepEqual(run('mining', 5000), []);
});

test('Übergang: Flackern beim Sitzwechsel schaltet nicht hin und her', () => {
  const { run } = clock();
  run('pilot', 1100);
  for (let i = 0; i < 5; i++) {
    assert.deepEqual(run('crew', 300), []);
    assert.deepEqual(run(null, 200), []);
    assert.deepEqual(run('pilot', 300), []);
  }
  assert.deepEqual(run('crew', 1100), ['crew']);
});

test('Übergang: unbekannt zwischendurch ändert nichts, danach dieselbe Situation wechselt nicht', () => {
  const { run } = clock();
  run('foot', 1100);
  assert.deepEqual(run(null, 3000), []);
  assert.deepEqual(run('foot', 3000), []);
});

test('Übergang: von Hand gewähltes Layout bleibt, bis sich die Situation ändert', () => {
  const { sw, run } = clock();
  run('pilot', 1100);
  sw.manual(); // Nutzer wählt ein anderes Layout
  assert.deepEqual(run('pilot', 10000), []);
  assert.deepEqual(run('eva', 1100), ['eva']);
  // Wahl während der Entprellung erledigt den ausstehenden Übergang
  assert.deepEqual(run('foot', 500), []);
  sw.manual();
  assert.deepEqual(run('foot', 5000), []);
  assert.deepEqual(run('pilot', 1100), ['pilot']);
});

test('Übergang: beim Bearbeiten, mit ungespeicherten Änderungen oder offenem Dialog kein Wechsel, danach schon', () => {
  const { run } = clock();
  run('pilot', 1100);
  assert.deepEqual(run('mining', 5000, { blocked: true }), []);
  assert.deepEqual(run('mining', 0), ['mining']); // Situation weiter anders als zuletzt umgesetzt
  // Während der Sperre zurück zur alten Situation: nichts nachzuholen
  assert.deepEqual(run('pilot', 2000, { blocked: true }), []);
  assert.deepEqual(run('mining', 0, { blocked: true }), []);
  assert.deepEqual(run('mining', 5000), []);
});

test('Übergang: ohne frische Telemetrie (stale, idle, searching, error) kein Wechsel', () => {
  const { run } = clock();
  run('pilot', 1100);
  assert.deepEqual(run('mining', 5000, { live: false }), []);
  // Wieder frisch: Die Entprellung beginnt neu
  assert.deepEqual(run('mining', 900), []);
  assert.deepEqual(run('mining', 200), ['mining']);
});

test('Übergang: wait() meldet, wann nachzusehen ist', () => {
  const sw = createSwitcher({ settleMs: 1000 });
  assert.equal(sw.wait(0), null);
  sw.step({ situation: 'pilot', live: true, blocked: false, now: 0 });
  assert.equal(sw.wait(300), 700);
  assert.equal(sw.step({ situation: 'pilot', live: true, blocked: true, now: 1000 }), null);
  assert.ok(sw.wait(1000) > 0); // gesperrt: wiederholen, auch wenn keine Telemetrie kommt
  assert.equal(sw.step({ situation: 'pilot', live: true, blocked: false, now: 1500 }), 'pilot');
  assert.equal(sw.wait(1500), null);
  sw.reset();
  sw.step({ situation: 'pilot', live: true, blocked: false, now: 2000 });
  assert.equal(sw.step({ situation: 'pilot', live: true, blocked: false, now: 3000 }), 'pilot'); // nach reset gilt sie wieder als Übergang
});

// ---- Lizenz: Der Wechsel ändert nur die Ansicht ----
// Ohne CR: Git legt Textdateien unter Windows je nach Einstellung mit CRLF ab
const src = (name) => readFileSync(new URL(`../src/modules/controls/ui/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('Kein Weg zu press() oder Treiber: autoSwitch.js importiert nichts und sendet nichts', () => {
  const code = src('autoSwitch.js').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(code, /\bimport\b|\brequire\(|\bfetch\(|\bpress\b|\bsend\b|WebSocket|\bapi\b/);
});

test('Kein Weg zu press() oder Treiber: Verdrahtung in index.js blättert nur und holt Layouts nur per GET', () => {
  const index = src('index.js');
  const start = index.indexOf('// ---- Automatisch blättern');
  const end = index.indexOf('const pressLock', start);
  assert.ok(start > 0 && end > start);
  const block = index.slice(start, end).replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(block, /\bpress\(|api\.(send|post|put|patch|del)\b|blink\(|\.click\(/);
  // switchTo und fetchLayout holen nur ein Layout (GET), sie senden nichts an den Treiber
  for (const fn of ['async function switchTo', 'async function fetchLayout']) {
    const at = index.indexOf(fn);
    const body = index.slice(at, index.indexOf('\n  }\n', at));
    assert.doesNotMatch(body, /\bpress\(|api\.send|api\.(post|put|patch|del)\b/, fn);
  }
  // ensureDeck wechselt oder legt ein Layout an, drückt aber nie eine Taste
  const at = index.indexOf('async function ensureDeck');
  const body = index.slice(at, index.indexOf('\n  }\n', at));
  assert.ok(at > 0);
  assert.doesNotMatch(body, /\bpress\(|api\.send|blink\(|\.click\(/);
});

// ---- Seiten im Deck ----
const PAGES = ['pilot', 'ship', 'wep', 'self', 'mine', 'salv', 'scan'];
const pageAt = (s, ids = PAGES) => pickPage(pageSituation(s), s, ids);

test('Auto-Seite: jede Situation hat ihre Seite', () => {
  for (const [s, page] of [
    [seated('pilot', 'flight'), 'pilot'], [seated('crew', 'inactive'), 'ship'], [seated('gunner', 'turret'), 'wep'],
    [snap({ 'actor.locomotion': 'onFoot' }), 'self'], [snap({ 'actor.locomotion': 'eva' }), 'self'],
    [seated('pilot', 'mining'), 'mine'], [seated('pilot', 'salvage'), 'salv'], [seated('pilot', 'scanning'), 'scan'],
  ]) assert.equal(pageAt(s), page);
});

test('Auto-Seite: fehlt die Seite, gilt die des Sitzes, sonst wird nicht geblättert', () => {
  assert.equal(pageAt(seated('gunner', 'mining'), ['pilot', 'wep']), 'wep');
  assert.equal(pageAt(seated('crew', 'inactive'), ['pilot']), 'pilot');
  assert.equal(pageAt(seated('pilot', 'mining'), ['self']), null);
  assert.equal(pickPage(null, null, PAGES), null);
  assert.equal(pickPage('__proto__', snap({ 'actor.crewRole': 'toString' }), PAGES), null);
});

test('Auto-Seite: im Menü, beim Laden, tot und ohne Verbindung bleibt die Seite', () => {
  const pilot = { 'actor.locomotion': 'seated', 'actor.crewRole': 'pilot' };
  assert.equal(pageSituation(snap({ ...pilot, 'game.state': 'inGame' })), 'pilot');
  for (const more of [{ 'game.menuOpen': true }, { 'game.state': 'loading' }, { 'actor.dead': true }]) assert.equal(pageSituation(snap({ ...pilot, ...more })), null, JSON.stringify(more));
  assert.equal(pageSituation(null), null);
});

test('Auto-Seite: nach dem Neuladen gilt die gemerkte Situation nicht als Wechsel', () => {
  const s = createSwitcher();
  s.reset('pilot');
  assert.equal(s.applied(), 'pilot');
  const at = (situation, now) => s.step({ situation, live: true, blocked: false, now });
  assert.deepEqual([at('pilot', 0), at('pilot', SETTLE_MS * 2)], [null, null]);
  at('mining', SETTLE_MS * 3);
  assert.equal(at('mining', SETTLE_MS * 4), 'mining');
});

test('Auto-Seite: Schalter je Profil gemerkt, Standard an, gesperrter Speicher stört nicht', () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const fake = (value) => Object.defineProperty(globalThis, 'localStorage', { value, configurable: true, writable: true });
  try {
    const data = new Map();
    fake({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)) });
    assert.equal(readAutoPage('live'), true);
    storeAutoPage('live', false);
    assert.deepEqual([readAutoPage('live'), readAutoPage('ptu')], [false, true]);
    const no = () => { throw new Error('gesperrt'); };
    fake({ getItem: no, setItem: no });
    assert.equal(readAutoPage('live'), true);
    assert.doesNotThrow(() => storeAutoPage('live', true));
  } finally {
    if (before) Object.defineProperty(globalThis, 'localStorage', before);
    else delete globalThis.localStorage;
  }
});
