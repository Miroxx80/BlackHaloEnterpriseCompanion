// 12-px-Raster der Controls-Fläche (0.3.10, Layout-Version 2): Umrechnung alter Dateien (Version 1, 24 px) beim Lesen,
// Kopie .json.v1 vor dem ersten Überschreiben, alte Tabs (409 „veraltet“), Grenzen in px, Platzsuche mit Prüfbudget und
// exakter Zeilenkürzung, Einrasten mit Hysterese, Beschriftungsfeld nach Blockraster und gleiche Konstanten in Server und
// Oberfläche.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../dist/core/app.js';
import { CANVAS_CELL, LAYOUT_VERSION as SERVER_VERSION, MAX_LAYOUT_FILES, createCanvasStore, layoutConflicts, migrateV1, relocateLayout } from '../dist/modules/controls/canvas.js';
import * as L from '../dist/modules/controls/ui/canvasLayout.js';
import { GROUP_TITLE_H } from '../dist/modules/controls/ui/groupGeometry.js';
import { AREA_EPS, cellAreas, checkShapeGeometry, labelBox, shapeMask } from '../dist/modules/controls/ui/shapeGeometry.js';

const roots = [];
const newRoot = () => {
  const dir = mkdtempSync(join(tmpdir(), 'bh-grid12-'));
  roots.push(dir);
  return dir;
};
after(() => roots.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const DEV = '0b6f3c1e-8a2d-4f5b-9c7e-1d2e3f4a5b6c';
const DEV2 = '11111111-2222-4333-8444-555555555555';
const HOUSE = checkShapeGeometry({ name: 'Haus', points: [{ x: 0, y: 2 }, { x: 6, y: 0 }, { x: 11, y: 1, bulge: 3 }, { x: 11, y: 10 }, { x: 4, y: 10 }, { x: 4, y: 6 }, { x: 0, y: 6 }] }).shape;
const KNOWN = new Map([['gear', 'button'], ['lights', 'button'], ['scan', 'button'], ['house', 'button'], ['@log', 'panel']]);
const occHouse = (id, w, h) => (id === 'house' ? shapeMask(HOUSE, w, h) : null);
const store = (dataDir, extra = {}) => createCanvasStore({ dataDir, profile: () => 'live', known: KNOWN, occupancy: () => occHouse, warn: () => {}, ...extra });
const layoutsDir = (dataDir) => join(dataDir, 'layouts');
const rng = (seed) => {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
};
const ri = (r, a, b) => a + Math.floor(r() * (b - a + 1));
const x2 = (p) => ({ ...p, x: 2 * p.x, y: 2 * p.y, w: 2 * p.w, h: 2 * p.h });

/** Anordnung wie 0.3.9 sie schrieb (Version 1, 24-px-Zellen): Buttons, eigene Form, Überschrift, Linie, Gruppe. */
const V1 = {
  version: 1,
  cell: 24,
  name: 'PC',
  updatedAt: '2026-11-01T10:00:00.000Z',
  items: {
    gear: { x: 1, y: 4, w: 8, h: 6 }, // im Rahmen
    lights: { x: 0, y: 16, w: 4, h: 3 }, // in der Aussparung des Hauses
    house: { x: 2, y: 13, w: 7, h: 5 },
    scan: { x: 20, y: 0, w: 4, h: 3 },
    '@log': { x: 30, y: 0, w: 13, h: 16 },
  },
  decor: {
    '#h-abcdefgh': { x: 0, y: 0, w: 12, h: 2, text: 'Flug' },
    '#l-abcdefgh': { x: 0, y: 20, w: 20, h: 1 },
    '#l-bcdefghi': { x: 26, y: 0, w: 1, h: 12 },
    '#g-abcdefgh': { x: 0, y: 2, w: 14, h: 10, text: 'Landung', style: 'hazard' },
  },
  hidden: [],
};

// ---- Umrechnung beim Lesen ----

test('Migration: Datei Version 1 wird beim Lesen verdoppelt (gleiche Pixel), Gruppen und Aussparungen bleiben, Lesen schreibt nichts', () => {
  const dataDir = newRoot();
  mkdirSync(layoutsDir(dataDir), { recursive: true });
  const file = join(layoutsDir(dataDir), `${DEV}-live.json`);
  const raw = JSON.stringify(V1);
  writeFileSync(file, raw);
  const got = store(dataDir).get(DEV);
  assert.equal(got.version, 2);
  assert.equal(got.cell, 12);
  assert.equal(got.name, 'PC');
  assert.equal(got.updatedAt, V1.updatedAt);
  for (const [id, p] of Object.entries(V1.items)) assert.deepEqual(got.items[id], x2(p), id);
  for (const [id, p] of Object.entries(V1.decor)) assert.deepEqual(got.decor[id], x2(p), id);
  // Pixel gleich: Zelle halb so groß, Zahl doppelt so groß
  for (const [id, p] of Object.entries(V1.items)) assert.equal(got.items[id].x * 12, p.x * 24, id);
  // Mitgliedschaft im Rahmen und keine Konflikte (Lichter liegen weiter in der Aussparung des Hauses)
  const map = new Map([...Object.entries(got.items), ...Object.entries(got.decor)]);
  assert.deepEqual(L.membersOf(map, '#g-abcdefgh'), ['gear']);
  assert.deepEqual(layoutConflicts(got, occHouse), []);
  // Nichts geschrieben: Datei byte-gleich, keine .v1, keine .bak
  assert.equal(readFileSync(file, 'utf8'), raw);
  assert.deepEqual(readdirSync(layoutsDir(dataDir)), [`${DEV}-live.json`]);
  // Ohne cell (ganz frühe Dateien) und über die Sicherung
  writeFileSync(file, JSON.stringify({ ...V1, cell: undefined }));
  assert.deepEqual(store(dataDir).get(DEV).items.gear, { x: 2, y: 8, w: 16, h: 12 });
  writeFileSync(file, 'kaputt');
  writeFileSync(`${file}.bak`, raw);
  assert.deepEqual(store(dataDir).get(DEV).items.scan, { x: 40, y: 0, w: 8, h: 6 });
  // migrateV1 ist rein (Eingabe unverändert)
  const copy = JSON.parse(raw);
  migrateV1(copy);
  assert.deepEqual(copy, JSON.parse(raw));
});

test('Migration: Zufallsanordnungen der Version 1 – gleiche Rahmen-Mitglieder, keine Konflikte, nichts fällt weg', () => {
  const r = rng(310);
  const known = new Map();
  for (let i = 0; i < 12; i++) known.set(`b${i}`, 'button');
  let groups = 0;
  for (let n = 0; n < 150; n++) {
    // Gültige Anordnung im alten Raster: auf dem neuen Raster mit geraden Lagen und Größen aufbauen und halbieren
    const layout = new Map();
    const ng = ri(r, 0, 2);
    for (let g = 0; g < ng; g++) {
      const rect = x2({ x: ri(r, 0, 40), y: ri(r, 0, 30), w: ri(r, 6, 20), h: ri(r, 5, 14) });
      if (L.canPlace(layout, `#g-grp0000${g}`, rect)) layout.set(`#g-grp0000${g}`, rect);
    }
    for (let i = 0; i < 12; i++) {
      for (let t = 0; t < 20; t++) {
        const groupIds = [...layout.keys()].filter((id) => id.startsWith('#g-'));
        let rect;
        if (groupIds.length && r() < 0.5) {
          const g = layout.get(groupIds[ri(r, 0, groupIds.length - 1)]);
          const w = ri(r, 4, 6);
          const h = ri(r, 3, 4);
          rect = x2({ x: g.x / 2 + ri(r, 0, Math.max(0, g.w / 2 - w)), y: g.y / 2 + 2 + ri(r, 0, Math.max(0, g.h / 2 - 2 - h)), w, h });
        } else rect = x2({ x: ri(r, 0, 50), y: ri(r, 0, 40), w: ri(r, 4, 8), h: ri(r, 3, 6) });
        if (L.canPlace(layout, `b${i}`, rect)) {
          layout.set(`b${i}`, rect);
          break;
        }
      }
    }
    const half = (p) => ({ x: p.x / 2, y: p.y / 2, w: p.w / 2, h: p.h / 2 });
    const items = {};
    const decor = {};
    for (const [id, p] of layout) {
      if (id.startsWith('#g-')) decor[id] = { ...half(p), text: 'G', style: 'solid' };
      else items[id] = half(p);
    }
    const dataDir = newRoot();
    mkdirSync(layoutsDir(dataDir), { recursive: true });
    writeFileSync(join(layoutsDir(dataDir), `${DEV}-live.json`), JSON.stringify({ version: 1, items, decor }));
    const got = createCanvasStore({ dataDir, profile: () => 'live', known, warn: () => {} }).get(DEV);
    assert.deepEqual(Object.keys(got.items).sort(), Object.keys(items).sort(), `Fall ${n}: kein Element fällt weg`);
    assert.deepEqual(Object.keys(got.decor).sort(), Object.keys(decor).sort(), `Fall ${n}: kein Rahmen fällt weg`);
    assert.deepEqual(layoutConflicts(got, () => null), []);
    // Mitglieder unabhängig gerechnet: alt mit Titelleiste 2 Zellen (48 px), neu mit GROUP_TITLE_H (= 4 Zellen = 48 px)
    const inBody = (e, g, title) => e.x >= g.x && e.y >= g.y + title && e.x + e.w <= g.x + g.w && e.y + e.h <= g.y + g.h;
    for (const [gid, g] of Object.entries(decor)) {
      const before = Object.keys(items).filter((id) => inBody(items[id], g, 2)).sort();
      const now = Object.keys(got.items).filter((id) => inBody(got.items[id], got.decor[gid], GROUP_TITLE_H)).sort();
      assert.deepEqual(now, before, `Fall ${n}: Mitglieder von ${gid}`);
      assert.deepEqual(L.membersOf(new Map([...Object.entries(got.items), ...Object.entries(got.decor)]), gid).sort(), before);
      groups++;
    }
  }
  assert.ok(groups > 50, `${groups} Rahmen geprüft`);
});

// ---- Kopie .json.v1 ----

test('Kopie .json.v1: beim ersten Speichern angelegt (Inhalt = alte Datei), nicht erneut; Version 2 bekommt keine; löschen, Liste, Höchstzahl', () => {
  const dataDir = newRoot();
  const dir = layoutsDir(dataDir);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${DEV}-live.json`);
  const raw = JSON.stringify(V1);
  writeFileSync(file, raw);
  const s = store(dataDir);
  const items = s.get(DEV).items;
  s.put(DEV, { version: 2, items, decor: {} });
  assert.equal(readFileSync(`${file}.v1`, 'utf8'), raw, '.v1 = alte Datei');
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).version, 2);
  s.put(DEV, { version: 2, items: { gear: { x: 0, y: 0, w: 16, h: 12 } } });
  assert.equal(readFileSync(`${file}.v1`, 'utf8'), raw, 'zweites Speichern ändert die Kopie nicht');
  // Neues Gerät (nie Version 1): keine Kopie
  s.put(DEV2, { version: 2, items: { gear: { x: 0, y: 0, w: 16, h: 12 } } });
  s.put(DEV2, { version: 2, items: { gear: { x: 2, y: 0, w: 16, h: 12 } } });
  assert.equal(existsSync(join(dir, `${DEV2}-live.json.v1`)), false);
  // Liste: .v1 erscheint nicht als Gerät
  assert.deepEqual(s.devices().map((d) => d.device).sort(), [DEV, DEV2].sort());
  // Löschen entfernt auch die Kopie
  assert.equal(s.remove(DEV), true);
  assert.equal(existsSync(`${file}.v1`), false);
  assert.deepEqual(s.devices().map((d) => d.device), [DEV2]);
  // Höchstzahl der Dateien: .v1 zählt nicht mit
  for (let i = 0; i < MAX_LAYOUT_FILES - 2; i++) {
    const dev = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    writeFileSync(join(dir, `${dev}-live.json`), JSON.stringify({ version: 2, items: {} }));
    writeFileSync(join(dir, `${dev}-live.json.v1`), JSON.stringify({ version: 1, items: {} }));
  }
  s.put(DEV, { version: 2, items: {} });
  assert.throws(() => s.put('22222222-3333-4444-8555-666666666666', { version: 2, items: {} }), /Zu viele gespeicherte Anordnungen/);
  assert.equal(s.devices().length, MAX_LAYOUT_FILES);
});

test('Kopie .json.v1: kaputte Hauptdatei -> Sicherung der Version 1 wird kopiert', () => {
  const dataDir = newRoot();
  const dir = layoutsDir(dataDir);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${DEV}-live.json`);
  writeFileSync(file, '{ kaputt');
  writeFileSync(`${file}.bak`, JSON.stringify(V1));
  store(dataDir).put(DEV, { version: 2, items: {} });
  assert.deepEqual(JSON.parse(readFileSync(`${file}.v1`, 'utf8')), V1);
});

