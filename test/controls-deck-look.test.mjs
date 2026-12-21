// Deck: eigenes Aussehen der Kacheln (Hintergrund, Rand, Leuchten) und Verschieben oder Tauschen beim Bearbeiten.
// Alles ohne Browser: look.js und edit.js sind rein, die Prüfung läuft wie auf dem Server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDeck } from '../dist/modules/controls/deckLayout.js';
import { COLORS } from '../src/modules/controls/ui/deck/tokens.js';
import { decorate, EDGE_UNITS } from '../src/modules/controls/ui/deck/look.js';
import { changedTile, moveTile, moveTileAcross, sameDeck } from '../src/modules/controls/ui/deck/edit.js';
import { createMemory, drawTile } from '../src/modules/controls/ui/deck/view.js';
import { contrast } from '../src/modules/controls/ui/style.js';
import { deckOf, deckTemplate } from './helpers/deckApp.mjs';

const GEAR = { type: 'toggle', label: 'GEAR', field: 'vehicle.gear', action: 'v_toggle_landing_system', key: 'n' };
const ping = { type: 'action', label: 'PING', action: 'v_invoke_ping', key: 'tab' };
const raw = (tiles) => ({ version: 3, kind: 'deck', tiles, pages: [{ id: 'a', label: 'A', xl: Object.keys(tiles).map((id, i) => [id, i, 0]) }] });
const GROUND = (fill) => `<rect width="144" height="144" fill="${fill}"/>`;
const plain = GROUND(COLORS.ground) + '<text x="72" y="80" font-size="20" fill="#eaf4ff" text-anchor="middle">PING</text>';

// ---------- Prüfung ----------
test('style: an jeder Art von Kachel erlaubt, in Normalform gespeichert', () => {
  const style = { border: 'dashed', width: 'thick', edge: '#4FB3FF', glow: true, face: '#1B2A41' };
  const deck = parseDeck(raw({ gear: { ...GEAR, style }, ping: { ...ping, style: { face: '#2b3036' } }, eject: { type: 'locked', label: 'EJECT', style: { edge: '#e5484d' } } }));
  assert.deepEqual(deck.tiles.gear.style, { border: 'dashed', width: 'thick', edge: '#4fb3ff', glow: true, face: '#1b2a41' });
  assert.deepEqual(deck.tiles.ping.style, { face: '#2b3036' });
  assert.deepEqual(deck.tiles.eject.style, { edge: '#e5484d' });
  assert.deepEqual(parseDeck(JSON.parse(JSON.stringify(deck))), deck, 'erneutes Lesen ändert nichts');
});

test('style: Standardwerte und leere Angaben fallen weg, Tasten und Aktionen bleiben unberührt', () => {
  const deck = parseDeck(raw({ gear: { ...GEAR, style: { border: 'solid', width: 'thin' } }, ping }));
  assert.equal(Object.hasOwn(deck.tiles.gear, 'style'), false);
  assert.equal(deck.tiles.gear.key, 'n');
  assert.equal(deck.tiles.gear.action, 'v_toggle_landing_system');
});

test('style: unbekannte Felder, falsche Farben und „charge“ werden abgelehnt', () => {
  for (const style of [{ glow: 'yes' }, { face: 'red' }, { edge: '#12345' }, { face: 'javascript:1' }, { charge: '#ffffff' }, { dash: 1 }, [], 'x', null, { border: 'dotted' }]) {
    assert.throws(() => parseDeck(raw({ gear: { ...GEAR, style } })), /style|Kachel/, JSON.stringify(style));
  }
});

test('Die Vorlage bleibt ohne eigenes Aussehen und gültig', () => {
  const { layout } = deckTemplate();
  assert.equal(Object.values(layout.tiles).some((t) => t.style), false);
  assert.deepEqual(parseDeck(JSON.parse(JSON.stringify(layout))), layout);
});

// ---------- Zeichnen ----------
test('decorate: ohne style bleibt alles, wie es war', () => {
  assert.equal(decorate(plain, undefined, 'action'), plain);
  assert.equal(decorate(plain, null, 'action'), plain);
  assert.equal(decorate(plain, {}, 'action'), plain);
});

