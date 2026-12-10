import { el, icon, chip, pageHead, panel, button, fmtDec } from '/ui.js';
import { createShipView } from './shipView.js';
import { applyMessage, buttonState, statusLine, instrumentRows } from './telemetryView.js';
import { findButton, placeButton, removeButton, moveGroup, upsertGroup, removeGroup, uniqueId } from './layoutOps.js';
import { toGroups, toItems } from './v1Bridge.js';
import { buttonDialog, groupDialog, confirmDialog, closeDialog } from './dialogs.js';
import { attachDrag } from './drag.js';

const ALERT_MS = 6000;
const FLASH_MS = 220;
const FAILED_MS = 700;
const LOG_MAX = 12;
/**
 * Schutz gegen Tastendruck nach dem Bearbeiten: Ein Finger (oder Mausknopf), der dabei aufgesetzt wurde, löst auch
 * nach dem Ende des Modus nichts aus, und danach noch so lange nicht (der Klick kommt erst nach dem Loslassen).
 * Ebenso lange gilt die Sperre ab dem Ende des Modus: Das Speichern kann länger dauern als die Sperre ab dem Loslassen.
 */
const LOCK_AFTER_MS = 600;
/** Ein so lange gehaltener Zeiger ohne Loslassen gilt als verloren (kein Klick mehr zu erwarten). */
const LOCK_STALE_MS = 15000;

