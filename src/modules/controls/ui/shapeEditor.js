// Formen-Editor (experimentell, controls.shapeEditor): reine Hilfsfunktionen ohne DOM, in Node getestet.
// Zustand des Entwurfs, Bearbeiten von Punkten und Kanten, Rückgängig/Wiederholen, Vorlagen, Tastenbelegung und der
// Umriss belegter Zellen. Prüfung, Maske und Beschriftungsfeld kommen aus shapeGeometry.js (eine Quelle der Wahrheit
// mit dem Server); hier wird nichts davon nachgebaut.
//
// Entwurf (alles in Formzellen, y nach unten; 1 Formzelle = 24 px bei 1:1 = 2 Zellen der Fläche):
//   { w, h, points: [{ x, y, bulge? }], label: { x, y, w, h } | null, parts: { icon, text, key } | null }
// w × h ist die Zeichenfläche (Rahmen, ganze Zellen). Punkte und Bögen liegen immer darin (0..w, 0..h); Punkte rasten auf
// ½ Zelle ein (POINT_STEP, ab 0.3.10: 12 px bei 1:1 wie das Raster der Fläche). Gespeichert wird die Form, wie der Server
// sie normalisiert (engster Rahmen ab 0,0, um ganze Zellen verschoben); offset sagt, wo dieser im Entwurf liegt.
// Beschriftung: Automatisch (label und parts null), Eigenes (label) oder Frei (parts: Symbol, Text und Taste als eigene
// Kästchen in Zellen des Entwurfs, Raster PART_STEP = ¼ Zelle, ab Controls 0.8.0). Nie sind label und parts beide gesetzt.
// Kästchen liegen immer ganz im Rahmen des Entwurfs; ob sie auch im Rahmen der gespeicherten Form liegen, prüft
// checkShapeGeometry (Fehler, errorPart), Überdeckung und „ragt aus der Form“ meldet partsWarnings (nur Warnung).
import {
  BULGE_STEP, FRAME_MAX, FRAME_MIN, PART_KEYS, PART_MIN, PART_NAMES, PART_SIZES, PART_STEP, POINT_STEP, POINTS_MAX, POINTS_MIN, SHAPE_NAME_MAX, TEXT_ALIGNS,
  TEXT_LINES, checkShapeGeometry, labelBox, partsWarnings, shapeMask, shapePolygon,
} from './shapeGeometry.js';

/** Vorlagen (füllen den aktuellen Rahmen). */
export const TEMPLATES = [
  { id: 'rechteck', label: 'Rechteck' },
  { id: 'schraeg', label: 'Schräg' },
  { id: 'rund', label: 'Rund' },
  { id: 'abgerundet', label: 'Abgerundet' },
];
/** Rahmen einer neuen Form (wie ein Button der automatischen Anordnung). */
export const NEW_FRAME = { w: 8, h: 6 };
/** Schritte, die Rückgängig höchstens zurückgeht. */
const HISTORY_MAX = 100;
/** Pfeilhöhe eines Viertelkreises je Sehnenlänge ((√2 - 1) / 2): Ecken der Vorlage „Abgerundet“, Bögen von „Rund“. */
const QUARTER = 0.20710678118654752;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
/** Auf das Raster der Wölbung runden (ohne -0). */
export const snapBulge = (v) => {
  const r = Math.round(v / BULGE_STEP) * BULGE_STEP;
  return r === 0 ? 0 : r;
};
/** Auf das Raster der Wölbung abrunden, mindestens ein Schritt: Vorlagen-Bögen bleiben innerhalb des echten Kreises. */
const floorBulge = (v) => Math.max(BULGE_STEP, Math.floor(v / BULGE_STEP + 1e-9) * BULGE_STEP);
const chordOf = (a, b) => Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2);
/** Größte erlaubte Wölbung einer Kante (Halbkreis), abgerundet auf das Raster. */
export const maxBulge = (a, b) => Math.floor(chordOf(a, b) / 2 / BULGE_STEP) * BULGE_STEP;

const copyPoints = (points) => points.map((p) => (p.bulge ? { x: p.x, y: p.y, bulge: p.bulge } : { x: p.x, y: p.y }));
/** Tiefe Kopie der freien Platzierung in fester Schlüsselreihenfolge (key: null bleibt null), null ohne. */
const copyParts = (p) =>
  p
    ? {
      icon: { x: p.icon.x, y: p.icon.y, w: p.icon.w, h: p.icon.h, size: p.icon.size },
      text: { x: p.text.x, y: p.text.y, w: p.text.w, h: p.text.h, size: p.text.size, align: p.text.align, lines: p.text.lines },
      key: p.key ? { x: p.key.x, y: p.key.y, w: p.key.w, h: p.key.h } : null,
    }
    : null;
const copyState = (s) => ({ w: s.w, h: s.h, points: copyPoints(s.points), label: s.label ? { ...s.label } : null, parts: copyParts(s.parts) });
/** Gleicher Entwurf (Rahmen, Punkte, Wölbungen, Beschriftungsfeld, freie Platzierung)? */
export const sameState = (a, b) => JSON.stringify(copyState(a)) === JSON.stringify(copyState(b));

/** Entwurf aus einer gespeicherten Form (Rahmen = Form). */
export function stateFromShape(shape) {
  return { w: shape.w, h: shape.h, points: copyPoints(shape.points), label: shape.label ? { ...shape.label } : null, parts: copyParts(shape.parts) };
}

