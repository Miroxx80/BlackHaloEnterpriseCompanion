// Formen-Editor (experimentell, controls.shapeEditor): reine Hilfsfunktionen der Oberfläche (shapeEditor.js).
// Vorlagen, Punkte verschieben/einfügen/löschen, Bögen, Rahmen, Prüfung wie der Server, Rückgängig/Wiederholen,
// Tastenbelegung, Umriss belegter Zellen und Namen für Kopien.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../dist/modules/controls/ui/shapeEditor.js';
import { BULGE_STEP, FRAME_MAX, PART_KEYS, PART_MIN, PART_STEP, POINTS_MAX, POINTS_MIN, SHAPE_NAME_MAX, checkShapeGeometry, shapeMask } from '../dist/modules/controls/ui/shapeGeometry.js';

// Skizze „Haus“ wie in controls-shapes.test.mjs: Dach, Bogen rechts, Aussparung unten links (14 × 10)
const SKETCH = {
  w: 14, h: 10, label: null,
  points: [{ x: 0, y: 2 }, { x: 6, y: 0 }, { x: 11, y: 1, bulge: 3 }, { x: 11, y: 10 }, { x: 4, y: 10 }, { x: 4, y: 6 }, { x: 0, y: 6 }],
};
const rect = (w, h) => E.templateState('rechteck', w, h);
/** Rechteck 8 × 6 mit Platz im Rahmen: 4 Zellen über der Oberkante, 2 links neben der linken Kante (für Bögen nach außen). */
const roomy = () => ({ w: 10, h: 10, label: null, points: [{ x: 2, y: 4 }, { x: 10, y: 4 }, { x: 10, y: 10 }, { x: 2, y: 10 }] });
const count = (mask) => mask.reduce((s, v) => s + v, 0);

test('Vorlagen: alle gültig, füllen den Rahmen, Rahmen begrenzt', () => {
  for (const [w, h] of [[8, 6], [2, 2], [3, 3], [5, 5], [7, 7], [12, 4], [4, 12], [32, 32]]) {
    for (const t of E.TEMPLATES) {
      const s = E.templateState(t.id, w, h);
      assert.equal(s.w, w);
      assert.equal(s.h, h);
      const e = E.evaluate(s);
      assert.ok(e.ok, `${t.id} ${w}×${h}: ${e.error}`);
      const b = E.outlineBounds(s);
      assert.ok(b.minX >= -1e-9 && b.minY >= -1e-9 && b.maxX <= w + 1e-9 && b.maxY <= h + 1e-9, `${t.id} ${w}×${h} ragt heraus`);
    }
  }
  assert.deepEqual(E.templateState('rechteck').points, [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 6 }, { x: 0, y: 6 }]);
  assert.equal(E.templateState('rechteck', 1, 99).w, 2);
  assert.equal(E.templateState('rechteck', 1, 99).h, FRAME_MAX);
  // Zu klein für die Schräge: Rechteck
  assert.equal(E.templateState('schraeg', 2, 2).points.length, 4);
  assert.ok(E.templateState('schraeg', 2, 2).points.every((p, i) => p.x === rect(2, 2).points[i].x));
  // Rund im breiten Rahmen: Langloch mit zwei Halbkreisen
  const stadium = E.templateState('rund', 12, 4);
  assert.equal(stadium.points.filter((p) => p.bulge === 2).length, 2);
});

test('Punkt verschieben: rastet auf ½ Zelle ein, bleibt im Rahmen, unverändert = dasselbe Objekt, Wölbung begrenzt', () => {
  const s = rect(8, 6);
  const m = E.movePoint(s, 1, 6.4, -3);
  assert.deepEqual(m.points[1], { x: 6.5, y: 0 });
  assert.deepEqual(E.movePoint(s, 1, 6.2, 0.74).points[1], { x: 6, y: 0.5 });
  assert.equal(s.points[1].x, 8, 'Original unverändert');
  assert.equal(E.movePoint(s, 1, 8.2, 0.24), s);
  assert.equal(E.movePoint(s, 9, 1, 1), s);
  assert.deepEqual(E.nudgePoint(s, 0, 1, 1).points[0], { x: 0.5, y: 0.5 }, 'Pfeil: ½ Zelle');
  assert.deepEqual(E.nudgePoint(s, 0, 2, 0).points[0], { x: 1, y: 0 }, 'Umschalt+Pfeil: 2 Schritte = 1 Zelle');
  assert.deepEqual(E.nudgePoint(s, 0, -1, 0).points[0], { x: 0, y: 0 }, 'am Rand geklemmt');
  assert.equal(E.nudgePoint(s, 0, -1, 0), s, 'am Rand: dasselbe Objekt');
  assert.equal(Object.is(E.movePoint(s, 1, 7.9, -0.1).points[1].y, -0), false, 'kein -0');
  assert.equal(E.snapPoint(0.74), 0.5);
  assert.equal(E.snapPoint(0.76), 1);
  assert.ok(!Object.is(E.snapPoint(-0.2), -0));
  // Halbkreis auf Kante 0 (Sehne 8, Wölbung 4); Punkt 1 näher -> Wölbung auf neue Hälfte der Sehne begrenzt
  const arc = E.setBulge(roomy(), 0, 4);
  assert.equal(arc.points[0].bulge, 4);
  const moved = E.movePoint(arc, 1, 4, 4);
  assert.equal(moved.points[0].bulge, 1);
  // Sehne < 2 Rasterschritte: Bogen fällt weg
  assert.equal(E.movePoint(E.setBulge(roomy(), 0, 1), 1, 2, 4).points[0].bulge, undefined);
  // Punkt so verschoben, dass der Bogen über den Rahmen ragen würde: Wölbung auf den Rahmen begrenzt
  const nearTop = E.movePoint(arc, 0, 2, 2);
  assert.equal(nearTop.points[0].bulge, E.bulgeLimit(nearTop, 0, 99).bulge);
  assert.ok(E.outlineBounds(nearTop).minY >= -1e-9, 'Bogen bleibt im Rahmen');
});

