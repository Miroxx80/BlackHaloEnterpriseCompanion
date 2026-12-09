// Eigene Button-Formen (experimentell, controls.shapeEditor): Modell und Prüfung, Belegung als Zellmaske (Skizze „Haus“:
// Dach, Aussparung unten links, Halbkreis rechts), Invarianten (Sichtbares und Klickfläche in der Maske), gleiche
// Entscheidung in Server und Oberfläche, Speicher shapes.json, REST, Schalter, Konflikte und Neu-Platzieren, Laden mit
// überlappenden Daten und die unveränderte Anordnung für Standard-Elemente (wie 0.3.8).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../dist/core/app.js';
import { layoutConflicts, relocateLayout } from '../dist/modules/controls/canvas.js';
import { createShapeStore } from '../dist/modules/controls/shapes.js';
import * as L from '../dist/modules/controls/ui/canvasLayout.js';
import {
  AREA_EPS, MAX_SHAPES, cellAreas, checkShapeGeometry, clipPathOf, customShapeId, growMask, labelBox, occupiedOverlap,
  polygonArea, scaledPolygon, shapeMask, shapePolygon, svgPathOf,
} from '../dist/modules/controls/ui/shapeGeometry.js';

const roots = [];
const newRoot = () => {
  const dir = mkdtempSync(join(tmpdir(), 'bh-shapes-'));
  roots.push(dir);
  return dir;
};
after(() => roots.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const CONFIG = [
  { id: 'gear', label: 'Fahrwerk', key: 'n', icon: 'gear' },
  { id: 'lights', label: 'Lichter', key: 'l', icon: 'lights' },
  { id: 'scan', label: 'Scan', key: 'tab' },
];
/** Neuer Datenordner; experimental: Schalter per local.json (true/false) oder nichts (Standard aus). */
function root(experimental) {
  const dataRoot = newRoot();
  if (experimental !== undefined) writeFileSync(join(dataRoot, 'local.json'), JSON.stringify({ experimental: { enabled: experimental } }));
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
const send = async (base, method, path, body, raw) => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: body === undefined && raw === undefined ? {} : { 'content-type': 'application/json' },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  return { status: res.status, body: await res.json() };
};
const DEV_A = '0b6f3c1e-8a2d-4f5b-9c7e-1d2e3f4a5b6c';
const DEV_B = 'f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b';
const putCanvas = (base, device, items, decor = {}) => send(base, 'PUT', `/canvas?device=${device}`, { version: 2, items, decor });
const getCanvas = async (base, device) => (await send(base, 'GET', `/canvas?device=${device}`)).body;

/**
 * Skizze „Haus“ (Entwurfsrahmen 14 × 10, auf einen Button mit 7 × 5 Zellen gestreckt): Dach mit Spitze oben,
 * Aussparung unten links (2 × 2 Zellen, Kanten genau auf Rasterlinien), Bogen rechts. Rote Umrandung = Maske.
 */
const SKETCH = { name: 'Haus', points: [{ x: 0, y: 2 }, { x: 6, y: 0 }, { x: 11, y: 1, bulge: 3 }, { x: 11, y: 10 }, { x: 4, y: 10 }, { x: 4, y: 6 }, { x: 0, y: 6 }] };
const SKETCH_MASK_7x5 = ['1111111', '1111111', '1111111', '0011111', '0011111'];
/** Liegt der Punkt im Polygon (Gerade-Ungerade-Regel)? */
function pointInPolygon(poly, px, py) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const rows = (mask, w) => Array.from({ length: mask.length / w }, (_, y) => [...mask.slice(y * w, y * w + w)].join(''));
const geo = (raw) => {
  const r = checkShapeGeometry(raw);
  assert.equal(r.error, undefined, r.error);
  return r.shape;
};
/** Belegung wie in der Oberfläche: Schlüssel -> Form. */
const occOf = (shapes) => (id, w, h) => (shapes[id] ? shapeMask(shapes[id], w, h) : null);

// ---- Modell und Prüfung ----

test('Formen: gültige Form wird normalisiert (Rahmen eng, auf ganze Zellen verschoben)', () => {
  const s = geo(SKETCH);
  assert.deepEqual({ w: s.w, h: s.h }, { w: 14, h: 10 });
  assert.deepEqual(s.points, SKETCH.points);
  // Verschoben eingegeben: gleiche Form, gleiche Maske; Beschriftungsfeld wandert mit
  const moved = geo({ points: SKETCH.points.map((p) => ({ ...p, x: p.x + 3, y: p.y - 5 })), label: { x: 8, y: -3, w: 6, h: 6 } });
  assert.deepEqual(moved.points, SKETCH.points);
  assert.deepEqual(moved.label, { x: 5, y: 2, w: 6, h: 6 });
  // Bogen nach links über den Rand: Rahmen wächst, Form berührt jede Randspalte/-zeile
  const bulgeLeft = geo({ points: [{ x: 0, y: 4, bulge: 1 }, { x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 4 }] });
  assert.deepEqual({ w: bulgeLeft.w, h: bulgeLeft.h }, { w: 6, h: 4 });
  assert.equal(bulgeLeft.points[0].x, 1);
  // Kreis aus zwei Halbkreisen geht nicht (mindestens 3 Punkte), Kapsel schon
  const capsule = geo({ points: [{ x: 0, y: 0 }, { x: 6, y: 0, bulge: 2 }, { x: 6, y: 4 }, { x: 0, y: 4, bulge: 2 }] });
  assert.deepEqual({ w: capsule.w, h: capsule.h }, { w: 10, h: 4 });
  // Wölbung 0 oder null = gerade Kante
  assert.deepEqual(geo({ points: [{ x: 0, y: 0, bulge: 0 }, { x: 4, y: 0, bulge: null }, { x: 4, y: 3 }] }).points, [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }]);
});

