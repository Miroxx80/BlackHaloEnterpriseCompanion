import { el, icon, chip, pageHead, panel, button, fmtDec } from '/ui.js';
import { createShipView } from './shipView.js';
import { applyMessage, buttonState, statusLine, instrumentRows } from './telemetryView.js';
import {
  CELL, CANVAS_MAX, DECOR_TEXT_MAX, GAP, MAX_DECOR, NAME_MAX, PANEL_IDS, autoLayout, buttonKey, canPlace, cleanText, completeLayout,
  decorKind, defaultDeviceName, defaultSize, extent, findFree, fitWidth, isDeviceId, moveRect, newDecorId, newDeviceId, readingOrder, resizeBy,
  resizeRect, rotateLine,
} from './canvasLayout.js';

const ALERT_MS = 6000;
const FLASH_MS = 220;
const FAILED_MS = 700;
const LOG_MAX = 12;
const HINT_MS = 4000;
/** Freie Zellen unten, damit man im Bearbeiten-Modus nach unten über den Rand hinaus ziehen kann. */
const EDIT_ROOM = 8;
const DEVICE_KEY = 'bh-device-id';
/** Touch: so lange auf einem Element liegen bleiben, bis es mitgeht; vorher scrollt der Finger die Seite. */
const LONG_PRESS_MS = 400;
/** Bewegt sich der Finger vorher weiter als so viele Pixel, ist es Scrollen. */
const LONG_PRESS_SLOP = 10;
/** Beim Ziehen nahe am Fensterrand automatisch scrollen: Breite der Randzone und Höchsttempo (px je Bild). */
const SCROLL_ZONE = 56;
const SCROLL_MAX = 18;
/**
 * Randzone erst scharf, wenn der Zeiger seit dem Greifen so viele Pixel (höchstens den halben Abstand zum Rand)
 * auf diesen Rand zu bewegt wurde oder die Zone einmal verlassen hat. Sonst scrollt es schon, wenn man ein
 * Element nahe am Fensterrand nur anfasst.
 */
const SCROLL_ARM = 12;
/**
 * Schutz gegen Tastendruck nach dem Anordnen: Ein Finger (oder Mausknopf), der beim Anordnen oder Speichern
 * aufgesetzt wurde, löst auch nach dem Ende des Modus nichts aus, und danach noch so lange nicht (der Klick
 * kommt erst nach dem Loslassen).
 */
const LOCK_AFTER_MS = 600;
/** Ein so lange gehaltener Zeiger ohne Loslassen gilt als verloren (kein Klick mehr zu erwarten). */
const LOCK_STALE_MS = 15000;
const CANVAS_API = '/api/controls/canvas';

let sessionDeviceId = null;
/**
 * Geräte-ID für die Anordnung. Das Desktop-Fenster bringt eine feste mit (fixed, übersteht Portwechsel); sonst
 * einmal je Browser erzeugt und im localStorage behalten (übersteht Updates). Ohne nutzbaren Speicher gilt eine
 * ID nur für diese Sitzung.
 */