test('Punkt einfügen und löschen', () => {
  const s = E.setBulge(roomy(), 0, 2);
  assert.equal(s.points[0].bulge, 2);
  const r = E.insertPoint(s, 0, 6.2, 4.2);
  assert.equal(r.index, 1);
  assert.deepEqual(r.state.points[1], { x: 6, y: 4 });
  assert.deepEqual(E.insertPoint(s, 0, 6.3, 4.2).state.points[1], { x: 6.5, y: 4 }, '½-Raster');
  assert.equal(r.state.points[0].bulge, undefined, 'Bogen wird beim Einfügen gerade');
  assert.equal(r.state.points.length, 5);
  assert.equal(E.insertPoint(s, 0, 2, 4), null, 'auf einem Endpunkt');
  assert.equal(E.insertPoint(s, 7, 1, 1), null);
  let full = rect(8, 6);
  while (full.points.length < POINTS_MAX) full = { ...full, points: [...full.points, { x: 0, y: 6 }] };
  assert.equal(E.insertPoint(full, 0, 4, 0), null, 'Höchstzahl');

  const d = E.deletePoint(E.setBulge(r.state, 0, 1), 1);
  assert.equal(d.points.length, 4);
  assert.equal(d.points[0].bulge, undefined, 'Kante davor wird gerade');
  // Löschen von Punkt 0: die letzte Kante wird gerade
  const s2 = E.setBulge(roomy(), 3, 1);
  assert.equal(s2.points[3].bulge, 1);
  assert.equal(E.deletePoint(s2, 0).points[2].bulge, undefined);
  const tri = { w: 4, h: 4, label: null, points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 0, y: 4 }] };
  assert.equal(tri.points.length, POINTS_MIN);
  assert.equal(E.deletePoint(tri, 0), null, 'Mindestzahl');
});

test('Bögen: setzen, umschalten, ziehen, Griff am Scheitel nach außen', () => {
  const s = rect(8, 6);
  const room = roomy();
  assert.equal(E.setBulge(room, 0, 2.1).points[0].bulge, 2);
  assert.equal(E.setBulge(room, 0, 99).points[0].bulge, 4, 'höchstens Halbkreis');
  assert.equal(E.setBulge(room, 0, 0), room);
  const t = E.toggleArc(room, 0);
  assert.equal(t.points[0].bulge, 2, 'Viertel der Sehne');
  assert.equal(t.w, 10, 'passt in den Rahmen');
  assert.equal(E.toggleArc(t, 0).points[0].bulge, undefined);
  assert.equal(E.snapBulge(0.3), 0.25);
  assert.equal(Object.is(E.snapBulge(-0.1), -0), false);
  assert.equal(E.maxBulge({ x: 0, y: 0 }, { x: 3, y: 0 }), 1.5);

  // Oberkante (y = 0): außen ist oben (negatives y)
  const f = E.edgeFrame(s, 0);
  assert.equal(f.mx, 4);
  assert.equal(f.my, 0);
  assert.equal(f.ny, -1);
  assert.deepEqual(E.edgeHandle(E.setBulge(room, 0, 2), 0), { x: 6, y: 2 });
  // Gleiche Richtung bei umgekehrtem Umlaufsinn
  const rev = { ...s, points: [...s.points].reverse() };
  assert.equal(E.edgeFrame(rev, 2).ny, -1);
  assert.equal(E.bulgeAt(s, 0, 4, -1.6), 1.5);
  assert.equal(E.bulgeAt(s, 0, 4, 1), -1);
  assert.equal(E.bulgeAt(s, 0, 4, -0.05), BULGE_STEP, 'ein Bogen bleibt ein Bogen');
  assert.equal(E.bulgeAt(s, 0, 4, -50), 4);
});

