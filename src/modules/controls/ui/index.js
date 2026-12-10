import { el, icon, chip, pageHead, panel, button } from '/ui.js';
import { applyMessage, buttonState } from './telemetryView.js';
import { findButton, placeButton, removeButton, moveGroup, upsertGroup, removeGroup, uniqueId } from './layoutOps.js';
import { toGroups, toItems } from './v1Bridge.js';
import { buttonDialog, groupDialog, confirmDialog, closeDialog } from './dialogs.js';
import { attachDrag } from './drag.js';
import { createPressLock } from './pressLock.js';
import { createFeedback } from './feedback.js';
import { createTelemetryPanels } from './telemetryPanels.js';
import { createCanvas } from './canvas.js';
import { keyButton, keyMeta } from './tiles.js';

const FLASH_MS = 220;
const FAILED_MS = 700;

export async function mount(root, api) {
  const els = new Map(); // id -> Knopf
  const byId = new Map(); // id -> Button-Daten
  const timers = new Set();
  let driverName = '';
  let telemetryKind = '';
  let profile = null; // 'live' | 'ptu', zu dem das Layout gehört

  // ---- Grundgerüst ----
  const editBtn = button('Bearbeiten', { iconName: 'wrench', onclick: startEdit });
  editBtn.hidden = true;
  const head = pageHead(api, { title: 'Controls', actions: [editBtn] });
  const meta = el('div', { class: 'page-meta' });

  // Bearbeitungsleiste mit Konflikt-Hinweis
  const editInfo = el('p', {}, el('b', {}, 'Bearbeitungsmodus.'), ' Knöpfe ziehen zum Verschieben, auch in andere Gruppen. Tippen zum Ändern.');
  const conflictEls = [
    el('p', { role: 'alert' }, el('b', {}, 'Layout wurde auf einem anderen Gerät geändert.'), ' Neu laden verwirft deinen Entwurf.'),
    button('Neu laden', { iconName: 'reset', onclick: () => resolveConflict(true) }),
    button('Meine Änderungen behalten', { onclick: () => resolveConflict(false) }),
  ];
  const editbar = el(
    'div',
    { class: 'editbar', hidden: true, tabindex: -1 },
    editInfo,
    conflictEls,
    button('Auf Standard zurücksetzen', { variant: 'ghost', iconName: 'reset', onclick: resetLayout }),
    button('Abbrechen', { onclick: () => stopEdit(conflict) }),
    button('Fertig', { variant: 'primary', iconName: 'check', onclick: () => save() }),
  );

  const { alertEl, logEl, add: log, showAlert, showError, hideAlert, destroy: destroyFeedback } = createFeedback({ onUncover: () => pressLock.release() });

  const emptyEl = el('p', { class: 'empty', hidden: true }, 'Keine Knöpfe. Über „Bearbeiten“ Ordner und Knöpfe anlegen.');
  let canvas = null; // Fläche der Normalansicht, entsteht mit dem ersten Layout
  // Bis die Fläche selbst bearbeitbar ist, zeigt der Bearbeitungsmodus die Gruppenansicht
  const groupsEl = el('div', { class: 'ctl-groups' });
  const editView = el('div', { class: 'editing', hidden: true }, groupsEl);
  let original = { version: 2, items: [] }; // Stand des Servers; layout und draft sind dessen Gruppen-Sicht (v1Bridge.js)
  let layout = toGroups(original);
  let rev = 0;
  let templateKeys = {};
  let loaded = false;
  let early = null; // Layout, das vor dem Ende des Seitenaufbaus eintrifft: ist neuer als die erste GET-Antwort
  let received = 0; // zählt Layouts vom Server, damit eine überholte GET-Antwort verworfen wird
  // Bearbeitungsmodus: Entwurf statt Layout, gespeichert gegen baseRev
  let editing = false;
  let draft = null;
  let baseRev = null;
  let saving = false;
  let conflict = null; // neuerer Stand vom Server während der Bearbeitung
  let detachDrag = null;
  let reloadPending = false; // Treiber oder Telemetrie haben während der Bearbeitung gewechselt: danach neu laden
  let snapshot = null; // Telemetrie-Stand, nur bei telemetry !== 'off'
  let telemetryOn = false;
  const stateEls = new Map(); // id -> .key-state
  const availability = new Map(); // id -> true | false | null

  root.append(head, editbar, alertEl, emptyEl, editView);

  function later(fn, ms) {
    const t = setTimeout(() => {
      timers.delete(t);
      fn();
    }, ms);
    timers.add(t);
    return t;
  }

  const blinkTimers = new Map(); // `${id}:${cls}` -> Timer
  function blink(id, cls, ms) {
    const b = els.get(id);
    if (!b) return;
    const k = `${id}:${cls}`;
    clearTimeout(blinkTimers.get(k));
    timers.delete(blinkTimers.get(k));
    b.classList.remove(cls);
    void b.offsetWidth; // Animation neu starten, wenn schnell hintereinander gedrückt wird
    b.classList.add(cls);
    blinkTimers.set(k, later(() => b.classList.remove(cls), ms));
  }

  // ---- Rückmeldung vom PC ----
  const logSpec = (b) => (b?.action && driverName === 'game-action' ? b.action : b?.key);
  api.on('pressed', ({ id, label } = {}) => {
    const b = byId.get(id);
    blink(id, 'flash', FLASH_MS);
    log(b?.label ?? label ?? id ?? 'Unbekannt', logSpec(b), true);
  });
  api.on('error', ({ id, message } = {}) => {
    const b = id ? byId.get(id) : undefined;
    showAlert(message ?? 'Unbekannter Fehler', { title: b?.label });
    if (id) blink(id, 'failed', FAILED_MS);
    log(b?.label ?? 'Eingabe', logSpec(b), false);
  });

  // ---- Verfügbarkeit (Treiber game-action) ----
  function showAvailability(id) {
    const b = byId.get(id);
    const key = els.get(id);
    if (!b || !key) return; // Ordner eingeklappt oder Knopf inzwischen gelöscht
    const unavailable = availability.get(id) === false;
    if (unavailable) key.setAttribute('aria-disabled', 'true');
    else key.removeAttribute('aria-disabled');
    const m = key.querySelector('.key-meta');
    m.textContent = unavailable ? 'nicht verfügbar' : keyMeta(b);
    m.classList.toggle('na', unavailable);
  }
  api.on('availability', (map) => {
    for (const [id, v] of Object.entries(map ?? {})) availability.set(id, v ?? null);
    for (const id of els.keys()) showAvailability(id);
  });

  // ---- Telemetrie: Statuszeile, Instrumente, Schiffsansicht, Zustand am Knopf ----
  function showState(id) {
    const node = stateEls.get(id);
    if (!node) return;
    const s = buttonState(byId.get(id), snapshot);
    node.className = `key-state tone-${s?.tone ?? 'unknown'}`;
    node.textContent = s?.text ?? 'unbekannt';
  }

  async function setupTelemetry(data) {
    const panels = createTelemetryPanels(data.telemetry);
    head.after(panels.statusEl);
    const showSnapshot = () => {
      panels.update(snapshot);
      for (const id of stateEls.keys()) showState(id);
    };

    try {
      snapshot = applyMessage(null, await api.get('/api/controls/telemetry'));
    } catch (err) {
      snapshot = { source: data.telemetry, status: 'error', reason: err.message || String(err), state: {}, hz: 0 };
    }
    showSnapshot();
    api.on('telemetry', (msg) => {
      snapshot = applyMessage(snapshot, msg);
      showSnapshot();
    });
    return panels;
  }

  const pressLock = createPressLock({ isEditing: () => editing });

  // ---- Layout: Ordner und Knöpfe ----
  /** Einziger Weg zu einem Tastendruck: nie beim Bearbeiten oder Speichern, bei offenem Dialog oder gesperrtem Zeiger. */
  function press(b) {
    if (editing || saving || document.querySelector('dialog[open]') || pressLock.locked()) return;
    // Die Fläche zeichnet während eines Klicks nicht neu: b ist der gezeigte Stand, der Server sendet schon den neuen.
    const now = byId.get(b.id);
    if (!now || now.key !== b.key || now.hold !== b.hold || now.action !== b.action) {
      showAlert('Belegung wurde gerade geändert, bitte noch einmal drücken', { title: b.label });
      canvas.render(original, false, true);
    } else if (availability.get(b.id) === false) {
      showAlert('Diese Aktion ist im Spiel gerade nicht verfügbar', { title: b.label });
      blink(b.id, 'failed', FAILED_MS);
    } else if (!api.send('press', { id: b.id })) {
      showAlert('Keine Verbindung zum PC', { title: b.label });
      blink(b.id, 'failed', FAILED_MS);
      log(b.label, logSpec(b), false);
    }
  }

  function keyEl(b) {
    const { key, stateEl } = keyButton(b, {
      action: driverName === 'game-action',
      editing,
      showState: telemetryOn,
      onclick: () => (editing ? editButton(b.id) : press(b)),
    });
    els.set(b.id, key);
    if (stateEl) stateEls.set(b.id, stateEl);
    else stateEls.delete(b.id);
    showAvailability(b.id);
    showState(b.id);
    const node = editing
      ? el('div', { class: 'k-edit' }, key, el('span', { class: 'k-tools' }, tool('wrench', `${b.label} ändern`, () => editButton(b.id), `e:${b.id}`), tool('trash', `${b.label} löschen`, () => deleteButton(b.id))))
      : key;
    return b.guarded ? el('div', { class: 'key-guard' }, node) : node;
  }

  /** Löschen: Fokus geht an den Nachbarknopf, sonst an „+ Knopf“ der Gruppe. */
  function deleteButton(id) {
    const { group, index } = findButton(draft, id);
    const next = group.buttons[index + 1] ?? group.buttons[index - 1];
    document.activeElement?.blur();
    change(removeButton(draft, id));
    (groupsEl.querySelector(`[data-f="${CSS.escape(next ? `k:${next.id}` : `a:${group.id}`)}"]`))?.focus();
  }

  function tool(name, label, onclick, f) {
    return el('button', { type: 'button', class: `k-tool${name === 'trash' ? ' del' : ''}`, 'aria-label': label, title: label, 'data-f': f, onclick }, icon(name, 's'));
  }

  function groupEl(g) {
    const tools = editing
      ? el(
          'span',
          { class: 'g-tools' },
          tool('wrench', `Gruppe ${g.label} ändern`, () => editGroup(g), `ge:${g.id}`),
          tool('up', `Gruppe ${g.label} nach oben`, () => change(moveGroup(draft, g.id, -1)), `gu:${g.id}`),
          tool('trash', `Gruppe ${g.label} löschen`, () => deleteGroup(g)),
        )
      : [];
    const add = editing
      ? el('button', { type: 'button', class: 'k-add', 'aria-label': `Knopf zu ${g.label} hinzufügen`, 'data-f': `a:${g.id}`, onclick: () => editButton(null, g.id) }, icon('plus'), 'Knopf')
      : null;
    return panel({ idx: g.code, title: g.label, id: `h-ctl-edit-${g.id}`, actions: tools }, el('div', { class: 'keys', 'data-group': g.id }, g.buttons.map(keyEl), add));
  }

  const buttonsOf = (v2) => v2.items.flatMap((i) => (i.type === 'folder' ? i.buttons : i.type === 'button' ? [i] : []));

  function render() {
    byId.clear();
    for (const b of editing ? draft.groups.flatMap((g) => g.buttons) : buttonsOf(original)) byId.set(b.id, b);
    editbar.hidden = editView.hidden = !editing;
    editBtn.hidden = canvas.el.hidden = editing;
    emptyEl.hidden = editing || original.items.some((i) => i.type !== 'panel');
    if (editing) return renderGroups();
    groupsEl.replaceChildren();
    canvas.render(original, false);
  }

  function renderGroups() {
    const focused = document.activeElement?.dataset?.f; // Fokus über das Neuzeichnen retten (Tastaturbedienung)
    const [first, ...rest] = draft.groups.map(groupEl);
    groupsEl.replaceChildren(
      ...(first ? [first] : []),
      ...(rest.length ? [el('div', { class: 'ctl-rest' }, rest)] : []),
      el('button', { type: 'button', class: 'g-add', 'data-f': 'g-add', onclick: () => editGroup(null) }, icon('plus'), 'Gruppe'),
    );
    if (focused) groupsEl.querySelector(`[data-f="${CSS.escape(focused)}"]`)?.focus();
  }

  // ---- Bearbeitungsmodus ----
  function change(next) {
    draft = next;
    render();
  }

  function showConflict(d) {
    conflict = d;
    editInfo.hidden = !!d;
    for (const e of conflictEls) e.hidden = !d;
  }

  function startEdit() {
    editing = true;
    draft = structuredClone(layout);
    baseRev = rev;
    showConflict(null);
    detachDrag = attachDrag(groupsEl, (id, groupId, index) => change(placeButton(draft, findButton(draft, id).button, groupId, index)));
    render();
    editbar.focus(); // „Bearbeiten“ verschwindet: Fokus nicht verlieren
  }

  /** Modus verlassen; d: neuer Stand vom Server (sonst bleibt das bisherige Layout). */
  function stopEdit(d) {
    closeDialog();
    const refocus = editbar.contains(document.activeElement);
    detachDrag?.();
    detachDrag = null;
    editing = false;
    draft = null;
    pressLock.release();
    showConflict(null);
    if (d) takeLayout(d);
    else render();
    if (refocus) editBtn.focus({ preventScroll: true }); // die Leiste klebt oben: nicht an den Seitenanfang springen
    if (reloadPending) sync();
  }

  function resolveConflict(reload) {
    const d = conflict;
    showConflict(null);
    takeLayout(d);
    baseRev = d.rev;
    if (reload) change(structuredClone(layout));
  }

  async function editButton(id, groupId) {
    const found = id ? findButton(draft, id) : null;
    const group = found?.group ?? draft.groups.find((g) => g.id === groupId);
    const b = found?.button ?? { id: uniqueId(draft, 'Neuer Knopf', 'knopf'), label: 'Neuer Knopf', icon: 'key' };
    const r = await buttonDialog({
      button: b,
      groups: draft.groups,
      groupId: group.id,
      index: found ? found.index : group.buttons.length,
      templateKey: Object.hasOwn(templateKeys, b.id) ? templateKeys[b.id] : undefined,
      withAction: profile === 'ptu',
      isNew: !found,
    });
    if (!r || !editing) return;
    change(r.remove ? removeButton(draft, b.id) : placeButton(draft, r.button, r.groupId, r.index));
  }

  async function editGroup(g) {
    const r = await groupDialog({ group: g ?? { label: 'Neue Gruppe' }, isNew: !g });
    if (!r || !editing) return;
    if (r.remove) deleteGroup(g);
    else change(upsertGroup(draft, { id: g?.id ?? uniqueId(draft, r.label, 'gruppe'), ...r }));
  }

  async function deleteGroup(g) {
    const n = g.buttons.length;
    if (n && !(await confirmDialog(`Gruppe „${g.label}“ mit ${n === 1 ? 'einem Knopf' : `${n} Knöpfen`} löschen?`, 'Löschen'))) return;
    if (editing) change(removeGroup(draft, g.id));
  }

  /** Layout ändern (request) und den Modus verlassen; währenddessen keine weiteren Änderungen. */
  async function commit(request, failTitle) {
    if (saving) return;
    saving = groupsEl.inert = editbar.inert = true;
    hideAlert();
    try {
      stopEdit(await request());
    } catch (err) {
      if (err.status === 409 && err.body?.layout) showConflict(err.body);
      else showError(err, failTitle);
    } finally {
      saving = groupsEl.inert = editbar.inert = false;
    }
  }

  const save = () => commit(() => api.put('/api/controls/layout', { layout: toItems(draft, original), rev: baseRev }), 'Nicht gespeichert');

  async function resetLayout() {
    if (!(await confirmDialog('Alle Gruppen und Knöpfe auf die Standard-Vorlage zurücksetzen? Eigene Änderungen gehen verloren.', 'Zurücksetzen'))) return;
    await commit(() => api.del('/api/controls/layout'), 'Nicht zurückgesetzt');
  }

  function takeLayout(d) {
    original = d.layout;
    layout = toGroups(original);
    rev = d.rev;
    availability.clear();
    for (const [id, v] of Object.entries(d.available ?? {})) availability.set(id, v ?? null);
    render();
  }

  function onRemoteLayout(d) {
    if (!loaded) early = d;
    else if (!editing || saving) takeLayout(d);
    else if (rev === baseRev && JSON.stringify(d.layout) === JSON.stringify(original)) rev = baseRev = d.rev; // nur neu gestarteter Server
    else if (d.rev !== baseRev) showConflict(d);
  }
  api.on('layout', (d) => {
    if (loaded && !canvas) return location.reload(); // der Seitenaufbau war gescheitert
    received++;
    onRemoteLayout(d);
  });

  // Verbindung (neu) aufgebaut: verpasste Änderungen holen. Sonst zeigt z. B. das Handy noch die alte Taste, während
  // der Server schon die neue sendet.
  async function sync() {
    const seen = ++received;
    try {
      const data = await api.get('/api/controls/layout');
      // Tool mit anderem Profil neu gestartet: Der Entwurf gehört nicht dazu. Andere Einstellungen warten, bis er fertig ist.
      const otherSetup = data.driver !== driverName || data.telemetry !== telemetryKind;
      if (loaded && (data.profile !== profile || (otherSetup && !editing))) return location.reload();
      reloadPending = loaded && otherSetup;
      if (seen === received) onRemoteLayout(data); // sonst kam inzwischen ein neuerer Stand
    } catch (err) {
      if (loaded) showError(err, 'Layout nicht neu geladen');
    }
  }
  api.onConnect(sync);

  try {
    const data = await api.get('/api/controls/layout');
    driverName = data.driver;
    telemetryKind = data.telemetry;
    profile = data.profile;
    templateKeys = data.templateKeys ?? {};
    telemetryOn = !!data.telemetry && data.telemetry !== 'off';
    meta.append(
      data.testMode ? chip('Testmodus', 'nur Protokoll') : chip('Ziel', data.target, true),
      chip('Treiber', data.driver),
    );
    head.querySelector('.page-title').append(meta);
    const tm = telemetryOn ? await setupTelemetry(data) : null;
    canvas = createCanvas({
      profile,
      telemetry: () => telemetryOn,
      panels: { log: logEl, instruments: tm?.instrumentsEl, ship: tm?.shipEl },
      buttonNode: keyEl,
      folderTools: () => [],
      panelTools: () => [],
    });
    root.append(canvas.el);
    loaded = true;
    takeLayout(early ?? data);
  } catch (err) {
    loaded = true;
    showError(err, 'Fehler'); // ohne Layout ist die Seite leer
  }

  return () => {
    detachDrag?.();
    closeDialog();
    canvas?.destroy();
    pressLock.destroy();
    destroyFeedback();
    for (const t of timers) clearTimeout(t);
    timers.clear();
  };
}
