// Formen-Editor: Eckpunkte auf ½ Formzelle (POINT_STEP, 12 px bei 1:1), Bögen und kurze
// Kanten, Beschriftungsfeld nach dem 24-px-Blockraster (kein Springen), Maske im Editor in 12-px-Zellen, Auswahl nach
// Abstand, Vorlagen im feinen Raster und REST (shapes.json bleibt Version 1).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../dist/core/app.js';
import * as E from '../dist/modules/controls/ui/shapeEditor.js';
import {
  AREA_EPS, BULGE_STEP, POINT_STEP, cellAreas, checkShapeGeometry, labelBox, polygonArea, scaledPolygon, shapeMask,
} from '../dist/modules/controls/ui/shapeGeometry.js';

const rng = (seed) => {
  let s = seed >>> 0;
  return () => ((s = (s * 1103515245 + 12345) >>> 0) / 2 ** 32);
};
const ri = (r, a, b) => a + Math.floor(r() * (b - a + 1));
const x2 = (p) => ({ ...p, x: 2 * p.x, y: 2 * p.y, w: 2 * p.w, h: 2 * p.h });
const geo = (raw) => {
  const r = checkShapeGeometry(raw);
  assert.equal(r.error, undefined, r.error);
  return r.shape;
};
/** Zufällige Form (Stern um die Mitte) mit Punkten auf dem Raster step. */
function randomShape(r, step) {
  for (;;) {
    const n = ri(r, 3, 8);
    const pts = [];
    for (let i = 0; i < n; i++) {
      const ang = (i / n) * 2 * Math.PI;
      const rad = 2 + r() * 6;
      pts.push({ x: Math.round((8 + Math.cos(ang) * rad) / step) * step, y: Math.round((8 + Math.sin(ang) * rad) / step) * step });
    }
    const s = checkShapeGeometry({ points: pts });
    if (s.shape) return s.shape;
  }
}

/** Regel bis 0.3.9 (Referenz, kopiert): größtes Rechteck aus vollen Zellen (gleich groß: längere kurze Seite, oben, links). */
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
          const a2 = r.w * r.h;
          const b2 = best ? best.w * best.h : -1;
          const better = !best || a2 > b2 || (a2 === b2 && (Math.min(r.w, r.h) > Math.min(best.w, best.h) || (Math.min(r.w, r.h) === Math.min(best.w, best.h) && (r.y < best.y || (r.y === best.y && r.x < best.x)))));
          if (better) best = r;
        }
      }
    }
  }
  return best ?? { x: 0, y: 0, w: W, h: H };
}

// ---- Prüfung ----

test('½-Punkte: angenommen, um ganze Zellen normalisiert, Rahmen ganzzahlig', () => {
  assert.equal(POINT_STEP, 0.5);
  // Keil mit ½-Punkten und Bogen 0,25
  const keil = geo({ points: [{ x: 0.5, y: 0 }, { x: 8, y: 0 }, { x: 7.5, y: 6, bulge: 0.25 }, { x: 0, y: 6 }] });
  assert.deepEqual([keil.w, keil.h], [8, 7]);
  // Links oben bei 2,5 / 1,5: verschoben wird um ganze Zellen (2 / 1), die halben bleiben
  const moved = geo({ points: [{ x: 2.5, y: 1.5 }, { x: 7, y: 1.5 }, { x: 7, y: 4.5 }, { x: 2.5, y: 4.5 }], label: { x: 4, y: 2, w: 2, h: 2 } });
  assert.deepEqual(moved.points, [{ x: 0.5, y: 0.5 }, { x: 5, y: 0.5 }, { x: 5, y: 3.5 }, { x: 0.5, y: 3.5 }]);
  assert.deepEqual([moved.w, moved.h], [5, 4], 'Rahmen aufgerundet auf ganze Zellen');
  assert.deepEqual(moved.label, { x: 2, y: 1, w: 2, h: 2 }, 'Beschriftungsfeld bleibt ganzzahlig');
  // Beschriftungsfeld muss ganzzahlig bleiben; Kästchen auf ¼
  assert.match(checkShapeGeometry({ points: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 4 }, { x: 0, y: 4 }], label: { x: 0.5, y: 0, w: 2, h: 2 } }).error, /ganze Zahlen/);
  // Alle Zufallsformen auf dem ½-Raster: Rahmen ganzzahlig, die Form liegt im Rahmen und berührt die Randzellen
  const r = rng(5);
  for (let i = 0; i < 200; i++) {
    const s = randomShape(r, 0.5);
    assert.ok(Number.isInteger(s.w) && Number.isInteger(s.h));
    assert.ok(s.points.every((p) => Number.isInteger(p.x * 2) && Number.isInteger(p.y * 2) && p.x >= 0 && p.y >= 0 && p.x <= s.w && p.y <= s.h));
    assert.ok(s.points.some((p) => p.x < 1) && s.points.some((p) => p.y < 1), 'linke/obere Randzelle berührt');
    assert.ok(s.points.some((p) => p.x > s.w - 1) && s.points.some((p) => p.y > s.h - 1), 'rechte/untere Randzelle berührt');
  }
});

