import { el, icon, chip, pageHead, panel, button, fmtDec } from '/ui.js';
import { createShipView } from './shipView.js';
import { applyMessage, buttonState, statusLine, instrumentRows } from './telemetryView.js';
import { completeLayout, moveItem, nextSize, usedRows } from './gridLayout.js';

const ALERT_MS = 6000;
const FLASH_MS = 220;
const FAILED_MS = 700;
const LOG_MAX = 12;
const HINT_MS = 4000;

export async function mount(root, api) {
  const els = new Map(); // id -> Knopf
  const byId = new Map(); // id -> Button-Daten
  const timers = new Set();
  let alertTimer = null;
  let driverName = '';

  // ---- Grundgerüst ----
  // Anordnen (Testversion): Bearbeiten-Modus für das Raster
  const arrangeBtn = button('Anordnen', { iconName: 'swap', onclick: () => setEditing(true) });
  const doneBtn = button('Fertig', { variant: 'primary', iconName: 'check', onclick: saveGrid });
  const cancelBtn = button('Abbrechen', { variant: 'ghost', iconName: 'x', onclick: () => setEditing(false) });
  arrangeBtn.classList.add('grid-arrange'); // am Handy ausgeblendet (Raster dort noch nicht unterstützt)
  arrangeBtn.hidden = doneBtn.hidden = cancelBtn.hidden = true;
  const head = pageHead(api, { title: 'Controls', actions: [arrangeBtn, cancelBtn, doneBtn] });
  const meta = el('div', { class: 'page-meta' });

  const alertText = el('p');
  const alertEl = el(
    'div',
    { class: 'alert', role: 'alert', hidden: true },
    icon('edge'),
    alertText,
    button('Meldung schließen', { variant: 'ghost', iconName: 'x', iconOnly: true, onclick: hideAlert }),
  );

  const keys = el('div', { class: 'keys' });
  let snapshot = null; // Telemetrie-Stand, nur bei telemetry !== 'off'
  let telemetryOn = false;
  let renderTelemetry = () => {};
  const stateEls = new Map(); // id -> .key-state
  const metaEls = new Map(); // id -> .key-meta
  const availability = new Map(); // id -> true | false | null
  const logList = el('ul', { class: 'log', hidden: true });
  const logEmpty = el('p', { class: 'panel-body empty' }, 'Noch keine Eingaben.');
  const logPanel = panel({ idx: 'LOG', title: 'Rückmeldung', id: 'h-controls-log' }, logList, logEmpty);

  const grid0 = el('div', { class: 'controls-grid' }, keys, logPanel);
  const barHint = el('span', { class: 'grid-hint' });
  const editBar = el(
    'div',
    { class: 'note grid-bar', hidden: true },
    icon('info'),
    el('p', {}, el('b', {}, 'Anordnen'), ' Buttons mit der Maus auf ein Feld ziehen, Größe mit dem Knopf oben rechts. Drücken ist gesperrt. ', barHint),
  );
  root.append(head, alertEl, editBar, grid0);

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

  // ---- Raster (Testversion) ----
  const order = []; // Button-IDs in Config-Reihenfolge
  const items = new Map(); // id -> .grid-item
  const sizeEls = new Map(); // id -> Größen-Knopf
  let cols = 6;
  let saved = {}; // gespeicherte Positionen vom Server
  let work = null; // Layout im Bearbeiten-Modus
  let editing = false;
  let saving = false;
  let dragId = null;
  let hintTimer = null;

  function hint(text, { sticky = false } = {}) {
    clearTimeout(hintTimer);
    barHint.textContent = text;
    hintTimer = sticky || !text ? null : setTimeout(() => (barHint.textContent = ''), HINT_MS);
  }

  function renderGrid() {
    if (!order.length) return;
    const layout = editing ? work : completeLayout(order, saved, cols);
    keys.style.setProperty('--cols', cols);
    keys.querySelectorAll('.grid-cell').forEach((c) => c.remove());
    // DOM in Lesereihenfolge, damit die Tab-Reihenfolge zum Bild passt
    const sorted = [...layout].sort(([, a], [, b]) => a.y - b.y || a.x - b.x);
    for (const [id, p] of sorted) {
      const node = items.get(id);
      node.style.gridColumn = `${p.x + 1} / span ${p.w}`;
      node.style.gridRow = `${p.y + 1} / span ${p.h}`;
      node.draggable = editing;
      sizeEls.get(id).textContent = `${p.w}×${p.h}`;
      keys.append(node);
    }
    if (!editing) return;
    const rows = usedRows(layout) + 2;
    const taken = new Set();
    for (const p of layout.values()) for (let y = p.y; y < p.y + p.h; y++) for (let x = p.x; x < p.x + p.w; x++) taken.add(`${x},${y}`);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        if (taken.has(`${x},${y}`)) continue;
        keys.append(el('div', { class: 'grid-cell', 'data-x': x, 'data-y': y, style: { gridColumn: `${x + 1}`, gridRow: `${y + 1}` } }));
      }
    }
  }

  function setEditing(on) {
    if (on && !order.length) return;
    editing = on;
    work = on ? completeLayout(order, saved, cols) : null;
    keys.classList.toggle('is-editing', on);
    arrangeBtn.hidden = on;
    doneBtn.hidden = cancelBtn.hidden = !on;
    editBar.hidden = !on;
    hint('');
    renderGrid();
  }

  async function saveGrid() {
    if (!editing || saving) return;
    saving = true;
    doneBtn.disabled = cancelBtn.disabled = true;
    try {
      const res = await api.put('/api/controls/grid', { cols, items: Object.fromEntries(work) });
      saved = res.items ?? {};
      setEditing(false);
    } catch (err) {
      showAlert(err.message || String(err), { title: 'Anordnung', autoHide: false });
    } finally {
      saving = false;
      doneBtn.disabled = cancelBtn.disabled = false;
    }
  }

  function dropTarget(e) {
    const t = e.target.closest?.('.grid-cell, .grid-item');
    return t && keys.contains(t) ? t : null;
  }
  keys.addEventListener('dragstart', (e) => {
    const node = e.target.closest?.('.grid-item');
    if (!editing || !node) return e.preventDefault();
    dragId = node.dataset.id;
    e.dataTransfer.setData('text/plain', dragId);
    e.dataTransfer.effectAllowed = 'move';
    node.classList.add('dragging');
  });
  keys.addEventListener('dragend', () => {
    dragId = null;
    keys.querySelectorAll('.dragging, .over').forEach((n) => n.classList.remove('dragging', 'over'));
  });
  keys.addEventListener('dragover', (e) => {
    if (!editing || !dragId || !dropTarget(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    keys.querySelectorAll('.over').forEach((n) => n.classList.remove('over'));
    dropTarget(e).classList.add('over');
  });
  keys.addEventListener('drop', (e) => {
    const t = dropTarget(e);
    if (!editing || !dragId || !t) return;
    e.preventDefault();
    const p = t.classList.contains('grid-cell') ? { x: Number(t.dataset.x), y: Number(t.dataset.y) } : work.get(t.dataset.id);
    const id = dragId;
    dragId = null;
    if (!p || t.dataset.id === id) return renderGrid();
    const r = moveItem(work, id, p.x, p.y, cols);
    if (r.error) hint(r.error);
    else work = r.layout;
    renderGrid();
  });

  function cycleSize(id) {
    if (!editing) return;
    const r = nextSize(work, id, cols);
    if (r.error) hint(r.error);
    else work = r.layout;
    renderGrid();
  }

  api.on('grid', (g) => {
    if (!g || typeof g.items !== 'object') return;
    // Eigenes Speichern kommt als Echo zurück: gleiche Anordnung -> nicht neu zeichnen (Fokus bleibt)
    const same = JSON.stringify(g.items) === JSON.stringify(saved);
    saved = g.items;
    if (saving || (same && !editing)) return;
    if (editing) return hint('Ein anderes Gerät hat die Anordnung geändert. „Abbrechen“ übernimmt sie, „Fertig“ überschreibt sie.', { sticky: true });
    renderGrid();
  });

  // ---- Rückmeldung vom PC ----
  const logSpec = (b) => (b?.action && driverName === 'game-action' ? b.action : b?.keys);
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
      const m = metaEls.get(id);
      if (m) m.textContent = unavailable ? 'nicht verfügbar' : (key.dataset.hold ?? '');
      m?.classList.toggle('na', unavailable);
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
    ship.keysSlot.append(keys);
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

  // ---- Buttons laden ----
  try {
    const data = await api.get('/api/controls/buttons');
    driverName = data.driver;
    telemetryOn = !!data.telemetry && data.telemetry !== 'off';
    meta.append(
      data.testMode ? chip('Testmodus', 'nur Protokoll') : chip('Ziel', data.target, true),
      chip('Treiber', data.driver),
    );
    head.querySelector('.page-title').append(meta);

    for (const b of data.buttons) {
      availability.set(b.id, b.available ?? null);
      const gameAction = data.driver === 'game-action' && b.action;
      const holdText = b.hold ? `Halten · ${fmtDec(b.hold / 1000, 1)} s` : '';
      const key = el(
        'button',
        {
          type: 'button',
          class: 'key',
          'data-id': b.id,
          'aria-label': `${b.label}, ${gameAction ? `Aktion ${b.action}` : `Taste ${b.keys}`}${b.hold ? ', wird gehalten' : ''}`,
          onclick: () => {
            // Im Anordnen-Modus wird nie gesendet (nicht nur per CSS gesperrt)
            if (editing) return;
            if (availability.get(b.id) === false) {
              showAlert('Diese Aktion ist im Spiel gerade nicht verfügbar', { title: b.label });
              blink(b.id, 'failed', FAILED_MS);
              return;
            }
            if (!api.send('press', { id: b.id })) {
              showAlert('Keine Verbindung zum PC', { title: b.label });
              blink(b.id, 'failed', FAILED_MS);
              log(b.label, logSpec(b), false);
            }
          },
        },
        el('span', { class: 'key-top' }, icon(b.icon ?? 'key', 'l'), el('span', { class: gameAction ? 'keycap keycap-action' : 'keycap' }, gameAction ? b.action : b.keys)),
        el('span', { class: 'key-label' }, b.label, telemetryOn && b.state ? (stateEls.set(b.id, el('span', { class: 'key-state' })), stateEls.get(b.id)) : null),
        (metaEls.set(b.id, el('span', { class: `key-meta${b.hold ? ' hold' : ''}` }, holdText)), metaEls.get(b.id)),
      );
      key.dataset.hold = holdText;
      const size = el('button', { type: 'button', class: 'grid-size', title: 'Größe ändern', 'aria-label': `Größe von ${b.label} ändern`, onclick: () => cycleSize(b.id) });
      const item = el('div', { class: 'grid-item', 'data-id': b.id }, key, size);
      keys.append(item);
      items.set(b.id, item);
      sizeEls.set(b.id, size);
      order.push(b.id);
      els.set(b.id, key);
      byId.set(b.id, b);
    }
    if (order.length) {
      try {
        const g = await api.get('/api/controls/grid');
        cols = g.cols ?? cols;
        saved = g.items ?? {};
      } catch (err) {
        showAlert(`Anordnung nicht geladen, Buttons stehen in Standard-Reihenfolge (${err.message || err})`, { title: 'Anordnung' });
      }
      keys.classList.add('is-grid');
      arrangeBtn.hidden = false;
      renderGrid();
    }
    if (telemetryOn) await setupTelemetry(data);
    refreshAvailability();
    if (!data.buttons.length) keys.append(el('p', { class: 'empty' }, 'Keine Buttons konfiguriert.'));
  } catch (err) {
    // Ohne Buttons ist die Seite leer: Meldung stehen lassen statt automatisch auszublenden
    showAlert(err.message || String(err), { title: 'Fehler', autoHide: false });
  }

  return () => {
    clearTimeout(alertTimer);
    clearTimeout(hintTimer);
    for (const t of timers) clearTimeout(t);
    timers.clear();
  };
}
