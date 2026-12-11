// Layout-Änderungen der Controls-Fläche und ihre Grenzen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  find, setBox, addButton, updateButton, moveButton, addFolder, updateFolder, styleFolderButtons, addPanel, removeItem, dissolveFolder,
  dropPlan, limitError, uniqueId, folderCode,
} from '../dist/modules/controls/ui/items.js';
import { LIMITS, overlaps, keyOf, visibleItems, isPlaced } from '../dist/modules/controls/ui/geometry.js';
import { parseLayout } from '../dist/modules/controls/layout.js';

const ctx = { width: 1600, telemetry: false, stacked: false };
const phone = { width: 10000, telemetry: false, stacked: true };
const BOTTOM = 'Unten ist kein Platz mehr (höchstens 10000 px).';
const RIGHT = 'Rechts ist dafür kein Platz.';
const FOLDER_SIZE = 'Ein Ordner darf höchstens 4000 px breit und hoch sein.';
const LOOSE = 'Höchstens 48 Knöpfe ohne Ordner möglich.';
const PER_FOLDER = 'Höchstens 24 Knöpfe je Ordner möglich.';
const FOLDERS = 'Höchstens 12 Ordner möglich.';

const box = (x, y, w = 160, h = 130) => ({ x, y, w, h });
const inner = (id, place) => ({ id, label: id, ...place });
const button = (id, place) => ({ type: 'button', ...inner(id, place) });
const folder = (id, place, ...buttons) => ({ type: 'folder', id, label: id, code: 'XX', buttons, ...place });
const panel = (id, place) => ({ type: 'panel', id, ...place });
const ref = (key) => ({ type: key.split(':')[0], id: key.split(':')[1] });

/** Eingefroren: Verändert eine Funktion ihre Eingabe, wirft sie. */
function freeze(value) {
  if (value && typeof value === 'object') Object.values(Object.freeze(value)).forEach(freeze);
  return value;
}
const layoutOf = (...items) => freeze({ version: 2, items });
const at = (layout, key) => {
  const { x, y, w, h } = find(layout, ref(key)).item;
  return [x, y, w, h];
};
/** Alle Boxen, auch die in Ordnern. */
const boxes = (layout) => Object.fromEntries(layout.items.flatMap((i) => [i, ...(i.buttons ?? []).map((b) => ({ ...b, type: 'button' }))])
  .map((i) => [keyOf(i), at(layout, keyOf(i))]));

function assertValid(layout, telemetry, where = '') {
  assert.doesNotThrow(() => parseLayout(layout), where);
  if (!isPlaced(layout)) return;
  for (const level of [visibleItems(layout, telemetry), ...layout.items.filter((i) => i.type === 'folder').map((f) => f.buttons)]) {
    level.forEach((a, i) => level.slice(i + 1).forEach((b) => assert.ok(!overlaps(a, b), `${where}: ${a.id} und ${b.id}`)));
  }
}

