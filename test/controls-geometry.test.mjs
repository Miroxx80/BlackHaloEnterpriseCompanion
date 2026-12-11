// Reine Geometrie der Controls-Fläche: Raster, Grenzen, Wegrücken, freier Platz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { snap, snapDown, overlaps, clampBox, settle, freeSpot, bounds, folderMin, buttonSize, keyOf, isPlaced, visibleItems } from '../dist/modules/controls/ui/geometry.js';

const box = (x, y, w = 100, h = 100) => ({ x, y, w, h });
const rect = (key, ...b) => ({ key, ...box(...b) });

test('Einrasten', () => {
  assert.equal(snap(12), 10);
  assert.equal(snap(13), 15);
  assert.ok(Object.is(snap(-2), 0), 'kein -0');
  assert.equal(snapDown(1593), 1590);
});
test('Grenzen', () => {
  assert.deepEqual(clampBox('button', box(-7, 3, 10, 9999)), box(0, 5, 80, 600));
  assert.deepEqual(clampBox('button', box(950, 0, 160, 130), { right: 1000 }), box(840, 0, 160, 130));
  assert.equal(clampBox('button', box(950, 0, 160, 130), { right: 1003 }).x, 840, 'krummer Rand bleibt im Raster');
  assert.equal(clampBox('button', box(50, 0, 160, 130), { right: 100 }).x, 0, 'nie unter 0');
  assert.deepEqual(clampBox('folder', box(0, -20, 100, 100), { minW: 530, minH: 350 }), box(0, 0, 530, 350));
  assert.deepEqual(clampBox('panel', box(0, 0, 9999, 10)), box(0, 0, 4000, 120));
});
test('Wegrücken in Kette', () => {
  const input = [rect('c', 0, 230), rect('a', 0, 50), rect('b', 0, 120)];
  const before = structuredClone(input);
  const out = settle(input, ['a']);
  assert.deepEqual(out, [rect('c', 0, 270), rect('a', 0, 50), rect('b', 0, 160)]);
  assert.deepEqual(input, before, 'Eingabe unverändert');
  assert.ok(out.every((r, i) => r !== input[i]), 'neue Objekte');
});
test('Vorrang: das Element aus first bleibt, auch wenn es weiter unten liegt', () => {
  assert.deepEqual(settle([rect('a', 0, 0), rect('b', 0, 50)], ['b']).map((r) => r.y), [160, 50]);
  assert.deepEqual(settle([rect('a', 0, 0)], ['fehlt']), [rect('a', 0, 0)]);
});
test('Berühren und 5 px Abstand bleiben', () => {
  assert.equal(overlaps(box(0, 0), box(0, 100)), false);
  assert.equal(overlaps(box(0, 0), box(95, 95)), true);
  for (const y of [100, 105]) assert.equal(settle([rect('a', 0, 0), rect('b', 0, y)], ['a'])[1].y, y);
});
test('Nichts rückt nach oben, Nachbar daneben bleibt', () => {
  const out = settle([rect('a', 0, 0), rect('b', 0, 50), rect('d', 200, 0), rect('e', 0, 900)], ['a']);
  assert.deepEqual(out.map((r) => r.y), [0, 110, 0, 900]);
  assert.deepEqual(out[2], rect('d', 200, 0));
});
test('Überlappend gespeichert', () => {
  const out = settle(Array.from({ length: 20 }, (_, i) => rect(`r${i}`, 0, 0)));
  assert.equal(out.length, 20);
  out.forEach((a, i) => out.slice(i + 1).forEach((b) => assert.equal(overlaps(a, b), false)));
});
test('Freier Platz', () => {
  const size = { w: 160, h: 130 };
  const guarded = box(0, 0, 330, 270);
  assert.deepEqual(freeSpot([], size, 765), { x: 0, y: 0 });
  assert.deepEqual(freeSpot([guarded], size, 765), { x: 340, y: 0 });
  assert.deepEqual(freeSpot([guarded, box(340, 0, 160, 130), box(510, 0, 160, 130)], size, 765), { x: 340, y: 140 });
  assert.deepEqual(freeSpot([guarded], size, 100), { x: 0, y: 280 });
});
test('Freier Platz mit Abstand zu allen Nachbarn', () => {
  const size = { w: 160, h: 130 };
  assert.deepEqual(freeSpot([box(0, 0, 330, 270), box(0, 300, 325, 100)], size, 765), { x: 340, y: 0 });
  assert.deepEqual(freeSpot([box(0, 0, 160, 130), box(170, 0, 160, 125)], size, 330), { x: 170, y: 135 });
});
test('Wegrücken: bei gleichem y bleibt das linke Element', () => {
  assert.deepEqual(settle([rect('b', 50, 0), rect('a', 0, 0)]).map((r) => r.y), [110, 0]);
});
test('Ordnergröße', () => {
  assert.deepEqual(bounds([]), { w: 0, h: 0 });
  assert.deepEqual(folderMin([]), { w: 200, h: 140 });
  assert.deepEqual(folderMin([box(0, 0, 160, 130)]), { w: 200, h: 210 });
  assert.deepEqual(folderMin([box(340, 140, 160, 130)]), { w: 530, h: 350 });
});
test('Knopfgröße: eigene Größe vor Standard', () => {
  assert.deepEqual(buttonSize({ id: 'x', label: 'X' }), { w: 160, h: 130 });
  assert.deepEqual(buttonSize({ id: 'x', label: 'X', guarded: true }), { w: 330, h: 270 });
  assert.deepEqual(buttonSize({ id: 'x', label: 'X', guarded: true, ...box(0, 0, 80, 60) }), { w: 80, h: 60 });
});
test('isPlaced/visibleItems', () => {
  const items = [{ type: 'button', id: 'x', label: 'X' }, ...['log', 'instruments', 'ship'].map((id) => ({ type: 'panel', id }))];
  const placed = items.map((i) => ({ ...i, ...box(0, 0) }));
  assert.equal(isPlaced({ version: 2, items: [] }), false);
  assert.equal(isPlaced({ version: 2, items }), false);
  assert.equal(isPlaced({ version: 2, items: [...placed.slice(1), items[0]] }), false);
  assert.equal(isPlaced({ version: 2, items: placed }), true);
  assert.deepEqual(visibleItems({ version: 2, items }, false).map(keyOf), ['button:x', 'panel:log']);
  assert.equal(visibleItems({ version: 2, items }, true).length, 4);
  // Knopf- und Panel-IDs sind getrennt: ein Knopf "ship" bleibt ohne Telemetrie sichtbar.
  assert.equal(visibleItems({ version: 2, items: [{ type: 'button', id: 'ship', label: 'S' }] }, false).length, 1);
});