test('Bögen bleiben im Rahmen: Ziehen und Pfeiltasten begrenzt, Umschalten an der Rahmenkante vergrößert den Rahmen', () => {
  const inFrame = (st) => {
    const b = E.outlineBounds(st);
    return b.minX >= -1e-9 && b.minY >= -1e-9 && b.maxX <= st.w + 1e-9 && b.maxY <= st.h + 1e-9;
  };
  // Haus 11 × 10: rechte Kante liegt am Rahmen
  const house = { w: 11, h: 10, label: null, points: [{ x: 0, y: 2 }, { x: 6, y: 0 }, { x: 11, y: 2 }, { x: 11, y: 10 }, { x: 3, y: 10 }, { x: 3, y: 6 }, { x: 0, y: 6 }] };
  const t = E.toggleArc(house, 2);
  assert.equal(t.points[2].bulge, 2, 'Viertel der Sehne nach außen');
  assert.equal(t.w, 13, 'Rahmen wächst um den Bogen');
  assert.equal(t.h, 10);
  assert.ok(inFrame(t));
  // Weiter nach außen ziehen: höchstens bis an den Rahmen, der angezeigte Rahmen bleibt der gespeicherte
  const pulled = E.setBulge(t, 2, E.bulgeAt(t, 2, 40, 6));
  assert.equal(pulled, t, 'nichts mehr frei: unverändert');
  assert.equal(E.bulgeLimit(t, 2, 4).atFrame, true);
  assert.equal(E.evaluate(t).shape.w, t.w);
  // Mehr Rahmen -> mehr Wölbung, immer im Rahmen
  const wide = E.setFrame(t, 16, 10);
  const more = E.setBulge(wide, 2, 4);
  assert.equal(more.points[2].bulge, 4);
  assert.ok(inFrame(more));
  // Kante links oben am Rahmen: der Entwurf rückt nach rechts/unten
  const r = rect(8, 6);
  const top = E.toggleArc(r, 0);
  assert.equal(top.points[0].bulge, 2);
  assert.deepEqual([top.w, top.h, top.points[0].y], [8, 8, 2]);
  assert.ok(inFrame(top));
  // Größter Rahmen: kein Platz nach außen -> nach innen gewölbt
  const big = rect(FRAME_MAX, FRAME_MAX);
  const inward = E.toggleArc(big, 0);
  assert.ok(inward.points[0].bulge < 0);
  assert.equal(inward.w, FRAME_MAX);
  assert.ok(inFrame(inward));
  // Ein Bogen wird beim Ziehen nie zur Linie, weil der Rahmen begrenzt
  assert.equal(E.setBulge(top, 0, 3).points[0].bulge, 2);
  // Viele zufällige Züge: nie außerhalb des Rahmens
  let st = E.templateState('rund', 9, 7);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let k = 0; k < 400; k++) {
    const i = Math.floor(rnd() * st.points.length);
    st = rnd() < 0.5 ? E.setBulge(st, i, (rnd() - 0.3) * 12) : E.movePoint(st, i, rnd() * st.w, rnd() * st.h);
    assert.ok(inFrame(st), `Schritt ${k}`);
  }
});

test('Rahmen: setzen, nie kleiner als der Entwurf, Einpassen wie der Server', () => {
  const s = E.movePoint(rect(8, 6), 2, 5, 4);
  assert.deepEqual(E.minFrame(s), { w: 8, h: 6 });
  const inner = { w: 10, h: 10, label: null, points: [{ x: 2, y: 1 }, { x: 7, y: 1 }, { x: 7, y: 5 }, { x: 2, y: 5 }] };
  assert.deepEqual(E.minFrame(inner), { w: 7, h: 5 });
  const small = E.setFrame(inner, 3, 3);
  assert.equal(small.w, 7);
  assert.equal(small.h, 5);
  assert.equal(E.setFrame(inner, 10, 10), inner);
  assert.equal(E.setFrame(inner, 99, 12).w, FRAME_MAX);
  const fit = E.fitFrame(inner);
  assert.deepEqual(fit.points[0], { x: 0, y: 0 });
  assert.equal(fit.w, 5);
  assert.equal(fit.h, 4);
  assert.equal(E.fitFrame(fit), fit);
  // Bogen ragt über die Punkte hinaus: der Rahmen schließt ihn ein
  const arc = E.setBulge({ ...rect(8, 6), w: 8, h: 8 }, 2, 2);
  assert.equal(E.minFrame(arc).h, 8);
  // Gleich wie die normalisierte Form des Servers
  const e = E.evaluate(inner);
  assert.equal(e.shape.w, fit.w);
  assert.equal(e.shape.h, fit.h);
  assert.deepEqual(e.offset, { x: 2, y: 1 });
});

test('Prüfen: Skizze gültig wie checkShapeGeometry, Fehler auf Deutsch', () => {
  const e = E.evaluate(SKETCH);
  assert.ok(e.ok);
  const server = checkShapeGeometry({ points: SKETCH.points, label: null });
  assert.deepEqual(e.shape, server.shape);
  // Maske eines Buttons bei 1:1: 12-px-Zellen der Fläche, 2 je Formzelle
  assert.equal(E.MASK_SCALE, 2);
  assert.deepEqual(e.mask, shapeMask(server.shape, 2 * server.shape.w, 2 * server.shape.h));
  // Aussparung unten links frei, Dach belegt
  const w = 2 * e.shape.w;
  assert.equal(e.mask[19 * w + 0], 0);
  assert.equal(e.mask[9 * w + 11], 1);
  assert.ok(e.label.w >= 1 && e.label.h >= 1);
  // Sich kreuzende Kanten
  const bad = { w: 8, h: 6, label: null, points: [{ x: 0, y: 0 }, { x: 8, y: 6 }, { x: 8, y: 0 }, { x: 0, y: 6 }] };
  const r = E.evaluate(bad);
  assert.equal(r.ok, false);
  assert.match(r.error, /[a-zäöü]/);
  assert.equal(E.autoLabel(bad), null);
  assert.deepEqual(E.autoLabel(rect(8, 6)), E.evaluate(rect(8, 6)).label);
});