test('find: Fläche, Ordner, gleiche IDs, unbekannt', () => {
  const l = layoutOf(folder('main', box(0, 0, 360, 210), inner('b', box(0, 0))), button('main', box(400, 0)), panel('log', box(600, 0, 300, 400)));
  assert.deepEqual(find(l, ref('button:main')), { item: l.items[1], folder: null });
  assert.deepEqual(find(l, ref('folder:main')), { item: l.items[0], folder: null });
  assert.deepEqual(find(l, ref('button:b')), { item: l.items[0].buttons[0], folder: l.items[0] });
  assert.equal(find(l, ref('folder:b')), null);
  assert.equal(find(l, ref('panel:ship')), null);
});
test('Ordner wächst und schiebt, schrumpft aber nicht', () => {
  const l = layoutOf(folder('f', box(0, 0, 360, 210), inner('b', box(0, 0))), folder('g', box(0, 220, 360, 210)));
  const grown = setBox(l, ref('button:b'), box(0, 0, 160, 200), ctx);
  assert.deepEqual(at(grown, 'folder:f'), [0, 0, 360, 280]);
  assert.deepEqual(at(grown, 'folder:g'), [0, 290, 360, 210]);
  const back = setBox(grown, ref('button:b'), box(0, 0), ctx);
  assert.deepEqual(at(back, 'button:b'), [0, 0, 160, 130]);
  assert.deepEqual(at(back, 'folder:f'), [0, 0, 360, 280]);
});
test('hineinziehen: ohne type, Ordner wächst nur bei Bedarf', () => {
  const l = layoutOf(folder('f', box(0, 0, 360, 210), inner('b', box(0, 0))), button('n', box(500, 0)));
  const beside = moveButton(l, 'n', 'f', box(170, 0), ctx);
  assert.deepEqual(beside.items, [folder('f', box(0, 0, 360, 210), inner('b', box(0, 0)), inner('n', box(170, 0)))]);
  const onTop = moveButton(l, 'n', 'f', box(0, 0), ctx);
  assert.deepEqual(at(onTop, 'button:n'), [0, 0, 160, 130]);
  assert.deepEqual(at(onTop, 'button:b'), [0, 140, 160, 130]);
  assert.deepEqual(at(onTop, 'folder:f'), [0, 0, 360, 350]);
});
test('herausziehen: mit type, Ordnergröße gleich', () => {
  const l = layoutOf(folder('f', box(0, 0, 360, 210), inner('b', box(0, 0))));
  const out = moveButton(l, 'b', null, box(500, 40, 200, 150), ctx);
  assert.deepEqual(out.items, [folder('f', box(0, 0, 360, 210)), button('b', box(500, 40, 200, 150))]);
});
test('moveButton: von Ordner zu Ordner, im selben Ordner, unbekanntes Ziel', () => {
  const l = layoutOf(folder('f', box(0, 0, 360, 210), inner('b', box(0, 0)), inner('c', box(170, 0))), folder('g', box(400, 0, 360, 210)));
  const other = moveButton(l, 'b', 'g', box(50, 0), ctx);
  assert.deepEqual(find(other, ref('button:b')).folder.id, 'g');
  assert.deepEqual(at(other, 'button:b'), [50, 0, 160, 130]);
  assert.deepEqual(moveButton(l, 'b', 'f', box(0, 10), ctx), setBox(l, ref('button:b'), box(0, 10), ctx));
  assert.deepEqual(moveButton(l, 'b', 'weg', box(0, 0), ctx), l);
  assert.deepEqual(moveButton(l, 'weg', 'g', box(0, 0), ctx), l);
});
test('Pfeiltasten ohne Spur: immer vom selben Stand gerechnet', () => {
  const base = layoutOf(button('a', box(0, 0, 100, 100)), button('n', box(200, 0, 100, 100)));
  assert.deepEqual(at(setBox(base, ref('button:a'), box(150, 0, 100, 100), ctx), 'button:n'), [200, 110, 100, 100]);
  const past = setBox(base, ref('button:a'), box(400, 0, 100, 100), ctx);
  assert.deepEqual(boxes(past), { 'button:a': [400, 0, 100, 100], 'button:n': [200, 0, 100, 100] });
});
test('rechter Rand: auf der Fläche und im Ordner', () => {
  const l = layoutOf(button('a', box(0, 0)), folder('f', box(1000, 0, 360, 210), inner('b', box(0, 0))));
  assert.deepEqual(at(setBox(l, ref('button:a'), box(1590, 300), ctx), 'button:a'), [1440, 300, 160, 130]);
  // Der Ordner darf bis an den Rand der Fläche wachsen: 1600 - 1000 - 30 = 570 px für den Inhalt.
  const grown = setBox(l, ref('button:b'), box(900, 0), ctx);
  assert.deepEqual(at(grown, 'button:b'), [410, 0, 160, 130]);
  assert.deepEqual(at(grown, 'folder:f'), [1000, 0, 600, 210]);
  assert.equal(limitError(grown, ctx), null);
});
test('Ordner kleiner ziehen: endet beim Platzbedarf des Inhalts', () => {
  const l = layoutOf(folder('f', box(0, 0, 900, 700), inner('a', box(0, 0, 330, 270)), inner('b', box(340, 140))));
  assert.deepEqual(at(setBox(l, ref('folder:f'), box(0, 0, 10, 10), ctx), 'folder:f'), [0, 0, 530, 350]);
});
test('Ordner verschieben nimmt den Inhalt mit', () => {
  const l = layoutOf(folder('f', box(0, 0, 360, 210), inner('b', box(0, 0))));
  assert.deepEqual(setBox(l, ref('folder:f'), box(100, 50, 360, 210), ctx).items, [folder('f', box(100, 50, 360, 210), inner('b', box(0, 0)))]);
});
test('auflösen: Knöpfe bleiben an ihrem Platz', () => {
  const l = layoutOf(button('a', box(1000, 0)), folder('f', box(100, 100, 360, 210), inner('b', box(170, 0))), panel('log', box(600, 0, 300, 400)));
  const out = dissolveFolder(l, 'f');
  assert.deepEqual(out.items, [l.items[0], button('b', box(285, 165)), l.items[2]]);
  const unplaced = dissolveFolder(layoutOf(folder('g'), folder('f', {}, inner('b'), inner('c')), panel('log')), 'f');
  assert.deepEqual(unplaced.items, [folder('g'), button('b'), button('c'), panel('log')]);
});
test('48 lose: dritter aufgelöster Ordner überschreitet die Grenze', () => {
  const grid = (id) => Array.from({ length: 24 }, (_, i) => inner(`${id}${i}`, box((i % 6) * 80, Math.floor(i / 6) * 60, 80, 60)));
  const full = (id, x) => folder(id, box(x, 0, 510, 320), ...grid(id));
  let l = layoutOf(full('a', 0), full('b', 520), full('c', 1040));
  const errors = ['a', 'b', 'c'].map((id) => limitError(l = dissolveFolder(l, id), ctx));
  assert.deepEqual(errors, [null, null, LOOSE]);
});
test('limitError: Mengen', () => {
  const many = (n, make) => Array.from({ length: n }, (_, i) => make(`i${i}`));
  assert.equal(limitError(layoutOf(...many(12, folder)), ctx), null);
  assert.equal(limitError(layoutOf(...many(13, folder)), ctx), FOLDERS);
  assert.equal(limitError(layoutOf(folder('f', {}, ...many(24, inner))), ctx), null);
  assert.equal(limitError(layoutOf(folder('f', {}, ...many(25, inner))), ctx), PER_FOLDER);
  assert.equal(limitError(layoutOf(...many(48, button)), ctx), null);
});
test('Wegrücken über 10000', () => {
  const l = layoutOf(button('a', box(0, 0)), button('b', box(0, 9870)));
  assert.equal(limitError(l, ctx), null);
  assert.equal(limitError(setBox(l, ref('button:a'), box(0, 9800), ctx), ctx), BOTTOM);
  assert.equal(limitError(setBox(l, ref('button:a'), box(500, 9875), ctx), ctx), BOTTOM);
});
test('Ordner über 4000 px: Inhalt braucht mehr Platz', () => {
  const l = layoutOf(folder('f', box(0, 0, 360, 4000), inner('b', box(0, 3790))));
  assert.equal(limitError(l, ctx), null);
  const tooHigh = setBox(l, ref('button:b'), box(0, 3795), ctx);
  assert.equal(limitError(tooHigh, ctx), FOLDER_SIZE);
  assert.equal(limitError(setBox(tooHigh, ref('folder:f'), box(0, 0, 360, 210), ctx), ctx), FOLDER_SIZE);
});
test('Rechts kein Platz: nur sichtbare Elemente zählen', () => {
  const narrow = { ...ctx, width: 300 };
  assert.equal(limitError(addFolder(layoutOf(), { id: 'f', label: 'F', code: 'FF' }, narrow), narrow), RIGHT);
  const l = layoutOf(button('a', box(0, 0)), panel('ship', box(0, 200, 1600, 450)));
  assert.equal(limitError(l, narrow), null);
  assert.equal(limitError(l, { ...narrow, telemetry: true }), RIGHT);
});
test('Neue Elemente: erster freier Platz, Standardgröße, Größe eingerastet', () => {
  let l = addFolder(layoutOf(), { id: 'f', label: 'F', code: 'FF' }, ctx);
  assert.deepEqual(l.items, [{ type: 'folder', id: 'f', label: 'F', code: 'FF', buttons: [], ...box(0, 0, 360, 210) }]);
  l = addPanel(l, 'log', ctx);
  assert.deepEqual(at(l, 'panel:log'), [370, 0, 300, 210]);
  assert.deepEqual(addPanel(l, 'log', ctx), l, 'jedes Panel höchstens einmal');
  l = addButton(l, { id: 'a', label: 'A', key: 'n' }, null, ctx);
  assert.deepEqual(find(l, ref('button:a')).item, { type: 'button', id: 'a', label: 'A', key: 'n', ...box(680, 0) });
  l = addButton(l, { id: 'b', label: 'B', guarded: true }, 'f', ctx);
  assert.deepEqual(find(l, ref('button:b')).item, { id: 'b', label: 'B', guarded: true, ...box(0, 0, 330, 270) });
  assert.deepEqual(at(l, 'folder:f'), [0, 0, 360, 350]);
  l = addButton(l, { id: 'c', label: 'C', w: 163, h: 20 }, null, ctx);
  assert.deepEqual(at(l, 'button:c'), [850, 0, 165, 60]);
  assert.deepEqual(addButton(l, { id: 'd', label: 'D' }, 'weg', ctx), l);
  assertValid(l, false);
});
test('Telemetrie-Panels: volle Breite, am Handy nur so breit wie das Layout', () => {
  const on = { ...ctx, width: 1593, telemetry: true };
  assert.deepEqual(at(addPanel(layoutOf(button('a', box(0, 0))), 'ship', on), 'panel:ship'), [0, 140, 1590, 450]);
  assert.deepEqual(at(addPanel(layoutOf(), 'instruments', { ...on, width: 5000 }), 'panel:instruments'), [0, 0, 4000, 310]);
  const l = layoutOf(button('a', box(1000, 0)));
  assert.deepEqual(at(addPanel(l, 'ship', { ...phone, telemetry: true }), 'panel:ship'), [0, 140, 1160, 450]);
  const narrow = layoutOf(button('a', box(0, 0)));
  assert.deepEqual(at(addPanel(narrow, 'ship', { ...phone, telemetry: true }), 'panel:ship'), [0, 140, 530, 450], 'mindestens eine Spalte breit');
});
test('updateButton: gleicher Ordner behält den Platz, Felder werden ersetzt', () => {
  const l = layoutOf(folder('f', box(0, 0, 360, 210), { ...inner('b', box(170, 0)), note: 'alt' }, inner('c', box(0, 0))), button('a', box(400, 0)));
  const renamed = updateButton(l, { id: 'b', label: 'Neu', guarded: true }, 'f', null, ctx);
  assert.deepEqual(renamed.items[0].buttons[0], { id: 'b', label: 'Neu', guarded: true, ...box(170, 0) });
  assert.deepEqual(boxes(renamed), boxes(l));
  const bigger = updateButton(l, { id: 'b', label: 'Neu' }, 'f', { w: 200, h: 200 }, ctx);
  assert.deepEqual(at(bigger, 'button:b'), [170, 0, 200, 200]);
  assert.deepEqual(at(bigger, 'folder:f'), [0, 0, 400, 280]);
  assert.deepEqual(at(bigger, 'button:a'), [400, 0, 160, 130], 'berühren ist erlaubt');
  assert.equal(updateButton(l, { id: 'a', label: 'Neu' }, null, null, ctx).items[1].type, 'button');
});
test('updateButton: anderer Ordner, Größe bleibt oder wird übernommen', () => {
  const l = layoutOf(folder('f', box(0, 0, 360, 210), inner('b', box(0, 0))), button('a', box(400, 0, 100, 90)));
  const into = updateButton(l, { id: 'a', label: 'A' }, 'f', null, ctx);
  assert.deepEqual(into.items, [folder('f', box(0, 0, 360, 210), inner('b', box(0, 0)), { id: 'a', label: 'A', ...box(170, 0, 100, 90) })]);
  const out = updateButton(l, { id: 'b', label: 'B' }, null, { w: 200, h: 100 }, ctx);
  assert.deepEqual(find(out, ref('button:b')), { item: { type: 'button', id: 'b', label: 'B', ...box(510, 0, 200, 100) }, folder: null });
  assert.deepEqual(updateButton(l, { id: 'a', label: 'A' }, 'weg', null, ctx), l);
  assert.deepEqual(updateButton(l, { id: 'weg', label: 'A' }, null, null, ctx), l);
});
test('updateFolder und removeItem', () => {
  const l = layoutOf(folder('main', box(0, 0, 360, 210), inner('b', box(0, 0))), button('main', box(400, 0)));
  assert.deepEqual(updateFolder(l, { id: 'main', label: 'Neu', code: 'NE' }).items[0], { ...l.items[0], label: 'Neu', code: 'NE' });
  assert.deepEqual(removeItem(l, ref('button:main')).items, [l.items[0]], 'gleiche IDs');
  assert.deepEqual(removeItem(l, ref('folder:main')).items, [l.items[1]]);
  assert.deepEqual(removeItem(l, ref('button:b')).items, [folder('main', box(0, 0, 360, 210)), l.items[1]]);
  assert.deepEqual(removeItem(l, ref('button:weg')), l);
});
test('Aussehen bleibt bei jeder Änderung am Platz und beim Auflösen', () => {
  const style = { border: 'dashed', edge: '#4fb3ff' };
  const own = { width: 'thick', face: '#1b2a41' };
  const l = layoutOf(
    folder('f', { ...box(0, 0, 360, 210), style: own }, { ...inner('b', box(0, 0)), style }),
    folder('g', box(400, 0, 360, 210)),
    { ...button('a', box(800, 0)), style },
  );
  const styleOf = (layout, key) => find(layout, ref(key)).item.style;
  for (const [what, next, key, expected] of [
    ['Knopf verschieben', setBox(l, ref('button:a'), box(900, 300), ctx), 'button:a', style],
    ['Ordner verschieben', setBox(l, ref('folder:f'), box(0, 400, 400, 300), ctx), 'folder:f', own],
    ['hinein', moveButton(l, 'a', 'g', box(0, 0), ctx), 'button:a', style],
    ['heraus', moveButton(l, 'b', null, box(800, 300), ctx), 'button:b', style],
    ['von Ordner zu Ordner', moveButton(l, 'b', 'g', box(0, 0), ctx), 'button:b', style],
    ['ändern', updateButton(l, { id: 'b', label: 'B', style }, 'f', null, ctx), 'button:b', style],
    ['ändern mit Ordnerwechsel', updateButton(l, { id: 'b', label: 'B', style }, 'g', { w: 200, h: 100 }, ctx), 'button:b', style],
    ['auflösen', dissolveFolder(l, 'f'), 'button:b', style],
  ]) {
    assert.deepEqual(styleOf(next, key), expected, what);
    assertValid(next, false, what);
  }
  assert.equal('style' in find(updateButton(l, { id: 'b', label: 'B' }, 'f', null, ctx), ref('button:b')).item, false, 'ohne style entfernt');
});
test('Ordner: Aussehen anlegen, setzen und entfernen', () => {
  const style = { glow: true, face: '#1b2a41' };
  const added = addFolder(layoutOf(), { id: 'f', label: 'F', code: 'FF', style }, ctx);
  assert.deepEqual(added.items, [{ type: 'folder', id: 'f', label: 'F', code: 'FF', style, buttons: [], ...box(0, 0, 360, 210) }]);
  const l = layoutOf(folder('f', box(0, 0, 360, 210), inner('b', box(0, 0))));
  const names = { id: 'f', label: 'f', code: 'XX' };
  const styled = freeze(updateFolder(l, { ...names, style }));
  assert.deepEqual(styled.items, [{ ...l.items[0], style }], 'Knöpfe unverändert');
  assert.deepEqual(updateFolder(styled, { ...names, style: { width: 'thick' } }).items[0].style, { width: 'thick' }, 'ersetzt, nicht gemischt');
  assert.deepEqual(updateFolder(styled, { ...names, style: undefined }), l);
});
test('styleFolderButtons: alle Knöpfe eines Ordners, sonst nichts', () => {
  const style = { border: 'striped', charge: '#4fb3ff' };
  const old = { edge: '#e5484d' };
  const l = layoutOf(
    folder('f', { ...box(0, 0, 360, 210), style: old }, { ...inner('b', box(0, 0)), style: old }, inner('c', box(170, 0))),
    folder('g', box(400, 0, 360, 210), { ...inner('d', box(0, 0)), style: old }),
    { ...button('a', box(800, 0)), style: old },
  );
  const [f, ...rest] = l.items;
  const next = freeze(styleFolderButtons(l, 'f', style));
  assert.deepEqual(next.items, [{ ...f, buttons: f.buttons.map((b) => ({ ...b, style })) }, ...rest]);
  assertValid(next, false);
  const reset = styleFolderButtons(next, 'f', undefined);
  assert.deepEqual(reset.items, [{ ...f, buttons: [inner('b', box(0, 0)), inner('c', box(170, 0))] }, ...rest]);
  assert.deepEqual(styleFolderButtons(l, 'weg', style), l);
});
test('Handy mit Positionen: Neues unter allem, der Rest bleibt', () => {
  const l = layoutOf(folder('f', box(0, 0, 360, 210), inner('b', box(0, 0))), button('a', box(700, 0)), panel('ship', box(0, 300, 1600, 450)));
  const added = addButton(l, { id: 'n', label: 'N' }, null, phone);
  assert.deepEqual(boxes(added), { ...boxes(l), 'button:n': [0, 760, 160, 130] }, 'auch unter dem ausgeblendeten Panel');
  assert.deepEqual(at(addFolder(l, { id: 'g', label: 'G', code: 'GG' }, phone), 'folder:g'), [0, 760, 360, 210]);
  for (const [id, folderId] of [['a', null], ['b', 'f']]) {
    assert.deepEqual(boxes(updateButton(l, { id, label: 'Neu' }, folderId, null, phone)), boxes(l));
  }
});
test('Handy: ohne Telemetrie gespeicherte Panels weichen, nicht die Ordner vom PC', () => {
  const l = layoutOf(panel('ship', box(0, 0, 1600, 450)), folder('f', box(0, 100, 360, 210), inner('b', box(0, 0))), folder('g', box(400, 400, 360, 210)));
  const out = addButton(l, { id: 'n', label: 'N' }, 'f', { ...phone, telemetry: true });
  assert.deepEqual(at(out, 'folder:f'), [0, 100, 360, 210]);
  assert.deepEqual(at(out, 'folder:g'), [400, 400, 360, 210]);
  assert.deepEqual(at(out, 'panel:ship'), [0, 620, 1600, 450]);
});
test('Ohne Positionen: kein Element bekommt x', () => {
  const l = layoutOf(folder('f', {}, inner('b')), panel('log'));
  for (const c of [phone, ctx]) {
    let out = addButton(l, { id: 'n', label: 'N', w: 200, h: 200 }, null, c);
    out = addButton(out, { id: 'm', label: 'M' }, 'f', c);
    out = addPanel(addFolder(out, { id: 'g', label: 'G', code: 'GG' }, c), 'ship', c);
    out = updateButton(out, { id: 'n', label: 'N' }, 'g', { w: 200, h: 200 }, c);
    out = updateButton(out, { id: 'm', label: 'M' }, 'f', { w: 200, h: 200 }, c);
    out = moveButton(out, 'b', null, box(0, 0), c);
    out = setBox(out, ref('panel:log'), box(0, 0, 300, 400), c);
    assert.deepEqual(out.items, [folder('f', {}, { id: 'm', label: 'M' }), panel('log'),
      { ...folder('g', {}, { id: 'n', label: 'N' }), label: 'G', code: 'GG' }, panel('ship'), button('b')]);
    assertValid(out, false);
  }
  assert.equal(addButton(layoutOf(), { id: 'n', label: 'N' }, null, phone).items[0].x, undefined);
});