test('Formen: ungültige Geometrie mit deutscher Meldung', () => {
  const rect = (extra = {}) => [{ x: 0, y: 0 }, { x: 6, y: 0, ...extra }, { x: 6, y: 4 }, { x: 0, y: 4 }];
  const cases = [
    ['kein Objekt', null, /Objekt/],
    ['keine Liste', { points: 'x' }, /Liste/],
    ['zu wenige Punkte', { points: [{ x: 0, y: 0 }, { x: 4, y: 0 }] }, /3 bis 32 Eckpunkte/],
    ['zu viele Punkte', { points: Array.from({ length: 33 }, (_, i) => ({ x: i, y: i % 2 })) }, /3 bis 32 Eckpunkte/],
    ['Kommazahl außerhalb des ½-Rasters', { points: [{ x: 0, y: 0 }, { x: 4.25, y: 0 }, { x: 4, y: 3 }] }, /Punkt 2: x und y müssen Vielfache von 0,5 sein \(Raster ½ Zelle\)/],
    ['Zahl als Text', { points: [{ x: 0, y: 0 }, { x: '4', y: 0 }, { x: 4, y: 3 }] }, /Vielfache von 0,5/],
    ['unendlich', { points: [{ x: 0, y: 0 }, { x: Infinity, y: 0 }, { x: 4, y: 3 }] }, /Vielfache von 0,5/],
    ['unbekanntes Feld', { points: [{ x: 0, y: 0, arc: 1 }, { x: 4, y: 0 }, { x: 4, y: 3 }] }, /unbekannte Felder arc/],
    ['zu weit außen', { points: [{ x: 0, y: 0 }, { x: 99, y: 0 }, { x: 4, y: 3 }] }, /zu weit außen/],
    ['doppelter Punkt', { points: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 4, y: 3 }] }, /aufeinander/],
    ['Schleife (Kanten kreuzen sich)', { points: [{ x: 0, y: 0 }, { x: 4, y: 4 }, { x: 4, y: 0 }, { x: 0, y: 4 }] }, /kreuzen oder berühren/],
    ['auf einer Linie (keine Fläche)', { points: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 4, y: 0 }] }, /kreuzen oder berühren/],
    ['Spitze läuft zurück', { points: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 4 }] }, /kreuzen oder berühren/],
    ['Punkt auf fremder Kante', { points: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 4 }, { x: 3, y: 0 }, { x: 0, y: 4 }] }, /kreuzen oder berühren/],
    ['Wölbung nicht im Raster', { points: rect({ bulge: 0.3 }) }, /Vielfaches von 0,25/],
    ['Wölbung keine Zahl', { points: rect({ bulge: '1' }) }, /Vielfaches/],
    ['mehr als ein Halbkreis', { points: rect({ bulge: 2.25 }) }, /höchstens ein Halbkreis/],
    ['Bogen kreuzt eine Kante', { points: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 2 }, { x: 0, y: 2, bulge: -2.5 }] }, /höchstens ein Halbkreis|Bogen kreuzt/],
    ['Bogen nach innen durch die Gegenkante', { points: [{ x: 0, y: 0, bulge: -3 }, { x: 6, y: 0 }, { x: 6, y: 2 }, { x: 0, y: 2 }] }, /Bogen kreuzt/],
    ['zu groß', { points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 4 }, { x: 0, y: 4 }] }, /höchstens 32×32/],
    ['zu klein', { points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }, /mindestens 2×2/],
    ['zu schmal', { points: [{ x: 0, y: 0 }, { x: 20, y: 10 }, { x: 0, y: 1 }] }, /zu schmal/],
    ['Beschriftungsfeld falsch', { points: rect(), label: { x: 0, y: 0, w: 0, h: 2 } }, /mindestens 1×1/],
    ['Beschriftungsfeld mit Zusatzfeld', { points: rect(), label: { x: 0, y: 0, w: 2, h: 2, z: 1 } }, /\{ x, y, w, h \}/],
    ['Beschriftungsfeld außerhalb', { points: rect(), label: { x: 5, y: 0, w: 2, h: 2 } }, /außerhalb/],
    ['Beschriftungsfeld in der Aussparung', { points: SKETCH.points, label: { x: 0, y: 6, w: 2, h: 2 } }, /nicht ganz in der Form/],
  ];
  for (const [name, raw, re] of cases) {
    const r = checkShapeGeometry(raw);
    assert.ok(r.error, `${name}: sollte abgelehnt werden`);
    assert.match(r.error, re, `${name}: ${r.error}`);
  }
  // Beschriftungsfeld ganz in der Form: erlaubt
  assert.deepEqual(geo({ points: SKETCH.points, label: { x: 4, y: 2, w: 6, h: 6 } }).label, { x: 4, y: 2, w: 6, h: 6 });
  assert.equal(customShapeId('custom:s-abcdefgh'), 's-abcdefgh');
  for (const v of ['eckig', 'custom:', 'custom:s-ABCDEFGH', 'custom:s-abc', 'custom:x-abcdefgh', 42, null]) assert.equal(customShapeId(v), null, String(v));
});

// ---- Belegung (Maske) ----

test('Maske: Skizze „Haus“ – Dach und Bogen belegen ihre ganzen Zellen, die Aussparung bleibt frei', () => {
  const s = geo(SKETCH);
  assert.deepEqual(rows(shapeMask(s, 7, 5), 7), SKETCH_MASK_7x5, 'rote Umrandung');
  // Im Entwurfsraster (14 × 10): Zellen rechts oben neben dem Dach und unten rechts neben dem Bogen sind frei
  assert.deepEqual(rows(shapeMask(s, 14, 10), 14), [
    '00011111111000', '11111111111110', '11111111111111', '11111111111111', '11111111111111', '11111111111111',
    '00001111111111', '00001111111111', '00001111111111', '00001111111110',
  ]);
  // Fläche je Zelle summiert = Fläche der Form; zweimal gerechnet = gleich
  const areas = cellAreas(s, 7, 5);
  assert.ok(Math.abs(areas.reduce((a, b) => a + b, 0) - polygonArea(scaledPolygon(s, 7, 5))) < 1e-9);
  assert.equal(shapeMask(s, 7, 5), shapeMask(s, 7, 5), 'zwischengespeichert');
  assert.deepEqual(shapeMask(geo(SKETCH), 7, 5), shapeMask(s, 7, 5), 'neu gerechnet gleich');
});

test('Maske: Kante genau auf der Rasterlinie belegt die Nachbarzelle nicht; Schräge belegt ihre Zellen', () => {
  const l = geo({ points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 2 }, { x: 2, y: 2 }, { x: 2, y: 4 }, { x: 0, y: 4 }] });
  assert.deepEqual(rows(shapeMask(l, 4, 4), 4), ['1111', '1111', '1100', '1100']);
  assert.deepEqual(rows(shapeMask(l, 8, 6), 8), ['11111111', '11111111', '11111111', '11110000', '11110000', '11110000']);
  // Gestaucht auf 5 × 5: die Kante bei 2,5 liegt mitten in einer Zelle, die dann belegt ist
  assert.deepEqual(rows(shapeMask(l, 5, 5), 5), ['11111', '11111', '11111', '11100', '11100']);
  const tri = geo({ points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 0, y: 4 }] });
  assert.deepEqual(rows(shapeMask(tri, 4, 4), 4), ['1111', '1110', '1100', '1000'], 'Diagonale belegt die geschnittenen Zellen, Ecken zählen nicht');
  const rect = geo({ points: [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 2 }, { x: 0, y: 2 }] });
  for (const [w, h] of [[4, 3], [7, 5], [80, 60]]) assert.ok(shapeMask(rect, w, h).every((v) => v === 1), `Rechteck ${w}×${h} belegt alles`);
});

