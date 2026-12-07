// KeyboardEvent.code -> Tastenname wie in input/keys.ts (US-Position, nicht das aufgedruckte Zeichen).

const NAMES = {
  Escape: 'escape', Minus: 'minus', Equal: 'equals', Backspace: 'backspace', Tab: 'tab',
  BracketLeft: 'lbracket', BracketRight: 'rbracket', Enter: 'enter', Semicolon: 'semicolon',
  Quote: 'apostrophe', Backquote: 'grave', Backslash: 'backslash', Comma: 'comma', Period: 'period',
  Slash: 'slash', Space: 'space', CapsLock: 'capslock', NumLock: 'numlock', ScrollLock: 'scrolllock',
  IntlBackslash: 'oem_102',
  NumpadMultiply: 'np_multiply', NumpadSubtract: 'np_subtract', NumpadAdd: 'np_add',
  NumpadDecimal: 'np_period', NumpadEnter: 'np_enter', NumpadDivide: 'np_divide',
  Home: 'home', End: 'end', PageUp: 'pgup', PageDown: 'pgdn', Insert: 'insert', Delete: 'delete',
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  ControlLeft: 'lctrl', ControlRight: 'rctrl', ShiftLeft: 'lshift', ShiftRight: 'rshift',
  AltLeft: 'lalt', AltRight: 'ralt',
};
const MODIFIERS = new Set(['ControlLeft', 'ControlRight', 'ShiftLeft', 'ShiftRight', 'AltLeft', 'AltRight']);

export function keyName(code) {
  if (NAMES[code]) return NAMES[code];
  let m;
  if ((m = /^Key([A-Z])$/.exec(code))) return m[1].toLowerCase();
  if ((m = /^Digit([0-9])$/.exec(code))) return m[1];
  if ((m = /^F([1-9]|1[0-9]|2[0-4])$/.exec(code))) return `f${m[1]}`;
  if ((m = /^Numpad([0-9])$/.exec(code))) return `np_${m[1]}`;
  return null;
}

export const isModifierCode = (code) => MODIFIERS.has(code);

/** Modifier zuerst (in gegebener Reihenfolge), dann die übrigen Tasten. null bei unbekannter Taste oder mehr als 4. */
export function comboFromCodes(codes) {
  if (codes.length === 0 || codes.length > 4) return null;
  // AltGr meldet Windows als ControlLeft + AltRight; das Strg gehört nicht dazu.
  const list = codes.includes('AltRight') ? codes.filter((c) => c !== 'ControlLeft') : codes;
  const names = [...list.filter(isModifierCode), ...list.filter((c) => !isModifierCode(c))].map(keyName);
  return names.includes(null) ? null : names.join('+');
}