/** Zeiger an (px, py), angefasst gx, gy neben der Ecke. */
const plan = (layout, key, kind, [px, py], [gx, gy] = [10, 10], now = ctx) => dropPlan(layout, ref(key), kind, { x: gx, y: gy }, { x: px, y: py }, now);
/** Ablegen wie in editor.js. */
const drop = (layout, key, { folderId, box: to }, now = ctx) => (ref(key).type === 'button' ? moveButton(layout, ref(key).id, folderId, to, now) : setBox(layout, ref(key), to, now));

test('dropPlan verschieben: Fläche, in den Ordner, über der Titelleiste', () => {
  const layout = layoutOf(button('a', box(1000, 600)), folder('f', box(100, 100, 530, 350)));
  assert.deepEqual(plan(layout, 'button:a', 'move', [63, 88]), { folderId: null, box: box(55, 80), ghost: box(55, 80) });
  assert.deepEqual(plan(layout, 'button:a', 'move', [300, 200]), { folderId: 'f', box: box(175, 25), ghost: box(290, 190) });
  assert.deepEqual(plan(layout, 'button:a', 'move', [300, 120]), { folderId: 'f', box: box(175, 0), ghost: box(290, 165) });
  // Der Zeiger entscheidet, nicht die Kachel: gerade noch außerhalb
  assert.equal(plan(layout, 'button:a', 'move', [99, 200]).folderId, null);
  assert.equal(plan(layout, 'button:a', 'move', [630, 200]).folderId, null);
});