/** Auf ½ Zelle runden, mindestens lo. */
const halfAtLeast = (v, lo) => Math.max(lo, Math.round(v / POINT_STEP) * POINT_STEP);

/**
 * Punkte einer Vorlage im Rahmen w × h (ganzer Rahmen), auf dem ½-Raster der Punkte (ab 0.3.10). Zu kleine Rahmen für
 * eine Vorlage ergeben das Rechteck.
 * - schraeg: Versatz oben links und unten rechts h/5, auf ½ Zelle gerundet, mindestens ½ (bei 8 × 6 wie bisher 1).
 * - abgerundet: Ecken mit Seite min(w, h)/6, auf ½ gerundet, mindestens 1 (eine ½-Ecke trüge mit BULGE_STEP 0,25 keinen
 *   Viertelkreis: Der Bogen ragte über den Rahmen).
 * - rund: Halbkreise mit genau dem halben Rahmen als Radius (½-Punkte): Langloch bzw. Kreis füllen den Rahmen.
 */
function templatePoints(id, w, h) {
  const rect = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
  if (id === 'schraeg') {
    const k = halfAtLeast(h / 5, POINT_STEP);
    return w > 2 * k + 1 ? [{ x: k, y: 0 }, { x: w, y: 0 }, { x: w - k, y: h }, { x: 0, y: h }] : rect;
  }
  if (id === 'abgerundet') {
    const k = halfAtLeast(Math.min(w, h) / 6, 1);
    if (w < 2 * k + 1 || h < 2 * k + 1) return rect;
    const b = floorBulge(QUARTER * k * Math.SQRT2);
    return [
      { x: k, y: 0 }, { x: w - k, y: 0, bulge: b }, { x: w, y: k }, { x: w, y: h - k, bulge: b },
      { x: w - k, y: h }, { x: k, y: h, bulge: b }, { x: 0, y: h - k }, { x: 0, y: k, bulge: b },
    ];
  }
  if (id === 'rund') {
    // Langloch (Halbkreise an den kurzen Seiten), wenn dazwischen eine gerade Strecke bleibt; sonst vier Viertelbögen
    if (w >= h) {
      const r = h / 2;
      if (w - 2 * r >= POINT_STEP) return [{ x: r, y: 0 }, { x: w - r, y: 0, bulge: r }, { x: w - r, y: h }, { x: r, y: h, bulge: r }];
    } else {
      const r = w / 2;
      if (h - 2 * r >= POINT_STEP) return [{ x: w, y: r }, { x: w, y: h - r, bulge: r }, { x: 0, y: h - r }, { x: 0, y: r, bulge: r }];
    }
    // Quadratisch: Kreis aus vier Viertelbögen, Mittelpunkt in der Mitte des Rahmens
    const r = w / 2;
    const pts = [{ x: r, y: 0 }, { x: w, y: r }, { x: r, y: h }, { x: 0, y: r }];
    return pts.map((p, i) => {
      const q = pts[(i + 1) % 4];
      const b = Math.min(maxBulge(p, q), floorBulge(QUARTER * chordOf(p, q)));
      return { ...p, bulge: b };
    });
  }
  return rect;
}

/** Entwurf aus einer Vorlage; Rahmen wie angegeben (begrenzt), sonst NEW_FRAME. */
export function templateState(id, w = NEW_FRAME.w, h = NEW_FRAME.h) {
  const fw = clamp(Math.round(w), FRAME_MIN, FRAME_MAX);
  const fh = clamp(Math.round(h), FRAME_MIN, FRAME_MAX);
  return { w: fw, h: fh, points: templatePoints(id, fw, fh), label: null, parts: null };
}

/**
 * Vorlage im aktuellen Rahmen; die freie Platzierung bleibt (gleicher Rahmen, nichts wird geklemmt; ragt ein Kästchen
 * danach aus dem Umriss, warnt evaluate). Ein eigenes Beschriftungsfeld fällt weg.
 */
export function applyTemplate(state, id) {
  return { ...templateState(id, state.w, state.h), parts: copyParts(state.parts) };
}

/** Umlaufsinn der Sehnen (+1/-1) wie in shapeGeometry.js: legt fest, wo „außen“ ist. */
function orientation(points) {
  let s = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s >= 0 ? 1 : -1;
}

/** Einheitsvektor nach außen an Kante i (von Punkt i zu i+1) und Kantenmitte. null bei einer Kante ohne Länge. */
export function edgeFrame(state, i) {
  const n = state.points.length;
  const a = state.points[i];
  const b = state.points[(i + 1) % n];
  const c = chordOf(a, b);
  if (!c) return null;
  const o = orientation(state.points);
  const tx = (b.x - a.x) / c;
  const ty = (b.y - a.y) / c;
  return { mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, nx: o * ty, ny: -o * tx, chord: c };
}

/** Lage des Griffs an Kante i: Mitte der Sehne, beim Bogen sein Scheitel. */
export function edgeHandle(state, i) {
  const f = edgeFrame(state, i);
  if (!f) return { x: state.points[i].x, y: state.points[i].y };
  const b = state.points[i].bulge ?? 0;
  return { x: f.mx + b * f.nx, y: f.my + b * f.ny };
}

