// Die Deck-Fläche: Reiter, Raster und Bedienung. Form und Plätze kommen aus shape.js, Inhalt und Zustand aus view.js.
// Gedrückt wird nur über onPress (press() in index.js), und nur aus einem Klick, einer Taste oder dem Loslassen einer gehaltenen
// Kachel. Seitenwechsel, Anzeigen und der Zeitgeber führen dort nie hin.
import { el, icon } from '/ui.js';
import { DEFS, isCompact } from './draw.js';
import { createHold } from './hold.js';
import { NAV_SUFFIX, pageOf } from './model.js';
import { whatIs } from './names.js';
import { cellsOf, neighbour, pageIdOf, pickShape, tabFor, tabsOf, targetOf, validView } from './shape.js';
import {
  blocked, buttonOf, createMemory, DANGER_MS, drawTile, isHeld, isPressable, isTrigger, takesHold, veilOf,
} from './view.js';

const TICK_MS = 100; // Anzeigen nachführen; neu gezeichnet wird nur, was sich geändert hat
/** So lange nach einem Seitenwechsel zählt kein Druck: Der zweite Tipp träfe die neue Kachel unter dem Finger. */
export const PAGE_LOCK_MS = 300;
const CLICK_MS = 100; // so lange kann der Klick nach dem Loslassen noch kommen
const WAIT_MAX_MS = 3000; // länger wartet ein Schalter nicht auf das Spiel
const QUEUED_MS = 300; // ein Druck, der so lange keine Antwort hat, steht in der Warteschlange
const LOST_MS = 20_000; // danach gilt seine Antwort als verloren
const INOP_MS = 700;
const FLASH_MS = 600;
const SWIPE = 90; // px
const SLIDE = 24; // ab hier ist es kein Tippen mehr
const HOLD_SLACK = 12; // so weit darf der Finger beim Halten neben die Kachel rutschen
const STATUS_VIEWS = ['mark', 'fps', 'serverFps'];

const storeKey = (profile, preset) => `bh-controls-deck-${profile}-${preset}`;
function readView(profile, preset) {
  try {
    return localStorage.getItem(storeKey(profile, preset));
  } catch {
    return null; // Speicher nicht verfügbar
  }
}
function storeView(profile, preset, view) {
  try {
    localStorage.setItem(storeKey(profile, preset), view);
  } catch { /* Speicher nicht verfügbar: gilt bis zum Neuladen */ }
}

/**
 * profile, preset(): wozu die gemerkte Seite gehört. telemetry(), snapshot(): Telemetrie an? und ihr Stand.
 * available(id): true | false | null. locked(), lock(ms): Sperre für Drücke (pressLock.js).
 * onPress(knopf, ms) löst aus und liefert, ob gesendet wurde. onNotice(text, label) meldet, warum nicht.
 * onEdit({ id, tile, place }) Kachel beim Bearbeiten angetippt, onFill(place) leerer Platz, canFill(place): lohnt sich das?
 * onMove(place, to, target) Kachel beim Bearbeiten auf den Platz to ([Spalte, Reihe]) gezogen oder mit Alt und Pfeiltasten geschoben.
 * target: { page, grid } der Seite, auf der to liegt, nur wenn sie von place abweicht (Ziehen über einen Reiter).
 * Ist der Platz belegt, tauschen beide (edit.js, moveTile). Gezogen wird nur beim Bearbeiten, sonst nie.
 * onPage() Seite von Hand gewählt. onReport({ preset, page, grid } | null): welche Kacheln wirklich zu sehen sind. onMenu() Knopf „Mehr“ (Handy quer).
 */