test('decorate: Hintergrund ersetzt den Grund, ein Rand liegt darüber', () => {
  const out = decorate(plain, { face: '#1b2a41', edge: '#4fb3ff' }, 'action');
  assert.ok(out.startsWith(GROUND('#1b2a41')), 'neuer Grund ganz unten');
  assert.ok(!out.includes(COLORS.ground));
  assert.ok(out.includes(`stroke="#4fb3ff" stroke-width="${EDGE_UNITS.thin}"`));
  assert.ok(out.indexOf('<text') < out.indexOf('stroke="#4fb3ff"'), 'Rand über dem Inhalt');
  assert.equal(decorate(plain, { face: '#1b2a41' }, 'action').includes('stroke-width'), false, 'nur Hintergrund: kein Rand');
});

test('decorate: Randart, Stärke und Leuchten', () => {
  const dashed = decorate(plain, { border: 'dashed', width: 'medium', edge: '#4cc96f' }, 'action');
  assert.ok(dashed.includes('stroke-dasharray'));
  assert.ok(dashed.includes(`stroke-width="${EDGE_UNITS.medium}"`));
  const striped = decorate(plain, { border: 'striped', edge: '#f5d547' }, 'action');
  assert.ok(striped.includes('<pattern id="dk-st-f5d547"') && striped.includes('stroke="url(#dk-st-f5d547)"'));
  const glow = decorate(plain, { glow: true, edge: '#e5484d' }, 'action');
  assert.equal(glow.split('stroke-opacity').length - 1, 8, 'acht Stufen nach innen');
  assert.ok(decorate(plain, { glow: true }, 'action').includes(`stroke="${COLORS.label}"`), 'ohne Randfarbe die Standardfarbe');
  assert.ok(EDGE_UNITS.thin < EDGE_UNITS.medium && EDGE_UNITS.medium < EDGE_UNITS.thick);
});

test('decorate: Schrift bleibt lesbar, helle Schrift auf hellem Grund wird dunkel, gute Farben bleiben', () => {
  const light = decorate(plain, { face: '#ece9e2' }, 'action');
  assert.ok(light.includes('fill="#000000"'), 'heller Grund: dunkle Schrift');
  assert.ok(!light.includes('#eaf4ff'));
  const dark = decorate(plain, { face: '#1b2a41' }, 'action');
  assert.ok(dark.includes('#eaf4ff'), 'dunkler Grund: Schrift behält ihre Farbe');
  for (const face of ['#2b3036', '#ece9e2', '#f5d547', '#4a1d24', '#4fb3ff']) {
    const texts = [...decorate(plain, { face }, 'action').matchAll(/<text[^>]*fill="(#[0-9a-f]{6})"/g)];
    assert.ok(texts.length > 0);
    for (const [, color] of texts) assert.ok(contrast(color, face) >= 3, `${color} auf ${face}`);
  }
});

test('decorate: Schalter behalten ihre Schrift auf der dunklen Tastenkappe, auch auf hellem Hintergrund', () => {
  const cap = GROUND(COLORS.ground) + '<rect x="26" y="38" width="92" height="84" rx="7" fill="url(#dk-cap)"/><text x="72" y="80" font-size="30" fill="#4cd96a" text-anchor="middle">GEAR</text>';
  const out = decorate(cap, { face: '#ece9e2' }, 'toggle');
  assert.ok(out.includes('fill="#4cd96a"'), 'grüne Schrift bleibt, die Kappe ist dunkel');
  assert.ok(out.startsWith(GROUND('#ece9e2')));
});

test('decorate: schreibt nie einen Wert von außen ins SVG', () => {
  const evil = '"><script>alert(1)</script>';
  const out = decorate(plain, { face: evil, edge: evil, border: evil, width: evil }, 'action');
  assert.ok(!out.includes('script') && !out.includes('alert'));
});

