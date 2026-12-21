// Änderungen an einem Deck beim Bearbeiten. Rein: Das übergebene Deck bleibt, wie es ist.
// place: { page, grid, at: [Spalte, Reihe] }, siehe cellsOf() in shape.js.
import { pageOf } from './model.js';

/** Felder, die der Dialog ändert. Leere fallen weg, alles andere (Feld, Symbol, Ansicht ...) bleibt. style: eigenes Aussehen. */
const EDITABLE = ['label', 'action', 'actionNav', 'key', 'hold', 'press', 'style'];
export function changedTile(tile, values) {
  const next = { ...tile };
  for (const name of EDITABLE) {
    if (!Object.hasOwn(values, name)) continue;
    if (values[name] === undefined || values[name] === '') delete next[name];
    else next[name] = values[name];
  }
  return next;
}
/** Die Kachel gilt überall, wo sie liegt. */
export const setTile = (deck, id, tile) => ({ ...deck, tiles: { ...deck.tiles, [id]: tile } });

const isAt = ([, col, row], at) => col === at[0] && row === at[1];
const changePlaces = (deck, { page, grid }, change) => ({
  ...deck, pages: deck.pages.map((p) => (p.id === page ? { ...p, [grid]: change(p[grid]) } : p)),
});
/** Platz leeren, nur auf dieser Seite und in diesem Raster. Die Kachel selbst bleibt im Deck. */
export const clearPlace = (deck, place) => changePlaces(deck, place, (list) => list.filter((entry) => !isAt(entry, place.at)));

/**
 * Kachel von place.at nach to ([Spalte, Reihe]) verschieben, nur auf dieser Seite und in diesem Raster. Ist der Zielplatz belegt,
 * tauschen beide Kacheln. Ohne Kachel am Start, gleicher Platz oder ein Ziel außerhalb von cols x rows bleibt das Deck unverändert.
 * Rein: Es kommt ein neues Deck zurück, die Kacheln selbst (Aktion, Taste, Aussehen) bleiben, wie sie sind.
 */
export function moveTile(deck, place, to, { cols, rows }) {
  const [col, row] = to;
  const inside = Number.isInteger(col) && Number.isInteger(row) && col >= 0 && col < cols && row >= 0 && row < rows;
  const list = pageOf(deck, place.page)?.[place.grid];
  if (!inside || !list || isAt([null, ...to], place.at)) return deck;
  const from = list.find((entry) => isAt(entry, place.at));
  if (!from) return deck;
  return changePlaces(deck, place, (entries) => entries.map((entry) => {
    if (entry === from) return [entry[0], col, row];
    return isAt(entry, to) ? [entry[0], ...place.at] : entry;
  }));
}

/**
 * Kachel von place auf eine andere Seite legen: to = { page, grid, at }. Ein belegter Platz tauscht, die andere Kachel zieht auf
 * den Startplatz. Es bleibt alles, wie es ist, wenn das Ziel außerhalb liegt, die Kachel dort schon liegt oder der Tausch eine Kachel
 * auf der Startseite doppelt legen würde. Die Kachel selbst (Feld, Aktion, Taste, Aussehen) bleibt, wie sie ist.
 */
export function moveTileAcross(deck, place, to, { cols, rows }) {
  if (place.page === to.page && place.grid === to.grid) return moveTile(deck, place, to.at, { cols, rows });
  const [col, row] = to.at;
  const inside = Number.isInteger(col) && Number.isInteger(row) && col >= 0 && col < cols && row >= 0 && row < rows;
  const fromList = pageOf(deck, place.page)?.[place.grid];
  const toList = pageOf(deck, to.page)?.[to.grid];
  if (!inside || !fromList || !toList) return deck;
  const moving = fromList.find((entry) => isAt(entry, place.at));
  if (!moving || toList.some(([id]) => id === moving[0])) return deck;
  const other = toList.find((entry) => isAt(entry, to.at));
  if (other && fromList.some((entry) => entry !== moving && entry[0] === other[0])) return deck;
  return {
    ...deck,
    pages: deck.pages.map((p) => {
      if (p.id === place.page && p.id === to.page) return p; // beide Raster derselben Seite: nicht vorgesehen
      if (p.id === place.page) return { ...p, [place.grid]: [...fromList.filter((entry) => entry !== moving), ...(other ? [[other[0], ...place.at]] : [])] };
      if (p.id === to.page) return { ...p, [to.grid]: [...toList.filter((entry) => entry !== other), [moving[0], col, row]] };
      return p;
    }),
  };
}