export function createDeckCanvas({
  profile, preset, telemetry, snapshot, usesActions, available, locked, lock, onPress, onNotice, onEdit, onMove, onFill, canFill, onPage, onReport, onMenu,
}) {
  const defs = el('div', { class: 'deck-defs' });
  defs.innerHTML = DEFS;
  const tabs = el('nav', { class: 'deck-tabs', 'aria-label': 'Seiten' });
  const menu = el('button', { type: 'button', class: 'deck-menu', 'aria-label': 'Layout, Bearbeiten und Vollbild', onclick: onMenu }, icon('more'));
  const grid = el('div', { class: 'deck-grid', role: 'group', tabindex: -1 });
  const stage = el('div', { class: 'deck-stage' }, grid);
  const root = el('div', { class: 'deck', hidden: true }, defs, el('div', { class: 'deck-side' }, tabs, menu), stage);

  let destroyed = false;
  let deck = null; // gezeigtes Deck, null: freies Layout offen
  let shownPreset = null;
  let editing = false;
  let view = null; // siehe shape.js
  let shape = null;
  let shapeKey = '';
  let frozen = null; // Raster beim Bearbeiten
  let tabsKey = '';
  let cells = []; // { id, tile, node, html, name, disabled }
  let built = null; // { preset, page, grid }, zu dem cells gehören: Ein neues Deck wartet, solange ein Finger aufliegt
  let memory = null;
  let online = true;
  let deadSince = null;
  let statusView = STATUS_VIEWS[0];
  let reported = 'null';
  let wake = null;
  const waiting = new Map(); // Schalter-ID -> { value, until }
  const inop = new Map(); // ID -> bis
  const sentAt = new Map(); // ID -> Zeitpunkt eines Drucks ohne Antwort
  const charging = new Set(); // IDs, deren Taste der PC gerade hält
  const flashes = new Set(); // Zeitgeber von done()
  const hold = createHold();
  const off = new AbortController();
  const listen = (target, type, fn, options) => target.addEventListener(type, fn, { signal: off.signal, ...options });

  const baseId = (id) => (id.endsWith(NAV_SUFFIX) ? id.slice(0, -NAV_SUFFIX.length) : id);
  const cellAt = (target) => cells.find((c) => c.node === target?.closest?.('.dk-tile'));
  const cellOf = (id) => cells.find((c) => c.id === baseId(id));

  // ---------- Zeichnen ----------
  function env(now) {
    const shown = telemetry() ? snapshot() : null;
    const dead = online && shown?.status === 'connected' && shown.state?.['actor.dead'] === true;
    if (!dead) deadSince = null;
    else deadSince ??= now;
    return {
      deck, view, online, memory, statusView, available, snapshot: shown, usesActions: usesActions(), date: Date.now(), compact: isCompact(shape.size),
      // Beim Bearbeiten zählt, was auf der Kachel steht
      veil: editing ? null : veilOf(shown, { online, deadMs: deadSince === null ? null : now - deadSince }),
      backLabel: shape.grid === 'compact' ? tabsOf(deck, 'compact').find((t) => t.view === tabFor(deck, view, 'compact'))?.label : '',
      waiting: (id) => waiting.has(id), inop: (id) => inop.has(id),
    };
  }

  function paint() {
    if (!deck || !shape) return;
    const now = performance.now();
    const state = snapshot()?.state ?? {};
    for (const [id, { value, until }] of waiting) if (now > until || state[deck.tiles[id]?.field] !== value) waiting.delete(id);
    for (const [id, until] of inop) if (now > until) inop.delete(id);
    for (const [id, since] of sentAt) if (now - since > LOST_MS) sentAt.delete(id);
    memory.update(telemetry() ? snapshot() : null, now, online);
    const e = env(now);
    for (const cell of cells) {
      const next = drawTile(cell.id, cell.tile, e);
      const late = isTrigger(cell.tile) && !charging.has(cell.id) && !editing
        && (charging.size > 0 || now - (sentAt.get(cell.id) ?? now) > QUEUED_MS);
      const name = `${next.name}${late ? ', wartet' : ''}${editing ? ', ändern' : ''}`;
      if (next.html !== cell.html) cell.node.innerHTML = cell.html = next.html;
      if (name !== cell.name) cell.node.setAttribute('aria-label', (cell.name = name));
      const disabled = next.disabled && !editing;
      if (disabled !== cell.disabled) {
        cell.disabled = disabled;
        if (disabled) cell.node.setAttribute('aria-disabled', 'true');
        else cell.node.removeAttribute('aria-disabled');
      }
      cell.node.classList.toggle('is-waiting', late);
    }
  }

  function tileNode({ id, tile, col, row, at }, from) {
    const place = { page: pageIdOf(view), grid: from, at };
    const style = { gridColumn: col + 1, gridRow: row + 1 };
    const isButton = editing || isPressable(tile);
    const node = isButton
      ? el('button', { type: 'button', class: `dk-tile${takesHold(tile) && !editing ? ' takes-hold' : ''}`, style, title: whatIs(tile) || null, 'data-id': id })
      : el('div', { role: 'img', class: 'dk-tile is-display', style, title: whatIs(tile) || null, 'data-id': id });
    return { id, tile, place, node, html: '', name: '', disabled: false };
  }

  function slotNode({ col, row, at }, from) {
    const place = { page: pageIdOf(view), grid: from, at };
    const style = { gridColumn: col + 1, gridRow: row + 1 };
    if (!editing || !canFill(place)) return el('div', { class: 'deck-slot', style, 'data-at': at.join(',') });
    return el('button', { type: 'button', class: 'deck-slot is-free', style, 'data-at': at.join(','), 'aria-label': 'Leerer Platz, Kachel wählen', onclick: () => onFill(place) }, icon('plus'));
  }

  function drawTabs() {
    const list = tabsOf(deck, shape.grid);
    const key = JSON.stringify(list);
    if (key !== tabsKey) {
      tabsKey = key;
      tabs.replaceChildren(...list.map((t) => el('button', { type: 'button', 'data-view': t.view, onclick: () => go(t.view) }, t.label)));
    }
    const active = tabFor(deck, view, shape.grid);
    for (const b of tabs.children) {
      if (b.dataset.view !== active) b.removeAttribute('aria-current');
      else {
        b.setAttribute('aria-current', 'page');
        b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }
  }

  /** Seite neu aufbauen. Danach sind alle Kacheln neue Elemente, siehe isBusy(). */
  function build() {
    pending = false;
    const size = { w: stage.clientWidth, h: stage.clientHeight };
    if (!deck || !size.w || !size.h) return; // ausgeblendet: Der ResizeObserver meldet sich
    shape = pickShape(size.w, size.h, frozen);
    view = validView(deck, view, shape.grid);
    const { free, grid: from, cells: list, empty } = cellsOf(deck, view, shape);
    const key = JSON.stringify([shape, free]);
    if (shapeKey && key !== shapeKey) lock(PAGE_LOCK_MS); // gedreht oder größer gezogen: Unter dem Finger liegt etwas anderes
    shapeKey = key;

    const focused = grid.contains(document.activeElement) ? document.activeElement.dataset.id ?? '' : null;
    grid.classList.toggle('is-free', free);
    stage.classList.toggle('is-free', free);
    grid.setAttribute('aria-label', `Seite ${tabsOf(deck, shape.grid).find((t) => t.view === view)?.label ?? pageOf(deck, pageIdOf(view)).label}`);
    for (const [name, value] of [['--t', `${shape.size}px`], ['--gap', `${shape.gap}px`], ['--cols', shape.cols], ['--rows', shape.rows]]) grid.style.setProperty(name, value);
    cells = list.map((c) => tileNode(c, from));
    built = { preset: shownPreset, page: pageIdOf(view), grid: from };
    grid.replaceChildren(...cells.map((c) => c.node), ...empty.map((e) => slotNode(e, from)));
    stage.classList.toggle('can-scroll', stage.scrollHeight > stage.clientHeight);
    drawTabs();
    paint();
    if (focused !== null) (cellOf(focused)?.node ?? grid).focus({ preventScroll: true });
    report();
  }

  // ---------- Laufende Drücke ----------
  // Eine Kachel wird nie ersetzt, solange ein Finger, ein Mausknopf oder die Leertaste unten ist: Der Klick ginge verloren
  // oder träfe eine andere.
  const down = new Set();
  let clickTimer = null;
  let pending = false;
  const isBusy = () => down.size > 0 || clickTimer !== null || hold.active() !== null;
  function settle() {
    clearTimeout(clickTimer);
    clickTimer = null;
    if (pending && !isBusy()) build();
  }
  function release(pointer) {
    if (!down.delete(pointer) || down.size) return;
    clearTimeout(clickTimer);
    clickTimer = setTimeout(settle, CLICK_MS);
  }
  function redraw(now = false) {
    pending = true;
    if (now || !isBusy()) build();
  }

  function endHold() {
    for (const node of grid.querySelectorAll('.is-held')) node.classList.remove('is-held', 'is-arming');
  }
  function cancelHold() {
    hold.cancel();
    endHold();
  }

  /** Kachel auslösen. shown: ID, die beim Aufsetzen gegolten hätte (MASTR hat zwei). */
  function trigger(cell, { ms, shown } = {}) {
    const { id, tile } = cell;
    const e = env(performance.now());
    const reason = blocked(id, tile, e);
    if (reason) {
      if (reason.text) onNotice(reason.text, tile.label);
      return;
    }
    const b = buttonOf(id, tile, e.snapshot?.state?.['vehicle.masterMode']);
    if (shown !== undefined && shown !== b.id) return; // Modus hat beim Drücken gewechselt, der Tipp meinte den alten
    const now = performance.now();
    if (!onPress(b, ms)) return;
    sentAt.set(id, now);
    if (tile.type === 'toggle' && e.snapshot?.status === 'connected') waiting.set(id, { value: e.snapshot.state?.[tile.field], until: now + WAIT_MAX_MS });
    paint();
  }

  function activate(cell, shown) {
    const { tile } = cell;
    if (editing) return onEdit(cell);
    if (locked()) return;
    if (tile.type === 'page' || tile.type === 'folder') return go(targetOf(deck, tile, shape.grid));
    if (tile.type === 'status') {
      statusView = STATUS_VIEWS[(STATUS_VIEWS.indexOf(statusView) + 1) % STATUS_VIEWS.length];
      return paint();
    }
    if (takesHold(tile)) return; // sendet beim Loslassen
    if (isPressable(tile)) trigger(cell, { shown });
  }

  function startHold(cell, pointer) {
    if (editing || locked() || !takesHold(cell.tile) || !online) return false;
    if (blocked(cell.id, cell.tile, env(performance.now()))) return false;
    if (!hold.down(cell.id, pointer)) return false;
    cell.node.classList.add('is-held');
    if (cell.tile.danger) cell.node.classList.add('is-arming');
    return true;
  }
  function finishHold(pointer) {
    const done = hold.up(pointer);
    if (!done) return;
    endHold();
    const cell = cellOf(done.id);
    if (!cell) return;
    if (cell.tile.danger && done.ms < DANGER_MS) return onNotice('Zum Auslösen eine Sekunde gedrückt halten, dann loslassen. Das lässt sich nicht rückgängig machen.', cell.tile.label);
    trigger(cell, { ms: isHeld(cell.tile) ? done.ms : undefined });
  }
  const inside = (node, { clientX: x, clientY: y }) => {
    const r = node.getBoundingClientRect();
    return x > r.left - HOLD_SLACK && x < r.right + HOLD_SLACK && y > r.top - HOLD_SLACK && y < r.bottom + HOLD_SLACK;
  };

  // ---------- Ziehen beim Bearbeiten ----------
  // Nur beim Bearbeiten und nie mit Wirkung im Spiel: Ziehen ändert den Entwurf (onMove), gesendet wird dabei nichts.
  const DRAG_START = 8; // px, ab hier ist es ein Ziehen und kein Antippen
  let drag = null; // { pointerId, cell, x, y, started, over, tab, tabTimer }
  const TAB_DWELL_MS = 450; // so lange über einem Reiter halten wechselt die Seite, ohne den Zug abzubrechen
  let dragged = false; // der Klick nach dem Ziehen soll keinen Dialog öffnen
  const slotAt = (target) => target?.closest?.('.deck-slot');
  /** Platz [Spalte, Reihe] unter dem Zeiger: eine Kachel dieser Seite oder ein freier Platz. */
  function placeUnder({ clientX, clientY }) {
    const hit = document.elementFromPoint(clientX, clientY);
    const cell = cellAt(hit);
    if (cell) return { node: cell.node, at: cell.place.at };
    const slot = slotAt(hit);
    const at = slot?.dataset.at?.split(',').map(Number);
    return at?.length === 2 && at.every(Number.isInteger) ? { node: slot, at } : null;
  }
  function clearDrag() {
    if (!drag) return;
    drag.cell.node.classList.remove('is-dragging');
    drag.over?.node.classList.remove('is-drop');
    clearTimeout(drag.tabTimer);
    drag.tab?.classList.remove('is-drop');
    grid.classList.remove('is-moving');
    drag = null;
  }
  function dragTo(e) {
    if (!drag.started) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < DRAG_START) return;
      drag.started = true;
      drag.cell.node.classList.add('is-dragging');
      grid.classList.add('is-moving');
    }
    const tab = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.deck-tabs button') ?? null;
    if (tab !== (drag.tab ?? null)) {
      clearTimeout(drag.tabTimer);
      drag.tab?.classList.remove('is-drop');
      drag.tab = tab;
      if (tab && tab.getAttribute('aria-current') !== 'page') {
        tab.classList.add('is-drop');
        drag.tabTimer = setTimeout(() => {
          const view = tab.dataset.view;
          drag.tab?.classList.remove('is-drop');
          drag.over = null;
          if (view && show(view)) grid.classList.add('is-moving');
        }, TAB_DWELL_MS);
      }
    }
    const over = placeUnder(e);
    const same = over && over.at[0] === drag.cell.place.at[0] && over.at[1] === drag.cell.place.at[1];
    const next = same ? null : over;
    if (next?.node === drag.over?.node) return;
    drag.over?.node.classList.remove('is-drop');
    next?.node.classList.add('is-drop');
    drag.over = next;
  }
  /** Zeiger losgelassen. true: Es war ein Ziehen, der Klick und das Wischen danach zählen nicht. */
  function dropAt(e) {
    if (!drag || drag.pointerId !== e.pointerId) return false;
    const { started, cell } = drag;
    const to = started ? placeUnder(e)?.at : null;
    clearDrag();
    if (!started) return false;
    dragged = true;
    const here = built && { page: built.page, grid: built.grid };
    const across = Boolean(here) && (here.page !== cell.place.page || here.grid !== cell.place.grid);
    if (to && editing && (across || (cells.includes(cell) && (to[0] !== cell.place.at[0] || to[1] !== cell.place.at[1])))) onMove(cell.place, to, across ? here : undefined);
    return true;
  }
  const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

  // ---------- Zeiger ----------
  // Maus: normaler Klick. Finger und Stift: beim Loslassen auf derselben Kachel, denn Chromium liefert kurz nach einem Wischen
  // manchmal keinen Klick. Beim Bearbeiten zählt immer der Klick: Er träfe sonst den Dialog, der gerade aufgegangen ist.
  const gestures = new Map(); // pointerId -> { x, y, touch, moved, cell, shown }
  let lastGesture = null;
  // Reste eines Zeigers, dessen Ende nie ankam. Auch neben der Fläche: Die Maus hat immer dieselbe pointerId, ihr nächstes Loslassen
  // irgendwo sendete sonst die alte Kachel
  listen(window, 'pointerdown', (e) => {
    if (!e.isPrimary) return;
    down.clear();
    gestures.clear();
    clearDrag();
    cancelHold();
  }, { capture: true });
  listen(stage, 'pointerdown', (e) => {
    if (e.button !== 0 || !deck) return;
    down.add(e.pointerId);
    const cell = cellAt(e.target);
    lastGesture = {
      x: e.clientX, y: e.clientY, touch: e.pointerType !== 'mouse', moved: false, cell,
      shown: cell && isTrigger(cell.tile) ? buttonOf(cell.id, cell.tile, snapshot()?.state?.['vehicle.masterMode']).id : undefined,
    };
    gestures.set(e.pointerId, lastGesture);
    dragged = false;
    clearDrag();
    if (editing && cell) drag = { pointerId: e.pointerId, cell, x: e.clientX, y: e.clientY, started: false, over: null };
    if (!cell || editing || locked() || !takesHold(cell.tile) || startHold(cell, e.pointerId)) return;
    const reason = online ? blocked(cell.id, cell.tile, env(performance.now())) : { text: 'Keine Verbindung zum PC' };
    if (reason?.text) onNotice(reason.text, cell.tile.label);
  });
  listen(window, 'pointermove', (e) => {
    const g = gestures.get(e.pointerId);
    if (!g) return;
    if (Math.hypot(e.clientX - g.x, e.clientY - g.y) > SLIDE) g.moved = true;
    if (drag?.pointerId === e.pointerId) dragTo(e);
    if (hold.active() && g.cell && takesHold(g.cell.tile) && !inside(g.cell.node, e)) {
      hold.cancel(e.pointerId);
      if (!hold.active()) endHold();
    }
  });
  listen(window, 'pointerup', (e) => {
    const g = gestures.get(e.pointerId);
    gestures.delete(e.pointerId);
    finishHold(e.pointerId);
    release(e.pointerId);
    if (dropAt(e)) return;
    if (!g?.touch || !deck || (g.cell && !editing && takesHold(g.cell.tile))) return;
    const dx = e.clientX - g.x;
    if (Math.abs(dx) > SWIPE && Math.abs(dx) > 2 * Math.abs(e.clientY - g.y)) go(neighbour(deck, view, shape.grid, dx < 0 ? 1 : -1));
    else if (!editing && !g.moved && cells.includes(g.cell)) activate(g.cell, g.shown);
  });
  listen(window, 'pointercancel', (e) => {
    gestures.delete(e.pointerId);
    if (drag?.pointerId === e.pointerId) clearDrag();
    hold.cancel(e.pointerId);
    if (!hold.active()) endHold();
    release(e.pointerId);
  });
  listen(grid, 'click', (e) => {
    if (dragged) {
      dragged = false;
      return settle();
    }
    const cell = cellAt(e.target);
    const g = e.detail > 0 ? lastGesture : null; // Tastatur und Vorlesehilfe: detail 0
    if (cell && !(g?.touch && (!editing || g.moved))) activate(cell, g?.shown);
    settle();
  });
  listen(grid, 'contextmenu', (e) => e.preventDefault()); // langes Drücken am Handy

  // ---------- Tastatur ----------
  listen(root, 'keydown', (e) => {
    if (e.key === 'Escape' && drag) return clearDrag();
    // Alt + Pfeil: Kachel um einen Platz schieben, ein belegter Platz tauscht. Auf der Fläche ohne festes Raster (free) gibt es kein Oben und Unten.
    if (editing && e.altKey && !e.ctrlKey && !e.metaKey && Object.hasOwn(ARROWS, e.key) && !grid.classList.contains('is-free')) {
      const cell = cellAt(e.target);
      if (!cell) return;
      e.preventDefault();
      const [dx, dy] = ARROWS[e.key];
      onMove(cell.place, [cell.place.at[0] + dx, cell.place.at[1] + dy]);
      return;
    }
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (/^[1-9]$/.test(e.key)) {
      const tab = tabs.children[Number(e.key) - 1];
      if (tab) go(tab.dataset.view);
      return;
    }
    if (e.key !== ' ' && e.key !== 'Enter') return;
    const cell = cellAt(e.target);
    if (!cell) return;
    if (!editing && takesHold(cell.tile)) {
      e.preventDefault(); // kein Klick, gesendet wird beim Loslassen
      if (!e.repeat) startHold(cell, 'key');
    } else if (e.key === ' ') down.add('space');
    else if (e.repeat) e.preventDefault(); // der Browser klickt bei Enter mit jeder Wiederholung
  });
  listen(window, 'keyup', (e) => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    if (hold.active() && cellAt(e.target) && takesHold(cellAt(e.target).tile)) e.preventDefault();
    finishHold('key');
    if (e.key === ' ') release('space');
  });
  listen(grid, 'focusout', () => {
    hold.cancel('key');
    if (!hold.active()) endHold();
  });
  listen(window, 'blur', () => {
    down.clear();
    cancelHold();
    settle();
  });

  // ---------- Seite ----------
  /** Andere Ansicht zeigen; liefert, ob sie gewechselt hat. */
  function show(next) {
    if (!deck) return false;
    const target = shape ? validView(deck, next, shape.grid) : next;
    if (target === view) return false;
    cancelHold();
    view = target;
    storeView(profile(), shownPreset, view);
    lock(PAGE_LOCK_MS);
    stage.scrollTop = 0;
    build();
    return true;
  }
  function go(next) {
    if (show(next) && !editing) onPage();
  }

  /** Persönliche Werte gibt der Server nur frei, solange ihre Kacheln wirklich jemand sieht. */
  function report(force = false) {
    if (destroyed) return;
    const next = deck && !document.hidden ? built : null;
    const key = JSON.stringify(next);
    if (key === reported && !force) return;
    reported = key;
    onReport(next);
  }

  // ---------- Zeitgeber und Sichtbarkeit ----------
  let timer = null;
  function tick() {
    if (hold.active() && (!online || document.querySelector('dialog[open]'))) cancelHold();
    paint();
  }
  /** Bildschirm wach halten, wo der Browser es erlaubt (nur HTTPS und localhost). */
  async function keepAwake() {
    if (!deck || document.hidden || wake || !navigator.wakeLock) return;
    try {
      wake = await navigator.wakeLock.request('screen');
      wake.addEventListener('release', () => (wake = null));
      if (!deck) wake.release();
    } catch {
      wake = null; // nicht erlaubt, z. B. Energiesparmodus
    }
  }
  function run() {
    clearInterval(timer);
    if (destroyed) return;
    timer = deck && !document.hidden ? setInterval(tick, TICK_MS) : null;
    if (timer) keepAwake();
    else if (!deck) wake?.release();
  }
  listen(document, 'visibilitychange', () => {
    if (document.hidden) cancelHold();
    else paint();
    run();
    report();
  });
  const observer = new ResizeObserver(() => {
    if (!deck || !stage.clientWidth) return;
    const next = pickShape(stage.clientWidth, stage.clientHeight, frozen);
    if (!shape || JSON.stringify(next) !== JSON.stringify(shape)) redraw();
    else report();
  });
  observer.observe(stage);

  return {
    el: root,
    /** Deck zeigen, null: ausblenden. now: sofort aufbauen, auch während eines Klicks (siehe canvas.js der freien Fläche). */
    render(next, isEditing = false, now = isEditing) {
      if (destroyed) return;
      const opened = !deck && next;
      if (next && (next !== deck || !memory)) memory = createMemory(next);
      if (!next || preset() !== shownPreset || isEditing !== editing) {
        cancelHold();
        for (const list of [waiting, inop, sentAt, charging]) list.clear();
      }
      deck = next;
      editing = isEditing;
      root.hidden = !deck;
      root.classList.toggle('is-editing', editing);
      if (!deck) {
        shownPreset = built = null;
        cells = [];
        shapeKey = '';
        report();
        return run();
      }
      if (preset() !== shownPreset) {
        shownPreset = preset();
        view = readView(profile(), shownPreset);
        stage.scrollTop = 0;
        shapeKey = '';
      }
      view = validView(deck, view, shape?.grid ?? 'compact'); // genau prüft build(), gezeichnet wird schon vorher
      if (opened) run();
      redraw(now);
    },
    show,
    /** Ansicht und Raster, die gezeigt werden. */
    current: () => ({ view, page: deck && view ? pageIdOf(view) : null, grid: shape?.grid ?? 'xl', compact: shape ? isCompact(shape.size) : false }),
    /** Liegt gerade ein Finger auf, oder wird eine Kachel gehalten? Dann keinen Seitenwechsel von selbst. */
    isBusy,
    cancelHold,
    paint,
    setOnline(next) {
      online = next;
      if (!online) {
        cancelHold();
        sentAt.clear();
        charging.clear();
      }
      paint();
    },
    /** Verbindung neu aufgebaut: Der Server kennt die gezeigte Seite nicht mehr. */
    reconnected: () => report(true),
    /** Antwort auf einen Druck. */
    done(id) {
      sentAt.delete(baseId(id));
      const node = cellOf(id)?.node;
      if (!node) return;
      node.classList.remove('is-flash');
      void node.offsetWidth; // Animation neu starten, wenn schnell hintereinander gedrückt wird
      node.classList.add('is-flash');
      const t = setTimeout(() => {
        flashes.delete(t);
        node.classList.remove('is-flash');
      }, FLASH_MS);
      flashes.add(t);
    },
    failed(id) {
      const base = baseId(id);
      sentAt.delete(base);
      waiting.delete(base);
      inop.set(base, performance.now() + INOP_MS);
      paint();
    },
    /** Der PC hält die Taste dieser Kachel (an) oder hat sie losgelassen. Solange warten alle anderen. fill: { ms, elapsed }. */
    setCharging(id, on, fill) {
      const base = baseId(id);
      if (on) charging.add(base);
      else charging.delete(base);
      const node = cellOf(id)?.node;
      node?.classList.toggle('is-charging', on);
      if (on && node) {
        node.style.setProperty('--charge-ms', `${fill.ms}ms`);
        node.style.setProperty('--charge-at', `${-Math.round(fill.elapsed)}ms`);
      }
      paint();
    },
    /** Raster festhalten, solange bearbeitet wird: Ein Dialog mit Bildschirmtastatur soll die Seite nicht umbauen. */
    freeze(on) {
      frozen = on ? shape?.grid ?? null : null;
    },
    focusTile(id) {
      (cellOf(id)?.node ?? grid).focus({ preventScroll: true });
    },
    /** Danach wirkt kein Aufruf mehr, auch render() nicht: Eine Antwort des Servers kann nach dem Verlassen der Seite kommen. */
    destroy() {
      if (destroyed) return;
      cancelHold();
      clearDrag();
      deck = built = null;
      cells = [];
      report();
      destroyed = true;
      clearInterval(timer);
      clearTimeout(clickTimer);
      for (const t of flashes) clearTimeout(t);
      observer.disconnect();
      off.abort();
      wake?.release();
    },
  };
}
