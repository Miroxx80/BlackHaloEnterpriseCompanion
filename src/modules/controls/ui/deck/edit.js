// Änderungen an einem Deck beim Bearbeiten. Rein: Das übergebene Deck bleibt, wie es ist.
// place: { page, grid, at: [Spalte, Reihe] }, siehe cellsOf() in shape.js.
import { pageOf } from './model.js';

/** Felder, die der Dialog ändert. Leere fallen weg, alles andere (Feld, Symbol, Ansicht ...) bleibt. */
const EDITABLE = ['label', 'action', 'actionNav', 'key', 'hold', 'press'];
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