test('dropPlan verschieben: Ordner und Panels kommen nie in einen Ordner', () => {
  const layout = layoutOf(folder('f', box(100, 100, 530, 350)), folder('g', box(700, 0, 360, 210)), panel('log', box(700, 300, 300, 210)));
  for (const key of ['folder:g', 'panel:log']) {
    const { folderId, box: to, ghost } = plan(layout, key, 'move', [300, 200]);
    assert.deepEqual([folderId, to.x, to.y], [null, 290, 190], key);
    assert.deepEqual(ghost, to);
  }
  assert.equal(plan(layout, 'folder:f', 'move', [300, 200]).folderId, null, 'auch nicht in sich selbst');
});

test('dropPlan verschieben: Knopf im Ordner, bleibt darin oder wird lose', () => {
  const layout = layoutOf(folder('f', box(100, 100, 530, 350), inner('b', box(170, 0))), folder('g', box(700, 100, 360, 210)));
  assert.deepEqual(plan(layout, 'button:b', 'move', [400, 300]), { folderId: 'f', box: box(275, 125), ghost: box(390, 290) });
  assert.deepEqual(plan(layout, 'button:b', 'move', [400, 600]), { folderId: null, box: box(390, 590), ghost: box(390, 590) });
  assert.deepEqual(plan(layout, 'button:b', 'move', [740, 190]), { folderId: 'g', box: box(15, 15), ghost: box(730, 180) });
});

