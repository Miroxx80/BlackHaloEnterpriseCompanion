// Eigene Button-Formen, freie Platzierung von Symbol, Text und Taste (parts, Controls 0.8.0, experimentell
// controls.shapeEditor): Modell, Normalisierung und Prüfung (Meldungen mit Kästchen), Warnungen (Überdeckung, ragt aus
// dem Umriss, Texthöhe), Prozentlage, Belegungsschlüssel, Parität Server = Oberfläche, REST (POST/PUT/PATCH, Modus-
// wechsel, Schalter), keine Belegungsfolgen (kein 409/relocate, Anordnungen byte-gleich) und nachsichtiges Laden.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../dist/core/app.js';
import { createShapeStore } from '../dist/modules/controls/shapes.js';
import {
  ICON_SIZE_CELLS, PART_KEYS, PART_MIN, PART_NAMES, PART_SIZES, PART_STEP, TEXT_ALIGNS, TEXT_LINE_HEIGHT, TEXT_LINES, TEXT_SIZE_CELLS,
  TEXT_SUB_BESIDE, TEXT_SUB_CELLS,
  checkShapeGeometry, geometryKey, labelBox, partPercent, partsWarnings, shapeMask,
} from '../dist/modules/controls/ui/shapeGeometry.js';

const roots = [];
const newRoot = () => {
  const dir = mkdtempSync(join(tmpdir(), 'bh-parts-'));
  roots.push(dir);
  return dir;
};
after(() => roots.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const CONFIG = [
  { id: 'gear', label: 'Fahrwerk', key: 'n', icon: 'gear' },
  { id: 'lights', label: 'Lichter', key: 'l', icon: 'lights' },
  { id: 'scan', label: 'Scan', key: 'tab' },
];
function root(experimental) {
  const dataRoot = newRoot();
  writeFileSync(join(dataRoot, 'local.json'), JSON.stringify({ experimental: { enabled: experimental } }));
  return dataRoot;
}
async function withApp(dataRoot, fn) {
  const app = await startApp({
    overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock', enabled: true, buttons: CONFIG } } },
    dataRoot,
    localConfigPath: join(dataRoot, 'local.json'),
  });
  try {
    await fn(`http://127.0.0.1:${app.port}/api/controls`, app);
  } finally {
    await app.stop();
  }
}
const send = async (base, method, path, body) => {
  const res = await fetch(`${base}${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const DEV_A = '0b6f3c1e-8a2d-4f5b-9c7e-1d2e3f4a5b6c';
const DEV_B = 'f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b';

/** Stern 8 × 6 mit eingezogenen Kanten (Beispiel aus docs/ENTWICKLUNG.md, Freie Platzierung). */
const STAR_POINTS = [{ x: 0, y: 0 }, { x: 4, y: 1 }, { x: 8, y: 0 }, { x: 7, y: 3 }, { x: 8, y: 6 }, { x: 4, y: 5 }, { x: 0, y: 6 }, { x: 1, y: 3 }];
const STAR_PARTS = {
  icon: { x: 1.25, y: 1.25, w: 1.25, h: 1.25, size: 'auto' },
  text: { x: 1.25, y: 3, w: 5.5, h: 1.75, size: 'auto', align: 'center', lines: 2 },
  key: { x: 4.75, y: 1.25, w: 2, h: 1.25 },
};
const RECT = [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 6 }, { x: 0, y: 6 }];
const geo = (raw) => {
  const r = checkShapeGeometry(raw);
  assert.equal(r.error, undefined, r.error);
  return r.shape;
};
const withParts = (over = {}) => ({ points: STAR_POINTS, parts: { ...structuredClone(STAR_PARTS), ...over } });

test('Freie Platzierung: Konstanten wie festgelegt', () => {
  assert.equal(PART_STEP, 0.25);
  assert.deepEqual(PART_KEYS, ['icon', 'text', 'key']);
  assert.deepEqual(PART_NAMES, { icon: 'Symbol', text: 'Text', key: 'Taste' });
  assert.deepEqual(PART_MIN, { icon: { w: 0.5, h: 0.5 }, text: { w: 1, h: 0.5 }, key: { w: 1, h: 0.5 } });
  assert.deepEqual(PART_SIZES, ['auto', 's', 'm', 'l']);
  assert.deepEqual(TEXT_ALIGNS, ['left', 'center', 'right']);
  assert.deepEqual(TEXT_LINES, [1, 2]);
  assert.deepEqual(TEXT_SIZE_CELLS, { s: 0.5, m: 0.7, l: 1 });
  assert.deepEqual(ICON_SIZE_CELLS, { s: 0.75, m: 1, l: 1.5 });
  assert.equal(TEXT_LINE_HEIGHT, 1.15);
  // Zustandszeile .kp-sub: 12 px × 1,2 bei 24 px je Zelle; daneben statt darunter bis 26 px (zweizeilig 36 px)
  assert.equal(TEXT_SUB_CELLS, 0.6);
  assert.deepEqual(TEXT_SUB_BESIDE, { 1: 26 / 24, 2: 36 / 24 });
});

test('Freie Platzierung: normalisiert (um ganze Zellen verschoben), Vorgaben ergänzt, feste Schlüsselreihenfolge', () => {
  // Eingabe um (+3, −5) verschoben, Felder in anderer Reihenfolge, size/align/lines teils weggelassen
  const shift = (b) => ({ ...b, x: b.x + 3, y: b.y - 5 });
  const s = geo({
    points: STAR_POINTS.map(shift),
    parts: {
      key: { h: 1.25, w: 2, y: 1.25 - 5, x: 4.75 + 3 },
      text: { lines: 2, align: 'center', h: 1.75, w: 5.5, y: -2, x: 4.25 },
      icon: { y: -3.75, x: 4.25, w: 1.25, h: 1.25 },
    },
  });
  assert.deepEqual({ w: s.w, h: s.h, points: s.points }, { w: 8, h: 6, points: STAR_POINTS });
  assert.deepEqual(s.parts, STAR_PARTS);
  assert.equal(
    JSON.stringify(s.parts),
    '{"icon":{"x":1.25,"y":1.25,"w":1.25,"h":1.25,"size":"auto"},"text":{"x":1.25,"y":3,"w":5.5,"h":1.75,"size":"auto","align":"center","lines":2},"key":{"x":4.75,"y":1.25,"w":2,"h":1.25}}',
  );
  // Vorgaben: auto, left, 2; Taste ausgeblendet (null) bleibt null; kein -0
  const d = geo({ points: RECT, parts: { icon: { x: -0, y: 0, w: 1, h: 1 }, text: { x: 1, y: 0, w: 2, h: 1, size: null }, key: null } });
  assert.deepEqual(d.parts, { icon: { x: 0, y: 0, w: 1, h: 1, size: 'auto' }, text: { x: 1, y: 0, w: 2, h: 1, size: 'auto', align: 'left', lines: 2 }, key: null });
  assert.ok(Object.is(d.parts.icon.x, 0));
  // Ohne parts: kein Feld (Formen ohne parts bleiben unverändert)
  assert.equal('parts' in geo({ points: RECT }), false);
  assert.equal('parts' in geo({ points: RECT, parts: null }), false);
  // Schlüsselreihenfolge der ganzen Form
  assert.deepEqual(Object.keys(geo(withParts())), ['w', 'h', 'points', 'parts']);
});

test('Freie Platzierung: ungültig mit deutscher Meldung und Kästchen', () => {
  const cases = [
    ['label und parts', { ...withParts(), label: { x: 1, y: 1, w: 6, h: 4 } }, /^Eigenes Beschriftungsfeld und freie Platzierung gehen nicht zusammen$/, undefined],
    ['parts kein Objekt', { points: RECT, parts: [] }, /^Freie Platzierung muss \{ icon, text, key \} sein$/, undefined],
    ['parts Text', { points: RECT, parts: 'frei' }, /^Freie Platzierung muss \{ icon, text, key \} sein$/, undefined],
    ['key fehlt', { points: RECT, parts: { icon: STAR_PARTS.icon, text: STAR_PARTS.text } }, /^Freie Platzierung muss \{ icon, text, key \} sein$/, undefined],
    ['Zusatzschlüssel', withParts({ label: {} }), /^Freie Platzierung muss \{ icon, text, key \} sein$/, undefined],
    ['icon null', withParts({ icon: null }), /^Symbol fehlt$/, 'icon'],
    ['text null', withParts({ text: null }), /^Text fehlt$/, 'text'],
    ['icon Zahl', withParts({ icon: 5 }), /^Symbol muss ein Objekt sein$/, 'icon'],
    ['key Liste', withParts({ key: [1] }), /^Taste muss ein Objekt sein$/, 'key'],
    ['unbekannte Felder', withParts({ icon: { ...STAR_PARTS.icon, foo: 1, barbarbarbarbarbarbar: 2, c: 3, d: 4 } }), /^Symbol: unbekannte Felder foo, barbarbarbarbarb, c$/, 'icon'],
    ['Taste mit Größe', withParts({ key: { ...STAR_PARTS.key, size: 'm' } }), /^Taste: unbekannte Felder size$/, 'key'],
    ['kein Vielfaches', withParts({ text: { ...STAR_PARTS.text, x: 1.3 } }), /^Text: x, y, w und h müssen Vielfache von 0,25 Zellen sein$/, 'text'],
    ['keine Zahl', withParts({ key: { ...STAR_PARTS.key, w: '2' } }), /^Taste: x, y, w und h müssen Vielfache von 0,25 Zellen sein$/, 'key'],
    ['fehlt h', withParts({ icon: { x: 1, y: 1, w: 1 } }), /^Symbol: x, y, w und h müssen Vielfache/, 'icon'],
    ['zu weit außen', withParts({ icon: { ...STAR_PARTS.icon, x: 100 } }), /^Symbol liegt zu weit außen$/, 'icon'],
    ['zu breit', withParts({ text: { ...STAR_PARTS.text, w: 40 } }), /^Text liegt zu weit außen$/, 'text'],
    ['Symbol zu klein', withParts({ icon: { ...STAR_PARTS.icon, w: 0.25 } }), /^Symbol ist zu klein \(mindestens 0,5 × 0,5 Zellen\)$/, 'icon'],
    ['Text zu klein', withParts({ text: { ...STAR_PARTS.text, w: 0.75 } }), /^Text ist zu klein \(mindestens 1 × 0,5 Zellen\)$/, 'text'],
    ['Taste zu niedrig', withParts({ key: { ...STAR_PARTS.key, h: 0.25 } }), /^Taste ist zu klein \(mindestens 1 × 0,5 Zellen\)$/, 'key'],
    ['negative Größe', withParts({ key: { ...STAR_PARTS.key, w: -2 } }), /^Taste ist zu klein/, 'key'],
    ['außerhalb rechts', withParts({ key: { ...STAR_PARTS.key, x: 6.25 } }), /^Taste liegt außerhalb des Rahmens der Form \(8 × 6 Zellen\)$/, 'key'],
    ['außerhalb oben', withParts({ icon: { ...STAR_PARTS.icon, y: -0.25 } }), /^Symbol liegt außerhalb des Rahmens der Form \(8 × 6 Zellen\)$/, 'icon'],
    ['außerhalb unten', withParts({ text: { ...STAR_PARTS.text, y: 4.5 } }), /^Text liegt außerhalb des Rahmens der Form \(8 × 6 Zellen\)$/, 'text'],
    ['Symbolgröße', withParts({ icon: { ...STAR_PARTS.icon, size: 'xl' } }), /^Symbol: Größe muss auto, s, m oder l sein$/, 'icon'],
    ['Textgröße', withParts({ text: { ...STAR_PARTS.text, size: 1 } }), /^Text: Größe muss auto, s, m oder l sein$/, 'text'],
    ['Ausrichtung', withParts({ text: { ...STAR_PARTS.text, align: 'justify' } }), /^Text: Ausrichtung muss left, center oder right sein$/, 'text'],
    ['Zeilen', withParts({ text: { ...STAR_PARTS.text, lines: 3 } }), /^Text: Zeilen muss 1 oder 2 sein$/, 'text'],
    ['Zeilen als Text', withParts({ text: { ...STAR_PARTS.text, lines: '2' } }), /^Text: Zeilen muss 1 oder 2 sein$/, 'text'],
  ];
  for (const [name, raw, re, part] of cases) {
    const r = checkShapeGeometry(raw);
    assert.ok(r.error, `${name}: sollte abgelehnt werden`);
    assert.match(r.error, re, `${name}: ${r.error}`);
    assert.equal(r.part, part, `${name}: Kästchen`);
  }
  // Rahmen mit echtem w × h (verschobene Eingabe: geprüft wird nach dem Normalisieren)
  const r = checkShapeGeometry({ points: [{ x: 2, y: 2 }, { x: 12, y: 2 }, { x: 12, y: 6 }, { x: 2, y: 6 }], parts: { ...STAR_PARTS, key: { x: 2, y: 2, w: 2, h: 1 } } });
  assert.equal(r.error, 'Symbol liegt außerhalb des Rahmens der Form (10 × 4 Zellen)');
  // Fehler in den Punkten kommen zuerst
  const both = checkShapeGeometry({ points: [{ x: 0, y: 0 }, { x: 4.25, y: 0 }, { x: 4, y: 3 }], parts: 'x', label: { x: 0, y: 0, w: 1, h: 1 } });
  assert.match(both.error, /Vielfache von 0,5/);
  assert.equal(both.part, undefined);
});

test('geometryKey: Belegungsschlüssel nur aus Rahmen und Punkten (Beschriftungsfeld und parts zählen nicht)', () => {
  const plain = geo({ points: STAR_POINTS });
  const own = geo({ points: STAR_POINTS, label: { x: 1, y: 1, w: 6, h: 4 } });
  const free = geo(withParts());
  assert.equal(geometryKey(plain), geometryKey(own));
  assert.equal(geometryKey(plain), geometryKey(free));
  assert.equal(geometryKey(free), JSON.stringify([8, 6, STAR_POINTS]));
  assert.notEqual(geometryKey(plain), geometryKey(geo({ points: RECT })));
  // Gleiche Maske; labelBox liest parts nicht (automatisches Feld bleibt)
  assert.deepEqual(shapeMask(free, 8, 6), shapeMask(plain, 8, 6));
  assert.deepEqual(labelBox(free, 8, 6), labelBox(plain, 8, 6));
  assert.deepEqual(labelBox(free, 12, 9), labelBox(plain, 12, 9));
});

test('partsWarnings: Überdeckung, ragt aus dem Umriss, Texthöhe (feste Reihenfolge)', () => {
  const star = (over) => geo(withParts(over));
  assert.deepEqual(partsWarnings(star()), [], 'Stern-Anordnung ohne Warnung');
  assert.deepEqual(partsWarnings(geo({ points: STAR_POINTS })), [], 'ohne parts');
  assert.deepEqual(partsWarnings(star({ icon: { x: 0.25, y: 0.25, w: 1, h: 1 } })), [{ kind: 'outside', part: 'icon' }]);
  // Berühren an einer Kante ist keine Überdeckung, 0,25 Überdeckung schon
  const rect = (icon, text) => geo({ points: RECT, parts: { icon, text, key: null } });
  assert.deepEqual(partsWarnings(rect({ x: 0, y: 0, w: 1, h: 1 }, { x: 1, y: 0, w: 2, h: 1 })), []);
  assert.deepEqual(partsWarnings(rect({ x: 0, y: 0, w: 1, h: 1 }, { x: 0, y: 1, w: 2, h: 1 })), []);
  assert.deepEqual(partsWarnings(rect({ x: 0, y: 0, w: 1, h: 1 }, { x: 0.75, y: 0, w: 2, h: 1 })), [{ kind: 'overlap', a: 'icon', b: 'text' }]);
  // Alle Paare und Arten in fester Reihenfolge; key null zählt nicht mit
  const all = geo({
    points: STAR_POINTS,
    parts: {
      icon: { x: 0, y: 0, w: 5, h: 2 },
      text: { x: 4, y: 1, w: 3, h: 1, size: 'l', lines: 2 },
      key: { x: 4.5, y: 0.5, w: 1, h: 1 },
    },
  });
  assert.deepEqual(partsWarnings(all), [
    { kind: 'overlap', a: 'icon', b: 'text' },
    { kind: 'overlap', a: 'icon', b: 'key' },
    { kind: 'overlap', a: 'text', b: 'key' },
    { kind: 'outside', part: 'icon' },
    { kind: 'outside', part: 'key' },
    { kind: 'textHeight', size: 'l', withSub: false },
  ]);
  // Texthöhe: L zweizeilig braucht 2,3 Zellen, einzeilig 1,15; S einzeilig 0,575; auto nie
  const text = (t) => partsWarnings(geo({ points: RECT, parts: { icon: { x: 0, y: 0, w: 1, h: 1 }, text: { x: 1, y: 1, w: 4, ...t }, key: null } }));
  const tooLow = (size) => [{ kind: 'textHeight', size, withSub: false }];
  const withSub = (size) => [{ kind: 'textHeight', size, withSub: true }];
  assert.deepEqual(text({ h: 1, size: 'l', lines: 2 }), tooLow('l'));
  assert.deepEqual(text({ h: 2.25, size: 'l', lines: 2 }), tooLow('l'));
  assert.deepEqual(text({ h: 1, size: 'l', lines: 1 }), tooLow('l'));
  assert.deepEqual(text({ h: 0.5, size: 's', lines: 1 }), tooLow('s'));
  assert.deepEqual(text({ h: 0.5, size: 'auto', lines: 2 }), []);
  // Mit Halten-/Zustandszeile darunter (0,6 Zellen) passt es nicht mehr: Warnung withSub (z. B. „Waffengruppe eins
  // und zwei“ in L, zweizeilig, mit Halten 1,5 s; die Fläche stellt die Schrift dann kleiner dar)
  assert.deepEqual(text({ h: 2.5, size: 'l', lines: 2 }), withSub('l'));
  assert.deepEqual(text({ h: 2.75, size: 'l', lines: 2 }), withSub('l'));
  assert.deepEqual(text({ h: 3, size: 'l', lines: 2 }), [], '3 − 0,6 = 2,4 ≥ 2,3');
  assert.deepEqual(text({ h: 1.25, size: 'l', lines: 1 }), withSub('l'));
  assert.deepEqual(text({ h: 1.75, size: 'l', lines: 1 }), [], '1,75 − 0,6 = 1,15');
  assert.deepEqual(text({ h: 1.25, size: 'm', lines: 1 }), withSub('m'));
  assert.deepEqual(text({ h: 1.5, size: 'm', lines: 1 }), [], '1,5 − 0,6 = 0,9 ≥ 0,805');
  // Niedriges Kästchen: Zustandszeile steht daneben (bis 26 px bzw. zweizeilig 36 px) und nimmt keine Höhe weg
  assert.deepEqual(text({ h: 0.75, size: 's', lines: 1 }), []);
  assert.deepEqual(text({ h: 1, size: 'm', lines: 1 }), [], '1 Zelle ≤ 26 px: daneben, 0,805 passt');
  assert.deepEqual(text({ h: 1.5, size: 's', lines: 2 }), [], '1,5 Zellen ≤ 36 px zweizeilig: daneben, 1,15 passt');
  assert.deepEqual(text({ h: 1.75, size: 's', lines: 2 }), [], '1,75 − 0,6 = 1,15 passt genau');
  // Bogen nach innen (Wölbung −1 oben): gerechnet gegen den abgetasteten Umriss wie Beschriftungsfeld und Maske
  const arc = (icon) => partsWarnings(geo({ points: [{ x: 0, y: 0, bulge: -1 }, { x: 8, y: 0 }, { x: 8, y: 6 }, { x: 0, y: 6 }], parts: { icon, text: { x: 1, y: 3, w: 6, h: 2 }, key: null } }));
  assert.deepEqual(arc({ x: 3.5, y: 0.25, w: 1, h: 0.5 }), [{ kind: 'outside', part: 'icon' }], 'über dem Bogen');
  assert.deepEqual(arc({ x: 3.5, y: 1, w: 1, h: 1 }), [], 'berührt den tiefsten Punkt des Bogens');
  assert.deepEqual(arc({ x: 0, y: 0.5, w: 0.5, h: 0.5 }), [], 'Ecke: Bogen beginnt flach');
  assert.deepEqual(arc({ x: 1.5, y: 0.25, w: 0.5, h: 0.5 }), [{ kind: 'outside', part: 'icon' }]);
});

test('shell.css passt zu den Warnungen: Beschriftung nie angeschnitten, Zustandszeile wie TEXT_SUB_CELLS', () => {
  const css = readFileSync(new URL('../web/shell.css', import.meta.url), 'utf8');
  const rule = (sel) => {
    const i = css.indexOf(`${sel} {`);
    assert.ok(i >= 0, `Regel ${sel} fehlt`);
    return css.slice(i, css.indexOf('}', i));
  };
  // Jede Textgröße ist auf die Höhe begrenzt, die der Beschriftung bleibt (.kp-lbox ohne Zustandszeile)
  assert.match(rule('.kp-label'), new RegExp(`--kp-fit: calc\\(100cqh / \\(var\\(--kp-lines\\) \\* ${TEXT_LINE_HEIGHT}\\)\\)`));
  for (const size of PART_SIZES) {
    const r = rule(`.kp-text[data-size="${size}"] .kp-label`);
    assert.match(r, /font-size: min\(.*, var\(--kp-fit\)\);/, `${size}: --kp-fit ist die äußere Grenze`);
    if (size !== 'auto') assert.ok(r.includes(`${TEXT_SIZE_CELLS[size]} * var(--kp-cell)`.replace(/^0\./, '.')), `${size}: ${TEXT_SIZE_CELLS[size]} Zellen`);
  }
  // Zustandszeile: höchstens 12 px × 1,2 = 0,6 Zellen bei 24 px; daneben bis 26 bzw. 36 px
  const sub = rule('.kp-sub');
  assert.match(sub, /font-size: clamp\(9px, \.5 \* var\(--kp-cell\), 12px\); line-height: 1\.2;/);
  assert.equal((12 * 1.2) / 24, TEXT_SUB_CELLS);
  assert.ok(css.includes('@container kp-text (max-height: 26px)') && css.includes('@container kp-text (max-height: 36px)'));
  assert.deepEqual(TEXT_SUB_BESIDE, { 1: 26 / 24, 2: 36 / 24 });
});

test('partPercent: Lage in Prozent des Buttons (höchstens 4 Nachkommastellen)', () => {
  const s = geo(withParts());
  assert.deepEqual(partPercent(s, { x: 1.25, y: 1.25, w: 1.25, h: 1.25 }), { left: '15.625%', top: '20.8333%', width: '15.625%', height: '20.8333%' });
  assert.deepEqual(partPercent(s, { x: 0, y: 0, w: 8, h: 6 }), { left: '0%', top: '0%', width: '100%', height: '100%' });
  assert.deepEqual(partPercent(s, s.parts.text), { left: '15.625%', top: '50%', width: '68.75%', height: '29.1667%' });
});

/** Alle Dateien unter controls/ außer shapes.json* (Anordnungen, Buttons) als Inhalt. */
function snapshotFiles(dir, base = dir, out = {}) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) snapshotFiles(p, base, out);
    else if (!name.startsWith('shapes.json')) out[p.slice(base.length)] = readFileSync(p, 'utf8');
  }
  return out;
}

test('API: anlegen mit parts (Parität Server = Oberfläche), Moduswechsel per PATCH, PUT ersetzt, beide zusammen 400', async () => {
  await withApp(root(true), async (base) => {
    const input = { name: 'Stern', points: STAR_POINTS.map((p) => ({ x: p.x + 2, y: p.y + 1 })), parts: { icon: { x: 3.25, y: 2.25, w: 1.25, h: 1.25 }, text: { x: 3.25, y: 4, w: 5.5, h: 1.75, align: 'center' }, key: { x: 6.75, y: 2.25, w: 2, h: 1.25 } } };
    let r = await send(base, 'POST', '/shapes', input);
    assert.equal(r.status, 200, r.body.error);
    const id = r.body.id;
    const { name, ...rawGeo } = input;
    assert.deepEqual(r.body, { id, name, ...checkShapeGeometry(rawGeo).shape }, 'gleich wie checkShapeGeometry im Node-Prozess');
    assert.deepEqual(r.body.parts, STAR_PARTS);
    // GET /shapes und GET /buttons (customShapes) liefern parts mit
    assert.deepEqual((await send(base, 'GET', '/shapes')).body.shapes[0].parts, STAR_PARTS);
    assert.deepEqual((await send(base, 'GET', '/buttons')).body.customShapes[0].parts, STAR_PARTS);
    // Beide im selben Body: 400
    r = await send(base, 'POST', '/shapes', { ...input, name: 'Zwei', label: { x: 3, y: 2, w: 6, h: 4 } });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, 'Eigenes Beschriftungsfeld und freie Platzierung gehen nicht zusammen');
    r = await send(base, 'PATCH', `/shapes/${id}`, { label: { x: 1, y: 1, w: 6, h: 4 }, parts: STAR_PARTS });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /gehen nicht zusammen/);
    // Ungültige parts: 400 mit Meldung
    r = await send(base, 'PATCH', `/shapes/${id}`, { parts: { ...STAR_PARTS, key: { x: 7, y: 0, w: 2, h: 1 } } });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, 'Taste liegt außerhalb des Rahmens der Form (8 × 6 Zellen)');
    // PATCH label: ersetzt parts (Eigenes)
    r = await send(base, 'PATCH', `/shapes/${id}`, { label: { x: 1, y: 1, w: 6, h: 4 } });
    assert.equal(r.status, 200, r.body.error);
    assert.deepEqual(r.body.label, { x: 1, y: 1, w: 6, h: 4 });
    assert.equal('parts' in r.body, false);
    // PATCH parts: ersetzt label (Frei)
    r = await send(base, 'PATCH', `/shapes/${id}`, { parts: STAR_PARTS });
    assert.equal(r.status, 200, r.body.error);
    assert.deepEqual(r.body.parts, STAR_PARTS);
    assert.equal('label' in r.body, false);
    // PATCH nur Name: parts bleiben
    r = await send(base, 'PATCH', `/shapes/${id}`, { name: 'Stern 2' });
    assert.deepEqual(r.body.parts, STAR_PARTS);
    // PATCH parts mit label: null im selben Body: erlaubt
    r = await send(base, 'PATCH', `/shapes/${id}`, { label: null, parts: { ...STAR_PARTS, key: null } });
    assert.equal(r.status, 200, r.body.error);
    assert.equal(r.body.parts.key, null);
    // PATCH parts: null entfernt nur parts (Automatisch)
    r = await send(base, 'PATCH', `/shapes/${id}`, { parts: null });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { id, name: 'Stern 2', w: 8, h: 6, points: STAR_POINTS });
    // PUT mit parts, dann PUT ohne parts: entfernt sie
    r = await send(base, 'PUT', `/shapes/${id}`, { name: 'Stern', points: STAR_POINTS, parts: STAR_PARTS });
    assert.deepEqual(r.body.parts, STAR_PARTS);
    r = await send(base, 'PUT', `/shapes/${id}`, { name: 'Stern', points: STAR_POINTS });
    assert.equal(r.status, 200);
    assert.equal('parts' in r.body, false);
    // Datei: gleiche Form wie die Antwort
    r = await send(base, 'PATCH', `/shapes/${id}`, { parts: STAR_PARTS });
    assert.deepEqual((await send(base, 'GET', '/shapes')).body.shapes[0].parts, STAR_PARTS);
  });
});

test('Schalter aus: POST, PUT und PATCH mit parts 403; GET /buttons liefert parts weiter', async () => {
  const dataRoot = root(true);
  let id;
  await withApp(dataRoot, async (base) => {
    id = (await send(base, 'POST', '/shapes', { name: 'Stern', points: STAR_POINTS, parts: STAR_PARTS })).body.id;
    await send(base, 'PATCH', '/buttons/gear', { shape: `custom:${id}` });
  });
  writeFileSync(join(dataRoot, 'local.json'), JSON.stringify({ experimental: { enabled: false } }));
  await withApp(dataRoot, async (base) => {
    for (const [method, path, body] of [
      ['POST', '/shapes', { name: 'Neu', points: STAR_POINTS, parts: STAR_PARTS }],
      ['PUT', `/shapes/${id}`, { name: 'Stern', points: STAR_POINTS, parts: STAR_PARTS }],
      ['PATCH', `/shapes/${id}`, { parts: { ...STAR_PARTS, key: null } }],
      ['PATCH', `/shapes/${id}`, { parts: null }],
    ]) {
      const r = await send(base, method, path, body);
      assert.equal(r.status, 403, `${method} ${path}`);
      assert.match(r.body.error, /experimentelle Funktion/);
    }
    const b = (await send(base, 'GET', '/buttons')).body;
    assert.deepEqual(b.customShapes.find((x) => x.id === id).parts, STAR_PARTS);
    assert.equal(b.buttons.find((x) => x.id === 'gear').shape, `custom:${id}`);
  });
});

/** Skizze „Haus“ wie in controls-shapes.test.mjs (Rahmen 14 × 10, Aussparung unten links). */
const HOUSE_POINTS = [{ x: 0, y: 2 }, { x: 6, y: 0 }, { x: 11, y: 1, bulge: 3 }, { x: 11, y: 10 }, { x: 4, y: 10 }, { x: 4, y: 6 }, { x: 0, y: 6 }];
const HOUSE_PARTS = { icon: { x: 5, y: 3, w: 1.25, h: 1.25 }, text: { x: 5, y: 5, w: 5, h: 2 }, key: { x: 8, y: 3, w: 2, h: 1.25 } };

test('Keine Belegungsfolgen: parts und Wechsel Eigenes → Frei geben 200 ohne relocate, Anordnungen byte-gleich, kein controls:canvas', async () => {
  const dataRoot = root(true);
  await withApp(dataRoot, async (base, app) => {
    const shape = (await send(base, 'POST', '/shapes', { name: 'Haus', points: HOUSE_POINTS, label: { x: 4, y: 2, w: 6, h: 6 } })).body;
    assert.equal((await send(base, 'PATCH', '/buttons/gear', { shape: `custom:${shape.id}` })).status, 200);
    // Dicht gepackt: Lichter in der Aussparung direkt an der Maske, Scan rechts ohne Abstand
    const items = { gear: { x: 4, y: 0, w: 14, h: 10 }, lights: { x: 0, y: 6, w: 8, h: 6 }, scan: { x: 18, y: 0, w: 8, h: 6 } };
    for (const dev of [DEV_A, DEV_B]) assert.equal((await send(base, 'PUT', `/canvas?device=${dev}`, { version: 2, items })).status, 200);
    const before = snapshotFiles(join(dataRoot, 'controls'));
    assert.ok(Object.keys(before).length >= 2, Object.keys(before).join(', '));

    const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
    const events = [];
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      if (m.type === 'controls:canvas') events.push(m.payload);
    });
    await new Promise((res) => ws.addEventListener('open', res));
    for (const body of [
      { parts: HOUSE_PARTS },
      { parts: { ...HOUSE_PARTS, key: null, icon: { x: 0, y: 6, w: 4, h: 4 } } }, // Symbol in der Aussparung: nur abgeschnitten
      { label: { x: 4, y: 2, w: 6, h: 6 } },
      { parts: HOUSE_PARTS },
      { parts: null },
    ]) {
      const r = await send(base, 'PATCH', `/shapes/${shape.id}`, body);
      assert.equal(r.status, 200, `${JSON.stringify(body)}: ${r.body.error}`);
      assert.equal(r.body.relocate, undefined);
    }
    // PUT mit denselben Punkten und parts: ebenso
    assert.equal((await send(base, 'PUT', `/shapes/${shape.id}`, { name: 'Haus', points: HOUSE_POINTS, parts: HOUSE_PARTS })).status, 200);
    await new Promise((res) => setTimeout(res, 150));
    ws.close();
    assert.deepEqual(events, []);
    assert.deepEqual(snapshotFiles(join(dataRoot, 'controls')), before, 'Anordnungen und Buttons byte-gleich');
    // Gegenprobe: Aussparung schließen (andere Punkte) prüft weiter die Anordnungen
    const r = await send(base, 'PATCH', `/shapes/${shape.id}`, { points: [{ x: 0, y: 0 }, { x: 14, y: 0 }, { x: 14, y: 10 }, { x: 0, y: 10 }], parts: null });
    assert.equal(r.status, 409);
    assert.equal(r.body.relocate, 'relocate=1');
  });
});

test('Laden nachsichtig: label und parts zusammen -> parts gilt; ungültige parts -> Form bleibt (mit eigenem Feld, falls gültig, sonst automatisch), je mit Warnung', () => {
  const dir = newRoot();
  writeFileSync(
    join(dir, 'shapes.json'),
    JSON.stringify({
      version: 1,
      shapes: [
        { id: 's-aaaaaaaa', name: 'Beides', w: 8, h: 6, points: STAR_POINTS, label: { x: 1, y: 1, w: 6, h: 4 }, parts: STAR_PARTS },
        { id: 's-bbbbbbbb', name: 'Kaputt', w: 8, h: 6, points: STAR_POINTS, label: { x: 1, y: 1, w: 6, h: 4 }, parts: { ...STAR_PARTS, key: { x: 7, y: 0, w: 2, h: 1 } } },
        { id: 's-cccccccc', name: 'Unsinn', w: 8, h: 6, points: STAR_POINTS, parts: 'frei' },
        { id: 's-dddddddd', name: 'Gut', w: 8, h: 6, points: STAR_POINTS, parts: STAR_PARTS },
        { id: 's-eeeeeeee', name: 'Ohne', w: 8, h: 6, points: STAR_POINTS, label: null, parts: null },
        // Beides ungültig (Feld nicht ganz im Stern, Taste außerhalb des Rahmens): Form bleibt, automatisch
        { id: 's-ffffffff', name: 'Beides kaputt', w: 8, h: 6, points: STAR_POINTS, label: { x: 0, y: 0, w: 8, h: 6 }, parts: { ...STAR_PARTS, key: { x: 7.5, y: 0, w: 2, h: 1 } } },
      ],
    }),
  );
  const warns = [];
  const list = createShapeStore({ dataDir: dir, warn: (m) => warns.push(m) }).list();
  assert.deepEqual(list.map((s) => [s.id, s.label ?? null, s.parts ?? null]), [
    ['s-aaaaaaaa', null, STAR_PARTS],
    ['s-bbbbbbbb', { x: 1, y: 1, w: 6, h: 4 }, null],
    ['s-cccccccc', null, null],
    ['s-dddddddd', null, STAR_PARTS],
    ['s-eeeeeeee', null, null],
    ['s-ffffffff', null, null],
  ]);
  assert.equal(warns.length, 4, warns.join('\n'));
  assert.match(warns[0], /Form #1 \("s-aaaaaaaa"\) hat Beschriftungsfeld und freie Platzierung, das Beschriftungsfeld wird ignoriert$/);
  assert.match(warns[1], /Form #2 \("s-bbbbbbbb"\): freie Platzierung ungültig \(Taste liegt außerhalb des Rahmens der Form \(8 × 6 Zellen\)\), es gilt das gespeicherte Beschriftungsfeld$/);
  assert.match(warns[2], /Form #3 \("s-cccccccc"\): freie Platzierung ungültig \(Freie Platzierung muss \{ icon, text, key \} sein\), Symbol, Text und Taste werden automatisch platziert$/);
  assert.match(warns[3], /Form #6 \("s-ffffffff"\): freie Platzierung ungültig \(Taste liegt außerhalb des Rahmens der Form \(8 × 6 Zellen\)\) und Beschriftungsfeld ungültig \(Beschriftungsfeld liegt nicht ganz in der Form\), Symbol, Text und Taste werden automatisch platziert$/);
});
