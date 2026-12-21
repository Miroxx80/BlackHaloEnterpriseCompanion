// Deck (Layout Version 3): Prüfung, Speicher, REST. Dazu die gemeinsamen Funktionen in ui/deck/model.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buttonsOf, parseDeck, readAnyLayout, TILE_GAUGE_FIELDS, TOGGLE_FIELDS } from '../dist/modules/controls/deckLayout.js';
import { parseLayout } from '../dist/modules/controls/layout.js';
import { createPresetStore } from '../dist/modules/controls/presetStore.js';
import { DECK_FIELDS } from '../dist/modules/controls/telemetry/model.js';
import { FIELD_TILES } from '../src/modules/controls/ui/deck/fields.js';
import { isDeck, pageLit, pageTiles, pressId } from '../src/modules/controls/ui/deck/model.js';
import { deckOf, deckTemplate, withDeckApp } from './helpers/deckApp.mjs';

const GEAR = { type: 'toggle', label: 'GEAR', field: 'vehicle.gear', action: 'v_toggle_landing_system', key: 'n' };
const LOCKED = { type: 'locked', label: 'EJECT', icon: 'eject', tint: 'seat_general' };
/** Eine Kachel jeder Art mit allen Feldern. */
const ALL = {
  gear: GEAR,
  gimbal: { type: 'toggle', label: 'GIMBAL', field: 'weapons.gimbalsLocked', invert: true, action: 'v_weapon_gimbals_state_toggle' },
  scan: { type: 'action', label: 'SCAN', icon: 'scan', tint: 'scanning', action: 'v_scanning_trigger_scan', press: 'held' },
  ping: { type: 'action', label: 'PING', action: 'v_invoke_ping', key: 'tab', hold: 1000 },
  eject: LOCKED,
  nav: { type: 'page', label: 'A', page: 'a', arrow: true },
  dir: { type: 'folder', label: 'MEHR', page: 'b', icon: 'hand' },
  back: { type: 'folder', label: 'A', page: 'a', back: true },
  hit: { type: 'lamp', label: 'HIT', lamp: 'hit' },
  hull: { type: 'gauge', label: 'HULL', field: 'vehicle.health', view: 'bar' },
  master: { type: 'master', label: 'MASTR', action: 'v_master_mode_set_nav', key: 'b', hold: 500, actionNav: 'v_master_mode_set_scm' },
  oper: { type: 'operator', label: 'OPER', action: 'v_operator_mode_cycle_forward' },
  qd: { type: 'quantum', label: 'QDRIVE', action: 'v_toggle_qdrive_engagement' },
  boost: { type: 'boost', label: 'BOOST' }, mission: { type: 'mission', label: 'MISSION' }, status: { type: 'status', label: 'STATUS' },
};
const DECK = {
  version: 3, kind: 'deck', tiles: ALL,
  pages: [
    { id: 'a', label: 'A', xl: Object.keys(ALL).map((id, i) => [id, i % 8, Math.floor(i / 8)]), compact: [['gear', 0, 0], ['nav', 4, 2]] },
    { id: 'b', label: 'B', parent: 'a', folder: true, xl: [['back', 0, 0]] },
    { id: 'c', label: 'C', parent: 'a', xl: [['gear', 7, 3]] },
  ],
};
const one = (tile) => deckOf({ t: tile });