/** Zufallsformen: sternförmig um die Mitte, ganze Punkte, manche Kanten gewölbt; nur gültige. */
function randomShapes(seed, count) {
  let s = seed >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const out = [];
  while (out.length < count) {
    const n = 3 + Math.floor(rnd() * 9);
    const R = 3 + Math.floor(rnd() * 12);
    const pts = [];
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * (i + rnd() * 0.6)) / n;
      const r = R * (0.45 + rnd() * 0.55);
      const p = { x: Math.round(R + r * Math.cos(a)), y: Math.round(R + r * Math.sin(a)) };
      if (rnd() < 0.35) p.bulge = (rnd() < 0.7 ? 1 : -1) * 0.25 * (1 + Math.floor(rnd() * 6));
      pts.push(p);
    }
    const r = checkShapeGeometry({ points: pts });
    if (r.shape) out.push(r.shape);
  }
  return out;
}

test('Invarianten: Fläche, Rand, Fokusring und Klickfläche liegen in der Maske; Beschriftungsfeld in der Form', () => {
  const shapes = [geo(SKETCH), ...randomShapes(7, 60)];
  let rnd = 12345;
  const r = () => ((rnd = (rnd * 1103515245 + 12345) >>> 0) / 2 ** 32);
  for (const [i, s] of shapes.entries()) {
    for (const [W, H] of [[4, 3], [s.w, s.h], [7, 5], [13, 9], [30, 17]]) {
      const mask = shapeMask(s, W, H);
      const poly = scaledPolygon(s, W, H);
      const occupied = (x, y) => x >= 0 && y >= 0 && x < W && y < H && mask[y * W + x] === 1;
      // Jeder Punkt im Umriss (Fläche, innerer Rand, Fokusring, clip-path = Klickfläche) liegt in einer belegten Zelle
      for (let k = 0; k < 400; k++) {
        const px = r() * W;
        const py = r() * H;
        if (!pointInPolygon(poly, px, py) || Number.isInteger(px) || Number.isInteger(py)) continue;
        assert.ok(occupied(Math.floor(px), Math.floor(py)), `Form ${i} ${W}×${H}: Punkt ${px},${py} außerhalb der Maske`);
      }
      // Jede Ecke des Umrisses berührt eine belegte Zelle
      for (const [px, py] of poly) {
        const xs = Number.isInteger(px) ? [px - 1, px] : [Math.floor(px)];
        const ys = Number.isInteger(py) ? [py - 1, py] : [Math.floor(py)];
        assert.ok(xs.some((x) => ys.some((y) => occupied(x, y))), `Form ${i} ${W}×${H}: Ecke ${px},${py}`);
      }
      // Beschriftungsfeld: volle Zellen (automatisch, gerade Größe) bzw. ganz in der Form (ungerade: gestreckt)
      const lb = labelBox(s, W, H);
      const areas = cellAreas(s, W, H);
      if (!(lb.x === 0 && lb.y === 0 && lb.w === W && lb.h === H)) {
        if ([lb.x, lb.y, lb.w, lb.h].every(Number.isInteger)) {
          for (let y = lb.y; y < lb.y + lb.h; y++) for (let x = lb.x; x < lb.x + lb.w; x++) assert.ok(areas[y * W + x] >= 1 - AREA_EPS, `Form ${i}: Beschriftung in voller Zelle`);
        } else {
          for (let y = lb.y + 1 / 16; y < lb.y + lb.h; y += 1 / 8) for (let x = lb.x + 1 / 16; x < lb.x + lb.w; x += 1 / 8) assert.ok(pointInPolygon(poly, x, y), `Form ${i} ${W}×${H}: Beschriftung in der Form`);
        }
      }
    }
    // clip-path und SVG-Pfad aus demselben Umriss (gleiche Punktzahl)
    assert.equal(clipPathOf(s).split(',').length, shapePolygon(s).length);
    assert.equal(svgPathOf(s).split('L').length, shapePolygon(s).length);
  }
  // Skizze: automatisches Beschriftungsfeld = größtes Rechteck voller Blöcke (24 px) auf dem 12-px-Raster
  assert.deepEqual(labelBox(geo(SKETCH), 14, 10), { x: 4, y: 2, w: 8, h: 6 });
  assert.deepEqual(labelBox(geo({ ...SKETCH, label: { x: 4, y: 2, w: 6, h: 6 } }), 14, 10), { x: 4, y: 2, w: 6, h: 6 });
});

test('Belegung: Überlappung nach Masken, Abstand über die erweiterte Maske', () => {
  const s = geo(SKETCH);
  const m = shapeMask(s, 7, 5);
  const house = { x: 0, y: 0, w: 7, h: 5 };
  assert.equal(occupiedOverlap(house, m, { x: 0, y: 3, w: 2, h: 2 }, null), false, 'in der Aussparung');
  assert.equal(occupiedOverlap(house, m, { x: 1, y: 2, w: 2, h: 2 }, null), true);
  assert.equal(occupiedOverlap(house, null, { x: 0, y: 3, w: 2, h: 2 }, null), true, 'ohne Maske: Rechteck');
  assert.equal(occupiedOverlap(house, m, { x: 7, y: 0, w: 2, h: 2 }, null), false);
  // Abstand 1: die Maske wächst auch in die Aussparung
  const g = growMask(m, 7, 5, 1);
  assert.deepEqual(rows(g, 9), ['111111111', '111111111', '111111111', '111111111', '111111111', '001111111', '001111111']);
  assert.equal(growMask(null, 7, 5, 1), null);
});

// ---- Oberfläche (canvasLayout.js) ----

