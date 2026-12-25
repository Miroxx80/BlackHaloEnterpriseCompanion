// Mitgelieferte Vorlage „Deck“: vollständig, jede Kachel zeichenbar und im Testspiel auslösbar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buttonsOf, parseDeck } from '../dist/modules/controls/deckLayout.js';
import { allButtons, readLayout } from '../dist/modules/controls/layout.js';
import { TINT } from '../src/modules/controls/ui/deck/tokens.js';
import { GRIDS } from '../src/modules/controls/ui/deck/model.js';
import { OFFICIAL_ACTIONS } from './helpers/fakeGame.mjs';
import { deckTemplate, until, withDeckApp } from './helpers/deckApp.mjs';

const DATA = new URL('../src/modules/controls/data/', import.meta.url);
const source = readFileSync(new URL('templates/deck.json', DATA), 'utf8');
const { name, layout } = deckTemplate();
const tiles = Object.entries(layout.tiles);
const official = new Map(OFFICIAL_ACTIONS.map((a) => [a.action_name, a.holdable]));

test('Gültig, unverändert übernommen, heißt „Deck“ und passt weit unter die Grenze von 128 KB', () => {
  assert.equal(name, 'Deck');
  assert.deepEqual(parseDeck(layout), layout);
  assert.ok(source.length < 64 * 1024);
  assert.doesNotMatch(source, /star\s?deck/i);
});

test('Kacheln je Seite und Raster', () => {
  const count = Object.fromEntries(layout.pages.map((p) => [p.id, [p.xl.length, p.compact?.length ?? null]]));
  assert.deepEqual(count, {
    pilot: [32, 15], ship: [25, 14], wep: [25, null], ifcs: [26, null], self: [30, 14], social: [25, 15], mine: [24, 12], salv: [29, 14], scan: [32, 15],
    signal: [16, null], happy: [14, null], hostile: [11, null], mood: [13, null],
  });
  assert.deepEqual(GRIDS, { xl: { cols: 8, rows: 4 }, compact: { cols: 5, rows: 3 } });
  assert.deepEqual(layout.pages.filter((p) => p.folder).map((p) => [p.id, p.parent]), [['signal', 'social'], ['happy', 'social'], ['hostile', 'social'], ['mood', 'social']]);
});

test('Jede XL-Seite trägt Navigation und Status am festen Platz, jede Kachel liegt irgendwo', () => {
  for (const p of layout.pages) {
    const at = Object.fromEntries(p.xl.map(([id, c, r]) => [`${c},${r}`, id]));
    assert.deepEqual([at['0,0'], at['0,1'], at['0,2'], at['0,3'], at['7,3']], [p.folder ? 'folder-back' : 'nav-pilot', 'nav-ship', 'nav-self', 'nav-social', 'status'], p.id);
    if (p.compact) assert.ok(p.compact.some(([id, c, r]) => id === 'status' && c === 4 && r === 2), `${p.id}: Status am Handy`);
  }
  const placed = new Set(layout.pages.flatMap((p) => [...p.xl, ...(p.compact ?? [])].map(([id]) => id)));
  assert.deepEqual(tiles.map(([id]) => id).filter((id) => !placed.has(id)), []);
});

const DANGER = { 'locked-eject': 'v_eject', 'locked-destruct': 'v_self_destruct', 'locked-exit-seat': 'v_emergency_exit', 'locked-jettison': 'v_jettison_volatile_cargo' };

test('Nicht umkehrbare Aktionen: genau vier Kacheln, alle mit danger, keine gesperrte Kachel', () => {
  assert.deepEqual(Object.fromEntries(tiles.filter(([, t]) => t.danger).map(([id, t]) => [id, t.action])), DANGER);
  assert.deepEqual(tiles.filter(([, t]) => t.type === 'locked' || (Object.values(DANGER).includes(t.action) && !t.danger)), []);
});

test('Deck aus 0.4.2: Die vier gesperrten Kacheln werden beim Lesen auslösbar, Name, Aussehen und Plätze bleiben', () => {
  const old = structuredClone(layout);
  for (const id of Object.keys(DANGER)) old.tiles[id] = { type: 'locked', label: `MEIN ${id.length}`, icon: 'eject', style: { face: '#2b3036' } };
  old.tiles.eigene = { type: 'locked', label: 'EIGENE' };
  const now = parseDeck(old);
  for (const [id, action] of Object.entries(DANGER)) assert.deepEqual({ ...now.tiles[id] }, { ...old.tiles[id], type: 'action', action, danger: true });
  assert.equal(now.tiles.eigene.type, 'locked');
  assert.deepEqual(now.pages, parseDeck(layout).pages);
  assert.deepEqual(parseDeck(JSON.parse(JSON.stringify(now))), now, 'nach dem Speichern unverändert');
});

test('Jeder Knopf hat eine offizielle Aktion; gehalten wird nur, was sich halten lässt; Kategorien bekannt', () => {
  const buttons = buttonsOf(layout);
  for (const b of buttons) assert.ok(official.has(b.action), `${b.id}: ${b.action}`);
  assert.deepEqual(buttons.filter((b) => b.held).map((b) => b.label).sort(), ['LIM DN', 'LIM UP', 'PTT', 'PTT PROX', 'SCAN', 'SELF CAM']);
  for (const b of buttons.filter((x) => x.held)) assert.equal(official.get(b.action), true, b.id);
  for (const [id, t] of tiles) if (t.tint) assert.ok(Object.hasOwn(TINT, t.tint), `${id}: ${t.tint}`);
});

test('Tasten und Haltezeiten stammen aus Standard und den anderen Vorlagen, keine ist geraten', () => {
  const known = new Map();
  for (const f of ['layouts/standard', 'templates/kampf', 'templates/mining', 'templates/salvage']) {
    const { name: _, ...free } = JSON.parse(readFileSync(new URL(`${f}.json`, DATA), 'utf8'));
    for (const b of allButtons(readLayout(free))) if (b.action) known.set(b.action, [b.combo.spec, b.hold]);
  }
  // Beide Richtungen von MASTR liegen im Spiel auf der Taste zum Umschalten
  for (const a of ['v_master_mode_set_nav', 'v_master_mode_set_scm']) known.set(a, known.get('v_master_mode_cycle'));
  for (const b of buttonsOf(layout)) assert.deepEqual([b.combo?.spec, b.hold], known.get(b.action) ?? [undefined, undefined], b.id);
});

test('Testspiel: jeder Knopf kommt mit seiner Aktion an, nie als Taste', () => withDeckApp(async ({ api, create, game, keys }) => {
  const { preset } = await create(name, layout);
  const available = await until(async () => {
    const { available: a } = (await api('GET', `/layout?preset=${preset}`)).body;
    return Object.values(a).every((v) => v === true) && a;
  }, 'alle Aktionen verfügbar');
  for (const b of buttonsOf(layout)) {
    assert.equal(available[b.id], true);
    game.triggers.length = 0;
    const r = await api('POST', `/press/${encodeURIComponent(b.id)}?preset=${preset}${b.held ? '&ms=300' : ''}`);
    assert.equal(r.status, 200, `${b.id}: ${JSON.stringify(r.body)}`);
    const hold = official.get(b.action) ? (b.held ? 300 : b.hold) : undefined;
    assert.deepEqual(game.triggers, [{ action_name: b.action, ...(hold ? { hold_ms: hold } : {}) }], b.id);
  }
  assert.deepEqual(keys.log, []);
}, { game: { actions: OFFICIAL_ACTIONS } }));
