// Form und Seiten der Deck-Fläche: welches Raster passt, welche Kachel wo liegt, welche Reiter es gibt. Rein: kein DOM, kein Netz.
// Eine Ansicht ist ein Text: die ID der Seite, mit MORE dahinter die Kacheln, die nur das große Raster dieser Seite hat
// (am Handy ein eigener Reiter, in der Vorlage COMMS).
import { GRIDS, pageOf } from './model.js';
import { COMPACT_BELOW, GAP, MAX_TILE } from './tokens.js';

/** Kommt in Seiten-IDs nicht vor. */
export const MORE = '+';
/** Kleinste Kachel: Tippfläche. Passt sie nicht ganz hin, scrollt die Fläche. */
export const MIN_TILE = 44;

/** Größte Kachel in px für cols x rows, die Lücke ist ein fester Anteil davon. */
const tileSize = (w, h, cols, rows) => Math.floor(Math.min(w / (cols + GAP * (cols - 1)), h / (rows + GAP * (rows - 1)), MAX_TILE));

/**
 * Form für eine Fläche von w x h px: { grid, cols, rows, turned, size, gap }. Das große Raster gilt, solange seine Kacheln
 * mindestens COMPACT_BELOW px haben. turned: Spalte und Reihe getauscht. only: Raster festhalten, z. B. beim Bearbeiten.
 */
export function pickShape(w, h, only = null) {
  const best = (grid) => {
    const { cols, rows } = GRIDS[grid];
    const straight = { grid, cols, rows, turned: false, size: tileSize(w, h, cols, rows) };
    const turned = { grid, cols: rows, rows: cols, turned: true, size: tileSize(w, h, rows, cols) };
    return turned.size > straight.size ? turned : straight;
  };
  const xl = best('xl');
  const shape = only ? best(only) : xl.size >= COMPACT_BELOW ? xl : best('compact');
  const size = Math.max(MIN_TILE, shape.size);
  return { ...shape, size, gap: Math.floor(size * GAP) };
}

// ---------- Ansichten ----------
const isMore = (view) => view.endsWith(MORE);
export const pageIdOf = (view) => (isMore(view) ? view.slice(0, -1) : view);

/** Fehlen dem Handy-Raster einer Seite ihre Ordner, gibt es dort einen Reiter für den Rest. */
function hasMore(deck, page) {
  if (!page?.compact || page.folder) return false;
  const here = new Set(page.compact.map(([id]) => id));
  return page.xl.some(([id]) => deck.tiles[id].type === 'folder' && !here.has(id));
}
/** Beschriftung dieses Reiters: die der Kachel, mit der die Seite auf sich selbst zeigt, sonst "SOCIAL +". */
function moreLabel(deck, page) {
  const own = page.xl.map(([id]) => deck.tiles[id]).find((t) => t.type === 'page' && t.page === page.id && t.label !== page.label);
  return own?.label ?? `${page.label} +`;
}

/** Reiter der Reihe nach: { view, label }. Ordner haben keinen. */
export function tabsOf(deck, grid) {
  return deck.pages.filter((p) => !p.folder).flatMap((page) => [
    { view: page.id, label: page.label },
    ...(grid === 'compact' && hasMore(deck, page) ? [{ view: page.id + MORE, label: moreLabel(deck, page) }] : []),
  ]);
}

/** Dieselbe Ansicht, falls es sie in diesem Raster gibt, sonst die nächstliegende. */
export function validView(deck, view, grid) {
  const page = typeof view === 'string' ? pageOf(deck, pageIdOf(view)) : undefined;
  if (!page) return deck.pages[0].id;
  return isMore(view) && grid === 'compact' && hasMore(deck, page) ? view : page.id;
}

/** Ansicht, zu der ein Ordner zurückführt: am Handy liegt er im Reiter MORE seiner Seite. */
const homeOf = (deck, pageId, grid) => validView(deck, pageId + MORE, grid);

/** Reiter, der bei view hervorgehoben ist. */
export function tabFor(deck, view, grid) {
  const page = pageOf(deck, pageIdOf(view));
  return page?.folder && page.parent ? homeOf(deck, page.parent, grid) : view;
}
/** Wohin eine Seiten- oder Ordner-Kachel führt. */
export const targetOf = (deck, tile, grid) => (tile.back ? homeOf(deck, tile.page, grid) : tile.page);

/** Nachbar-Reiter zum Blättern, step 1 oder -1. Nach dem letzten geht es vorn weiter. */
export function neighbour(deck, view, grid, step) {
  const tabs = tabsOf(deck, grid);
  const at = tabs.findIndex((t) => t.view === tabFor(deck, view, grid));
  return tabs[(Math.max(0, at) + step + tabs.length) % tabs.length].view;
}

// ---------- Kacheln ----------
const byRow = (a, b) => a.row - b.row || a.col - b.col;

/**
 * Kacheln einer Ansicht: { free, grid, cells, empty }. cells: { id, tile, col, row, at } in Lesereihenfolge, col und row sind der
 * Platz auf dem Bildschirm, at: [Spalte, Reihe] im Raster grid der Seite. empty: freie Plätze { col, row, at }.
 * free: Die Seite hat kein eigenes Handy-Raster. Dann liegen die Kacheln des großen der Reihe nach untereinander (scrollbar),
 * ohne Seiten-Kacheln, die ersetzen dort die Reiter.
 */
export function cellsOf(deck, view, { grid, cols, rows, turned }) {
  const page = pageOf(deck, pageIdOf(view));
  const free = grid === 'compact' && (isMore(view) || !page.compact);
  const from = free ? 'xl' : grid;
  const all = page[from].map(([id, col, row]) => ({ id, tile: deck.tiles[id], at: [col, row], col, row }));
  if (free) {
    const cells = all.filter((c) => c.tile.type !== 'page').sort(byRow).map((c, i) => ({ ...c, col: i % cols, row: Math.floor(i / cols) }));
    return { free, grid: from, cells, empty: [] };
  }
  const cells = all.map((c) => (turned ? { ...c, col: c.row, row: c.col } : c)).sort(byRow);
  const used = new Set(cells.map((c) => `${c.col},${c.row}`));
  const empty = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) if (!used.has(`${col},${row}`)) empty.push({ col, row, at: turned ? [row, col] : [col, row] });
  }
  return { free, grid: from, cells, empty };
}