/** Auf das Raster der Punkte (½ Zelle) runden (ohne -0). */
export const snapPoint = (v) => {
  const r = Math.round(v / POINT_STEP) * POINT_STEP;
  return r === 0 ? 0 : r;
};
/** Zeigerposition (Zellen, auch Bruchteile) auf den nächsten Rasterpunkt (½ Zelle) im Rahmen. */
function snapToGrid(state, x, y) {
  return { x: clamp(snapPoint(x), 0, state.w), y: clamp(snapPoint(y), 0, state.h) };
}

const EPS = 1e-9;
/** Liegt der Bogen der Kante i mit dieser Wölbung im Rahmen w × h? (Die anderen Kanten zählen gerade, ihre Punkte liegen im Rahmen.) */
function arcInFrame(points, i, bulge, w, h) {
  const b = outlineBounds({ points: points.map((p, j) => ({ x: p.x, y: p.y, ...(j === i && bulge ? { bulge } : {}) })) });
  return b.minX >= -EPS && b.minY >= -EPS && b.maxX <= w + EPS && b.maxY <= h + EPS;
}
/**
 * Wölbung für Kante i: eingerastet, höchstens Halbkreis, und so, dass der Bogen im Rahmen bleibt (sonst ragte er
 * über die Zeichenfläche hinaus und der gespeicherte Rahmen wäre ein anderer als der angezeigte). Gibt die erlaubte
 * Wölbung zurück (0 = auf dieser Seite passt kein Bogen) und atFrame: der Rahmen hat sie begrenzt.
 */
export function bulgeLimit(state, i, bulge) {
  const n = state.points.length;
  const p = state.points[i];
  if (!p) return { bulge: 0, atFrame: false };
  const m = maxBulge(p, state.points[(i + 1) % n]);
  let b = clamp(snapBulge(bulge), -m, m);
  const want = b;
  // Schritt für Schritt zur Sehne hin, bis der Bogen in den Rahmen passt (der Umfang wächst mit der Wölbung)
  while (b && !arcInFrame(state.points, i, b, state.w, state.h)) b = snapBulge(b - Math.sign(b) * BULGE_STEP);
  return { bulge: b, atFrame: b !== want };
}

/**
 * Wölbungen auf Halbkreis und Rahmen begrenzen (nach dem Verschieben, Einfügen oder Löschen eines Punkts). Alle
 * Kanten: Kippt der Umlaufsinn, liegt „außen“ bei jedem Bogen auf der anderen Seite.
 */
function fitBulges(state) {
  for (const [k, p] of state.points.entries()) {
    if (!p.bulge) continue;
    const b = bulgeLimit(state, k, p.bulge).bulge;
    if (Math.abs(b) < BULGE_STEP) delete p.bulge;
    else p.bulge = b;
  }
}

/** Punkt i auf den Rasterpunkt (x, y) im Rahmen. Unverändert: dasselbe Objekt zurück. */
export function movePoint(state, i, x, y) {
  const p = state.points[i];
  if (!p) return state;
  const q = snapToGrid(state, x, y);
  if (q.x === p.x && q.y === p.y) return state;
  const next = copyState(state);
  next.points[i].x = q.x;
  next.points[i].y = q.y;
  fitBulges(next);
  return next;
}

/** Punkt i um dx/dy Rasterschritte (je POINT_STEP = ½ Zelle) verschieben (Pfeiltasten; Umschalt: 2 Schritte = 1 Zelle). */
export const nudgePoint = (state, i, dx, dy) =>
  state.points[i] ? movePoint(state, i, state.points[i].x + dx * POINT_STEP, state.points[i].y + dy * POINT_STEP) : state;

/**
 * Neuen Punkt auf Kante i einfügen (zwischen Punkt i und i+1) an (x, y), eingerastet. Ein Bogen wird dabei zu zwei
 * geraden Kanten. Gibt { state, index } zurück (index des neuen Punkts) oder null (Höchstzahl, Punkt liegt auf einem
 * Endpunkt der Kante: z. B. die Mitte einer ½-Kante, die Kante ist zu kurz zum Teilen).
 */
export function insertPoint(state, i, x, y) {
  const n = state.points.length;
  if (n >= POINTS_MAX || i < 0 || i >= n) return null;
  const q = snapToGrid(state, x, y);
  const a = state.points[i];
  const b = state.points[(i + 1) % n];
  if ((q.x === a.x && q.y === a.y) || (q.x === b.x && q.y === b.y)) return null;
  const next = copyState(state);
  delete next.points[i].bulge;
  next.points.splice(i + 1, 0, q);
  fitBulges(next);
  return { state: next, index: i + 1 };
}

/** Punkt i löschen (mindestens POINTS_MIN bleiben); die Kante davor wird gerade. null, wenn es nicht geht. */
export function deletePoint(state, i) {
  const n = state.points.length;
  if (n <= POINTS_MIN || !state.points[i]) return null;
  const next = copyState(state);
  next.points.splice(i, 1);
  delete next.points[(i - 1 + n - 1) % (n - 1)].bulge;
  fitBulges(next);
  return next;
}

/**
 * Wölbung der Kante i setzen (eingerastet, höchstens Halbkreis, nie über den Rahmen hinaus, siehe bulgeLimit);
 * 0 = Linie. Passt auf der gewünschten Seite kein Bogen in den Rahmen, bleibt der Entwurf unverändert (ein Bogen
 * wird so nie stillschweigend zur Linie).
 */
