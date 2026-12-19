// Kacheln eines Decks bearbeiten: Entwurf, Leiste und Dialoge. Gespeichert und gezeichnet wird in index.js, wie bei der freien Fläche
// (../editor.js, gleiche Schnittstelle). Verschoben wird hier nichts.
import { el, button } from '/ui.js';
import { closeDialog, confirmDialog, deckTileDialog, leaveDialog } from '../dialogs.js';
import { face } from './draw.js';
import { changedTile, clearPlace, restorePlace, sameDeck, setTile, templateAt, templateTile, uses } from './edit.js';
import { targetOf } from './shape.js';
import { createMemory, drawTile } from './view.js';

/** canvas: siehe canvas.js. template(): Deck der Vorlage oder null (noch nicht geladen, keine Verbindung). */
export function createDeckEditor({ canvas, feedback, usesActions, template, onChange, onSave, onCancel, onResolve }) {
  let draft = null; // Entwurf, null: es wird nicht bearbeitet
  let loaded = null; // Stand, mit dem der Entwurf verglichen wird

  const info = el('p', {}, el('b', {}, 'Bearbeitungsmodus.'), ' Kachel antippen zum Ändern. Eine Änderung gilt auf allen Seiten mit dieser Kachel.');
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

  async function fill(place) {
    const found = active() && templateAt(draft, template(), place);
    if (!found || !(await confirmDialog(`Kachel „${found.tile.label}“ der Vorlage an diesen Platz zurückholen?`, 'Zurückholen')) || !active()) return;
    replace(restorePlace(draft, template(), place));
    canvas.focusTile(found.id);
  }

  return { bar, active, dirty, draft: () => draft, start, load, rebase, stop, mayLeave, setConflict, open, fill, canFill: (place) => active() && templateAt(draft, template(), place) !== null };
}
