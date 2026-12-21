// Form der Deck-Fläche, Reiter, Plätze und Änderungen beim Bearbeiten (DOM-frei).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cellsOf, MIN_TILE, neighbour, pickShape, tabFor, tabsOf, targetOf, validView } from '../dist/modules/controls/ui/deck/shape.js';
import { changedTile, clearPlace, restorePlace, sameDeck, setTile, templateAt, templateTile, uses } from '../dist/modules/controls/ui/deck/edit.js';
import { deckTemplate } from './helpers/deckApp.mjs';

const deck = () => deckTemplate().layout;
const XL = { grid: 'xl', cols: 8, rows: 4, turned: false };
const XL_TURNED = { grid: 'xl', cols: 4, rows: 8, turned: true };
const COMPACT = { grid: 'compact', cols: 3, rows: 5, turned: true };

test('Form: großes Raster quer und hoch, am Handy das kleine, nie unter 44 px', () => {
  const shape = (w, h, only) => { const { grid, cols, rows } = pickShape(w, h, only); return [grid, cols, rows]; };
  assert.deepEqual(shape(1650, 950), ['xl', 8, 4]);
  assert.deepEqual(shape(680, 1150), ['xl', 4, 8]);
  assert.deepEqual(shape(366, 640), ['compact', 3, 5]);
  assert.deepEqual(shape(680, 370), ['compact', 5, 3]);
  assert.deepEqual(shape(366, 640, 'xl'), ['xl', 4, 8], 'festgehalten beim Bearbeiten');
  assert.equal(pickShape(50, 50).size, MIN_TILE);
  const s = pickShape(1650, 950);
  assert.ok(s.cols * s.size + (s.cols - 1) * s.gap <= 1650);
});

test('Reiter: neun Seiten, am Handy zusätzlich COMMS; Ordner führen dorthin zurück', () => {
  const d = deck();
  const nine = ['PILOT', 'SHIP', 'WEP', 'IFCS', 'SELF', 'SOCIAL', 'MINE', 'SALV', 'SCAN'];
  assert.deepEqual(tabsOf(d, 'xl').map((t) => t.label), nine);
  assert.deepEqual(tabsOf(d, 'compact').map((t) => t.label), [...nine.slice(0, 6), 'COMMS', ...nine.slice(6)]);
  const folder = d.pages.find((p) => p.folder);
  assert.equal(tabFor(d, folder.id, 'xl'), 'social');
  assert.equal(tabFor(d, folder.id, 'compact'), 'social+');
  const back = d.tiles['folder-back'];
  assert.deepEqual([targetOf(d, back, 'xl'), targetOf(d, back, 'compact')], ['social', 'social+']);
  assert.equal(validView(d, 'social+', 'xl'), 'social');
  assert.equal(validView(d, 'weg', 'xl'), d.pages[0].id);
  assert.equal(validView(d, null, 'xl'), d.pages[0].id);
  assert.equal(neighbour(d, 'pilot', 'xl', -1), 'scan', 'geht im Kreis');
  assert.equal(neighbour(d, 'social', 'compact', 1), 'social+');
});

test('Plätze: jede Ansicht passt ins Raster, kein Platz doppelt, gedreht bleibt der Platz im Layout gleich', () => {
  const d = deck();
  for (const page of d.pages) {
    for (const shape of [XL, XL_TURNED, COMPACT]) {
      const { cells, empty, free } = cellsOf(d, page.id, shape);
      const spots = [...cells, ...empty].map((c) => `${c.col},${c.row}`);
      assert.equal(new Set(spots).size, spots.length, page.id);
      assert.ok(cells.every((c) => c.tile && c.col < shape.cols && (free || c.row < shape.rows)), page.id);
      if (!free) assert.equal(spots.length, shape.cols * shape.rows);
    }
  }
  const at = (shape) => cellsOf(d, 'pilot', shape).cells.find((c) => c.id === 'gear');
  assert.deepEqual(at(XL).at, at(XL_TURNED).at);
  assert.deepEqual([at(XL).col, at(XL).row], [at(XL_TURNED).row, at(XL_TURNED).col]);
});

test('Ansicht COMMS am Handy: Kacheln der Reihe nach, ohne Seiten-Kacheln, kein freier Platz zum Füllen', () => {
  const { free, cells, empty } = cellsOf(deck(), 'social+', COMPACT);
  assert.equal(free, true);
  assert.deepEqual(empty, []);
  assert.ok(cells.some((c) => c.id === 'folder-signal') && cells.every((c) => c.tile.type !== 'page'));
});

