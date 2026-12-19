import { el, icon, chip, pageHead, button } from '/ui.js';
import { applyMessage, buttonState, isLive } from './telemetryView.js';
import { confirmDialog, closeDialog, nameDialog, autoSwitchDialog } from './dialogs.js';
import {
  SITUATIONS, situationOf, pickLayout, createSwitcher, readAutoSwitch, storeAutoSwitch, pageSituation, pickPage, readAutoPage, storeAutoPage,
} from './autoSwitch.js';
import { createPressLock } from './pressLock.js';
import { createUnloadGuard } from './unloadGuard.js';
import { createFeedback } from './feedback.js';
import { createTelemetryPanels } from './telemetryPanels.js';
import { createCanvas } from './canvas.js';
import { gaugeNode } from './gauge.js';
import { createEditor } from './editor.js';
import { createDeckCanvas } from './deck/canvas.js';
import { createDeckEditor } from './deck/editor.js';
import { isDeck } from './deck/model.js';
import { buttonsOfDeck } from './deck/view.js';
import { keyButton, keyMeta, tool, withGuard } from './tiles.js';
import { createCharge } from './charge.js';
import { draftFor, fitLayout } from './arrange.js';
import { STANDARD, LAYOUTS_URL, layoutUrl, createArrivals, readChoice, storeChoice, freeName, screenName, manageLayouts } from './presets.js';

