// Reine Funktionen der Controls-Oberfläche: Layout-Operationen und Tastenaufnahme.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findButton, placeButton, removeButton, moveGroup, upsertGroup, removeGroup, uniqueId, groupCode } from '../dist/modules/controls/ui/layoutOps.js';
import { keyName, isModifierCode, comboFromCodes } from '../dist/modules/controls/ui/keyCapture.js';
import { parseCombo } from '../dist/modules/controls/input/keys.js';
import { hasIcon } from '../web/icons.js';

const lay = () => ({ version: 1, groups: [
  { id: 'a', label: 'A', code: 'AA', buttons: [{ id: 'x', label: 'X' }, { id: 'y', label: 'Y' }, { id: 'z', label: 'Z' }] },
  { id: 'b', label: 'B', code: 'BB', buttons: [] }] });
const ids = (l) => l.groups.map((g) => `${g.id}:${g.buttons.map((b) => b.id).join('')}`).join(' ');

test('placeButton: gleicher Index, Ende, andere Gruppe, leere Gruppe, neu, Eingabe unverändert', () => {
  const l = lay();
  const b = (id) => findButton(l, id).button;
  assert.equal(ids(placeButton(l, b('x'), 'a', 0)), 'a:xyz b:');
  assert.equal(ids(placeButton(l, b('x'), 'a', 2)), 'a:yzx b:');
  assert.equal(ids(placeButton(l, b('z'), 'a', 0)), 'a:zxy b:');
  assert.equal(ids(placeButton(l, b('y'), 'b', 0)), 'a:xz b:y');
  assert.equal(ids(placeButton(l, b('x'), 'b', 99)), 'a:yz b:x');
  assert.equal(ids(placeButton(l, { id: 'n', label: 'N' }, 'b', 0)), 'a:xyz b:n');
  assert.equal(placeButton(l, { id: 'y', label: 'Neu' }, 'a', 1).groups[0].buttons[1].label, 'Neu');
  assert.equal(ids(l), 'a:xyz b:');
});
test('upsert/remove Knopf und Gruppe, moveGroup', () => {
  assert.equal(ids(removeButton(lay(), 'y')), 'a:xz b:');
  assert.equal(ids(moveGroup(lay(), 'b', -1)), 'b: a:xyz');
  assert.equal(ids(moveGroup(lay(), 'a', -1)), 'a:xyz b:');
  assert.equal(ids(upsertGroup(lay(), { id: 'c', label: 'C', code: 'CC' })), 'a:xyz b: c:');
  assert.equal(upsertGroup(lay(), { id: 'a', label: 'Neu', code: 'NE' }).groups[0].buttons.length, 3);
  assert.equal(ids(removeGroup(lay(), 'a')), 'b:');
  assert.equal(findButton(lay(), 'z').index, 2);
  assert.equal(findButton(lay(), 'q'), null);
});
test('uniqueId und groupCode', () => {
  assert.equal(uniqueId(lay(), 'Türen & Rampe', 'knopf'), 'tueren-rampe');
  assert.equal(uniqueId(lay(), 'X', 'knopf'), 'x-2');
  assert.equal(uniqueId(lay(), 'A', 'gruppe'), 'a-2');
  assert.equal(uniqueId(lay(), '!!!', 'knopf'), 'knopf');
  assert.equal(groupCode('Übersicht'), 'UE');
  assert.equal(groupCode('—'), 'GR');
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
test('Symbol-Auswahl im Dialog: alle im Sprite, enthält die Symbole beider Vorlagen', () => {
  const src = readFileSync('src/modules/controls/ui/dialogs.js', 'utf8');
  const picks = [...src.slice(src.indexOf('const ICONS = {'), src.indexOf('};')).matchAll(/(\w+): '/g)].map((m) => m[1]);
  assert.ok(picks.length >= 10, 'Liste gefunden');
  for (const n of picks) assert.ok(hasIcon(n), n);
  for (const p of ['live', 'ptu']) {
    const tpl = JSON.parse(readFileSync(`src/modules/controls/data/layouts/${p}.json`, 'utf8'));
    for (const b of tpl.groups.flatMap((g) => g.buttons)) assert.ok(picks.includes(b.icon), `${p}/${b.id}: ${b.icon}`);
  }
});