test('Bearbeiten: Feld ändern und leeren, das alte Deck bleibt unberührt', () => {
  const d = deck();
  const before = JSON.stringify(d);
  const tile = changedTile(d.tiles.ping, { label: 'X', key: '', fremd: 1 });
  assert.equal(tile.label, 'X');
  assert.equal('key' in tile, false);
  assert.equal('fremd' in tile, false);
  assert.equal(tile.icon, d.tiles.ping.icon);
  const next = setTile(d, 'ping', tile);
  assert.equal(next.tiles.ping.label, 'X');
  assert.equal(sameDeck(d, next), false);
  assert.equal(JSON.stringify(d), before);
  assert.ok(uses(d, 'ping') > 1);
});

test('Bearbeiten: Platz leeren gilt nur auf dieser Seite, Zurückholen stellt den alten Stand her', () => {
  const d = deck();
  const cell = cellsOf(d, 'pilot', XL).cells.find((c) => c.id === 'ping');
  const place = { page: 'pilot', grid: 'xl', at: cell.at };
  assert.equal(templateAt(d, d, place), null, 'belegt');
  const cleared = clearPlace(d, place);
  assert.equal(cellsOf(cleared, 'pilot', XL).cells.some((c) => c.id === 'ping'), false);
  assert.deepEqual(cleared.pages.find((p) => p.id === 'pilot').compact, d.pages.find((p) => p.id === 'pilot').compact);
  assert.deepEqual(cleared.pages.slice(1), d.pages.slice(1));
  assert.equal(templateAt(cleared, d, place).id, 'ping');
  assert.equal(sameDeck(restorePlace(cleared, d, place), d), true);
  assert.equal(restorePlace(cleared, null, place), cleared, 'ohne Vorlage');
  assert.equal(templateTile(d, 'constructor', { type: 'action' }), null);
  assert.equal(templateTile(d, 'ping', { type: 'toggle' }), null, 'andere Art');
});

// ---------- Katalog für freie Plätze ----------
import { catalog, placeTile } from '../dist/modules/controls/ui/deck/edit.js';
test('Katalog: alle Kacheln von Deck und Vorlage, die auf dieser Seite fehlen, Deck vor Vorlage', () => {
  const deck = {
    version: 3, kind: 'deck', tiles: { a: { type: 'locked', label: 'ALPHA' }, b: { type: 'locked', label: 'BETA' } },
    pages: [{ id: 'p', label: 'P', xl: [['a', 0, 0]] }, { id: 'q', label: 'Q', xl: [['b', 0, 0]] }],
  };
  const template = { ...deck, tiles: { ...deck.tiles, b: { type: 'locked', label: 'ALT' }, c: { type: 'locked', label: 'CHARLIE' }, go: { type: 'page', label: 'GO', page: 'fehlt' }, nav: { type: 'page', label: 'NAV', page: 'q', arrow: true } } };
  const at = { page: 'p', grid: 'xl', at: [3, 3] };
  assert.deepEqual(catalog(deck, template, at).map((c) => [c.id, c.tile.label]), [['b', 'BETA'], ['c', 'CHARLIE'], ['nav', 'NAV']], 'a liegt schon da, go zeigt auf eine fehlende Seite');
  assert.deepEqual(catalog(deck, null, at).map((c) => c.id), ['b'], 'ohne Vorlage nur das Deck');
});

test('placeTile: Kachel aus dem Katalog legen, das alte Deck bleibt, belegte Plätze und Unbekanntes ändern nichts', () => {
  const deck = {
    version: 3, kind: 'deck', tiles: { a: { type: 'locked', label: 'ALPHA' } },
    pages: [{ id: 'p', label: 'P', xl: [['a', 0, 0]] }],
  };
  const template = { ...deck, tiles: { ...deck.tiles, c: { type: 'locked', label: 'CHARLIE' } } };
  const at = (xy) => ({ page: 'p', grid: 'xl', at: xy });
  const next = placeTile(deck, template, 'c', at([3, 3]));
  assert.deepEqual(next.pages[0].xl, [['a', 0, 0], ['c', 3, 3]]);
  assert.equal(next.tiles.c.label, 'CHARLIE');
  assert.equal(Object.hasOwn(deck.tiles, 'c'), false);
  assert.equal(placeTile(deck, template, 'c', at([0, 0])), deck, 'Platz belegt');
  assert.equal(placeTile(deck, template, 'a', at([3, 3])), deck, 'liegt schon auf der Seite');
  assert.equal(placeTile(deck, template, 'zz', at([3, 3])), deck, 'unbekannt');
});