test('Kante ½: Wölbung 0,25 (Halbkreis) ja, 0,5 nein; Einfügen auf der ½-Kante geht nicht', () => {
  assert.equal(BULGE_STEP, 0.25);
  const pts = (b) => [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }, { x: 0.5, y: 3, bulge: b }, { x: 0, y: 3 }];
  assert.ok(geo({ points: pts(0.25) }));
  assert.match(checkShapeGeometry({ points: pts(0.5) }).error, /höchstens ein Halbkreis \(Wölbung bis 0,25\)/);
  // Editor: höchstens 0,25 auf der ½-Kante, Umschalten Linie -> Bogen ergibt 0,25
  const st = { w: 6, h: 6, label: null, parts: null, points: [{ x: 1, y: 1 }, { x: 5, y: 1 }, { x: 5, y: 4 }, { x: 1.5, y: 4 }, { x: 1, y: 4 }] };
  assert.equal(E.maxBulge(st.points[3], st.points[4]), 0.25);
  assert.equal(E.toggleArc(st, 3).points[3].bulge, 0.25);
  assert.equal(E.setBulge(st, 3, 2).points[3].bulge, 0.25);
  // Mitte der ½-Kante rastet auf einen Endpunkt: nichts einfügen (Hinweis „Kante zu kurz zum Teilen“)
  assert.equal(E.insertPoint(st, 3, 1.25, 4), null);
  // Diagonale ½-Kante ebenso
  const diag = { ...st, points: [{ x: 1, y: 1 }, { x: 5, y: 1 }, { x: 5, y: 4 }, { x: 1.5, y: 4 }, { x: 1, y: 3.5 }] };
  assert.equal(E.insertPoint(diag, 3, 1.25, 3.75), null);
  // Eine Kante von 1 Zelle lässt sich teilen (Punkt auf der Mitte, ½-Raster)
  const r = E.insertPoint(st, 1, 5, 2.5);
  assert.deepEqual(r.state.points[2], { x: 5, y: 2.5 });
  assert.ok(E.evaluate(r.state).ok);
});

test('Bestehende ganzzahlige Formen: unverändert gültig, gleiche Normalisierung', () => {
  const house = { points: [{ x: 0, y: 2 }, { x: 6, y: 0 }, { x: 11, y: 1, bulge: 3 }, { x: 11, y: 10 }, { x: 4, y: 10 }, { x: 4, y: 6 }, { x: 0, y: 6 }] };
  const s = geo(house);
  assert.deepEqual(s.points, house.points);
  assert.deepEqual([s.w, s.h], [14, 10]);
  const r = rng(9);
  for (let i = 0; i < 100; i++) {
    const g = randomShape(r, 1);
    assert.ok(g.points.every((p) => Number.isInteger(p.x) && Number.isInteger(p.y)), 'ganzzahlig bleibt ganzzahlig');
    assert.deepEqual(geo({ points: g.points }), { w: g.w, h: g.h, points: g.points }, 'normalisierte Form ist ein Fixpunkt');
  }
});

// ---- Beschriftungsfeld (Blockraster, Option A) ----

