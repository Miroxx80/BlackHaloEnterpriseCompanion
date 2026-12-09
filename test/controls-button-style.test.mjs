// Button-Gestaltung (experimentell, controls.buttonStyle, Controls 0.9.0): Modell und strenge Prüfung (checkStyle,
// deutsche Meldungen), nachsichtiges Laden (sanitizeStyle), Palette und Kontrast-Hinweise, Darstellungshilfen
// (styleVars, dashFor, outlinePath) und der Server (Schalter-Gate 403, PATCH ersetzt bzw. löscht, Datei ohne leeres
// style, Laden verwirft nur einzelne Felder).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../dist/core/app.js';
import { createButtonStore } from '../dist/modules/controls/buttons.js';
import {
  BORDER_WIDTHS, PALETTE, autoInk, checkStyle, contrast, customColorText, dashFor, effectiveColors, oklabDistance, outlinePath, sanitizeStyle, styleKey, styleVars,
  styleWarnings,
} from '../dist/modules/controls/ui/buttonStyle.js';
import { hasIcon } from '../web/icons.js';

const roots = [];
const newRoot = () => {
  const dir = mkdtempSync(join(tmpdir(), 'bh-style-'));
  roots.push(dir);
  return dir;
};
after(() => roots.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const CONFIG = [
  { id: 'gear', label: 'Fahrwerk', key: 'n', icon: 'gear' },
  { id: 'lights', label: 'Lichter', key: 'l', icon: 'lights' },
];
/** Neuer Datenordner; experimental per Einstellung (änderbar zur Laufzeit). */
async function withApp(dataRoot, fn) {
  const app = await startApp({
    overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock', enabled: true, buttons: CONFIG } } },
    dataRoot,
    localConfigPath: join(dataRoot, 'local.json'),
  });
  const base = `http://127.0.0.1:${app.port}`;
  const send = async (method, path, body) => {
    const r = await fetch(`${base}${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const exp = (enabled) => send('PATCH', '/api/settings/general', { experimental: { enabled } });
  try {
    await fn({ send, exp, api: (m, p, b) => send(m, `/api/controls${p}`, b) });
  } finally {
    await app.stop();
  }
}
const fileOf = (dataRoot) => join(dataRoot, 'controls', 'buttons-live.json');
const FULL = { face: '#1B2A41', edge: '#4fb3ff', icon: '#4FB3FF', text: '#ece9e2', border: { width: 'medium', line: 'dashed', glow: true } };

test('checkStyle: Normalform (klein, feste Reihenfolge, Standardrand weg, none ohne line/glow, leer = null)', () => {
  assert.deepEqual(checkStyle(FULL), { style: { face: '#1b2a41', edge: '#4fb3ff', icon: '#4fb3ff', text: '#ece9e2', border: { width: 'medium', line: 'dashed', glow: true } } });
  assert.equal(JSON.stringify(checkStyle({ border: { glow: true, line: 'dotted', width: 'thick' }, text: '#AAAAAA' }).style), '{"text":"#aaaaaa","border":{"width":"thick","line":"dotted","glow":true}}');
  assert.deepEqual(checkStyle({ border: { width: 'none', line: 'dashed', glow: true } }), { style: { border: { width: 'none' } } });
  // Standardrand (1 px, durchgezogen, ohne Leuchten) ist dasselbe wie kein Rand-Feld
  assert.deepEqual(checkStyle({ face: '#2b3036', border: { width: 'thin', line: 'solid', glow: false } }), { style: { face: '#2b3036' } });
  assert.deepEqual(checkStyle({ border: { line: 'dotted' } }), { style: { border: { width: 'thin', line: 'dotted', glow: false } } });
  for (const empty of [null, undefined, {}, { border: {} }, { face: null }, { border: null }]) assert.deepEqual(checkStyle(empty), { style: null }, JSON.stringify(empty));
  assert.equal(styleKey(checkStyle({ FACE: 1 }).style), 'null');
});

test('checkStyle: jede Meldung deutsch', () => {
  const bad = [
    ['x', 'Gestaltung muss ein Objekt sein'],
    [[1], 'Gestaltung muss ein Objekt sein'],
    [{ farbe: '#ffffff' }, 'Gestaltung: unbekanntes Feld „farbe“'],
    [{ a: 1, b: 2, c: 3, d: 4 }, 'Gestaltung: unbekannte Felder „a“, „b“, „c“'],
    [{ ['x'.repeat(40)]: 1 }, `Gestaltung: unbekanntes Feld „${'x'.repeat(16)}“`],
    [{ face: 'red' }, 'Farbe für Fläche muss im Format #rrggbb sein (z. B. #4fb3ff)'],
    [{ edge: '#fff' }, 'Farbe für Rand muss im Format #rrggbb sein (z. B. #4fb3ff)'],
    [{ icon: 123 }, 'Farbe für Symbol muss im Format #rrggbb sein (z. B. #4fb3ff)'],
    [{ text: '#gggggg' }, 'Farbe für Text muss im Format #rrggbb sein (z. B. #4fb3ff)'],
    [{ text: ' #ffffff' }, 'Farbe für Text muss im Format #rrggbb sein (z. B. #4fb3ff)'],
    [{ border: 'thick' }, 'Rand muss ein Objekt sein'],
    [{ border: { color: '#ffffff' } }, 'Rand: unbekanntes Feld „color“'],
    [{ border: { width: 'huge' } }, 'Randstärke muss none, thin, medium oder thick sein'],
    [{ border: { width: 'constructor' } }, 'Randstärke muss none, thin, medium oder thick sein'],
    [{ border: { width: 2 } }, 'Randstärke muss none, thin, medium oder thick sein'],
    [{ border: { line: 'double' } }, 'Randstil muss solid, dashed oder dotted sein'],
    [{ border: { glow: 'yes' } }, 'Leuchten muss true oder false sein'],
  ];
  for (const [raw, msg] of bad) assert.deepEqual(checkStyle(raw), { error: msg }, JSON.stringify(raw));
});

test('sanitizeStyle: ungültige Felder fallen einzeln weg, der Rest bleibt', () => {
  assert.deepEqual(sanitizeStyle({ face: 'rot', edge: '#4FB3FF', x: 1, border: { width: 'huge', line: 'dotted', glow: 'ja', y: 1 } }), {
    style: { edge: '#4fb3ff', border: { width: 'thin', line: 'dotted', glow: false } },
    dropped: ['„x“', 'Fläche', 'Rand „y“', 'Randstärke', 'Leuchten'],
  });
  assert.deepEqual(sanitizeStyle('kaputt'), { style: null, dropped: ['Gestaltung'] });
  assert.deepEqual(sanitizeStyle({ border: 5, text: '#ffffff' }), { style: { text: '#ffffff' }, dropped: ['Rand'] });
  assert.deepEqual(sanitizeStyle(null), { style: null, dropped: [] });
  assert.deepEqual(sanitizeStyle(FULL), { style: checkStyle(FULL).style, dropped: [] });
});

test('Kontrast und Palette: bekannte Werte, Automatik, keine Hinweise für Palettenflächen', () => {
  assert.equal(contrast('#ffffff', '#000000'), 21);
  assert.equal(contrast('#123456', '#123456'), 1);
  assert.equal(Math.round(contrast('#ece9e2', '#171a1d') * 10) / 10, 14.4); // --text auf --s1 (shell.css)
  assert.equal(oklabDistance('#ff8f1f', '#ff8f1f'), 0);
  assert.equal(autoInk('#f5d547'), '#0e1012');
  assert.equal(autoInk('#1b2a41'), '#ece9e2');
  assert.equal(PALETTE.length, 12);
  assert.equal(new Set(PALETTE.map((p) => p.hex)).size, 12);
  for (const p of PALETTE) {
    assert.match(p.hex, /^#[0-9a-f]{6}$/);
    assert.ok(oklabDistance(p.hex, '#ff8f1f') >= 0.08, `${p.name} zu nah an Amber`);
    assert.deepEqual(styleWarnings({ face: p.hex }), [], `Fläche ${p.name}`);
    for (const border of [undefined, { width: 'thick', line: 'dotted', glow: true }]) assert.deepEqual(styleWarnings(checkStyle({ face: p.hex, border }).style), [], `Fläche ${p.name}`);
    if (p.use === 'accent') {
      assert.ok(contrast(p.hex, '#171a1d') >= 4.4, `${p.name} gegen --s1`);
      assert.deepEqual(styleWarnings({ edge: p.hex }), [], `Rand ${p.name}`);
      assert.deepEqual(styleWarnings({ icon: p.hex }), [], `Symbol ${p.name}`);
    }
  }
  // Symbol ohne Angabe: Amber, außer es hebt sich nicht ab (dann Tinte)
  assert.equal(effectiveColors({ face: '#1b2a41' }).icon, '#ff8f1f');
  assert.equal(effectiveColors({ face: '#f5d547' }).icon, '#0e1012');
  assert.equal(effectiveColors(null).text, '#ece9e2');
});

test('Hinweise: Text, Symbol, Rand, ohne Rand, ähnlich „gedrückt“', () => {
  assert.match(styleWarnings({ face: '#f5d547', text: '#ece9e2' })[0], /^Text ist auf dieser Fläche schlecht lesbar \(Kontrast 1,\d:1, empfohlen ab 4,5:1\)\.$/);
  assert.match(styleWarnings({ face: '#1b2a41', icon: '#2b3036' })[0], /^Symbol hebt sich kaum von der Fläche ab \(1,\d:1, empfohlen ab 3:1\)\.$/);
  assert.deepEqual(styleWarnings({ edge: '#1b2a41' }), ['Rand ist kaum zu sehen.']);
  assert.deepEqual(styleWarnings({ border: { width: 'none' } }), ['Ohne Rand hebt sich der Button kaum vom Hintergrund ab.']);
  assert.deepEqual(styleWarnings({ face: '#ff9020' }), ['Fläche ähnelt der Farbe für „gedrückt“; die Rückmeldung beim Drücken ist schwerer zu sehen.']);
  assert.deepEqual(styleWarnings(null), []);
});

test('Zustand „fehlgeschlagen“: Text und Tastenkappe in Systemfarben, lesbar auf der Fehlerfläche (auch bei heller Gestaltung)', () => {
  const css = readFileSync(new URL('../web/shell.css', import.meta.url), 'utf8');
  const i = css.indexOf('.key.failed {');
  assert.ok(i >= 0);
  const rule = css.slice(i, css.indexOf('}', i));
  // Ohne diese beiden bliebe die Tinte der Gestaltung (dunkel bei heller Fläche) auf der dunkelroten Fehlerfläche
  assert.match(rule, /--fg: var\(--text\);/);
  assert.match(rule, /--cap: var\(--text-dim\);/);
  const face = rule.match(/--face: color-mix\(in srgb, var\(--bad\) (\d+)%, var\(--s1\)\)/);
  assert.ok(face, 'Fehlerfläche');
  const root = (name) => css.match(new RegExp(`--${name}: (#[0-9a-f]{6});`))[1];
  const rgb = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
  const p = Number(face[1]) / 100;
  const mixed = `#${rgb(root('bad')).map((v, k) => Math.round(v * p + rgb(root('s1'))[k] * (1 - p)).toString(16).padStart(2, '0')).join('')}`;
  assert.ok(contrast(root('text'), mixed) >= 4.5, `Text ${contrast(root('text'), mixed)}`);
  assert.ok(contrast(root('text-dim'), mixed) >= 4.5, `Tastenkappe ${contrast(root('text-dim'), mixed)}`);
  // Vorher: Automatik-Tinte heller Palettenflächen auf der Fehlerfläche (Kontrast ~1,3)
  for (const pal of PALETTE.filter((x) => effectiveColors({ face: x.hex }).text === '#0e1012')) assert.ok(contrast('#0e1012', mixed) < 2, pal.name);
});

test('Eigene Farbe wählen: ohne Eingabe gilt die Farbe, die das Farbfeld zeigt', () => {
  assert.equal(customColorText('', '#171A1D'), '#171a1d');
  assert.equal(customColorText('  ', '#4fb3ff'), '#4fb3ff');
  assert.equal(customColorText('#12', '#4fb3ff'), '#12', 'Eingetipptes bleibt (auch unfertig)');
  assert.equal(customColorText('#abcdef', '#4fb3ff'), '#abcdef');
  assert.equal(customColorText('', ''), '');
  assert.equal(checkStyle({ face: customColorText('', '#171a1d') }).style.face, '#171a1d');
});

test('Darstellung: dashFor, styleVars, outlinePath (gleich wie der clip-path)', () => {
  assert.equal(dashFor('thin', 'solid'), 'none');
  assert.equal(dashFor('thin', 'dashed'), '4 3');
  assert.equal(dashFor('thick', 'dashed'), '12 8');
  assert.equal(dashFor('thin', 'dotted'), '0 3');
  assert.equal(dashFor('thick', 'dotted'), '0 12');
  assert.deepEqual(BORDER_WIDTHS, { none: 0, thin: 1, medium: 2, thick: 4 });
  assert.deepEqual(styleVars(null), {});
  assert.deepEqual(styleVars({ face: '#f5d547' }), {
    '--st-face': '#f5d547', '--st-face-hi': 'color-mix(in srgb, #f5d547 88%, #ffffff)', '--st-ink': '#0e1012', '--st-cap': '#0e1012', '--st-ic-auto': '#0e1012',
    '--st-bw': '1px', '--st-dash': 'none', '--st-glow': '0',
  });
  assert.deepEqual(styleVars(checkStyle(FULL).style), {
    '--st-face': '#1b2a41', '--st-face-hi': 'color-mix(in srgb, #1b2a41 88%, #ffffff)', '--st-edge': '#4fb3ff', '--st-edge-hi': 'color-mix(in srgb, #4fb3ff 75%, #ffffff)',
    '--st-text': '#ece9e2', '--st-cap': '#ece9e2', '--st-icon': '#4fb3ff', '--st-bw': '2px', '--st-dash': '6 4', '--st-glow': '1',
  });
  assert.equal(styleVars({ border: { width: 'none' } })['--st-bw'], '0px');
  // Umrisse in px (192 × 144 = 16 × 12 Zellen)
  assert.equal(outlinePath('eckig', 192, 144), 'M0 0 L192 0 L192 126 L174 144 L0 144 Z');
  assert.equal(outlinePath('schraeg', 192, 144), 'M18 0 L192 0 L174 144 L0 144 Z');
  assert.match(outlinePath('rund', 192, 144), /^M72 0 L120 0 A72 72 0 0 1 192 72 /);
  assert.match(outlinePath('abgerundet', 192, 144), /^M16 0 L176 0 A16 16 0 0 1 192 16 /);
  assert.equal(outlinePath('custom', 120, 60, { w: 2, h: 1, points: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 1 }] }), 'M0 0 L120 0 L60 60 Z');
});

test('Datei: Laden verwirft nur kaputte Felder (Warnung), Button bleibt; ohne Gestaltung kein style in der Datei', () => {
  const dataDir = join(newRoot(), 'controls');
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(dataDir, 'buttons-live.json'), JSON.stringify({
    version: 1,
    buttons: [
      { id: 'a', label: 'Alpha', key: 'a', style: { face: '#GGGGGG', edge: '#4FB3FF', border: { width: 'fat', glow: true } } },
      { id: 'b', label: 'Beta', key: 'b', style: 'kaputt' },
      { id: 'c', label: 'Gamma', key: 'c', style: {} },
    ],
  }));
  const warnings = [];
  const store = createButtonStore({ dataDir, profile: () => 'live', seed: [], hasIcon, warn: (m) => warnings.push(m) });
  const list = store.list();
  assert.deepEqual(list.map((b) => [b.id, b.style]), [['a', { edge: '#4fb3ff', border: { width: 'thin', line: 'solid', glow: true } }], ['b', undefined], ['c', undefined]]);
  assert.deepEqual(warnings, ['Button Alpha: Gestaltung teilweise verworfen (Fläche, Randstärke)', 'Button Beta: Gestaltung teilweise verworfen (Gestaltung)']);
  store.update('c', { label: 'Gamma 2' });
  const disk = JSON.parse(readFileSync(join(dataDir, 'buttons-live.json'), 'utf8')).buttons;
  assert.deepEqual(disk[0].style, { edge: '#4fb3ff', border: { width: 'thin', line: 'solid', glow: true } });
  assert.equal('style' in disk[1], false);
  assert.equal('style' in disk[2], false);
});

