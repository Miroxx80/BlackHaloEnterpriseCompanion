// Aussehen von Knöpfen und Ordnern: strenge Prüfung, Normalform, Schriftfarbe, Klassen und Variablen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BORDERS, WIDTHS, THICKNESS, PALETTE, parseStyle, parseFolderStyle, inkOn, chargeColors, lookOf } from '../dist/modules/controls/ui/style.js';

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
  const raw = Object.freeze({ charge: '#2FC4B2', face: '#1B2A41', glow: true, edge: '#4FB3FF', width: 'medium', border: 'striped' });
  const style = parseStyle(raw);
  assert.equal(JSON.stringify(style), '{"border":"striped","width":"medium","edge":"#4fb3ff","glow":true,"face":"#1b2a41","charge":"#2fc4b2"}');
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
    [{ charge: '#fff' }, color('charge')],
    [{ charge: 'orange' }, color('charge')],
    [{ charge: null }, color('charge')],
  ]) assert.throws(() => parseStyle(raw), { message }, JSON.stringify(raw));
});

test('parseFolderStyle: wie am Knopf, nur ohne Farbe beim Aufladen', () => {
  assert.equal(JSON.stringify(parseFolderStyle({ face: '#1B2A41', border: 'dashed' })), '{"border":"dashed","face":"#1b2a41"}');
  for (const raw of [undefined, {}, { width: 'thin' }]) assert.equal(parseFolderStyle(raw), undefined);
  assert.throws(() => parseFolderStyle(null), { message: 'style muss ein Objekt sein' });
  assert.throws(() => parseFolderStyle({ foo: 1 }), { message: 'style: unbekanntes Feld „foo“' });
  for (const charge of ['#4fb3ff', undefined]) {
    assert.throws(() => parseFolderStyle({ charge }), { message: 'style: unbekanntes Feld „charge“ (gibt es nur am Knopf)' });
  }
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

test('lookOf: nur die Farbe beim Aufladen ändert sonst nichts', () => {
  const { classes, vars } = lookOf({ charge: '#4fb3ff' });
  assert.deepEqual(classes, [], 'keine Klasse look');
  assert.deepEqual(Object.keys(vars), ['--look-charge', '--look-charge-top', '--look-charge-fill', '--look-charge-still']);
  assert.equal(vars['--look-charge'], '#4fb3ff');
  const { classes: both, vars: all } = lookOf({ edge: '#e5484d', charge: '#4fb3ff' });
  assert.deepEqual(both, ['look']);
  assert.deepEqual(all, { '--look-t': '1px', '--look-edge': '#e5484d', ...vars });
});

test('chargeColors: bei jeder Farbe lesbar und vom Grund zu unterscheiden', () => {
  // Werte aus web/shell.css: --text, --amber-hi (Symbol), --s1 (Fläche über der Füllung)
  const [text, symbol, ground] = ['#ece9e2', '#ffa94d', '#171a1d'];
  const steps = [0, 51, 102, 153, 204, 255].map((v) => v.toString(16).padStart(2, '0'));
  const cube = steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => `#${r}${g}${b}`)));
  for (const hex of [...cube, '#010101', '#0a0b0d', '#767676', '#ff8f1f', ...PALETTE.map((p) => p.hex)]) {
    const { line, top, fill, still } = chargeColors(hex);
    for (const c of [line, top, fill, still]) assert.match(c, /^#[0-9a-f]{6}$/, hex);
    for (const [name, c] of Object.entries({ top, fill, still })) {
      assert.ok(contrast(text, c) >= 4.5, `${hex} Text auf ${name}: ${contrast(text, c)}`);
      assert.ok(contrast(symbol, c) >= 3, `${hex} Symbol auf ${name}: ${contrast(symbol, c)}`);
    }
    assert.ok(contrast(fill, ground) >= 1.5, `${hex} Füllung zum Grund: ${contrast(fill, ground)}`);
    assert.ok(contrast(still, ground) >= 1.15, `${hex} Tönung zum Grund: ${contrast(still, ground)}`);
    assert.ok(contrast(line, ground) >= 4.5, `${hex} Oberkante zum Grund: ${contrast(line, ground)}`);
    assert.ok(contrast(line, top) >= 1.8, `${hex} Oberkante zur Füllung: ${contrast(line, top)}`);
  }
  for (const hex of ['#ffffff', '#f5d547', '#4fb3ff', '#ff8f1f']) assert.equal(chargeColors(hex).line, hex, 'helle Farben bleiben, wie sie sind');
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
