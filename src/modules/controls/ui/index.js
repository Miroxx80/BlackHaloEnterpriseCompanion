import { el, chip, pageHead, button } from '/ui.js';
import { applyMessage, buttonState } from './telemetryView.js';
import { confirmDialog, closeDialog } from './dialogs.js';
import { createPressLock } from './pressLock.js';
import { createUnloadGuard } from './unloadGuard.js';
import { createFeedback } from './feedback.js';
import { createTelemetryPanels } from './telemetryPanels.js';
import { createCanvas } from './canvas.js';
import { createEditor } from './editor.js';
import { keyButton, keyMeta, tool, withGuard } from './tiles.js';
import { createCharge } from './charge.js';

const FLASH_MS = 220;
const FAILED_MS = 700;
const NO_CONNECTION = 'Keine Verbindung zum PC. Deine Änderungen sind noch da, versuch es gleich noch einmal.';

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

  const feedback = createFeedback({ onUncover: () => pressLock.release() });
  const { alertEl, logEl, add: log, showAlert, showError, hideAlert } = feedback;

  const emptyEl = el('p', { class: 'empty', hidden: true }, 'Keine Knöpfe. Über „Bearbeiten“ Ordner und Knöpfe anlegen.');
  // Fläche und Bearbeiten, beide entstehen mit dem ersten Layout
  let canvas = null;
  let editor = null;
  const isEditing = () => Boolean(editor?.active());
  let original = { version: 2, items: [] }; // Stand des Servers; den Entwurf hält editor.js
  let rev = 0;
  let templateKeys = {};
  let loaded = false;
  let early = null; // Layout, das vor dem Ende des Seitenaufbaus eintrifft: ist neuer als die erste GET-Antwort
  let received = 0; // zählt Layouts vom Server, damit eine überholte GET-Antwort verworfen wird
  let baseRev = null; // Stand, auf dem der Entwurf beruht: Gespeichert wird gegen ihn
  let saving = false;
  let conflict = null; // neuerer Stand vom Server während der Bearbeitung
  let reloadPending = false; // Treiber oder Telemetrie haben während der Bearbeitung gewechselt: danach neu laden
  let snapshot = null; // Telemetrie-Stand, nur bei telemetry !== 'off'
  let telemetryOn = false;
  const stateEls = new Map(); // id -> .key-state
  const availability = new Map(); // id -> true | false | null

  root.append(head, alertEl, emptyEl);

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

  // ---- Aufladen: Füllung, solange der PC eine Taste hält ----
  /** Füllung am Knopf beginnen oder nach dem Neuzeichnen an der richtigen Stelle fortsetzen. */
  function showCharge(id) {
    const key = els.get(id);
    const fill = charge.progress(id);
    if (!key || !fill) return; // Ordner eingeklappt: keyEl holt es beim Aufklappen nach
    key.classList.remove('charging');
    key.style.setProperty('--charge-ms', `${fill.ms}ms`);
    key.style.setProperty('--charge-at', `${-Math.round(fill.elapsed)}ms`);
    void key.offsetWidth; // Animation neu starten, wenn dieselbe Taste gleich noch einmal gehalten wird
    key.classList.add('charging');
  }
  const charge = createCharge({ show: showCharge, hide: (id) => els.get(id)?.classList.remove('charging') });
  api.on('charge', ({ id, ms } = {}) => {
    if (!(ms > 0)) charge.stop(id);
    else if (!isEditing()) charge.start(id, ms);
  });

  // ---- Rückmeldung vom PC ----
  const usesActions = () => driverName === 'game-action';
  const logSpec = (b) => (b?.action && usesActions() ? b.action : b?.key);
  api.on('pressed', ({ id, label } = {}) => {
    const b = byId.get(id);
    charge.finish(id, () => blink(id, 'flash', FLASH_MS));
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

  const pressLock = createPressLock({ isEditing });
  const unloadGuard = createUnloadGuard();
  api.beforeLeave((signal) => editor?.mayLeave(signal) ?? true);

  /** Die Seite passt nicht mehr zum Server: ohne Nachfrage des Browsers neu laden, sonst bliebe sie so stehen. */
  function reloadPage() {
    unloadGuard.release();
    location.reload();
  }

  // ---- Layout: Ordner und Knöpfe ----
  /** Einziger Weg zu einem Tastendruck: nie beim Bearbeiten oder Speichern, bei offenem Dialog oder gesperrtem Zeiger. */
  function press(b) {
    if (isEditing() || saving || document.querySelector('dialog[open]') || pressLock.locked()) return;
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
    const editing = isEditing();
    const { key, stateEl } = keyButton(b, {
      action: usesActions(),
      editing,
      showState: telemetryOn,
      onclick: () => (editing ? editor.openButton(b.id, null) : press(b)),
    });
    els.set(b.id, key);
    if (stateEl) stateEls.set(b.id, stateEl);
    else stateEls.delete(b.id);
    showAvailability(b.id);
    showState(b.id);
    showCharge(b.id); // beim Bearbeiten läuft keine, siehe startEdit
    const node = editing
      ? el('div', { class: 'k-edit' }, key, el('span', { class: 'k-tools' },
        tool('wrench', `${b.label} ändern`, () => editor.openButton(b.id, null)),
        tool('trash', `${b.label} löschen`, () => editor.remove({ type: 'button', id: b.id }))))
      : key;
    return withGuard(b, node);
  }

  const folderTools = ({ id, label }) => [
    tool('plus', `Knopf in ${label} anlegen`, () => editor.openButton(null, id)),
    tool('wrench', `Ordner ${label} ändern`, () => editor.openFolder(id)),
    tool('trash', `Ordner ${label} löschen`, () => editor.remove({ type: 'folder', id })),
  ];
  const panelTools = ({ id }) => [tool('trash', 'Panel löschen', () => editor.remove({ type: 'panel', id }))];

  const buttonsOf = (v2) => v2.items.flatMap((i) => (i.type === 'folder' ? i.buttons : i.type === 'button' ? [i] : []));

  /** now: sofort zeichnen, siehe canvas.js. */
  function render(now) {
    const editing = isEditing();
    const layout = editing ? editor.draft() : original;
    byId.clear();
    for (const b of buttonsOf(layout)) byId.set(b.id, b);
    editBtn.hidden = editing;
    emptyEl.hidden = editing || layout.items.some((i) => i.type !== 'panel');
    canvas.render(layout, editing, editing || now);
    unloadGuard.set(editor.dirty());
  }

  // ---- Bearbeitungsmodus ----
  function showConflict(d) {
    conflict = d;
    editor.setConflict(Boolean(d));
  }

  function startEdit() {
    baseRev = rev;
    conflict = null;
    charge.clear();
    editor.start(original);
  }

  /** Modus verlassen; d: neuer Stand vom Server (sonst bleibt das bisherige Layout). */
  function stopEdit(d) {
    const focused = document.activeElement;
    const refocus = focused === document.body || editor.bar.contains(focused); // beim Speichern ist die Leiste gesperrt und der Fokus schon weg
    editor.stop();
    conflict = null;
    pressLock.release();
    if (d) setLayout(d);
    render(true);
    if (refocus) editBtn.focus({ preventScroll: true }); // die Leiste klebt oben: nicht an den Seitenanfang springen
    if (reloadPending) sync();
  }

  function resolveConflict(reload) {
    const d = conflict;
    showConflict(null);
    setLayout(d);
    baseRev = d.rev;
    if (reload) return editor.load(original);
    editor.rebase(original); // „Fertig“ ersetzt jetzt diesen Stand
    render();
  }

  /** Layout ändern (request) und den Modus verlassen; währenddessen keine weiteren Änderungen. */
  async function commit(request, failTitle) {
    if (saving) return;
    saving = canvas.el.inert = editor.bar.inert = true;
    hideAlert();
    try {
      stopEdit(await request());
    } catch (err) {
      if (err.status === 409 && err.body?.layout) showConflict(err.body);
      else showError(err.network ? new Error(NO_CONNECTION) : err, failTitle);
    } finally {
      saving = canvas.el.inert = editor.bar.inert = false;
      if (isEditing() && document.activeElement === document.body) editor.bar.focus({ preventScroll: true });
    }
  }

  const save = () => commit(() => api.put('/api/controls/layout', { layout: editor.draft(), rev: baseRev }), 'Nicht gespeichert');

  async function resetLayout() {
    if (!(await confirmDialog('Ordner, Knöpfe und alle Plätze auf die Standard-Vorlage zurücksetzen? Eigene Änderungen gehen verloren.', 'Zurücksetzen'))) return;
    await commit(() => api.del('/api/controls/layout'), 'Nicht zurückgesetzt');
  }

  function setLayout(d) {
    original = d.layout;
    rev = d.rev;
    availability.clear();
    for (const [id, v] of Object.entries(d.available ?? {})) availability.set(id, v ?? null);
  }

  function takeLayout(d) {
    setLayout(d);
    render();
  }

  function onRemoteLayout(d) {
    if (!loaded) early = d;
    else if (!isEditing() || saving) takeLayout(d);
    else if (rev === baseRev && JSON.stringify(d.layout) === JSON.stringify(original)) rev = baseRev = d.rev; // nur neu gestarteter Server
    else if (d.rev !== baseRev) showConflict(d);
  }
  api.on('layout', (d) => {
    if (loaded && !canvas) return reloadPage(); // der Seitenaufbau war gescheitert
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
      if (loaded && (data.profile !== profile || (otherSetup && !isEditing()))) return reloadPage();
      reloadPending = loaded && otherSetup;
      if (seen === received) onRemoteLayout(data); // sonst kam inzwischen ein neuerer Stand
    } catch (err) {
      if (loaded) showError(err, 'Layout nicht neu geladen');
    }
  }
  api.onConnect(() => {
    charge.clear(); // Abbruch oder Ende können verpasst sein
    sync();
  });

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
      folderTools,
      panelTools,
    });
    editor = createEditor({
      canvas,
      feedback,
      telemetry: () => telemetryOn,
      withAction: () => profile === 'ptu',
      usesActions,
      templateKeys: () => templateKeys,
      onChange: render,
      onSave: save,
      onCancel: () => stopEdit(conflict),
      onReset: resetLayout,
      onResolve: resolveConflict,
    });
    alertEl.before(editor.bar);
    root.append(canvas.el);
    loaded = true;
    takeLayout(early ?? data);
  } catch (err) {
    loaded = true;
    showError(err, 'Fehler'); // ohne Layout ist die Seite leer
  }

  return () => {
    closeDialog();
    unloadGuard.release();
    editor?.stop();
    canvas?.destroy();
    pressLock.destroy();
    charge.clear();
    feedback.destroy();
    for (const t of timers) clearTimeout(t);
    timers.clear();
  };
}