/** Liegt der Punkt im Polygon (gerade/ungerade Regel)? */
function inPolygon(poly, px, py) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** Feld relativ zum Button (Anteile 0..1): bleibt gleich, wenn es nur mitgestreckt wird. */
const rel = (b, W, H) => [b.x / W, b.y / H, b.w / W, b.h / H].map((v) => Math.round(v * 1e9) / 1e9);

test('labelBox: gerade Größen = doppelte Regel bis 0.3.9 (auch ½-Formen), Kanten auf dem 24-px-Blockraster, nie außerhalb', () => {
  const r = rng(77);
  const shapes = [];
  for (let i = 0; i < 12; i++) shapes.push(randomShape(r, 1), randomShape(r, 0.5));
  let compared = 0;
  for (const s of shapes) {
    for (const [W, H] of [[4, 3], [7, 5], [8, 6], [11, 9]]) {
      assert.deepEqual(labelBox(s, 2 * W, 2 * H), x2(oldLabelBox(s, W, H)), `${W}×${H}`);
      compared++;
    }
  }
  assert.ok(compared >= 90);
  // Größe 16..40 in 12-px-Schritten (Breite und Höhe)
  for (const s of shapes.slice(0, 8)) {
    for (let W = 16; W <= 40; W++) {
      for (const H of [Math.round((W * 3) / 4), Math.round((W * 3) / 4) + 1]) {
        const lb = labelBox(s, W, H);
        const We = W - (W % 2);
        const He = H - (H % 2);
        if (We === W && He === H) {
          // Gerade: Kanten auf dem Blockraster, Feld nur aus vollen Zellen, jede Seite mindestens ein Block
          for (const v of [lb.x, lb.x + lb.w, lb.y, lb.y + lb.h]) assert.ok(Number.isInteger(v) && v % 2 === 0, `${W}×${H}: Kante ${v}`);
          if (lb.w === W && lb.h === H) continue; // kein voller Block: ganzes Rechteck
          const a = cellAreas(s, W, H);
          for (let y = lb.y; y < lb.y + lb.h; y++) for (let x = lb.x; x < lb.x + lb.w; x++) assert.ok(a[y * W + x] >= 1 - AREA_EPS, `${W}×${H}: Zelle ${x},${y}`);
        } else {
          // Ungerade: das Feld der nächstkleineren geraden Größe, mitgestreckt
          assert.deepEqual(rel(lb, W, H), rel(labelBox(s, We, He), We, He), `${W}×${H}`);
        }
        assert.ok(lb.w >= 2 && lb.h >= 2, `${W}×${H}: Feld mindestens 24 px (${lb.w}×${lb.h})`);
        if (lb.w === W && lb.h === H) continue;
        // Unabhängig nachgerechnet: Punkte im Feld (Raster 1/8 Zelle, ohne Rand) liegen im gestreckten Umriss
        const poly = scaledPolygon(s, W, H);
        for (let y = lb.y + 1 / 16; y < lb.y + lb.h; y += 1 / 8) {
          for (let x = lb.x + 1 / 16; x < lb.x + lb.w; x += 1 / 8) assert.ok(inPolygon(poly, x, y), `${W}×${H}: Punkt ${x},${y} außerhalb`);
        }
      }
    }
  }
});