function deviceIdentity(fixed) {
  if (isDeviceId(fixed)) return { id: fixed, persistent: true };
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

const deviceQuery = (id) => `${CANVAS_API}?device=${encodeURIComponent(id)}`;
const fmtWhen = (iso) => {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return 'Zeitpunkt unbekannt';
  return d.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

export async function mount(root, api) {
  const els = new Map(); // Button-ID -> Knopf
  const byId = new Map(); // Button-ID -> Button-Daten
  const timers = new Set();
  let alertTimer = null;
  let driverName = '';
  const device = deviceIdentity(api.deviceId);
  const defaultName = defaultDeviceName(navigator.userAgent, navigator.maxTouchPoints);

  // ---- Grundgerüst: feste Kopfleiste oben, darunter die freie Fläche ----
  const arrangeBtn = button('Anordnen', { iconName: 'swap', onclick: () => setEditing(true) });
  const doneBtn = button('Fertig', { variant: 'primary', iconName: 'check', onclick: saveLayout });
  const cancelBtn = button('Abbrechen', { variant: 'ghost', iconName: 'x', onclick: () => setEditing(false) });
  arrangeBtn.hidden = doneBtn.hidden = cancelBtn.hidden = true;
  const head = pageHead(api, { title: 'Controls', actions: [arrangeBtn, cancelBtn, doneBtn] });
  const meta = el('div', { class: 'page-meta' });

  // Werkzeuge im Bearbeiten-Modus (eigene Zeile unter dem Kopf)
  const addBtn = button('Element hinzufügen', { iconName: 'plus', onclick: () => toggleMenu() });
  addBtn.setAttribute('aria-haspopup', 'menu');
  addBtn.setAttribute('aria-expanded', 'false');
  const menuItem = (kind, label, hint) =>
    el('button', { type: 'button', role: 'menuitem', class: 'cv-menu-item', onclick: () => addDecor(kind) }, el('b', {}, label), el('small', {}, hint));
  const addMenu = el(
    'div',
    { class: 'cv-menu', role: 'menu', 'aria-label': 'Element hinzufügen', hidden: true },
    menuItem('heading', 'Überschrift', 'Text, z. B. „Start & Landung“'),
    menuItem('line', 'Trennlinie', 'waagerecht oder senkrecht'),
  );
  const nameText = el('b', { class: 'cv-device-name' });
  const tools = el(
    'div',
    { class: 'cv-tools', role: 'toolbar', 'aria-label': 'Anordnen', hidden: true },
    addBtn,
    button('An Breite anpassen', { iconName: 'width', onclick: fitToWidth }),
    button('Von Gerät übernehmen …', { iconName: 'copy', onclick: openDevices }),
    button('Zurücksetzen', { iconName: 'reset', onclick: resetLayout }),
    el('span', { class: 'cv-device' }, el('span', { class: 'cv-device-label' }, 'Gerät'), nameText,
      button('Gerät umbenennen', { variant: 'ghost', iconName: 'pen', iconOnly: true, onclick: renameDevice })),
  );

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
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const helpText = coarse
    ? 'Am Griff oben links ziehen oder lange drücken und ziehen · Antippen, dann Ecke/Rand ziehen: Größe · Drücken gesperrt · gilt nur für dieses Gerät'
    : 'Ziehen: verschieben · Rand oder Ecke: Größe · Pfeiltasten, mit Umschalt Größe · Drücken gesperrt · gilt nur für dieses Gerät';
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
  const top = el('div', { class: 'cv-top' }, head, tools, addMenu, alertEl);
  const canvas = el('div', { class: 'cv' });
  // Eigener Scrollbereich für die Breite: Eine Anordnung breiter als das Fenster macht nie die ganze Seite breiter
  // (am Handy würde sonst der Browser herauszoomen und die Tab-Leiste aus dem Bild schieben)
  const wrap = el('div', { class: 'cv-wrap' }, canvas);
  root.classList.add('is-canvas');
  root.append(top, wrap);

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

  // ---- Dialog (Text eingeben, bestätigen, Geräteliste) ----
  let closeDialog = null;
  /**
   * Zeigt den Dialog. body: Knoten; okLabel: Text des Bestätigen-Knopfs (ohne: nur „Schließen“);
   * validate(): Ergebnis oder null (Dialog bleibt offen). Gibt das Ergebnis zurück, null bei Abbruch.
   */
  function openDialog(title, body, { okLabel, danger = false, validate = () => true } = {}) {
    closeDialog?.(null);
    return new Promise((resolve) => {
      let result = null;
      const opener = document.activeElement;
      // Je Aufruf ein eigener Dialog: Das close-Ereignis eines alten kann so keinen neuen treffen
      const dlg = el('dialog', { class: 'cv-dialog', 'aria-labelledby': 'cv-dlg-title' });
      const form = el('form', { method: 'dialog', class: 'cv-dlg', novalidate: true });
      const ok = okLabel
        ? el('button', { type: 'submit', class: `btn ${danger ? 'btn-danger' : 'btn-primary'}` }, el('span', { class: 'lbl' }, okLabel))
        : null;
      const cancel = el('button', { type: 'button', class: 'btn btn-ghost', onclick: () => dlg.close() }, el('span', { class: 'lbl' }, okLabel ? 'Abbrechen' : 'Schließen'));
      form.append(el('h2', { id: 'cv-dlg-title' }, title), ...body, el('div', { class: 'cv-dlg-actions' }, cancel, ok));
      form.addEventListener('submit', (e) => {
        const v = validate();
        if (v === null || v === undefined) {
          e.preventDefault();
          return;
        }
        result = v;
      });
      dlg.append(form);
      const close = (v) => {
        result = v;
        if (dlg.open) dlg.close();
      };
      dlg.addEventListener(
        'close',
        () => {
          if (closeDialog === close) closeDialog = null;
          dlg.remove();
          if (opener?.isConnected && !document.querySelector('dialog[open]')) opener.focus({ preventScroll: true });
          resolve(result);
        },
        { once: true },
      );
      closeDialog = close;
      root.append(dlg);
      dlg.showModal();
    });
  }

  /** Kurzen Text abfragen (Überschrift, Gerätename). null bei Abbruch. */
  function askText(title, label, value, max) {
    // maxlength großzügig (zählt UTF-16-Einheiten, Emoji zählen doppelt); genau prüft cleanText
    const input = el('input', { class: 'input', id: 'cv-dlg-input', type: 'text', value, maxlength: max * 2, autocomplete: 'off', spellcheck: 'false', autofocus: true });
    const error = el('p', { class: 'cv-dlg-error', role: 'alert', hidden: true });
    const fieldLabel = el('label', { class: 'field-label', for: 'cv-dlg-input' }, label, el('small', {}, `höchstens ${max} Zeichen`));
    return openDialog(title, [el('div', { class: 'field' }, fieldLabel, input), error], {
      okLabel: 'Übernehmen',
      validate: () => {
        const v = cleanText(input.value, max);
        if (typeof v === 'string') return v;
        error.textContent = v.error;
        error.hidden = false;
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        return null;
      },
    });
  }

  const confirmDialog = (title, text, okLabel) => openDialog(title, [el('p', { class: 'cv-dlg-text' }, text)], { okLabel, danger: true });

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
  const elements = []; // [{ id, kind }] in fester Reihenfolge (Config, dann Panels); ohne Gestaltungselemente
  const nodes = new Map(); // id -> .cv-item (auch Überschriften und Trennlinien)
  const sizeEls = new Map(); // id -> Größenanzeige im Bearbeiten-Modus
  let saved = { items: {}, decor: {}, name: '' }; // gespeicherter Stand dieses Geräts
  let shown = new Map(); // zuletzt gezeigtes Layout
  let shownTexts = new Map(); // Texte der gezeigten Überschriften
  let work = null; // Layout im Bearbeiten-Modus (Elemente und Gestaltungselemente)
  let workTexts = null; // Texte der Überschriften im Bearbeiten-Modus
  let workName = '';
  /** true: beim Speichern keine Positionen schicken, die Seite ordnet weiter automatisch nach der Fensterbreite an. */
  let autoMode = false;
  let editing = false;
  let saving = false;
  let drag = null;
  let press = null; // Touch: wartet auf langes Drücken
  let hintTimer = null;
  /** Anordnung darf gerade geändert werden (nicht während des Speicherns). */
  const canEdit = () => editing && !saving;
  /** Touch und schmale Fenster: Ziehen und Größe nur innerhalb der Fensterbreite (kein seitliches Wischen nötig). */
  const limitToWindow = () => coarse || window.innerWidth <= 520;

  function hint(text, { sticky = false } = {}) {
    clearTimeout(hintTimer);
    barHint.textContent = text;
    help.hidden = !!text;
    hintTimer = sticky || !text ? null : setTimeout(() => hint(''), HINT_MS);
  }

  /**
   * Bearbeiten-Modus: jedes Element ist selbst fokussierbar (Pfeiltasten), sonst nur sein Inhalt. Der Inhalt
   * (Knopf, Panel) ist dann inert: weder per Tab noch per Klick erreichbar.
   */
  function editAttrs(node, on) {
    const content = node.querySelector(':scope > .key, :scope > .panel');
    if (content) content.inert = on;
    if (on) {
      node.setAttribute('tabindex', '0');
      node.setAttribute('role', 'group');
      node.setAttribute('aria-label', `${node.dataset.label} verschieben`);
    } else {
      for (const a of ['tabindex', 'role', 'aria-label']) node.removeAttribute(a);
    }
  }

  /** Rahmen eines Elements: Inhalt, Griff zum Ziehen, Größenanzeige, Griffe für die Größe. */
  function makeNode(id, kind, content, label, extra = []) {
    const handles = ['e', 's', 'se'].map((edge) => el('span', { class: `cv-h cv-h-${edge}`, 'data-edge': edge, 'aria-hidden': 'true' }));
    const grip = el('span', { class: 'cv-grip', 'aria-hidden': 'true', title: 'Ziehen zum Verschieben' }, icon('grip', 's'));
    const size = el('span', { class: 'cv-size', 'aria-hidden': 'true' });
    const cls = kind === 'button' ? 'button' : kind === 'heading' || kind === 'line' ? `deco cv-${kind}` : 'panel';
    const node = el('div', { class: `cv-item cv-${cls}`, 'data-id': id, 'data-kind': kind, 'data-label': label }, content, extra, grip, size, handles);
    nodes.set(id, node);
    sizeEls.set(id, size);
    return node;
  }

  /** Button oder Panel auf die Fläche legen. content: der Knopf bzw. das Panel. */
  function addElement(id, kind, content, label, extra = []) {
    elements.push({ id, kind });
    canvas.append(makeNode(id, kind, content, label, extra));
  }

  const decorTool = (act, label, iconName) =>
    el('button', { type: 'button', class: 'cv-tool', 'data-act': act, 'aria-label': label, title: label, tabindex: '-1' }, icon(iconName, 's'));

  function makeDecorNode(id, kind) {
    const content = kind === 'heading'
      ? el('div', { class: 'cv-heading-text', role: 'heading', 'aria-level': '2' }, el('span', { class: 'cv-heading-label' }))
      : el('div', { class: 'cv-line-bar', role: 'separator' });
    const toolsEl = el(
      'span',
      { class: 'cv-deco-tools' },
      kind === 'heading' ? decorTool('edit', 'Text ändern', 'pen') : decorTool('rotate', 'Drehen (waagerecht/senkrecht)', 'rotate'),
      decorTool('delete', 'Löschen', 'trash'),
    );
    const node = makeNode(id, kind, content, kind === 'heading' ? 'Überschrift' : 'Trennlinie', toolsEl);
    if (editing) editAttrs(node, true);
    return node;
  }

  /** Knoten der Überschriften und Trennlinien an layout/texts angleichen (anlegen, Text setzen, entfernen). */
  function syncDecor(layout, texts) {
    for (const [id, node] of nodes) {
      if (!decorKind(id) || layout.has(id)) continue;
      node.remove();
      nodes.delete(id);
      sizeEls.delete(id);
    }
    for (const id of layout.keys()) {
      const kind = decorKind(id);
      if (!kind) continue;
      let node = nodes.get(id);
      if (!node) canvas.append((node = makeDecorNode(id, kind)));
      if (kind === 'heading') {
        const text = texts.get(id) ?? '';
        const t = node.querySelector('.cv-heading-label');
        if (t.textContent !== text) t.textContent = text;
        node.dataset.label = `Überschrift „${text}“`;
        if (editing) node.setAttribute('aria-label', `${node.dataset.label} verschieben`);
      }
    }
  }

  /** Verfügbare Breite in Zellen (ohne die Vergrößerung der Fläche beim Bearbeiten). */
  const cols = () => Math.max(1, Math.floor(root.clientWidth / CELL));
  const kindOf = (id) => decorKind(id) ?? nodes.get(id)?.dataset.kind ?? 'button';

  function place(id, p) {
    const node = nodes.get(id);
    if (!node) return;
    node.style.setProperty('--x', p.x);
    node.style.setProperty('--y', p.y);
    node.style.setProperty('--w', p.w);
    node.style.setProperty('--h', p.h);
    sizeEls.get(id).textContent = `${p.w}×${p.h}`;
    if (node.dataset.kind === 'line') {
      const vertical = p.w === 1 && p.h > 1;
      node.classList.toggle('is-vertical', vertical);
      node.firstElementChild.setAttribute('aria-orientation', vertical ? 'vertical' : 'horizontal');
    }
  }

  /** Fläche mindestens so groß wie die Anordnung (plus Spielraum beim Bearbeiten); sonst füllt sie das Fenster. */
  function sizeCanvas(layout) {
    const room = editing ? EDIT_ROOM : 0;
    const ext = extent(layout);
    // Nach rechts nur so breit wie nötig; 2 Zellen Spielraum erst, wenn beim Ziehen etwas den rechten Rand erreicht
    // (sonst wäre der Bereich sofort seitlich scrollbar). Nach unten beim Bearbeiten etwas Platz.
    const grow = drag && !limitToWindow() && ext.w >= cols() ? 2 : 0;
    canvas.style.setProperty('--cv-w', `${(Math.min(CANVAS_MAX, ext.w) + grow) * CELL}px`);
    canvas.style.setProperty('--cv-h', `${(Math.min(CANVAS_MAX, ext.h) + room) * CELL}px`);
  }

  function render() {
    if (!elements.length) return;
    let layout = work;
    let texts = workTexts;
    if (!editing) ({ layout, texts } = completeLayout(elements, saved.items, cols(), saved.decor));
    shown = layout;
    shownTexts = texts;
    syncDecor(layout, texts);
    for (const [id, p] of layout) place(id, p);
    // DOM in Lesereihenfolge: Tab-Reihenfolge und Vorlesen passen zum Bild
    const ids = readingOrder(layout);
    const current = [...canvas.children].map((n) => n.dataset.id);
    if (ids.join('\n') !== current.join('\n')) for (const id of ids) canvas.append(nodes.get(id));
    sizeCanvas(layout);
  }

  /** Etwas an der Anordnung wurde geändert: ab jetzt werden die Positionen gespeichert. */
  function changed() {
    autoMode = false;
  }

  /** Am Handy steht die Kopfleiste im Bearbeiten-Modus unter der festen Titelleiste der Shell. */
  function stickTop() {
    const bar = document.querySelector('.topbar');
    const h = bar && getComputedStyle(bar).position !== 'static' && bar.offsetHeight ? bar.offsetHeight : 0;
    top.style.setProperty('--cv-stick', `${h}px`);
  }

  function setEditing(on) {
    if (on && !elements.length) return;
    // Fokus liegt auf etwas, das gleich verschwindet oder nicht mehr fokussierbar ist: danach gezielt weitergeben
    const ae = document.activeElement;
    const focusLost = !ae || ae === document.body || [arrangeBtn, doneBtn, cancelBtn].includes(ae) || canvas.contains(ae) || tools.contains(ae);
    stickTop();
    cancelDrag();
    closeMenu();
    closeDialog?.(null);
    editing = on;
    if (on) {
      work = new Map([...shown].map(([id, p]) => [id, { ...p }]));
      workTexts = new Map(shownTexts);
      workName = saved.name || defaultName;
      nameText.textContent = workName;
      // Ohne gespeicherte Positionen bleibt die Anordnung automatisch, solange nichts verschoben wird
      autoMode = !Object.keys(saved.items).length && !Object.keys(saved.decor).length;
    } else {
      work = workTexts = null;
    }
    canvas.classList.toggle('is-editing', on);
    top.classList.toggle('is-editing', on);
    for (const node of nodes.values()) editAttrs(node, on);
    arrangeBtn.hidden = on || !elements.length;
    doneBtn.hidden = cancelBtn.hidden = !on;
    tools.hidden = !on;
    metaRow.classList.toggle('is-editing', on);
    hint('');
    render();
    if (on && extent(work).w > cols()) hint('Die Anordnung ist breiter als dieses Fenster: „An Breite anpassen“ holt alles herein.', { sticky: true });
    if (focusLost && !document.querySelector('dialog[open]')) (on ? doneBtn : arrangeBtn).focus({ preventScroll: true });
  }

  async function saveLayout() {
    if (!canEdit()) return;
    cancelDrag();
    if (!autoMode && extent(work).w > cols()) {
      const fit = el('button', { type: 'button', class: 'btn', onclick: () => closeDialog?.('fit') }, icon('width', 's'), el('span', { class: 'lbl' }, 'An Breite anpassen'));
      const choice = await openDialog('Breiter als dieses Fenster', [
        el('p', { class: 'cv-dlg-text' }, `Die Anordnung ist ${extent(work).w} Spalten breit, dieses Fenster zeigt ${cols()}. Was rechts liegt, ist nur durch seitliches Scrollen erreichbar.`),
        el('div', {}, fit),
      ], { okLabel: 'Trotzdem speichern' });
      if (choice === 'fit') return fitToWidth();
      if (choice !== true || !canEdit()) return;
    }
    saving = true;
    doneBtn.disabled = cancelBtn.disabled = true;
    try {
      const items = {};
      const decor = {};
      if (!autoMode) {
        for (const [id, p] of work) {
          const kind = decorKind(id);
          if (kind === 'heading') decor[id] = { ...p, text: workTexts.get(id) ?? '' };
          else if (kind) decor[id] = { ...p };
          else items[id] = p;
        }
      }
      const res = await api.put(deviceQuery(device.id), { version: 1, name: workName, items, decor });
      saved = { items: res.items ?? {}, decor: res.decor ?? {}, name: res.name ?? '' };
      setEditing(false);
    } catch (err) {
      showAlert(err.message || String(err), { title: 'Anordnung', autoHide: false });
    } finally {
      saving = false;
      doneBtn.disabled = cancelBtn.disabled = false;
    }
  }

  // ---- Werkzeuge ----
  function closeMenu() {
    addMenu.hidden = true;
    addBtn.setAttribute('aria-expanded', 'false');
  }
  function toggleMenu() {
    if (!canEdit()) return;
    const open = addMenu.hidden;
    addMenu.hidden = !open;
    addBtn.setAttribute('aria-expanded', String(open));
    if (!open) return;
    // Das Menü hängt an der Kopfleiste (die Werkzeugzeile scrollt am Handy seitlich und würde es abschneiden)
    const b = addBtn.getBoundingClientRect();
    const t = top.getBoundingClientRect();
    addMenu.style.left = `${Math.max(0, Math.min(b.left - t.left, t.width - addMenu.offsetWidth))}px`;
    addMenu.style.top = `${b.bottom - t.top + 4}px`;
    addMenu.querySelector('button').focus();
  }
  const onDocPointer = (e) => {
    if (!addMenu.hidden && !addMenu.contains(e.target) && !addBtn.contains(e.target)) closeMenu();
  };
  document.addEventListener('pointerdown', onDocPointer);
  addMenu.addEventListener('keydown', (e) => {
    const items = [...addMenu.querySelectorAll('button')];
    const i = items.indexOf(document.activeElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      closeMenu();
      addBtn.focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
    }
  });

  /**
   * Sichtbarer Bereich der Fläche: unter der festen Kopfleiste, über der Tab-Leiste am Handy, seitlich der
   * eigene Scrollbereich der Fläche.
   */
  function viewBounds() {
    let topEdge = Math.max(0, top.getBoundingClientRect().bottom);
    const bar = document.querySelector('.topbar');
    if (bar && getComputedStyle(bar).position !== 'static') topEdge = Math.max(topEdge, bar.getBoundingClientRect().bottom);
    let bottom = window.innerHeight;
    const rail = document.querySelector('.rail');
    if (rail && getComputedStyle(rail).position === 'fixed') bottom = Math.min(bottom, rail.getBoundingClientRect().top);
    const w = wrap.getBoundingClientRect();
    return { top: topEdge, bottom, left: Math.max(0, w.left), right: Math.min(document.documentElement.clientWidth, w.right) };
  }

  /** Element in den sichtbaren Bereich scrollen (nicht unter die Kopfleiste), senkrecht die Seite, seitlich die Fläche. */
  function reveal(node) {
    if (!node) return;
    const b = viewBounds();
    const r = node.getBoundingClientRect();
    const below = node.classList.contains('cv-deco') ? 2 * CELL : 0; // Werkzeuge stehen unter Überschrift und Linie
    if (r.top < b.top) window.scrollBy(0, r.top - b.top - CELL);
    else if (r.bottom + below > b.bottom) window.scrollBy(0, Math.min(r.bottom + below - b.bottom + CELL, r.top - b.top - CELL));
    if (r.left < b.left) wrap.scrollLeft += r.left - b.left - CELL;
    else if (r.right > b.right) wrap.scrollLeft += Math.min(r.right - b.right + CELL, r.left - b.left - CELL);
  }

  async function addDecor(kind) {
    closeMenu();
    if (!canEdit()) return;
    const count = [...work.keys()].filter((id) => decorKind(id)).length;
    if (count >= MAX_DECOR) return hint(`Höchstens ${MAX_DECOR} Überschriften und Trennlinien.`);
    let text = '';
    if (kind === 'heading') {
      text = await askText('Überschrift hinzufügen', 'Text der Überschrift', '', DECOR_TEXT_MAX);
      if (text === null || !editing) return;
    }
    const size = defaultSize(kind, cols());
    // Erster freier Platz ab dem oberen Rand des sichtbaren Bereichs, sonst irgendwo
    const fromY = Math.max(0, Math.floor((viewBounds().top - canvas.getBoundingClientRect().top) / CELL));
    const spot = findFree(work, size.w, size.h, Math.max(cols(), size.w), fromY, GAP)
      ?? findFree(work, size.w, size.h, Math.max(cols(), size.w), fromY)
      ?? findFree(work, size.w, size.h, CANVAS_MAX);
    if (!spot) return hint('Kein freier Platz mehr auf der Fläche.');
    let id;
    do id = newDecorId(kind);
    while (work.has(id));
    work.set(id, spot);
    if (kind === 'heading') workTexts.set(id, text);
    changed();
    render();
    const node = nodes.get(id);
    reveal(node);
    node.focus({ preventScroll: true });
    hint(kind === 'heading' ? 'Überschrift hinzugefügt: an die gewünschte Stelle ziehen.' : 'Trennlinie hinzugefügt: ziehen; Länge am Rand, höher als breit = senkrecht.');
  }

  async function editHeading(id) {
    const text = await askText('Überschrift ändern', 'Text der Überschrift', workTexts.get(id) ?? '', DECOR_TEXT_MAX);
    if (text === null || !editing || !work.has(id)) return;
    workTexts.set(id, text);
    changed();
    render();
    reveal(nodes.get(id));
  }

  function removeDecor(id) {
    if (!canEdit() || !decorKind(id) || !work.has(id)) return;
    const order = readingOrder(work);
    const next = order[order.indexOf(id) + 1] ?? order[order.indexOf(id) - 1];
    work.delete(id);
    workTexts.delete(id);
    changed();
    render();
    nodes.get(next)?.focus({ preventScroll: true });
    hint('Gelöscht. „Abbrechen“ holt es zurück.');
  }

  function rotate(id) {
    if (!canEdit() || decorKind(id) !== 'line' || !work.has(id)) return;
    const next = rotateLine(work.get(id));
    if (!canPlace(work, id, next)) return hint('Drehen geht hier nicht: Die Linie würde etwas überdecken oder über den Rand ragen.');
    work.set(id, next);
    changed();
    render();
    reveal(nodes.get(id));
    nodes.get(id)?.focus({ preventScroll: true });
  }

  function fitToWidth() {
    if (!canEdit()) return;
    const c = cols();
    const next = fitWidth(work, kindOf, c);
    const same = [...next].every(([id, p]) => {
      const o = work.get(id);
      return o && o.x === p.x && o.y === p.y && o.w === p.w && o.h === p.h;
    });
    if (same) return hint('Passt schon zur Breite dieses Fensters.');
    work = next;
    changed();
    render();
    hint(`An die Breite angepasst (${c} Spalten). Mit „Fertig“ speichern.`);
  }

  async function resetLayout() {
    if (!canEdit()) return;
    const ok = await confirmDialog(
      'Anordnung zurücksetzen?',
      'Dieses Gerät bekommt wieder die automatische Anordnung, die sich nach der Fensterbreite richtet. Überschriften und Trennlinien werden entfernt. Gespeichert wird erst mit „Fertig“; „Abbrechen“ behält die bisherige Anordnung.',
      'Zurücksetzen',
    );
    if (!ok || !editing) return;
    work = autoLayout(elements, cols());
    workTexts = new Map();
    autoMode = true;
    render();
    hint('Automatische Anordnung. Mit „Fertig“ speichern.', { sticky: true });
  }

  async function renameDevice() {
    if (!canEdit()) return;
    const name = await askText('Gerät umbenennen', 'Name dieses Geräts', workName, NAME_MAX);
    if (name === null || !editing) return;
    workName = name;
    nameText.textContent = name;
    hint('Neuer Name wird mit „Fertig“ gespeichert.');
  }

  async function openDevices() {
    if (!canEdit()) return;
    let list;
    try {
      list = (await api.get(`${CANVAS_API}/devices`)).devices ?? [];
    } catch (err) {
      return showAlert(err.message || String(err), { title: 'Geräte' });
    }
    if (!editing) return;
    const others = list.filter((d) => d.device !== device.id);
    const error = el('p', { class: 'cv-dlg-error', role: 'alert', hidden: true });
    const none = el('p', { class: 'cv-dlg-text empty' }, 'Im laufenden Profil ist keine Anordnung eines anderen Geräts gespeichert.');
    const ul = el('ul', { class: 'cv-devlist' });
    for (const d of others) {
      const name = d.name || 'Unbenanntes Gerät';
      const delBtn = el('button', { type: 'button', class: 'btn btn-ghost', 'aria-label': `Gespeicherte Anordnung von ${name} löschen` }, icon('trash', 's'), el('span', { class: 'lbl' }, 'Löschen'));
      const li = el(
        'li',
        {},
        el('div', { class: 'cv-dev-text' }, el('b', {}, name), el('small', {}, `${fmtWhen(d.updatedAt)} · ${d.items} Elemente · Kennung ${d.device.slice(0, 8)}`)),
        el('div', { class: 'cv-dev-actions' },
          el('button', { type: 'button', class: 'btn', onclick: () => closeDialog?.({ take: d }) }, icon('copy', 's'), el('span', { class: 'lbl' }, 'Übernehmen')),
          delBtn),
      );
      // Löschen in zwei Schritten (der Dialog ist schon offen, kein zweiter Dialog darüber)
      delBtn.addEventListener('click', async () => {
        if (!delBtn.dataset.armed) {
          delBtn.dataset.armed = '1';
          delBtn.classList.add('is-danger');
          delBtn.querySelector('.lbl').textContent = 'Wirklich löschen?';
          return;
        }
        delBtn.disabled = true;
        try {
          await api.del(deviceQuery(d.device));
          li.remove();
          if (!ul.children.length) ul.replaceWith(none);
          error.hidden = true;
        } catch (err) {
          error.textContent = err.message || String(err);
          error.hidden = false;
          delBtn.disabled = false;
        }
      });
      ul.append(li);
    }
    const res = await openDialog('Von Gerät übernehmen', [
      el('p', { class: 'cv-dlg-text' }, 'Kopiert die Anordnung eines anderen Geräts hierher (z. B. nach einem Wechsel von Adresse oder Port). Gespeichert wird erst mit „Fertig“. Fehlende Elemente bekommen einen freien Platz, unbekannte fallen weg.'),
      others.length ? ul : none,
      error,
    ]);
    if (res?.take && editing) await takeOver(res.take);
  }

  async function takeOver(d) {
    let other;
    try {
      other = await api.get(deviceQuery(d.device));
    } catch (err) {
      return showAlert(err.message || String(err), { title: 'Übernehmen' });
    }
    if (!editing) return;
    const { layout, texts } = completeLayout(elements, other.items, cols(), other.decor);
    work = layout;
    workTexts = texts;
    autoMode = !Object.keys(other.items ?? {}).length && !Object.keys(other.decor ?? {}).length;
    render();
    const wide = extent(work).w > cols() ? ' Breiter als dieses Fenster: „An Breite anpassen“ holt alles herein.' : '';
    hint(`Anordnung von „${d.name || 'Unbenanntes Gerät'}“ übernommen, mit „Fertig“ speichern.${wide}`, { sticky: true });
  }

  // ---- Ziehen und Größe ändern (Maus, Stift, Touch) ----
  /**
   * Touch und schmale Fenster: Was in die Fensterbreite passte, bleibt darin (Verschieben stoppt am rechten Rand,
   * Größe wächst nicht darüber hinaus). Was schon breiter war (z. B. übernommen), lässt sich frei bewegen.
   */
  function keepInside(rect) {
    const c = cols();
    const o = drag.orig;
    if (!limitToWindow() || o.x + o.w > c || rect.x + rect.w <= c) return rect;
    return drag.edge ? { ...rect, w: c - rect.x } : { ...rect, x: Math.max(0, c - rect.w) };
  }

  function preview(rect) {
    rect = keepInside(rect);
    const ok = canPlace(work, drag.id, rect);
    drag.rect = rect;
    drag.ok = ok;
    place(drag.id, rect);
    drag.node.classList.toggle('is-invalid', !ok);
    // Fläche wächst mit, wenn über den rechten oder unteren Rand hinaus gezogen wird
    sizeCanvas(new Map(work).set(drag.id, rect));
  }

  /** Zeigerposition relativ zur Fläche (unabhängig davon, ob Seite oder Fläche gescrollt sind). */
  function onCanvas(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    return { x: clientX - r.left, y: clientY - r.top };
  }

  /** Vorschau aus der letzten Zeigerposition (auch nach automatischem Scrollen). */
  function follow() {
    const p = onCanvas(drag.cx, drag.cy);
    const dx = p.x - drag.px0;
    const dy = p.y - drag.py0;
    preview(drag.edge ? resizeRect(drag.orig, drag.kind, drag.edge, dx, dy) : moveRect(drag.orig, dx, dy));
  }

  let scrollFrame = 0;
  /**
   * Nahe am Rand des sichtbaren Bereichs scrollt es mit, je näher, desto schneller; endet beim Loslassen.
   * Senkrecht scrollt die Seite, seitlich der Scrollbereich der Fläche. Jeder Rand erst, wenn er scharf ist
   * (siehe SCROLL_ARM).
   */
  function autoScroll() {
    scrollFrame = 0;
    if (!drag) return;
    const b = viewBounds();
    const dist = { up: drag.cy - b.top, down: b.bottom - drag.cy, left: drag.cx - b.left, right: b.right - drag.cx };
    const moved = { up: drag.sy - drag.cy, down: drag.cy - drag.sy, left: drag.sx - drag.cx, right: drag.cx - drag.sx };
    drag.dist0 ??= dist; // Abstand zu den Rändern beim Greifen
    const speed = {};
    for (const k of Object.keys(dist)) {
      // Nahe am Rand gegriffen: Bis zum Rand ist es nicht weit, dann reicht entsprechend weniger Weg
      if (dist[k] >= SCROLL_ZONE || moved[k] >= Math.min(SCROLL_ARM, Math.max(2, drag.dist0[k] / 2))) drag.armed[k] = true;
      speed[k] = drag.armed[k] && dist[k] < SCROLL_ZONE ? Math.ceil(((SCROLL_ZONE - Math.max(0, dist[k])) / SCROLL_ZONE) * SCROLL_MAX) : 0;
    }
    const sx = speed.left ? -speed.left : speed.right;
    const sy = speed.up ? -speed.up : speed.down;
    if (sx || sy) {
      const x = wrap.scrollLeft;
      const y = window.scrollY;
      if (sx) wrap.scrollLeft += sx;
      if (sy) window.scrollBy(0, sy);
      if (wrap.scrollLeft !== x || window.scrollY !== y) follow();
    }
    scrollFrame = requestAnimationFrame(autoScroll);
  }

  function startDrag(node, edge, pointerId, clientX, clientY) {
    const id = node.dataset.id;
    const p = onCanvas(clientX, clientY);
    drag = {
      id, node, edge, kind: kindOf(id), pointerId,
      px0: p.x, py0: p.y, sx: clientX, sy: clientY, cx: clientX, cy: clientY,
      armed: { up: false, down: false, left: false, right: false },
      orig: { ...work.get(id) }, rect: work.get(id), ok: true,
    };
    try {
      node.setPointerCapture(pointerId);
    } catch { /* Zeiger schon weg */ }
    node.classList.add('is-dragging');
    canvas.classList.add('is-moving');
    node.focus({ preventScroll: true });
    cancelAnimationFrame(scrollFrame);
    scrollFrame = requestAnimationFrame(autoScroll);
  }

  function cancelPress() {
    if (!press) return;
    clearTimeout(press.timer);
    press.node.classList.remove('is-pressing');
    press = null;
  }

  function endDrag(commit) {
    cancelPress();
    if (!drag) return;
    const d = drag;
    drag = null;
    cancelAnimationFrame(scrollFrame);
    scrollFrame = 0;
    d.node.classList.remove('is-dragging', 'is-invalid');
    canvas.classList.remove('is-moving');
    // drag ist schon null: das folgende lostpointercapture-Ereignis tut nichts mehr
    if (d.node.hasPointerCapture?.(d.pointerId)) d.node.releasePointerCapture(d.pointerId);
    if (commit && d.ok) {
      const o = d.orig;
      const r = d.rect;
      if (o.x !== r.x || o.y !== r.y || o.w !== r.w || o.h !== r.h) changed();
      work.set(d.id, r);
    } else if (commit) {
      hint(d.edge ? 'Größe nicht übernommen: Das Element würde ein anderes überdecken.' : 'Nicht verschoben: Dort liegt schon etwas oder es ragt über den Rand.');
    }
    render();
  }
  const cancelDrag = () => endDrag(false);

  canvas.addEventListener('pointerdown', (e) => {
    if (!canEdit() || drag || press || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (e.target.closest?.('.cv-tool')) return; // Stift/Papierkorb an Überschrift und Linie: eigener Klick
    const node = e.target.closest?.('.cv-item');
    if (!node || !canvas.contains(node)) return;
    closeMenu();
    const edge = e.target.closest('.cv-h')?.dataset.edge ?? null;
    if (e.pointerType === 'touch' && !edge && !e.target.closest('.cv-grip')) {
      // Touch auf der Fläche des Elements: auswählen (zeigt seine Größen-Griffe), erst nach langem Drücken ziehen,
      // sonst scrollt die Seite wie gewohnt
      node.focus({ preventScroll: true });
      node.classList.add('is-pressing');
      press = {
        pointerId: e.pointerId, node, x: e.clientX, y: e.clientY,
        timer: setTimeout(() => {
          const p = press;
          press = null;
          p.node.classList.remove('is-pressing');
          if (!canEdit()) return;
          try {
            navigator.vibrate?.(15);
          } catch { /* ohne Vibration */ }
          startDrag(p.node, null, p.pointerId, p.x, p.y);
        }, LONG_PRESS_MS),
      };
      return;
    }
    e.preventDefault();
    startDrag(node, edge, e.pointerId, e.clientX, e.clientY);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (press && e.pointerId === press.pointerId) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > LONG_PRESS_SLOP) cancelPress();
      return;
    }
    if (!drag || e.pointerId !== drag.pointerId) return;
    drag.cx = e.clientX;
    drag.cy = e.clientY;
    follow();
  });
  canvas.addEventListener('pointerup', (e) => {
    if (press && e.pointerId === press.pointerId) cancelPress();
    if (drag && e.pointerId === drag.pointerId) endDrag(true);
  });
  canvas.addEventListener('pointercancel', (e) => {
    if (press && e.pointerId === press.pointerId) cancelPress();
    if (drag && e.pointerId === drag.pointerId) cancelDrag();
  });
  // Zeiger verloren (z. B. Fensterwechsel mitten im Ziehen): abbrechen statt bis zum nächsten Loslassen weiterzuziehen
  canvas.addEventListener('lostpointercapture', (e) => {
    if (drag && e.pointerId === drag.pointerId) cancelDrag();
  });
  // Während des Ziehens per Touch scrollt nicht der Finger die Seite (das macht autoScroll am Rand)
  canvas.addEventListener('touchmove', (e) => {
    if (drag) e.preventDefault();
  }, { passive: false });
  // Langes Drücken öffnet sonst das Kontextmenü bzw. markiert Text
  canvas.addEventListener('contextmenu', (e) => {
    if (editing) e.preventDefault();
  });
  canvas.addEventListener('click', (e) => {
    const tool = e.target.closest?.('.cv-tool');
    if (!tool || !canEdit()) return;
    const id = tool.closest('.cv-item')?.dataset.id;
    if (tool.dataset.act === 'edit') void editHeading(id);
    else if (tool.dataset.act === 'rotate') rotate(id);
    else if (tool.dataset.act === 'delete') removeDecor(id);
  });
  canvas.addEventListener('dblclick', (e) => {
    const node = e.target.closest?.('.cv-heading');
    if (canEdit() && node) void editHeading(node.dataset.id);
  });
  canvas.addEventListener('keydown', (e) => {
    if (!canEdit()) return;
    if (e.key === 'Escape' && drag) return cancelDrag();
    const node = e.target.closest?.('.cv-item');
    if (!node || drag || e.target !== node) return;
    const id = node.dataset.id;
    if ((e.key === 'Delete' || e.key === 'Backspace') && decorKind(id)) {
      e.preventDefault();
      return removeDecor(id);
    }
    if ((e.key === 'Enter' || e.key === 'F2') && decorKind(id) === 'heading') {
      e.preventDefault();
      return void editHeading(id);
    }
    if ((e.key === 'r' || e.key === 'R') && decorKind(id) === 'line') {
      e.preventDefault();
      return rotate(id);
    }
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!step) return;
    e.preventDefault();
    const p = work.get(id);
    const next = e.shiftKey ? resizeBy(p, kindOf(id), step[0], step[1]) : { x: p.x + step[0], y: p.y + step[1], w: p.w, h: p.h };
    if (!canPlace(work, id, next)) return hint('Geht nicht: Dort liegt schon etwas oder es ragt über den Rand.');
    work.set(id, next);
    changed();
    render();
    reveal(node);
    node.focus({ preventScroll: true });
  });

  // Fenstergröße: automatische Anordnung passt sich der Breite an (gespeicherte bleibt, wie sie ist)
  let resizeFrame = 0;
  const onResize = () => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      stickTop();
      closeMenu();
      if (!editing) render();
    });
  };
  window.addEventListener('resize', onResize);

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

  // ---- Sperre für Finger und Mausknöpfe, die beim Anordnen aufgesetzt wurden (siehe LOCK_AFTER_MS) ----
  const lockedPointers = new Map(); // pointerId -> Zeitpunkt des Aufsetzens
  let lockUntil = 0;
  const onLockDown = (e) => {
    if (editing || saving) lockedPointers.set(e.pointerId, performance.now());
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

  /**
   * Einziger Weg zu einem Tastendruck. Im Anordnen-Modus (und solange gespeichert wird) wird nie gesendet,
   * egal wie der Klick zustande kommt (nicht nur per CSS gesperrt); auch nicht durch einen Finger, der noch beim
   * Anordnen aufgesetzt wurde und erst danach losgelassen wird.
   */
  function pressButton(b) {
    if (editing || saving || drag || press || gestureLocked()) return;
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
  }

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
          onclick: () => pressButton(b),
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
      const res = await api.get(deviceQuery(device.id));
      saved = { items: res.items ?? {}, decor: res.decor ?? {}, name: res.name ?? '' };
    } catch (err) {
      showAlert(`Anordnung nicht geladen, Elemente stehen in der Standard-Anordnung (${err.message || err})`, { title: 'Anordnung' });
    }
    render();
    arrangeBtn.hidden = !elements.length;
    refreshAvailability();
    if (telemetryOn) await startTelemetry(data);
  } catch (err) {
    // Ohne Buttons ist die Seite leer: Meldung stehen lassen statt automatisch auszublenden
    showAlert(err.message || String(err), { title: 'Fehler', autoHide: false });
  }

  return () => {
    cancelDrag();
    closeDialog?.(null);
    window.removeEventListener('resize', onResize);
    document.removeEventListener('pointerdown', onDocPointer);
    window.removeEventListener('pointerdown', onLockDown, true);
    window.removeEventListener('pointerup', onLockUp, true);
    window.removeEventListener('pointercancel', onLockUp, true);
    cancelAnimationFrame(resizeFrame);
    cancelAnimationFrame(scrollFrame);
    clearTimeout(alertTimer);
    clearTimeout(hintTimer);
    for (const t of timers) clearTimeout(t);
    timers.clear();
  };
}