test('Beschriftungsfeld: im Rahmen, ganze Zellen, null = automatisch', () => {
  const s = rect(8, 6);
  const l = E.setLabel(s, { x: 7.2, y: -1, w: 3, h: 0.2 });
  assert.deepEqual(l.label, { x: 5, y: 0, w: 3, h: 1 });
  assert.equal(E.setLabel(l, { x: 5, y: 0, w: 3, h: 1 }), l);
  assert.equal(E.setLabel(l, null).label, null);
  assert.equal(E.setLabel(s, null), s);
  const p = E.toPayload(l, 'Haus');
  assert.deepEqual(p, { name: 'Haus', points: s.points, label: { x: 5, y: 0, w: 3, h: 1 }, parts: null });
  assert.equal(E.toPayload(s, 'X').label, null, 'null entfernt ein eigenes Feld (PUT)');
  assert.ok(E.evaluate(l).ok);
});

test('Entwurf aus gespeicherter Form, Vergleich', () => {
  const shape = E.evaluate(SKETCH).shape;
  const s = E.stateFromShape(shape);
  assert.equal(s.w, shape.w);
  assert.ok(E.sameState(s, E.stateFromShape(shape)));
  assert.equal(E.sameState(s, E.nudgePoint(s, 0, 1, 0)), false);
  s.points[0].x = 99;
  assert.notEqual(shape.points[0].x, 99, 'Kopie, nicht dieselben Punkte');
});

test('Rückgängig / Wiederholen', () => {
  const a = rect(8, 6);
  const b = E.nudgePoint(a, 0, 1, 0);
  const c = E.nudgePoint(b, 0, 1, 0);
  let h = E.createHistory(a);
  h = E.historyPush(h, b);
  h = E.historyPush(h, c);
  assert.equal(E.historyPush(h, E.stateFromShape(c)), h, 'gleicher Stand: kein Schritt');
  h = E.historyUndo(h);
  assert.equal(h.present, b);
  h = E.historyUndo(h);
  assert.equal(h.present, a);
  assert.equal(E.historyUndo(h), h);
  h = E.historyRedo(h);
  assert.equal(h.present, b);
  h = E.historyPush(h, E.nudgePoint(b, 1, -1, 0));
  assert.equal(h.future.length, 0, 'neuer Schritt verwirft Wiederholen');
  assert.equal(E.historyRedo(h), h);
  let lim = E.createHistory(a);
  for (let i = 1; i <= 5; i++) lim = E.historyPush(lim, E.setFrame(a, 8 + i, 6), 3);
  assert.equal(lim.past.length, 3);
});

test('Tasten: Strg+Z/Y/Umschalt+Z, Entf, Pfeile, sonst nichts', () => {
  assert.equal(E.editorKey({ key: 'z', ctrlKey: true }), 'undo');
  assert.equal(E.editorKey({ key: 'Z', ctrlKey: true, shiftKey: true }), 'redo');
  assert.equal(E.editorKey({ key: 'y', ctrlKey: true }), 'redo');
  assert.equal(E.editorKey({ key: 'z', metaKey: true }), 'undo');
  assert.equal(E.editorKey({ key: 'z', ctrlKey: true, altKey: true }), null);
  assert.equal(E.editorKey({ key: 'a', ctrlKey: true }), null);
  assert.equal(E.editorKey({ key: 'Delete' }), 'delete');
  assert.equal(E.editorKey({ key: 'Backspace' }), 'delete');
  assert.deepEqual(E.editorKey({ key: 'ArrowLeft' }), { move: [-1, 0] });
  assert.deepEqual(E.editorKey({ key: 'ArrowDown' }), { move: [0, 1] });
  assert.deepEqual(E.editorKey({ key: 'ArrowLeft', shiftKey: true }), { resize: [-1, 0] }, 'Umschalt+Pfeil: Größe (Kästchen)');
  assert.deepEqual(E.editorKey({ key: 'ArrowDown', shiftKey: true }), { resize: [0, 1] });
  assert.equal(E.editorKey({ key: 'ArrowUp', altKey: true }), null);
  assert.equal(E.editorKey({ key: 'n' }), null, 'Spieltasten bleiben beim Editor');
  assert.equal(E.editorKey({ key: 'Escape' }), null);
});

test('Umriss belegter Zellen', () => {
  assert.equal(E.maskOutline(new Array(48).fill(1), 8, 6), 'M0 0H8M0 6H8M0 0V6M8 0V6');
  assert.equal(E.maskOutline(new Array(4).fill(0), 2, 2), '');
  // L-Form 2 × 2 ohne Zelle rechts unten
  assert.equal(E.maskOutline([1, 1, 1, 0], 2, 2), 'M0 0H2M1 1H2M0 2H1M0 0V2M1 1V2M2 0V1');
  const e = E.evaluate(SKETCH);
  const path = E.maskOutline(e.mask, 2 * e.shape.w, 2 * e.shape.h);
  assert.match(path, /^M/);
  assert.ok(count(e.mask) > 0);
});