export function setBulge(state, i, bulge) {
  const p = state.points[i];
  if (!p) return state;
  const b = bulgeLimit(state, i, bulge).bulge;
  if (!b && snapBulge(bulge)) return state;
  if ((p.bulge ?? 0) === b) return state;
  const next = copyState(state);
  if (b) next.points[i].bulge = b;
  else delete next.points[i].bulge;
  return next;
}

/**
 * Rahmen so vergrößern, dass der Bogen der Kante i mit dieser Wölbung hineinpasst (rechts und unten wachsen; ragt
 * er links oder oben hinaus, rückt der Entwurf nach rechts bzw. unten). null, wenn der Rahmen dafür zu groß würde.
 */
function growFrameForArc(state, i, bulge) {
  const next = copyState(state);
  next.points[i].bulge = bulge;
  const b = outlineBounds(next);
  const sx = Math.max(0, Math.ceil(-b.minX - EPS));
  const sy = Math.max(0, Math.ceil(-b.minY - EPS));
  const w = Math.max(state.w + sx, Math.ceil(b.maxX + sx - EPS));
  const h = Math.max(state.h + sy, Math.ceil(b.maxY + sy - EPS));
  if (w > FRAME_MAX || h > FRAME_MAX) return null;
  for (const p of next.points) {
    p.x += sx;
    p.y += sy;
  }
  if (next.label) {
    next.label.x += sx;
    next.label.y += sy;
  }
  shiftParts(next, sx, sy);
  next.w = w;
  next.h = h;
  return next;
}

/**
 * Linie <-> Bogen an Kante i. Neuer Bogen: Viertel der Sehne nach außen (mindestens ein Rasterschritt), soweit er in
 * den Rahmen passt. Liegt die Kante am Rahmen, wächst der Rahmen um den Bogen (einmaliger Schritt, nie beim Ziehen);
 * geht auch das nicht (größter Rahmen), wird nach innen gewölbt.
 */
export function toggleArc(state, i) {
  const p = state.points[i];
  if (!p) return state;
  if (p.bulge) return setBulge(state, i, 0);
  const q = state.points[(i + 1) % state.points.length];
  if (maxBulge(p, q) < BULGE_STEP) return state;
  const want = Math.max(BULGE_STEP, snapBulge(chordOf(p, q) / 4));
  const inside = setBulge(state, i, want);
  if (inside !== state) return inside;
  return growFrameForArc(state, i, want) ?? setBulge(state, i, -want);
}

/**
 * Wölbung, wenn der Griff von Kante i an (x, y) gezogen wird: Abstand von der Sehnenmitte nach außen, eingerastet,
 * höchstens Halbkreis. Ein Bogen bleibt ein Bogen (mindestens ein Rasterschritt, Seite nach dem Zeiger).
 */
export function bulgeAt(state, i, x, y) {
  const f = edgeFrame(state, i);
  if (!f) return 0;
  const p = state.points[i];
  const m = maxBulge(p, state.points[(i + 1) % state.points.length]);
  const d = (x - f.mx) * f.nx + (y - f.my) * f.ny;
  const b = clamp(snapBulge(d), -m, m);
  return b || (d < 0 ? -BULGE_STEP : BULGE_STEP);
}

/** Begrenzungsrahmen des Umrisses (Bögen eingeschlossen), Zellen. */
export function outlineBounds(state) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of shapePolygon({ points: state.points })) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Kleinster Rahmen, in den der Entwurf an seiner Stelle passt (Umriss samt Bögen und Beschriftungsfeld). Die Kästchen
 * der freien Platzierung zählen nicht: Sie werden beim Verkleinern geklemmt (sonst ließe sich der Rahmen nie verkleinern).
 */
export function minFrame(state) {
  const b = outlineBounds(state);
  let w = Math.ceil(b.maxX - EPS);
  let h = Math.ceil(b.maxY - EPS);
  if (state.label) {
    w = Math.max(w, state.label.x + state.label.w);
    h = Math.max(h, state.label.y + state.label.h);
  }
  return { w: clamp(w, FRAME_MIN, FRAME_MAX), h: clamp(h, FRAME_MIN, FRAME_MAX) };
}

/** Rahmen ändern (wächst und schrumpft rechts und unten), nie kleiner als der Entwurf, in den Grenzen. */
export function setFrame(state, w, h) {
  const m = minFrame(state);
  const nw = clamp(Math.round(w), Math.max(FRAME_MIN, m.w), FRAME_MAX);
  const nh = clamp(Math.round(h), Math.max(FRAME_MIN, m.h), FRAME_MAX);
  if (nw === state.w && nh === state.h) return state;
  return clampParts({ ...copyState(state), w: nw, h: nh }).state;
}

/** Rahmen eng um den Umriss (nach links oben verschoben, wie der Server speichert). */
export function fitFrame(state) {
  const b = outlineBounds(state);
  const sx = Math.max(0, Math.floor(b.minX + EPS));
  const sy = Math.max(0, Math.floor(b.minY + EPS));
  const next = copyState(state);
  for (const p of next.points) {
    p.x -= sx;
    p.y -= sy;
  }
  if (next.label) {
    next.label.x = Math.max(0, next.label.x - sx);
    next.label.y = Math.max(0, next.label.y - sy);
  }
  shiftParts(next, -sx, -sy);
  const m = minFrame(next);
  next.w = m.w;
  next.h = m.h;
  const out = clampParts(next).state;
  return sameState(out, state) ? state : out;
}

