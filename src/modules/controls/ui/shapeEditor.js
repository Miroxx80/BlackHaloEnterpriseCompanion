// Formen-Editor (experimentell, controls.shapeEditor): reine Hilfsfunktionen ohne DOM, in Node getestet.
// Zustand des Entwurfs, Bearbeiten von Punkten und Kanten, Rückgängig/Wiederholen, Vorlagen, Tastenbelegung und der
// Umriss belegter Zellen. Prüfung, Maske und Beschriftungsfeld kommen aus shapeGeometry.js (eine Quelle der Wahrheit
// mit dem Server); hier wird nichts davon nachgebaut.
//
// Entwurf (alles in Zellen, y nach unten, Rasterlinien = ganze Zahlen):
//   { w, h, points: [{ x, y, bulge? }], label: { x, y, w, h } | null }
// w × h ist die Zeichenfläche (Rahmen). Punkte und Bögen liegen immer darin (0..w, 0..h). Gespeichert wird die Form, wie der
// Server sie normalisiert (engster Rahmen ab 0,0); offset sagt, wo dieser im Entwurf liegt.
import { BULGE_STEP, FRAME_MAX, FRAME_MIN, POINTS_MAX, POINTS_MIN, SHAPE_NAME_MAX, checkShapeGeometry, labelBox, shapeMask, shapePolygon } from './shapeGeometry.js';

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
export const HISTORY_MAX = 100;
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
const copyState = (s) => ({ w: s.w, h: s.h, points: copyPoints(s.points), label: s.label ? { ...s.label } : null });
/** Gleicher Entwurf (Rahmen, Punkte, Wölbungen, Beschriftungsfeld)? */
export const sameState = (a, b) => JSON.stringify(copyState(a)) === JSON.stringify(copyState(b));

/** Entwurf aus einer gespeicherten Form (Rahmen = Form). */
export function stateFromShape(shape) {
  return { w: shape.w, h: shape.h, points: copyPoints(shape.points), label: shape.label ? { ...shape.label } : null };
}

/** Punkte einer Vorlage im Rahmen w × h (ganzer Rahmen). Zu kleine Rahmen für eine Vorlage ergeben das Rechteck. */
function templatePoints(id, w, h) {
  const rect = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
  if (id === 'schraeg') {
    const k = Math.max(1, Math.round(h / 5));
    return w > 2 * k + 1 ? [{ x: k, y: 0 }, { x: w, y: 0 }, { x: w - k, y: h }, { x: 0, y: h }] : rect;
  }
  if (id === 'abgerundet') {
    const k = Math.max(1, Math.round(Math.min(w, h) / 6));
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
      const r = Math.ceil(h / 2);
      if (w - 2 * r >= 1) return [{ x: r, y: 0 }, { x: w - r, y: 0, bulge: h / 2 }, { x: w - r, y: h }, { x: r, y: h, bulge: h / 2 }];
    } else {
      const r = Math.ceil(w / 2);
      if (h - 2 * r >= 1) return [{ x: w, y: r }, { x: w, y: h - r, bulge: w / 2 }, { x: 0, y: h - r }, { x: 0, y: r, bulge: w / 2 }];
    }
    // Fast quadratisch: Kreis (aus vier Viertelbögen) mit ganzzahligem Radius
    const r = Math.floor(Math.min(w, h) / 2);
    const pts = [{ x: r, y: 0 }, { x: 2 * r, y: r }, { x: r, y: 2 * r }, { x: 0, y: r }];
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
  return { w: fw, h: fh, points: templatePoints(id, fw, fh), label: null };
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

/** Zeigerposition (Zellen, auch Bruchteile) auf den nächsten Rasterpunkt im Rahmen. */
export function snapToGrid(state, x, y) {
  return { x: clamp(Math.round(x), 0, state.w), y: clamp(Math.round(y), 0, state.h) };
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

/** Punkt i um dx/dy Zellen verschieben (Pfeiltasten). */
export const nudgePoint = (state, i, dx, dy) => (state.points[i] ? movePoint(state, i, state.points[i].x + dx, state.points[i].y + dy) : state);

/**
 * Neuen Punkt auf Kante i einfügen (zwischen Punkt i und i+1) an (x, y), eingerastet. Ein Bogen wird dabei zu zwei
 * geraden Kanten. Gibt { state, index } zurück (index des neuen Punkts) oder null (Höchstzahl, Punkt liegt auf einem
 * Endpunkt der Kante).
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

/** Kleinster Rahmen, in den der Entwurf an seiner Stelle passt (Umriss samt Bögen und Beschriftungsfeld). */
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
  return { ...copyState(state), w: nw, h: nh };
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
  const m = minFrame(next);
  next.w = m.w;
  next.h = m.h;
  return sameState(next, state) ? state : next;
}

/** Beschriftungsfeld setzen (in ganzen Zellen im Rahmen, mindestens 1 × 1) oder entfernen (null = automatisch). */
export function setLabel(state, rect) {
  if (!rect) return state.label ? { ...copyState(state), label: null } : state;
  const w = clamp(Math.round(rect.w), 1, state.w);
  const h = clamp(Math.round(rect.h), 1, state.h);
  const label = { x: clamp(Math.round(rect.x), 0, state.w - w), y: clamp(Math.round(rect.y), 0, state.h - h), w, h };
  if (state.label && JSON.stringify(state.label) === JSON.stringify(label)) return state;
  return { ...copyState(state), label };
}

/**
 * Prüfen wie der Server (checkShapeGeometry). Ergebnis: { ok: true, shape, offset, mask, label } mit der
 * normalisierten Form, ihrer Lage im Entwurf (offset), der Maske bei Rahmengröße der Form und dem Beschriftungsfeld
 * (Zellen des Entwurfs); oder { ok: false, error } (deutsch).
 */
export function evaluate(state) {
  const r = checkShapeGeometry({ points: state.points, label: state.label });
  if (r.error !== undefined) return { ok: false, error: r.error };
  const shape = r.shape;
  const offset = { x: state.points[0].x - shape.points[0].x, y: state.points[0].y - shape.points[0].y };
  const lb = labelBox(shape, shape.w, shape.h);
  return { ok: true, shape, offset, mask: shapeMask(shape, shape.w, shape.h), label: { x: lb.x + offset.x, y: lb.y + offset.y, w: lb.w, h: lb.h } };
}

/** Automatisches Beschriftungsfeld im Entwurf (Startwert für ein eigenes), null bei ungültigem Entwurf. */
export function autoLabel(state) {
  const e = evaluate({ ...state, label: null });
  return e.ok ? e.label : null;
}

/** Daten für POST/PUT /shapes. label: null entfernt ein eigenes Beschriftungsfeld (PUT behält es sonst). */
export function toPayload(state, name) {
  return { name, points: copyPoints(state.points), label: state.label ? { ...state.label } : null };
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
 * Taste im Editor -> Aktion: 'undo', 'redo', 'delete' oder { move: [dx, dy] }; null = nicht für den Editor.
 * Strg (oder Cmd) + Z rückgängig, Strg + Y und Strg + Umschalt + Z wiederholen; Entf/Rücktaste löscht den gewählten
 * Punkt, Pfeiltasten verschieben ihn um eine Zelle.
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
  return step ? { move: step } : null;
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