// ---- Alte Tabs ----

test('API: PUT einer alten Seite (Version 1 oder cell 24) -> 409 „veraltet“, nichts gespeichert; falsche Version -> 400', async () => {
  const dataRoot = newRoot();
  const app = await startApp({
    overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock', enabled: true, buttons: [{ id: 'gear', label: 'Fahrwerk', key: 'n' }] } } },
    dataRoot,
    localConfigPath: join(dataRoot, 'local.json'),
  });
  try {
    const base = `http://127.0.0.1:${app.port}/api/controls`;
    const put = async (body) => {
      const res = await fetch(`${base}/canvas?device=${DEV}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      return { status: res.status, body: await res.json() };
    };
    for (const body of [{ version: 1, items: { gear: { x: 0, y: 0, w: 8, h: 6 } } }, { version: 1, cell: 24, items: {} }, { version: 2, cell: 24, items: {} }]) {
      const r = await put(body);
      assert.equal(r.status, 409, JSON.stringify(body));
      assert.equal(r.body.code, 'veraltet');
      assert.match(r.body.error, /älteren Version.*Bitte die Seite neu laden/);
    }
    assert.equal(existsSync(join(dataRoot, 'controls', 'layouts', `${DEV}-live.json`)), false, 'nichts gespeichert');
    let r = await put({ version: 3, items: {} });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /version muss 2 sein/);
    assert.equal(r.body.code, undefined);
    r = await put({ version: 2, cell: 6, items: {} });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /cell muss 12 sein/);
    r = await put({ version: 2, cell: 12, items: { gear: { x: 1, y: 1, w: 8, h: 6 } } });
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.version, r.body.cell, r.body.items.gear], [2, 12, { x: 1, y: 1, w: 8, h: 6 }]);
  } finally {
    await app.stop();
  }
});

// ---- Grenzen in px ----

test('Grenzen: Button ab 8 × 6 Zellen (96 × 72 px), Linie genau 2 Zellen dick, ungerade Lagen erlaubt', () => {
  const s = store(newRoot());
  const bad = [
    [{ gear: { x: 0, y: 0, w: 7, h: 6 } }, {}, /Button muss mindestens 8×6 Zellen \(96×72 px\) groß sein/],
    [{ gear: { x: 0, y: 0, w: 8, h: 5 } }, {}, /mindestens 8×6 Zellen/],
    [{ gear: { x: 0, y: 0, w: 161, h: 6 } }, {}, /höchstens 160×120 Zellen \(1920×1440 px\)/],
    [{}, { '#l-abcdefgh': { x: 0, y: 0, w: 10, h: 1 } }, /Trennlinie muss 2 Zellen \(24 px\) dick und mindestens 4 Zellen \(48 px\) lang sein/],
    [{}, { '#l-abcdefgh': { x: 0, y: 0, w: 3, h: 2 } }, /mindestens 4 Zellen/],
    [{ gear: { x: 0.5, y: 0, w: 8, h: 6 } }, {}, /ganze Zahlen sein \(Raster 12 px\)/],
    [{ gear: { x: 795, y: 0, w: 8, h: 6 } }, {}, /höchstens 800 Zellen = 9600 px/],
  ];
  for (const [items, decor, re] of bad) assert.throws(() => s.put(DEV, { version: 2, items, decor }), re, JSON.stringify({ items, decor }));
  const ok = s.put(DEV, { version: 2, items: { gear: { x: 1, y: 3, w: 8, h: 6 }, lights: { x: 11, y: 3, w: 9, h: 7 } }, decor: { '#l-abcdefgh': { x: 0, y: 11, w: 4, h: 2 }, '#l-bcdefghi': { x: 21, y: 0, w: 2, h: 5 } } });
  assert.deepEqual(ok.items.lights, { x: 11, y: 3, w: 9, h: 7 });
});

// ---- Platzsuche ----

/** Voll belegte Fläche: 10 × 9 Plätze zu 80 × 88 Zellen (Buttons mit Haus-Form, Rahmen mit Überschriften), unten Überschriften. */
function fullCanvas() {
  const layout = new Map();
  const shaped = new Set();
  let hd = 0;
  for (let slot = 0; slot < 90; slot++) {
    const x = (slot % 10) * 80;
    const y = Math.floor(slot / 10) * 88;
    if (slot < 64) {
      layout.set(`b${slot}`, { x, y, w: 80, h: 88 });
      shaped.add(`b${slot}`);
    } else if (slot < 84) {
      const gid = `#g-grp${String(slot).padStart(5, '0')}`;
      layout.set(gid, { x, y, w: 80, h: 88 });
      for (let k = 0; k < 4; k++) layout.set(`#h-hdg${String(hd++).padStart(5, '0')}`, { x, y: y + 4 + k * 20, w: 80, h: 8 });
    } else layout.set(`b${slot}`, { x, y, w: 80, h: 88 });
  }
  for (let k = 0; k < 5; k++) layout.set(`#h-hdg${String(hd++).padStart(5, '0')}`, { x: k * 160, y: 792, w: 160, h: 8 });
  const occ = (id, w, h) => (shaped.has(id) ? shapeMask(HOUSE, w, h) : null);
  return { layout, occ };
}

test('Platzsuche: volle Fläche -> „kein Platz“ in kurzer Zeit (Prüfbudget), Server und Oberfläche', () => {
  assert.equal(L.SEARCH_BUDGET, 200_000);
  const { layout, occ } = fullCanvas();
  let t = performance.now();
  assert.equal(L.findFree(layout, 160, 120, 800, 0, 2, occ, 'neu'), null);
  const client = performance.now() - t;
  const items = {};
  const decor = {};
  for (const [id, p] of layout) {
    if (id.startsWith('#g-')) decor[id] = { ...p, text: 'G', style: 'solid' };
    else if (id.startsWith('#h-')) decor[id] = { ...p, text: 'T' };
    else items[id] = { ...p };
  }
  items.b0 = { x: 0, y: 0, w: 160, h: 120 }; // wird groß und bleibt: drei Nachbarn müssen weichen, es ist kein Platz
  t = performance.now();
  const rel = relocateLayout({ version: 2, cell: 12, name: '', updatedAt: null, items, decor, hidden: [] }, (id, w, h) => (id === 'b0' ? null : occ(id, w, h)), new Set(['b0']));
  const server = performance.now() - t;
  assert.ok(rel.unplaced.length > 0);
  assert.ok(server < 300, `Server ${server.toFixed(0)} ms`);
  assert.ok(client < 1500, `Oberfläche ${client.toFixed(0)} ms`);
  // Gemeinsames Budget: ein aufgebrauchtes Budget liefert sofort null, auch wo Platz wäre
  const empty = new Map();
  assert.equal(L.findFree(empty, 8, 6, 100, 0, 0, null, null, { budget: L.newBudget(0) }), null);
  const b = L.newBudget(10);
  assert.deepEqual(L.findFree(empty, 8, 6, 100, 0, 0, null, null, { budget: b }), { x: 0, y: 0, w: 8, h: 6 });
  assert.equal(b.left, 9);
});

test('planChange: ein Prüfbudget für alle Anordnungen des Vorgangs (viele volle Anordnungen blockieren nicht ein Vielfaches)', () => {
  const dataDir = newRoot();
  const s = store(dataDir);
  // In jeder Anordnung liegt „lights“ in der Aussparung des Hauses; wird das Haus ein Rechteck, muss es weichen
  const devices = ['00000001', '00000002', '00000003'].map((p) => `${p}-2222-4333-8444-555555555555`);
  for (const d of devices) s.put(d, { version: 2, items: { house: { x: 4, y: 26, w: 14, h: 10 }, lights: { x: 0, y: 32, w: 8, h: 6 }, gear: { x: 40, y: 0, w: 16, h: 12 } } });
  const rect = () => null;
  // Eigenes Budget je Aufruf: Verbrauch für eine Anordnung messen
  const one = L.newBudget();
  const plan1 = s.planChange('live', rect, new Set(['house']), one);
  assert.equal(plan1.conflicts.length, 3);
  assert.ok(plan1.conflicts.every((c) => !c.unplaced.length));
  const per = (L.SEARCH_BUDGET - one.left) / 3;
  assert.ok(per > 0 && Number.isInteger(per), `${per} Prüfungen je Anordnung`);
  // Budget reicht für zwei: die dritte Anordnung bekommt keinen Platz mehr (dann 409 ohne Neu-Platzieren)
  const two = s.planChange('live', rect, new Set(['house']), L.newBudget(2 * per));
  assert.deepEqual(two.conflicts.map((c) => c.unplaced), [[], [], ['lights']]);
  assert.throws(() => two.apply(), /Kein freier Platz/);
  // Mehrere Aufrufe mit demselben Budget (Server: beide Profile eines Vorgangs) brauchen es gemeinsam auf
  const shared = L.newBudget(4 * per);
  assert.ok(s.planChange('live', rect, new Set(['house']), shared).conflicts.every((c) => !c.unplaced.length));
  assert.deepEqual(s.planChange('live', rect, new Set(['house']), shared).conflicts.map((c) => c.unplaced), [[], ['lights'], ['lights']]);
  assert.equal(shared.left, 0);
});

/** findFree ohne Kürzung und ohne Überspringen: jede Lage der Reihe nach (erst gerade x/y, dann alle). */
function naiveFind(layout, w, h, cols, fromY, gap, occ, id, { groupsSolid = true, maxY = L.CANVAS_MAX } = {}) {
  const lastX = Math.max(0, Math.min(cols, L.CANVAS_MAX) - w); // breiter als cols: ganz links
  const lastY = Math.min(maxY, L.CANVAS_MAX) - h;
  for (const step of [2, 1]) {
    for (let y = Math.ceil(fromY / step) * step; y <= lastY; y += step) {
      for (let x = 0; x <= lastX; x += step) {
        if (step === 1 && x % 2 === 0 && y % 2 === 0) continue;
        if (L.collisions(layout, { x, y, w, h }, id ?? undefined, { occ, self: id, gap, groupsSolid }).length === 0) return { x, y, w, h };
      }
    }
  }
  return null;
}

test('Platzsuche: exakte Kürzung und Überspringen ändern kein Ergebnis (400 Zufallsfälle, auch ungerade Lagen und Masken)', () => {
  const r = rng(1203);
  let found = 0;
  let odd = 0;
  for (let n = 0; n < 400; n++) {
    const dense = r() < 0.5;
    const cols = dense ? ri(r, 16, 30) : ri(r, 20, 60);
    const layout = new Map();
    const shaped = new Set();
    for (let i = 0; i < (dense ? 30 : ri(r, 1, 10)); i++) {
      const rect = { x: ri(r, 0, cols - 8), y: ri(r, 0, dense ? 30 : 50), w: ri(r, 8, 20), h: ri(r, 6, 14) };
      if (L.canPlace(layout, `b${i}`, rect)) layout.set(`b${i}`, rect);
      if (r() < 0.3) shaped.add(`b${i}`);
    }
    if (r() < 0.3) {
      const g = { x: ri(r, 0, cols - 12), y: ri(r, 0, 40), w: ri(r, 12, 30), h: ri(r, 10, 20) };
      if (L.canPlace(layout, '#g-grp00000', g)) layout.set('#g-grp00000', g);
    }
    const occ = (id, w, h) => (shaped.has(id) ? shapeMask(HOUSE, w, h) : null);
    const w = ri(r, 2, 20);
    const h = ri(r, 2, 14);
    const gap = [0, 1, 2][ri(r, 0, 2)];
    const fromY = ri(r, 0, dense ? 10 : 30);
    const id = r() < 0.3 ? 'b0' : null;
    const maxY = dense ? ri(r, 30, 50) : r() < 0.3 ? ri(r, 40, 120) : L.CANVAS_MAX;
    const solid = r() < 0.8;
    const want = naiveFind(layout, w, h, cols, fromY, gap, occ, id, { groupsSolid: solid, maxY });
    const got = L.findFree(layout, w, h, cols, fromY, gap, occ, id, { groupsSolid: solid, maxY });
    assert.deepEqual(got, want, `Fall ${n}`);
    if (got) {
      found++;
      if (got.x % 2 || got.y % 2) odd++;
    }
  }
  assert.ok(found > 200 && odd >= 4 && found < 400, `${found} gefunden, ${odd} auf ungerader Lage`);
});

test('Platzsuche: automatisch gesetzte Elemente landen auf geraden Lagen (24-px-Raster), feine Lücken werden trotzdem genutzt', () => {
  // Gerade Lage frei -> gerade Lage, auch wenn eine ungerade weiter oben links frei wäre
  const l = new Map([['a', { x: 0, y: 0, w: 9, h: 6 }]]);
  assert.deepEqual(L.findFree(l, 8, 6, 20, 0, 0), { x: 10, y: 0, w: 8, h: 6 });
  // Nur eine ungerade Lücke: wird gefunden
  const tight = new Map([['a', { x: 0, y: 0, w: 9, h: 6 }], ['b', { x: 17, y: 0, w: 8, h: 6 }]]);
  assert.deepEqual(L.findFree(tight, 8, 6, 25, 0, 0, null, null, { maxY: 6 }), { x: 9, y: 0, w: 8, h: 6 });
});

// ---- Einrasten ----

test('snapSticky: Finger in Ruhe (±8 px um eine Zellmitte) bleibt in seiner Zelle; an einer Grenze erst nach 3 px Überschuss', () => {
  assert.equal(L.CELL, 12);
  const r = rng(8);
  // Zellmitte 10 (120 px), Zittern ±8 px: snap allein springt (ab 126 px), mit Hysterese nie
  let cell = 10;
  let plain = 10;
  let plainSwitches = 0;
  for (let i = 0; i < 500; i++) {
    const px = 120 + ri(r, -8, 8);
    cell = L.snapSticky(px, cell, 3);
    const p = L.snap(px);
    if (p !== plain) plainSwitches++;
    plain = p;
    assert.equal(cell, 10, `${px} px`);
  }
  assert.ok(plainSwitches > 10);
  // An der Grenze 126 px: ±3 px Zittern wechselt nie
  for (let i = 0; i < 500; i++) assert.equal(L.snapSticky(126 + ri(r, -3, 3), 10, 3), 10);
  // Bewusstes Ziehen: ab 6 + 3 px neben der Zelle die nächste, wie snap
  assert.equal(L.snapSticky(129, 10, 3), 10);
  assert.equal(L.snapSticky(130, 10, 3), 11);
  assert.equal(L.snapSticky(110, 10, 3), 9);
  assert.equal(L.snapSticky(150, 10, 3), 13, 'weite Sprünge rasten normal ein');
  // Gleichmäßiges Ziehen über 20 Zellen: höchstens eine Zelle hinter snap, am Ende gleich
  cell = 0;
  for (let px = 0; px <= 240; px++) {
    cell = L.snapSticky(px, cell, 3);
    assert.ok(Math.abs(cell - L.snap(px)) <= 1, `${px}`);
  }
  assert.equal(cell, 20);
});

// ---- Beschriftungsfeld ----

/** Regel bis 0.3.9: größtes Rechteck aus vollen Zellen (gleich groß: längere kurze Seite, dann oben, dann links). */
function oldLabelBox(shape, W, H) {
  const a = cellAreas(shape, W, H);
  const full = (x, y) => a[y * W + x] >= 1 - AREA_EPS;
  let best = null;
  for (let y0 = 0; y0 < H; y0++) {
    for (let x0 = 0; x0 < W; x0++) {
      for (let y1 = y0; y1 < H; y1++) {
        for (let x1 = x0; x1 < W; x1++) {
          let ok = true;
          for (let y = y0; y <= y1 && ok; y++) for (let x = x0; x <= x1 && ok; x++) ok = full(x, y);
          if (!ok) break;
          const r = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
          const better = !best || r.w * r.h > best.w * best.h || (r.w * r.h === best.w * best.h && (Math.min(r.w, r.h) > Math.min(best.w, best.h) || (Math.min(r.w, r.h) === Math.min(best.w, best.h) && (r.y < best.y || (r.y === best.y && r.x < best.x)))));
          if (better) best = r;
        }
      }
    }
  }
  return best ?? { x: 0, y: 0, w: W, h: H };
}

test('labelBox: gerade Größen = doppelte Regel bis 0.3.9 (umgerechnete Buttons springen nicht); ungerade = gerade darunter, gestreckt', () => {
  const r = rng(42);
  const shapes = [HOUSE];
  while (shapes.length < 25) {
    const n = ri(r, 3, 7);
    const pts = [];
    for (let i = 0; i < n; i++) {
      const ang = (i / n) * 2 * Math.PI;
      pts.push({ x: Math.round(8 + Math.cos(ang) * ri(r, 3, 8)), y: Math.round(8 + Math.sin(ang) * ri(r, 3, 8)) });
    }
    const s = checkShapeGeometry({ points: pts });
    if (s.shape) shapes.push(s.shape);
  }
  let compared = 0;
  for (const s of shapes) {
    for (const [W, H] of [[4, 3], [6, 5], [7, 5], [8, 6], [11, 7], [14, 10]]) {
      assert.deepEqual(labelBox(s, 2 * W, 2 * H), x2(oldLabelBox(s, W, H)), `${W}×${H}`);
      compared++;
      // Gerade Größe: Feld nur aus vollen Zellen. Ungerade: das Feld der geraden Größe darunter, mitgestreckt
      const lb = labelBox(s, 2 * W, 2 * H);
      const a = cellAreas(s, 2 * W, 2 * H);
      if (!(lb.w === 2 * W && lb.h === 2 * H)) for (let y = lb.y; y < lb.y + lb.h; y++) for (let x = lb.x; x < lb.x + lb.w; x++) assert.ok(a[y * 2 * W + x] >= 1 - AREA_EPS);
      const W2 = 2 * W + 1;
      const H2 = 2 * H + 1;
      const odd = labelBox(s, W2, H2);
      for (const [k, f] of [['x', W2 / (2 * W)], ['w', W2 / (2 * W)], ['y', H2 / (2 * H)], ['h', H2 / (2 * H)]]) assert.ok(Math.abs(odd[k] - lb[k] * f) < 1e-9, `${W2}×${H2}: ${k}`);
    }
  }
  assert.ok(compared >= 150);
  // Ergebnis ist eine Kopie (Zwischenspeicher bleibt unverändert)
  const first = labelBox(HOUSE, 14, 10);
  first.x = 99;
  assert.deepEqual(labelBox(HOUSE, 14, 10), { x: 4, y: 2, w: 8, h: 6 });
});

// ---- Gemeinsame Konstanten ----

test('Server und Oberfläche: gleiche Version, Zellgröße und Grenzen', () => {
  assert.equal(SERVER_VERSION, L.LAYOUT_VERSION);
  assert.equal(SERVER_VERSION, 2);
  assert.equal(CANVAS_CELL, L.CELL);
  assert.equal(L.CELL, 12);
  assert.equal(L.CANVAS_MAX, 800);
  assert.equal(GROUP_TITLE_H, 4);
  const s = store(newRoot());
  // Kleinste Größen der Oberfläche sind für den Server gültig, eine Zelle weniger nicht
  for (const [kind, id] of [['button', 'gear'], ['log', '@log']]) {
    const { w, h } = L.clampSize(kind, 1, 1);
    assert.doesNotThrow(() => s.put(DEV, { version: 2, items: { [id]: { x: 0, y: 0, w, h } } }), kind);
    assert.throws(() => s.put(DEV, { version: 2, items: { [id]: { x: 0, y: 0, w: w - 1, h } } }), /mindestens/, kind);
  }
});
