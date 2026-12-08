// Formen-Editor (experimentell, controls.shapeEditor): reine Hilfsfunktionen der Oberfläche (shapeEditor.js).
// Vorlagen, Punkte verschieben/einfügen/löschen, Bögen, Rahmen, Prüfung wie der Server, Rückgängig/Wiederholen,
// Tastenbelegung, Umriss belegter Zellen und Namen für Kopien.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../dist/modules/controls/ui/shapeEditor.js';
import { BULGE_STEP, FRAME_MAX, POINTS_MAX, POINTS_MIN, SHAPE_NAME_MAX, checkShapeGeometry, shapeMask } from '../dist/modules/controls/ui/shapeGeometry.js';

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

test('Punkt verschieben: rastet ein, bleibt im Rahmen, unverändert = dasselbe Objekt, Wölbung begrenzt', () => {
  const s = rect(8, 6);
  const m = E.movePoint(s, 1, 6.4, -3);
  assert.deepEqual(m.points[1], { x: 6, y: 0 });
  assert.equal(s.points[1].x, 8, 'Original unverändert');
  assert.equal(E.movePoint(s, 1, 8.2, 0.3), s);
  assert.equal(E.movePoint(s, 9, 1, 1), s);
  assert.deepEqual(E.nudgePoint(s, 0, 1, 1).points[0], { x: 1, y: 1 });
  assert.deepEqual(E.nudgePoint(s, 0, -1, 0).points[0], { x: 0, y: 0 }, 'am Rand geklemmt');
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
  const r = E.insertPoint(s, 0, 6.3, 4.2);
  assert.equal(r.index, 1);
  assert.deepEqual(r.state.points[1], { x: 6, y: 4 });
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
  assert.deepEqual(e.mask, shapeMask(server.shape, server.shape.w, server.shape.h));
  // Aussparung unten links frei, Dach belegt
  const { w } = e.shape;
  assert.equal(e.mask[9 * w + 0], 0);
  assert.equal(e.mask[4 * w + 5], 1);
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
  assert.deepEqual(p, { name: 'Haus', points: s.points, label: { x: 5, y: 0, w: 3, h: 1 } });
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
  const path = E.maskOutline(e.mask, e.shape.w, e.shape.h);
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
