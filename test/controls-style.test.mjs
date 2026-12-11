// Aussehen von Knöpfen und Ordnern: strenge Prüfung, Normalform, Schriftfarbe, Klassen und Variablen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BORDERS, WIDTHS, THICKNESS, PALETTE, parseStyle, inkOn, lookOf } from '../dist/modules/controls/ui/style.js';

/** WCAG-Kontrast, hier unabhängig von style.js gerechnet. */
function contrast(a, b) {
  const luminance = (hex) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [dark, bright] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (bright + 0.05) / (dark + 0.05);
}

test('parseStyle: feste Reihenfolge, Farben klein geschrieben, Eingabe unverändert', () => {
  const raw = Object.freeze({ face: '#1B2A41', glow: true, edge: '#4FB3FF', width: 'medium', border: 'striped' });
  const style = parseStyle(raw);
  assert.equal(JSON.stringify(style), '{"border":"striped","width":"medium","edge":"#4fb3ff","glow":true,"face":"#1b2a41"}');
  assert.equal(JSON.stringify(parseStyle(style)), JSON.stringify(style), 'Normalform bleibt');
});

test('parseStyle: Standardwerte fallen weg, ohne Rest gibt es kein Aussehen', () => {
  for (const raw of [undefined, {}, { border: 'solid', width: 'thin', glow: false }, { edge: undefined, face: undefined }]) assert.equal(parseStyle(raw), undefined);
  assert.equal(JSON.stringify(parseStyle({ border: 'solid', width: 'thick', glow: false })), '{"width":"thick"}');
});

test('parseStyle: alles andere abgelehnt, mit Grund', () => {
  const object = 'style muss ein Objekt sein';
  const border = 'style.border muss solid, dashed oder striped sein';
  const width = 'style.width muss thin, medium oder thick sein';
  const glow = 'style.glow muss true oder false sein';
  const color = (name) => `style.${name} muss eine Farbe wie #4fb3ff sein`;
  for (const [raw, message] of [
    [null, object],
    [[], object],
    ['x', object],
    [{ foo: 1 }, 'style: unbekanntes Feld „foo“'],
    [{ 'abcdefghijklmnopqrst': 1 }, 'style: unbekanntes Feld „abcdefghijklmnop“'],
    [JSON.parse('{"__proto__":1}'), 'style: unbekanntes Feld „__proto__“'],
    [{ border: 'dotted' }, border],
    [{ border: 'constructor' }, border],
    [{ border: null }, border],
    [{ width: 2 }, width],
    [{ glow: 'ja' }, glow],
    [{ edge: '#fff' }, color('edge')],
    [{ edge: 'red' }, color('edge')],
    [{ edge: '#4fb3ff\n' }, color('edge')],
    [{ edge: ['#4fb3ff'] }, color('edge')],
    [{ face: ' #ffffff' }, color('face')],
    [{ face: '#12345g' }, color('face')],
    [{ face: null }, color('face')],
  ]) assert.throws(() => parseStyle(raw), { message }, JSON.stringify(raw));
});

test('inkOn: weiß oder schwarz, immer mindestens 4,5:1', () => {
  assert.equal(inkOn('#1b2a41'), '#ffffff');
  assert.equal(inkOn('#f5d547'), '#000000');
  const greys = Array.from({ length: 256 }, (_, i) => `#${i.toString(16).padStart(2, '0').repeat(3)}`);
  for (const hex of [...greys, ...PALETTE.map((p) => p.hex)]) {
    const ink = inkOn(hex);
    assert.ok(['#ffffff', '#000000'].includes(ink), hex);
    assert.ok(contrast(ink, hex) >= 4.5, `${hex}: ${contrast(ink, hex)}`);
  }
});

test('lookOf: Klassen und Variablen nur für das, was gesetzt ist', () => {
  assert.deepEqual(lookOf(undefined), { classes: [], vars: {} });
  assert.deepEqual(lookOf({ border: 'striped', width: 'medium', face: '#f5d547' }), {
    classes: ['look', 'look-striped', 'look-face'],
    vars: { '--look-t': '6px', '--look-face': '#f5d547', '--look-ink': '#000000' },
  });
  assert.deepEqual(lookOf({ border: 'dashed', edge: '#4fb3ff', glow: true }), {
    classes: ['look', 'look-dashed', 'look-glow'],
    vars: { '--look-t': '2px', '--look-edge': '#4fb3ff' },
  });
  assert.deepEqual(lookOf({ glow: true }), { classes: ['look', 'look-glow'], vars: { '--look-t': '1px' } });
});

test('lookOf: Stärke je Randart', () => {
  const px = BORDERS.map((border) => WIDTHS.map((width) => lookOf({ border, width }).vars['--look-t']));
  assert.deepEqual(px, [['1px', '3px', '6px'], ['2px', '4px', '6px'], ['4px', '6px', '8px']]);
  assert.deepEqual(Object.keys(THICKNESS), BORDERS);
});

test('Palette: 12 eindeutige Namen und Farben, alle gültig', () => {
  assert.equal(PALETTE.length, 12);
  for (const key of ['name', 'hex']) assert.equal(new Set(PALETTE.map((p) => p[key])).size, 12, key);
  for (const { hex } of PALETTE) assert.deepEqual(parseStyle({ edge: hex, face: hex }), { edge: hex, face: hex });
});