test('Server: Schalter aus → 403 für jede Änderung der Gestaltung; andere Änderungen behalten sie; null löscht', async () => {
  const dataRoot = newRoot();
  await withApp(dataRoot, async ({ api, exp }) => {
    // aus (Standard): anlegen mit style und Ändern -> 403, ohne style geht es
    let r = await api('POST', '/buttons', { label: 'Neu', key: 'x', style: { face: '#1b2a41' } });
    assert.equal(r.status, 403);
    assert.match(r.body.error, /^Button-Gestaltung ist eine experimentelle Funktion/);
    r = await api('PATCH', '/buttons/gear', { style: { face: '#1b2a41' } });
    assert.equal(r.status, 403);
    // GET: Grenzen mit Palette
    r = await api('GET', '/buttons');
    assert.equal(r.body.limits.style.palette.length, 12);
    assert.deepEqual(r.body.limits.style.widths, { none: 0, thin: 1, medium: 2, thick: 4 });
    assert.deepEqual(r.body.limits.style.lines, ['solid', 'dashed', 'dotted']);
    // an: setzen, ungültig -> 400 mit Meldung
    assert.equal((await exp(true)).status, 200);
    r = await api('PATCH', '/buttons/gear', { style: { face: 'blau' } });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, 'Farbe für Fläche muss im Format #rrggbb sein (z. B. #4fb3ff)');
    r = await api('PATCH', '/buttons/gear', { style: FULL });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.style, checkStyle(FULL).style);
    r = await api('POST', '/buttons', { label: 'Neu', key: 'x', style: { border: { width: 'thick' } } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.style, { border: { width: 'thick', line: 'solid', glow: false } });
    const created = r.body.id;
    // style ersetzt komplett (kein Teil-Merge)
    r = await api('PATCH', '/buttons/gear', { style: { edge: '#a98bff' } });
    assert.deepEqual(r.body.style, { edge: '#a98bff' });
    r = await api('PATCH', '/buttons/gear', { style: FULL });
    // aus: Beschriftung ändern behält die Gestaltung, unveränderter style geht durch, Löschen und Ändern -> 403
    assert.equal((await exp(false)).status, 200);
    r = await api('PATCH', '/buttons/gear', { label: 'Fahrwerk 2' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.style, checkStyle(FULL).style);
    r = await api('PATCH', '/buttons/gear', { label: 'Fahrwerk 3', style: FULL });
    assert.equal(r.status, 200, 'gleiche Gestaltung (andere Schreibweise) ist keine Änderung');
    for (const style of [null, {}, { face: '#2b3036' }]) {
      r = await api('PATCH', '/buttons/gear', { style });
      assert.equal(r.status, 403, JSON.stringify(style));
    }
    r = await api('GET', '/buttons');
    const gear = r.body.buttons.find((b) => b.id === 'gear');
    assert.equal(gear.label, 'Fahrwerk 3');
    assert.deepEqual(gear.style, checkStyle(FULL).style, 'gespeicherte Gestaltung bleibt sichtbar');
    // an: null bzw. {} löscht
    await exp(true);
    r = await api('PATCH', `/buttons/${created}`, { style: {} });
    assert.equal(r.status, 200);
    assert.equal('style' in r.body, false);
    r = await api('PATCH', '/buttons/gear', { style: null });
    assert.equal('style' in r.body, false);
    const disk = JSON.parse(readFileSync(fileOf(dataRoot), 'utf8')).buttons;
    assert.ok(disk.every((b) => !('style' in b)), 'leeres style steht nicht in der Datei');
  });
});