test('labelBox beim Ändern der Größe in 12-px-Schritten: kein Pendeln, Wechsel nur an geraden Grenzen', () => {
  const shapes = [
    geo({ points: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 6 }, { x: 0, y: 6 }] }),
    geo({ points: [{ x: 0, y: 2 }, { x: 6, y: 0 }, { x: 11, y: 1, bulge: 3 }, { x: 11, y: 10 }, { x: 4, y: 10 }, { x: 4, y: 6 }, { x: 0, y: 6 }] }),
    geo({ points: [{ x: 0.5, y: 0 }, { x: 8, y: 0 }, { x: 7.5, y: 6 }, { x: 0, y: 6 }] }),
    geo({ points: [{ x: 0, y: 0 }, { x: 0.5, y: 0 }, { x: 4, y: 2.5 }, { x: 4, y: 3 }, { x: 3.5, y: 3 }, { x: 0, y: 0.5 }] }),
  ];
  for (const s of shapes) {
    for (const [W0, H0, dW, dH] of [[16, 12, 1, 0], [16, 12, 0, 1], [16, 12, 1, 1]]) {
      // Ungerade Stufe = mitgestreckte gerade Stufe davor: Das Feld kann nie A-B-A pendeln
      for (let i = 1; i <= 24; i += 2) {
        const W = W0 + i * dW;
        const H = H0 + i * dH;
        assert.deepEqual(rel(labelBox(s, W, H), W, H), rel(labelBox(s, W - dW, H - dH), W - dW, H - dH), `${s.w}×${s.h} bei ${W}×${H}`);
      }
    }
  }
  // Beispiel aus dem Bugtest (Haus, Höhe 20 -> 16 in 12-px-Schritten): Oberkante in px 48, 50.7, 48, 25.5, 24 statt
  // 48, 24, 48, 24, 24 (ungerade Höhe: Feld der Höhe darunter, mitgestreckt)
  const house = shapes[1];
  const tops = [20, 19, 18, 17, 16].map((H) => labelBox(house, 16, H).y * 12);
  assert.deepEqual(tops.map((v) => Math.round(v * 10) / 10), [48, 50.7, 48, 25.5, 24]);
});

// ---- Editor: Maske, Vorlagen, Auswahl ----

/** CSS-Ausdruck mit var(), calc(), min() und px auswerten (nur was shell.css hier benutzt). */
function cssValue(expr, vars) {
  let e = expr;
  for (let i = 0; i < 10 && e.includes('var('); i++) e = e.replace(/var\(--([\w-]+)(?:,\s*([^()]*))?\)/g, (_, n, fb) => String(vars[n] ?? fb));
  e = e.replace(/(\d)px/g, '$1').replace(/calc\(/g, '(').replace(/min\(/g, 'Math.min(');
  assert.match(e, /^(Math\.min|[\d\s.+\-*/(),e])+$/, `nicht auswertbar: ${e}`);
  return Function(`return ${e}`)();
}
/** Werte einer Kurzschreibweise (Trennung an Leerzeichen außerhalb von Klammern). */
function splitTop(v) {
  const out = [''];
  let depth = 0;
  for (const ch of v.trim()) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (/\s/.test(ch) && depth === 0) {
      if (out.at(-1)) out.push('');
    } else out[out.length - 1] += ch;
  }
  return out.filter(Boolean);
}

test('shell.css: Innenabstand im Beschriftungsfeld macht den Knopf nie größer als sein Element (Clip bleibt in der Maske)', () => {
  const css = readFileSync(new URL('../web/shell.css', import.meta.url), 'utf8');
  const sel = '.cv-item.is-custom > .key[data-shape="custom"] {';
  let i = css.indexOf(sel);
  while (i >= 0 && !css.slice(i, css.indexOf('}', i)).includes('padding:')) i = css.indexOf(sel, i + 1);
  assert.ok(i >= 0, 'Regel mit padding fehlt');
  const rule = css.slice(i + sel.length, css.indexOf('}', i));
  const decl = Object.fromEntries(rule.split(';').map((d) => d.trim()).filter(Boolean).map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]));
  const [top, right, bottom, left] = splitTop(decl.padding);
  const r = rng(5);
  const boxes = [];
  for (let n = 0; n < 400; n++) {
    const W = ri(r, 8, 60);
    const H = ri(r, 6, 40);
    // auch winzige und gebrochene Felder (eigenes Feld, gestreckt) und das ganze Rechteck
    const w = n % 7 === 0 ? W : Math.max(0.05, r() * Math.min(W, n % 3 ? 3 : W));
    const h = n % 7 === 0 ? H : Math.max(0.05, r() * Math.min(H, n % 3 ? 3 : H));
    boxes.push({ W, H, x: n % 7 === 0 ? 0 : r() * (W - w), y: n % 7 === 0 ? 0 : r() * (H - h), w, h });
  }
  boxes.push({ W: 13, H: 9, x: 12, y: 8, w: 1, h: 1 }); // Beispiel aus dem Bugtest (Feld 12 × 12 px)
  for (const b of boxes) {
    const vars = { cell: '12px', w: b.W, h: b.H, 'lb-x': b.x, 'lb-y': b.y, 'lb-w': b.w, 'lb-h': b.h };
    vars['lb-pad-x'] = cssValue(decl['--lb-pad-x'], vars);
    vars['lb-pad-y'] = cssValue(decl['--lb-pad-y'], vars);
    const [t, rt, bt, lt] = [top, right, bottom, left].map((v) => cssValue(v, vars));
    const at = `${b.W}×${b.H} Feld ${JSON.stringify(b)}`;
    assert.ok(lt + rt <= b.W * 12 + 1e-9 && t + bt <= b.H * 12 + 1e-9, `${at}: Knopf größer als das Element`);
    // Ab 16 px bleibt der Innenabstand 8 px, sonst die halbe Feldgröße (Inhalt dann 0 breit, nie negativ)
    assert.ok(Math.abs(lt - (b.x * 12 + Math.min(8, (b.w * 12) / 2))) < 1e-9, at);
    assert.ok(Math.abs(t - (b.y * 12 + Math.min(8, (b.h * 12) / 2))) < 1e-9, at);
  }
});