/**
 * Beschriftungsfeld setzen (in ganzen Zellen im Rahmen, mindestens 1 × 1) oder entfernen (null = automatisch). Ein
 * eigenes Feld ersetzt die freie Platzierung (nie beide).
 */
export function setLabel(state, rect) {
  if (!rect) return state.label ? { ...copyState(state), label: null } : state;
  const w = clamp(Math.round(rect.w), 1, state.w);
  const h = clamp(Math.round(rect.h), 1, state.h);
  const label = { x: clamp(Math.round(rect.x), 0, state.w - w), y: clamp(Math.round(rect.y), 0, state.h - h), w, h };
  if (state.label && !state.parts && JSON.stringify(state.label) === JSON.stringify(label)) return state;
  return { ...copyState(state), label, parts: null };
}

/** Zellen der Fläche je Formzelle bei 1:1 (24 px / 12 px): Maßstab der Maske im Editor. */
export const MASK_SCALE = 2;

/**
 * Prüfen wie der Server (checkShapeGeometry). Ergebnis: { ok: true, shape, offset, mask, label, warnings, errorPart }
 * mit der normalisierten Form, ihrer Lage im Entwurf (offset), der Maske eines Buttons bei 1:1 (MASK_SCALE·w ×
 * MASK_SCALE·h Zellen der Fläche zu 12 px, also ½ Formzelle je Maskenzelle), dem Beschriftungsfeld (Zellen des
 * Entwurfs) und den Warnungen der freien Platzierung (deutsche Sätze, Speichern bleibt erlaubt); oder
 * { ok: false, error, errorPart, warnings: [] } (deutsch; errorPart: Kästchen mit dem Fehler oder null).
 */
export function evaluate(state) {
  const r = checkShapeGeometry({ points: state.points, label: state.label ?? null, parts: state.parts ?? null });
  if (r.error !== undefined) return { ok: false, error: r.error, errorPart: r.part ?? null, warnings: [], warnParts: [] };
  const shape = r.shape;
  const offset = { x: state.points[0].x - shape.points[0].x, y: state.points[0].y - shape.points[0].y };
  // Beschriftungsfeld in Formzellen (24 px): Blockraster des Buttons bei 1:1 (gerade Größen, also ganze Formzellen),
  // halbiert. Dasselbe Feld wie auf der Fläche bei 1:1.
  const W = MASK_SCALE * shape.w;
  const H = MASK_SCALE * shape.h;
  const fine = labelBox(shape, W, H);
  const lb = { x: fine.x / MASK_SCALE, y: fine.y / MASK_SCALE, w: fine.w / MASK_SCALE, h: fine.h / MASK_SCALE };
  const warnList = partsWarnings(shape);
  return {
    ok: true, shape, offset, mask: shapeMask(shape, W, H), label: { x: lb.x + offset.x, y: lb.y + offset.y, w: lb.w, h: lb.h },
    warnings: warningText(warnList), warnParts: warnedParts(warnList), errorPart: null,
  };
}

/** Automatisches Beschriftungsfeld im Entwurf (Startwert für ein eigenes), null bei ungültigem Entwurf. */
export function autoLabel(state) {
  const e = evaluate({ ...state, label: null, parts: null });
  return e.ok ? e.label : null;
}

/**
 * Daten für POST/PUT /shapes. label: null bzw. parts: null entfernt ein eigenes Beschriftungsfeld bzw. die freie
 * Platzierung (PUT ohne das Feld entfernt es ohnehin; null macht es ausdrücklich).
 */
export function toPayload(state, name) {
  const parts = copyParts(state.parts);
  return { name, points: copyPoints(state.points), label: !parts && state.label ? { ...state.label } : null, parts };
}

// ---- Freie Platzierung (Modus „Frei“): Symbol, Text und Taste als Kästchen, Raster PART_STEP ----

/** Auf das Raster der Kästchen runden (ohne -0). */
export const snapPart = (v) => {
  const r = Math.round(v / PART_STEP) * PART_STEP;
  return r === 0 ? 0 : r;
};
/** Auf das Raster der Kästchen abrunden (ohne -0). */
const floorPart = (v) => {
  const r = Math.floor(v / PART_STEP + 1e-9) * PART_STEP;
  return r === 0 ? 0 : r;
};
/** Kästchen um ganze Zellen verschieben (Rahmen wächst oder wird eingepasst). Ändert next. */
function shiftParts(next, sx, sy) {
  if (!next.parts || (!sx && !sy)) return;
  for (const k of PART_KEYS) {
    const p = next.parts[k];
    if (!p) continue;
    p.x = snapPart(p.x + sx);
    p.y = snapPart(p.y + sy);
  }
}

/**
 * Kästchen in den Rahmen des Entwurfs klemmen: Größe zwischen Mindestgröße und Rahmen, Lage im Rahmen, alles auf dem
 * Raster. Gibt { state, changed } zurück (unverändert: dasselbe Objekt).
 */