test('Name für Kopien', () => {
  assert.equal(E.copyName('Haus', ['Haus']), 'Haus (Kopie)');
  assert.equal(E.copyName('Haus', ['Haus', 'haus (kopie)']), 'Haus (Kopie 2)');
  assert.equal(E.copyName('Haus', ['Haus', 'Haus (Kopie)', 'Haus (Kopie 2)']), 'Haus (Kopie 3)');
  const long = 'x'.repeat(SHAPE_NAME_MAX);
  const n = E.copyName(long, [long]);
  assert.equal([...n].length, SHAPE_NAME_MAX);
  assert.ok(n.endsWith(' (Kopie)'));
});

// ---- Freie Platzierung (Modus „Frei“, Controls 0.8.0) ----

// Stern 8 × 6 mit eingezogenen Kanten (Beispiel aus docs/ENTWICKLUNG.md, Freie Platzierung)
const STAR = {
  w: 8, h: 6, label: null, parts: null,
  points: [{ x: 0, y: 0 }, { x: 4, y: 1 }, { x: 8, y: 0 }, { x: 7, y: 3 }, { x: 8, y: 6 }, { x: 4, y: 5 }, { x: 0, y: 6 }, { x: 1, y: 3 }],
};
const box = (b) => (b ? { x: b.x, y: b.y, w: b.w, h: b.h } : null);
const onGrid = (st) => PART_KEYS.every((k) => !st.parts[k] || ['x', 'y', 'w', 'h'].every((f) => Number.isInteger(st.parts[k][f] / PART_STEP)));
const inFrame = (st) => PART_KEYS.every((k) => {
  const p = st.parts[k];
  return !p || (p.x >= 0 && p.y >= 0 && p.x + p.w <= st.w && p.y + p.h <= st.h && p.w >= PART_MIN[k].w && p.h >= PART_MIN[k].h);
});

test('autoParts: Startanordnung wie die automatische (Rechteck, Stern, flach, winzig)', () => {
  assert.deepEqual(E.autoParts(rect(8, 6)), {
    icon: { x: 0.25, y: 0.25, w: 1.25, h: 1.25, size: 'auto' },
    text: { x: 0.25, y: 4, w: 7.5, h: 1.75, size: 'auto', align: 'left', lines: 2 },
    key: { x: 5.75, y: 0.25, w: 2, h: 1.25 },
  });
  assert.deepEqual(E.evaluate(STAR).label, { x: 1, y: 1, w: 6, h: 4 });
  assert.deepEqual(E.autoParts(STAR), {
    icon: { x: 1.25, y: 1.25, w: 1.25, h: 1.25, size: 'auto' },
    text: { x: 1.25, y: 3, w: 5.5, h: 1.75, size: 'auto', align: 'left', lines: 2 },
    key: null,
  });
  // Fall 2, flach: Feld 6 × 2 (eigenes Feld) -> Symbol links mittig, Text rechts daneben, keine Taste
  const flat = E.autoParts({ ...rect(10, 10), label: { x: 1, y: 1, w: 6, h: 2 } });
  assert.deepEqual(flat, {
    icon: { x: 1.25, y: 1.25, w: 1.25, h: 1.25, size: 'auto' },
    text: { x: 2.75, y: 1.25, w: 4, h: 1.5, size: 'auto', align: 'left', lines: 2 },
    key: null,
  });
  // Fall 3, winzig: Feld 1 × 1 -> Text füllt das Feld, Symbol 0,5 × 0,5 oben links (Überdeckung gewollt sichtbar)
  const tiny = { ...rect(10, 10), label: { x: 1, y: 1, w: 1, h: 1 } };
  const tp = E.autoParts(tiny);
  assert.deepEqual(box(tp.icon), { x: 1, y: 1, w: 0.5, h: 0.5 });
  assert.deepEqual(box(tp.text), { x: 1, y: 1, w: 1, h: 1 });
  assert.equal(tp.key, null);
  assert.deepEqual(E.evaluate(E.setMode(tiny, 'free')).warnings, ['Symbol und Text überdecken sich.']);
  // Alle Vorlagen und Rahmen: auf dem Raster, im Rahmen, gültig
  for (const [w, h] of [[2, 2], [3, 3], [4, 3], [6, 6], [12, 9], [32, 32]]) {
    for (const t of E.TEMPLATES) {
      const st = E.setMode(E.templateState(t.id, w, h), 'free');
      assert.ok(onGrid(st) && inFrame(st), `${t.id} ${w}×${h}`);
      assert.ok(E.evaluate(st).ok, `${t.id} ${w}×${h}: ${E.evaluate(st).error}`);
    }
  }
});