test('Editor-Maske: 12-px-Zellen bei 1:1 (2w × 2h), deckt den Umriss', () => {
  const r = rng(3);
  for (let i = 0; i < 40; i++) {
    const s = randomShape(r, 0.5);
    const st = E.stateFromShape(s);
    const e = E.evaluate(st);
    assert.ok(e.ok, e.error);
    assert.equal(e.mask.length, 4 * s.w * s.h);
    assert.deepEqual(e.mask, shapeMask(s, 2 * s.w, 2 * s.h));
    // Jede Zelle mit Fläche ist belegt; die Fläche der Form liegt ganz in belegten Zellen
    const a = cellAreas(s, 2 * s.w, 2 * s.h);
    let inMask = 0;
    for (let k = 0; k < a.length; k++) {
      if (a[k] > AREA_EPS) assert.equal(e.mask[k], 1);
      if (e.mask[k]) inMask += a[k];
    }
    const total = polygonArea(scaledPolygon(s, 2 * s.w, 2 * s.h));
    assert.ok(Math.abs(inMask - total) < 1e-6);
    // Feine Maske ist nie gröber als die alte 24-px-Maske (Teilmenge, nach Verdopplung)
    const coarse = shapeMask(s, s.w, s.h);
    for (let y = 0; y < 2 * s.h; y++) for (let x = 0; x < 2 * s.w; x++) if (e.mask[y * 2 * s.w + x]) assert.equal(coarse[(y >> 1) * s.w + (x >> 1)], 1);
  }
});

