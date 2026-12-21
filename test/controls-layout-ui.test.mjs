// Reine Funktionen der Controls-Oberfläche: Bedienung per Tastatur, Tastenaufnahme und Symbolauswahl.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { find } from '../dist/modules/controls/ui/items.js';
import { LIMITS } from '../dist/modules/controls/ui/geometry.js';
import { LIMITS as SERVER_LIMITS } from '../dist/modules/controls/layout.js';
import { arrowStep, startMove, moveStep } from '../dist/modules/controls/ui/keyMove.js';
import { keyName, isModifierCode, comboFromCodes } from '../dist/modules/controls/ui/keyCapture.js';
import { parseCombo } from '../dist/modules/controls/input/keys.js';
import { hasIcon } from '../web/icons.js';

const ctx = { width: 1600, telemetry: false, stacked: false };
const box = (x, y, w = 100, h = 100) => ({ x, y, w, h });
const button = (id, place) => ({ type: 'button', id, label: id, ...place });
const layoutOf = (...items) => ({ version: 2, items });
const RIGHT = { dx: 5, dy: 0, resize: false };
const WIDER = { dx: 50, dy: 0, resize: true };
const placeOf = (layout, id) => {
  const { x, y, w, h } = find(layout, { type: 'button', id }).item;
  return [x, y, w, h];
};
/** Mehrere Schritte hintereinander; liefert das Layout nach jedem Schritt. */
function walk(layout, id, steps) {
  let session = startMove(layout, { type: 'button', id });
  return steps.map((step) => {
    const r = moveStep(session, step, ctx);
    session = r.session;
    return r.next;
  });
}

