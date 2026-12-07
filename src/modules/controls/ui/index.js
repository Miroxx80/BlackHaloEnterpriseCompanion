import { el, icon, chip, pageHead, panel, button, fmtDec } from '/ui.js';
import { createShipView } from './shipView.js';
import { applyMessage, buttonState, statusLine, instrumentRows } from './telemetryView.js';

const ALERT_MS = 6000;
const FLASH_MS = 220;
const FAILED_MS = 700;
const LOG_MAX = 12;

export async function mount(root, api) {
  const els = new Map(); // id -> Knopf
  const byId = new Map(); // id -> Button-Daten
  const timers = new Set();
  let alertTimer = null;
  let driverName = '';

  // ---- Grundgerüst ----
  const head = pageHead(api, { title: 'Controls' });
  const meta = el('div', { class: 'page-meta' });

  const alertText = el('p');
  const alertEl = el(
    'div',
    { class: 'alert', role: 'alert', hidden: true },
    icon('edge'),
    alertText,
    button('Meldung schließen', { variant: 'ghost', iconName: 'x', iconOnly: true, onclick: hideAlert }),
  );

  const groupsEl = el('div', { class: 'ctl-groups' });
  let layout = { version: 1, groups: [] };
  let rev = 0;
  let snapshot = null; // Telemetrie-Stand, nur bei telemetry !== 'off'
  let telemetryOn = false;
  let renderTelemetry = () => {};
  const stateEls = new Map(); // id -> .key-state
  const metaEls = new Map(); // id -> .key-meta
  const availability = new Map(); // id -> true | false | null
  const logList = el('ul', { class: 'log', hidden: true });
  const logEmpty = el('p', { class: 'panel-body empty' }, 'Noch keine Eingaben.');
  const logPanel = panel({ idx: 'LOG', title: 'Rückmeldung', id: 'h-controls-log' }, logList, logEmpty);

  const grid0 = el('div', { class: 'controls-grid' }, groupsEl, logPanel);
  root.append(head, alertEl, grid0);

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
      const m = metaEls.get(id);
      if (m) m.textContent = unavailable ? 'nicht verfügbar' : (key.dataset.meta ?? '');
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

  // ---- Layout: Gruppen und Knöpfe ----
  function press(b) {
    if (availability.get(b.id) === false) {
      showAlert('Diese Aktion ist im Spiel gerade nicht verfügbar', { title: b.label });
      blink(b.id, 'failed', FAILED_MS);
    } else if (!api.send('press', { id: b.id })) {
      showAlert('Keine Verbindung zum PC', { title: b.label });
      blink(b.id, 'failed', FAILED_MS);
      log(b.label, logSpec(b), false);
    }
  }

  function keyEl(b) {
    const gameAction = driverName === 'game-action' && b.action;
    const keyText = gameAction ? `Aktion ${b.action}` : b.key ? `Taste ${b.key}` : 'Taste fehlt';
    const metaText = b.hold ? `Halten · ${fmtDec(b.hold / 1000, 1)} s` : (b.note ?? '');
    const state = telemetryOn && b.state ? el('span', { class: 'key-state' }) : null;
    const metaEl = el('span', { class: `key-meta${b.hold ? ' hold' : ''}` }, metaText);
    const cap = gameAction
      ? el('span', { class: 'keycap keycap-action' }, b.action)
      : el('span', { class: `keycap${b.key ? '' : ' missing'}` }, b.key ?? 'Taste fehlt');
    const key = el(
      'button',
      {
        type: 'button',
        class: 'key',
        'data-id': b.id,
        'aria-label': `${b.label}, ${keyText}${b.hold ? ', wird gehalten' : ''}`,
        onclick: () => press(b),
      },
      el('span', { class: 'key-top' }, icon(b.icon ?? 'key', 'l'), cap),
      el('span', { class: 'key-label' }, b.label, state),
      metaEl,
    );
    key.dataset.meta = metaText;
    els.set(b.id, key);
    metaEls.set(b.id, metaEl);
    if (state) stateEls.set(b.id, state);
    return b.guarded ? el('div', { class: 'key-guard' }, key) : key;
  }

  function groupEl(g) {
    return panel({ idx: g.code, title: g.label, id: `h-ctl-${g.id}` }, el('div', { class: 'keys', 'data-group': g.id }, g.buttons.map(keyEl)));
  }

  function render() {
    for (const m of [els, byId, stateEls, metaEls]) m.clear();
    for (const g of layout.groups) for (const b of g.buttons) byId.set(b.id, b);
    const [first, ...rest] = layout.groups.map(groupEl);
    groupsEl.replaceChildren(
      ...(first ? [first] : [el('p', { class: 'empty' }, 'Keine Knöpfe. Über „Bearbeiten“ Gruppen und Knöpfe anlegen.')]),
      ...(rest.length ? [el('div', { class: 'ctl-rest' }, rest)] : []),
    );
    renderTelemetry();
    refreshAvailability();
  }

  function takeLayout(d) {
    layout = d.layout;
    rev = d.rev;
    availability.clear();
    for (const [id, v] of Object.entries(d.available ?? {})) availability.set(id, v ?? null);
    render();
  }

  api.on('layout', takeLayout);

  try {
    const data = await api.get('/api/controls/layout');
    driverName = data.driver;
    telemetryOn = !!data.telemetry && data.telemetry !== 'off';
    meta.append(
      data.testMode ? chip('Testmodus', 'nur Protokoll') : chip('Ziel', data.target, true),
      chip('Treiber', data.driver),
    );
    head.querySelector('.page-title').append(meta);
    if (telemetryOn) await setupTelemetry(data);
    takeLayout(data);
  } catch (err) {
    // Ohne Layout ist die Seite leer: Meldung stehen lassen statt automatisch auszublenden
    showAlert(err.message || String(err), { title: 'Fehler', autoHide: false });
  }

  return () => {
    clearTimeout(alertTimer);
    for (const t of timers) clearTimeout(t);
    timers.clear();
  };
}