test('dropPlan verschieben: an den Rändern', () => {
  const layout = layoutOf(button('a', box(0, 0)), folder('f', box(1200, 200, 360, 210)));
  assert.deepEqual(plan(layout, 'button:a', 'move', [-50, -80]).ghost, box(0, 0));
  assert.deepEqual(plan(layout, 'button:a', 'move', [1700, 20]).ghost, box(1440, 10));
  // Der Ordner wächst bis an den Rand der Fläche, weiter rechts geht es nicht
  assert.deepEqual(plan(layout, 'button:a', 'move', [1550, 280]), { folderId: 'f', box: box(210, 5), ghost: box(1425, 270) });
});

test('dropPlan Größe: links oben bleibt stehen', () => {
  const layout = layoutOf(
    button('a', box(0, 0)), button('r', box(1400, 0)),
    folder('f', box(1200, 200, 360, 310), inner('b', box(100, 0)), inner('c', box(0, 140, 80, 60))), panel('log', box(0, 700, 300, 210)),
  );
  assert.deepEqual(plan(layout, 'button:a', 'size', [203, 151], [0, 0]), { folderId: null, box: box(0, 0, 205, 150), ghost: box(0, 0, 205, 150) });
  assert.deepEqual(plan(layout, 'button:a', 'size', [5, 5], [0, 0]).box, box(0, 0, 80, 60));
  assert.deepEqual(plan(layout, 'button:a', 'size', [195, 140], [-5, -10]).box, box(0, 0, 200, 150), 'neben der Ecke angefasst');
  assert.deepEqual(plan(layout, 'button:a', 'size', [5000, 5000], [0, 0]).box, box(0, 0, 800, 600));
  assert.deepEqual(plan(layout, 'button:r', 'size', [1900, 130], [0, 0]).box, box(1400, 0, 200, 130), 'endet am Rand der Fläche');
  assert.deepEqual(plan(layout, 'panel:log', 'size', [10, 10], [0, 0]).box, box(0, 700, 200, 120));
  assert.deepEqual(plan(layout, 'folder:f', 'size', [0, 0], [0, 0]).box, box(1200, 200, 290, 280), 'endet beim Inhalt');
  // Im Ordner bis dorthin, wohin er wachsen kann; der Zeiger darf ihn dabei verlassen
  assert.deepEqual(plan(layout, 'button:b', 'size', [1900, 395], [0, 0]), { folderId: 'f', box: box(100, 0, 270, 130), ghost: box(1315, 265, 270, 130) });
});