export function clampParts(state) {
  if (!state.parts) return { state, changed: false };
  const next = copyState(state);
  let changed = false;
  for (const k of PART_KEYS) {
    const p = next.parts[k];
    if (!p) continue;
    const min = PART_MIN[k];
    const w = clamp(snapPart(p.w), min.w, state.w);
    const h = clamp(snapPart(p.h), min.h, state.h);
    const x = clamp(snapPart(p.x), 0, state.w - w);
    const y = clamp(snapPart(p.y), 0, state.h - h);
    if (x !== p.x || y !== p.y || w !== p.w || h !== p.h) {
      Object.assign(p, { x, y, w, h });
      changed = true;
    }
  }
  return changed ? { state: next, changed } : { state, changed };
}

/**
 * Haben Rahmenänderung oder Einpassen (prev -> next) Kästchen geklemmt? Vergleich mit den nur verschobenen Kästchen
 * (Verschiebung = die der Punkte). Für den Hinweis im Editor.
 */
export function partsClampedBy(prev, next) {
  if (!prev.parts || !next.parts || prev === next) return false;
  const dx = next.points[0].x - prev.points[0].x;
  const dy = next.points[0].y - prev.points[0].y;
  const moved = copyParts(prev.parts);
  shiftParts({ parts: moved }, dx, dy);
  return JSON.stringify(moved) !== JSON.stringify(copyParts(next.parts));
}

/** Beschriftungsfeld des Entwurfs (eigenes, sonst automatisches; ungültiger Entwurf: ganzer Rahmen) und sein Innenrand. */
function labelInner(state) {
  const lb = state.label ?? autoLabel(state) ?? { x: 0, y: 0, w: state.w, h: state.h };
  const P = PART_STEP;
  return { lb, inner: { x: lb.x + P, y: lb.y + P, w: lb.w - 2 * P, h: lb.h - 2 * P } };
}

/**
 * Startanordnung für „Frei“: baut die automatische Anordnung bei 1:1 (Formzelle 24 px) nach, damit beim Umschalten
 * nichts springt. Feld: das eigene Beschriftungsfeld (Wechsel Eigenes -> Frei), sonst das automatische.
 * Kopfzeile (Symbol links oben, Taste rechts oben ab 7 Zellen Breite, Text unten), flach (Symbol links, Text rechts
 * daneben) oder winzig (Text füllt das Feld, Symbol 0,5 × 0,5 oben links; die Überdeckung meldet die Warnung).
 */
export function autoParts(state) {
  const { lb, inner } = labelInner(state);
  let parts;
  if (inner.w >= 2.5 && inner.h >= 2) {
    const th = Math.min(1.75, inner.h - 1.5);
    parts = {
      icon: { x: inner.x, y: inner.y, w: 1.25, h: 1.25, size: 'auto' },
      text: { x: inner.x, y: inner.y + inner.h - th, w: inner.w, h: th, size: 'auto', align: 'left', lines: th >= 1.25 ? 2 : 1 },
      key: lb.w >= 7 ? { x: inner.x + inner.w - 2, y: inner.y, w: 2, h: 1.25 } : null,
    };
  } else {
    const s = Math.min(1.25, inner.h);
    if (inner.h >= 0.5 && inner.w >= s + 1.25) {
      parts = {
        icon: { x: inner.x, y: floorPart(inner.y + (inner.h - s) / 2), w: s, h: s, size: 'auto' },
        text: { x: inner.x + s + PART_STEP, y: inner.y, w: inner.w - s - PART_STEP, h: inner.h, size: 'auto', align: 'left', lines: inner.h >= 1.25 ? 2 : 1 },
        key: null,
      };
    } else {
      parts = {
        icon: { x: lb.x, y: lb.y, w: 0.5, h: 0.5, size: 'auto' },
        text: { x: lb.x, y: lb.y, w: Math.max(1, lb.w), h: Math.max(0.5, lb.h), size: 'auto', align: 'left', lines: lb.h >= 1.25 ? 2 : 1 },
        key: null,
      };
    }
  }
  for (const k of PART_KEYS) {
    const p = parts[k];
    if (p) for (const f of ['x', 'y', 'w', 'h']) p[f] = snapPart(p[f]);
  }
  return clampParts({ ...state, parts }).state.parts;
}

/** Lage der Taste beim Einblenden ohne vorherige Lage: rechts oben im Beschriftungsfeld. */
export function defaultKeyBox(state) {
  const { inner } = labelInner({ ...state, label: null });
  const w = snapPart(Math.min(2, Math.max(1, inner.w - 1.5)));
  return { x: snapPart(inner.x + inner.w - w), y: snapPart(inner.y), w, h: snapPart(Math.min(1.25, Math.max(0.5, inner.h))) };
}

/**
 * Modus der Beschriftung: 'auto' (label und parts null), 'own' (eigenes Feld: vorhandenes oder das automatische) oder
 * 'free' (vorhandene Kästchen, sonst autoParts). Unverändert: dasselbe Objekt.
 */
export function setMode(state, mode) {
  if (mode === 'auto') return state.label || state.parts ? { ...copyState(state), label: null, parts: null } : state;
  if (mode === 'own') {
    if (state.label && !state.parts) return state;
    const label = state.label ?? autoLabel(state) ?? { x: 0, y: 0, w: Math.min(2, state.w), h: 1 };
    return { ...copyState(state), label: { ...label }, parts: null };
  }
  if (mode === 'free') {
    if (state.parts) return state.label ? { ...copyState(state), label: null } : state;
    return { ...copyState(state), parts: autoParts(state), label: null };
  }
  return state;
}

/** Modus des Entwurfs: 'auto', 'own' oder 'free'. */
export const modeOf = (state) => (state.parts ? 'free' : state.label ? 'own' : 'auto');

