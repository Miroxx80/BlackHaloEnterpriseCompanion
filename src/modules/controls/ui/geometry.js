// Reine Geometrie der Controls-Fläche in px: kein DOM, die Eingabe bleibt unverändert.

export const GRID = 5;
export const GAP = 10;
export const COLUMN_MIN = 530;
export const AUTO_MIN = 900;
export const SCALE_MIN = 0.55;
export const WIDE_FROM = 250;
export const LIMITS = {
  button: { minW: 80, minH: 60, maxW: 800, maxH: 600 },
  folder: { minW: 200, minH: 140, maxW: 4000, maxH: 4000 },
  panel: { minW: 200, minH: 120, maxW: 4000, maxH: 2000 },
  gauge: { minW: 80, minH: 60, maxW: 800, maxH: 400 },
  folders: 12, perFolder: 24, loose: 48, gauges: 24, area: 10000,
};
export const FOLDER = { left: 15, top: 65, right: 15, bottom: 15, head: 50 };
export const SIZES = {
  button: { w: 160, h: 130 }, guarded: { w: 330, h: 270 }, folder: { w: 360, h: 210 }, gauge: { w: 160, h: 100 },
  log: { w: 300, h: 210 }, instruments: { h: 310 }, ship: { h: 450 }, warnings: { h: 170 },
};
/** Panels, die nur mit Telemetrie gezeigt werden. */
export const TELEMETRY_PANELS = ['instruments', 'ship', 'warnings'];

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
/** Reihenfolge von oben nach unten, dann von links nach rechts. */
export const byPosition = (a, b) => a.y - b.y || a.x - b.x;

// "+ 0" macht aus -0 eine 0.
export const snap = (v) => Math.round(v / GRID) * GRID + 0;
export const snapDown = (v) => Math.floor(v / GRID) * GRID + 0;
const snapUp = (v) => Math.ceil(v / GRID) * GRID + 0;

/** Berühren zählt nicht als Überlappung. */
export function overlaps(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Einrasten, Größe begrenzen, in die Fläche schieben. minW/minH: Platzbedarf des Ordnerinhalts. */
export function clampBox(kind, box, { minW = 0, minH = 0, right = LIMITS.area } = {}) {
  const limit = LIMITS[kind];
  const w = clamp(snap(box.w), Math.max(limit.minW, minW), limit.maxW);
  const h = clamp(snap(box.h), Math.max(limit.minH, minH), limit.maxH);
  return { x: clamp(snap(box.x), 0, snapDown(right - w)), y: Math.max(0, snap(box.y)), w, h };
}

/** Überlappung nach unten auflösen; Elemente aus first behalten Vorrang vor allen anderen. */
export function settle(rects, first = []) {
  const out = rects.map((r) => ({ ...r }));
  const leading = [...new Set(first)].map((key) => out.find((r) => r.key === key)).filter(Boolean);
  const rest = out.filter((r) => !leading.includes(r)).sort(byPosition);
  const placed = [];
  for (const rect of [...leading, ...rest]) {
    let hits;
    while ((hits = placed.filter((p) => overlaps(rect, p))).length) {
      rect.y = Math.max(...hits.map((p) => p.y + p.h)) + GAP;
    }
    placed.push(rect);
  }
  return out;
}

/** Erster freier Platz von oben links, mit GAP Abstand zu allen; passt keiner, unter allem. */
export function freeSpot(rects, size, width) {
  const xs = [0, ...rects.map((r) => r.x + r.w + GAP)].map(snapUp);
  const ys = [0, ...rects.flatMap((r) => [r.y, r.y + r.h + GAP])].map(snapUp);
  // Um GAP vergrößert: Überlappung heißt dann "Abstand zu klein".
  const blocked = rects.map((r) => ({ x: r.x - GAP, y: r.y - GAP, w: r.w + 2 * GAP, h: r.h + 2 * GAP }));
  const spot = ys.flatMap((y) => xs.map((x) => ({ x, y }))).sort(byPosition)
    .find((p) => p.x + size.w <= width && !blocked.some((b) => overlaps({ ...p, ...size }, b)));
  return spot ?? { x: 0, y: rects.length ? snapUp(bounds(rects).h + GAP) : 0 };
}

/** Äußerster rechter und unterer Rand. */
export function bounds(rects) {
  return {
    w: Math.max(0, ...rects.map((r) => r.x + r.w)),
    h: Math.max(0, ...rects.map((r) => r.y + r.h)),
  };
}

/** Kleinstes Außenmaß eines Ordners, in das der Inhalt passt. */
export function folderMin(buttons) {
  const inner = bounds(buttons);
  return {
    w: Math.max(LIMITS.folder.minW, FOLDER.left + inner.w + FOLDER.right),
    h: Math.max(LIMITS.folder.minH, FOLDER.top + inner.h + FOLDER.bottom),
  };
}

/** Auch für Anzeigen (type 'gauge'): Sie liegen wie lose Knöpfe auf der Fläche. */
export function buttonSize(button) {
  const standard = button.type === 'gauge' ? SIZES.gauge : button.guarded ? SIZES.guarded : SIZES.button;
  return { w: button.w ?? standard.w, h: button.h ?? standard.h };
}

/** Mit Typ, weil Knopf und Ordner dieselbe id haben dürfen. */
export const keyOf = (item) => `${item.type}:${item.id}`;

export function isPlaced(layout) {
  return layout.items.length > 0 && layout.items.every((item) => item.x !== undefined);
}

/** Ohne Telemetrie bleiben deren Panels gespeichert, werden aber nicht gezeigt. */
export function visibleItems(layout, telemetry) {
  return layout.items.filter((i) => telemetry || i.type !== 'panel' || !TELEMETRY_PANELS.includes(i.id));
}
