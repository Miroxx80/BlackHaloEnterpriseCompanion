import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findButton, placeButton, removeButton, moveGroup, upsertGroup, removeGroup, uniqueId, groupCode } from '../dist/modules/controls/ui/layoutOps.js';
import { keyName, isModifierCode, comboFromCodes } from '../dist/modules/controls/ui/keyCapture.js';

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