test('setMode: Automatisch, Eigenes, Frei; nie label und parts zugleich', () => {
  const free = E.setMode(STAR, 'free');
  assert.equal(free.label, null);
  assert.deepEqual(free.parts, E.autoParts(STAR));
  assert.equal(E.setMode(free, 'free'), free, 'Frei -> Frei: dasselbe Objekt');
  assert.equal(E.modeOf(free), 'free');
  const own = E.setMode(free, 'own');
  assert.equal(own.parts, null);
  assert.deepEqual(own.label, { x: 1, y: 1, w: 6, h: 4 });
  assert.equal(E.modeOf(own), 'own');
  assert.equal(E.setMode(own, 'own'), own);
  // Eigenes -> Frei startet aus dem eigenen Feld
  const own2 = E.setLabel(rect(10, 10), { x: 1, y: 1, w: 6, h: 2 });
  const fromOwn = E.setMode(own2, 'free');
  assert.equal(fromOwn.label, null);
  assert.deepEqual(box(fromOwn.parts.icon), { x: 1.25, y: 1.25, w: 1.25, h: 1.25 });
  const auto = E.setMode(fromOwn, 'auto');
  assert.equal(auto.label, null);
  assert.equal(auto.parts, null);
  assert.equal(E.setMode(auto, 'auto'), auto);
  assert.equal(E.modeOf(auto), 'auto');
  assert.equal(E.setMode(STAR, 'quatsch'), STAR);
  // Eigenes Feld setzen ersetzt die freie Platzierung
  const lbl = E.setLabel(free, { x: 1, y: 1, w: 3, h: 2 });
  assert.equal(lbl.parts, null);
  for (const st of [free, own, fromOwn, auto, lbl]) assert.ok(!(st.label && st.parts), 'nie beide');
});

test('Kästchen verschieben, Größe, Pfeile: Raster ¼, Rahmen, Mindestgrößen, unverändert = dasselbe Objekt', () => {
  const s = E.setMode(STAR, 'free');
  const m = E.movePart(s, 'text', 1.13, 2.9);
  assert.deepEqual(box(m.parts.text), { x: 1.25, y: 3, w: 5.5, h: 1.75 });
  assert.equal(m, s, 'eingerastet gleich: dasselbe Objekt');
  const m2 = E.movePart(s, 'text', 0.6, 0.1);
  assert.deepEqual(box(m2.parts.text), { x: 0.5, y: 0, w: 5.5, h: 1.75 });
  assert.equal(s.parts.text.x, 1.25, 'Original unverändert');
  assert.deepEqual(box(E.movePart(s, 'text', 99, 99).parts.text), { x: 2.5, y: 4.25, w: 5.5, h: 1.75 }, 'am Rahmen geklemmt');
  assert.deepEqual(box(E.movePart(s, 'icon', -3, -1).parts.icon), { x: 0, y: 0, w: 1.25, h: 1.25 });
  assert.equal(E.movePart(s, 'key', 1, 1), s, 'ausgeblendete Taste: nichts');
  // Größe: Mindestgröße, rechter/unterer Rahmenrand
  assert.deepEqual(box(E.resizePart(s, 'icon', 0.1, 0.1).parts.icon), { x: 1.25, y: 1.25, w: 0.5, h: 0.5 });
  assert.deepEqual(box(E.resizePart(s, 'text', 0.1, 0.1).parts.text), { x: 1.25, y: 3, w: 1, h: 0.5 });
  assert.deepEqual(box(E.resizePart(s, 'text', 50, 50).parts.text), { x: 1.25, y: 3, w: 6.75, h: 3 });
  assert.deepEqual(box(E.resizePart(s, 'text', 2.4, 1.1).parts.text), { x: 1.25, y: 3, w: 2.5, h: 1 });
  assert.equal(E.resizePart(s, 'text', 5.5, 1.75), s);
  // Pfeile in Schritten von ¼ Zelle
  assert.deepEqual(box(E.nudgePart(s, 'icon', 1, 0).parts.icon), { x: 1.5, y: 1.25, w: 1.25, h: 1.25 });
  assert.deepEqual(box(E.nudgePart(s, 'icon', 0, -1).parts.icon), { x: 1.25, y: 1, w: 1.25, h: 1.25 });
  assert.deepEqual(box(E.growPart(s, 'text', 1, 0).parts.text), { x: 1.25, y: 3, w: 5.75, h: 1.75 });
  assert.deepEqual(box(E.growPart(s, 'text', 0, -1).parts.text), { x: 1.25, y: 3, w: 5.5, h: 1.5 });
  const edge = E.movePart(s, 'icon', 0, 0);
  assert.equal(E.nudgePart(edge, 'icon', -1, 0), edge, 'am Rand: dasselbe Objekt');
  const minIcon = E.resizePart(s, 'icon', 0.5, 0.5);
  assert.equal(E.growPart(minIcon, 'icon', -1, 0), minIcon, 'Mindestgröße: dasselbe Objekt');
  assert.equal(E.snapPart(-0.1), 0);
  assert.ok(!Object.is(E.snapPart(-0.1), -0), 'kein -0');
});

