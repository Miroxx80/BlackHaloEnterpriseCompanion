import { el, button } from '/ui.js';
import { draftFor } from './arrange.js';
import { attachDrag } from './drag.js';
import { LIMITS, SIZES, TELEMETRY_PANELS, keyOf } from './geometry.js';
import {
  find, setBox, addButton, updateButton, moveButton, addFolder, updateFolder, addPanel, addGauge, updateGauge, removeItem, dissolveFolder, styleFolderButtons, dropPlan, limitError, sameLayout, uniqueId,
} from './items.js';
import { arrowStep, startMove, moveStep } from './keyMove.js';
import { EDIT_INFO } from './tiles.js';
import { buttonDialog, folderDialog, deleteFolderDialog, panelDialog, gaugeDialog, leaveDialog, closeDialog } from './dialogs.js';

const PANELS = [{ id: 'log', label: 'Rückmeldung' }, { id: 'instruments', label: 'Instrumente' }, { id: 'ship', label: 'Schiff' }, { id: 'warnings', label: 'Warnlampen' }];
const INFO = {
  fixed: 'Ziehen verschiebt (Finger: am Griff), die Ecke rechts unten ändert die Größe, Anklicken öffnet.',
  stack: 'Antippen zum Ändern. Zum Verschieben braucht dieser Bildschirm ein eigenes Layout.',
  empty: 'Lege zuerst einen Knopf oder Ordner an.',
};
const KEYS_INFO = ' Tastatur: Pfeile verschieben, mit Strg ändern sie die Größe, mit Umschalt in großen Schritten.';

/**
 * Bearbeiten der Fläche: Entwurf, Leiste, Dialogabläufe, Ziehen und Tastatur. Gespeichert und gezeichnet wird in index.js,
 * onChange() meldet jeden neuen Stand. onOwnLayout() legt aus dem Entwurf ein Layout für diesen Bildschirm an, canReset(): gibt es „Auf Standard zurücksetzen“?
 */