test('dropPlan Größe: ein Ordner wächst höchstens auf 4000 px', () => {
  const wide = { ...ctx, width: 6000 };
  const layout = layoutOf(folder('f', box(0, 0, 3900, 210), inner('b', box(3500, 0))));
  const next = drop(layout, 'button:b', plan(layout, 'button:b', 'size', [4800, 100], [0, 0], wide), wide);
  assert.deepEqual([at(next, 'button:b')[2], at(next, 'folder:f')[2], limitError(next, wide)], [470, 4000, null]);
});

test('uniqueId und folderCode', () => {
  const l = layoutOf(folder('a', {}, inner('x')), button('lose'));
  assert.equal(uniqueId(l, 'Türen & Rampe', 'knopf'), 'tueren-rampe');
  assert.equal(uniqueId(l, 'X', 'knopf'), 'x-2');
  assert.equal(uniqueId(l, 'A', 'ordner'), 'a-2');
  assert.equal(uniqueId(l, 'Lose', 'knopf'), 'lose-2');
  assert.equal(uniqueId(l, '!!!', 'knopf'), 'knopf');
  assert.equal(folderCode('Übersicht'), 'UE');
  assert.equal(folderCode('—'), 'OR');
});

/** Wiederholbare Zufallszahlen (mulberry32). */
function random(seed) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  return { int, pick: (list) => list[int(0, list.length - 1)] };
}