test('Vorlagen im ½-Raster: schräg, rund, abgerundet füllen den Rahmen sinnvoll', () => {
  const onGrid = (st) => st.points.every((p) => Number.isInteger(p.x / POINT_STEP) && Number.isInteger(p.y / POINT_STEP));
  for (let w = 2; w <= 32; w += 1) {
    for (const h of [2, 3, 5, 6, 7, 9, 16, 32]) {
      for (const t of E.TEMPLATES) {
        const st = E.templateState(t.id, w, h);
        assert.ok(onGrid(st), `${t.id} ${w}×${h}`);
        const e = E.evaluate(st);
        assert.ok(e.ok, `${t.id} ${w}×${h}: ${e.error}`);
        const b = E.outlineBounds(st);
        assert.ok(b.minX >= -1e-9 && b.minY >= -1e-9 && b.maxX <= w + 1e-9 && b.maxY <= h + 1e-9, `${t.id} ${w}×${h} ragt heraus`);
        assert.deepEqual([e.shape.w, e.shape.h], [w, h], `${t.id} ${w}×${h}: gespeicherter Rahmen = Vorlage`);
      }
    }
  }
  // Schräg: Versatz h/5 auf ½ (8 × 6: 1), kleine Rahmen ½
  assert.deepEqual(E.templateState('schraeg', 8, 6).points, [{ x: 1, y: 0 }, { x: 8, y: 0 }, { x: 7, y: 6 }, { x: 0, y: 6 }]);
  assert.equal(E.templateState('schraeg', 8, 3).points[0].x, 0.5);
  assert.equal(E.templateState('schraeg', 12, 8).points[0].x, 1.5);
  // Rund: Langloch bzw. Kreis berühren alle vier Rahmenseiten (auch bei ungerader Höhe)
  for (const [w, h] of [[8, 5], [5, 8], [7, 7], [9, 3], [12, 4]]) {
    const b = E.outlineBounds(E.templateState('rund', w, h));
    assert.ok(Math.abs(b.minX) < 1e-9 && Math.abs(b.minY) < 1e-9 && Math.abs(b.maxX - w) < 1e-9 && Math.abs(b.maxY - h) < 1e-9, `rund ${w}×${h}`);
  }
  assert.deepEqual(E.templateState('rund', 8, 5).points.map((p) => p.x), [2.5, 5.5, 5.5, 2.5]);
  // Abgerundet: Ecken ab 1 Zelle (½-Ecke trüge keinen Viertelkreis), dann in ½-Schritten
  assert.equal(E.templateState('abgerundet', 8, 6).points[0].x, 1);
  assert.equal(E.templateState('abgerundet', 3, 3).points[0].x, 1);
  assert.equal(E.templateState('abgerundet', 12, 9).points[0].x, 1.5);
});

test('Auswahl nach Abstand: nächster Griff im Radius, gleich weit: Punkt vor Kante vor Kästchen', () => {
  assert.deepEqual(E.PICK_RADIUS, { mouse: 14, touch: 24 });
  // Zwei Punkte ½ Zelle auseinander bei 19 px je ½ (Handy, 8 × 6 eingepasst): näher an B wählt B
  const A = { kind: 'pt', index: 0, x: 100, y: 100 };
  const B = { kind: 'pt', index: 1, x: 119, y: 100 };
  assert.equal(E.pickHandle([A, B], 112, 101, 24), B);
  assert.equal(E.pickHandle([A, B], 106, 101, 24), A);
  assert.equal(E.pickHandle([B, A], 106, 101, 24), A, 'Reihenfolge egal');
  assert.equal(E.pickHandle([A, B], 160, 100, 24), null, 'außerhalb: leere Fläche');
  assert.equal(E.pickHandle([A, B], 125, 100, 14), B);
  // Gleich weit (± 2 px): Punkt vor Kantengriff, auch wenn der Kantengriff 1 px näher liegt
  const M = { kind: 'mid', index: 0, x: 110, y: 100 };
  assert.equal(E.pickHandle([M, A], 105.5, 100, 24), A);
  assert.equal(E.pickHandle([M, A], 108, 100, 24), M, 'deutlich näher: Kantengriff');
  // Mitte einer ½-Kante zwischen zwei Punkten (19 px): nicht gewählter Kantengriff zählt um den halben Radius weiter,
  // Antippen neben einem Punkt wählt immer einen Punkt, genau auf der Mitte gleichauf -> Punkt
  const Mh = { kind: 'mid', index: 0, x: 109.5, y: 100, bias: 12 };
  for (let x = 96; x <= 123; x += 0.5) assert.equal(E.pickHandle([Mh, A, B], x, 100, 24).kind, 'pt', `${x}`);
  assert.equal(E.pickHandle([{ ...Mh, bias: 0 }, A, B], 109, 100, 24).kind, 'mid', 'gewählter Kantengriff: Abstand zählt');
  assert.equal(E.pickHandle([Mh], 109.5, 100, 24), Mh, 'bias begrenzt nicht den Radius');
  assert.equal(E.pickHandle([Mh], 109.5, 130, 24), null);
  // Kästchen: innen Abstand 0; ein nicht gewähltes zählt um bias weiter, ein Punkt darin bleibt greifbar
  const box = { kind: 'part', part: 'text', box: { x: 90, y: 90, w: 60, h: 30 }, bias: 12 };
  assert.equal(E.pickHandle([box, A], 104, 100, 24), A);
  assert.equal(E.pickHandle([box, A], 130, 110, 24), box);
  const chosen = { ...box, bias: 0 };
  assert.equal(E.pickHandle([chosen, A], 104, 100, 24), chosen, 'gewähltes Kästchen liegt obenauf');
  assert.equal(E.pickHandle([chosen, A], 101, 100, 24), A, 'direkt auf dem Punkt: Punkt');
});