test('UI: Platz prüfen, suchen, auflösen mit Masken (Aussparung nutzbar, nie überlappend)', () => {
  const s = geo(SKETCH);
  const occ = occOf({ house: s });
  const layout = new Map([['house', { x: 0, y: 0, w: 14, h: 10 }]]);
  assert.equal(L.canPlace(layout, 'b', { x: 0, y: 6, w: 4, h: 4 }, occ), true, 'Element in der Aussparung');
  assert.equal(L.canPlace(layout, 'b', { x: 0, y: 6, w: 4, h: 4 }), false, 'ohne Belegung: Rechteck');
  assert.equal(L.canPlace(layout, 'b', { x: 2, y: 6, w: 4, h: 4 }, occ), false);
  assert.deepEqual(L.collisions(layout, { x: 2, y: 6, w: 4, h: 4 }, 'b', { occ }), ['house']);
  // Die Form selbst bewegen: Maske gilt für das bewegte Element
  const small = new Map([['b', { x: 0, y: 6, w: 4, h: 4 }]]);
  assert.equal(L.canPlace(small, 'house', { x: 0, y: 0, w: 14, h: 10 }, occ), true);
  assert.equal(L.canPlace(small, 'house', { x: 2, y: 0, w: 14, h: 10 }, occ), true, 'Aussparung um zwei versetzt: noch frei');
  assert.equal(L.canPlace(small, 'house', { x: 0, y: 2, w: 14, h: 10 }, occ), false, 'volle Zeile der Form über dem Element');
  // findFree: ein 4 × 4 findet die Aussparung, mit Abstand nicht
  assert.deepEqual(L.findFree(layout, 4, 4, 14, 0, 0, occ), { x: 0, y: 6, w: 4, h: 4 });
  assert.deepEqual(L.findFree(layout, 4, 4, 14, 0, 2, occ), { x: 0, y: 12, w: 4, h: 4 });
  // Platz für die Form selbst neben einem Element in der Ecke unten links
  assert.deepEqual(L.findFree(small, 14, 10, 40, 0, 0, occ, 'house'), { x: 0, y: 0, w: 14, h: 10 });
  // Auflösen: Form fest, das andere Element weicht; ohne Konflikt bleibt alles
  const clash = new Map([['house', { x: 0, y: 0, w: 14, h: 10 }], ['b', { x: 4, y: 6, w: 4, h: 4 }], ['c', { x: 0, y: 6, w: 4, h: 4 }]]);
  const res = L.resolveOverlaps(clash, 40, occ, ['house']);
  assert.deepEqual(res.moved, ['b']);
  assert.deepEqual(res.layout.get('house'), { x: 0, y: 0, w: 14, h: 10 });
  assert.deepEqual(res.layout.get('c'), { x: 0, y: 6, w: 4, h: 4 }, 'in der Aussparung bleibt');
  for (const [a, p] of res.layout) for (const [b, q] of res.layout) if (a < b) assert.equal(occupiedOverlap(p, occ(a, p.w, p.h), q, occ(b, q.w, q.h)), false);
  assert.equal(L.resolveOverlaps(res.layout, 40, occ).moved.length, 0);
  // Laden mit Überlappung: completeLayout lässt weg und setzt neu, nie überlappend
  const elements = [{ id: 'house', kind: 'button' }, { id: 'b', kind: 'button' }, { id: 'c', kind: 'button' }];
  const { layout: done } = L.completeLayout(elements, { house: { x: 0, y: 0, w: 14, h: 10 }, b: { x: 4, y: 6, w: 8, h: 6 }, c: { x: 0, y: 6, w: 8, h: 6 } }, 60, {}, occ);
  assert.equal(done.size, 3);
  for (const [a, p] of done) for (const [b, q] of done) if (a < b) assert.equal(occupiedOverlap(p, occ(a, p.w, p.h), q, occ(b, q.w, q.h)), false, `${a}/${b}`);
  // An Breite anpassen und nach unten schieben mit Masken: keine Überlappung
  const kindOf = () => 'button';
  for (const c of [16, 24, 60, 120]) {
    const fitted = L.fitWidth(done, kindOf, c, occ);
    for (const [a, p] of fitted) for (const [b, q] of fitted) if (a < b) assert.equal(occupiedOverlap(p, occ(a, p.w, p.h), q, occ(b, q.w, q.h)), false, `Breite ${c}: ${a}/${b}`);
  }
});

/** Gleiche Prüfungen wie 0.3.8 (vor den Masken) für Anordnungen ohne eigene Formen: Prüfsumme über viele Fälle. */
function standardRuns(occ) {
  let s = 0;
  const out = [];
  for (let seed = 1; seed <= 60; seed++) {
    s = seed >>> 0;
    const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const ser = (m) => [...m].map(([k, v]) => [k, v.x, v.y, v.w, v.h]);
    const n = 1 + Math.floor(r() * 20);
    const elements = Array.from({ length: n }, (_, i) => ({ id: `b${i}`, kind: 'button' }));
    elements.push({ id: '@log', kind: 'log' });
    if (r() < 0.5) elements.push({ id: '@telemetry', kind: 'telemetry' }, { id: '@ship', kind: 'ship' });
    const cols = 2 * (10 + Math.floor(r() * 90));
    out.push(ser(L.autoLayout(elements, cols, occ)));
    const saved = {};
    for (const e of elements) if (r() < 0.7) saved[e.id] = { x: 2 * Math.floor(r() * 40), y: 2 * Math.floor(r() * 30), w: 2 * (4 + Math.floor(r() * 10)), h: 2 * (3 + Math.floor(r() * 8)) };
    const decor = {};
    for (let i = 0; i < 4; i++) if (r() < 0.5) decor[`#h-abcdefg${i}`] = { x: 2 * Math.floor(r() * 30), y: 2 * Math.floor(r() * 30), w: 12, h: 4, text: 'Titel' };
    const { layout } = L.completeLayout(elements, saved, cols, decor, occ);
    out.push(ser(layout));
    const kindOf = (id) => (id.startsWith('#h-') ? 'heading' : elements.find((e) => e.id === id)?.kind ?? 'button');
    for (const c of [24, 40, 80, 160]) out.push(ser(L.fitWidth(layout, kindOf, c, occ)));
    out.push(ser(L.pushDown(new Map(Object.entries(saved)), cols, 2, occ)));
    out.push(L.findFree(layout, 16, 12, cols, 0, 2, occ));
    out.push(L.findFreeBlock(layout, 5, { w: 16, h: 12 }, cols, 0, 2, occ));
    const missing = elements.filter((e) => e.kind === 'button').slice(0, 3);
    const without = new Map([...layout].filter(([k]) => !missing.some((m) => m.id === k)));
    out.push(L.placeNewButtons(without, elements, missing, cols, 0, 2, occ));
    const ids = [...layout.keys()];
    const id = ids[Math.floor(r() * ids.length)];
    const p = layout.get(id);
    out.push(L.canPlace(layout, id, { ...p, x: p.x + 2 }, occ), L.collisions(layout, { x: 6, y: 6, w: 16, h: 12 }));
  }
  return createHash('sha256').update(JSON.stringify(out)).digest('hex');
}

test('Regression: Standard-Anordnungen (ohne eigene Formen) ergeben genau dasselbe wie 0.3.8', () => {
  // Prüfsumme einmalig mit canvasLayout.js aus 0.3.8 (Commit 88dd7ae) über dieselben Fälle gerechnet: 25e4e882…
  // 0.3.10 (12-px-Raster): Eingaben verdoppelt; alle Ergebnisse halbiert ergeben wieder genau 25e4e882….
  const V038 = 'c2243791a1c8cb03b2a03b581378d4d073af4be0055ceb946c1b3f266c10eac2';
  assert.equal(standardRuns(undefined), V038, 'ohne Belegung');
  assert.equal(standardRuns(() => null), V038, 'Belegung ohne Masken');
  assert.equal(standardRuns((id, w, h) => new Uint8Array(w * h).fill(1)), V038, 'volle Masken = Rechteck');
});

// ---- Speicher ----