test('Gültiges Deck mit jeder Kachelart übersteht Prüfen, Speichern und Lesen unverändert', () => withDeckApp(async ({ api, create, root, connect }) => {
  assert.deepEqual(parseDeck(DECK), DECK);
  const ws = await connect();
  const made = await create('Mein Deck', DECK);
  assert.deepEqual(made.layout, DECK);
  assert.deepEqual(made.presets, [{ id: 'standard', name: 'Standard' }, { id: made.preset, name: 'Mein Deck', kind: 'deck' }]);
  const file = join(root, 'controls', 'presets-live', `${made.preset}.json`);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { name: 'Mein Deck', ...DECK });

  const changed = { ...DECK, tiles: { ...ALL, gear: { ...GEAR, label: 'FAHRWERK', key: 'alt+n' } } };
  const put = await api('PUT', `/layout?preset=${made.preset}`, { layout: changed, rev: made.rev });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.equal(put.body.layout.tiles.gear.key, 'lalt+n', 'Tastenname in Normalform');
  assert.equal((await api('PUT', `/layout?preset=${made.preset}`, { layout: DECK, rev: made.rev })).status, 409, 'Konflikt wie beim freien Layout');
  assert.equal((await api('PATCH', `/layouts/${made.preset}`, { name: 'Anders' })).body.presets[1].kind, 'deck');
  assert.deepEqual((await api('GET', `/layout?preset=${made.preset}`)).body.layout, put.body.layout);
  // Verfügbarkeit je press-ID, auch für die zweite Aktion von MASTR
  assert.deepEqual(Object.keys(put.body.available).sort(), ['gear', 'gimbal', 'master', 'master:nav', 'oper', 'ping', 'qd', 'scan']);
  assert.ok(ws.of('layouts').length >= 2);
}));

test('Ungültiges ergibt 400 mit deutscher Meldung und legt nichts an', () => withDeckApp(async ({ api, root }) => {
  const page = (more) => ({ version: 3, kind: 'deck', tiles: { gear: GEAR, hit: ALL.hit }, pages: [{ id: 'a', label: 'A', xl: [], ...more }] });
  const bad = [
    [one({ ...GEAR, action: 'v_eject' }), /"v_eject" ist gesperrt/],
    [one({ ...GEAR, action: 'V_Self_Destruct' }), /gesperrt/],
    [one({ type: 'action', label: 'X', action: 'v_EmergencyExit_now' }), /gesperrt/],
    [one({ ...ALL.master, actionNav: 'v_jettison_volatile_cargo' }), /gesperrt/],
    [one({ ...LOCKED, action: 'v_lights' }), /Kachel "t": eine gesperrte Kachel hat kein Feld "action"/],
    [one({ ...LOCKED, key: 'n' }), /gesperrte Kachel hat kein Feld "key"/],
    [one({ ...LOCKED, press: 'held' }), /gesperrte Kachel/],
    [one({ type: 'status', label: 'S', action: 'v_lights' }), /"action" gibt es bei "status" nicht/],
    [one({ type: 'kreis', label: 'S' }), /type muss/],
    [one({ ...GEAR, field: 'actor.balance' }), /field "actor.balance" ist nicht erlaubt/],
    [one({ type: 'toggle', label: 'X' }), /field/],
    [one({ ...ALL.hull, view: 'torte' }), /view/],
    [one({ ...ALL.hit, lamp: 'motor' }), /lamp/],
    [one({ ...GEAR, key: 'alt+f4' }), /gesperrt: Windows/],
    [one({ ...GEAR, hold: 20000 }), /hold/],
    [one({ ...ALL.scan, press: 'long' }), /press/],
    [one({ ...ALL.scan, hold: 100 }), /schließen sich aus/],
    [one({ ...GEAR, label: '' }), /label/],
    [one({ type: 'page', label: 'X', page: 'weg' }), /Seite "weg" gibt es nicht/],
    [deckOf({ 'a b': GEAR }), /id muss/],
    [page({ xl: [['gear', 0, 0], ['hit', 0, 0]] }), /Seite #1 \("a"\): xl: Platz 0,0 ist doppelt/],
    [page({ xl: [['gear', 0, 0], ['gear', 1, 0]] }), /doppelt auf der Seite/],
    [page({ xl: [['gear', 8, 0]] }), /außerhalb des Rasters \(8 × 4\)/],
    [page({ xl: [['gear', 0, 4]] }), /außerhalb/],
    [page({ xl: [['gear', -1, 0]] }), /außerhalb/],
    [page({ xl: [['gear', 0.5, 0]] }), /außerhalb/],
    [page({ compact: [['gear', 5, 0]] }), /außerhalb des Rasters \(5 × 3\)/],
    [page({ xl: [['nix', 0, 0]] }), /Kachel "nix" gibt es nicht/],
    [page({ xl: [['constructor', 0, 0]] }), /gibt es nicht/],
    [page({ xl: [['gear', 0]] }), /Ein Platz ist/],
    [page({ parent: 'weg' }), /parent/],
    [{ ...DECK, pages: [DECK.pages[0], DECK.pages[0]] }, /doppelt/],
    [{ ...DECK, pages: [] }, /mindestens einer Seite/],
    [{ ...DECK, pages: Array.from({ length: 17 }, (_, i) => ({ id: `p${i}`, label: 'P', xl: [] })) }, /Höchstens 16 Seiten/],
    [deckOf(Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`t${i}`, GEAR])), { pages: [{ id: 'a', label: 'A', xl: [] }] }), /Höchstens 200 Kacheln/],
    [{ ...DECK, version: 2 }, /version muss 3/],
    [{ ...DECK, kind: 'tafel' }, /kind muss "deck"/],
    [{ ...DECK, tiles: [] }, /tiles/],
  ];
  for (const [layout, message] of bad) {
    const r = await api('POST', '/layouts', { name: 'X', layout });
    assert.equal(r.status, 400, `${message}: ${JSON.stringify(r.body).slice(0, 200)}`);
    assert.match(r.body.error, message);
  }
  assert.equal(existsSync(join(root, 'controls', 'presets-live')), false);
}));