test('Tastatur: Pfeil ½ Zelle, Umschalt+Pfeil 1 Zelle (Ansicht verdoppelt den Schritt)', () => {
  const s = E.templateState('rechteck', 8, 6);
  const act = E.editorKey({ key: 'ArrowRight' });
  const shift = E.editorKey({ key: 'ArrowRight', shiftKey: true });
  assert.deepEqual(act, { move: [1, 0] });
  assert.deepEqual(shift, { resize: [1, 0] });
  const p0 = { ...s, points: s.points.map((p, i) => (i === 0 ? { x: 1, y: 1 } : p)) };
  assert.deepEqual(E.nudgePoint(p0, 0, ...act.move).points[0], { x: 1.5, y: 1 });
  assert.deepEqual(E.nudgePoint(p0, 0, 2 * shift.resize[0], 2 * shift.resize[1]).points[0], { x: 2, y: 1 });
});

// ---- REST: shapes.json bleibt Version 1 ----

const roots = [];
after(() => roots.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

test('REST: Form mit ½-Punkten speichern, shapes.json Version 1, limits.pointStep, Button belegt feine Zellen', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-half-'));
  roots.push(dataRoot);
  writeFileSync(join(dataRoot, 'local.json'), JSON.stringify({ experimental: { enabled: true } }));
  const app = await startApp({
    overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock', enabled: true, buttons: [{ id: 'gear', label: 'Fahrwerk', key: 'n' }] } } },
    dataRoot,
    localConfigPath: join(dataRoot, 'local.json'),
  });
  const base = `http://127.0.0.1:${app.port}/api/controls`;
  const send = async (method, path, body) => {
    const res = await fetch(`${base}${path}`, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  };
  try {
    const keil = { name: 'Keil', points: [{ x: 0.5, y: 0 }, { x: 8, y: 0 }, { x: 7.5, y: 6 }, { x: 0, y: 6 }] };
    let r = await send('POST', '/shapes', keil);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.points, keil.points);
    const id = r.body.id;
    r = await send('POST', '/shapes', { name: 'Fein', points: [{ x: 0.25, y: 0 }, { x: 8, y: 0 }, { x: 0, y: 6 }] });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /Vielfache von 0,5/);
    r = await send('GET', '/shapes');
    assert.equal(r.body.limits.pointStep, 0.5);
    const file = JSON.parse(readFileSync(join(dataRoot, 'controls', 'shapes.json'), 'utf8'));
    assert.equal(file.version, 1);
    assert.deepEqual(file.shapes.find((x) => x.id === id).points, keil.points);
    // Schräge Kante (Keil): jede angeschnittene 12-px-Zelle bleibt belegt
    assert.equal(shapeMask(geo(keil), 16, 12).reduce((a, v) => a + v, 0), 16 * 12);
    // Stufen von ½ Zelle an zwei Ecken: genau diese zwei 12-px-Zellen werden frei
    const stufe = { name: 'Stufe', points: [{ x: 0.5, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 5.5 }, { x: 7.5, y: 5.5 }, { x: 7.5, y: 6 }, { x: 0, y: 6 }, { x: 0, y: 0.5 }, { x: 0.5, y: 0.5 }] };
    r = await send('POST', '/shapes', stufe);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    r = await send('PATCH', '/buttons/gear', { shape: `custom:${r.body.id}` });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const mask = shapeMask(geo(stufe), 16, 12);
    assert.equal(mask[0], 0, 'Ecke links oben frei (½ Formzelle = 1 Zelle)');
    assert.equal(mask[11 * 16 + 15], 0, 'Ecke rechts unten frei');
    assert.equal(mask.reduce((a, v) => a + v, 0), 16 * 12 - 2);
  } finally {
    await app.stop();
  }
});