/** Eine zufällige Änderung, auch mit krummen und zu großen Werten. */
function change(layout, r, c) {
  const folders = layout.items.filter((i) => i.type === 'folder');
  const buttons = layout.items.flatMap((i) => (i.type === 'button' ? [i] : i.buttons ?? []));
  const target = () => (folders.length && r.int(0, 3) ? r.pick(folders).id : null);
  const anyBox = () => ({ x: r.int(-50, c.width), y: r.int(-50, r.pick([300, 1500, 4500, 10100])), w: r.int(0, r.pick([300, 900, 5000])), h: r.int(0, r.pick([300, 900, 5000])) });
  const size = () => ({ w: r.int(0, 900), h: r.int(0, 700) });
  const newButton = () => ({ id: uniqueId(layout, 'Knopf', 'knopf'), label: 'Knopf', key: 'n', guarded: r.int(0, 5) === 0, ...(r.int(0, 1) ? size() : {}) });
  const add = () => addButton(layout, newButton(), target(), c);
  const ops = [
    add, add, add,
    () => addFolder(layout, { id: uniqueId(layout, 'Ordner', 'ordner'), label: 'Ordner', code: 'OR' }, c),
    () => addPanel(layout, r.pick(['log', 'instruments', 'ship']), c),
  ];
  if (layout.items.length) {
    const box1 = () => { const { type, id } = r.pick(layout.items); return setBox(layout, { type, id }, anyBox(), c); };
    ops.push(box1, box1);
    if (r.int(0, 7) === 0) ops.push(() => { const { type, id } = r.pick(layout.items); return removeItem(layout, { type, id }); });
  }
  if (folders.length) {
    ops.push(() => updateFolder(layout, { id: r.pick(folders).id, label: 'Neu', code: 'NE' }));
    if (r.int(0, 5) === 0) ops.push(() => dissolveFolder(layout, r.pick(folders).id));
  }
  if (buttons.length) {
    const id = r.pick(buttons).id;
    ops.push(
      () => setBox(layout, { type: 'button', id }, anyBox(), c),
      () => moveButton(layout, id, target(), anyBox(), c),
      () => updateButton(layout, { id, label: 'Neu' }, target(), r.int(0, 1) ? size() : null, c),
    );
    if (r.int(0, 7) === 0) ops.push(() => removeItem(layout, { type: 'button', id }));
  }
  return r.pick(ops)();
}