test('Standard wird nie ein Deck, Deck und freie Fläche wechseln nicht ineinander', () => withDeckApp(async ({ api, create, root }) => {
  const free = { version: 2, items: [{ type: 'button', id: 'a', label: 'A' }] };
  const { rev, layout } = (await api('GET', '/layout')).body;
  const r = await api('PUT', '/layout', { layout: DECK, rev });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /„Standard“ kann kein Deck sein/);
  assert.equal(existsSync(join(root, 'controls', 'layout-live.json')), false);
  assert.deepEqual((await api('GET', '/layout')).body.layout, layout);

  const deck = await create('Deck', DECK);
  const loose = await create('Frei', free);
  for (const [made, other] of [[deck, free], [loose, DECK]]) {
    const put = await api('PUT', `/layout?preset=${made.preset}`, { layout: other, rev: made.rev });
    assert.equal(put.status, 400);
    assert.match(put.body.error, /nicht ineinander umwandeln/);
  }
}));

test('Speicher: Deck von Hand in der Standard-Datei gilt als ungültig; eigenes Deck wird gelesen, ein kaputtes aus der Sicherung', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bh-deckstore-'));
  const dir = join(dataDir, 'presets-live');
  mkdirSync(dir);
  const put = (f, v) => writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v));
  put(join(dataDir, 'layout-live.json'), DECK);
  put(join(dir, '00000001.json'), { name: 'Gut', ...DECK });
  put(join(dir, '00000002.json'), '{');
  put(join(dir, '00000002.json.bak'), { name: 'Sicher', ...DECK });
  put(join(dir, '00000003.json'), { name: 'Zukunft', version: 4, kind: 'deck' });
  const warns = [];
  const template = parseLayout({ version: 2, items: [] });
  const store = createPresetStore({ dataDir, profile: 'live', template, log: { warn: (m) => warns.push(m) } });
  assert.equal(store.standard.get(), template);
  assert.deepEqual(store.list(), [{ id: 'standard', name: 'Standard' }, { id: '00000001', name: 'Gut', kind: 'deck' }, { id: '00000002', name: 'Sicher', kind: 'deck' }]);
  assert.ok(warns.some((w) => /„Standard“ kann kein Deck sein/.test(w)));
});

