import { el, icon, chip, pageHead, panel, button, fmtDec } from '/ui.js';
import { BUTTON_ICONS } from '/icons.js';
import { createShipView } from './shipView.js';
import { applyMessage, buttonState, statusLine, instrumentRows } from './telemetryView.js';
import {
  CELL, CANVAS_MAX, DECOR_TEXT_MAX, GAP, GROUP_STYLES, GROUP_TEXT_MAX, LAYOUT_VERSION, MAX_DECOR, MAX_GROUPS, NAME_MAX, PANEL_IDS, autoLayout, buttonKey,
  canMoveGroup, canPlace, cleanText, collapseView, collisions, completeLayout, decorKind, defaultDeviceName, defaultSize, extent, findFree, fitWidth, groupGrips,
  groupOf, isDeviceId, isGroupId, isVerticalLine, keyStep, membersOf, moveGroupBy, moveRect, newBudget, newDecorId, newDeviceId, placeNewButtons, readingOrder,
  resizeBy, resizeRect, resolveOverlaps, rotateLine, snap, snapSticky, toolbarSpot,
} from './canvasLayout.js';
import { SHAPE_NAME_MAX, clipPathOf, customShapeId, customShapeRef, geometryKey, labelBox, shapeMask } from './shapeGeometry.js';
import { copyName, maskOutline } from './shapeEditor.js';
import { openShapeEditor, shapeThumb } from './shapeEditorView.js';
import { fillKey, sizeKeyShape } from './keyFace.js';
import { styleKey } from './buttonStyle.js';
import { styleEditor } from './buttonStyleView.js';
import { DEFAULT_SHAPE, LABEL_MAX, MODIFIERS, SHAPES, comboOf, idOfKey, keyFromCode, normalizeKeySpec, parseAction, parseHold } from './buttonDefs.js';

const ALERT_MS = 6000;
const FLASH_MS = 220;
const FAILED_MS = 700;
const LOG_MAX = 12;
const HINT_MS = 4000;
/** Freie Zellen unten (192 px), damit man im Bearbeiten-Modus nach unten über den Rand hinaus ziehen kann. */
const EDIT_ROOM = 16;
const DEVICE_KEY = 'bh-device-id';
/** Eingeklappte Gruppenrahmen dieses Browsers je Profil (nur Ansicht, nie in der gespeicherten Anordnung). */
const COLLAPSE_KEY = 'bh-cv-collapsed-';
/** Rahmenstile mit Namen (Reihenfolge wie GROUP_STYLES). */
const GROUP_STYLE_NAMES = { solid: 'Durchgezogen', dashed: 'Gestrichelt', hazard: 'Warnstreifen' };
/** Touch: so lange auf einem Element liegen bleiben, bis es mitgeht; vorher scrollt der Finger die Seite. */
const LONG_PRESS_MS = 400;
/** Bewegt sich der Finger vorher weiter als so viele Pixel, ist es Scrollen. */
const LONG_PRESS_SLOP = 10;
/**
 * Finger und Stift: Hysterese beim Einrasten (px). Die Lage wechselt erst, wenn der Weg eine halbe Zelle plus so viel
 * über die aktuelle Zelle hinausgeht (snapSticky); Zittern an einer Zellgrenze versetzt nichts.
 */
