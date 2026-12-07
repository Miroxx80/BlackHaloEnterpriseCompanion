import { el, icon, chip, pageHead, panel, button, fmtDec } from '/ui.js';
import { createShipView } from './shipView.js';
import { applyMessage, buttonState, statusLine, instrumentRows } from './telemetryView.js';
import {
  CELL, PANEL_IDS, buttonKey, canPlace, clampSize, completeLayout, extent, isDeviceId, moveRect, newDeviceId, readingOrder, resizeRect,
} from './canvasLayout.js';

const ALERT_MS = 6000;
const FLASH_MS = 220;
const FAILED_MS = 700;
const LOG_MAX = 12;
const HINT_MS = 4000;
/** Unterhalb dieser Breite: einfache Liste statt freier Fläche (wie in shell.css). */
const PHONE_MQ = '(max-width: 520px)';
/** Freie Zellen unten, damit man im Bearbeiten-Modus nach unten über den Rand hinaus ziehen kann. */
const EDIT_ROOM = 8;
const DEVICE_KEY = 'bh-device-id';

let sessionDeviceId = null;
/**
 * Geräte-ID für die Anordnung: einmal je Browser bzw. Desktop-Fenster erzeugt und im localStorage behalten
 * (übersteht Updates). Ohne nutzbaren Speicher gilt eine ID nur für diese Sitzung.
 */
function deviceIdentity() {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!isDeviceId(id)) {
      id = newDeviceId();
      localStorage.setItem(DEVICE_KEY, id);
      if (localStorage.getItem(DEVICE_KEY) !== id) throw new Error('Speicher behält nichts');
    }
    return { id, persistent: true };
  } catch {
    sessionDeviceId ??= newDeviceId();
    return { id: sessionDeviceId, persistent: false };
  }
}