test('drawTile: eigenes Aussehen erscheint, Zustände haben Vorrang, ohne Aussehen ändert sich nichts', () => {
  const deck = deckOf({ gear: GEAR });
  const env = (veil) => ({ deck, view: 'a', snapshot: null, online: true, veil, compact: false, memory: createMemory({ tiles: {} }), date: 0, usesActions: true, statusView: 'mark' });
  const before = drawTile('gear', GEAR, env(null)).html;
  const styled = drawTile('gear', { ...GEAR, style: { face: '#1b2a41', edge: '#4fb3ff', glow: true } }, env(null)).html;
  assert.notEqual(styled, before);
  assert.ok(styled.includes('#1b2a41') && styled.includes('#4fb3ff'));
  assert.equal(drawTile('gear', { ...GEAR, style: undefined }, env(null)).html, before);
  const offline = drawTile('gear', { ...GEAR, style: { face: '#1b2a41', edge: '#4fb3ff' } }, env('offline')).html;
  assert.ok(offline.includes('dk-veil') && offline.includes('OFFLINE'), 'OFFLINE liegt über dem eigenen Aussehen');
  assert.ok(offline.indexOf('#4fb3ff') < offline.indexOf('OFFLINE'));
});

// ---------- Ändern im Dialog ----------
test('changedTile: style setzen, ändern und entfernen, der Rest bleibt', () => {
  const style = { face: '#1b2a41' };
  const set = changedTile(GEAR, { label: 'GEAR', style });
  assert.deepEqual(set.style, style);
  assert.equal(set.key, 'n');
  assert.equal(Object.hasOwn(changedTile(set, { style: undefined }), 'style'), false);
  assert.deepEqual(changedTile(set, { label: 'LDG' }).style, style, 'ohne style im Dialog bleibt es');
  const a = deckOf({ gear: GEAR });
  assert.equal(sameDeck(a, { ...a, tiles: { gear: set } }), false);
});

// ---------- Verschieben und Tauschen ----------
const GRID = { cols: 8, rows: 4 };
const place = (at, extra = {}) => ({ page: 'a', grid: 'xl', at, ...extra });
function sample() {
  return {
    version: 3, kind: 'deck', tiles: { gear: GEAR, ping, eject: { type: 'locked', label: 'EJECT' } },
    pages: [
      { id: 'a', label: 'A', xl: [['gear', 0, 0], ['ping', 1, 0], ['eject', 7, 3]], compact: [['gear', 0, 0], ['ping', 1, 0]] },
      { id: 'b', label: 'B', xl: [['gear', 0, 0], ['ping', 1, 0]] },
    ],
  };
}
const xl = (deck, id = 'a') => deck.pages.find((p) => p.id === id).xl;

test('moveTile: freier Platz, die Kachel zieht um', () => {
  const deck = sample();
  const next = moveTile(deck, place([0, 0]), [4, 2], GRID);
  assert.deepEqual(xl(next), [['gear', 4, 2], ['ping', 1, 0], ['eject', 7, 3]]);
  assert.deepEqual(xl(deck), [['gear', 0, 0], ['ping', 1, 0], ['eject', 7, 3]], 'das alte Deck bleibt');
  assert.doesNotThrow(() => parseDeck(next));
});

test('moveTile: belegter Platz, beide Kacheln tauschen', () => {
  const next = moveTile(sample(), place([0, 0]), [1, 0], GRID);
  assert.deepEqual(xl(next), [['gear', 1, 0], ['ping', 0, 0], ['eject', 7, 3]]);
  assert.doesNotThrow(() => parseDeck(next));
});

test('moveTile: gilt nur für diese Seite und dieses Raster, die Kacheln selbst bleiben', () => {
  const deck = sample();
  const next = moveTile(deck, place([0, 0]), [1, 0], GRID);
  assert.deepEqual(xl(next, 'b'), xl(deck, 'b'), 'andere Seite');
  assert.deepEqual(next.pages[0].compact, deck.pages[0].compact, 'anderes Raster');
  assert.deepEqual(next.tiles, deck.tiles);
  const compact = moveTile(deck, place([0, 0], { grid: 'compact' }), [4, 2], { cols: 5, rows: 3 });
  assert.deepEqual(compact.pages[0].compact, [['gear', 4, 2], ['ping', 1, 0]]);
  assert.deepEqual(xl(compact), xl(deck));
});