test('Eigenschaften, Taste aus/an, Standardlage der Taste', () => {
  const s = E.setMode(STAR, 'free');
  assert.equal(E.setPartProp(s, 'text', 'size', 'l').parts.text.size, 'l');
  assert.equal(E.setPartProp(s, 'icon', 'size', 'm').parts.icon.size, 'm');
  assert.equal(E.setPartProp(s, 'text', 'align', 'center').parts.text.align, 'center');
  assert.equal(E.setPartProp(s, 'text', 'lines', 1).parts.text.lines, 1);
  for (const [k, prop, v] of [['text', 'size', 'xl'], ['text', 'align', 'middle'], ['text', 'lines', 3], ['text', 'lines', '2'], ['icon', 'align', 'left'], ['key', 'size', 's'], ['text', 'x', 2]]) {
    assert.equal(E.setPartProp(s, k, prop, v), s, `${k}.${prop} = ${v}`);
  }
  assert.equal(E.setPartProp(s, 'text', 'size', 'auto'), s, 'gleicher Wert: dasselbe Objekt');
  assert.deepEqual(E.defaultKeyBox(STAR), { x: 4.75, y: 1.25, w: 2, h: 1.25 });
  const on = E.setKeyVisible(s, true);
  assert.deepEqual(on.parts.key, { x: 4.75, y: 1.25, w: 2, h: 1.25 });
  assert.equal(E.setKeyVisible(on, true), on);
  const off = E.setKeyVisible(on, false);
  assert.equal(off.parts.key, null);
  assert.equal(E.setKeyVisible(off, false), off);
  const back = E.setKeyVisible(off, true, { x: 6.5, y: 5, w: 3, h: 1 });
  assert.deepEqual(back.parts.key, { x: 5, y: 5, w: 3, h: 1 }, 'vorherige Lage, in den Rahmen geklemmt');
  assert.equal(E.setKeyVisible(STAR, true), STAR, 'ohne freie Platzierung: nichts');
});

test('Rahmen, Einpassen und Vorlagen mit freier Platzierung', () => {
  const s = E.setMode(E.templateState('rechteck', 10, 8), 'free');
  // Kleiner: Kästchen geklemmt, Rahmen wird nicht durch Kästchen begrenzt
  const moved = E.movePoint(E.movePoint(E.movePoint(s, 1, 5, 0), 2, 5, 4), 3, 0, 4);
  const small = E.setFrame(moved, 5, 4);
  assert.equal(small.w, 5);
  assert.equal(small.h, 4);
  assert.ok(inFrame(small) && onGrid(small));
  assert.ok(E.partsClampedBy(moved, small), 'geklemmt erkannt');
  assert.equal(E.clampParts(small).changed, false);
  assert.equal(E.clampParts(small).state, small);
  const big = E.setFrame(s, 12, 9);
  assert.equal(E.partsClampedBy(s, big), false, 'größer: nichts geklemmt');
  assert.deepEqual(big.parts, s.parts);
  // Einpassen verschiebt die Kästchen mit der Form
  const inner = { w: 12, h: 10, label: null, parts: null, points: [{ x: 2, y: 1 }, { x: 10, y: 1 }, { x: 10, y: 7 }, { x: 2, y: 7 }] };
  const f = E.setMode(inner, 'free');
  const fit = E.fitFrame(f);
  assert.equal(fit.w, 8);
  assert.equal(fit.h, 6);
  assert.deepEqual(fit.parts, E.autoParts(rect(8, 6)), 'um (−2, −1) verschoben');
  assert.equal(E.partsClampedBy(f, fit), false);
  // Ein Kästchen links neben der Form: beim Einpassen geklemmt
  const left = E.movePart(f, 'icon', 0, 0);
  const fit2 = E.fitFrame(left);
  assert.deepEqual(box(fit2.parts.icon), { x: 0, y: 0, w: 1.25, h: 1.25 });
  assert.ok(E.partsClampedBy(left, fit2));
  // Bogen am Rahmen vergrößert den Rahmen: Kästchen wandern mit
  const r = E.setMode(rect(8, 6), 'free');
  const arc = E.toggleArc(r, 3); // linke Kante (0,6)->(0,0) liegt am Rahmen -> Rahmen wächst nach links
  assert.ok(arc.w > 8);
  const sx = arc.points[0].x - r.points[0].x;
  assert.ok(sx > 0);
  assert.equal(arc.parts.icon.x, r.parts.icon.x + sx);
  // Vorlage behält die Kästchen; Rund am Layout des Rechtecks: Symbol und Taste ragen aus der Form
  const tpl = E.applyTemplate(r, 'rund');
  assert.deepEqual(tpl.parts, r.parts);
  assert.equal(tpl.label, null);
  assert.equal(tpl.points.some((p) => p.bulge), true);
  const ev = E.evaluate(tpl);
  assert.ok(ev.ok);
  assert.ok(ev.warnings.includes('Symbol ragt aus der Form und wird abgeschnitten.'), ev.warnings.join(' / '));
  assert.ok(ev.warnings.includes('Taste ragt aus der Form und wird abgeschnitten.'));
  assert.equal(E.applyTemplate(rect(8, 6), 'rund').parts, null);
});