test('Zufallsfolgen: ohne Meldung nimmt der Server alles an und nichts überlappt', () => {
  const seen = new Set();
  const starts = [layoutOf(), layoutOf(folder('f', {}, inner('b')), panel('log'))];
  for (let seed = 1; seed <= 60; seed++) {
    const r = random(seed);
    const c = { width: r.pick([700, 973, 1600, 4500]), telemetry: r.int(0, 1) === 1, stacked: false };
    // Am Handy geht es mit einem Layout vom PC weiter oder ganz ohne Positionen.
    const late = { ...c, width: 10000, stacked: true };
    let layout = starts[r.int(0, 5) ? 0 : 1];
    const firstPhoneStep = r.pick([0, 60, 999]);
    // Manche Folgen füllen gezielt die Fläche oder einen Ordner, sonst kämen die Höchstmengen nie vor.
    const fill = r.pick(['', '', 'loose', 'folder']);
    for (let step = 0; step < 120; step++) {
      const now = step >= firstPhoneStep ? late : c;
      const where = `Startwert ${seed}, Schritt ${step}`;
      const folderId = layout.items.find((i) => i.type === 'folder')?.id;
      const small = { id: uniqueId(layout, 'Klein', 'knopf'), label: 'Klein', w: 80, h: 60 };
      const filling = (fill === 'loose' || (fill && folderId)) && r.int(0, 2);
      const next = freeze(filling ? addButton(layout, small, fill === 'loose' ? null : folderId, now) : change(layout, r, now));
      const error = limitError(next, now);
      if (error) {
        seen.add(error);
        // Die Meldung hat einen Grund: Der Server lehnt ab oder etwas ragt rechts hinaus.
        if (error === RIGHT) assert.ok(visibleItems(next, now.telemetry).some((i) => i.x + i.w > now.width), where);
        else assert.throws(() => parseLayout(next), where);
        continue;
      }
      assertValid(next, now.telemetry, where);
      layout = next;
    }
  }
  assert.deepEqual([...seen].sort(), [BOTTOM, RIGHT, FOLDER_SIZE, LOOSE, PER_FOLDER, FOLDERS].sort(), 'jede Grenze kam vor');
});

/** Platz auf der Fläche, auch für Knöpfe im Ordner. */
function onArea(layout, key) {
  const { item: { x, y, w, h }, folder: f } = find(layout, ref(key));
  return f ? box(f.x + 15 + x, f.y + 65 + y, w, h) : box(x, y, w, h);
}

test('Zufälliges Ziehen: landet immer genau auf der Vorschau', () => {
  let drops = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const r = random(seed);
    const c = { width: r.pick([973, 1600, 4500]), telemetry: r.int(0, 1) === 1, stacked: false };
    let layout = layoutOf();
    for (let step = 0; step < 60; step++) {
      const shown = visibleItems(layout, c.telemetry);
      const dragged = shown.length > 3 && r.int(0, 2);
      let next;
      if (dragged) {
        const key = r.pick(shown.flatMap((i) => [keyOf(i), ...(i.buttons ?? []).map((b) => `button:${b.id}`)]));
        const point = [r.int(-50, c.width + 50), r.int(-50, 2500)];
        const p = plan(layout, key, r.pick(['move', 'size']), point, [r.int(-20, 60) / 3, r.int(-20, 60) / 3], c);
        next = freeze(drop(layout, key, p, c));
        if (!limitError(next, c)) {
          const where = `Startwert ${seed}, Schritt ${step}, ${key}`;
          assert.deepEqual(onArea(next, key), p.ghost, where);
          assert.equal(find(next, ref(key)).folder?.id ?? null, p.folderId, where);
          drops++;
        }
      } else next = freeze(change(layout, r, c));
      if (!limitError(next, c)) layout = next;
    }
  }
  assert.ok(drops > 500, `${drops} abgelegt`);
});

test('Schnell genug für jede Zeigerbewegung bei vollem Layout', () => {
  const inside = (id) => Array.from({ length: LIMITS.perFolder }, (_, i) => inner(`${id}-${i}`, box((i % 6) * 90, Math.floor(i / 6) * 70, 80, 60)));
  const full = layoutOf(
    ...Array.from({ length: LIMITS.folders }, (_, i) => folder(`f${i}`, box((i % 3) * 570, Math.floor(i / 3) * 360, 560, 350), ...inside(`f${i}`))),
    ...Array.from({ length: LIMITS.loose }, (_, i) => button(`l${i}`, box((i % 8) * 170, 1440 + Math.floor(i / 8) * 140))),
  );
  const wide = { ...ctx, width: 1700 };
  assert.equal(limitError(full, wide), null);
  const start = performance.now();
  for (let i = 0; i < 100; i++) limitError(setBox(full, ref('folder:f0'), box(i * 5, i * 5, 560, 350), wide), wide);
  const each = (performance.now() - start) / 100;
  // Großzügig, damit langsame Rechner nicht stören: ein Bild dauert 16 ms.
  assert.ok(each < 16, `${each.toFixed(2)} ms je Änderung`);
});
