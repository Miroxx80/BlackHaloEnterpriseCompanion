// Aufbau eines Decks (Layout Version 3), gemeinsam für Server und Oberfläche. Rein: kein DOM, kein Netz.
// Geprüft wird ein Deck in deckLayout.ts; hier gilt es als gültig.

/** Raster einer Seite: xl für PC und Tablet, compact für das Handy. Position [Spalte, Reihe] ab 0. */
export const GRIDS = { xl: { cols: 8, rows: 4 }, compact: { cols: 5, rows: 3 } };

/** Endung der ID, mit der eine Kachel "master" im Modus NAV gedrückt wird. ":" kommt in Kachel-IDs nicht vor. */
export const NAV_SUFFIX = ':nav';

export const isDeck = (layout) => layout?.version === 3 && layout.kind === 'deck';

export const pageOf = (deck, id) => deck.pages.find((p) => p.id === id);

/** Kacheln einer Seite mit Platz. Hat die Seite kein Handy-Raster, sind es die des großen (grid in der Antwort). */
export function pageTiles(deck, pageId, grid) {
  const page = pageOf(deck, pageId);
  if (!page) return { grid, tiles: [] };
  const used = grid === 'compact' && page.compact ? 'compact' : 'xl';
  return { grid: used, tiles: page[used].map(([id, col, row]) => ({ id, col, row, tile: deck.tiles[id] })) };
}

/** Leuchtet die Seiten-Kachel zum Ziel target auf der Seite current? Unterseiten lassen ihre Hauptseite leuchten, Ordner nicht. */
export function pageLit(deck, current, target) {
  if (current === target) return true;
  const page = pageOf(deck, current);
  return Boolean(page && !page.folder && page.parent === target);
}

/** ID für "press". Nur "master" hat zwei Aktionen: im Modus NAV zurück zu SCM, sonst zu NAV. */
export const pressId = (id, tile, masterMode) => (tile.type === 'master' && masterMode === 'nav' && tile.actionNav ? id + NAV_SUFFIX : id);