const QUEUE_FULL = 'Zu viele Eingaben auf einmal'; // wie in index.ts
const FLASH_MS = 220;
const FAILED_MS = 700;
const LOST_DRAFT = 'bh-controls-draft-lost'; // sessionStorage: Beim Neuladen nach einem Profilwechsel ging ein Entwurf verloren
const DECK_HINT = 'bh-controls-deck-hint'; // localStorage: Hinweis auf das Deck geschlossen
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
  const layoutsBtn = button('Layouts', { iconName: 'module', onclick: openLayouts });
  const layoutSel = el('select', { class: 'select layout-select', 'aria-label': 'Gezeigtes Layout', onchange: () => switchByHand(layoutSel.value) });
  layoutSel.hidden = layoutsBtn.hidden = editBtn.hidden = true;
  const autoBtn = button('Auto-Seite', { iconName: 'swap', title: 'Die Seite folgt der Situation im Spiel', onclick: toggleAutoPage });
  const fullBtn = button('Vollbild', { iconName: 'expand', onclick: () => setFull(!document.body.classList.contains('deck-full')) });
  autoBtn.classList.add('auto-page');
  autoBtn.hidden = fullBtn.hidden = true;
  const head = pageHead(api, { title: 'Controls', actions: [layoutSel, autoBtn, fullBtn, layoutsBtn, editBtn] });
  const meta = el('div', { class: 'page-meta' });

  const feedback = createFeedback({ onUncover: () => pressLock.release() });
  const { alertEl, logEl, add: log, showAlert, showError, hideAlert, isSticky } = feedback;

  const emptyEl = el('p', { class: 'empty', hidden: true }, 'Keine Knöpfe. Über „Bearbeiten“ Ordner und Knöpfe anlegen.');
  // Fläche und Bearbeiten, beide entstehen mit dem ersten Layout
  let canvas = null;
  let freeEditor = null;
  // Das Deck hat eine eigene Fläche und einen eigenen Editor, der Rest der Seite ist gleich
  let deck = null;
  let deckEditor = null;
  let deckTemplate = null; // Vorlage, für „Auf Vorlage zurücksetzen“
  const onDeck = () => isDeck(original);
  const editorNow = () => (onDeck() ? deckEditor : freeEditor);
  const isEditing = () => Boolean(freeEditor?.active() || deckEditor?.active());
  let preset = STANDARD; // gezeigtes Layout, zu ihm gehören original, rev, byId und availability
  let presets = []; // alle Layouts: { id, name }
  let presetName = ''; // bleibt nach dem Löschen des gezeigten Layouts stehen
  let lists = 0; // zählt Listen vom Server, damit eine überholte Antwort keine neuere ersetzt
  let connects = 0; // zählt Verbindungen: Dazwischen können Meldungen fehlen
  let switching = null; // laufender Wechsel des Layouts, nur der letzte gilt
  let left = false; // Seite verlassen
  let original = { version: 2, items: [] }; // Stand des Servers; den Entwurf hält editor.js
  let rev = 0;
  let templateKeys = {};
  let loaded = false;
  const arrivals = createArrivals(); // Layouts vom Server: Eine überholte Antwort zeigt nie einen alten Stand
  let baseRev = null; // Stand, auf dem der Entwurf beruht: Gespeichert wird gegen ihn
  let saving = false;
  let conflict = null; // neuerer Stand vom Server während der Bearbeitung
  let reloadPending = false; // Treiber oder Telemetrie haben während der Bearbeitung gewechselt: danach neu laden
  let snapshot = null; // Telemetrie-Stand, nur bei telemetry !== 'off'
  let telemetryOn = false;
  const stateEls = new Map(); // id -> .key-state
  const gauges = new Map(); // id -> update(snapshot) der gezeigten Anzeige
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
    if (onDeck()) return cls === 'failed' ? deck?.failed(id) : deck?.done(id);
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
    if (onDeck()) return fill && deck?.setCharging(id, true, fill);
    if (!key || !fill) return; // Ordner eingeklappt: keyEl holt es beim Aufklappen nach
    key.classList.remove('charging');
    key.style.setProperty('--charge-ms', `${fill.ms}ms`);
    key.style.setProperty('--charge-at', `${-Math.round(fill.elapsed)}ms`);
    void key.offsetWidth; // Animation neu starten, wenn dieselbe Taste gleich noch einmal gehalten wird
    key.classList.add('charging');
  }
  const charge = createCharge({ show: showCharge, hide: (id) => (onDeck() ? deck?.setCharging(id, false) : els.get(id)?.classList.remove('charging')) });
  // Alle Meldungen gehen an alle Geräte, und dieselbe ID kann in jedem Layout ein anderer Knopf sein
  const isShown = (d) => d?.preset === preset;
  api.on('charge', (d) => {
    if (!isShown(d)) return;
    const { id, ms } = d;
    if (!(ms > 0)) charge.stop(id);
    else if (!isEditing()) charge.start(id, ms);
  });

  // ---- Rückmeldung vom PC ----
  const usesActions = () => driverName === 'game-action';
  const logSpec = (b) => (b?.action && usesActions() ? b.action : b?.key);
  api.on('pressed', (d) => {
    const { id, label } = d ?? {};
    if (!isShown(d)) return log(label ?? id ?? 'Unbekannt', undefined, true);
    const b = byId.get(id);
    charge.finish(id, () => blink(id, 'flash', FLASH_MS));
    log(b?.label ?? label ?? id ?? 'Unbekannt', logSpec(b), true);
  });
  api.on('error', (d) => {
    if (!isShown(d)) return log('Eingabe', undefined, false); // gedrückt und sofort das Layout gewechselt
    const { id, message } = d;
    const b = id ? byId.get(id) : undefined;
    const full = onDeck() && message === QUEUE_FULL;
    showAlert(full ? 'Es warten schon mehrere Drücke auf das Spiel. Kurz warten, dann noch einmal drücken.' : message ?? 'Unbekannter Fehler', { title: b?.label });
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
  api.on('availability', (d) => {
    arrivals.availability(d);
    if (!isShown(d)) return;
    for (const [id, v] of Object.entries(d.available ?? {})) availability.set(id, v ?? null);
    for (const id of els.keys()) showAvailability(id);
    deck?.paint();
  });

  // ---- Telemetrie: Statuszeile, Instrumente, Schiffsansicht, Zustand am Knopf ----
  function showState(id) {
    const node = stateEls.get(id);
    if (!node) return;
    const s = buttonState(byId.get(id), snapshot);
    node.className = `key-state tone-${s?.tone ?? 'unknown'}`;
    node.textContent = s?.text ?? 'unbekannt';
  }

  let showStatus = () => {};
  async function setupTelemetry(data) {
    const panels = createTelemetryPanels(data.telemetry);
    head.after(panels.statusEl);
    // Im Deck steht der Zustand auf den Kacheln. Die Zeile kommt nur, wenn etwas zu tun ist
    showStatus = () => (panels.statusEl.hidden = onDeck() && !snapshot?.notice && snapshot?.status !== 'error');
    const showSnapshot = () => {
      panels.update(snapshot);
      showStatus();
      for (const id of stateEls.keys()) showState(id);
      for (const update of gauges.values()) update(snapshot);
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
      autoStep();
    });
    return panels;
  }

  // ---- Automatisch wechseln: nur die Ansicht. Führt nur über switchTo, nie zu press() oder zum Treiber ----
  const switcher = createSwitcher();
  let auto = { enabled: false, map: {} }; // nach dem Laden aus readAutoSwitch
  let autoTimer = null;

  // Im Deck zusätzlich die Seite. Ein eingestelltes anderes Layout geht vor
  const pager = createSwitcher();
  let autoPage = true; // nach dem Laden aus readAutoPage

  function autoStep() {
    clearTimeout(autoTimer);
    timers.delete(autoTimer);
    autoTimer = null;
    if (!telemetryOn || !loaded || !canvas || left) return;
    const now = performance.now();
    const isBlocked = () => isEditing() || saving || Boolean(editorNow()?.dirty()) || Boolean(switching) || Boolean(document.querySelector('dialog[open]'));
    const waits = [];
    if (auto.enabled) {
      const situation = switcher.step({ situation: situationOf(snapshot), live: isLive(snapshot), blocked: isBlocked(), now });
      if (situation) autoSwitchTo(situation); // setzt switching, das hält das Blättern auf
      waits.push(switcher.wait(now));
    }
    if (autoPage && onDeck()) {
      const situation = pager.step({ situation: pageSituation(snapshot), live: isLive(snapshot), blocked: isBlocked() || deck.isBusy(), now });
      if (situation) autoPageTo(situation);
      waits.push(pager.wait(now));
    }
    const wait = Math.min(...waits.filter((w) => w !== null));
    if (Number.isFinite(wait)) autoTimer = later(autoStep, wait);
  }

  // Situation, zu der die gezeigte Seite gehört: Neu laden soll eine von Hand gewählte Seite nicht überblättern
  const situationKey = () => `bh-controls-deck-situation-${profile}-${preset}`;
  function storeSituation() {
    try {
      sessionStorage.setItem(situationKey(), pager.applied() ?? '');
    } catch { /* Speicher nicht verfügbar */ }
  }
  function readSituation() {
    try {
      return sessionStorage.getItem(situationKey()) || null;
    } catch {
      return null;
    }
  }

  function autoPageTo(situation) {
    storeSituation();
    const page = pickPage(situation, snapshot, original.pages.map((p) => p.id));
    if (!page || !deck.show(page) || isSticky()) return;
    showAlert(`Seite: ${original.pages.find((p) => p.id === page).label} (automatisch)`, { info: true });
  }
  function onPageByHand() {
    pager.manual();
    storeSituation();
  }
  function showAutoPage() {
    autoBtn.setAttribute('aria-pressed', String(autoPage));
  }
  function toggleAutoPage() {
    autoPage = !autoPage;
    storeAutoPage(profile, autoPage);
    showAutoPage();
    if (autoPage) pager.reset(); // gleich zur jetzigen Situation blättern
    autoStep();
  }

  // ---- Vollbild: nur die Deck-Fläche, ohne Navigation ----
  function setFull(on) {
    document.body.classList.toggle('deck-full', on);
    fullBtn.setAttribute('aria-pressed', String(on));
    setMenu(false);
    // Nicht jedes Gerät kann es (iPhone): Dann fehlt nur die Leiste des Browsers nicht
    if (on) document.documentElement.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
  const onFullscreen = () => !document.fullscreenElement && document.body.classList.contains('deck-full') && setFull(false);
  document.addEventListener('fullscreenchange', onFullscreen);
  /** Handy quer: Die Kopfzeile liegt über dem Deck und kommt nur auf Wunsch. */
  function setMenu(on) {
    document.body.classList.toggle('deck-bar', on);
  }
  const onOutside = (e) => !head.contains(e.target) && !e.target.closest?.('.deck-menu') && setMenu(false);
  document.addEventListener('pointerdown', onOutside);

  async function autoSwitchTo(situation) {
    const id = pickLayout(situation, auto.map, presets);
    if (!id || id === preset) return;
    // Eine Meldung, die stehen bleiben soll, hat der Nutzer vielleicht noch nicht gelesen: Der Hinweis entfällt dann
    if (await switchTo(id, { auto: true }) && !left && preset === id && !isSticky()) showAlert(`Layout: ${presetName} (automatisch)`, { info: true });
  }

  /** Von Hand gewählt: bleibt, bis sich die Situation ändert. */
  function switchByHand(id) {
    switcher.manual();
    return switchTo(id);
  }

  async function openAutoSwitch() {
    const result = await autoSwitchDialog({ situations: SITUATIONS, presets, settings: auto });
    if (!result || left) return;
    if (result.enabled && !auto.enabled) switcher.reset(); // gleich zur jetzigen Situation wechseln
    auto = result;
    storeAutoSwitch(profile, auto);
    autoStep();
  }

  const pressLock = createPressLock({ isEditing });
  const unloadGuard = createUnloadGuard();
  api.beforeLeave((signal) => editorNow()?.mayLeave(signal) ?? true);

  /** Die Seite passt nicht mehr zum Server: ohne Nachfrage des Browsers neu laden, sonst bliebe sie so stehen. */
  function reloadPage() {
    unloadGuard.release();
    location.reload();
  }

  /** Das Tool läuft mit einem anderen Profil, der Entwurf gehört nicht dazu. Dass er weg ist, sagt die Seite nach dem Neuladen. */
  function reloadForProfile() {
    if (editorNow()?.dirty()) {
      try {
        sessionStorage.setItem(LOST_DRAFT, '1');
      } catch { /* Speicher nicht verfügbar */ }
    }
    reloadPage();
  }

  function tellLostDraft() {
    try {
      if (!sessionStorage.getItem(LOST_DRAFT)) return;
      sessionStorage.removeItem(LOST_DRAFT);
    } catch {
      return; // Speicher nicht verfügbar
    }
    showAlert('Das Tool läuft jetzt mit einem anderen Profil. Deine Änderungen am Layout wurden nicht gespeichert.', { autoHide: false });
  }

  // ---- Layout: Ordner und Knöpfe ----
  /**
   * Einziger Weg zu einem Tastendruck: nie beim Bearbeiten oder Speichern, bei offenem Dialog oder gesperrtem Zeiger. from: Layout, für das der Knopf
   * gezeichnet ist. ms: so lange war eine Deck-Kachel mit press "held" gedrückt. Liefert, ob gesendet wurde.
   */
  function press(b, from, ms) {
    if (isEditing() || saving || document.querySelector('dialog[open]')) return false;
    // Die Fläche zeichnet während eines Klicks nicht neu: b ist der gezeigte Stand, der Server sendet schon den neuen.
    const now = byId.get(b.id);
    const changed = from !== preset || !now || now.key !== b.key || now.hold !== b.hold || now.action !== b.action || now.held !== b.held;
    const locked = pressLock.locked();
    // Erst nach diesem Klick liegt der neue Knopf unter dem Finger: Der zweite Tipp eines Doppeltipps darf ihn nicht auslösen
    if (changed) pressLock.release();
    if (locked) return false;
    if (changed) {
      showAlert(`${from === preset ? 'Belegung wurde gerade geändert' : 'Gezeigt wird jetzt ein anderes Layout'}, bitte noch einmal drücken`, { title: b.label });
      render(true);
    } else if (availability.get(b.id) === false) {
      showAlert('Diese Aktion ist im Spiel gerade nicht verfügbar', { title: b.label });
      blink(b.id, 'failed', FAILED_MS);
    } else if (!api.send('press', { id: b.id, preset, ...(ms === undefined ? {} : { ms }) })) {
      showAlert('Keine Verbindung zum PC', { title: b.label });
      blink(b.id, 'failed', FAILED_MS);
      log(b.label, logSpec(b), false);
    } else return true;
    return false;
  }

  function keyEl(b) {
    const editing = isEditing();
    const from = preset;
    const { key, stateEl } = keyButton(b, {
      action: usesActions(),
      editing,
      showState: telemetryOn,
      onclick: () => (editing ? freeEditor.openButton(b.id, null) : press(b, from)),
    });
    els.set(b.id, key);
    if (stateEl) stateEls.set(b.id, stateEl);
    else stateEls.delete(b.id);
    showAvailability(b.id);
    showState(b.id);
    showCharge(b.id); // beim Bearbeiten läuft keine, siehe startEdit
    const node = editing
      ? el('div', { class: 'k-edit' }, key, el('span', { class: 'k-tools' },
        tool('wrench', `${b.label} ändern`, () => freeEditor.openButton(b.id, null)),
        tool('trash', `${b.label} löschen`, () => freeEditor.remove({ type: 'button', id: b.id }))))
      : key;
    return withGuard(b, node);
  }

  /** Anzeige: nur Wert, kein Weg zu press(). Ohne Telemetrie bleibt snapshot null, sie zeigt dann „–“. */
  function gaugeEl(g) {
    const editing = isEditing();
    const { node, update } = gaugeNode(g, { editing, onEdit: () => freeEditor.openGauge(g.id) });
    gauges.set(g.id, update);
    update(snapshot);
    return editing
      ? el('div', { class: 'k-edit' }, node, el('span', { class: 'k-tools' },
        tool('wrench', `${g.label} ändern`, () => freeEditor.openGauge(g.id)),
        tool('trash', `${g.label} löschen`, () => freeEditor.remove({ type: 'gauge', id: g.id }))))
      : node;
  }

  const folderTools = ({ id, label }) => [
    tool('plus', `Knopf in ${label} anlegen`, () => freeEditor.openButton(null, id)),
    tool('wrench', `Ordner ${label} ändern`, () => freeEditor.openFolder(id)),
    tool('trash', `Ordner ${label} löschen`, () => freeEditor.remove({ type: 'folder', id })),
  ];
  const panelTools = ({ id }) => [tool('trash', 'Panel löschen', () => freeEditor.remove({ type: 'panel', id }))];

  const buttonsOf = (layout) => (isDeck(layout) ? buttonsOfDeck(layout) : layout.items.flatMap((i) => (i.type === 'folder' ? i.buttons : i.type === 'button' ? [i] : [])));

  /** now: sofort zeichnen, siehe canvas.js. */
  function render(now) {
    if (left) return; // eine Antwort kann nach dem Verlassen der Seite kommen
    const editing = isEditing();
    const layout = editing ? editorNow().draft() : original;
    const isOnDeck = isDeck(layout);
    byId.clear();
    for (const b of buttonsOf(layout)) byId.set(b.id, b);
    editBtn.hidden = layoutsBtn.hidden = editing;
    layoutSel.hidden = editing || presets.length < 2;
    layoutSel.value = preset;
    emptyEl.hidden = editing || isOnDeck || layout.items.some((i) => i.type !== 'panel');
    document.body.classList.toggle('deck-open', isOnDeck);
    canvas.el.hidden = isOnDeck;
    fullBtn.hidden = !isOnDeck || editing;
    autoBtn.hidden = !isOnDeck || editing || !telemetryOn;
    if (editing || !isOnDeck) setMenu(false);
    if (!isOnDeck && document.body.classList.contains('deck-full')) setFull(false);
    showStatus();
    showDeckHint();
    if (isOnDeck) deck.render(layout, editing, editing || now);
    else {
      deck.render(null);
      canvas.render(layout, editing, editing || now);
    }
    unloadGuard.set(editorNow().dirty());
  }

  // ---- Bearbeitungsmodus ----
  function showConflict(d) {
    conflict = d;
    editorNow().setConflict(Boolean(d));
  }

  function startEdit() {
    if (onDeck() && !deckTemplate) loadTemplate();
    baseRev = rev;
    conflict = null;
    charge.clear();
    setFull(false);
    editorNow().start(original);
  }

  /** Vorlage „Deck“ holen. Ohne Verbindung fehlt nur das Zurücksetzen. */
  async function loadTemplate() {
    const list = await api.get(`${LAYOUTS_URL}/templates`).then((d) => d.templates, () => []);
    deckTemplate = list.find((t) => isDeck(t.layout)) ?? null;
    if (!left && deckEditor?.active()) render();
    return deckTemplate;
  }

  /** Modus verlassen; d: neuer Stand vom Server (sonst bleibt das bisherige Layout). */
  function stopEdit(d) {
    const focused = document.activeElement;
    const editor = freeEditor.active() ? freeEditor : deckEditor;
    const refocus = focused === document.body || editor.bar.contains(focused); // beim Speichern ist die Leiste gesperrt und der Fokus schon weg
    editor.stop();
    conflict = null;
    pressLock.release();
    if (d) setLayout(d);
    render(true);
    if (refocus) editBtn.focus({ preventScroll: true }); // die Leiste klebt oben: nicht an den Seitenanfang springen
    if (reloadPending || isGone()) sync();
  }

  function resolveConflict(reload) {
    const d = conflict;
    if (isDeck(d.layout) !== onDeck()) return stopEdit(d); // andere Art von Layout: Der Entwurf passt nicht mehr
    showConflict(null);
    setLayout(d);
    baseRev = d.rev;
    if (reload) return editorNow().load(original);
    editorNow().rebase(original); // „Fertig“ ersetzt jetzt diesen Stand
    render();
  }

  /** run ausführen und währenddessen keine Drücke oder weiteren Änderungen zulassen. */
  async function exclusive(run) {
    if (saving) return;
    const seenConnects = connects;
    const { bar } = editorNow();
    saving = canvas.el.inert = deck.el.inert = bar.inert = true;
    try {
      await run();
    } finally {
      saving = canvas.el.inert = deck.el.inert = bar.inert = false;
      if (isEditing() && document.activeElement === document.body) editorNow().bar.focus({ preventScroll: true });
      // Beim Verbinden holte sync() noch das bisherige Layout: Zu einem gerade angelegten kann eine Meldung fehlen
      if (seenConnects !== connects && !left) sync();
    }
  }

  /** Layout ändern (request) und den Modus verlassen. */
  const commit = (request, failTitle) => exclusive(async () => {
    hideAlert();
    const since = arrivals.now();
    try {
      const d = arrivals.merge(await request(), since);
      if (!left) stopEdit(d);
    } catch (err) {
      if (left) return;
      if (err.status === 409 && err.body?.layout) showConflict(arrivals.merge(err.body, since));
      else showError(err.network ? new Error(NO_CONNECTION) : err, failTitle);
    }
  });

  const save = () => commit(async () => {
    const layout = editorNow().draft();
    try {
      return await api.put(layoutUrl(preset), { layout, rev: baseRev });
    } catch (err) {
      if (err.status !== 404) throw err;
      // Kennt der Server das Layout nicht, weil er jetzt das andere Profil hat, gehört der Entwurf dort nicht hin
      if ((await api.get(layoutUrl(preset))).profile !== profile) {
        reloadForProfile();
        throw new Error('Das Tool läuft jetzt mit einem anderen Profil.');
      }
      // Auf einem anderen Gerät gelöscht: Der Entwurf wird ein neues Layout
      return api.post(LAYOUTS_URL, { name: freeName(presetName, presets.filter((p) => p.id !== preset)), layout });
    }
  }, 'Nicht gespeichert');

  async function resetLayout() {
    if (!(await confirmDialog('Ordner, Knöpfe und alle Plätze auf die Standard-Vorlage zurücksetzen? Eigene Änderungen gehen verloren.', 'Zurücksetzen'))) return;
    await commit(() => api.del('/api/controls/layout'), 'Nicht zurückgesetzt');
  }

  // ---- Mehrere Layouts ----
  const isGone = () => !presets.some((p) => p.id === preset);

  function setPresets(list) {
    if (left) return;
    presets = list;
    layoutSel.replaceChildren(...list.map((p) => el('option', { value: p.id }, p.name)));
    layoutSel.value = preset;
    presetName = list.find((p) => p.id === preset)?.name ?? presetName;
    layoutSel.hidden = isEditing() || list.length < 2;
  }

  /** d: Antwort oder Meldung des Servers. Gehört sie zu einem anderen Layout, beginnt alles zu Knöpfen neu. */
  function setLayout(d) {
    if (left) return;
    if (!isShown(d)) {
      preset = d.preset;
      storeChoice(profile, preset);
      charge.clear();
      els.clear();
      stateEls.clear();
      gauges.clear();
      pressLock.release();
      if ([canvas, deck].some((c) => c.el.contains(document.activeElement))) document.activeElement.blur(); // sonst bekäme ein Knopf mit derselben ID den Fokus
      pager.reset(readSituation());
    }
    if (d.presets) setPresets(d.presets);
    original = d.layout;
    rev = d.rev;
    availability.clear();
    for (const [id, v] of Object.entries(d.available ?? {})) availability.set(id, v ?? null);
  }

  function takeLayout(d) {
    if (left) return;
    setLayout(d);
    autoStep();
    render(); // liegt ein Finger auf, erst nach seinem Klick: Der trifft so den alten Knopf (press lehnt ihn ab), nicht den neuen darunter
  }

  /** Neuer Stand des gezeigten Layouts. */
  function onRemoteLayout(d) {
    if (!isEditing() || saving) {
      takeLayout(d);
      if (conflict) conflict = { ...d, presets: undefined }; // scheitert das Speichern, gilt er weiter
    } else if (rev === baseRev && JSON.stringify(d.layout) === JSON.stringify(original)) { // neu gestarteter Server oder Änderung zurückgenommen
      rev = baseRev = d.rev;
      if (conflict) showConflict(null);
    } else if (d.rev !== baseRev) showConflict({ ...d, presets: undefined }); // bis zur Entscheidung kann eine neuere Liste kommen
  }
  api.on('layout', (d) => {
    if (loaded && !canvas) return reloadPage(); // der Seitenaufbau war gescheitert
    arrivals.layout(d);
    if (loaded && isShown(d)) onRemoteLayout(d);
  });

  const showGone = (name) => showAlert(
    isEditing() ? 'Das Layout wurde gelöscht. Dein Entwurf bleibt, „Fertig“ legt es neu an.' : 'Dieses Layout gibt es nicht mehr. Gezeigt wird jetzt „Standard“.',
    { title: name, autoHide: false },
  );
  /** Das gezeigte Layout ist gelöscht. */
  function onGone() {
    if (isEditing()) showGone(presetName);
    else if (!switching) sync(); // sonst entscheidet das Ende des Wechsels
  }
  api.on('layouts', (d) => {
    lists++;
    const before = isGone();
    setPresets(d.presets);
    if (loaded && canvas && !before && isGone() && !saving) onGone();
  });

  /**
   * Layout id vom Server holen und zeigen; liefert, ob es jetzt gezeigt wird. Gibt es id nicht mehr, kommt Standard.
   * isWanted(): Gilt die Anfrage noch, wenn die Antwort da ist? Wer inzwischen bearbeitet, behält sein Layout.
   */
  async function fetchLayout(id, failTitle, isWanted, name = presets.find((p) => p.id === id)?.name ?? presetName) {
    const since = arrivals.now();
    const seenList = lists;
    const seenConnects = connects;
    try {
      const answer = await api.get(layoutUrl(id));
      if (left) return false;
      // Tool mit anderem Profil neu gestartet: Der Entwurf gehört nicht dazu. Andere Einstellungen warten, bis er fertig ist.
      const otherSetup = answer.driver !== driverName || answer.telemetry !== telemetryKind;
      if (loaded && canvas && answer.profile !== profile) return reloadForProfile();
      if (loaded && (!canvas || (otherSetup && !isEditing()))) return reloadPage();
      reloadPending = loaded && otherSetup;
      const data = arrivals.merge(answer, since);
      if (!loaded || !isWanted()) return false; // beim Seitenaufbau holt ihn sich merge() dort
      if (seenList !== lists) data.presets = presets;
      // Inzwischen gelöscht, oder Meldungen gingen mit der Verbindung verloren: Die Antwort ist überholt
      if (seenConnects !== connects || !data.presets.some((p) => p.id === data.preset)) return fetchLayout(id, failTitle, isWanted, name);
      setPresets(data.presets);
      if (isGone() && !isEditing() && switching && id === preset) return false; // kein Umweg über Standard, der Wechsel läuft noch
      if (isShown(data)) onRemoteLayout(data);
      else if (!isEditing()) takeLayout(data);
      if (data.preset !== id && (!isEditing() || id === preset)) showGone(name);
      return preset === id;
    } catch (err) {
      if (loaded && !left) showError(err.network ? new Error('Keine Verbindung zum PC') : err, failTitle);
      return false;
    }
  }

  // Verbindung (neu) aufgebaut: verpasste Änderungen holen. Sonst zeigt z. B. das Handy noch die alte Taste, während
  // der Server schon die neue sendet.
  function sync() {
    const id = preset;
    return fetchLayout(id, 'Layout nicht neu geladen', () => preset === id);
  }
  api.onConnect(() => {
    connects++;
    charge.clear(); // Abbruch oder Ende können verpasst sein
    deck?.setOnline(true);
    deck?.reconnected();
    sync();
  });
  api.onDisconnect(() => {
    charge.clear();
    deck?.setOnline(false);
  });

  async function switchTo(id, { auto: byItself = false } = {}) {
    if (!byItself || !isSticky()) hideAlert();
    const mine = (switching = {});
    const ok = await fetchLayout(id, 'Layout nicht gewechselt', () => switching === mine);
    if (left || switching !== mine) return ok;
    switching = null;
    layoutSel.value = preset; // nach einem Fehler wieder das gezeigte
    if (isGone()) onGone();
    return ok;
  }

  /** Gerade angelegtes Layout zeigen, d: Antwort des Servers auf eine Anfrage vom Zeitpunkt since. */
  function takeNew(d, since) {
    switching = null; // ein laufender Wechsel ist überholt
    takeLayout(arrivals.merge(d, since));
  }

  /** Plätze für width, null: dieser Bildschirm. Was dort schon passend gezeigt wird, bleibt, wie es ist. */
  function arranged(layout, width) {
    if (isDeck(layout)) return layout; // passt sich jedem Bildschirm selbst an
    const view = canvas.view();
    if (width === null && !onDeck() && layout === original && view.mode === 'fixed' && view.scale === 1) return draftFor(layout, view, telemetryOn);
    return fitLayout(layout, width ?? freeWidth(), telemetryOn);
  }

  /** Breite der freien Fläche, auch wenn gerade ein Deck offen ist. */
  function freeWidth() {
    if (!onDeck()) return canvas.width();
    document.body.classList.remove('deck-open');
    canvas.el.hidden = false;
    const width = canvas.width();
    canvas.el.hidden = true;
    document.body.classList.add('deck-open');
    return width;
  }

  const createLayout = ({ name, content, width }) => exclusive(async () => {
    const since = arrivals.now();
    if (content !== 'standard') return takeNew(await api.post(LAYOUTS_URL, { name, layout: arranged(content === 'current' ? original : content, width) }), since);
    // Die Vorlage kennt nur der Server: ohne Plätze anlegen, dann anordnen. Geht das schief, ordnet die Seite wie sonst automatisch an
    const created = await api.post(LAYOUTS_URL, { name });
    if (left) return;
    try {
      takeNew({ ...created, ...(await api.put(layoutUrl(created.preset), { layout: arranged(created.layout, width), rev: created.rev })) }, since);
    } catch (err) {
      takeNew(created, since);
      if (!left) showError(err, 'Angelegt, aber nicht angeordnet');
    }
  });

  function openLayouts() {
    return manageLayouts({
      api,
      state: () => (left ? null : { presets, preset, width: freeWidth(), deck: onDeck() }),
      setPresets,
      switchTo: switchByHand,
      create: createLayout,
      showError,
      autoSwitch: telemetryOn ? openAutoSwitch : undefined,
    });
  }

  // ---- Einmaliger Hinweis auf das Deck ----
  let hintOpen = false;
  const hintEl = el('div', { class: 'note deck-hint', role: 'note', hidden: true },
    icon('module'),
    el('p', {}, el('b', {}, 'Neu: das Deck.'), ' Schalter, Anzeigen und Warnlampen als Kacheln auf festen Seiten. Es wird ein zusätzliches Layout, deine bisherigen bleiben, wie sie sind.'),
    button('Deck anlegen', { iconName: 'plus', onclick: addDeck }),
    button('Hinweis schließen', { variant: 'ghost', iconName: 'x', iconOnly: true, onclick: closeHint }));
  function showDeckHint() {
    hintEl.hidden = !hintOpen || isEditing() || onDeck() || presets.some((p) => p.kind === 'deck');
  }
  function closeHint() {
    hintOpen = false;
    hintEl.hidden = true;
    try {
      localStorage.setItem(DECK_HINT, '1');
    } catch { /* Speicher nicht verfügbar: kommt beim nächsten Mal wieder */ }
  }
  async function addDeck() {
    const template = deckTemplate ?? (await loadTemplate());
    if (left) return;
    if (!template) return showAlert('Keine Verbindung zum PC. Versuch es gleich noch einmal.');
    try {
      await createLayout({ name: freeName(template.name, presets), content: template.layout, width: null });
      closeHint();
    } catch (err) {
      if (!left) showError(err, 'Nicht angelegt');
    }
  }

  /** Aus dem Entwurf ein Layout für diesen Bildschirm machen und dort weiter bearbeiten. Das bisherige Layout bleibt, wie es ist. */
  function ownLayout() {
    return nameDialog({
      title: 'Eigenes Layout',
      text: `Deine Knöpfe kommen in ein neues Layout, das auf diesen Bildschirm passt. „${presetName}“ bleibt unverändert.`,
      name: freeName(screenName(canvas.width()), presets),
      okLabel: 'Anlegen',
      submit: (name) => exclusive(async () => {
        const since = arrivals.now();
        takeNew(await api.post(LAYOUTS_URL, { name, layout: fitLayout(freeEditor.draft(), canvas.width(), telemetryOn) }), since);
        if (left) return;
        hideAlert();
        startEdit();
      }),
    });
  }

  try {
    const seenList = lists;
    let since = arrivals.now();
    let data = await api.get(layoutUrl(STANDARD));
    driverName = data.driver;
    telemetryKind = data.telemetry;
    profile = data.profile;
    templateKeys = data.templateKeys ?? {};
    telemetryOn = !!data.telemetry && data.telemetry !== 'off';
    meta.append(
      data.testMode ? chip('Testmodus', 'nur Protokoll') : chip('Ziel', data.target, true),
      chip('Treiber', data.driver),
    );
    meta.classList.toggle('is-test', Boolean(data.testMode));
    head.querySelector('.page-title').append(meta);
    const choice = readChoice(profile);
    if (choice !== STANDARD) {
      preset = choice; // steht die Verbindung erst jetzt, holt sync() schon dieses
      since = arrivals.now();
      data = await api.get(layoutUrl(choice));
      preset = data.preset;
    }
    const tm = telemetryOn ? await setupTelemetry(data) : null;
    canvas = createCanvas({
      profile,
      preset: () => preset,
      telemetry: () => telemetryOn,
      panels: { log: logEl, instruments: tm?.instrumentsEl, ship: tm?.shipEl, warnings: tm?.warningsEl },
      buttonNode: keyEl,
      gaugeNode: gaugeEl,
      folderTools,
      panelTools,
    });
    deck = createDeckCanvas({
      profile: () => profile,
      preset: () => preset,
      telemetry: () => telemetryOn,
      snapshot: () => snapshot,
      usesActions,
      available: (id) => availability.get(id) ?? null,
      locked: () => pressLock.locked(),
      lock: (ms) => pressLock.release(ms),
      onPress: (b, ms) => press(b, preset, ms),
      onNotice: (text, title) => showAlert(text, { title, info: true }),
      onEdit: (cell) => deckEditor.open(cell),
      onFill: (place) => deckEditor.fill(place),
      canFill: (place) => deckEditor.canFill(place),
      onPage: onPageByHand,
      onReport: (shown) => api.send('deck-view', shown),
      onMenu: () => setMenu(!document.body.classList.contains('deck-bar')),
    });
    deckEditor = createDeckEditor({
      canvas: deck,
      feedback,
      usesActions,
      template: () => deckTemplate?.layout ?? null,
      onChange: render,
      onSave: save,
      onCancel: () => stopEdit(conflict),
      onResolve: resolveConflict,
    });
    freeEditor = createEditor({
      canvas,
      feedback,
      telemetry: () => telemetryOn,
      usesActions,
      templateKeys: () => templateKeys,
      canReset: () => preset === STANDARD,
      onChange: render,
      onSave: save,
      onCancel: () => stopEdit(conflict),
      onReset: resetLayout,
      onResolve: resolveConflict,
      onOwnLayout: ownLayout,
    });
    alertEl.before(freeEditor.bar, deckEditor.bar, hintEl);
    root.append(canvas.el, deck.el);
    autoPage = readAutoPage(profile);
    showAutoPage();
    try {
      hintOpen = !localStorage.getItem(DECK_HINT);
    } catch { /* Speicher nicht verfügbar: kein Hinweis, er käme sonst jedes Mal */ }
    loaded = true;
    if (seenList !== lists) data.presets = presets;
    setPresets(data.presets);
    takeLayout(arrivals.merge(data, since));
    if (choice !== preset) {
      storeChoice(profile, preset);
      showAlert('Das zuletzt gezeigte Layout gibt es nicht mehr. Gezeigt wird jetzt „Standard“.', { autoHide: false });
    } else if (isGone()) sync();
    tellLostDraft();
    pager.reset(readSituation());
    if (telemetryOn) {
      auto = readAutoSwitch(profile, presets);
      autoStep();
    }
  } catch (err) {
    loaded = true;
    showError(err, 'Fehler'); // ohne Layout ist die Seite leer
  }

  return () => {
    left = true;
    closeDialog();
    unloadGuard.release();
    if (freeEditor?.active()) freeEditor.stop();
    if (deckEditor?.active()) deckEditor.stop();
    canvas?.destroy();
    deck?.destroy();
    setFull(false);
    document.body.classList.remove('deck-open');
    document.removeEventListener('fullscreenchange', onFullscreen);
    document.removeEventListener('pointerdown', onOutside);
    pressLock.destroy();
    charge.clear();
    feedback.destroy();
    for (const t of timers) clearTimeout(t);
    timers.clear();
  };
}