const TOUCH_SNAP_SLOP = 3;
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
/** Experimentelle Funktion: eigene Button-Formen (src/core/experimental.ts). */
const SHAPE_FEATURE = 'controls.shapeEditor';
/** Experimentelle Funktion: Gruppenrahmen anlegen und Titel/Stil ändern (vorhandene gehen immer). */
const GROUP_FEATURE = 'controls.groups';
/** Experimentelle Funktion: Button-Gestaltung setzen und ändern (gespeicherte wird immer gezeigt). */
const STYLE_FEATURE = 'controls.buttonStyle';
const SVG_NS = 'http://www.w3.org/2000/svg';
const BUTTONS_API = '/api/controls/buttons';
const SHAPES_API = '/api/controls/shapes';
const shapeUrl = (id) => `${SHAPES_API}/${encodeURIComponent(id)}`;
const buttonUrl = (id) => `${BUTTONS_API}/${encodeURIComponent(id)}`;
/** Namen der Panels (Arten wie in elements), z. B. im Dialog „Ausgeblendete Elemente“. */
const PANEL_NAMES = { log: 'Rückmeldung', telemetry: 'Instrumente', ship: 'Schiff' };
/** Namen der Zustandsfelder für die Auswahl im Button-Dialog (nur Anzeige). */
const STATE_NAMES = {
  'vehicle.lights': 'Lichter', 'vehicle.landed': 'Gelandet', 'vehicle.gear': 'Fahrwerk', 'vehicle.vtol': 'VTOL',
  'vehicle.doors': 'Türen', 'vehicle.doorsLocked': 'Türen verriegelt', 'vehicle.masterMode': 'Modus (NAV/SCM)',
  'vehicle.spooled': 'Quantum bereit', 'vehicle.boost': 'Boost', 'vehicle.power': 'Energie',
};
/** Anzeige einer gedrückten Taste im Dialog (Beschriftung auf dieser Tastatur). */
const KEY_SHOWN = { Control: 'Strg', Shift: 'Umschalt', Alt: 'Alt', AltGraph: 'AltGr', ' ': 'Leertaste', Escape: 'Esc', Tab: 'Tab', Enter: 'Enter' };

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
  let telemetryOn = false;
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
  const menuItem = (onclick, label, hint) =>
    el('button', { type: 'button', role: 'menuitem', class: 'cv-menu-item', onclick }, el('b', {}, label), el('small', {}, hint));
  const hiddenItemHint = el('small', {}, 'keine');
  const hiddenItem = el('button', { type: 'button', role: 'menuitem', class: 'cv-menu-item', onclick: () => openHidden() }, el('b', {}, 'Ausgeblendete Elemente'), hiddenItemHint);
  // Nur mit eingeschalteten experimentellen Funktionen sichtbar (siehe onShapeSwitch)
  const shapesItem = menuItem(() => void openShapeLibrary(), 'Formen verwalten …', 'Eigene Button-Formen (experimentell), für alle Profile');
  shapesItem.hidden = true;
  const groupItem = menuItem(() => void addGroup(), 'Gruppenrahmen', 'Rahmen mit Titel, Inhalt hineinziehen (experimentell)');
  groupItem.hidden = true;
  const addMenu = el(
    'div',
    { class: 'cv-menu', role: 'menu', 'aria-label': 'Element hinzufügen', hidden: true },
    menuItem(() => addButton(), 'Button', 'Taste, Symbol, Form – für alle Geräte dieses Profils'),
    menuItem(() => addDecor('heading'), 'Überschrift', 'Text, z. B. „Start & Landung“'),
    menuItem(() => addDecor('line'), 'Trennlinie', 'waagerecht oder senkrecht'),
    groupItem,
    hiddenItem,
    shapesItem,
  );
  const nameText = el('b', { class: 'cv-device-name' });
  const tools = el(
    'div',
    { class: 'cv-tools', role: 'toolbar', 'aria-label': 'Anordnen', hidden: true },
    addBtn,
    button('Vorlage laden …', { iconName: 'module', onclick: openPresets }),
    button('An Breite anpassen', { iconName: 'width', onclick: fitToWidth }),
    button('Von Gerät übernehmen …', { iconName: 'copy', onclick: openDevices }),
    button('Zurücksetzen', { iconName: 'reset', onclick: resetLayout }),
    button('Alles löschen', { iconName: 'trash', onclick: clearAll }),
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
  const emptyNote = el('p', { class: 'empty', hidden: true });
  // Seite und Server rechnen in verschiedenen Rastern (z. B. Server auf eine neue Version aktualisiert): nur Neuladen hilft
  const staleEl = el(
    'div',
    { class: 'alert cv-stale', role: 'alert', hidden: true },
    icon('edge'),
    el('p', {}, 'Diese Seite ist veraltet. Bitte neu laden.'),
    button('Neu laden', { iconName: 'reset', onclick: () => location.reload() }),
  );
  const top = el('div', { class: 'cv-top' }, head, tools, addMenu, staleEl, alertEl, emptyNote);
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
   * Fokus nach einem Dialog zurück: an das auslösende Element, sonst (gelöscht, ausgeblendet, z. B. Eintrag im
   * geschlossenen Menü oder Werkzeug eines nicht mehr gewählten Elements) an sein Element auf der Fläche, sonst an
   * „Element hinzufügen“. Nie auf BODY fallen lassen, solange es ein sinnvolles Ziel gibt.
   */
  function restoreFocus(opener) {
    for (const t of [opener, opener?.closest?.('.cv-item'), addBtn]) {
      if (!t?.isConnected || t === document.body) continue;
      t.focus({ preventScroll: true });
      if (document.activeElement === t) return;
    }
  }

  /**
   * Zeigt den Dialog. body: Knoten; okLabel: Text des Bestätigen-Knopfs (ohne: nur „Schließen“); cancelLabel: Text des
   * Abbrechen-Knopfs; validate(): Ergebnis oder null (Dialog bleibt offen); onOpen(dlg): nach dem Öffnen. Gibt das
   * Ergebnis zurück, null bei Abbruch.
   */
  function openDialog(title, body, { okLabel, cancelLabel, danger = false, validate = () => true, onOpen } = {}) {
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
      const cancel = el('button', { type: 'button', class: 'btn btn-ghost', onclick: () => dlg.close() }, el('span', { class: 'lbl' }, cancelLabel ?? (okLabel ? 'Abbrechen' : 'Schließen')));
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
          if (!document.querySelector('dialog[open]')) restoreFocus(opener);
          resolve(result);
        },
        { once: true },
      );
      closeDialog = close;
      root.append(dlg);
      dlg.showModal();
      onOpen?.(dlg);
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

  // ---- Eigene Formen (experimentell): Editor, Bibliothek, Schalter ----
  /** Experimentelle Funktion „eigene Button-Formen“ frei? (Schalter unter Einstellungen → Allgemein, ohne Neustart) */
  const shapeOn = () => api.experimental?.(SHAPE_FEATURE) === true;
  const groupsOn = () => api.experimental?.(GROUP_FEATURE) === true;
  const styleOn = () => api.experimental?.(STYLE_FEATURE) === true;
  /** Offener Formen-Editor ({ done, close }) oder null. Solange er offen ist, sendet pressButton nichts. */
  let activeEditor = null;
  /** „Formen verwalten“ ist gerade offen (wird beim Ausschalten geschlossen). */
  let libraryOpen = false;
  /** Offene Button-Dialoge, die ihre Formen-Auswahl bei Änderungen neu aufbauen (Argument: Schalter geändert). */
  const shapeWatchers = new Set();

  /** Beispiel für die Vorschau im Formen-Editor aus einem Button (Beschriftung, Symbol, Taste, Halten, Größe in Zellen). */
  const sampleOf = (b, size) => {
    const gameAction = driverName === 'game-action' && b.action;
    return {
      label: b.label,
      iconName: b.icon ?? 'key',
      keyText: gameAction ? b.action : b.keys,
      isAction: !!gameAction,
      holdText: b.hold ? `Halten · ${fmtDec(b.hold / 1000, 1)} s` : '',
      style: b.style ?? null,
      w: size?.w,
      h: size?.h,
    };
  };
  /**
   * Editor öffnen (shape: vorhandene Form oder null = neu). Gibt die gespeicherte Form oder null zurück. Vorschau:
   * sample, sonst der erste Nutzer der Form im laufenden Profil (mit seiner Größe), sonst nur dessen Beschriftung.
   */
  async function editShape(shape, usedBy = [], sample = null) {
    if (activeEditor || !shapeOn()) return null;
    if (!sample && usedBy.length) {
      const mine = usedBy.find((u) => u.profile === (info.profile ?? 'live') && byId.has(u.id));
      sample = mine ? sampleOf(byId.get(mine.id), (editing ? work : shown)?.get(mine.id)) : { label: usedBy[0].label };
    }
    activeEditor = openShapeEditor({ host: root, api, shape, usedBy, sample });
    try {
      return await activeEditor.done;
    } finally {
      activeEditor = null;
    }
  }

  /** Formen verwalten: Liste mit Vorschau und Verwendung; neu, bearbeiten, duplizieren, umbenennen, löschen. */
  async function openShapeLibrary() {
    closeMenu();
    let errorText = '';
    let errorButtons = [];
    for (;;) {
      if (!canEdit() || !shapeOn()) return;
      let data;
      try {
        data = await api.get(SHAPES_API);
      } catch (err) {
        return showAlert(err.message || String(err), { title: 'Formen' });
      }
      if (!canEdit() || !shapeOn()) return;
      const list = data.shapes ?? [];
      const max = data.limits?.shapes ?? 50;
      const act = (a, x, label, iconName, cls = '') =>
        el('button', { type: 'button', class: `btn ${cls}`.trim(), 'aria-label': `${label}: ${x.name}`, title: label, onclick: () => closeDialog?.({ act: a, id: x.id }) },
          icon(iconName, 's'), el('span', { class: 'lbl' }, label));
      const ul = el('ul', { class: 'cv-devlist cv-shapelist' });
      for (const x of list) {
        const users = x.usedBy ?? [];
        const usage = users.length ? `von ${users.length === 1 ? 'einem Button' : `${users.length} Buttons`} benutzt` : 'nicht benutzt';
        const who = users.map((u) => `${u.label} (${String(u.profile).toUpperCase()})`).join(', ');
        ul.append(el('li', {},
          shapeThumb(x),
          el('div', { class: 'cv-dev-text' }, el('b', {}, x.name), el('small', { title: who || null }, `${x.w} × ${x.h} Zellen · ${usage}`)),
          el('div', { class: 'cv-dev-actions' },
            act('edit', x, 'Bearbeiten', 'pen'),
            act('copy', x, 'Duplizieren', 'copy'),
            act('rename', x, 'Umbenennen', 'swap'),
            act('delete', x, 'Löschen', 'trash', 'btn-ghost'))));
      }
      const newBtn = el('button', { type: 'button', class: 'btn btn-primary', disabled: list.length >= max, onclick: () => closeDialog?.({ act: 'new' }) },
        icon('plus', 's'), el('span', { class: 'lbl' }, 'Neue Form …'));
      const error = el('div', { class: 'cv-dlg-error', role: 'alert', hidden: !errorText },
        el('p', { class: 'cv-dlg-error' }, errorText),
        errorButtons.length ? el('ul', {}, errorButtons.map((b) => el('li', {}, `„${b.label}“ (${String(b.profile).toUpperCase()})`))) : null);
      libraryOpen = true;
      const choice = await openDialog('Formen verwalten', [
        el('p', { class: 'cv-dlg-text' }, 'Eigene Button-Formen (experimentell), gemeinsam für LIVE und PTU. Zuweisen: Button bearbeiten → „Form“ → „Eigene Form …“.'),
        el('div', { class: 'cv-shapelist-head' }, newBtn, el('small', { class: 'cv-small' }, `${list.length} von ${max} Formen`)),
        list.length ? ul : el('p', { class: 'cv-dlg-text empty' }, 'Noch keine eigenen Formen.'),
        error,
      ]);
      libraryOpen = false;
      errorText = '';
      errorButtons = [];
      if (!choice || !canEdit() || !shapeOn()) return;
      const x = list.find((s) => s.id === choice.id);
      try {
        if (choice.act === 'new') await editShape(null);
        else if (!x) continue;
        else if (choice.act === 'edit') await editShape(x, x.usedBy ?? []);
        else if (choice.act === 'copy') await api.post(SHAPES_API, { name: copyName(x.name, list.map((s) => s.name)), points: x.points, label: x.label ?? null, parts: x.parts ?? null });
        else if (choice.act === 'rename') {
          const name = await askText('Form umbenennen', 'Name der Form', x.name, SHAPE_NAME_MAX);
          if (name !== null && name !== x.name && shapeOn()) await api.patch(shapeUrl(x.id), { name });
        } else if (choice.act === 'delete') {
          // Benutzt: nicht erst fragen, der Server lehnt ab und nennt die Buttons
          const ok = (x.usedBy ?? []).length || await confirmDialog('Form löschen?', `„${x.name}“ wird aus der Bibliothek gelöscht (für LIVE und PTU).`, 'Löschen');
          if (ok && shapeOn()) await api.del(shapeUrl(x.id));
        }
      } catch (err) {
        errorText = err.message || String(err);
        errorButtons = Array.isArray(err.body?.buttons) ? err.body.buttons : [];
      }
    }
  }

  /** Schalter geändert (auch auf einem anderen Gerät): Einträge zeigen/verstecken, Editor und Bibliothek schließen. */
  function onShapeSwitch() {
    const on = shapeOn();
    shapesItem.hidden = !on;
    if (!on && activeEditor) {
      // Schließen statt nur lesen: Speichern ginge ohnehin nicht mehr (Server antwortet 403)
      activeEditor.close();
      showAlert('Experimentelle Funktionen wurden ausgeschaltet: Der Formen-Editor ist geschlossen, ungespeicherte Änderungen sind verworfen. Vorhandene Formen bleiben.', { title: 'Formen', autoHide: false });
    }
    if (!on && libraryOpen) closeDialog?.(null);
    for (const fn of shapeWatchers) fn(true);
  }
  api.onExperimental?.(() => onShapeSwitch());
  onShapeSwitch();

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
  const elements = []; // [{ id, kind }] sichtbare Buttons (Reihenfolge des Profils), dann Panels; ohne Gestaltungselemente
  const panels = []; // [{ id, kind }] Rückmeldung, Telemetrie, Schiff
  const nodes = new Map(); // id -> .cv-item (auch Überschriften und Trennlinien)
  const sizeEls = new Map(); // id -> Größenanzeige im Bearbeiten-Modus
  let saved = { items: {}, decor: {}, name: '', hidden: [] }; // gespeicherter Stand dieses Geräts
  let buttons = []; // Buttons des Profils vom Server (für alle Geräte gleich)
  let shapeLib = new Map(); // ID -> eigene Form (Bibliothek für beide Profile, auch bei ausgeschalteter Funktion)
  const shapeOfKey = new Map(); // Schlüssel im Layout -> eigene Form des Buttons (nur Buttons mit bekannter eigener Form)
  /** Belegung für canvasLayout.js: Buttons mit eigener Form belegen nur die Zellen ihrer Maske. */
  const occ = (key, w, h) => {
    const s = shapeOfKey.get(key);
    return s ? shapeMask(s, w, h) : null;
  };
  let info = { stateFields: [], limits: { buttons: 64 }, profile: 'live' };
  let keyInfo = null; // { keys, aliases } für den Button-Dialog (einmal geladen)
  let presetList = null; // Vorlagen (einmal geladen)
  let workHidden = null; // im Bearbeiten-Modus: auf diesem Gerät ausgeblendete Buttons (Schlüssel wie im Layout)
  let shown = new Map(); // zuletzt gezeigtes Layout
  let shownTexts = new Map(); // Texte der gezeigten Überschriften
  let shownGroups = new Map(); // Titel und Stil der gezeigten Gruppenrahmen (id -> { text, style })
  let work = null; // Layout im Bearbeiten-Modus (Elemente und Gestaltungselemente)
  let workTexts = null; // Texte der Überschriften im Bearbeiten-Modus
  let workGroups = null; // Titel und Stil der Gruppenrahmen im Bearbeiten-Modus
  let workName = '';
  /** true: beim Speichern keine Positionen schicken, die Seite ordnet weiter automatisch nach der Fensterbreite an. */
  let autoMode = false;
  let editing = false;
  let saving = false;
  let drag = null;
  let press = null; // Touch: wartet auf langes Drücken
  let hintTimer = null;
  /** Die Seite passt nicht zur Anordnung des Servers (andere Version oder Zellgröße): Anordnen gesperrt, neu laden. */
  let stale = false;
  /** Anordnung darf gerade geändert werden (nicht während des Speicherns). */
  const canEdit = () => editing && !saving;
  /** Touch und schmale Fenster: Ziehen und Größe nur innerhalb der Fensterbreite (kein seitliches Wischen nötig). */
  const limitToWindow = () => coarse || window.innerWidth <= 520;

  // ---- Gruppenrahmen: Schalter, Einklappen (Ansicht dieses Browsers) ----
  /** Dialog für Titel und Stil eines Rahmens ist offen (wird beim Ausschalten geschlossen). */
  let groupDialogOpen = false;
  /** IDs eingeklappter Rahmen (Normalmodus). Ohne nutzbaren Browser-Speicher gilt der Zustand nur für diese Sitzung. */
  let collapsed = new Set();
  const collapseKey = () => `${COLLAPSE_KEY}${info.profile ?? 'live'}`;
  function loadCollapsed() {
    try {
      const v = JSON.parse(localStorage.getItem(collapseKey()) ?? '[]');
      collapsed = new Set(Array.isArray(v) ? v.filter(isGroupId) : []);
    } catch { /* Speicher gesperrt oder kaputt: Zustand der Sitzung behalten */ }
  }
  function storeCollapsed() {
    try {
      localStorage.setItem(collapseKey(), JSON.stringify([...collapsed]));
    } catch { /* ohne Speicher nur für diese Sitzung */ }
  }
  /** Nach dem Laden einer Anordnung: eingeklappte IDs ohne Rahmen vergessen. */
  function pruneCollapsed() {
    const keep = [...collapsed].filter((id) => isGroupId(id) && saved.decor?.[id]);
    if (keep.length === collapsed.size) return;
    collapsed = new Set(keep);
    storeCollapsed();
  }
  /** Rahmen im Normalmodus ein- oder ausklappen (Titelleiste antippen). */
  function toggleCollapse(id) {
    if (editing || !shown.has(id)) return;
    if (collapsed.has(id)) collapsed.delete(id);
    else collapsed.add(id);
    storeCollapsed();
    render();
  }

  /**
   * Schalter „Experimentelle Funktionen“ geändert (ohne Neustart, auch von einem anderen Gerät): Menüeintrag und Stift
   * zeigen/verstecken. Aus beim Anordnen: offenen Rahmen-Dialog schließen, neue Rahmen entfernen (Inhalt bleibt), Titel
   * und Stil der übrigen auf den gespeicherten Stand zurück; sonst lehnte der Server „Fertig“ ab (403). Verschieben,
   * Größe und Löschen gehen weiter.
   */
  function onGroupSwitch() {
    const on = groupsOn();
    groupItem.hidden = !on;
    canvas.classList.toggle('cv-groups-locked', !on);
    if (on) return;
    const dialogWasOpen = groupDialogOpen;
    if (groupDialogOpen) closeDialog?.(null);
    let changes = 0;
    if (editing && work && workGroups) {
      for (const id of [...workGroups.keys()]) {
        const s = saved.decor?.[id];
        if (!s || !isGroupId(id)) {
          if (drag?.id === id) cancelDrag();
          work.delete(id);
          workGroups.delete(id);
          changes++;
          continue;
        }
        const g = workGroups.get(id);
        if (g.text !== s.text || g.style !== s.style) {
          workGroups.set(id, { text: s.text, style: s.style });
          changes++;
        }
      }
      if (changes) render();
    }
    if (dialogWasOpen || changes) {
      showAlert('Experimentelle Funktionen aus: neue Gruppenrahmen entfernt, Titel/Stil zurückgesetzt. Verschieben, Größe und Löschen gehen weiter.', { title: 'Gruppenrahmen', autoHide: false });
    }
  }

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
    const content = node.querySelector(':scope > .key, :scope > .panel, :scope > .cv-group-title');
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
    const cls = kind === 'button' ? 'button' : kind === 'heading' || kind === 'line' ? `deco cv-${kind}` : kind === 'group' ? 'group' : 'panel';
    const node = el('div', { class: `cv-item cv-${cls}`, 'data-id': id, 'data-kind': kind, 'data-label': label }, content, extra, grip, size, handles);
    nodes.set(id, node);
    sizeEls.set(id, size);
    return node;
  }

  /** Panel auf die Fläche legen (Rückmeldung, Telemetrie, Schiff). */
  function addPanel(id, kind, content, label, extra = []) {
    panels.push({ id, kind });
    canvas.append(makeNode(id, kind, content, label, extra));
    rebuildElements();
  }

  /** Ausgeblendete Buttons und Panels dieses Geräts (beim Bearbeiten der Arbeitsstand). */
  const hiddenNow = () => (editing ? workHidden : new Set(saved.hidden ?? []));
  /** Schlüssel eines bekannten Buttons oder Panels (nur diese dürfen in hidden, sonst lehnt der Server ab). */
  const isElementKey = (id) => idOfKey(id, buttons) !== null || panels.some((p) => p.id === id);
  /** Sichtbare Buttons und Panels neu zusammenstellen (nach Änderungen an Buttons oder Ausblenden). */
  function rebuildElements() {
    const hidden = hiddenNow();
    elements.length = 0;
    for (const b of buttons) if (!hidden.has(buttonKey(b.id))) elements.push({ id: buttonKey(b.id), kind: 'button' });
    elements.push(...panels.filter((p) => !hidden.has(p.id)));
    const n = buttons.filter((b) => hidden.has(buttonKey(b.id))).length + panels.filter((p) => hidden.has(p.id)).length;
    hiddenItemHint.textContent = n ? `${n} auf diesem Gerät ausgeblendet` : 'keine';
    updateEmptyNote();
  }
  /** Hinweis bei leerer Seite: noch keine Buttons im Profil, oder Arbeitsfläche geleert („Alles löschen“). */
  function updateEmptyNote() {
    let text = '';
    if (!panels.length) text = ''; // noch nicht geladen
    else if (!buttons.length) text = 'Noch keine Buttons: „Anordnen“, dann „Vorlage laden …“ oder „Element hinzufügen“ → „Button“.';
    else if (!elements.length && !(editing ? work : shown)?.size) {
      text = editing
        ? 'Arbeitsfläche ist leer: „Element hinzufügen“ → „Ausgeblendete Elemente“ holt Buttons und Panels zurück.'
        : 'Arbeitsfläche ist leer: „Anordnen“ → „Element hinzufügen“ → „Ausgeblendete Elemente“.';
    }
    if (emptyNote.textContent !== text) emptyNote.textContent = text;
    emptyNote.hidden = !text;
  }
  const buttonOfKey = (key) => byId.get(idOfKey(key, buttons));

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

  /**
   * Gruppenrahmen: Rahmen, Titelleiste (im Normalmodus ein Knopf zum Einklappen, überall: der Zustand gilt ohnehin je
   * Gerät, und ein einheitliches Verhalten braucht keine Medienabfragen), Werkzeuge im Anordnen-Modus. Die Titelleiste ist
   * kein .key und geht nie über pressButton.
   */
  function makeGroupNode(id) {
    const title = el('button', { type: 'button', class: 'cv-group-title', 'aria-expanded': 'true', onclick: () => toggleCollapse(id) },
      el('span', { class: 'cv-group-label' }), icon('up', 's'));
    const toolsEl = el(
      'span',
      { class: 'cv-deco-tools' },
      decorTool('edit-group', 'Titel und Stil ändern', 'pen'),
      decorTool('delete', 'Rahmen löschen (Inhalt bleibt)', 'trash'),
    );
    const node = makeNode(id, 'group', [el('span', { class: 'cv-group-frame', 'aria-hidden': 'true' }), title], 'Gruppenrahmen', toolsEl);
    if (editing) editAttrs(node, true);
    return node;
  }

  /** Knoten der Überschriften, Trennlinien und Gruppenrahmen an layout/texts/groups angleichen (anlegen, Text, entfernen). */
  function syncDecor(layout, texts, groups) {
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
      if (!node) canvas.append((node = kind === 'group' ? makeGroupNode(id) : makeDecorNode(id, kind)));
      if (kind === 'group') {
        const g = groups?.get(id) ?? { text: '', style: 'solid' };
        if (node.dataset.style !== g.style) node.dataset.style = g.style;
        const t = node.querySelector('.cv-group-label');
        if (t.textContent !== g.text) t.textContent = g.text;
        const tb = node.querySelector('.cv-group-title');
        if (tb.title !== g.text) tb.title = g.text; // voller Titel, wenn er gekürzt ist (schmaler Rahmen)
        node.dataset.label = `Gruppenrahmen „${g.text}“`;
        if (editing) node.setAttribute('aria-label', `${node.dataset.label} verschieben (mit Inhalt)`);
        continue;
      }
      if (kind === 'heading') {
        const text = texts.get(id) ?? '';
        const t = node.querySelector('.cv-heading-label');
        if (t.textContent !== text) t.textContent = text;
        node.dataset.label = `Überschrift „${text}“`;
        if (editing) node.setAttribute('aria-label', `${node.dataset.label} verschieben`);
      }
    }
  }

  /**
   * Verfügbare Breite in Zellen (ohne die Vergrößerung der Fläche beim Bearbeiten), auf ganze 24 px abgerundet: Die
   * automatische Anordnung, „An Breite anpassen“ und Platzsuche entscheiden so wie in Layout-Version 1 (höchstens eine 12-px-Spalte
   * am rechten Rand bleibt ungenutzt).
   */
  const cols = () => 2 * Math.max(1, Math.floor(root.clientWidth / (2 * CELL)));
  const kindOf = (id) => decorKind(id) ?? nodes.get(id)?.dataset.kind ?? 'button';

  function place(id, p) {
    const node = nodes.get(id);
    if (!node) return;
    node.style.setProperty('--x', p.x);
    node.style.setProperty('--y', p.y);
    node.style.setProperty('--w', p.w);
    node.style.setProperty('--h', p.h);
    if (node.dataset.kind === 'button') sizeKeyShape(node.querySelector(':scope > .key'), p.w * CELL, p.h * CELL);
    const size = sizeEls.get(id);
    size.textContent = `${p.w}×${p.h}`;
    size.title = `${p.w * CELL}×${p.h * CELL} px`;
    const shape = shapeOfKey.get(id);
    if (shape) {
      // Inhalt, Griffe und Größenanzeige liegen im Beschriftungsfeld der Form (ändert sich mit der Größe)
      const lb = labelBox(shape, p.w, p.h);
      for (const k of ['x', 'y', 'w', 'h']) node.style.setProperty(`--lb-${k}`, lb[k]);
      // Belegte Zellen (im Bearbeiten-Modus am gewählten Element sichtbar, siehe shell.css .cv-mask)
      let m = node.querySelector(':scope > .cv-mask');
      if (!m) {
        m = document.createElementNS(SVG_NS, 'svg');
        m.setAttribute('class', 'cv-mask');
        m.setAttribute('preserveAspectRatio', 'none');
        m.setAttribute('aria-hidden', 'true');
        m.append(document.createElementNS(SVG_NS, 'path'));
        node.append(m);
      }
      m.setAttribute('viewBox', `0 0 ${p.w} ${p.h}`);
      m.firstChild.setAttribute('d', maskOutline(shapeMask(shape, p.w, p.h), p.w, p.h));
    }
    if (node.dataset.kind === 'line') {
      const vertical = isVerticalLine(p);
      node.classList.toggle('is-vertical', vertical);
      node.firstElementChild.setAttribute('aria-orientation', vertical ? 'vertical' : 'horizontal');
    }
  }

  /** Fläche mindestens so groß wie die Anordnung (plus Spielraum beim Bearbeiten); sonst füllt sie das Fenster. */
  function sizeCanvas(layout) {
    const room = editing ? EDIT_ROOM : 0;
    const ext = extent(layout);
    // Nach rechts nur so breit wie nötig; 4 Zellen (48 px) Spielraum erst, wenn beim Ziehen etwas den rechten Rand
    // erreicht (sonst wäre der Bereich sofort seitlich scrollbar). Nach unten beim Bearbeiten etwas Platz.
    const grow = drag && !limitToWindow() && ext.w >= cols() ? 4 : 0;
    canvas.style.setProperty('--cv-w', `${(Math.min(CANVAS_MAX, ext.w) + grow) * CELL}px`);
    canvas.style.setProperty('--cv-h', `${(Math.min(CANVAS_MAX, ext.h) + room) * CELL}px`);
  }

  /**
   * Werkzeugleisten (Bearbeiten, Löschen) so legen, dass sie kein anderes Element verdecken (toolbarSpot): Modus als
   * data-tools (eine CSS-Regel je Modus), Lage innen über --tb-t/--tb-r (Zellen ab Oberkante bzw. rechter Kante).
   */
  function placeTools(layout) {
    if (!editing) return;
    const c = cols();
    for (const [id, node] of nodes) {
      const p = layout.get(id);
      if (!p || !node.querySelector(':scope > .cv-deco-tools')) continue;
      if (isGroupId(id)) {
        const grips = groupGrips(layout, id, occ, { cols: c });
        for (const side of ['s', 'e', 'se']) node.setAttribute(`data-grip-${side}`, grips[side]);
      }
      const shape = shapeOfKey.get(id);
      const spot = toolbarSpot(layout, id, occ, { cols: c, inner: shape ? labelBox(shape, p.w, p.h) : null });
      node.dataset.tools = spot.mode;
      node.dataset.toolsDir = spot.dir;
      node.style.setProperty('--tb-t', spot.y - p.y);
      node.style.setProperty('--tb-r', p.x + p.w - (spot.x + spot.w));
    }
  }

  function render() {
    let layout = work;
    let texts = workTexts;
    let groups = workGroups;
    if (!editing) ({ layout, texts, groups } = completeLayout(elements, saved.items, cols(), saved.decor, occ));
    shown = layout;
    shownTexts = texts;
    shownGroups = groups;
    syncDecor(layout, texts, groups);
    // Normalmodus: eingeklappte Rahmen nur in der Ansicht (collapseView rückt nach, wenn garantiert nichts überlappt);
    // beim Anordnen ist alles ausgeklappt. Eingeklappter Inhalt ist hidden: nicht klickbar, nicht fokussierbar.
    const { view, hiddenIds } = editing ? { view: layout, hiddenIds: new Set() } : collapseView(layout, collapsed);
    const focusedItem = canvas.contains(document.activeElement) ? document.activeElement.closest('.cv-item') : null;
    for (const [id, node] of nodes) node.hidden = !view.has(id) || hiddenIds.has(id); // ausgeblendet oder eingeklappt
    for (const [id, p] of view) place(id, p);
    for (const id of view.keys()) {
      if (!isGroupId(id)) continue;
      const node = nodes.get(id);
      const folded = !editing && collapsed.has(id);
      node.classList.toggle('is-collapsed', folded);
      const title = node.querySelector('.cv-group-title');
      title.setAttribute('aria-expanded', String(!folded));
      title.setAttribute('aria-label', `Gruppe „${groups?.get(id)?.text ?? ''}“ ${folded ? 'ausklappen' : 'einklappen'}`);
    }
    placeTools(layout);
    // DOM in Lesereihenfolge: Tab-Reihenfolge und Vorlesen passen zum Bild. Nur die sichtbaren Knoten vergleichen
    // (ausgeblendete Buttons fehlen in der Lesereihenfolge, sonst würde bei jedem render() alles neu angehängt), und
    // nur umhängen, wenn sich die Reihenfolge wirklich geändert hat. Umhängen nimmt den Fokus weg: zurückgeben.
    const ids = readingOrder(view).filter((id) => nodes.has(id) && !hiddenIds.has(id));
    const current = [...canvas.children].filter((n) => !n.hidden).map((n) => n.dataset.id);
    if (ids.join('\n') !== current.join('\n')) {
      const focused = canvas.contains(document.activeElement) ? document.activeElement : null;
      // Nur Knoten umhängen, die nicht schon an ihrer Stelle stehen (ausgeblendete werden übersprungen)
      let ref = canvas.firstElementChild;
      for (const id of ids) {
        const node = nodes.get(id);
        while (ref && ref.hidden && ref !== node) ref = ref.nextElementSibling;
        if (ref === node) ref = node.nextElementSibling;
        else canvas.insertBefore(node, ref);
      }
      if (focused?.isConnected && !focused.closest('[hidden]') && document.activeElement !== focused) focused.focus({ preventScroll: true });
    }
    // Fokus lag auf eingeklapptem Inhalt: an die Titelleiste seines Rahmens
    if (focusedItem?.hidden && hiddenIds.has(focusedItem.dataset.id)) {
      nodes.get(groupOf(layout, focusedItem.dataset.id))?.querySelector('.cv-group-title')?.focus({ preventScroll: true });
    }
    sizeCanvas(view);
    updateEmptyNote();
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

  /** „Anordnen“ gibt es, sobald Buttons oder Panels geladen sind (auch bei leerer Arbeitsfläche). */
  const canArrange = () => !stale && (buttons.length > 0 || panels.length > 0);

  /**
   * Seite veraltet (Server liefert eine andere Version oder Zellgröße, oder lehnt das Speichern mit code 'veraltet'
   * ab): stehende Meldung mit „Neu laden“, Anordnen gesperrt. Buttons bleiben drückbar (Tasten nimmt der Server aus
   * seinem eigenen Speicher, nicht aus der Anordnung).
   */
  function markStale() {
    if (stale) return;
    stale = true;
    staleEl.hidden = false;
    arrangeBtn.hidden = true;
  }

  /** Antwort von GET/PUT /canvas als gespeicherten Stand übernehmen; false (und Meldung), wenn sie nicht passt. */
  function takeSaved(res) {
    if (res?.version !== LAYOUT_VERSION || res?.cell !== CELL) {
      markStale();
      return false;
    }
    saved = { items: res.items ?? {}, decor: res.decor ?? {}, name: res.name ?? '', hidden: res.hidden ?? [] };
    pruneCollapsed();
    return true;
  }

  function setEditing(on) {
    // Fokus liegt auf etwas, das gleich verschwindet oder nicht mehr fokussierbar ist: danach gezielt weitergeben
    const ae = document.activeElement;
    const focusLost = !ae || ae === document.body || [arrangeBtn, doneBtn, cancelBtn].includes(ae) || canvas.contains(ae) || tools.contains(ae);
    stickTop();
    cancelDrag();
    closeMenu();
    closeDialog?.(null);
    editing = on;
    workHidden = on ? new Set(saved.hidden ?? []) : null;
    rebuildElements();
    if (on) {
      work = new Map([...shown].map(([id, p]) => [id, { ...p }]));
      workTexts = new Map(shownTexts);
      workGroups = new Map([...shownGroups].map(([id, g]) => [id, { ...g }]));
      workName = saved.name || defaultName;
      nameText.textContent = workName;
      // Ohne gespeicherte Positionen bleibt die Anordnung automatisch, solange nichts verschoben wird
      autoMode = !Object.keys(saved.items).length && !Object.keys(saved.decor).length;
      placeMissing(); // z. B. ein Button, der gerade auf einem anderen Gerät angelegt wurde
    } else {
      work = workTexts = workGroups = null;
    }
    canvas.classList.toggle('is-editing', on);
    top.classList.toggle('is-editing', on);
    for (const node of nodes.values()) editAttrs(node, on);
    arrangeBtn.hidden = on || !canArrange();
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
          else if (kind === 'group') decor[id] = { ...p, ...workGroups.get(id) };
          else if (kind) decor[id] = { ...p };
          else items[id] = p;
        }
      }
      const hidden = [...workHidden].filter(isElementKey);
      const res = await api.put(deviceQuery(device.id), { version: LAYOUT_VERSION, cell: CELL, name: workName, items, decor, hidden });
      if (!takeSaved(res)) return;
      setEditing(false);
    } catch (err) {
      // Server einer anderen Version (Raster geändert): nur neu laden hilft, Buttons neu holen nützt nichts
      if (err.status === 409 && err.body?.code === 'veraltet') return markStale();
      showAlert(err.message || String(err), { title: 'Anordnung', autoHide: false });
      // z. B. ein Button, der gerade auf einem anderen Gerät gelöscht wurde: Liste neu holen, dann erneut „Fertig“
      if (err.status === 400) void reloadButtons();
    } finally {
      saving = false;
      doneBtn.disabled = cancelBtn.disabled = false;
    }
  }

  // ---- Werkzeuge ----
  function closeMenu() {
    // Fokus im Menü (Eintrag gewählt): zurück an "Element hinzufügen", sonst landet er mit dem ausgeblendeten Menü auf
    // BODY (und ein Dialog aus dem Menü gäbe ihn beim Schließen dorthin zurück)
    const inside = addMenu.contains(document.activeElement);
    addMenu.hidden = true;
    addBtn.setAttribute('aria-expanded', 'false');
    if (inside) addBtn.focus({ preventScroll: true });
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
    addMenu.querySelector('button:not([hidden])').focus();
  }
  const onDocPointer = (e) => {
    if (!addMenu.hidden && !addMenu.contains(e.target) && !addBtn.contains(e.target)) closeMenu();
  };
  document.addEventListener('pointerdown', onDocPointer);
  addMenu.addEventListener('keydown', (e) => {
    const items = [...addMenu.querySelectorAll('button:not([hidden])')];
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
    const e = node.getBoundingClientRect();
    // Werkzeugleiste außen (siehe placeTools) gehört mit in den sichtbaren Bereich
    const mode = editing ? node.dataset.tools : '';
    const r = {
      top: e.top - (mode === 'above' ? 4 * CELL : 0), bottom: e.bottom + (mode === 'below' ? 4 * CELL : 0),
      left: e.left - (mode === 'left' ? 8 * CELL : 0), right: e.right + (mode === 'right' ? 8 * CELL : 0),
    };
    const m = 2 * CELL; // 24 px Abstand zum Rand
    if (r.top < b.top) window.scrollBy(0, r.top - b.top - m);
    else if (r.bottom > b.bottom) window.scrollBy(0, Math.min(r.bottom - b.bottom + m, r.top - b.top - m));
    if (r.left < b.left) wrap.scrollLeft += r.left - b.left - m;
    else if (r.right > b.right) wrap.scrollLeft += Math.min(r.right - b.right + m, r.left - b.left - m);
  }

  async function addDecor(kind) {
    closeMenu();
    if (!canEdit()) return;
    const count = [...work.keys()].filter((id) => decorKind(id) && decorKind(id) !== 'group').length;
    if (count >= MAX_DECOR) return hint(`Höchstens ${MAX_DECOR} Überschriften und Trennlinien.`);
    let text = '';
    if (kind === 'heading') {
      text = await askText('Überschrift hinzufügen', 'Text der Überschrift', '', DECOR_TEXT_MAX);
      if (text === null || !editing) return;
    }
    const size = defaultSize(kind, cols());
    // Erster freier Platz ab dem oberen Rand des sichtbaren Bereichs, sonst irgendwo
    const fromY = visibleTopRow();
    const opt = { budget: newBudget() };
    const spot = findFree(work, size.w, size.h, Math.max(cols(), size.w), fromY, GAP, occ, null, opt)
      ?? findFree(work, size.w, size.h, Math.max(cols(), size.w), fromY, 0, occ, null, opt)
      ?? findFree(work, size.w, size.h, CANVAS_MAX, 0, 0, occ, null, opt);
    if (!spot) return hint('Kein freier Platz gefunden: erst Platz schaffen, dann erneut versuchen.');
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
    workGroups.delete(id);
    changed();
    render();
    nodes.get(next)?.focus({ preventScroll: true });
    hint(isGroupId(id) ? 'Rahmen gelöscht, Inhalt bleibt. „Abbrechen“ holt ihn zurück.' : 'Gelöscht. „Abbrechen“ holt es zurück.');
  }

  // ---- Gruppenrahmen anlegen und ändern (experimentell; verschieben, Größe, löschen gehen immer) ----
  /** Dialog: Titel und Rahmenstil. Gibt { text, style } zurück oder null bei Abbruch. */
  async function groupDialog(title, init) {
    const input = el('input', { class: 'input', id: 'cv-g-text', type: 'text', value: init.text ?? '', maxlength: GROUP_TEXT_MAX * 2, autocomplete: 'off', spellcheck: 'false', autofocus: true });
    const error = el('p', { class: 'cv-dlg-error', role: 'alert', hidden: true });
    const pick = el('div', { class: 'cv-pick cv-gstyles', role: 'radiogroup', 'aria-labelledby': 'cv-g-style-l' },
      GROUP_STYLES.map((v) => el('label', { class: 'cv-pick-opt cv-shape-opt cv-gstyle-opt' },
        el('input', { type: 'radio', name: 'cv-g-style', value: v, checked: v === (init.style ?? 'solid') }),
        el('span', { class: 'cv-gstyle-swatch', 'data-style': v, 'aria-hidden': 'true' }),
        el('span', {}, GROUP_STYLE_NAMES[v] ?? v))));
    groupDialogOpen = true;
    try {
      return await openDialog(title, [
        el('div', { class: 'field' }, el('label', { class: 'field-label', for: 'cv-g-text' }, 'Titel', el('small', {}, `höchstens ${GROUP_TEXT_MAX} Zeichen`)), input),
        el('div', { class: 'field' }, el('span', { class: 'field-label', id: 'cv-g-style-l' }, 'Rahmenstil'), pick),
        el('p', { class: 'cv-dlg-text cv-small' }, 'Elemente gehören zum Rahmen, wenn sie ganz darin unter der Titelleiste liegen. Im normalen Modus klappt Antippen der Titelleiste den Rahmen ein (nur auf diesem Gerät).'),
        error,
      ], {
        okLabel: 'Übernehmen',
        validate: () => {
          const v = cleanText(input.value, GROUP_TEXT_MAX);
          if (typeof v !== 'string') {
            error.textContent = v.error;
            error.hidden = false;
            input.setAttribute('aria-invalid', 'true');
            input.focus();
            return null;
          }
          return { text: v, style: pick.querySelector('input:checked')?.value ?? 'solid' };
        },
      });
    } finally {
      groupDialogOpen = false;
    }
  }

  /** Neuer Rahmen (Standardgröße) auf einer leeren Stelle ab dem sichtbaren Bereich: nichts liegt darin. */
  async function addGroup() {
    closeMenu();
    if (!canEdit() || !groupsOn()) return;
    if ([...work.keys()].filter(isGroupId).length >= MAX_GROUPS) return hint(`Höchstens ${MAX_GROUPS} Gruppenrahmen.`);
    const fromY = visibleTopRow();
    const res = await groupDialog('Gruppenrahmen hinzufügen', { text: 'Gruppe', style: 'solid' });
    if (!res || !canEdit() || !groupsOn()) return;
    let id;
    do id = newDecorId('group');
    while (work.has(id));
    const size = defaultSize('group', cols());
    const c = Math.max(cols(), size.w);
    // Solid-Modus (Standard von findFree): das ganze Rechteck ist leer, der Rahmen schluckt nichts
    const opt = { budget: newBudget() };
    const spot = findFree(work, size.w, size.h, c, fromY, GAP, occ, id, opt) ?? findFree(work, size.w, size.h, c, fromY, 0, occ, id, opt)
      ?? findFree(work, size.w, size.h, c, 0, GAP, occ, id, opt) ?? findFree(work, size.w, size.h, c, 0, 0, occ, id, opt);
    if (!spot) return hint('Kein freier Platz gefunden für einen Rahmen: erst Platz schaffen, dann erneut versuchen.');
    work.set(id, spot);
    workGroups.set(id, res);
    changed();
    render();
    const node = nodes.get(id);
    reveal(node);
    node?.focus({ preventScroll: true });
    hint('Gruppenrahmen hinzugefügt: Elemente ganz hineinziehen (unter die Titelleiste). Am Titel ziehen verschiebt den Rahmen mit Inhalt.', { sticky: true });
  }

  async function editGroup(id) {
    if (!canEdit() || !groupsOn() || !workGroups.has(id)) return;
    const res = await groupDialog('Gruppenrahmen ändern', workGroups.get(id));
    if (!res || !canEdit() || !groupsOn() || !work.has(id)) return;
    workGroups.set(id, res);
    changed();
    render();
    reveal(nodes.get(id));
    nodes.get(id)?.focus({ preventScroll: true });
  }

  /** Klare Meldung, warum eine Lage nicht geht (resize: Größe statt Verschieben). */
  function failText(id, rect, resize) {
    if (isGroupId(id)) {
      return resize
        ? 'Größe nicht übernommen: Inhalt des Rahmens würde abgeschnitten oder ein Element ragt hinein.'
        : 'Nicht verschoben: Der Rahmen würde ein anderes Element oder einen anderen Rahmen überdecken oder über den Rand ragen.';
    }
    const head = resize ? 'Größe nicht übernommen' : 'Nicht verschoben';
    const hit = work ? collisions(work, rect, id, { occ }) : [];
    if (hit.length && hit.every(isGroupId)) return `${head}: Ein Element liegt ganz in einem Rahmen (unter der Titelleiste) oder ganz außerhalb, nie halb darin.`;
    return resize ? `${head}: Das Element würde ein anderes überdecken.` : `${head}: Dort liegt schon etwas oder es ragt über den Rand.`;
  }

  // ---- Buttons anlegen, bearbeiten, ausblenden, löschen (nur im Bearbeiten-Modus) ----
  const profileName = () => String(info.profile ?? 'live').toUpperCase();
  /** Oberste Zeile der Fläche, die gerade zu sehen ist (neue Elemente kommen dorthin). */
  const visibleTopRow = () => Math.max(0, Math.floor((viewBounds().top - canvas.getBoundingClientRect().top) / CELL));

  /**
   * Dialog für einen Button. init: vorhandene Werte (keys = Tastenname). Gibt { form, fields } zurück
   * (fields: geprüfte Werte, null = leer) oder null bei Abbruch. Die Tastenerfassung sendet nie etwas ans Spiel:
   * Sie liest nur Tastendrücke in diesem Fenster und schreibt den Namen ins Feld.
   */
  async function buttonDialog(title, init, errorText) {
    try {
      keyInfo ??= await api.get('/api/controls/keys');
    } catch (err) {
      showAlert(err.message || String(err), { title: 'Tastennamen' });
      return null;
    }
    if (!canEdit()) return null;
    const keys = keyInfo;
    const field = (id, label, input, small) => el('div', { class: 'field' }, el('label', { class: 'field-label', for: id }, label, small ? el('small', {}, small) : null), input);
    const labelIn = el('input', { class: 'input', id: 'cv-b-label', type: 'text', value: init.label ?? '', maxlength: LABEL_MAX * 2, autocomplete: 'off', spellcheck: 'false', autofocus: true });
    const keyIn = el('input', { class: 'input', id: 'cv-b-key', type: 'text', value: init.keys ?? '', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', list: 'cv-b-keylist', placeholder: 'z. B. n, lalt+n, f1' });
    const keyList = el('datalist', { id: 'cv-b-keylist' }, keys.keys.map((k) => el('option', { value: k })));
    const keyOut = el('p', { class: 'cv-key-out', 'aria-live': 'polite' });
    const captureLbl = el('span', { class: 'lbl' }, 'Taste drücken');
    const capture = el('button', { type: 'button', class: 'btn cv-capture', 'aria-pressed': 'false', 'aria-describedby': 'cv-b-keyout' }, icon('key', 's'), captureLbl);
    keyOut.id = 'cv-b-keyout';
    const holdIn = el('input', { class: 'input', id: 'cv-b-hold', type: 'number', inputmode: 'numeric', min: 10, max: 10000, step: 10, value: init.hold ?? '', placeholder: 'leer = kurz drücken' });
    const actions = new Set([...(presetList ?? []).flatMap((p) => p.buttons.map((b) => b.action)), ...buttons.map((b) => b.action)].filter(Boolean));
    const actionIn = el('input', { class: 'input', id: 'cv-b-action', type: 'text', value: init.action ?? '', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', list: 'cv-b-actions', placeholder: 'z. B. v_lights' });
    const actionList = el('datalist', { id: 'cv-b-actions' }, [...actions].sort().map((a) => el('option', { value: a })));
    const stateSel = el('select', { class: 'input', id: 'cv-b-state' },
      el('option', { value: '' }, 'keiner'),
      (info.stateFields ?? []).map((f) => el('option', { value: f, selected: f === init.state }, STATE_NAMES[f] ?? f)));
    const iconNames = [...new Set([...BUTTON_ICONS, ...(init.icon ? [init.icon] : [])])];
    const curIcon = init.icon ?? 'key';
    const iconPick = el('div', { class: 'cv-pick cv-icons', role: 'radiogroup', 'aria-labelledby': 'cv-b-icon-l' },
      iconNames.map((n) => el('label', { class: 'cv-pick-opt', title: n }, el('input', { type: 'radio', name: 'cv-b-icon', value: n, checked: n === curIcon, 'aria-label': n }), icon(n))));
    const curShape = init.shape ?? DEFAULT_SHAPE;
    const error = el('p', { class: 'cv-dlg-error', role: 'alert', hidden: !errorText }, errorText ?? '');
    // Form: Standardformen, dazu (nur mit eingeschalteten experimentellen Funktionen) „Eigene Form …“ mit der Bibliothek
    // und „Neue Form …“. Die aktuelle eigene Form bleibt immer wählbar (sonst würde „Speichern“ sie still durch „Eckig“
    // ersetzen), auch bei ausgeschalteter Funktion oder wenn sie in der Bibliothek fehlt.
    const shapeField = el('div', { class: 'field', role: 'radiogroup', 'aria-labelledby': 'cv-b-shape-l' });
    let customOpen = !!customShapeId(curShape);
    const shapeOpt = (value, label, visual, checkedValue) =>
      el('label', { class: 'cv-pick-opt cv-shape-opt' }, el('input', { type: 'radio', name: 'cv-b-shape', value, checked: value === checkedValue }), visual, el('span', {}, label));
    const stdSwatch = (id) => el('span', { class: 'cv-shape-swatch', 'data-shape': id, 'aria-hidden': 'true' });
    const customOpt = (value, checkedValue) => {
      const x = shapeLib.get(customShapeId(value));
      return shapeOpt(value, x?.name ?? 'Eigene Form (fehlt)', x ? shapeThumb(x) : stdSwatch(DEFAULT_SHAPE), checkedValue);
    };
    const buildShapes = () => {
      const on = shapeOn();
      let value = shapeField.querySelector('input[name="cv-b-shape"]:checked')?.value ?? curShape;
      // Ausgeschaltet: eine eben gewählte andere eigene Form nähme der Server nicht an, zurück zur bisherigen Form
      if (!on && customShapeId(value) && value !== curShape) value = curShape;
      const row = el('div', { class: 'cv-pick cv-shapes' }, SHAPES.map((x) => shapeOpt(x.id, x.label, stdSwatch(x.id), value)));
      if (!on) {
        if (customShapeId(curShape)) row.append(customOpt(curShape, value));
        shapeField.replaceChildren(el('span', { class: 'field-label', id: 'cv-b-shape-l' }, 'Form'), row);
        return;
      }
      const panelId = 'cv-b-custom';
      const more = el('button', { type: 'button', class: 'cv-pick-opt cv-shape-opt cv-shape-more', 'aria-expanded': String(customOpen), 'aria-controls': panelId, onclick: () => {
        customOpen = !customOpen;
        more.setAttribute('aria-expanded', String(customOpen));
        panel.hidden = !customOpen;
      } }, icon('shape', 's'), el('span', {}, 'Eigene Form …'));
      row.append(more);
      const opts = [...shapeLib.values()].map((x) => customOpt(customShapeRef(x.id), value));
      if (customShapeId(curShape) && !shapeLib.has(customShapeId(curShape))) opts.push(customOpt(curShape, value));
      const newBtn = el('button', { type: 'button', class: 'btn se-small', onclick: () => void newShapeFromDialog() }, icon('plus', 's'), el('span', { class: 'lbl' }, 'Neue Form …'));
      const panel = el('div', { class: 'cv-custom-shapes', id: panelId, hidden: !customOpen },
        opts.length ? el('div', { class: 'cv-pick' }, opts) : el('p', { class: 'cv-custom-empty' }, 'Noch keine eigenen Formen.'),
        el('div', {}, newBtn));
      shapeField.replaceChildren(el('span', { class: 'field-label', id: 'cv-b-shape-l' }, 'Form', el('small', {}, 'eigene Formen experimentell')), row, panel);
    };
    const newShapeFromDialog = async () => {
      // Vorschau mit den aktuellen Feldern des Button-Dialogs (Beschriftung, Symbol, Taste, Halten)
      const hold = Number(holdIn.value);
      const sample = sampleOf({
        label: labelIn.value.trim(),
        icon: iconPick.querySelector('input:checked')?.value ?? 'key',
        keys: keyIn.value.trim(),
        action: actionIn.value.trim(),
        hold: Number.isFinite(hold) && hold > 0 ? hold : 0,
      });
      const saved = await editShape(null, [], sample);
      if (!saved || !shapeField.isConnected) return;
      shapeLib.set(saved.id, saved);
      customOpen = true;
      shownKey = libKey();
      buildShapes();
      const radio = shapeField.querySelector(`input[name="cv-b-shape"][value="${customShapeRef(saved.id)}"]`);
      if (radio) {
        radio.checked = true;
        radio.focus({ preventScroll: true });
      }
    };
    buildShapes();
    // Schalter oder Bibliothek ändern sich, während der Dialog offen ist (auch auf einem anderen Gerät)
    const libKey = () => `${shapeOn()}|${JSON.stringify([...shapeLib.values()])}`;
    let shownKey = libKey();
    const watchShapes = (switched) => {
      if (!shapeField.isConnected || libKey() === shownKey) return;
      shownKey = libKey();
      buildShapes();
      if (switched && !shapeOn()) {
        error.textContent = 'Experimentelle Funktionen wurden ausgeschaltet: Neue eigene Formen sind nicht mehr wählbar.';
        error.hidden = false;
      }
    };
    shapeWatchers.add(watchShapes);

    // Gestaltung (experimentell): Abschnitt nur mit Schalter. Ohne Schalter bleibt die gespeicherte Gestaltung, wie sie
    // ist (ein Hinweis zeigt, dass eine aktiv ist); der Server nähme eine Änderung ohnehin nicht an (403).
    const styleHost = el('div', { class: 'cv-st-host' });
    let styleEd = null;
    let styleShownOn = null;
    let lastStyle = init.style ?? null;
    /** Beispiel für die Vorschau aus den aktuellen Feldern (Beschriftung, Symbol, Taste, Halten, Form, Größe). */
    const styleSample = () => {
      const hold = Number(holdIn.value);
      const value = shapeField.querySelector('input[name="cv-b-shape"]:checked')?.value ?? curShape;
      const custom = customShapeId(value) ? shapeLib.get(customShapeId(value)) ?? null : null;
      const size = (init.id ? (editing ? work : shown)?.get(buttonKey(init.id)) : null) ?? defaultSize('button', cols());
      return {
        ...sampleOf({
          label: labelIn.value.trim(),
          icon: iconPick.querySelector('input:checked')?.value ?? 'key',
          keys: keyIn.value.trim(),
          action: actionIn.value.trim(),
          hold: Number.isFinite(hold) && hold > 0 ? hold : 0,
        }, size),
        kind: custom ? 'custom' : customShapeId(value) ? DEFAULT_SHAPE : value,
        shape: custom,
      };
    };
    const buildStyle = () => {
      const on = styleOn();
      if (on === styleShownOn) return;
      styleShownOn = on;
      if (!on) {
        if (styleEd) lastStyle = styleEd.get().style ?? lastStyle;
        styleEd = null;
        styleHost.replaceChildren(init.style
          ? el('p', { class: 'cv-st-off' }, icon('info', 's'), el('span', {}, 'Eigene Gestaltung aktiv (bearbeiten: Experimentelle Funktionen)'))
          : '');
        return;
      }
      // Desktop und Tablet: aufgeklappt, wenn der Button schon gestaltet ist; am Handy immer zu
      const open = !!lastStyle && !window.matchMedia('(max-width: 520px)').matches;
      styleEd = styleEditor({ style: lastStyle, sample: styleSample(), open });
      styleHost.replaceChildren(styleEd.node);
    };
    buildStyle();
    const watchStyle = () => {
      if (!styleHost.isConnected) return;
      buildStyle();
      styleEd?.setSample(styleSample());
    };
    shapeWatchers.add(watchStyle);
    const refreshSample = (e) => {
      if (styleEd && !styleHost.contains(e.target)) styleEd.setSample(styleSample());
    };

    // Anzeige des Tastennamens, wie er gesendet wird
    let pressedText = '';
    const showKey = () => {
      const v = normalizeKeySpec(keyIn.value, keys);
      keyOut.classList.toggle('is-bad', typeof v !== 'string' && !!keyIn.value.trim());
      keyOut.replaceChildren(
        ...(typeof v === 'string'
          ? ['Gesendet wird ', el('kbd', {}, v), pressedText ? ` (gedrückt: ${pressedText})` : '']
          : [keyIn.value.trim() ? v.error : 'Feld antippen und Namen eingeben oder „Taste drücken“ und die Taste(n) auf der Tastatur drücken.']),
      );
    };
    keyIn.addEventListener('input', () => {
      pressedText = '';
      showKey();
    });

    // Tastenerfassung: nur solange „Taste drücken“ aktiv ist und den Fokus hat
    let capturing = false;
    let held = [];
    const shown = new Map();
    const setCapture = (on) => {
      capturing = on;
      held = [];
      shown.clear();
      capture.setAttribute('aria-pressed', String(on));
      capture.classList.toggle('is-capturing', on);
      captureLbl.textContent = on ? 'Jetzt Taste(n) drücken … Esc: abbrechen' : 'Taste drücken';
    };
    const finish = () => {
      keyIn.value = comboOf(held);
      pressedText = [...MODIFIERS.filter((m) => held.includes(m)), ...held.filter((n) => !MODIFIERS.includes(n))].map((n) => shown.get(n)).join(' + ');
      setCapture(false);
      showKey();
    };
    capture.addEventListener('click', () => {
      setCapture(!capturing);
      capture.focus();
    });
    capture.addEventListener('blur', () => setCapture(false));
    capture.addEventListener('keydown', (e) => {
      if (!capturing) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      // Esc allein bricht die Erfassung ab (erst danach, damit der Dialog sich dabei nicht schließt)
      if (e.code === 'Escape' && !held.length) return void setTimeout(() => setCapture(false));
      const name = keyFromCode(e.code);
      if (!name) {
        keyOut.classList.add('is-bad');
        keyOut.textContent = `Diese Taste (${e.key || e.code}) kann nicht gesendet werden.`;
        return;
      }
      // AltGr meldet unter Windows zusätzlich Strg links: das ist keine eigene Taste
      if (name === 'ralt' && held.includes('lctrl') && e.getModifierState?.('AltGraph')) held = held.filter((n) => n !== 'lctrl');
      if (!held.includes(name)) {
        held.push(name);
        shown.set(name, KEY_SHOWN[e.key] ?? (e.key && e.key.length === 1 ? e.key.toUpperCase() : e.key || name));
      }
      if (!MODIFIERS.includes(name) || held.length >= 4) finish();
    });
    capture.addEventListener('keyup', (e) => {
      if (!capturing) return;
      e.preventDefault();
      e.stopPropagation();
      if (held.length && held.every((n) => MODIFIERS.includes(n))) finish(); // nur Modifikator(en), z. B. „lalt“
    });
    showKey();

    const fail = (input, text) => {
      error.textContent = text;
      error.hidden = false;
      input?.setAttribute('aria-invalid', 'true');
      input?.focus();
      return null;
    };
    const checked = (name) => document.querySelector(`.cv-dialog input[name="${name}"]:checked`)?.value;
    const result = openDialog(title, [
      field('cv-b-label', 'Beschriftung', labelIn, `höchstens ${LABEL_MAX} Zeichen`),
      el('div', { class: 'field' },
        el('label', { class: 'field-label', for: 'cv-b-key' }, 'Taste', el('small', {}, 'Name oder Kombination, z. B. lalt+n')),
        el('div', { class: 'cv-key-row' }, keyIn, capture), keyList, keyOut),
      el('div', { class: 'cv-dlg-cols' },
        field('cv-b-hold', 'Halten (ms)', holdIn, 'optional'),
        field('cv-b-state', 'Zustand anzeigen', stateSel, 'nur Anzeige')),
      field('cv-b-action', 'Spiel-Aktion', el('div', {}, actionIn, actionList), 'optional, nur Treiber game-action'),
      el('div', { class: 'field' }, el('span', { class: 'field-label', id: 'cv-b-icon-l' }, 'Symbol'), iconPick),
      shapeField,
      styleHost,
      error,
    ], {
      okLabel: 'Speichern',
      onOpen: (dlg) => {
        dlg.addEventListener('cancel', (e) => {
          if (capturing) e.preventDefault(); // Esc beendet nur die Erfassung
        });
        // Vorschau der Gestaltung folgt Beschriftung, Symbol, Taste und Form
        dlg.addEventListener('input', refreshSample);
        dlg.addEventListener('change', refreshSample);
      },
      validate: () => {
        for (const i of [labelIn, keyIn, holdIn, actionIn]) i.removeAttribute('aria-invalid');
        const label = cleanText(labelIn.value, LABEL_MAX);
        if (typeof label !== 'string') return fail(labelIn, `Beschriftung: ${label.error}`);
        const key = normalizeKeySpec(keyIn.value, keys);
        if (typeof key !== 'string') return fail(keyIn, key.error);
        const hold = parseHold(holdIn.value);
        if (hold?.error) return fail(holdIn, hold.error);
        const action = parseAction(actionIn.value);
        if (action?.error) return fail(actionIn, action.error);
        let style = init.style ?? null;
        if (styleEd && styleOn()) {
          const r = styleEd.get();
          if (r.error) return fail(r.input, r.error);
          style = r.style;
        }
        const fields = { label, key, hold, action, icon: checked('cv-b-icon') ?? 'key', shape: checked('cv-b-shape') ?? DEFAULT_SHAPE, state: stateSel.value || null, style };
        return { fields, form: { ...fields, keys: key } };
      },
    });
    try {
      return await result;
    } finally {
      shapeWatchers.delete(watchShapes);
      shapeWatchers.delete(watchStyle);
    }
  }

  /**
   * Dialog, bis der Server den Button annimmt (Fehler vom Server stehen im wieder geöffneten Dialog). send(fields, query).
   * Überdeckt eine neue Form in gespeicherten Anordnungen andere Elemente (409 mit relocate), fragt ein Dialog, ob
   * diese neu platziert werden sollen (?relocate=1); sonst geht es zurück in den Button-Dialog.
   */
  async function submitButton(title, init, send) {
    let values = init;
    let errorText = '';
    for (;;) {
      const res = await buttonDialog(title, values, errorText);
      if (!res || !canEdit()) return null;
      values = { ...values, ...res.form };
      try {
        return await send(res.fields, '');
      } catch (err) {
        errorText = err.message || String(err);
        if (err.status !== 409 || !err.body?.relocate) continue;
        const ok = await confirmDialog('Form überdeckt andere Elemente', errorText, 'Betroffene Elemente neu platzieren');
        if (!ok || !canEdit()) continue;
        try {
          return await send(res.fields, '?relocate=1');
        } catch (err2) {
          errorText = err2.message || String(err2);
        }
      }
    }
  }

  async function addButton() {
    closeMenu();
    if (!canEdit()) return;
    const max = info.limits?.buttons ?? 64;
    if (buttons.length >= max) return hint(`Höchstens ${max} Buttons je Profil.`);
    const fromY = visibleTopRow();
    const created = await submitButton('Button hinzufügen', { icon: 'key', shape: DEFAULT_SHAPE }, (f, query) =>
      api.post(`${BUTTONS_API}${query}`, Object.fromEntries(Object.entries(f).filter(([, v]) => v !== null))));
    if (!created) return;
    syncButtons(buttons.some((b) => b.id === created.id) ? buttons.map((b) => (b.id === created.id ? created : b)) : [...buttons, created]);
    if (!editing) return render();
    placeMissing(fromY);
    render();
    const node = nodes.get(buttonKey(created.id));
    reveal(node);
    node?.focus({ preventScroll: true });
    hint(`„${created.label}“ angelegt (gilt für alle Geräte im Profil ${profileName()}). An die gewünschte Stelle ziehen.`);
  }

  async function editButton(key) {
    if (!canEdit()) return;
    const b = buttonOfKey(key);
    if (!b) return;
    // Form nur schicken, wenn sie sich ändert (eine fehlende eigene Form bliebe sonst am Server hängen)
    const updated = await submitButton('Button bearbeiten', b, (f, query) => {
      const body = { ...f };
      if (body.shape === (b.shape ?? DEFAULT_SHAPE)) delete body.shape;
      // Gestaltung nur bei Änderung (null löscht); unverändert geht sie auch ohne Schalter durch
      if (styleKey(body.style) === styleKey(b.style)) delete body.style;
      return api.patch(`${buttonUrl(b.id)}${query}`, body);
    });
    if (!updated) return;
    syncButtons(buttons.map((x) => (x.id === updated.id ? updated : x)), [key]);
    render();
    if (!editing) return;
    nodes.get(key)?.focus({ preventScroll: true });
    hint(`Gespeichert, gilt für alle Geräte im Profil ${profileName()}.`);
  }

  /** Fokus nach dem Entfernen eines Elements auf das nächste in Lesereihenfolge. */
  function focusAfterRemove(order, id) {
    const next = order[order.indexOf(id) + 1] ?? order[order.indexOf(id) - 1];
    nodes.get(next)?.focus({ preventScroll: true });
  }

  /** Löschen: nur auf diesem Gerät ausblenden oder (mit Bestätigung) für alle Geräte löschen. */
  async function askDelete(key) {
    if (!canEdit()) return;
    const b = buttonOfKey(key);
    if (!b) return;
    const choiceBtn = (value, label, text, danger) =>
      el('button', { type: 'button', class: `cv-choice${danger ? ' is-danger' : ''}`, onclick: () => closeDialog?.(value) },
        icon(danger ? 'trash' : 'ban', 's'), el('span', {}, el('b', {}, label), el('small', {}, text)));
    const choice = await openDialog(`„${b.label}“ löschen`, [
      el('div', { class: 'cv-choices' },
        choiceBtn('hide', 'Nur auf diesem Gerät ausblenden', 'Andere Geräte behalten ihn. Zurückholen: „Element hinzufügen“ → „Ausgeblendete Elemente“.'),
        choiceBtn('delete', 'Überall löschen …', `Löscht den Button im Profil ${profileName()} auf allen Geräten.`, true)),
    ], { cancelLabel: 'Abbrechen' });
    if (!choice || !canEdit() || !work.has(key)) return;
    const order = readingOrder(work);
    if (choice === 'hide') {
      workHidden.add(key);
      work.delete(key);
      rebuildElements();
      render();
      focusAfterRemove(order, key);
      return hint('Auf diesem Gerät ausgeblendet. „Abbrechen“ holt ihn zurück.');
    }
    const ok = await confirmDialog(
      'Überall löschen?',
      `„${b.label}“ (${b.keys}) wird im Profil ${profileName()} für alle Geräte gelöscht. Das gilt sofort; „Abbrechen“ beim Anordnen holt ihn nicht zurück.`,
      'Überall löschen',
    );
    if (!ok || !canEdit()) return;
    try {
      await api.del(buttonUrl(b.id));
    } catch (err) {
      if (err.status !== 404) return showAlert(err.message || String(err), { title: b.label });
    }
    syncButtons(buttons.filter((x) => x.id !== b.id));
    render();
    focusAfterRemove(order, key);
    hint(`„${b.label}“ gelöscht.`);
  }

  /** Auf diesem Gerät ausgeblendete Buttons und Panels wieder zeigen. */
  async function openHidden() {
    closeMenu();
    if (!canEdit()) return;
    const list = [
      ...buttons.filter((b) => workHidden.has(buttonKey(b.id)))
        .map((b) => ({ key: buttonKey(b.id), name: b.label, info: `Button · Taste ${b.keys}${b.action ? ` · ${b.action}` : ''}` })),
      ...panels.filter((p) => workHidden.has(p.id)).map((p) => ({ key: p.id, name: PANEL_NAMES[p.kind] ?? p.kind, info: 'Panel' })),
    ];
    const none = el('p', { class: 'cv-dlg-text empty' }, 'Auf diesem Gerät ist nichts ausgeblendet.');
    const ul = el('ul', { class: 'cv-devlist' });
    for (const x of list) {
      const li = el('li', {},
        el('div', { class: 'cv-dev-text' }, el('b', {}, x.name), el('small', {}, x.info)),
        el('div', { class: 'cv-dev-actions' }, el('button', { type: 'button', class: 'btn', 'aria-label': `${x.name} einblenden`, onclick: () => {
          if (!canEdit()) return;
          workHidden.delete(x.key);
          rebuildElements();
          placeMissing(visibleTopRow());
          render();
          li.remove();
          if (!ul.children.length) ul.replaceWith(none);
        } }, icon('plus', 's'), el('span', { class: 'lbl' }, 'Einblenden'))));
      ul.append(li);
    }
    await openDialog('Ausgeblendete Elemente', [
      el('p', { class: 'cv-dlg-text' }, 'Diese Buttons und Panels gibt es im Profil, auf diesem Gerät sind sie ausgeblendet. Eingeblendete bekommen einen freien Platz; gespeichert wird mit „Fertig“.'),
      list.length ? ul : none,
    ]);
  }

  /** Vorlage laden: ersetzen (alle Geräte, mit Bestätigung) oder fehlende Buttons hinzufügen. */
  async function openPresets() {
    closeMenu();
    if (!canEdit()) return;
    try {
      presetList ??= (await api.get('/api/controls/presets')).presets ?? [];
    } catch (err) {
      return showAlert(err.message || String(err), { title: 'Vorlagen' });
    }
    if (!canEdit()) return;
    if (!presetList.length) return hint('Keine Vorlagen verfügbar.');
    const group = el('div', { class: 'cv-presets', role: 'radiogroup', 'aria-label': 'Vorlage' },
      presetList.map((p, i) => el('label', { class: 'cv-preset' },
        el('input', { type: 'radio', name: 'cv-preset', value: p.id, checked: i === 0 }),
        el('span', { class: 'cv-preset-text' }, el('b', {}, p.name), el('small', {}, `${p.buttons.length} Buttons · ${p.description}`)))));
    const pick = () => group.querySelector('input[name="cv-preset"]:checked')?.value;
    const act = (mode, label, iconName, cls) =>
      el('button', { type: 'button', class: `btn ${cls}`, onclick: () => closeDialog?.({ mode, id: pick() }) }, icon(iconName, 's'), el('span', { class: 'lbl' }, label));
    const choice = await openDialog('Vorlage laden', [
      el('p', { class: 'cv-dlg-text' }, `Buttons mit der Standardbelegung von Star Citizen (Tastatur). Gilt für alle Geräte im Profil ${profileName()}; wer die Tasten im Spiel geändert hat, passt die Buttons danach an.`),
      group,
      el('div', { class: 'cv-dlg-actions cv-preset-actions' },
        act('add', 'Hinzufügen', 'plus', 'btn-primary'),
        act('replace', 'Ersetzen …', 'swap', 'btn-danger')),
      el('p', { class: 'cv-dlg-text cv-small' }, '„Hinzufügen“ ergänzt nur, was fehlt (gleiche Spiel-Aktion oder Taste wird übersprungen). „Ersetzen“ löscht vorher alle Buttons des Profils.'),
    ], { cancelLabel: 'Abbrechen' });
    const preset = presetList.find((p) => p.id === choice?.id);
    if (!preset || !canEdit()) return;
    if (choice.mode === 'replace') {
      const ok = await confirmDialog(
        'Alle Buttons ersetzen?',
        `Alle ${buttons.length} Buttons im Profil ${profileName()} werden für alle Geräte gelöscht und durch „${preset.name}“ (${preset.buttons.length} Buttons) ersetzt. Das gilt sofort; „Abbrechen“ beim Anordnen holt sie nicht zurück.`,
        'Ersetzen',
      );
      if (!ok || !canEdit()) return;
    }
    let res;
    try {
      res = await api.post(`/api/controls/presets/${encodeURIComponent(preset.id)}`, { mode: choice.mode });
    } catch (err) {
      return showAlert(err.message || String(err), { title: 'Vorlage' });
    }
    syncButtons(res.buttons ?? []);
    if (!editing) return render();
    placeMissing(0);
    render();
    const skipped = res.skipped?.length ? `, ${res.skipped.length} übersprungen (schon vorhanden)` : '';
    hint(`„${preset.name}“: ${res.added?.length ?? 0} Buttons ${choice.mode === 'replace' ? 'ersetzen die bisherigen' : 'hinzugefügt'}${skipped}. Anordnung mit „Fertig“ speichern.`, { sticky: true });
  }

  function rotate(id) {
    if (!canEdit() || decorKind(id) !== 'line' || !work.has(id)) return;
    const next = rotateLine(work.get(id));
    if (!canPlace(work, id, next, occ)) return hint('Drehen geht hier nicht: Die Linie würde etwas überdecken oder über den Rand ragen.');
    work.set(id, next);
    changed();
    render();
    reveal(nodes.get(id));
    nodes.get(id)?.focus({ preventScroll: true });
  }

  function fitToWidth() {
    if (!canEdit()) return;
    const c = cols();
    const next = fitWidth(work, kindOf, c, occ);
    const same = [...next].every(([id, p]) => {
      const o = work.get(id);
      return o && o.x === p.x && o.y === p.y && o.w === p.w && o.h === p.h;
    });
    if (same && next.size === work.size) return hint('Passt schon zur Breite dieses Fensters.');
    // Ein Rahmen, dessen Inhalt bei dieser Breite höher als erlaubt würde, wird aufgelöst (Inhalt bleibt frei)
    const dissolved = [...work.keys()].filter((id) => isGroupId(id) && !next.has(id));
    for (const id of dissolved) workGroups.delete(id);
    work = next;
    changed();
    render();
    const gone = dissolved.length ? ` ${dissolved.length === 1 ? 'Ein Gruppenrahmen wurde' : `${dissolved.length} Gruppenrahmen wurden`} aufgelöst (zu hoch), der Inhalt bleibt.` : '';
    hint(`An die Breite angepasst (${c} Spalten).${gone} Mit „Fertig“ speichern.`, { sticky: !!gone });
  }

  async function resetLayout() {
    if (!canEdit()) return;
    const ok = await confirmDialog(
      'Anordnung zurücksetzen?',
      'Dieses Gerät bekommt wieder die automatische Anordnung, die sich nach der Fensterbreite richtet. Überschriften, Trennlinien und Gruppenrahmen werden entfernt, ausgeblendete Buttons und Panels wieder gezeigt. Gespeichert wird erst mit „Fertig“; „Abbrechen“ behält die bisherige Anordnung.',
      'Zurücksetzen',
    );
    if (!ok || !editing) return;
    workHidden.clear();
    rebuildElements();
    work = autoLayout(elements, cols(), occ);
    workTexts = new Map();
    workGroups = new Map();
    autoMode = true;
    render();
    hint('Automatische Anordnung. Mit „Fertig“ speichern.', { sticky: true });
  }

  /**
   * „Alles löschen“: Arbeitsfläche dieses Geräts leeren. Buttons und Panels werden hier nur ausgeblendet (Definitionen
   * und eigene Formen bleiben, „Ausgeblendete Elemente“ holt sie zurück), alle Gestaltungselemente (decor) entfernt.
   * Wie jede Änderung beim Anordnen erst mit „Fertig“ gespeichert; „Abbrechen“ holt alles zurück.
   */
  async function clearAll() {
    if (!canEdit()) return;
    const ok = await confirmDialog(
      'Arbeitsfläche leeren?',
      'Alle Elemente verschwinden von der Arbeitsfläche dieses Geräts: Buttons und Panels (Rückmeldung, Instrumente, Schiff) werden hier ausgeblendet, Überschriften, Trennlinien und Gruppenrahmen gelöscht. Die Buttons selbst und eigene Formen bleiben erhalten, andere Geräte behalten ihre Anordnung. Zurückholen: „Element hinzufügen“ → „Ausgeblendete Elemente“. Gespeichert wird erst mit „Fertig“; „Abbrechen“ holt alles zurück.',
      'Alles löschen',
    );
    if (!ok || !canEdit()) return;
    cancelDrag();
    workHidden = new Set([...buttons.map((b) => buttonKey(b.id)), ...panels.map((p) => p.id)]);
    work = new Map();
    workTexts = new Map();
    workGroups = new Map();
    changed();
    rebuildElements();
    render();
    hint('Arbeitsfläche geleert. Mit „Fertig“ speichern, „Abbrechen“ holt alles zurück.', { sticky: true });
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
    if (other?.version !== LAYOUT_VERSION || other?.cell !== CELL) return markStale();
    if (!editing) return;
    workHidden = new Set((other.hidden ?? []).filter(isElementKey));
    rebuildElements();
    // Gruppenrahmen eines anderen Geräts sind hier neu: ohne die experimentelle Funktion lehnt der Server sie ab
    const decor = { ...(other.decor ?? {}) };
    const dropped = groupsOn() ? [] : Object.keys(decor).filter((id) => decorKind(id) === 'group');
    for (const id of dropped) delete decor[id];
    const { layout, texts, groups } = completeLayout(elements, other.items, cols(), decor, occ);
    work = layout;
    workTexts = texts;
    workGroups = groups;
    autoMode = !Object.keys(other.items ?? {}).length && !Object.keys(decor).length;
    render();
    const wide = extent(work).w > cols() ? ' Breiter als dieses Fenster: „An Breite anpassen“ holt alles herein.' : '';
    const noGroups = dropped.length ? ' Gruppenrahmen nicht übernommen (experimentelle Funktion aus).' : '';
    hint(`Anordnung von „${d.name || 'Unbenanntes Gerät'}“ übernommen, mit „Fertig“ speichern.${noGroups}${wide}`, { sticky: true });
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
    const next = new Map(work).set(drag.id, rect);
    let ok;
    if (drag.carry) {
      // Rahmen verschieben: Inhalt wandert mit; frei ist es nur, wenn das neue Rechteck nichts Fremdes schneidet
      ok = canMoveGroup(work, drag.id, rect);
      const dx = rect.x - drag.orig.x;
      const dy = rect.y - drag.orig.y;
      for (const m of drag.members) {
        const p = work.get(m);
        const q = { ...p, x: p.x + dx, y: p.y + dy };
        next.set(m, q);
        place(m, q);
      }
    } else {
      ok = canPlace(work, drag.id, rect, occ);
    }
    drag.rect = rect;
    drag.ok = ok;
    place(drag.id, rect);
    drag.node.classList.toggle('is-invalid', !ok);
    // Fläche wächst mit, wenn über den rechten oder unteren Rand hinaus gezogen wird
    sizeCanvas(next);
  }

  /** Zeigerposition relativ zur Fläche (unabhängig davon, ob Seite oder Fläche gescrollt sind). */
  function onCanvas(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    return { x: clientX - r.left, y: clientY - r.top };
  }

  /**
   * Vorschau aus der letzten Zeigerposition (auch nach automatischem Scrollen). Einrasten auf 12 px; Finger und Stift
   * mit Hysterese (snapSticky), damit Zittern an einer Zellgrenze die Lage nicht hin und her springen lässt.
   */
  function follow() {
    const p = onCanvas(drag.cx, drag.cy);
    const dx = p.x - drag.px0;
    const dy = p.y - drag.py0;
    const sticky = drag.pointerType === 'touch' || drag.pointerType === 'pen';
    drag.cellX = sticky ? snapSticky(dx, drag.cellX, TOUCH_SNAP_SLOP) : snap(dx);
    drag.cellY = sticky ? snapSticky(dy, drag.cellY, TOUCH_SNAP_SLOP) : snap(dy);
    const ex = drag.cellX * CELL;
    const ey = drag.cellY * CELL;
    preview(drag.edge ? resizeRect(drag.orig, drag.kind, drag.edge, ex, ey) : moveRect(drag.orig, ex, ey));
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

  function startDrag(node, edge, pointerId, clientX, clientY, pointerType = 'mouse') {
    const id = node.dataset.id;
    const p = onCanvas(clientX, clientY);
    drag = {
      id, node, edge, kind: kindOf(id), pointerId, pointerType, cellX: 0, cellY: 0,
      px0: p.x, py0: p.y, sx: clientX, sy: clientY, cx: clientX, cy: clientY,
      armed: { up: false, down: false, left: false, right: false },
      orig: { ...work.get(id) }, rect: work.get(id), ok: true,
      // Rahmen am Titel/Griff ziehen: Mitglieder (ganz im Körper) wandern mit
      carry: isGroupId(id) && !edge, members: isGroupId(id) && !edge ? membersOf(work, id) : [],
    };
    for (const m of drag.members) nodes.get(m)?.classList.add('is-carried');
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
    for (const m of d.members) nodes.get(m)?.classList.remove('is-carried');
    canvas.classList.remove('is-moving');
    // drag ist schon null: das folgende lostpointercapture-Ereignis tut nichts mehr
    if (d.node.hasPointerCapture?.(d.pointerId)) d.node.releasePointerCapture(d.pointerId);
    if (commit && d.ok && work?.has(d.id)) {
      const o = d.orig;
      const r = d.rect;
      if (o.x !== r.x || o.y !== r.y || o.w !== r.w || o.h !== r.h) changed();
      if (d.carry) work = moveGroupBy(work, d.id, r.x - o.x, r.y - o.y);
      else work.set(d.id, r);
    } else if (commit && work?.has(d.id)) {
      hint(failText(d.id, d.rect, !!d.edge));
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
      // x/y: Aufsetzpunkt (Toleranz LONG_PRESS_SLOP), lx/ly: letzte Lage des Fingers. Bezug des Ziehens ist die Lage
      // beim Auslösen, nicht beim Aufsetzen: Zittern bis dahin (bis 10 px, fast eine Zelle) versetzt nichts.
      press = {
        pointerId: e.pointerId, pointerType: e.pointerType, node, x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY,
        timer: setTimeout(() => {
          const p = press;
          press = null;
          p.node.classList.remove('is-pressing');
          if (!canEdit()) return;
          try {
            navigator.vibrate?.(15);
          } catch { /* ohne Vibration */ }
          startDrag(p.node, null, p.pointerId, p.lx, p.ly, p.pointerType);
        }, LONG_PRESS_MS),
      };
      return;
    }
    e.preventDefault();
    startDrag(node, edge, e.pointerId, e.clientX, e.clientY, e.pointerType);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (press && e.pointerId === press.pointerId) {
      press.lx = e.clientX;
      press.ly = e.clientY;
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
    else if (tool.dataset.act === 'edit-group') void editGroup(id);
    else if (tool.dataset.act === 'rotate') rotate(id);
    else if (tool.dataset.act === 'delete') removeDecor(id);
    else if (tool.dataset.act === 'edit-button') void editButton(id);
    else if (tool.dataset.act === 'delete-button') void askDelete(id);
  });
  canvas.addEventListener('dblclick', (e) => {
    if (!canEdit() || e.target.closest?.('.cv-tool')) return;
    const node = e.target.closest?.('.cv-item');
    if (node?.dataset.kind === 'heading') void editHeading(node.dataset.id);
    else if (node?.dataset.kind === 'group') void editGroup(node.dataset.id);
    else if (node?.dataset.kind === 'button') void editButton(node.dataset.id);
  });
  canvas.addEventListener('keydown', (e) => {
    if (!canEdit()) return;
    if (e.key === 'Escape' && drag) return cancelDrag();
    const node = e.target.closest?.('.cv-item');
    if (!node || drag || e.target !== node) return;
    const id = node.dataset.id;
    const isButton = node.dataset.kind === 'button';
    if ((e.key === 'Delete' || e.key === 'Backspace') && (decorKind(id) || isButton)) {
      e.preventDefault();
      return isButton ? void askDelete(id) : removeDecor(id);
    }
    if ((e.key === 'Enter' || e.key === 'F2') && isGroupId(id)) {
      e.preventDefault();
      return void editGroup(id); // tut bei ausgeschaltetem Schalter nichts
    }
    if ((e.key === 'Enter' || e.key === 'F2') && (decorKind(id) === 'heading' || isButton)) {
      e.preventDefault();
      return isButton ? void editButton(id) : void editHeading(id);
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
    if (isGroupId(id) && !e.shiftKey) {
      // Rahmen mit Inhalt verschieben
      if (!canMoveGroup(work, id, next)) return hint(failText(id, next, false));
      work = moveGroupBy(work, id, step[0], step[1]);
    } else {
      // Über eine Rahmengrenze springt der Schritt ganz hinein bzw. hinaus (halb darin ist nie erlaubt)
      const to = keyStep(work, id, kindOf(id), step[0], step[1], e.shiftKey, occ);
      if (!to) return hint(failText(id, next, e.shiftKey));
      work.set(id, to);
    }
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
    // Auch nie, solange ein Dialog offen ist (z. B. beim Erfassen einer Taste im Button-Dialog)
    if (editing || saving || drag || press || closeDialog || activeEditor || document.querySelector('dialog[open]') || gestureLocked()) return;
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
  const metaEls = new Map(); // id -> .key-meta bzw. .kp-meta (freie Platzierung)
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
    addPanel(PANEL_IDS.telemetry, 'telemetry', instPanel, 'Telemetrie');
    const ship = createShipView();
    addPanel(PANEL_IDS.ship, 'ship', ship.el, 'Schiff', el('div', { class: 'cv-placeholder' }, icon('info', 's'), 'Schiff erscheint, sobald die Telemetrie eines meldet.'));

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

  // ---- Buttons (je Profil vom Server, für alle Geräte gleich) ----
  /** Eigene Form eines Buttons aus der Bibliothek (undefined: Standardform oder Form fehlt, dann eckig). */
  const customShapeOf = (b) => shapeLib.get(customShapeId(b.shape));

  /** Der Knopf selbst. Drücken schickt nur die ID; Taste und Aktion nimmt der Server aus seinem Speicher. */
  function makeKey(b) {
    const gameAction = driverName === 'game-action' && b.action;
    const shape = customShapeOf(b);
    const holdText = b.hold ? `Halten · ${fmtDec(b.hold / 1000, 1)} s` : '';
    const key = el(
      'button',
      {
        type: 'button',
        class: 'key',
        'data-id': b.id,
        'data-shape': shape ? 'custom' : customShapeId(b.shape) ? DEFAULT_SHAPE : b.shape ?? DEFAULT_SHAPE,
        'aria-label': `${b.label}, ${gameAction ? `Aktion ${b.action}` : `Taste ${b.keys}`}${b.hold ? ', wird gehalten' : ''}`,
        onclick: () => {
          const cur = byId.get(b.id);
          if (cur) pressButton(cur);
        },
      },
    );
    // Inhalt: Standardanordnung oder freie Platzierung (shape.parts), dieselbe Funktion wie die Vorschau im Formen-Editor
    const { stateEl, metaEl } = fillKey(key, {
      shape,
      label: b.label,
      iconName: b.icon ?? 'key',
      keyText: gameAction ? b.action : b.keys,
      isAction: !!gameAction,
      holdText,
      withState: !!(telemetryOn && b.state),
      style: b.style ?? null,
    });
    key.dataset.hold = holdText;
    if (stateEl) stateEls.set(b.id, stateEl);
    else stateEls.delete(b.id);
    metaEls.set(b.id, metaEl);
    return key;
  }

  /** Werkzeuge an einem Button im Bearbeiten-Modus. */
  const buttonTools = () =>
    el('span', { class: 'cv-deco-tools' }, decorTool('edit-button', 'Button bearbeiten', 'pen'), decorTool('delete-button', 'Löschen', 'trash'));

  /** Knoten eines Buttons anlegen oder seinen Knopf ersetzen (Position bleibt). */
  function setButtonNode(b) {
    const id = buttonKey(b.id);
    const key = makeKey(b);
    let node = nodes.get(id);
    if (node) node.querySelector(':scope > .key').replaceWith(key);
    else canvas.append((node = makeNode(id, 'button', key, b.label, buttonTools())));
    node.dataset.label = b.label;
    // Eigene Form: Umriss für Klick- und Greiffläche (clip-path), Beschriftungsfeld setzt place()
    const shape = customShapeOf(b);
    node.classList.toggle('is-custom', !!shape);
    if (shape) node.style.setProperty('--shape-clip', clipPathOf(shape));
    else {
      for (const k of ['--shape-clip', '--lb-x', '--lb-y', '--lb-w', '--lb-h']) node.style.removeProperty(k);
      node.querySelector(':scope > .cv-mask')?.remove();
    }
    editAttrs(node, editing);
    // Gestaltung: Umriss in px gleich zeichnen, wenn die Lage schon bekannt ist (sonst in place())
    const p = (editing ? work : shown)?.get(id);
    if (p) sizeKeyShape(key, p.w * CELL, p.h * CELL);
    els.set(b.id, key);
    byId.set(b.id, b);
  }

  /**
   * Buttons an die Liste vom Server angleichen: neue anlegen, geänderte ersetzen, gelöschte entfernen (auch aus dem
   * Arbeitsstand beim Bearbeiten). Positionen neuer Buttons: placeMissing bzw. completeLayout. Belegt ein Button mit
   * neuer Form beim Bearbeiten Zellen eines anderen Elements, wird dieses neu platziert (fixed: bleiben, wo sie sind).
   */
  function syncButtons(list, fixed = []) {
    const ids = new Set(list.map((b) => b.id));
    for (const old of buttons) {
      if (ids.has(old.id)) continue;
      const id = buttonKey(old.id);
      nodes.get(id)?.remove();
      for (const m of [nodes, sizeEls]) m.delete(id);
      for (const m of [els, byId, stateEls, metaEls, availability]) m.delete(old.id);
      work?.delete(id);
      workHidden?.delete(id);
    }
    buttons = list;
    const before = new Map(shapeOfKey);
    shapeOfKey.clear();
    for (const b of list) {
      const shape = customShapeOf(b);
      if (shape) shapeOfKey.set(buttonKey(b.id), shape);
      availability.set(b.id, b.available ?? null);
      setButtonNode(b);
    }
    // Buttons, deren Belegung sich geändert hat (neue oder geänderte eigene Form), bleiben; andere weichen aus
    const geo = (x) => (x ? geometryKey(x) : '');
    const reshaped = [...new Set([...before.keys(), ...shapeOfKey.keys()])].filter((k) => geo(before.get(k)) !== geo(shapeOfKey.get(k)));
    fixed = [...new Set([...fixed, ...reshaped])];
    rebuildElements();
    refreshAvailability();
    renderTelemetry();
    if (!editing || !work) return;
    const resolved = resolveOverlaps(work, cols(), occ, fixed);
    if (!resolved.moved.length) return;
    work = resolved.layout;
    changed();
    hint(`Neue Form: ${resolved.moved.length === 1 ? 'ein Element' : `${resolved.moved.length} Elemente`} neu platziert. Mit „Fertig“ speichern.`, { sticky: true });
  }

  /**
   * Beim Bearbeiten: Elemente ohne Platz im Arbeitsstand (neue oder wieder eingeblendete Buttons) bekommen den
   * ersten freien Platz, mit Abstand und ohne Überlappung. Ohne eigene Anordnung: neu automatisch anordnen.
   * fromY: ab dieser Zeile suchen.
   */
  function placeMissing(fromY = 0) {
    if (!editing) return;
    if (autoMode) {
      work = autoLayout(elements, cols(), occ);
      return;
    }
    // Mehrere neue Buttons (Vorlage): wie bei der automatischen Anordnung bzw. als geschlossener Block, nicht einzeln
    // in Lücken (sonst versetzte, treppenartige Reihen)
    const budget = newBudget(); // ein Prüfbudget für den ganzen Vorgang
    const missing = elements.filter((e) => e.kind === 'button' && !work.has(e.id));
    const block = placeNewButtons(work, elements, missing, cols(), fromY, GAP, occ, budget);
    if (block) missing.forEach((e, i) => work.set(e.id, block[i]));
    let lost = 0;
    for (const e of elements) {
      if (work.has(e.id)) continue;
      const size = defaultSize(e.kind, cols());
      const c = Math.max(cols(), size.w);
      const opt = { budget };
      const spot = findFree(work, size.w, size.h, c, fromY, GAP, occ, e.id, opt) ?? findFree(work, size.w, size.h, c, 0, GAP, occ, e.id, opt)
        ?? findFree(work, size.w, size.h, CANVAS_MAX, 0, 0, occ, e.id, opt);
      if (spot) work.set(e.id, spot);
      else lost++;
    }
    if (lost) hint(`Kein freier Platz gefunden: ${lost === 1 ? 'ein Element bleibt' : `${lost} Elemente bleiben`} ohne Platz. Erst Platz schaffen.`, { sticky: true });
  }

  /** Buttons neu vom Server holen (nach einer Änderung auf einem anderen Gerät). */
  let reloadChain = Promise.resolve();
  function reloadButtons() {
    reloadChain = reloadChain.then(async () => {
      try {
        const data = await api.get(BUTTONS_API);
        setShapes(data.customShapes);
        syncButtons(data.buttons ?? []);
        placeMissing();
        render();
        arrangeBtn.hidden = editing || !canArrange();
        for (const fn of shapeWatchers) fn(false);
      } catch (err) {
        showAlert(`Buttons nicht neu geladen: ${err.message || err}`, { title: 'Buttons' });
      }
    });
    return reloadChain;
  }
  api.on('buttons', () => void reloadButtons());
  // Eigene Form geändert (auch auf einem anderen Gerät): Buttons samt Bibliothek neu holen
  api.on('shapes', () => void reloadButtons());
  // Gespeicherte Anordnung dieses Geräts wurde auf dem Server neu platziert (neue Form eines Buttons): neu laden
  api.on('canvas', ({ profile, devices } = {}) => {
    if (profile === info.profile && Array.isArray(devices) && devices.includes(device.id)) void reloadSaved();
  });
  async function reloadSaved() {
    try {
      const res = await api.get(deviceQuery(device.id));
      if (!takeSaved(res)) return;
      if (editing) return; // Arbeitsstand bleibt; Überlappungen löst syncButtons auf
      rebuildElements();
      render();
    } catch (err) {
      showAlert(`Anordnung nicht neu geladen: ${err.message || err}`, { title: 'Anordnung' });
    }
  }
  /** Bibliothek eigener Formen vom Server übernehmen (vor syncButtons, das die Formen den Buttons zuordnet). */
  function setShapes(list) {
    shapeLib = new Map((Array.isArray(list) ? list : []).map((x) => [x.id, x]));
  }

  api.onExperimental?.(() => onGroupSwitch());
  onGroupSwitch();
  // Nach einem Verbindungsabriss (z. B. Server neu gestartet, vielleicht in einer neuen Version): Anordnung neu holen,
  // dabei Version und Zellgröße prüfen (takeSaved)
  let connected = false;
  api.onConnect?.(() => {
    if (connected) void reloadSaved();
    connected = true;
  });

  // ---- Buttons laden ----
  try {
    const data = await api.get(BUTTONS_API);
    driverName = data.driver;
    telemetryOn = !!data.telemetry && data.telemetry !== 'off';
    meta.append(
      data.testMode ? chip('Testmodus', 'nur Protokoll') : chip('Ziel', data.target, true),
      chip('Treiber', data.driver),
    );

    info = { ...info, ...data };
    loadCollapsed();
    addPanel(PANEL_IDS.log, 'log', logPanel, 'Rückmeldung');
    setShapes(data.customShapes);
    syncButtons(data.buttons);
    if (telemetryOn) buildTelemetry(data);

    try {
      const res = await api.get(deviceQuery(device.id));
      if (takeSaved(res)) rebuildElements();
    } catch (err) {
      showAlert(`Anordnung nicht geladen, Elemente stehen in der Standard-Anordnung (${err.message || err})`, { title: 'Anordnung' });
    }
    render();
    arrangeBtn.hidden = !canArrange();
    refreshAvailability();
    if (telemetryOn) await startTelemetry(data);
  } catch (err) {
    // Ohne Buttons ist die Seite leer: Meldung stehen lassen statt automatisch auszublenden
    showAlert(err.message || String(err), { title: 'Fehler', autoHide: false });
  }

  return () => {
    cancelDrag();
    activeEditor?.close();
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
