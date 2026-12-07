// Freie Anordnung der Buttons im Raster (Testversion): reine Rechenfunktionen ohne DOM.
// Ein Layout ist eine Map id -> { x, y, w, h } (Zellen, 0-basiert).

/** Höchste Zeile + 1, wie auf dem Server (src/modules/controls/grid.ts). */
export const MAX_ROWS = 200;
/** Größen, durch die der Größen-Knopf schaltet. */
export const SIZES = [
  [1, 1],
  [2, 1],
  [2, 2],
];

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inBounds = (p, cols) => p.x >= 0 && p.y >= 0 && p.x + p.w <= cols && p.y + p.h <= MAX_ROWS;
const isPos = (p) => p && [p.x, p.y, p.w, p.h].every(Number.isInteger) && p.w >= 1 && p.h >= 1;

/** true, wenn alle Einträge im Raster liegen und sich nicht überlappen. */
export function isValid(layout, cols) {
  const list = [...layout.values()];
  for (let i = 0; i < list.length; i++) {
    if (!inBounds(list[i], cols)) return false;
    for (let j = i + 1; j < list.length; j++) if (overlaps(list[i], list[j])) return false;
  }
  return true;
}

/** IDs, deren Fläche pos berührt (ohne exceptId). */
export function hits(layout, pos, exceptId) {
  const out = [];
  for (const [id, p] of layout) if (id !== exceptId && overlaps(p, pos)) out.push(id);
  return out;
}

/**
 * Vollständiges Layout für alle Buttons: gespeicherte Positionen (sofern gültig und frei),
 * der Rest in Lesereihenfolge in die ersten freien Zellen (1×1).
 */
export function completeLayout(ids, saved, cols) {
  const layout = new Map();
  for (const id of ids) {
    const p = saved?.[id];
    if (!isPos(p)) continue;
    const pos = { x: p.x, y: p.y, w: p.w, h: p.h };
    if (inBounds(pos, cols) && hits(layout, pos).length === 0) layout.set(id, pos);
  }
  for (const id of ids) {
    if (layout.has(id)) continue;
    for (let cell = 0; ; cell++) {
      const pos = { x: cell % cols, y: Math.floor(cell / cols), w: 1, h: 1 };
      if (hits(layout, pos).length === 0) {
        layout.set(id, pos);
        break;
      }
    }
  }
  return layout;
}

/** Anzahl belegter Zeilen. */
export function usedRows(layout) {
  let rows = 0;
  for (const p of layout.values()) rows = Math.max(rows, p.y + p.h);
  return rows;
}

/**
 * Button id nach (x, y) verschieben. Liegt dort genau ein anderer Button, tauschen beide die Plätze,
 * wenn die Größen das erlauben. Ergebnis: { layout } oder { error } (Layout unverändert).
 */
export function moveItem(layout, id, x, y, cols) {
  const a = layout.get(id);
  if (!a) return { error: 'Unbekannter Button' };
  const target = { x, y, w: a.w, h: a.h };
  if (!inBounds(target, cols)) return { error: 'Passt hier nicht hin: ragt über den Rand.' };
  const next = new Map(layout);
  next.set(id, target);
  const other = hits(layout, target, id);
  if (other.length === 1) {
    const b = layout.get(other[0]);
    next.set(other[0], { x: a.x, y: a.y, w: b.w, h: b.h });
  } else if (other.length > 1) {
    return { error: 'Hier liegen mehrere Buttons, Tauschen geht nur mit einem.' };
  }
  if (!isValid(next, cols)) return { error: 'Tauschen nicht möglich: Die Größen passen hier nicht zusammen.' };
  return { layout: next };
}

/** Nächste passende Größe (1×1 → 2×1 → 2×2 → 1×1), Größen ohne Platz werden übersprungen. */
export function nextSize(layout, id, cols) {
  const a = layout.get(id);
  if (!a) return { error: 'Unbekannter Button' };
  const cur = SIZES.findIndex(([w, h]) => w === a.w && h === a.h);
  for (let step = 1; step <= SIZES.length; step++) {
    const [w, h] = SIZES[(cur + step + SIZES.length) % SIZES.length];
    if (w === a.w && h === a.h) continue;
    const pos = { x: a.x, y: a.y, w, h };
    if (inBounds(pos, cols) && hits(layout, pos, id).length === 0) return { layout: new Map(layout).set(id, pos) };
  }
  return { error: 'Kein Platz für eine andere Größe, erst Nachbarn verschieben.' };
}