test('Grenzen gleich: Server und Oberfläche', () => assert.deepEqual(SERVER_LIMITS, LIMITS));
test('Pfeiltasten: 5 px, mit Umschalt 50, mit Strg die Größe', () => {
  assert.deepEqual(arrowStep({ key: 'ArrowRight' }), RIGHT);
  assert.deepEqual(arrowStep({ key: 'ArrowUp', shiftKey: true }), { dx: 0, dy: -50, resize: false });
  assert.deepEqual(arrowStep({ key: 'ArrowDown', ctrlKey: true }), { dx: 0, dy: 5, resize: true });
  assert.deepEqual(arrowStep({ key: 'ArrowRight', ctrlKey: true, shiftKey: true }), WIDER);
  for (const e of [{ key: 'Enter' }, { key: 'toString' }, { key: 'ArrowLeft', altKey: true }, { key: 'ArrowLeft', metaKey: true }]) assert.equal(arrowStep(e), null);
});
test('Tastenfolge: am Nachbarn vorbei ohne Spur, Ausgangsstand bleibt', () => {
  const base = layoutOf(button('a', box(0, 0)), button('n', box(150, 0)));
  const before = structuredClone(base);
  const path = walk(base, 'a', Array(60).fill(RIGHT));
  assert.deepEqual(placeOf(path[19], 'a'), [100, 0, 100, 100]);
  assert.deepEqual(placeOf(path[19], 'n'), [150, 110, 100, 100], 'weicht unterwegs aus');
  assert.deepEqual(placeOf(path[59], 'a'), [300, 0, 100, 100]);
  assert.deepEqual(placeOf(path[59], 'n'), [150, 0, 100, 100], 'danach wieder am alten Platz');
  assert.deepEqual(base, before);
});
test('Tastenfolge: Schritte am Rand sammeln sich nicht an', () => {
  const left = { dx: -5, dy: 0, resize: false };
  const l = layoutOf(button('a', box(1490, 0)));
  const path = walk(l, 'a', [RIGHT, RIGHT, RIGHT, RIGHT, left]);
  assert.deepEqual(path.map((p) => placeOf(p, 'a')[0]), [1495, 1500, 1500, 1500, 1495]);
  assert.deepEqual(placeOf(walk(l, 'a', [{ dx: 0, dy: -50, resize: false }]).at(-1), 'a'), [1490, 0, 100, 100]);
});
test('Tastenfolge: Größe endet am rechten Rand und beim Mindestmaß, der Platz bleibt', () => {
  const l = layoutOf(button('a', box(1480, 0)));
  assert.deepEqual(walk(l, 'a', [WIDER, WIDER]).map((p) => placeOf(p, 'a')), [[1480, 0, 120, 100], [1480, 0, 120, 100]]);
  assert.deepEqual(placeOf(walk(l, 'a', [{ dx: -50, dy: -50, resize: true }]).at(-1), 'a'), [1480, 0, 80, 60]);
});
test('Tastenaufnahme: Codes -> SC-Namen (US-Position)', () => {
  assert.equal(keyName('KeyZ'), 'z');
  assert.equal(keyName('Digit1'), '1');
  assert.equal(keyName('F13'), 'f13');
  assert.equal(keyName('Numpad5'), 'np_5');
  assert.equal(keyName('NumpadEnter'), 'np_enter');
  assert.equal(keyName('IntlBackslash'), 'oem_102');
  assert.equal(keyName('BracketLeft'), 'lbracket');
  assert.equal(keyName('ArrowUp'), 'up');
  assert.equal(keyName('PageDown'), 'pgdn');
  assert.equal(keyName('AltRight'), 'ralt');
  assert.equal(keyName('MetaLeft'), null);
  assert.equal(comboFromCodes(['AltLeft', 'KeyN']), 'lalt+n');
  assert.equal(comboFromCodes(['ControlLeft', 'AltRight', 'KeyO']), 'ralt+o');
  assert.equal(comboFromCodes(['AltRight']), 'ralt');
  assert.equal(comboFromCodes(['ShiftLeft', 'ControlLeft', 'AltLeft', 'KeyA', 'KeyB']), null);
  assert.equal(comboFromCodes(['MetaLeft', 'KeyA']), null);
  assert.equal(isModifierCode('ShiftRight'), true);
  assert.equal(isModifierCode('KeyA'), false);
});
test('Tastenaufnahme: jeder erkannte Name ist ein Name des Treibers', () => {
  const codes = ['Escape', 'Minus', 'Equal', 'Backspace', 'Tab', 'BracketLeft', 'BracketRight', 'Enter', 'Semicolon', 'Quote', 'Backquote', 'Backslash', 'Comma', 'Period', 'Slash', 'Space',
    'CapsLock', 'NumLock', 'ScrollLock', 'IntlBackslash', 'NumpadMultiply', 'NumpadSubtract', 'NumpadAdd', 'NumpadDecimal', 'NumpadEnter', 'NumpadDivide', 'Home', 'End', 'PageUp', 'PageDown',
    'Insert', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ControlLeft', 'ControlRight', 'ShiftLeft', 'ShiftRight', 'AltLeft', 'AltRight',
    ...[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => `Key${c}`), ...[...'0123456789'].flatMap((d) => [`Digit${d}`, `Numpad${d}`]), ...Array.from({ length: 24 }, (_, i) => `F${i + 1}`)];
  for (const c of codes) assert.equal(parseCombo(keyName(c)).spec, keyName(c), c);
  for (const c of ['F25', 'F0', 'MetaRight', 'ContextMenu', '']) assert.equal(keyName(c), null, c);
});
test('Spiel-Aktion im Dialog: dieselbe Regel wie im Server, auch Großbuchstaben', () => {
  const src = readFileSync('src/modules/controls/ui/dialogs.js', 'utf8');
  const rule = src.match(/^const ACTION = \/(.+)\/;$/m)[1];
  assert.ok(readFileSync('src/modules/controls/layout.ts', 'utf8').includes(`!/${rule}/.test(action)`), 'gleich wie in layout.ts');
  for (const name of ['toggleEquipHelmet', 'v_lights']) assert.match(name, new RegExp(rule));
  for (const name of ['1v_lights', '_v', 'v-lights', 'v lights', 'v']) assert.doesNotMatch(name, new RegExp(rule));
  assert.match(src, /'Nur Buchstaben, Ziffern und _ /);
});
test('Symbol-Auswahl im Dialog: alle im Sprite, enthält die Symbole der Vorlage Standard', () => {
  const src = readFileSync('src/modules/controls/ui/dialogs.js', 'utf8');
  const picks = [...src.slice(src.indexOf('const ICONS = {'), src.indexOf('};')).matchAll(/(\w+): '/g)].map((m) => m[1]);
  assert.ok(picks.length >= 10, 'Liste gefunden');
  for (const n of picks) assert.ok(hasIcon(n), n);
  const buttons = JSON.parse(readFileSync('src/modules/controls/data/layouts/standard.json', 'utf8')).items.flatMap((i) => i.buttons ?? []);
  assert.ok(buttons.length > 0);
  for (const b of buttons) assert.ok(picks.includes(b.icon), `${b.id}: ${b.icon}`);
});
