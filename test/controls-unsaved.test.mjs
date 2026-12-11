// Ungespeicherte Änderungen auf der Controls-Seite: wann ein Entwurf als geändert gilt und wann der Browser nachfragt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftFor } from '../dist/modules/controls/ui/arrange.js';
import { sameLayout, setBox, updateButton, updateFolder, moveButton, addButton, removeItem } from '../dist/modules/controls/ui/items.js';
import { createUnloadGuard } from '../dist/modules/controls/ui/unloadGuard.js';

const ctx = { width: 1600, telemetry: false, stacked: false };
const box = (x, y, w = 100, h = 100) => ({ x, y, w, h });
const button = (id, place, more) => ({ type: 'button', id, label: id, key: 'l', ...more, ...place });
const placed = () => ({
  version: 2,
  items: [
    button('a', box(0, 0)),
    { type: 'folder', id: 'f', label: 'F', code: 'FF', ...box(500, 0, 400, 300), buttons: [{ id: 'b', label: 'b', ...box(0, 0) }, { id: 'c', label: 'c', ...box(110, 0) }] },
    button('d', box(0, 400)),
  ],
});
const unplaced = () => ({ version: 2, items: [button('a'), button('d')] });

test('Entwurf ohne Änderung gilt als gleich, auch wenn er erst Plätze bekommt', () => {
  for (const layout of [placed(), unplaced()]) {
    const base = draftFor(layout, { mode: 'fixed', width: 1600 }, false);
    assert.equal(sameLayout(base, structuredClone(base)), true);
  }
});
test('Änderung und Rückänderung: Name, Taste, Platz, Größe, Ordner', () => {
  const base = placed();
  const { type, x, y, w, h, ...a } = base.items[0];
  const renamed = updateButton(base, { ...a, label: 'neu' }, null, { w, h }, ctx);
  assert.equal(sameLayout(base, renamed), false);
  // Der Dialog liefert alle Felder, leere als undefined, und immer ein Symbol
  const back = updateButton(renamed, { ...a, hold: undefined, note: undefined, action: undefined, icon: 'key' }, null, { w, h }, ctx);
  assert.equal(sameLayout(base, back), true);
  assert.equal(sameLayout(base, updateButton(base, { ...a, key: undefined }, null, null, ctx)), false);

  const ref = { type: 'button', id: 'a' };
  const moved = setBox(base, ref, box(200, 0), ctx);
  assert.equal(sameLayout(base, moved), false);
  assert.equal(sameLayout(base, setBox(moved, ref, box(0, 0), ctx)), true);
  assert.equal(sameLayout(base, setBox(base, ref, box(0, 0, 150, 100), ctx)), false);

  const inside = moveButton(base, 'a', 'f', box(220, 0), ctx);
  assert.equal(sameLayout(base, inside), false);
  assert.equal(sameLayout(base, moveButton(inside, 'a', null, box(0, 0), ctx)), true, 'Reihenfolge in der Liste zählt mit Plätzen nicht');
});
test('Aussehen setzen, ändern und entfernen, am Knopf und am Ordner', () => {
  const base = placed();
  const { type, x, y, w, h, ...a } = base.items[0];
  const style = { width: 'medium', edge: '#4fb3ff' };
  for (const [what, set] of [
    ['Knopf', (layout, s) => updateButton(layout, { ...a, style: s }, null, null, ctx)],
    ['Ordner', (layout, s) => updateFolder(layout, { id: 'f', label: 'F', code: 'FF', style: s })],
  ]) {
    const styled = set(base, style);
    assert.equal(sameLayout(base, styled), false, what);
    assert.equal(sameLayout(styled, set(base, { ...style })), true, what);
    assert.equal(sameLayout(styled, set(styled, { ...style, edge: '#e5484d' })), false, `${what}: nur die Randfarbe`);
    assert.equal(sameLayout(base, set(styled, undefined)), true, `${what}: wieder entfernt`);
  }
});
test('Anlegen und Löschen', () => {
  const base = placed();
  const more = addButton(base, { id: 'neu', label: 'neu' }, null, ctx);
  assert.equal(sameLayout(base, more), false);
  assert.equal(sameLayout(base, removeItem(more, { type: 'button', id: 'neu' })), true);
  assert.equal(sameLayout(base, removeItem(base, { type: 'button', id: 'c' })), false);
});
test('Ohne Plätze bestimmt die Reihenfolge, was man sieht', () => {
  const base = unplaced();
  assert.equal(sameLayout(base, { ...base, items: [...base.items].reverse() }), false);
});

/** Wie der Browser: true, wenn er nachfragen würde. */
function asks(target) {
  const e = new Event('beforeunload', { cancelable: true });
  target.dispatchEvent(e);
  return e.defaultPrevented;
}
test('Browser-Nachfrage nur, solange etwas ungespeichert ist', () => {
  const target = new EventTarget();
  const guard = createUnloadGuard(target);
  assert.equal(asks(target), false);
  guard.set(true);
  guard.set(true);
  assert.equal(asks(target), true);
  guard.set(false);
  assert.equal(asks(target), false);
});
test('Nach release fragt der Browser nie mehr nach', () => {
  const target = new EventTarget();
  const guard = createUnloadGuard(target);
  guard.set(true);
  guard.release();
  assert.equal(asks(target), false);
  guard.set(true);
  assert.equal(asks(target), false, 'ein spätes Neuzeichnen meldet nicht wieder an');
});