test('shapes.json: atomar mit Sicherung, nachsichtig laden, kaputt -> Sicherung, beide kaputt -> leer', () => {
  const dir = newRoot();
  const warns = [];
  const make = () => createShapeStore({ dataDir: dir, warn: (m) => warns.push(m) });
  const a = make();
  assert.deepEqual(a.list(), []);
  const s1 = a.prepareCreate(SKETCH);
  assert.match(s1.id, /^s-[a-z0-9]{8}$/);
  a.save(s1);
  const s2 = a.prepareCreate({ name: 'Keil', points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 0, y: 3 }] });
  a.save(s2);
  const file = join(dir, 'shapes.json');
  assert.equal(existsSync(`${file}.bak`), true);
  assert.deepEqual(make().list(), [s1, s2], 'übersteht Neustart');
  // Nachsichtig: ungültige Einträge und doppelte IDs fallen mit Warnung weg
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  raw.shapes.push({ id: 'kaputt', name: 'x', points: [] }, { ...s1 }, { id: 's-zzzzzzzz', name: 'Schleife', points: [{ x: 0, y: 0 }, { x: 4, y: 4 }, { x: 4, y: 0 }, { x: 0, y: 4 }] });
  writeFileSync(file, JSON.stringify(raw));
  warns.length = 0;
  assert.deepEqual(make().list().map((x) => x.id), [s1.id, s2.id]);
  assert.equal(warns.length, 3, warns.join('\n'));
  // Kaputt: Sicherung (Stand vor s2)
  writeFileSync(file, '{ kaputt');
  assert.deepEqual(make().list().map((x) => x.id), [s1.id]);
  // Speichern über eine kaputte Hauptdatei behält die gute Sicherung
  const c = make();
  c.save(c.prepareCreate({ name: 'Neu', points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }] }));
  assert.deepEqual(JSON.parse(readFileSync(`${file}.bak`, 'utf8')).shapes.map((x) => x.id), [s1.id]);
  writeFileSync(file, '[]');
  writeFileSync(`${file}.bak`, JSON.stringify({ version: 9, shapes: [] }));
  warns.length = 0;
  assert.deepEqual(make().list(), []);
  assert.ok(warns.some((m) => /Keine nutzbare Formen-Datei/.test(m)));
  // Höchstzahl
  const many = createShapeStore({ dataDir: newRoot(), warn: () => {} });
  for (let i = 0; i < MAX_SHAPES; i++) many.save(many.prepareCreate({ name: `F${i}`, points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }] }));
  assert.throws(() => many.prepareCreate({ name: 'zu viel', points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }] }), (e) => e.status === 409 && /Höchstens 50/.test(e.message));
});

// ---- REST ----

test('API: anlegen, ändern (PUT/PATCH), lesen, löschen; strenge Prüfung mit deutschen Meldungen', async () => {
  const dataRoot = root(true);
  await withApp(dataRoot, async (base, app) => {
    const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
    const events = [];
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      if (m.type === 'controls:shapes') events.push(m.payload);
    });
    await new Promise((res, rej) => {
      ws.addEventListener('open', res);
      ws.addEventListener('error', rej);
    });
    let r = await send(base, 'POST', '/shapes', SKETCH);
    assert.equal(r.status, 200);
    const id = r.body.id;
    assert.deepEqual(r.body, { id, name: 'Haus', ...geo(SKETCH) });
    const bad = [
      [{ ...SKETCH, id: 's-abcdefgh' }, 400, /Unbekannte Felder: id/],
      [{ ...SKETCH, w: 14 }, 400, /Unbekannte Felder: w/],
      [{ ...SKETCH, name: '' }, 400, /Name darf nicht leer sein/],
      [{ ...SKETCH, name: 'A‮B' }, 400, /Name darf keine Steuerzeichen/],
      [{ ...SKETCH, name: '​​' }, 400, /Name darf keine Steuerzeichen/],
      [{ ...SKETCH, name: 'x'.repeat(41) }, 400, /höchstens 40 Zeichen/],
      [{ ...SKETCH, name: 'haus' }, 409, /gibt es schon/],
      [{ name: 'Schleife', points: [{ x: 0, y: 0 }, { x: 4, y: 4 }, { x: 4, y: 0 }, { x: 0, y: 4 }] }, 400, /kreuzen/],
    ];
    for (const [body, status, re] of bad) {
      r = await send(base, 'POST', '/shapes', body);
      assert.equal(r.status, status, JSON.stringify(body).slice(0, 80));
      assert.match(r.body.error, re);
    }
    r = await send(base, 'POST', '/shapes', undefined, '{ kein json');
    assert.equal(r.status, 400);
    assert.match(r.body.error, /Form ist kein gültiges JSON/);
    r = await send(base, 'POST', '/shapes', undefined, JSON.stringify({ name: 'x', points: [], pad: 'x'.repeat(20000) }));
    assert.equal(r.status, 413);
    assert.match(r.body.error, /Form ist zu groß/);
    // PATCH nur Name; PUT ersetzt (ohne label fällt ein vorhandenes weg)
    r = await send(base, 'PATCH', `/shapes/${id}`, { name: 'Haus 2' });
    assert.equal(r.status, 200);
    assert.equal(r.body.name, 'Haus 2');
    r = await send(base, 'PATCH', `/shapes/${id}`, { label: { x: 4, y: 2, w: 6, h: 6 } });
    assert.deepEqual(r.body.label, { x: 4, y: 2, w: 6, h: 6 });
    r = await send(base, 'PUT', `/shapes/${id}`, { name: 'Dreieck', points: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 0, y: 4 }] });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { id, name: 'Dreieck', w: 6, h: 4, points: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 0, y: 4 }] });
    r = await send(base, 'PUT', `/shapes/${id}`, { name: 'Ohne Punkte' });
    assert.equal(r.status, 400);
    r = await send(base, 'PATCH', '/shapes/s-gibtsnix', { name: 'x' });
    assert.equal(r.status, 404);
    assert.match(r.body.error, /Unbekannte Form/);
    r = await send(base, 'GET', '/shapes');
    assert.equal(r.body.experimental, true);
    assert.equal(r.body.limits.shapes, MAX_SHAPES);
    assert.deepEqual(r.body.shapes.map((x) => [x.id, x.usedBy]), [[id, []]]);
    assert.deepEqual((await send(base, 'GET', '/buttons')).body.customShapes.map((x) => x.id), [id]);
    // Button mit eigener Form: nur bekannte Formen
    r = await send(base, 'PATCH', '/buttons/gear', { shape: 'custom:s-gibtsnix' });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /Eigene Form "s-gibtsnix" gibt es nicht/);
    r = await send(base, 'PATCH', '/buttons/gear', { shape: 'kreis' });
    assert.match(r.body.error, /eckig, schraeg, rund, abgerundet oder eine eigene Form/);
    r = await send(base, 'POST', '/buttons', { label: 'Neu', key: 'f5', shape: `custom:${id}` });
    assert.equal(r.status, 200);
    assert.equal(r.body.shape, `custom:${id}`);
    // Löschen: benutzt -> 409 mit Liste, sonst gelöscht
    r = await send(base, 'DELETE', `/shapes/${id}`);
    assert.equal(r.status, 409);
    assert.match(r.body.error, /noch benutzt von „Neu“ \(LIVE\)/);
    assert.deepEqual(r.body.buttons, [{ profile: 'live', id: r.body.buttons[0].id, label: 'Neu' }]);
    await send(base, 'PATCH', `/buttons/${r.body.buttons[0].id}`, { shape: 'rund' });
    r = await send(base, 'DELETE', `/shapes/${id}`);
    assert.deepEqual(r, { status: 200, body: { ok: true } });
    assert.equal((await send(base, 'DELETE', `/shapes/${id}`)).status, 404);
    for (let i = 0; i < 50 && events.length < 5; i++) await new Promise((res) => setTimeout(res, 20));
    ws.close();
    assert.ok(events.length >= 5 && events.every((e) => Array.isArray(e.ids)), JSON.stringify(events));
  });
  assert.deepEqual(JSON.parse(readFileSync(join(dataRoot, 'controls', 'shapes.json'), 'utf8')).shapes, []);
});

