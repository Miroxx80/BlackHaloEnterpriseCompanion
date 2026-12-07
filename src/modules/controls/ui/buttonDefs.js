// Button-Dialog der Controls-Seite: reine Hilfsfunktionen ohne DOM (in Node testbar).
// Tastennamen wie im Treiber (src/modules/controls/input/keys.ts, US-Layout wie in den Star-Citizen-Keybinds).
// Geprüft wird immer auch auf dem Server; hier nur für Anzeige und frühe Fehlermeldungen.

/** Formen (Wert -> Name). Muss zu BUTTON_SHAPES in buttons.ts passen. */
export const SHAPES = [
  { id: 'eckig', label: 'Eckig' },
  { id: 'schraeg', label: 'Schräg' },
  { id: 'rund', label: 'Rund' },
  { id: 'abgerundet', label: 'Abgerundet' },
];
export const DEFAULT_SHAPE = 'eckig';
/** Höchstlänge der Beschriftung (wie LABEL_MAX im Server). */
export const LABEL_MAX = 40;
/** Halten in ms (wie im Server). */
export const HOLD_MIN = 10;
export const HOLD_MAX = 10000;
/** Aktionsname (Treiber game-action). */
export const ACTION_RE = /^[a-z][a-z0-9_]{1,63}$/;

/** Modifikatoren in der Reihenfolge, in der sie in einer Kombination stehen. */
export const MODIFIERS = ['lctrl', 'rctrl', 'lshift', 'rshift', 'lalt', 'ralt'];

/**
 * KeyboardEvent.code (physische Taste) -> Tastenname des Treibers. code beschreibt die Position wie ein Scancode,
 * deshalb passt das auch auf einer deutschen Tastatur: Die Taste mit „Y“ ist „z“ (wie im Spiel).
 */
const CODES = {
  Escape: 'escape', Minus: 'minus', Equal: 'equals', Backspace: 'backspace', Tab: 'tab',
  BracketLeft: 'lbracket', BracketRight: 'rbracket', Enter: 'enter', ControlLeft: 'lctrl', ControlRight: 'rctrl',
  Semicolon: 'semicolon', Quote: 'apostrophe', Backquote: 'grave', ShiftLeft: 'lshift', ShiftRight: 'rshift',
  Backslash: 'backslash', Comma: 'comma', Period: 'period', Slash: 'slash', AltLeft: 'lalt', AltRight: 'ralt',
  Space: 'space', CapsLock: 'capslock', NumLock: 'numlock', ScrollLock: 'scrolllock', IntlBackslash: 'oem_102',
  NumpadMultiply: 'np_multiply', NumpadSubtract: 'np_subtract', NumpadAdd: 'np_add', NumpadDecimal: 'np_period',
  NumpadEnter: 'np_enter', NumpadDivide: 'np_divide',
  Home: 'home', End: 'end', PageUp: 'pgup', PageDown: 'pgdn', Insert: 'insert', Delete: 'delete',
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
};

/** Tastenname zu KeyboardEvent.code oder null (Taste kennt der Treiber nicht, z. B. Windows-Taste). */
export function keyFromCode(code) {
  if (typeof code !== 'string') return null;
  if (Object.prototype.hasOwnProperty.call(CODES, code)) return CODES[code];
  let m = /^Key([A-Z])$/.exec(code);
  if (m) return m[1].toLowerCase();
  m = /^Digit([0-9])$/.exec(code);
  if (m) return m[1];
  m = /^Numpad([0-9])$/.exec(code);
  if (m) return `np_${m[1]}`;
  m = /^F([1-9]|1[0-9]|2[0-4])$/.exec(code);
  if (m) return `f${m[1]}`;
  return null;
}

/** Gedrückte Tasten (in Druckreihenfolge) als Kombination: Modifikatoren zuerst, höchstens 4 Tasten. */
export function comboOf(names) {
  const unique = [...new Set(names)].slice(0, 4);
  const mods = MODIFIERS.filter((m) => unique.includes(m));
  return [...mods, ...unique.filter((n) => !MODIFIERS.includes(n))].join('+');
}

/**
 * Tastenangabe wie der Treiber normalisieren (Kurzformen, Groß-/Kleinschreibung). keys: { keys: [...], aliases: {...} }
 * vom Server. Gibt den Namen (z. B. "lalt+n") oder { error } zurück.
 */
export function normalizeKeySpec(spec, keys) {
  if (typeof spec !== 'string' || !spec.trim()) return { error: 'Bitte eine Taste drücken oder eingeben.' };
  const parts = spec.split('+').map((p) => p.trim().toLowerCase());
  if (parts.some((p) => !p)) return { error: `„${spec}“ ist keine gültige Tastenangabe.` };
  const names = [];
  for (const p of parts) {
    const n = keys?.aliases?.[p] ?? p;
    if (!keys?.keys?.includes(n)) return { error: `Unbekannte Taste „${p}“. Beispiele: n, f1, lalt+n, np_1, space.` };
    if (names.includes(n)) return { error: `Taste „${n}“ doppelt.` };
    names.push(n);
  }
  if (names.length > 4) return { error: 'Höchstens 4 Tasten pro Kombination.' };
  const system = systemComboReason(names);
  if (system) return { error: `„${names.join('+')}“ ist gesperrt: Windows verarbeitet die Kombination selbst (${system}), sie käme nicht bei Star Citizen an.` };
  return names.join('+');
}

/** Kombinationen, die Windows selbst verarbeitet (gleiche Regel wie systemComboReason in input/keys.ts). */
export function systemComboReason(names) {
  const has = (...k) => k.some((n) => names.includes(n));
  const alt = has('lalt', 'ralt');
  const ctrl = has('lctrl', 'rctrl');
  if (alt && has('tab', 'escape')) return 'Fensterwechsel';
  if (alt && has('f4')) return 'schließt das Spiel';
  if (alt && has('space')) return 'Fenstermenü';
  if (ctrl && has('escape')) return has('lshift', 'rshift') ? 'Task-Manager' : 'Startmenü';
  if (ctrl && alt && has('delete', 'np_period')) return 'Sicherheitsbildschirm';
  return null;
}

/** Halten-Feld: leer = kurzer Druck (null), sonst ganze Zahl in den Grenzen; Fehler als { error }. */
export function parseHold(v) {
  const t = String(v ?? '').trim();
  if (!t) return null;
  const n = Number(t);
  if (!Number.isInteger(n) || n < HOLD_MIN || n > HOLD_MAX) return { error: `Halten: ganze Zahl von ${HOLD_MIN} bis ${HOLD_MAX} ms oder leer.` };
  return n;
}

/** Spiel-Aktion: leer = keine (null), sonst Aktionsname; Fehler als { error }. */
export function parseAction(v) {
  const t = String(v ?? '').trim();
  if (!t) return null;
  if (!ACTION_RE.test(t)) return { error: 'Spiel-Aktion: Kleinbuchstaben, Ziffern und _ (z. B. v_lights) oder leer.' };
  return t;
}

/** Schlüssel in der Anordnung -> Button-ID (Umkehrung von buttonKey; Panels "@log" usw. sind keine Buttons). */
export function idOfKey(key, buttons) {
  return buttons.find((b) => (b.id.startsWith('@') || b.id.startsWith('#') ? `@${b.id}` : b.id) === key)?.id ?? null;
}