/** Kästchen k ändern (fn bekommt eine Kopie); unverändert oder ohne Kästchen: dasselbe Objekt. */
function withPart(state, k, fn) {
  if (!state.parts?.[k]) return state;
  const next = copyState(state);
  fn(next.parts[k]);
  return JSON.stringify(next.parts[k]) === JSON.stringify(state.parts[k]) ? state : next;
}

/** Kästchen k mit der linken oberen Ecke nach (x, y): eingerastet, im Rahmen, Größe bleibt. */
export function movePart(state, k, x, y) {
  return withPart(state, k, (p) => {
    p.x = clamp(snapPart(x), 0, state.w - p.w);
    p.y = clamp(snapPart(y), 0, state.h - p.h);
  });
}

/** Größe von Kästchen k (linke obere Ecke bleibt): eingerastet, zwischen Mindestgröße und Rahmenrand. */
export function resizePart(state, k, w, h) {
  return withPart(state, k, (p) => {
    const min = PART_MIN[k];
    p.w = clamp(snapPart(w), min.w, Math.max(min.w, state.w - p.x));
    p.h = clamp(snapPart(h), min.h, Math.max(min.h, state.h - p.y));
  });
}

/** Kästchen k um dx/dy Rasterschritte (je PART_STEP) verschieben (Pfeiltasten). */
export const nudgePart = (state, k, dx, dy) => {
  const p = state.parts?.[k];
  return p ? movePart(state, k, p.x + dx * PART_STEP, p.y + dy * PART_STEP) : state;
};
/** Kästchen k um dw/dh Rasterschritte breiter/höher machen (Umschalt+Pfeiltasten), linke obere Ecke bleibt. */
export const growPart = (state, k, dw, dh) => {
  const p = state.parts?.[k];
  return p ? resizePart(state, k, p.w + dw * PART_STEP, p.h + dh * PART_STEP) : state;
};

/** Eigenschaften: size (Symbol, Text), align und lines (Text). Ungültige Werte: derselbe Entwurf. */
export function setPartProp(state, k, prop, value) {
  const ok =
    (prop === 'size' && (k === 'icon' || k === 'text') && PART_SIZES.includes(value)) ||
    (prop === 'align' && k === 'text' && TEXT_ALIGNS.includes(value)) ||
    (prop === 'lines' && k === 'text' && TEXT_LINES.includes(value));
  if (!ok) return state;
  return withPart(state, k, (p) => {
    p[prop] = value;
  });
}

/**
 * Taste aus- (key: null) oder einblenden: an die Lage prev (zuletzt ausgeblendet) oder defaultKeyBox, im Rahmen
 * geklemmt. Unverändert: dasselbe Objekt.
 */
export function setKeyVisible(state, on, prev = null) {
  if (!state.parts || !!state.parts.key === !!on) return state;
  const next = copyState(state);
  next.parts.key = on ? { ...(prev ? { x: prev.x, y: prev.y, w: prev.w, h: prev.h } : defaultKeyBox(state)) } : null;
  return clampParts(next).state;
}

/** Kästchen, die eine Warnung betreffen (Markierung im Editor). */
function warnedParts(list) {
  const out = new Set();
  for (const w of list) {
    if (w.kind === 'overlap') {
      out.add(w.a);
      out.add(w.b);
    } else if (w.kind === 'outside') out.add(w.part);
    else if (w.kind === 'textHeight') out.add('text');
  }
  return [...out];
}

/** Warnungen der freien Platzierung (partsWarnings) als deutsche Sätze. */
export function warningText(list) {
  return list.map((w) => {
    if (w.kind === 'overlap') return `${PART_NAMES[w.a]} und ${PART_NAMES[w.b]} überdecken sich.`;
    if (w.kind === 'outside') return `${PART_NAMES[w.part]} ragt aus der Form und wird abgeschnitten.`;
    const size = String(w.size).toUpperCase();
    return w.withSub
      ? `Text in Größe ${size} passt mit Halten-/Zustandszeile nicht in sein Kästchen und wird dann kleiner dargestellt.`
      : `Text in Größe ${size} ist höher als sein Kästchen und wird kleiner dargestellt.`;
  });
}

/** Name für eine Kopie, der noch nicht vergeben ist (ohne Groß-/Kleinschreibung), höchstens SHAPE_NAME_MAX Zeichen. */
export function copyName(name, taken) {
  const used = new Set([...taken].map((n) => n.toLocaleLowerCase('de')));
  for (let i = 1; i < 1000; i++) {
    const suffix = i === 1 ? ' (Kopie)' : ` (Kopie ${i})`;
    const base = [...name].slice(0, SHAPE_NAME_MAX - suffix.length).join('').trimEnd();
    const n = `${base}${suffix}`;
    if (!used.has(n.toLocaleLowerCase('de'))) return n;
  }
  return name;
}

// ---- Rückgängig / Wiederholen ----

/** Verlauf { past, present, future } (unveränderlich: jede Funktion gibt einen neuen zurück). */
export const createHistory = (present) => ({ past: [], present, future: [] });
/** Neuer Stand; gleicher Stand ändert nichts. Höchstens limit Schritte zurück. */
export function historyPush(h, next, limit = HISTORY_MAX) {
  if (next === h.present || sameState(next, h.present)) return h;
  return { past: [...h.past, h.present].slice(-limit), present: next, future: [] };
}
export function historyUndo(h) {
  if (!h.past.length) return h;
  return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] };
}
export function historyRedo(h) {
  if (!h.future.length) return h;
  return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) };
}