test('Canvas: Masken beim Speichern – Element in der Aussparung erlaubt, auf einer belegten Zelle nicht; Server = Oberfläche', async () => {
  const dataRoot = root(true);
  await withApp(dataRoot, async (base) => {
    const shape = (await send(base, 'POST', '/shapes', SKETCH)).body;
    assert.equal((await send(base, 'PATCH', '/buttons/gear', { shape: `custom:${shape.id}` })).status, 200);
    const house = { x: 4, y: 2, w: 14, h: 10 };
    let r = await putCanvas(base, DEV_A, { gear: house, lights: { x: 0, y: 8, w: 8, h: 6 } });
    assert.equal(r.status, 200, r.body.error);
    r = await putCanvas(base, DEV_A, { gear: house, lights: { x: 2, y: 8, w: 8, h: 6 } });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /Element "lights": überlappt "gear"/);
    // Reihenfolge egal: auch der Button mit eigener Form selbst wird mit seiner Maske geprüft
    r = await send(base, 'PUT', `/canvas?device=${DEV_A}`, { version: 2, items: { lights: { x: 0, y: 8, w: 8, h: 6 }, gear: house } });
    assert.equal(r.status, 200);
    // Gleiche Entscheidung wie canPlace der Oberfläche (dieselbe Maske aus shapeGeometry.js)
    const occ = occOf({ gear: geo(SKETCH) });
    for (let y = 0; y <= 12; y++) {
      for (let x = 0; x <= 16; x++) {
        const rect = { x, y, w: 8, h: 6 };
        const ui = L.canPlace(new Map([['gear', house]]), 'lights', rect, occ);
        const res = await putCanvas(base, DEV_B, { gear: house, lights: rect });
        assert.equal(res.status === 200, ui, `${x},${y}: Server ${res.status}, Oberfläche ${ui}`);
      }
    }
  });
});

/** Alle Paare einer gespeicherten Anordnung, die sich nach der Belegung eine Zelle teilen. */
const conflictsOf = (layout, shapes) => layoutConflicts({ ...layout, decor: layout.decor ?? {} }, occOf(shapes));

test('Neue Form eines Buttons: 409 mit Geräten und Elementen, bestätigt werden betroffene Elemente neu platziert', async () => {
  const dataRoot = root(true);
  await withApp(dataRoot, async (base, app) => {
    const shape = (await send(base, 'POST', '/shapes', SKETCH)).body;
    const ref = `custom:${shape.id}`;
    await send(base, 'PATCH', '/buttons/gear', { shape: ref });
    // A: Lichter in der Aussparung, Scan daneben; B: nichts in der Aussparung
    const a = { gear: { x: 4, y: 0, w: 14, h: 10 }, lights: { x: 0, y: 6, w: 8, h: 6 }, scan: { x: 20, y: 0, w: 8, h: 6 } };
    assert.equal((await send(base, 'PUT', `/canvas?device=${DEV_A}`, { version: 2, name: 'PC', items: a })).status, 200);
    const b = { gear: { x: 0, y: 0, w: 14, h: 10 }, lights: { x: 0, y: 12, w: 8, h: 6 } };
    assert.equal((await putCanvas(base, DEV_B, b)).status, 200);
    const before = await getCanvas(base, DEV_A);

    let r = await send(base, 'PATCH', '/buttons/gear', { shape: 'eckig' });
    assert.equal(r.status, 409);
    assert.match(r.body.error, /Die neue Form überdeckt in einer gespeicherten Anordnung andere Elemente \(„PC“: „Fahrwerk“ und „Lichter“\)/);
    assert.match(r.body.error, /Betroffene Elemente neu platzieren/);
    assert.equal(r.body.relocate, 'relocate=1');
    assert.deepEqual(r.body.conflicts.map((c) => [c.profile, c.device, c.pairs, c.moved]), [['live', DEV_A, [['gear', 'lights']], ['lights']]]);
    assert.deepEqual(r.body.conflicts[0].names, { gear: '„Fahrwerk“', lights: '„Lichter“' });
    assert.equal((await send(base, 'GET', '/buttons')).body.buttons.find((x) => x.id === 'gear').shape, ref, 'nichts geändert');
    assert.deepEqual(await getCanvas(base, DEV_A), before);

    const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
    const canvasEvents = [];
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      if (m.type === 'controls:canvas') canvasEvents.push(m.payload);
    });
    await new Promise((res) => ws.addEventListener('open', res));
    r = await send(base, 'PATCH', '/buttons/gear?relocate=1', { shape: 'eckig' });
    assert.equal(r.status, 200);
    assert.equal(r.body.shape, 'eckig');
    const after1 = await getCanvas(base, DEV_A);
    assert.deepEqual(after1.items.gear, before.items.gear, 'Button mit der neuen Form bleibt');
    assert.deepEqual(after1.items.scan, before.items.scan, 'Unbeteiligte bleiben');
    assert.deepEqual(after1.items.lights, { x: 20, y: 8, w: 8, h: 6 }, 'nächster freier Platz ab der alten Zeile, 1 Zelle Abstand');
    assert.deepEqual(conflictsOf(after1, {}), []);
    assert.deepEqual((await getCanvas(base, DEV_B)).items, b, 'Gerät ohne Konflikt unverändert');
    assert.equal(after1.name, 'PC');
    for (let i = 0; i < 50 && !canvasEvents.length; i++) await new Promise((res) => setTimeout(res, 20));
    ws.close();
    assert.deepEqual(canvasEvents, [{ profile: 'live', devices: [DEV_A] }]);
    // Ohne Konflikt: ?relocate=1 ändert nichts an den Anordnungen
    r = await send(base, 'PATCH', '/buttons/gear?relocate=1', { shape: ref });
    assert.equal(r.status, 200);
    assert.deepEqual((await getCanvas(base, DEV_A)).items, after1.items);
  });
});