test('moveTile: ungültige Ziele ändern nichts', () => {
  const deck = sample();
  for (const to of [[0, 0], [8, 0], [0, 4], [-1, 0], [0, -1], [1.5, 0], [NaN, 0], ['1', 0], [undefined, undefined]]) {
    assert.equal(moveTile(deck, place([0, 0]), to, GRID), deck, JSON.stringify(to));
  }
  assert.equal(moveTile(deck, place([5, 5]), [1, 1], GRID), deck, 'am Start liegt nichts');
  assert.equal(moveTile(deck, place([0, 0], { page: 'gibt-es-nicht' }), [3, 3], GRID), deck);
});

test('moveTile: mehrfach hintereinander bleibt gültig, kein Platz doppelt, keine Kachel geht verloren', () => {
  let deck = sample();
  const steps = [[[0, 0], [1, 0]], [[1, 0], [7, 3]], [[7, 3], [2, 2]], [[2, 2], [2, 2]], [[0, 0], [2, 2]]];
  for (const [from, to] of steps) deck = moveTile(deck, place(from), to, GRID);
  assert.doesNotThrow(() => parseDeck(deck));
  assert.deepEqual(xl(deck).map(([id]) => id).sort(), ['eject', 'gear', 'ping']);
});

// ---------- Auf eine andere Seite ziehen ----------
const to = (at, page = 'b', grid = 'xl') => ({ page, grid, at });
test('moveTileAcross: freier Platz auf der anderen Seite, die Kachel wandert, ihre Daten bleiben', () => {
  const deck = sample();
  const next = moveTileAcross(deck, place([7, 3]), to([4, 2]), GRID);
  assert.deepEqual(xl(next, 'a'), [['gear', 0, 0], ['ping', 1, 0]]);
  assert.deepEqual(xl(next, 'b'), [['gear', 0, 0], ['ping', 1, 0], ['eject', 4, 2]]);
  assert.deepEqual(next.tiles, deck.tiles);
  assert.deepEqual(xl(deck, 'a'), [['gear', 0, 0], ['ping', 1, 0], ['eject', 7, 3]], 'das alte Deck bleibt');
  assert.doesNotThrow(() => parseDeck(next));
});

test('moveTileAcross: belegter Platz tauscht, die andere Kachel kommt auf den Startplatz', () => {
  const deck = { ...sample(), tiles: { ...sample().tiles, mine: { type: 'locked', label: 'MINE' } } };
  deck.pages[1].xl.push(['mine', 3, 3]);
  const next = moveTileAcross(deck, place([7, 3]), to([3, 3]), GRID);
  assert.deepEqual(xl(next, 'a'), [['gear', 0, 0], ['ping', 1, 0], ['mine', 7, 3]]);
  assert.deepEqual(xl(next, 'b'), [['gear', 0, 0], ['ping', 1, 0], ['eject', 3, 3]]);
  assert.doesNotThrow(() => parseDeck(next));
});

test('moveTileAcross: nichts geschieht, wenn die Kachel dort schon liegt, das Ziel außerhalb liegt oder der Tausch doppelt legen würde', () => {
  const deck = sample();
  assert.equal(moveTileAcross(deck, place([0, 0]), to([5, 2]), GRID), deck, 'gear liegt auf B schon');
  assert.equal(moveTileAcross(deck, place([7, 3]), to([8, 0]), GRID), deck, 'außerhalb');
  assert.equal(moveTileAcross(deck, place([7, 3]), to([0, 0]), GRID), deck, 'der Tausch legte gear auf Seite B doppelt');
  assert.equal(moveTileAcross(deck, place([7, 9]), to([5, 2]), GRID), deck, 'keine Kachel am Start');
  assert.equal(moveTileAcross(deck, place([7, 3]), to([5, 2], 'x'), GRID), deck, 'unbekannte Seite');
  assert.equal(moveTileAcross(deck, place([7, 3]), to([5, 2], 'b', 'compact'), GRID), deck, 'Seite B hat kein Handy-Raster');
});

test('moveTileAcross: dieselbe Seite und dasselbe Raster gelten wie moveTile', () => {
  const deck = sample();
  assert.deepEqual(moveTileAcross(deck, place([0, 0]), to([4, 2], 'a'), GRID), moveTile(deck, place([0, 0]), [4, 2], GRID));
});