// ---------- Eigene Kacheln ----------
import { parseDeck, TOGGLE_FIELDS } from '../dist/modules/controls/deckLayout.js';
import { OWN_KINDS, TOGGLE_FIELD_LIST, ownFields, ownTile } from '../dist/modules/controls/ui/deck/own.js';
import { placeNew } from '../dist/modules/controls/ui/deck/edit.js';
const bare = () => ({ version: 3, kind: 'deck', tiles: { a: { type: 'locked', label: 'ALPHA' } }, pages: [{ id: 'p', label: 'P', xl: [['a', 0, 0]] }] });

test('Eigene Kacheln: die Auswahl des Dialogs gleicht den Feldern des Servers', () => {
  assert.deepEqual([...TOGGLE_FIELD_LIST], [...TOGGLE_FIELDS]);
  const { toggle, gauge } = ownFields();
  assert.equal(toggle.length, TOGGLE_FIELDS.length);
  assert.ok(gauge.length > 10 && [...toggle, ...gauge].every(([value, name]) => value && name && !/^vehicle\.|^actor\./.test(name)), 'jedes Feld hat einen Namen');
});

test('ownTile: Taste, Schalter und Anzeige, die der Server liest', () => {
  const deck = bare();
  const at = { page: 'p', grid: 'xl', at: [2, 1] };
  for (const [spec, shape] of [
    [{ kind: 'action', label: ' RAMPE ' }, { type: 'action', label: 'RAMPE' }],
    [{ kind: 'toggle', label: 'ENG', field: 'vehicle.power.engines' }, { type: 'toggle', label: 'ENG', field: 'vehicle.power.engines' }],
    [{ kind: 'gauge', label: 'HULL', field: 'vehicle.health', view: 'ring' }, { type: 'gauge', label: 'HULL', field: 'vehicle.health', view: 'ring' }],
    [{ kind: 'gauge', label: 'SPEED', field: 'vehicle.speed', view: 'quatsch' }, { type: 'gauge', label: 'SPEED', field: 'vehicle.speed', view: 'monitor' }],
  ]) {
    const made = ownTile(deck, spec);
    assert.deepEqual(made.tile, shape);
    const next = placeNew(deck, made.id, made.tile, at);
    assert.deepEqual(next.pages[0].xl.at(-1), [made.id, 2, 1]);
    assert.doesNotThrow(() => parseDeck(next), spec.kind);
  }
  assert.equal(Object.keys(deck.tiles).length, 1, 'das alte Deck bleibt');
});

test('ownTile: unvollständige Angaben, unbekannte Felder und vergebene IDs', () => {
  const deck = bare();
  assert.equal(ownTile(deck, { kind: 'action', label: '  ' }), null);
  assert.equal(ownTile(deck, { kind: 'action', label: 'x'.repeat(41) }), null);
  assert.equal(ownTile(deck, { kind: 'toggle', label: 'X', field: 'vehicle.speed' }), null, 'Geschwindigkeit ist kein Schalter-Feld');
  assert.equal(ownTile(deck, { kind: 'gauge', label: 'X', field: 'quatsch' }), null);
  assert.equal(ownTile(deck, { kind: 'wasser', label: 'X' }), null);
  const first = ownTile(deck, { kind: 'action', label: 'A' });
  const taken = placeNew(deck, first.id, first.tile, { page: 'p', grid: 'xl', at: [1, 0] });
  assert.equal(ownTile(taken, { kind: 'action', label: 'B' }).id, 'own-action-2');
  assert.equal(placeNew(taken, first.id, first.tile, { page: 'p', grid: 'xl', at: [3, 0] }), taken, 'ID vergeben');
  assert.equal(placeNew(deck, first.id, first.tile, { page: 'p', grid: 'xl', at: [0, 0] }), deck, 'Platz belegt');
  assert.equal(placeNew(deck, first.id, first.tile, { page: 'zz', grid: 'xl', at: [1, 0] }), deck, 'Seite unbekannt');
  assert.deepEqual(OWN_KINDS.map(([type]) => type), ['action', 'toggle', 'gauge']);
});