test('Geänderte Form: prüft gespeicherte Anordnungen beider Profile, Neu-Platzieren in beiden', async () => {
  const dataRoot = root(true);
  let id;
  await withApp(dataRoot, async (base) => {
    id = (await send(base, 'POST', '/shapes', SKETCH)).body.id;
    await send(base, 'PATCH', '/buttons/gear', { shape: `custom:${id}` });
    assert.equal((await putCanvas(base, DEV_A, { gear: { x: 0, y: 0, w: 14, h: 10 }, lights: { x: 0, y: 6, w: 8, h: 6 } })).status, 400, 'Lichter 4 breit ragen in die Form');
    assert.equal((await putCanvas(base, DEV_A, { gear: { x: 4, y: 0, w: 14, h: 10 }, lights: { x: 0, y: 6, w: 8, h: 6 } })).status, 200);
  });
  mkdirSync(join(dataRoot, 'core'), { recursive: true });
  writeFileSync(join(dataRoot, 'core', 'settings.json'), JSON.stringify({ version: 2, activeProfile: 'ptu' }));
  await withApp(dataRoot, async (base) => {
    assert.equal((await send(base, 'GET', '/buttons')).body.profile, 'ptu');
    await send(base, 'PATCH', '/buttons/scan', { shape: `custom:${id}` });
    assert.equal((await putCanvas(base, DEV_B, { scan: { x: 4, y: 4, w: 28, h: 20 }, lights: { x: 0, y: 16, w: 12, h: 8 } })).status, 200);
    let r = await send(base, 'GET', '/shapes');
    assert.deepEqual(r.body.shapes[0].usedBy, [{ profile: 'live', id: 'gear', label: 'Fahrwerk' }, { profile: 'ptu', id: 'scan', label: 'Scan' }]);
    // Nur der Name: keine Prüfung der Anordnungen
    assert.equal((await send(base, 'PATCH', `/shapes/${id}`, { name: 'Haus neu' })).status, 200);
    // Aussparung schließen: beide Profile betroffen
    const full = { points: [{ x: 0, y: 2 }, { x: 6, y: 0 }, { x: 11, y: 1, bulge: 3 }, { x: 11, y: 10 }, { x: 0, y: 10 }] };
    r = await send(base, 'PATCH', `/shapes/${id}`, full);
    assert.equal(r.status, 409);
    assert.match(r.body.error, /Die geänderte Form überdeckt in 2 gespeicherten Anordnungen andere Elemente/);
    assert.match(r.body.error, /\(LIVE\).*\(PTU\)/);
    assert.deepEqual(r.body.conflicts.map((c) => [c.profile, c.device, c.moved]), [['live', DEV_A, ['lights']], ['ptu', DEV_B, ['lights']]]);
    r = await send(base, 'PATCH', `/shapes/${id}?relocate=1`, full);
    assert.equal(r.status, 200);
    const now = r.body;
    const ptu = await getCanvas(base, DEV_B);
    assert.deepEqual(ptu.items.scan, { x: 4, y: 4, w: 28, h: 20 });
    assert.deepEqual(conflictsOf(ptu, { scan: now }), []);
  });
  // LIVE-Datei ebenfalls neu platziert (und gültig nach der neuen Form)
  const live = JSON.parse(readFileSync(join(dataRoot, 'controls', 'layouts', `${DEV_A}-live.json`), 'utf8'));
  assert.deepEqual(live.items.gear, { x: 4, y: 0, w: 14, h: 10 });
  assert.notDeepEqual(live.items.lights, { x: 0, y: 6, w: 8, h: 6 });
  const shapeNow = JSON.parse(readFileSync(join(dataRoot, 'controls', 'shapes.json'), 'utf8')).shapes[0];
  assert.deepEqual(conflictsOf(live, { gear: shapeNow }), []);
});

test('relocateLayout: kein freier Platz -> unplaced statt Ausnahme, Element bleibt an seinem Platz', () => {
  const layout = { version: 2, cell: 12, name: '', updatedAt: null, items: { a: { x: 0, y: 0, w: 800, h: 800 }, b: { x: 0, y: 0, w: 8, h: 6 } }, decor: {}, hidden: [] };
  const r = relocateLayout(layout, () => null, new Set(['a']));
  assert.deepEqual(r.moved, []);
  assert.deepEqual(r.unplaced, ['b']);
  assert.deepEqual(r.layout.items.b, { x: 0, y: 0, w: 8, h: 6 });
});

test('Neue Form ohne freien Platz zum Neu-Platzieren: verständliche 409 ohne relocate (Beschriftung statt ID), nichts gespeichert', async () => {
  const dataRoot = root(true);
  await withApp(dataRoot, async (base) => {
    // Dünne Diagonale: große Buttons lassen sich ineinander verschachteln, als Rechteck passt dann keiner mehr hin
    const s = (await send(base, 'POST', '/shapes', { name: 'Diagonale', points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 32, y: 28 }, { x: 32, y: 32 }, { x: 28, y: 32 }, { x: 0, y: 4 }] })).body;
    const ref = `custom:${s.id}`;
    const ids = [];
    for (let i = 0; ids.length < 60; i++) {
      const r = await send(base, 'POST', '/buttons', { label: `Diagonale ${i}`, key: 'f1', shape: ref });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      ids.push(r.body.id);
    }
    const occ = (id, w, h) => (ids.includes(id) ? shapeMask(s, w, h) : null);
    const items = {};
    let n = 0;
    for (let y = 0; y + 120 <= 800 && n < ids.length; y += 60) {
      for (let x = 0; x + 160 <= 800 && n < ids.length; x += 80) {
        const rect = { x, y, w: 160, h: 120 };
        if (layoutConflicts({ items: { ...items, [ids[n]]: rect }, decor: {} }, occ).length === 0) items[ids[n++]] = rect;
      }
    }
    assert.equal(n, 60);
    assert.equal((await send(base, 'PUT', `/canvas?device=${DEV_A}`, { version: 2, name: 'PC', items })).status, 200);
    const file = join(dataRoot, 'controls', 'layouts', `${DEV_A}-live.json`);
    const before = readFileSync(file, 'utf8');
    for (const query of ['', '?relocate=1']) {
      const r = await send(base, 'PATCH', `/buttons/${ids[0]}${query}`, { shape: 'eckig' });
      assert.equal(r.status, 409, query);
      assert.equal(r.body.relocate, undefined, 'Neu-Platzieren wird nicht angeboten');
      assert.match(r.body.error, /Neu platzieren geht nicht: Auf der Fläche ist kein freier Platz für „Diagonale \d+“/);
      assert.match(r.body.error, /\(„PC“\)/);
      assert.doesNotMatch(r.body.error, /b-[a-z0-9]{6,}/, 'keine interne ID');
      assert.ok(r.body.conflicts[0].unplaced.length > 0);
    }
    const geo2 = { points: [{ x: 0, y: 0 }, { x: 32, y: 0 }, { x: 32, y: 32 }, { x: 0, y: 32 }] };
    for (const query of ['', '?relocate=1']) {
      const r = await send(base, 'PATCH', `/shapes/${s.id}${query}`, geo2);
      assert.equal(r.status, 409, query);
      assert.equal(r.body.relocate, undefined);
      assert.match(r.body.error, /Die geänderte Form überdeckt .* Neu platzieren geht nicht/);
    }
    assert.equal(readFileSync(file, 'utf8'), before, 'Anordnung unverändert');
    assert.equal((await send(base, 'GET', '/buttons')).body.buttons.find((x) => x.id === ids[0]).shape, ref);
  });
});