test('Prüfen mit freier Platzierung: Warnungen auf Deutsch, Fehler mit Kästchen, Nutzlast', () => {
  const s = E.setKeyVisible(E.setMode(STAR, 'free'), true);
  const ev = E.evaluate(s);
  assert.ok(ev.ok);
  assert.deepEqual(ev.warnings, []);
  assert.equal(ev.errorPart, null);
  assert.deepEqual(ev.shape.parts, checkShapeGeometry({ points: s.points, parts: s.parts }).shape.parts);
  // Symbol über den Text gezogen: Warnung, Speichern bleibt erlaubt (ok)
  const over = E.movePart(s, 'icon', 2, 3);
  const eo = E.evaluate(over);
  assert.ok(eo.ok);
  assert.deepEqual(eo.warnings, ['Symbol und Text überdecken sich.']);
  assert.deepEqual(eo.warnParts.sort(), ['icon', 'text']);
  // In eine Einbuchtung des Sterns: ragt heraus
  assert.deepEqual(E.evaluate(E.movePart(s, 'icon', 0.25, 0.25)).warnings, ['Symbol ragt aus der Form und wird abgeschnitten.']);
  // Feste Textgröße zu hoch
  const big = E.resizePart(E.setPartProp(s, 'text', 'size', 'l'), 'text', 5.5, 1);
  assert.deepEqual(E.evaluate(big).warnings, ['Text in Größe L ist höher als sein Kästchen und wird kleiner dargestellt.']);
  // Passt nur ohne Halten-/Zustandszeile: eigener Satz (Text wird nie angeschnitten, sondern kleiner)
  const tight = E.resizePart(E.setPartProp(s, 'text', 'size', 'l'), 'text', 5.5, 1.25);
  assert.deepEqual(E.evaluate(E.setPartProp(tight, 'text', 'lines', 1)).warnings, ['Text in Größe L passt mit Halten-/Zustandszeile nicht in sein Kästchen und wird dann kleiner dargestellt.']);
  assert.deepEqual(E.evaluate(tight).warnParts, ['text']);
  assert.deepEqual(E.warningText([{ kind: 'textHeight', size: 'm', withSub: true }]), ['Text in Größe M passt mit Halten-/Zustandszeile nicht in sein Kästchen und wird dann kleiner dargestellt.']);
  assert.deepEqual(E.warningText([{ kind: 'overlap', a: 'text', b: 'key' }]), ['Text und Taste überdecken sich.']);
  // Entwurfsrahmen 10 × 10, Umriss 8 × 6, Taste bei x 8,5: außerhalb des Rahmens der Form (Fehler, Kästchen rot)
  const wide = { w: 10, h: 10, label: null, parts: null, points: rect(8, 6).points };
  const ws = E.movePart(E.resizePart(E.setMode(wide, 'free'), 'key', 1, 1.25), 'key', 8.5, 0.25);
  assert.equal(ws.parts.key.x, 8.5);
  const ew = E.evaluate(ws);
  assert.equal(ew.ok, false);
  assert.match(ew.error, /^Taste liegt außerhalb des Rahmens der Form \(8 × 6 Zellen\)$/);
  assert.equal(ew.errorPart, 'key');
  assert.deepEqual(ew.warnings, []);
  // Nutzlast: label null bei Frei, parts tief kopiert
  const p = E.toPayload(s, 'Stern');
  assert.equal(p.label, null);
  assert.deepEqual(p.parts, s.parts);
  assert.notEqual(p.parts, s.parts);
  assert.notEqual(p.parts.icon, s.parts.icon);
  const pOwn = E.toPayload(E.setMode(s, 'own'), 'Stern');
  assert.equal(pOwn.parts, null);
  assert.deepEqual(pOwn.label, { x: 1, y: 1, w: 6, h: 4 });
});

test('Verlauf und Vergleich mit freier Platzierung', () => {
  const shape = checkShapeGeometry({ points: STAR.points, parts: E.autoParts(STAR) }).shape;
  const s = E.stateFromShape(shape);
  assert.deepEqual(s.parts, shape.parts);
  s.parts.icon.x = 7;
  assert.equal(shape.parts.icon.x, 1.25, 'tiefe Kopie');
  const a = E.stateFromShape(shape);
  assert.ok(E.sameState(a, E.stateFromShape(shape)));
  const b = E.nudgePart(a, 'text', 1, 0);
  assert.equal(E.sameState(a, b), false, 'sameState unterscheidet parts');
  assert.equal(E.sameState(a, E.setPartProp(a, 'text', 'align', 'right')), false);
  assert.equal(E.sameState(E.setKeyVisible(a, true), a), false);
  let h = E.createHistory(a);
  h = E.historyPush(h, b);
  h = E.historyPush(h, E.setPartProp(b, 'text', 'lines', 1));
  h = E.historyUndo(h);
  assert.equal(h.present, b);
  h = E.historyUndo(h);
  assert.equal(h.present, a);
  assert.equal(h.present.parts.text.x, 1.25);
  h = E.historyRedo(h);
  assert.equal(h.present.parts.text.x, 1.5);
  // Formen ohne parts: Entwurf mit parts null, gleich einem Entwurf ohne das Feld
  assert.equal(E.stateFromShape(E.evaluate(SKETCH).shape).parts, null);
  assert.ok(E.sameState({ ...SKETCH }, { ...SKETCH, parts: null }));
});