test('Kacheln mit den Namen eingebauter Objektfelder bleiben gewöhnliche Kacheln', () => {
  const deck = parseDeck(JSON.parse('{"version":3,"kind":"deck","tiles":{"__proto__":{"type":"boost","label":"B"}},"pages":[{"id":"a","label":"A","xl":[["__proto__",0,0]]}]}'));
  assert.deepEqual(Object.keys(deck.tiles), ['__proto__']);
  assert.equal(Object.getPrototypeOf(deck.tiles), Object.prototype);
});

test('Knöpfe: nur Kacheln, die etwas senden können; MASTR hat zwei', () => {
  const buttons = Object.fromEntries(buttonsOf(readAnyLayout(DECK)).map((b) => [b.id, [b.action, b.combo?.spec, b.hold, b.held]]));
  assert.deepEqual(buttons, {
    gear: ['v_toggle_landing_system', 'n', undefined, undefined],
    gimbal: ['v_weapon_gimbals_state_toggle', undefined, undefined, undefined],
    scan: ['v_scanning_trigger_scan', undefined, undefined, true],
    ping: ['v_invoke_ping', 'tab', 1000, undefined],
    master: ['v_master_mode_set_nav', 'b', 500, undefined],
    'master:nav': ['v_master_mode_set_scm', 'b', 500, undefined],
    oper: ['v_operator_mode_cycle_forward', undefined, undefined, undefined],
    qd: ['v_toggle_qdrive_engagement', undefined, undefined, undefined],
  });
});

test('Feldlisten passen zu den Zeichenfunktionen und zur Telemetrie', () => {
  assert.deepEqual([...TILE_GAUGE_FIELDS].sort(), [...FIELD_TILES].sort());
  for (const f of [...TOGGLE_FIELDS, ...TILE_GAUGE_FIELDS]) assert.ok(DECK_FIELDS.includes(f), f);
});

test('model.js: Raster je Gerät, leuchtende Seiten-Kachel, press-ID von MASTR', () => {
  assert.equal(isDeck(DECK), true);
  for (const v of [null, undefined, { version: 2, items: [] }]) assert.equal(isDeck(v), false);
  assert.deepEqual(pageTiles(DECK, 'a', 'compact'), { grid: 'compact', tiles: [{ id: 'gear', col: 0, row: 0, tile: GEAR }, { id: 'nav', col: 4, row: 2, tile: ALL.nav }] });
  assert.deepEqual(pageTiles(DECK, 'c', 'compact'), { grid: 'xl', tiles: [{ id: 'gear', col: 7, row: 3, tile: GEAR }] });
  assert.deepEqual(pageTiles(DECK, 'weg', 'xl').tiles, []);
  assert.deepEqual([pageLit(DECK, 'a', 'a'), pageLit(DECK, 'c', 'a'), pageLit(DECK, 'b', 'a'), pageLit(DECK, 'a', 'c')], [true, true, false, false]);
  assert.deepEqual([pressId('master', ALL.master, 'nav'), pressId('master', ALL.master, 'scm'), pressId('master', ALL.master, undefined), pressId('gear', GEAR, 'nav')], ['master:nav', 'master', 'master', 'gear']);
});

test('Vorlage „Deck“: anlegen wie die anderen, Standard bleibt, übersteht einen Neustart', async () => {
  let root;
  let id;
  await withDeckApp(async (t) => {
    root = t.root;
    const { templates } = (await t.api('GET', '/layouts/templates')).body;
    const deck = templates.find((x) => x.id === 'deck');
    assert.deepEqual(deck, { id: 'deck', ...deckTemplate() });
    const made = await t.create(deck.name, deck.layout);
    id = made.preset;
    assert.deepEqual(made.layout, deck.layout);
    assert.equal((await t.api('GET', '/layout')).body.preset, 'standard');
  });
  await withDeckApp(async ({ api }) => {
    const { preset, layout, presets } = (await api('GET', `/layout?preset=${id}`)).body;
    assert.deepEqual([preset, layout, presets[1]], [id, deckTemplate().layout, { id, name: 'Deck', kind: 'deck' }]);
  }, { root });
});