export async function mount(root, api) {
  const els = new Map(); // id -> Knopf
  const byId = new Map(); // id -> Button-Daten
  const timers = new Set();
  let alertTimer = null;
  let driverName = '';
  const device = deviceIdentity();
  const phone = window.matchMedia(PHONE_MQ);

  // ---- Grundgerüst: feste Kopfleiste oben, darunter die freie Fläche ----
  const arrangeBtn = button('Anordnen', { iconName: 'swap', onclick: () => setEditing(true) });
  const doneBtn = button('Fertig', { variant: 'primary', iconName: 'check', onclick: saveLayout });
  const cancelBtn = button('Abbrechen', { variant: 'ghost', iconName: 'x', onclick: () => setEditing(false) });
  arrangeBtn.classList.add('cv-arrange'); // am Handy ausgeblendet (dort einfache Liste)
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

  // Hinweiszeile im Bearbeiten-Modus: liegt an der Stelle der Chips (gleiche Höhe), damit die Fläche nicht springt
  const barHint = el('span', { class: 'cv-hint', role: 'status' });
  const helpText = 'Ziehen: verschieben · Rand oder Ecke: Größe · Pfeiltasten, mit Umschalt Größe · Drücken gesperrt · gilt nur für dieses Gerät';
  const storageWarn = 'Dieses Gerät erlaubt keinen dauerhaften Browser-Speicher: Die Anordnung geht beim nächsten Öffnen verloren.';
  const help = el(
    'span',
    {},
    device.persistent ? null : el('span', { class: 'cv-warn' }, storageWarn, ' '),
    el('b', {}, 'Anordnen'),
    ' ',
    helpText,
  );
  const editLine = el('p', { class: 'cv-editline', title: `${device.persistent ? '' : `${storageWarn} `}${helpText}` }, help, barHint);
  const metaRow = el('div', { class: 'cv-metarow' }, meta, editLine);
  head.querySelector('.page-title').append(metaRow);
  const top = el('div', { class: 'cv-top' }, head, alertEl);
  const canvas = el('div', { class: 'cv' });
  root.classList.add('is-canvas');
  root.append(top, canvas);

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

  // ---- Rückmeldung (Log) ----
  const logList = el('ul', { class: 'log', hidden: true });
  const logEmpty = el('p', { class: 'panel-body empty' }, 'Noch keine Eingaben.');
  const logPanel = panel({ idx: 'LOG', title: 'Rückmeldung', id: 'h-controls-log' }, el('div', { class: 'cv-scroll' }, logList, logEmpty));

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

  // ---- Freie Fläche ----
  const elements = []; // [{ id, kind }] in fester Reihenfolge (Config, dann Panels)
  const nodes = new Map(); // id -> .cv-item
  const sizeEls = new Map(); // id -> Größenanzeige im Bearbeiten-Modus
  let saved = {}; // gespeicherte Positionen dieses Geräts
  let shown = new Map(); // zuletzt gezeigtes Layout
  let work = null; // Layout im Bearbeiten-Modus
  let editing = false;
  let saving = false;
  let drag = null;
  let hintTimer = null;

  function hint(text, { sticky = false } = {}) {
    clearTimeout(hintTimer);
    barHint.textContent = text;
    help.hidden = !!text;
    hintTimer = sticky || !text ? null : setTimeout(() => hint(''), HINT_MS);
  }

  /** Element auf die Fläche legen. content: der bisherige Block (Knopf oder Panel). */
  function addElement(id, kind, content, label, extra = []) {
    const handles = ['e', 's', 'se'].map((edge) => el('span', { class: `cv-h cv-h-${edge}`, 'data-edge': edge, 'aria-hidden': 'true' }));
    const size = el('span', { class: 'cv-size', 'aria-hidden': 'true' });
    const node = el(
      'div',
      { class: `cv-item cv-${kind === 'button' ? 'button' : 'panel'}`, 'data-id': id, 'data-kind': kind, 'data-label': label },
      content,
      extra,
      size,
      handles,
    );
    elements.push({ id, kind });
    nodes.set(id, node);
    sizeEls.set(id, size);
    canvas.append(node);
  }

  const cols = () => Math.max(1, Math.floor(canvas.clientWidth / CELL));
  const kindOf = (id) => nodes.get(id)?.dataset.kind ?? 'button';

  function place(id, p) {
    const node = nodes.get(id);
    node.style.setProperty('--x', p.x);
    node.style.setProperty('--y', p.y);
    node.style.setProperty('--w', p.w);
    node.style.setProperty('--h', p.h);
    sizeEls.get(id).textContent = `${p.w}×${p.h}`;
  }

  /** Fläche mindestens so groß wie die Anordnung (plus Spielraum beim Bearbeiten); sonst füllt sie das Fenster. */
  function sizeCanvas(layout, room = editing ? EDIT_ROOM : 0) {
    const ext = extent(layout);
    // Nach rechts nur so breit wie nötig (sonst scrollt die Seite seitlich), nach unten beim Bearbeiten etwas Platz
    canvas.style.setProperty('--cv-w', `${(ext.w + (drag ? 2 : 0)) * CELL}px`);
    canvas.style.setProperty('--cv-h', `${(ext.h + room) * CELL}px`);
  }

  function render() {
    if (!elements.length) return;
    const layout = editing ? work : completeLayout(elements, saved, cols());
    shown = layout;
    for (const [id, p] of layout) place(id, p);
    // DOM in Lesereihenfolge: Tab-Reihenfolge und Handy-Liste passen zum Bild
    const ids = readingOrder(layout);
    const current = [...canvas.children].map((n) => n.dataset.id);
    if (ids.join('\n') !== current.join('\n')) for (const id of ids) canvas.append(nodes.get(id));
    sizeCanvas(layout);
  }

  function setEditing(on) {
    if (on && (!elements.length || phone.matches)) return;
    cancelDrag();
    editing = on;
    work = on ? new Map([...shown].map(([id, p]) => [id, { ...p }])) : null;
    canvas.classList.toggle('is-editing', on);
    for (const node of nodes.values()) {
      // Im Bearbeiten-Modus ist jedes Element selbst fokussierbar (Pfeiltasten), sonst nur sein Inhalt
      if (on) {
        node.setAttribute('tabindex', '0');
        node.setAttribute('role', 'group');
        node.setAttribute('aria-label', `${node.dataset.label} verschieben`);
      } else {
        for (const a of ['tabindex', 'role', 'aria-label']) node.removeAttribute(a);
      }
    }
    arrangeBtn.hidden = on || phone.matches;
    doneBtn.hidden = cancelBtn.hidden = !on;
    metaRow.classList.toggle('is-editing', on);
    hint('');
    render();
  }

  async function saveLayout() {
    if (!editing || saving) return;
    cancelDrag();
    saving = true;
    doneBtn.disabled = cancelBtn.disabled = true;
    try {
      const res = await api.put(`/api/controls/canvas?device=${encodeURIComponent(device.id)}`, { version: 1, items: Object.fromEntries(work) });
      saved = res.items ?? {};
      setEditing(false);
    } catch (err) {
      showAlert(err.message || String(err), { title: 'Anordnung', autoHide: false });
    } finally {
      saving = false;
      doneBtn.disabled = cancelBtn.disabled = false;
    }
  }

  // Ziehen und Größe ändern mit Pointer-Events (Maus, Stift, Touch am Tablet)
  function preview(rect) {
    const ok = canPlace(work, drag.id, rect);
    drag.rect = rect;
    drag.ok = ok;
    place(drag.id, rect);
    drag.node.classList.toggle('is-invalid', !ok);
    // Fläche wächst mit, wenn über den rechten oder unteren Rand hinaus gezogen wird
    sizeCanvas(new Map(work).set(drag.id, rect));
  }

  function endDrag(commit) {
    if (!drag) return;
    const d = drag;
    drag = null;
    d.node.classList.remove('is-dragging', 'is-invalid');
    canvas.classList.remove('is-moving');
    // drag ist schon null: das folgende lostpointercapture-Ereignis tut nichts mehr
    if (d.node.hasPointerCapture?.(d.pointerId)) d.node.releasePointerCapture(d.pointerId);
    if (commit && d.ok) work.set(d.id, d.rect);
    else if (commit) hint(d.edge ? 'Größe nicht übernommen: Das Element würde ein anderes überdecken.' : 'Nicht verschoben: Dort liegt schon etwas oder es ragt über den Rand.');
    render();
  }
  const cancelDrag = () => endDrag(false);

  canvas.addEventListener('pointerdown', (e) => {
    if (!editing || drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const node = e.target.closest?.('.cv-item');
    if (!node || !canvas.contains(node)) return;
    e.preventDefault();
    const id = node.dataset.id;
    const edge = e.target.closest('.cv-h')?.dataset.edge ?? null;
    drag = { id, node, edge, kind: kindOf(id), pointerId: e.pointerId, x0: e.pageX, y0: e.pageY, orig: { ...work.get(id) }, rect: work.get(id), ok: true };
    node.setPointerCapture?.(e.pointerId);
    node.classList.add('is-dragging');
    canvas.classList.add('is-moving');
    node.focus({ preventScroll: true });
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const dx = e.pageX - drag.x0;
    const dy = e.pageY - drag.y0;
    preview(drag.edge ? resizeRect(drag.orig, drag.kind, drag.edge, dx, dy) : moveRect(drag.orig, dx, dy));
  });
  canvas.addEventListener('pointerup', (e) => {
    if (drag && e.pointerId === drag.pointerId) endDrag(true);
  });
  canvas.addEventListener('pointercancel', (e) => {
    if (drag && e.pointerId === drag.pointerId) cancelDrag();
  });
  // Zeiger verloren (z. B. Fensterwechsel mitten im Ziehen): abbrechen statt bis zum nächsten Loslassen weiterzuziehen
  canvas.addEventListener('lostpointercapture', (e) => {
    if (drag && e.pointerId === drag.pointerId) cancelDrag();
  });
  canvas.addEventListener('keydown', (e) => {
    if (!editing) return;
    if (e.key === 'Escape' && drag) return cancelDrag();
    const node = e.target.closest?.('.cv-item');
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!node || !step || drag) return;
    e.preventDefault();
    const id = node.dataset.id;
    const p = work.get(id);
    const next = e.shiftKey
      ? { x: p.x, y: p.y, ...clampSize(kindOf(id), p.w + step[0], p.h + step[1]) }
      : { x: p.x + step[0], y: p.y + step[1], w: p.w, h: p.h };
    if (!canPlace(work, id, next)) return hint('Geht nicht: Dort liegt schon etwas oder es ragt über den Rand.');
    work.set(id, next);
    render();
    node.focus();
  });

  // Fenstergröße: automatische Anordnung passt sich der Breite an (gespeicherte bleibt, wie sie ist)
  let resizeFrame = 0;
  const onResize = () => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      if (!editing) render();
    });
  };
  window.addEventListener('resize', onResize);
  const onPhone = () => {
    if (phone.matches && editing) setEditing(false);
    arrangeBtn.hidden = editing || phone.matches || !elements.length;
  };
  phone.addEventListener('change', onPhone);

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
  const stateEls = new Map(); // id -> .key-state
  const metaEls = new Map(); // id -> .key-meta
  const availability = new Map(); // id -> true | false | null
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

  // ---- Telemetrie: Statuszeile und Instrumente (ein Element), Schiffsansicht (eigenes Element) ----
  let snapshot = null;
  let renderTelemetry = () => {};

  function buildTelemetry(data) {
    const led = el('i', { class: 'led' });
    const text = el('span');
    const statusEl = el('div', { class: 'tm-status', role: 'status' }, led, text);
    const grid = el('div', { class: 'inst-grid' });
    const instPanel = panel({ idx: 'TM', title: 'Instrumente', id: 'h-controls-inst' }, el('div', { class: 'panel-body cv-scroll' }, statusEl, grid));
    addElement(PANEL_IDS.telemetry, 'telemetry', instPanel, 'Telemetrie');
    const ship = createShipView();
    addElement(PANEL_IDS.ship, 'ship', ship.el, 'Schiff', el('div', { class: 'cv-placeholder' }, icon('info', 's'), 'Schiff erscheint, sobald die Telemetrie eines meldet.'));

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
    renderTelemetry();
  }

  async function startTelemetry(data) {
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
    const telemetryOn = !!data.telemetry && data.telemetry !== 'off';
    meta.append(
      data.testMode ? chip('Testmodus', 'nur Protokoll') : chip('Ziel', data.target, true),
      chip('Treiber', data.driver),
    );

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
      addElement(buttonKey(b.id), 'button', key, b.label);
      els.set(b.id, key);
      byId.set(b.id, b);
    }
    if (!data.buttons.length) top.append(el('p', { class: 'empty' }, 'Keine Buttons konfiguriert.'));
    addElement(PANEL_IDS.log, 'log', logPanel, 'Rückmeldung');
    if (telemetryOn) buildTelemetry(data);

    try {
      const res = await api.get(`/api/controls/canvas?device=${encodeURIComponent(device.id)}`);
      saved = res.items ?? {};
    } catch (err) {
      showAlert(`Anordnung nicht geladen, Elemente stehen in der Standard-Anordnung (${err.message || err})`, { title: 'Anordnung' });
    }
    render();
    onPhone();
    refreshAvailability();
    if (telemetryOn) await startTelemetry(data);
  } catch (err) {
    // Ohne Buttons ist die Seite leer: Meldung stehen lassen statt automatisch auszublenden
    showAlert(err.message || String(err), { title: 'Fehler', autoHide: false });
  }

  return () => {
    cancelDrag();
    window.removeEventListener('resize', onResize);
    phone.removeEventListener('change', onPhone);
    cancelAnimationFrame(resizeFrame);
    clearTimeout(alertTimer);
    clearTimeout(hintTimer);
    for (const t of timers) clearTimeout(t);
    timers.clear();
  };
}
