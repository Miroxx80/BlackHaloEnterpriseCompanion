// Kacheln eines Decks bearbeiten: Entwurf, Leiste und Dialoge. Gespeichert und gezeichnet wird in index.js, wie bei der freien Fläche
// (../editor.js, gleiche Schnittstelle). Verschieben und Tauschen gilt nur auf der gezeigten Seite und im gezeigten Raster.
import { el, button } from '/ui.js';
import { closeDialog, deckCatalogDialog, deckNewTileDialog, deckTileDialog, leaveDialog } from '../dialogs.js';
import { face } from './draw.js';
import { OWN_KINDS, OWN_VIEWS, ownFields, ownTile } from './own.js';
import { catalog, changedTile, clearPlace, moveTile, moveTileAcross, placeNew, placeTile, sameDeck, setTile, templateTile, uses } from './edit.js';
import { GRIDS } from './model.js';
import { targetOf } from './shape.js';
import { createMemory, drawTile } from './view.js';

/** canvas: siehe canvas.js. template(): Deck der Vorlage oder null (noch nicht geladen, keine Verbindung). */
export function createDeckEditor({ canvas, feedback, usesActions, template, onChange, onSave, onCancel, onResolve }) {
  let draft = null; // Entwurf, null: es wird nicht bearbeitet
  let loaded = null; // Stand, mit dem der Entwurf verglichen wird

  const info = el('p', {}, el('b', {}, 'Bearbeitungsmodus.'), ' Kachel antippen zum Ändern (gilt auf allen Seiten mit dieser Kachel). Ziehen oder Alt + Pfeiltaste verschiebt sie (über einen Reiter halten wechselt die Seite), ein belegter Platz tauscht. Das gilt nur für diese Seite und Ansicht.');
  const conflictEls = [
    el('p', { role: 'alert' }, el('b', {}, 'Layout wurde auf einem anderen Gerät geändert.'), ' Neu laden verwirft deinen Entwurf.'),
    button('Neu laden', { iconName: 'reset', onclick: () => onResolve(true) }),
    button('Meine Änderungen behalten', { onclick: () => onResolve(false) }),
  ];
  const bar = el('div', { class: 'editbar', role: 'group', 'aria-label': 'Bearbeiten', hidden: true, tabindex: -1 },
    info, conflictEls,
    el('div', { class: 'editbar-end' }, button('Abbrechen', { onclick: onCancel }), button('Fertig', { variant: 'primary', iconName: 'check', onclick: onSave })));

  const active = () => draft !== null;
  const dirty = () => active() && !sameDeck(draft, loaded);

  function replace(next) {
    draft = next;
    onChange();
  }
  function rebase(layout) {
    loaded = layout;
  }
  function load(layout) {
    closeDialog();
    rebase(layout);
    replace(layout);
  }
  function setConflict(on) {
    const focused = bar.contains(document.activeElement);
    info.hidden = on;
    for (const e of conflictEls) e.hidden = !on;
    if (focused && !document.activeElement.getClientRects().length) bar.focus({ preventScroll: true });
  }
  function start(layout) {
    canvas.freeze(true);
    bar.hidden = false;
    feedback.dock(bar);
    setConflict(false);
    load(layout);
    bar.focus({ preventScroll: true }); // „Bearbeiten“ verschwindet: Fokus nicht verlieren
  }
  function stop() {
    closeDialog();
    draft = null;
    bar.hidden = true;
    canvas.freeze(false);
    feedback.dock(null);
  }
  /** Darf die Seite verlassen werden? Ist inzwischen gespeichert, schließt stop() die Frage, und es geht weiter. */
  const mayLeave = async (signal) => !dirty() || (await leaveDialog(signal)) || !dirty();

  /** Kachel, wie sie aussieht, ohne Werte aus dem Spiel. */
  function preview(id, tile) {
    const env = { deck: draft, view: canvas.current().view, snapshot: null, online: true, veil: null, compact: false, memory: createMemory({ tiles: {} }), date: 0, usesActions: usesActions(), statusView: 'mark' };
    try {
      return drawTile(id, tile, env).html;
    } catch {
      return face(''); // unvollständige Eingabe
    }
  }

  async function open({ id, tile, place }) {
    if (!active()) return;
    const original = templateTile(template(), id, tile);
    const result = await deckTileDialog({
      id, tile, pages: uses(draft, id), usesActions: usesActions(),
      fromTemplate: original && JSON.stringify(original) !== JSON.stringify(tile) ? original : null,
      canOpen: tile.type === 'folder' || tile.type === 'page',
      preview: (next) => preview(id, next),
      changed: (values) => changedTile(tile, values),
    });
    if (!result || !active()) return;
    if (result.open) return void canvas.show(targetOf(draft, tile, canvas.current().grid));
    if (result.clear) {
      replace(clearPlace(draft, place));
      return bar.focus({ preventScroll: true });
    }
    replace(setTile(draft, id, result.tile));
    canvas.focusTile(id);
  }

  /**
   * Kachel von place auf den Platz to ([Spalte, Reihe]) legen, ein belegter Platz tauscht. target: Seite und Raster, auf denen to liegt
   * (voreingestellt dieselben wie place). Außerhalb des Rasters geschieht nichts.
   */
  function move(place, to, target = place) {
    if (!active()) return;
    const across = target.page !== place.page || target.grid !== place.grid;
    const next = across ? moveTileAcross(draft, place, { page: target.page, grid: target.grid, at: to }, GRIDS[target.grid]) : moveTile(draft, place, to, GRIDS[place.grid]);
    if (next === draft) return;
    const id = draft.pages.find((p) => p.id === place.page)?.[place.grid].find(([, col, row]) => col === place.at[0] && row === place.at[1])?.[0];
    replace(next);
    if (id) canvas.focusTile(id);
  }

  /** Freier Platz: Katalog aller Kacheln, die auf dieser Seite noch fehlen. */
  async function fill(place) {
    if (!active()) return;
    const items = catalog(draft, template(), place).map(({ id, tile }) => ({ id, label: String(tile.label ?? id), html: preview(id, tile) }));
    const result = await deckCatalogDialog({ items });
    if (!result || !active()) return;
    if (result.create) return create(place);
    const next = placeTile(draft, template(), result.id, place);
    if (next === draft) return;
    replace(next);
    canvas.focusTile(result.id);
  }

  /** „Neue Kachel“ im Katalog: anlegen, auf den Platz legen und gleich im Kachel-Dialog Taste, Aktion und Aussehen einstellen lassen. */
  async function create(place) {
    const spec = await deckNewTileDialog({ kinds: OWN_KINDS, fields: ownFields(), views: OWN_VIEWS });
    if (!spec || !active()) return;
    const made = ownTile(draft, spec);
    const next = made && placeNew(draft, made.id, made.tile, place);
    if (!next || next === draft) return;
    replace(next);
    canvas.focusTile(made.id);
    await open({ id: made.id, tile: made.tile, place });
  }

  return { bar, active, dirty, draft: () => draft, start, load, rebase, stop, mayLeave, setConflict, open, move, fill, canFill: () => active() };
}