export function createEditor({ canvas, feedback, telemetry, withAction, usesActions, templateKeys, canReset, onChange, onSave, onCancel, onReset, onResolve, onOwnLayout }) {
  let draft = null; // Entwurf, null: es wird nicht bearbeitet
  let loaded = null; // Stand, mit dem der Entwurf verglichen wird
  let session = null; // laufende Folge von Pfeiltasten, siehe keyMove.js
  let drawing = false;

  // ---- Leiste ----
  const infoText = el('span');
  const keysText = el('span', { class: 'editbar-keys' }, KEYS_INFO);
  const info = el('p', { id: EDIT_INFO }, el('b', {}, 'Bearbeitungsmodus.'), ' ', infoText, keysText);
  const conflictEls = [
    el('p', { role: 'alert' }, el('b', {}, 'Layout wurde auf einem anderen Gerät geändert.'), ' Neu laden verwirft deinen Entwurf.'),
    button('Neu laden', { iconName: 'reset', onclick: () => onResolve(true) }),
    button('Meine Änderungen behalten', { onclick: () => onResolve(false) }),
  ];
  const addBtn = addTool('Knopf', () => openButton(null, null));
  const panelBtn = addTool('Panel', openPanel);
  // Anzeigen zeigen Telemetrie-Werte: Anlegen nur, wo es Telemetrie gibt (wie bei deren Panels). Vorhandene bleiben änderbar.
  const gaugeBtn = addTool('Anzeige', () => openGauge(null));
  const ownBtn = button('Eigenes Layout für diesen Bildschirm', { variant: 'primary', iconName: 'plus', onclick: onOwnLayout });
  ownBtn.classList.add('editbar-own');
  const resetBtn = button('Auf Standard zurücksetzen', { variant: 'ghost', iconName: 'reset', onclick: onReset });
  const bar = el(
    'div',
    { class: 'editbar', role: 'group', 'aria-label': 'Bearbeiten', hidden: true, tabindex: -1 },
    info,
    conflictEls,
    ownBtn,
    el('div', { class: 'editbar-add' }, addBtn, addTool('Ordner', () => openFolder(null)), panelBtn, gaugeBtn),
    el(
      'div',
      { class: 'editbar-end' },
      resetBtn,
      button('Abbrechen', { onclick: onCancel }),
      button('Fertig', { variant: 'primary', iconName: 'check', onclick: onSave }),
    ),
  );
  bar.addEventListener('click', interrupt, true);
  // Höhe der klebenden Leiste: Was den Fokus bekommt, soll nicht darunter liegen
  new ResizeObserver(() => canvas.el.style.setProperty('--bar', `${bar.offsetHeight}px`)).observe(bar);

  function addTool(label, onclick) {
    const b = button(label, { iconName: 'plus', onclick });
    b.setAttribute('aria-label', `${label} hinzufügen`);
    return b;
  }

  // ---- Entwurf ----
  const active = () => draft !== null;
  const dirty = () => active() && !sameLayout(draft, loaded);
  const isStacked = () => canvas.view().mode === 'stack';
  const ctx = () => ({ width: isStacked() ? LIMITS.area : canvas.view().width, telemetry: telemetry(), stacked: isStacked() });
  const missingPanels = () => PANELS.filter(({ id }) => !find(draft, { type: 'panel', id }) && (telemetry() || !TELEMETRY_PANELS.includes(id)));

  /** Meldung, wenn next eine Grenze überschreitet. War der Entwurf schon darüber, muss man ihn trotzdem verkleinern können. */
  function problem(next) {
    const error = limitError(next, ctx());
    return error === limitError(draft, ctx()) ? null : error;
  }

  function replace(next) {
    cancelDrag(); // das gezogene Element wird neu gezeichnet
    draft = next;
    panelBtn.disabled = !missingPanels().length;
    gaugeBtn.hidden = !telemetry();
    ownBtn.hidden = !isStacked() || !draft.items.length;
    infoText.textContent = INFO[isStacked() && ownBtn.hidden ? 'empty' : canvas.view().mode];
    drawing = true; // Neuzeichnen nimmt dem Element kurz den Fokus, das beendet keine Tastenfolge
    onChange();
    drawing = false;
  }

  function change(next) {
    const error = problem(next);
    if (error) feedback.showAlert(error);
    else replace(next);
    return !error;
  }

  /** Eine andere Aktion: Die Tastenfolge ist zu Ende, laufendes Ziehen bricht ab. */
  function interrupt() {
    session = null;
    cancelDrag();
  }

  function apply(next) {
    interrupt();
    return change(next);
  }

  /** Ansicht für dieses Layout einfrieren und einen Entwurf daraus machen. */
  function load(layout) {
    closeDialog();
    interrupt();
    draft = null;
    canvas.unfreeze();
    canvas.render(layout, false, true);
    const view = canvas.freeze();
    canvas.el.classList.add('editing');
    canvas.el.style.setProperty('--scale', view.scale);
    keysText.hidden = view.mode === 'stack';
    resetBtn.hidden = !canReset();
    rebase(layout);
    replace(loaded);
  }

  /** Entwurf ab jetzt mit diesem Layout vergleichen. */
  function rebase(layout) {
    loaded = draftFor(layout, canvas.view(), telemetry());
  }

  function start(layout) {
    bar.hidden = false;
    feedback.dock(bar);
    setConflict(false);
    load(layout);
    bar.focus(); // „Bearbeiten“ verschwindet: Fokus nicht verlieren
  }

  function stop() {
    closeDialog();
    interrupt();
    stopDrag(); // das Loslassen kommt vielleicht nie an und schluckte später einen fremden Klick
    draft = null;
    bar.hidden = true;
    feedback.dock(null);
    canvas.el.classList.remove('editing');
    canvas.unfreeze();
  }

  /** Darf die Seite verlassen werden? Ist inzwischen gespeichert, schließt stop() die Frage, und es geht weiter. */
  async function mayLeave(signal) {
    if (!dirty()) return true;
    interrupt();
    return (await leaveDialog(signal)) || !dirty();
  }

  function setConflict(on) {
    interrupt(); // die Leiste ändert ihre Höhe, die Fläche rutscht unter dem Zeiger weg
    const focused = bar.contains(document.activeElement);
    info.hidden = on;
    for (const e of conflictEls) e.hidden = !on;
    if (focused && !document.activeElement.getClientRects().length) bar.focus({ preventScroll: true });
  }

  // ---- Fokus ----
  const tileOf = (key) => canvas.el.querySelector(`[data-ref="${CSS.escape(key)}"]`);

  /** Kachel fokussieren und ins Bild holen, sonst „+ Knopf“ der Leiste. */
  function focusTile(key, isNew = false) {
    const tile = key && tileOf(key);
    const target = tile?.querySelector('.key, .ctl-gauge, .panel-head[tabindex], .g-tools button');
    if (!target) return addBtn.focus({ preventScroll: true });
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (isNew) tile.classList.add('is-new');
  }

  /** Wohin der Fokus nach dem Löschen geht: Nachbar, sonst der Ordner. */
  function neighbour(ref) {
    const tile = tileOf(keyOf(ref));
    const next = [tile?.nextElementSibling, tile?.previousElementSibling].find((n) => n?.matches('.tile'));
    return (next ?? tile?.parentElement.closest('.tile'))?.dataset.ref;
  }

  // ---- Anlegen, ändern, löschen ----
  async function openButton(id, folderId) {
    if (!active()) return;
    interrupt();
    const isNew = id === null;
    const found = isNew ? null : find(draft, { type: 'button', id });
    const item = found?.item ?? { id: uniqueId(draft, 'Neuer Knopf', 'knopf'), label: 'Neuer Knopf', icon: 'key' };
    const ref = { type: 'button', id: item.id };
    const keys = templateKeys();
    const { w, h } = { ...SIZES.button, ...item };
    const changed = (r) => {
      const next = isNew
        ? addButton(draft, { ...r.button, ...r.size }, r.folderId, ctx())
        : updateButton(draft, r.button, r.folderId, r.size, ctx());
      return r.styleAll ? styleFolderButtons(next, r.folderId, r.button.style) : next;
    };
    const result = await buttonDialog({
      button: item,
      folders: draft.items.filter((i) => i.type === 'folder'),
      folderId: found ? (found.folder?.id ?? null) : folderId,
      size: isStacked() ? null : { w, h },
      templateKey: Object.hasOwn(keys, item.id) ? keys[item.id] : undefined,
      withAction: withAction(),
      usesActions: usesActions(),
      isNew,
      problem: (r) => problem(changed(r)),
    });
    if (!result || !active()) return;
    if (result.remove) remove(ref);
    else if (apply(changed(result))) focusTile(keyOf(ref), isNew);
  }

  async function openFolder(id) {
    if (!active()) return;
    interrupt();
    const folder = id === null ? null : find(draft, { type: 'folder', id }).item;
    const add = ({ label, code, style }) => addFolder(draft, { id: uniqueId(draft, label, 'ordner'), label, code, style }, ctx());
    // Vor dem Dialog melden, dass kein Ordner mehr geht, nicht erst nach dem Ausfüllen
    const full = !folder && problem(add({ label: 'Ordner', code: 'OR' }));
    if (full) return feedback.showAlert(full);
    const result = await folderDialog({ folder: folder ?? { label: 'Neuer Ordner' }, isNew: !folder });
    if (!result || !active()) return;
    if (result.remove) return remove({ type: 'folder', id });
    if (folder) return void (apply(updateFolder(draft, { id, ...result })) && focusTile(`folder:${id}`));
    const next = add(result);
    if (apply(next)) focusTile(keyOf(next.items.at(-1)), true);
  }

  async function openGauge(id) {
    if (!active()) return;
    interrupt();
    const isNew = id === null;
    const gauge = isNew ? null : find(draft, { type: 'gauge', id })?.item;
    if (!isNew && !gauge) return;
    const newId = isNew ? uniqueId(draft, 'Anzeige', 'anzeige') : id;
    const changed = (r) => (isNew
      ? addGauge(draft, { id: newId, ...r.gauge }, r.size, ctx())
      : updateGauge(draft, { id, ...r.gauge }, r.size, ctx()));
    // Vor dem Dialog melden, dass keine Anzeige mehr geht
    const full = isNew && problem(changed({ gauge: { label: 'Anzeige', field: 'vehicle.speed' }, size: null }));
    if (full) return feedback.showAlert(full);
    const { w, h } = { ...SIZES.gauge, ...gauge };
    const result = await gaugeDialog({
      gauge: gauge ?? { label: 'Neue Anzeige', field: 'vehicle.speed' },
      size: isStacked() ? null : { w, h },
      isNew,
      problem: (r) => problem(changed(r)),
    });
    if (!result || !active()) return;
    if (result.remove) return remove({ type: 'gauge', id });
    if (apply(changed(result))) focusTile(`gauge:${newId}`, isNew);
  }

  async function openPanel() {
    interrupt();
    const missing = missingPanels();
    const id = missing.length > 1 ? await panelDialog(missing) : missing[0]?.id;
    if (id && active() && apply(addPanel(draft, id, ctx()))) focusTile(`panel:${id}`, true);
  }

  async function remove(ref) {
    if (!active()) return;
    interrupt();
    const { item } = find(draft, ref);
    let next = removeItem(draft, ref);
    let focus = neighbour(ref);
    if (item.buttons?.length) {
      const answer = await deleteFolderDialog({ label: item.label, count: item.buttons.length });
      if (!answer || !active()) return;
      if (answer === 'keep') {
        next = dissolveFolder(draft, ref.id);
        focus = `button:${item.buttons[0].id}`;
      }
    }
    if (apply(next)) focusTile(focus);
  }

  // ---- Ziehen ----
  const { cancel: cancelDrag, stop: stopDrag } = attachDrag(canvas.el, {
    canStart: () => active() && !isStacked() && !document.querySelector('dialog[open]'),
    toCanvas: canvas.toCanvas,
    topEdge: () => bar.getBoundingClientRect().bottom,
    // Am Handy liegt die Navigation unten über der Seite, sonst steht sie links
    bottomEdge() {
      const top = document.querySelector('.rail')?.getBoundingClientRect().top;
      return top > 0 ? top : window.innerHeight;
    },
    onPreview(ref, kind, grab, point) {
      session = null;
      const { folderId, ghost } = dropPlan(draft, ref, kind, grab, point, ctx());
      canvas.showGhost(ghost, kind === 'move' ? folderId : null);
    },
    onDrop(ref, kind, grab, point) {
      const { folderId, box } = dropPlan(draft, ref, kind, grab, point, ctx());
      apply(ref.type === 'button' ? moveButton(draft, ref.id, folderId, box, ctx()) : setBox(draft, ref, box, ctx()));
      // Erst danach: Die Vorschau hält die Fläche so hoch, dass die Seite beim Neuzeichnen nicht nach oben springt
      canvas.showGhost(null);
    },
    onCancel: () => canvas.showGhost(null),
  });

  // ---- Tastatur ----
  canvas.el.addEventListener('keydown', (e) => {
    if (!active()) return;
    if (e.key === 'Escape' && session) {
      const { base, ref } = session;
      session = null;
      replace(base);
      focusTile(keyOf(ref));
      return;
    }
    const step = arrowStep(e);
    if (!step || isStacked() || !e.target.matches('.key, .ctl-gauge, .panel-head')) return;
    e.preventDefault();
    const [type, id] = e.target.closest('.tile').dataset.ref.split(':');
    const moved = moveStep(session ?? startMove(draft, { type, id }), step, ctx());
    if (!change(moved.next)) return;
    session = moved.session;
    focusTile(`${type}:${id}`);
  });
  canvas.el.addEventListener('focusout', () => {
    if (!drawing) session = null;
  });

  return { bar, active, dirty, draft: () => draft, start, load, rebase, stop, mayLeave, setConflict, openButton, openFolder, openGauge, remove };
}
