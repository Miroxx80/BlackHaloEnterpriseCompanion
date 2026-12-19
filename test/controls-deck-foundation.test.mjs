// Deck, Grundlagen: Farben an beiden Stellen gleich, Schrift unverändert, Symbole vollständig, Lizenztexte im Paket.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { COLORS, TINT } from '../src/modules/controls/ui/deck/tokens.js';
import { ICONS } from '../src/modules/controls/ui/deck/icons.js';
import { EXTRA, RUNS, advance } from '../src/modules/controls/ui/deck/metrics.js';

const at = (path) => new URL(`../${path}`, import.meta.url);
const read = (path) => readFileSync(at(path), 'utf8');
const FONT = 'web/fonts/SairaCondensed-SemiBold.ttf';
const DECK = 'src/modules/controls/ui/deck';

test('Farben: deck.css und tokens.js sind gleich', () => {
  const kebab = (name) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`).replaceAll('_', '-');
  const want = Object.fromEntries([
    ...Object.entries(COLORS).map(([k, v]) => [`--deck-${kebab(k)}`, v]),
    ...Object.entries(TINT).map(([k, v]) => [`--deck-tint-${kebab(k)}`, v]),
  ]);
  const got = Object.fromEntries([...read('web/deck.css').matchAll(/(--deck-[a-z-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
  assert.deepEqual(got, want);
});

test('Farben stehen nur in tokens.js, nicht in den Zeichenfunktionen', () => {
  for (const file of ['tiles.js', 'instruments.js', 'history.js']) assert.doesNotMatch(read(`${DECK}/${file}`), /#[0-9a-f]{3,6}\b|rgba?\(/i, file);
});

test('Schrift: bitgleich mit dem Original, aus dem eigenen Server geladen, Lizenz daneben', () => {
  assert.equal(createHash('sha256').update(readFileSync(at(FONT))).digest('hex'), '30f8ed4d078211003a9715c80c51ce031bab5c9a17e8771182e4c4599205634b');
  const css = read('web/deck.css');
  const urls = [...css.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.deepEqual(urls, ['/fonts/SairaCondensed-SemiBold.ttf'], 'nichts aus dem Internet');
  assert.doesNotMatch(css, /@import|https?:/);
  assert.match(read('web/fonts/OFL-SairaCondensed.txt'), /reserved font name "Saira"[\s\S]*SIL OPEN FONT LICENSE Version 1\.1/);
  assert.match(read('web/index.html'), /<link rel="stylesheet" href="\/shell\.css" \/>\s*<link rel="stylesheet" href="\/deck\.css" \/>/);
});

test('Zeichenbreiten stimmen mit der Schriftdatei überein', () => {
  const b = readFileSync(at(FONT));
  const u16 = (o) => b.readUInt16BE(o);
  const tables = {};
  for (let i = 0; i < u16(4); i++) tables[b.toString('latin1', 12 + 16 * i, 16 + 16 * i)] = b.readUInt32BE(20 + 16 * i);
  assert.equal(u16(tables.head + 18), 1000, 'Einheiten je Geviert');
  let map = 0;
  for (let i = 0; i < u16(tables.cmap + 2); i++) {
    const o = tables.cmap + b.readUInt32BE(tables.cmap + 8 + 8 * i);
    if (u16(o) === 4) map = o;
  }
  const n = u16(map + 6) / 2;
  const glyph = (code) => {
    for (let i = 0; i < n; i++) {
      if (code > u16(map + 14 + 2 * i)) continue;
      const start = u16(map + 16 + 2 * (n + i));
      if (code < start) return 0;
      const delta = u16(map + 16 + 2 * (2 * n + i));
      const at0 = map + 16 + 2 * (3 * n + i);
      if (!u16(at0)) return (code + delta) & 0xffff;
      const g = u16(at0 + u16(at0) + 2 * (code - start));
      return g ? (g + delta) & 0xffff : 0;
    }
    return 0;
  };
  const metrics = u16(tables.hhea + 34);
  const width = (code) => u16(tables.hmtx + 4 * Math.min(glyph(code), metrics - 1));
  const all = [...RUNS.flatMap(([first, ws]) => ws.map((w, i) => [first + i, w])), ...Object.entries(EXTRA).map(([c, w]) => [Number(c), w])];
  assert.ok(all.length > 300);
  for (const [code, w] of all) {
    assert.ok(glyph(code), `U+${code.toString(16)} fehlt in der Schrift`);
    assert.equal(w, width(code), `U+${code.toString(16)}`);
  }
  assert.equal(advance('A'), 0.495);
  assert.ok(advance('漢') >= 1 && advance('🚀') > 1, 'fremde Zeichen großzügig');
});

/** Jedes Symbol, das die freigegebene Kachelliste braucht (Aktionen, Ordner, "Zurück"). Dazu alle aus fertigen Deck-Vorlagen. */
const NEEDED = `dot back ping atc cargo hail exit fuel eject lockopen boom ready turret up2 down2 wipe mobi star torch helmet bag mic micpin swap cam head center
  vr screen vrc dock can slid jett scan gimbal reset modl modr mods frac disint sout sin axis tin tout fplus fminus hand fist person fun`.split(/\s+/);
test('Symbole: alle vorhanden, nur Striche im 24er Raster', () => {
  const used = new Set(NEEDED);
  for (const profile of ['ptu', 'live']) {
    const dir = `src/modules/controls/data/templates/${profile}`;
    if (!readdirSync(at(dir)).includes('deck.json')) continue;
    for (const tile of Object.values(JSON.parse(read(`${dir}/deck.json`)).tiles ?? {})) if (tile.icon) used.add(tile.icon);
  }
  for (const id of used) assert.ok(Object.hasOwn(ICONS, id), `Symbol "${id}" fehlt`);
  for (const [id, svg] of Object.entries(ICONS)) {
    assert.match(svg, /^(<(path|circle|ellipse)( [a-z]+="[^"<>]*")+\/>)+$/, id);
    for (const v of svg.match(/-?\d*\.?\d+/g)) assert.ok(Math.abs(Number(v)) <= 45, `${id}: ${v}`);
  }
});

test('Lizenz: Hinweis und beide Lizenztexte liegen im Paket', () => {
  const { files } = JSON.parse(read('package.json')).build;
  for (const entry of ['web/**/*', 'licenses/**/*', 'THIRD-PARTY-NOTICES.md']) assert.ok(files.includes(entry), entry);
  assert.match(read('licenses/StarCitizen-Developer-Terms.txt'), /^Star Citizen Developer Terms and Licence/);
  const notice = read('THIRD-PARTY-NOTICES.md');
  for (const part of ['Copyright Cloud Imperium Games', 'unabhängiges, inoffizielles Projekt', 'licenses/StarCitizen-Developer-Terms.txt', 'web/fonts/OFL-SairaCondensed.txt', 'Geändert gegenüber']) {
    assert.ok(notice.includes(part), part);
  }
});

test('Name der Vorlage nur in den Lizenzhinweisen, keine Bilder oder fremden Schriften', () => {
  for (const file of readdirSync(at(DECK))) {
    assert.match(file, /\.js$/, 'nur Quelltext');
    assert.doesNotMatch(read(`${DECK}/${file}`), /star\s?deck/i, file);
  }
  for (const file of readdirSync(at('web/fonts'))) assert.match(file, /^(barlow-condensed|jetbrains-mono|SairaCondensed|OFL-)/, file);
});