/**
 * Taste im Editor -> Aktion: 'undo', 'redo', 'delete', { move: [dx, dy] } oder { resize: [dx, dy] }; null = nicht für
 * den Editor. Strg (oder Cmd) + Z rückgängig, Strg + Y und Strg + Umschalt + Z wiederholen; Entf/Rücktaste löscht den
 * gewählten Punkt. Pfeiltasten verschieben einen Punkt um einen Rasterschritt (½ Zelle, nudgePoint), Umschalt+Pfeiltasten
 * um zwei (1 Zelle); ein Kästchen verschieben sie um ¼ Zelle bzw. ändern seine Größe.
 */
export function editorKey(e) {
  const mod = e.ctrlKey || e.metaKey;
  const k = String(e.key ?? '').toLowerCase();
  if (mod && !e.altKey) {
    if (k === 'z') return e.shiftKey ? 'redo' : 'undo';
    if (k === 'y') return 'redo';
    return null;
  }
  if (e.altKey) return null;
  if (e.key === 'Delete' || e.key === 'Backspace') return 'delete';
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!step) return null;
  return e.shiftKey ? { resize: step } : { move: step };
}

/**
 * Umriss der belegten Zellen einer Maske als SVG-Pfad in Zellen (Ursprung 0,0): nur die Kanten zwischen belegt und
 * frei (bzw. Rand), gerade Stücke zusammengefasst. Für die Anzeige „belegte Zellen“ (Editor, gewähltes Element).
 */
export function maskOutline(mask, w, h) {
  const on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1;
  const parts = [];
  // Waagerechte Kanten: zwischen Zeile y-1 und y
  for (let y = 0; y <= h; y++) {
    let start = -1;
    for (let x = 0; x <= w; x++) {
      const edge = x < w && on(x, y) !== on(x, y - 1);
      if (edge && start < 0) start = x;
      if (!edge && start >= 0) {
        parts.push(`M${start} ${y}H${x}`);
        start = -1;
      }
    }
  }
  // Senkrechte Kanten: zwischen Spalte x-1 und x
  for (let x = 0; x <= w; x++) {
    let start = -1;
    for (let y = 0; y <= h; y++) {
      const edge = y < h && on(x, y) !== on(x - 1, y);
      if (edge && start < 0) start = y;
      if (!edge && start >= 0) {
        parts.push(`M${x} ${start}V${y}`);
        start = -1;
      }
    }
  }
  return parts.join('');
}

// ---- Auswahl nach Abstand (Zeiger) ----

/** Trefferradius beim Antippen bzw. Klicken (px): Maus 14 (Griff 28 px), Finger und Stift 24 (Griff 48 px). */
export const PICK_RADIUS = { mouse: 14, touch: 24 };
/** Rangfolge bei (fast) gleichem Abstand (± PICK_TIE px): kleiner gewinnt. */
export const PICK_RANK = { pt: 0, mid: 1, 'part-se': 2, 'lbl-se': 2, part: 3, lbl: 4 };
/** So viele px gelten als gleich weit entfernt. */
export const PICK_TIE = 2;

/**
 * Griff unter dem Zeiger (x, y in px der Zeichenfläche) nach Abstand statt nach Stapel: ½-Punkte liegen am Handy enger
 * als die Griffe groß sind. cands: [{ kind, x, y, bias?, ... }] (Mittelpunkt eines Griffs) oder [{ kind, box: { x, y, w,
 * h }, bias?, ... }] (Kästchen: Abstand zum Rechteck, 0 innen). bias (px) zählt den Griff weiter weg (die Ansicht gibt
 * nicht gewählten Kantengriffen und Kästchen den halben Radius: Eckpunkte daneben bzw. darin bleiben greifbar, auch an
 * ½-Kanten, deren Mitte zwischen zwei Punkten liegt). Gewählt wird der nächste innerhalb radius (ohne bias); liegen
 * mehrere innerhalb PICK_TIE px gleichauf, entscheidet PICK_RANK (Punkt, Kantengriff, Größengriff, Kästchen,
 * Beschriftungsfeld), dann die Reihenfolge in cands. Gibt den Kandidaten oder null (leere Fläche) zurück.
 */
export function pickHandle(cands, x, y, radius) {
  const dist = (c) => {
    if (!c.box) return Math.sqrt((c.x - x) ** 2 + (c.y - y) ** 2);
    const dx = Math.max(c.box.x - x, 0, x - (c.box.x + c.box.w));
    const dy = Math.max(c.box.y - y, 0, y - (c.box.y + c.box.h));
    return Math.sqrt(dx * dx + dy * dy);
  };
  const near = [];
  let dMin = Infinity;
  for (const c of cands) {
    const raw = dist(c);
    if (raw > radius) continue;
    const d = raw + (c.bias ?? 0);
    near.push([c, d]);
    dMin = Math.min(dMin, d);
  }
  let best = null;
  for (const [c, d] of near) {
    if (d > dMin + PICK_TIE) continue;
    if (!best || (PICK_RANK[c.kind] ?? 9) < (PICK_RANK[best.kind] ?? 9)) best = c;
  }
  return best;
}