/** Kachel der Vorlage für diesen freien Platz: { id, tile }. null: Dort ist keine, oder sie liegt schon woanders auf der Seite. */
export function templateAt(deck, template, place) {
  const entry = template && pageOf(template, place.page)?.[place.grid]?.find((e) => isAt(e, place.at));
  if (!entry || pageOf(deck, place.page)[place.grid].some(([id]) => id === entry[0])) return null;
  return { id: entry[0], tile: deck.tiles[entry[0]] ?? template.tiles[entry[0]] };
}
export function restorePlace(deck, template, place) {
  const found = templateAt(deck, template, place);
  if (!found) return deck;
  return changePlaces(setTile(deck, found.id, found.tile), place, (list) => [...list, [found.id, ...place.at]]);
}
/**
 * Katalog für einen freien Platz: alle Kacheln des Decks und der Vorlage, die auf dieser Seite und in diesem Raster noch nicht liegen,
 * nach Beschriftung sortiert ([{ id, tile }]). Das Deck geht vor der Vorlage. Seiten- und Ordner-Kacheln, deren Seite es im Deck nicht gibt,
 * fehlen: Das Deck würde sonst nicht mehr gelesen.
 */
export function catalog(deck, template, place) {
  const taken = new Set((pageOf(deck, place.page)?.[place.grid] ?? []).map(([id]) => id));
  const pages = new Set(deck.pages.map((p) => p.id));
  const all = { ...(template?.tiles ?? {}), ...deck.tiles };
  return Object.entries(all)
    .filter(([id, tile]) => !taken.has(id) && !((tile.type === 'page' || tile.type === 'folder') && !pages.has(tile.page)))
    .map(([id, tile]) => ({ id, tile }))
    .sort((a, b) => String(a.tile.label ?? a.id).localeCompare(String(b.tile.label ?? b.id), 'de') || a.id.localeCompare(b.id));
}
/** Kachel id aus dem Katalog auf den freien Platz legen. Ist der Platz belegt, die Kachel schon dort oder unbekannt, bleibt das Deck, wie es ist. */
export function placeTile(deck, template, id, place) {
  const found = catalog(deck, template, place).find((c) => c.id === id);
  const list = pageOf(deck, place.page)?.[place.grid];
  if (!found || !list || list.some((entry) => isAt(entry, place.at))) return deck;
  return changePlaces(setTile(deck, id, found.tile), place, (entries) => [...entries, [id, ...place.at]]);
}
/** Neue Kachel (siehe own.js) auf einen freien Platz legen. Ist der Platz belegt, die Seite unbekannt oder die ID schon vergeben, bleibt das Deck, wie es ist. */
export function placeNew(deck, id, tile, place) {
  const list = pageOf(deck, place.page)?.[place.grid];
  if (!list || list.some((entry) => isAt(entry, place.at)) || Object.hasOwn(deck.tiles, id)) return deck;
  return changePlaces(setTile(deck, id, tile), place, (entries) => [...entries, [id, ...place.at]]);
}
/** Dieselbe Kachel in der Vorlage, sonst null. */
export function templateTile(template, id, tile) {
  const found = template && Object.hasOwn(template.tiles, id) ? template.tiles[id] : null;
  return found?.type === tile.type ? found : null;
}

const sorted = (v) => {
  if (Array.isArray(v)) return v.map(sorted);
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => [k, sorted(v[k])]));
};
const places = (list) => list && list.map(String).sort();
const key = (deck) => JSON.stringify(sorted({ ...deck, pages: deck.pages.map((p) => ({ ...p, xl: places(p.xl), compact: places(p.compact) })) }));
/** Gleicher Inhalt, egal in welcher Reihenfolge Felder und Plätze stehen. */
export const sameDeck = (a, b) => a === b || key(a) === key(b);

/** Auf so vielen Seiten liegt die Kachel. */
export const uses = (deck, id) => deck.pages.filter((p) => [...p.xl, ...(p.compact ?? [])].some(([t]) => t === id)).length;