export async function mount(root, api) {
  const els = new Map(); // id -> Knopf
  const byId = new Map(); // id -> Button-Daten
  const timers = new Set();
  let alertTimer = null;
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

  const alertText = el('p');
  const alertEl = el(
    'div',
    { class: 'alert', role: 'alert', hidden: true },
    icon('edge'),
    alertText,
    button('Meldung schließen', { variant: 'ghost', iconName: 'x', iconOnly: true, onclick: hideAlert }),
  );

  const groupsEl = el('div', { class: 'ctl-groups' });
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
  let renderTelemetry = () => {};
  const stateEls = new Map(); // id -> .key-state
  const availability = new Map(); // id -> true | false | null
  const logList = el('ul', { class: 'log', hidden: true });
  const logEmpty = el('p', { class: 'panel-body empty' }, 'Noch keine Eingaben.');
  const logPanel = panel({ idx: 'LOG', title: 'Rückmeldung', id: 'h-controls-log' }, logList, logEmpty);

  const grid0 = el('div', { class: 'controls-grid' }, groupsEl, logPanel);
  root.append(head, editbar, alertEl, grid0);

  function later(fn, ms) {
    const t = setTimeout(() => {
      timers.delete(t);
      fn();
    }, ms);
    timers.add(t);
    return t;
  }

  function hideAlert() {
    clearTimeout(alertTimer);
    alertTimer = null;
    alertEl.hidden = true;
  }

  /** Fehlermeldung zeigen. title: optional fett davor (z. B. Button-Name). autoHide: nach ALERT_MS ausblenden. */
  function showAlert(text, { title, autoHide = true } = {}) {
    alertText.replaceChildren(...(title ? [el('b', {}, title), ' '] : []), text);
    alertEl.hidden = false;
    clearTimeout(alertTimer);
    alertTimer = autoHide ? setTimeout(hideAlert, ALERT_MS) : null;
  }

  /** Fehler, der stehen bleibt, bis er geschlossen wird. */
  const showError = (err, title) => showAlert(err.message || String(err), { title, autoHide: false });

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

  function log(label, keySpec, ok) {
    const time = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    logList.prepend(
      el(
        'li',
        {},
        el('time', {}, time),
        el('span', {}, label, keySpec ? el('kbd', {}, keySpec) : null),
        el('span', { class: `st ${ok ? 'ok' : 'bad'}` }, ok ? 'Gesendet' : 'Fehler'),
      ),
    );
    while (logList.children.length > LOG_MAX) logList.lastElementChild.remove();
    logList.hidden = false;
    logEmpty.hidden = true;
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
  function refreshAvailability() {
    for (const [id, key] of els) {
      const unavailable = availability.get(id) === false;
      if (unavailable) key.setAttribute('aria-disabled', 'true');
      else key.removeAttribute('aria-disabled');
      const m = key.querySelector('.key-meta');
      m.textContent = unavailable ? 'nicht verfügbar' : keyMeta(byId.get(id));
      m.classList.toggle('na', unavailable);
    }
  }
  api.on('availability', (map) => {
    for (const [id, v] of Object.entries(map ?? {})) availability.set(id, v ?? null);
    refreshAvailability();
  });

  // ---- Telemetrie: Statuszeile, Instrumente, Zustand am Knopf ----
  async function setupTelemetry(data) {
    const led = el('i', { class: 'led' });
    const text = el('span');
    const statusEl = el('div', { class: 'tm-status', role: 'status' }, led, text);
    const grid = el('div', { class: 'inst-grid' });
    const instPanel = panel({ idx: 'TM', title: 'Instrumente', id: 'h-controls-inst' }, el('div', { class: 'panel-body' }, grid));
    head.after(statusEl);
    alertEl.after(instPanel);
    // Schiffsansicht: Knopfleiste zieht in das Panel um
    const ship = createShipView();
    ship.keysSlot.append(groupsEl);
    grid0.prepend(ship.el);

    renderTelemetry = () => {
      const snap = snapshot ?? { source: data.telemetry, status: 'searching', reason: 'Warte auf Daten', state: {}, hz: 0 };
      const st = statusLine(snap);
      statusEl.className = `tm-status is-${st.tone}`;
      text.textContent = st.text;
      grid.replaceChildren(
        ...instrumentRows(snap).map((r) =>
          el('div', { class: `inst tone-${r.tone}${r.stale ? ' is-stale' : ''}` }, el('span', { class: 'inst-label' }, r.label), el('span', { class: 'inst-value' }, r.value)),
        ),
      );
      ship.update(snap);
      for (const [id, node] of stateEls) {
        const s = buttonState(byId.get(id), snap);
        node.className = `key-state tone-${s?.tone ?? 'unknown'}`;
        node.textContent = s?.text ?? 'unbekannt';
      }
    };

    try {
      snapshot = applyMessage(null, await api.get('/api/controls/telemetry'));
    } catch (err) {
      snapshot = { source: data.telemetry, status: 'error', reason: err.message || String(err), state: {}, hz: 0 };
    }
    renderTelemetry();
    api.on('telemetry', (msg) => {
      snapshot = applyMessage(snapshot, msg);
      renderTelemetry();
    });
  }

  // ---- Sperre für Finger und Mausknöpfe, die beim Bearbeiten aufgesetzt wurden (siehe LOCK_AFTER_MS) ----
  const lockedPointers = new Map(); // pointerId -> Zeitpunkt des Aufsetzens
  let lockUntil = 0;
  const onLockDown = (e) => {
    if (editing) lockedPointers.set(e.pointerId, performance.now());
    else lockedPointers.delete(e.pointerId); // derselbe Zeiger kann nicht zweimal unten sein: alter Eintrag ist erledigt
  };
  const onLockUp = (e) => {
    if (lockedPointers.delete(e.pointerId)) lockUntil = performance.now() + LOCK_AFTER_MS;
  };
  window.addEventListener('pointerdown', onLockDown, true);
  window.addEventListener('pointerup', onLockUp, true);
  window.addEventListener('pointercancel', onLockUp, true);
  function gestureLocked() {
    const now = performance.now();
    for (const [id, t] of lockedPointers) if (now - t > LOCK_STALE_MS) lockedPointers.delete(id);
    return lockedPointers.size > 0 || now < lockUntil;
  }

  // ---- Layout: Gruppen und Knöpfe ----
  /** Einziger Weg zu einem Tastendruck: nie beim Bearbeiten oder Speichern, bei offenem Dialog oder gesperrtem Zeiger. */
  function press(b) {
    if (editing || saving || document.querySelector('dialog[open]') || gestureLocked()) return;
    if (availability.get(b.id) === false) {
      showAlert('Diese Aktion ist im Spiel gerade nicht verfügbar', { title: b.label });
      blink(b.id, 'failed', FAILED_MS);
    } else if (!api.send('press', { id: b.id })) {
      showAlert('Keine Verbindung zum PC', { title: b.label });
      blink(b.id, 'failed', FAILED_MS);
      log(b.label, logSpec(b), false);
    }
  }

  const keyMeta = (b) => (b.hold ? `Halten · ${fmtDec(b.hold / 1000, 1)} s` : (b.note ?? ''));

  function keyEl(b) {
    const action = driverName === 'game-action' && b.action;
    const cap = action || b.key || 'Taste fehlt';
    const state = telemetryOn && b.state ? el('span', { class: 'key-state' }) : null;
    const key = el(
      'button',
      {
        type: 'button',
        class: 'key',
        'data-id': b.id,
        'aria-label': editing ? `${b.label} ändern` : `${b.label}, ${action ? `Aktion ${action}` : b.key ? `Taste ${b.key}` : 'Taste fehlt'}${b.hold ? ', wird gehalten' : ''}`,
        'data-f': `k:${b.id}`,
        onclick: () => (editing ? editButton(b.id) : press(b)),
      },
      editing ? el('span', { class: 'grip', 'aria-hidden': 'true' }) : null,
      el('span', { class: 'key-top' }, icon(b.icon ?? 'key', 'l'), el('span', { class: action ? 'keycap keycap-action' : `keycap${b.key ? '' : ' missing'}` }, cap)),
      el('span', { class: 'key-label' }, b.label, state),
      el('span', { class: `key-meta${b.hold ? ' hold' : ''}` }, keyMeta(b)),
    );
    els.set(b.id, key);
    if (state) stateEls.set(b.id, state);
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
    return panel({ idx: g.code, title: g.label, id: `h-ctl-${g.id}`, actions: tools }, el('div', { class: 'keys', 'data-group': g.id }, g.buttons.map(keyEl), add));
  }

  function render() {
    const shown = editing ? draft : layout;
    const focused = document.activeElement?.dataset?.f; // Fokus über das Neuzeichnen retten (Tastaturbedienung)
    for (const m of [els, byId, stateEls]) m.clear();
    for (const g of shown.groups) for (const b of g.buttons) byId.set(b.id, b);
    const [first, ...rest] = shown.groups.map(groupEl);
    groupsEl.replaceChildren(
      ...(first ? [first] : editing ? [] : [el('p', { class: 'empty' }, 'Keine Knöpfe. Über „Bearbeiten“ Gruppen und Knöpfe anlegen.')]),
      ...(rest.length ? [el('div', { class: 'ctl-rest' }, rest)] : []),
      ...(editing ? [el('button', { type: 'button', class: 'g-add', 'data-f': 'g-add', onclick: () => editGroup(null) }, icon('plus'), 'Gruppe')] : []),
    );
    if (focused) groupsEl.querySelector(`[data-f="${CSS.escape(focused)}"]`)?.focus();
    grid0.classList.toggle('editing', editing);
    editbar.hidden = !editing;
    editBtn.hidden = editing;
    renderTelemetry();
    refreshAvailability();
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
    lockUntil = performance.now() + LOCK_AFTER_MS;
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
      else {
        showError(err, failTitle);
        alertEl.scrollIntoView({ block: 'center' }); // „Fertig“ ist auch weiter unten erreichbar, die Meldung steht oben
      }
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
    if (telemetryOn) await setupTelemetry(data);
    loaded = true;
    takeLayout(early ?? data);
  } catch (err) {
    loaded = true;
    showError(err, 'Fehler'); // ohne Layout ist die Seite leer
  }

  return () => {
    detachDrag?.();
    closeDialog();
    window.removeEventListener('pointerdown', onLockDown, true);
    window.removeEventListener('pointerup', onLockUp, true);
    window.removeEventListener('pointercancel', onLockUp, true);
    clearTimeout(alertTimer);
    for (const t of timers) clearTimeout(t);
    timers.clear();
  };
}