test('Experimentell aus: anlegen, ändern, löschen und eigene Form wählen -> 403; Darstellung und Belegung bleiben', async () => {
  const dataRoot = root(undefined); // Schalter über die Einstellungen
  const general = (base, enabled) =>
    fetch(base.replace('/api/controls', '/api/settings/general'), { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ experimental: { enabled } }) });
  await withApp(dataRoot, async (base) => {
    let r = await send(base, 'POST', '/shapes', SKETCH);
    assert.equal(r.status, 403, 'Standard aus');
    assert.match(r.body.error, /experimentelle Funktion.*Einstellungen → Allgemein/);
    assert.equal((await general(base, true)).status, 200);
    const shape = (await send(base, 'POST', '/shapes', SKETCH)).body;
    const other = (await send(base, 'POST', '/shapes', { name: 'Keil', points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 0, y: 3 }] })).body;
    await send(base, 'PATCH', '/buttons/gear', { shape: `custom:${shape.id}` });
    assert.equal((await putCanvas(base, DEV_A, { gear: { x: 4, y: 0, w: 14, h: 10 }, lights: { x: 0, y: 6, w: 8, h: 6 } })).status, 200);
    assert.equal((await general(base, false)).status, 200);

    for (const [method, path, body] of [
      ['POST', '/shapes', { ...SKETCH, name: 'Neu' }],
      ['PATCH', `/shapes/${shape.id}`, { name: 'Anders' }],
      ['PUT', `/shapes/${shape.id}`, SKETCH],
      ['DELETE', `/shapes/${other.id}`],
      ['PATCH', '/buttons/lights', { shape: `custom:${shape.id}` }],
      ['PATCH', '/buttons/gear', { shape: `custom:${other.id}` }],
      ['POST', '/buttons', { label: 'X', key: 'f6', shape: `custom:${shape.id}` }],
    ]) {
      r = await send(base, method, path, body);
      assert.equal(r.status, 403, `${method} ${path}`);
      assert.match(r.body.error, /experimentelle Funktion/);
    }
    // Lesen geht, Buttons behalten Form und Belegung
    r = await send(base, 'GET', '/shapes');
    assert.equal(r.body.experimental, false);
    assert.equal(r.body.shapes.length, 2);
    const buttons = (await send(base, 'GET', '/buttons')).body;
    assert.equal(buttons.buttons.find((x) => x.id === 'gear').shape, `custom:${shape.id}`);
    assert.deepEqual(buttons.customShapes.map((x) => x.id), [shape.id, other.id]);
    assert.equal((await putCanvas(base, DEV_A, { gear: { x: 4, y: 0, w: 14, h: 10 }, lights: { x: 0, y: 6, w: 8, h: 6 } })).status, 200, 'Aussparung weiter nutzbar');
    assert.deepEqual((await getCanvas(base, DEV_A)).items.lights, { x: 0, y: 6, w: 8, h: 6 });
    // Andere Felder ändern und dieselbe Form mitschicken: erlaubt
    assert.equal((await send(base, 'PATCH', '/buttons/gear', { label: 'Gear', shape: `custom:${shape.id}` })).status, 200);
    // Zurück zur Standardform: erlaubt (mit Konflikt-Rückfrage)
    r = await send(base, 'PATCH', '/buttons/gear', { shape: 'eckig' });
    assert.equal(r.status, 409);
    r = await send(base, 'PATCH', '/buttons/gear?relocate=1', { shape: 'eckig' });
    assert.equal(r.status, 200);
    assert.deepEqual(conflictsOf(await getCanvas(base, DEV_A), {}), []);
  });
});

test('Laden: überlappende Daten (alte Datei, Handarbeit, fehlende Form) werden aufgelöst, nie überlappend gezeigt', async () => {
  const dataRoot = root(true);
  let shape;
  await withApp(dataRoot, async (base) => {
    shape = (await send(base, 'POST', '/shapes', SKETCH)).body;
    await send(base, 'PATCH', '/buttons/gear', { shape: `custom:${shape.id}` });
    assert.equal((await putCanvas(base, DEV_A, { gear: { x: 4, y: 0, w: 14, h: 10 }, lights: { x: 0, y: 6, w: 8, h: 6 } })).status, 200);
  });
  // Von Hand: Scan liegt auf belegten Zellen der Form
  const file = join(dataRoot, 'controls', 'layouts', `${DEV_A}-live.json`);
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  raw.items.scan = { x: 8, y: 4, w: 8, h: 6 };
  writeFileSync(file, JSON.stringify(raw));
  await withApp(dataRoot, async (base) => {
    const got = await getCanvas(base, DEV_A);
    assert.deepEqual(Object.keys(got.items).sort(), ['gear', 'lights'], 'überlappender Eintrag fällt weg');
    // Die Oberfläche gibt ihm einen freien Platz
    const occ = occOf({ gear: geo(SKETCH) });
    const elements = ['gear', 'lights', 'scan'].map((id) => ({ id, kind: 'button' }));
    const { layout } = L.completeLayout(elements, raw.items, 80, {}, occ);
    assert.deepEqual(layout.get('lights'), { x: 0, y: 6, w: 8, h: 6 });
    assert.ok(layout.has('scan'));
    for (const [a, p] of layout) for (const [b, q] of layout) if (a < b) assert.equal(occupiedOverlap(p, occ(a, p.w, p.h), q, occ(b, q.w, q.h)), false);
  });
  // Formen-Datei weg (und keine Sicherung): Button belegt wieder sein Rechteck, Aussparung nicht mehr frei
  rmSync(join(dataRoot, 'controls', 'shapes.json'));
  rmSync(join(dataRoot, 'controls', 'shapes.json.bak'), { force: true });
  await withApp(dataRoot, async (base) => {
    const buttons = (await send(base, 'GET', '/buttons')).body;
    assert.equal(buttons.buttons.find((x) => x.id === 'gear').shape, `custom:${shape.id}`, 'Verweis bleibt');
    assert.deepEqual(buttons.customShapes, []);
    const got = await getCanvas(base, DEV_A);
    assert.deepEqual(Object.keys(got.items), ['gear'], 'Lichter überlappen jetzt das Rechteck und fallen weg');
  });
});
