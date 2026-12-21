// Reine Funktionen der Controls-Oberfläche: Bedienung per Tastatur, Tastenaufnahme und Symbolauswahl.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { find } from '../dist/modules/controls/ui/items.js';
import { LIMITS } from '../dist/modules/controls/ui/geometry.js';
import { LIMITS as SERVER_LIMITS } from '../dist/modules/controls/layout.js';
import { keyName, isModifierCode, comboFromCodes } from '../dist/modules/controls/ui/keyCapture.js';
import { parseCombo } from '../dist/modules/controls/input/keys.js';
import { hasIcon } from '../web/icons.js';

test('Grenzen gleich: Server und Oberfläche', () => assert.deepEqual(SERVER_LIMITS, LIMITS));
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
