import { el } from '/ui.js';
import { arrange } from './arrange.js';
import { FOLDER, byPosition, keyOf } from './geometry.js';
import { STANDARD } from './presets.js';
import { tile, sizer, folderNode, setPanelTools } from './tiles.js';

const CORNER = 60; // in dieser Ecke eines Ordners liegt sein Griff für die Größe
const CLICK_MS = 100; // so lange kann der Klick nach dem Loslassen eines Fingers noch kommen

/**
 * Die Fläche der Controls-Seite. Wo etwas liegt, bestimmt arrange.js; hier entsteht nur das DOM.
 * preset() ist die ID des gezeigten Layouts, buttonNode(b, folderId) liefert den Inhalt einer Knopf-Kachel, folderTools(f) und panelTools(p) die Werkzeuge im Kopf beim Bearbeiten.
 * gaugeNode(g) liefert den Inhalt einer Anzeige.
 */
export function createCanvas({ profile, preset, telemetry, panels, buttonNode, gaugeNode, folderTools, panelTools }) {
  const probe = el('div'); // misst die Breite: Die Höhe der Fläche ändert sich beim Zeichnen und würde den ResizeObserver erneut auslösen
  const ghost = el('div', { class: 'canvas-ghost', hidden: true });
  const area = el('div', { class: 'canvas-area' });
  const root = el('div', { class: 'canvas' }, probe, area);
  root.style.setProperty('--folder-head', `${FOLDER.head}px`);
  root.style.setProperty('--folder-left', `${FOLDER.left}px`);
  root.style.setProperty('--folder-top', `${FOLDER.top}px`);

  let layout = null;
  let editing = false;
  let frozen;
  let view = { mode: 'fixed', scale: 1, width: 0 };
  let drawnWidth = 0;
  let shownHeight = 0;
  let height = 0; // wächst beim Ziehen mit der Vorschau über shownHeight hinaus

  // ---- Eingeklappte Ordner, nur für dieses Gerät und je Layout ----
  const closedBy = new Map(); // ID des Layouts -> IDs der eingeklappten Ordner
  const storeKey = () => `bh-controls-closed-${profile}${preset() === STANDARD ? '' : `-${preset()}`}`;

  function closedFolders() {
    if (!closedBy.has(preset())) closedBy.set(preset(), new Set(readClosed()));
    return closedBy.get(preset());
  }

  function readClosed() {
    try {
      const ids = JSON.parse(localStorage.getItem(storeKey()));
      return Array.isArray(ids) ? ids : [];
    } catch {
      return []; // Speicher nicht verfügbar oder Inhalt unbrauchbar: alles offen
    }
  }

  function toggleFolder(id) {
    const closed = closedFolders();
    if (!closed.delete(id)) closed.add(id);
    const known = layout.items.filter((i) => i.type === 'folder').map((f) => f.id);
    try {
      localStorage.setItem(storeKey(), JSON.stringify(known.filter((f) => closed.has(f))));
    } catch { /* Speicher nicht verfügbar: gilt bis zum Neuladen */ }
    redraw();
  }

  // ---- Laufende Klicks ----
  // Ein neu gezeichneter Knopf bekommt den Klick nicht mehr, der auf dem alten begonnen hat. Neu gezeichnet wird deshalb
  // erst, wenn kein Zeiger (und keine Leertaste) mehr unten und der Klick angekommen ist.
  const down = new Set();
  let clickTimer = null;
  let pending = false;
  const off = new AbortController();

  function settled() {
    clearTimeout(clickTimer);
    clickTimer = null;
  }
  function flush() {
    if (pending && !down.size && clickTimer === null) draw();
  }
  function press(id) {
    settled();
    down.add(id);
  }
  function release(id) {
    if (!down.delete(id) || down.size) return;
    settled();
    clickTimer = setTimeout(() => {
      settled();
      flush();
    }, CLICK_MS);
  }
  function listen(target, type, fn, capture = false) {
    target.addEventListener(type, fn, { capture, signal: off.signal });
  }
  listen(root, 'pointerdown', (e) => {
    if (e.isPrimary) down.clear(); // Reste eines Zeigers, dessen Ende nie ankam
    if (e.button === 0) press(e.pointerId);
  });
  listen(root, 'keydown', (e) => {
    if (e.key === ' ') press('space');
    // Der Browser klickt bei gehaltener Enter-Taste mit jeder Wiederholung
    else if (e.key === 'Enter' && e.repeat && e.target.closest('button')) e.preventDefault();
  });
  listen(window, 'pointerup', (e) => release(e.pointerId));
  listen(window, 'pointercancel', (e) => release(e.pointerId));
  listen(window, 'keyup', (e) => e.key === ' ' && release('space'));
  listen(window, 'blur', () => {
    down.clear();
    flush();
  });
  listen(root, 'click', settled, true); // vor dem Knopf: Auf- und Zuklappen zeichnet dann sofort
  listen(root, 'click', flush);

  // ---- Zeichnen ----
  const availableWidth = () => Math.floor(probe.getBoundingClientRect().width);

  function redraw() {
    pending = true;
    flush();
  }

  /** Plätze und Größen lassen sich hier ändern, nicht untereinander. */
  const movable = () => editing && view.mode === 'fixed';

  function setHeight(h) {
    height = h;
    area.style.height = `${h}px`;
    root.style.height = `${h * view.scale}px`;
  }

  function buttonTile({ button, box, wide }, folderId) {
    return tile(`button:${button.id}`, { type: 'button', box, wide }, buttonNode(button, folderId), movable() && sizer());
  }

  function itemTile({ item, box, wide, buttons }) {
    if (item.type === 'button') return buttonTile({ button: item, box, wide }, null);
    if (item.type === 'gauge') return tile(keyOf(item), { type: 'gauge', box, wide }, gaugeNode(item), movable() && sizer());
    if (item.type === 'panel') {
      const node = panels[item.id];
      setPanelTools(node, editing ? panelTools(item) : [], movable() ? keyOf(item) : null);
      return tile(keyOf(item), { type: 'panel', box, wide }, node, movable() && sizer());
    }
    const open = editing || !closedFolders().has(item.id);
    const node = folderNode(item, {
      open,
      onToggle: editing ? null : () => toggleFolder(item.id),
      tools: editing ? folderTools(item) : [],
      moveKey: movable() ? keyOf(item) : null,
    }, open ? buttons.map((b) => buttonTile(b, item.id)) : []);
    return tile(keyOf(item), { type: 'folder', box: box && !open ? { ...box, h: FOLDER.head } : box, wide }, node, movable() && sizer(reachesCorner(item)));
  }

  const reachesCorner = ({ w, h, buttons }) => buttons.some((b) => (
    FOLDER.left + b.x + b.w > w - CORNER && FOLDER.top + b.y + b.h > h - CORNER
  ));

  /** Feste Plätze in die Form der Ansicht untereinander bringen. Reihenfolge im DOM wie beim Lesen: nach y, dann x. */
  const fixedEntries = (items) => [...items].sort(byPosition).map((item) => ({
    item,
    box: item,
    buttons: item.buttons && [...item.buttons].sort(byPosition).map((button) => ({ button, box: button })),
  }));

  function draw() {
    const avail = availableWidth();
    if (!layout || !avail) return; // ausgeblendet: Der ResizeObserver meldet sich, sobald die Fläche sichtbar wird
    pending = false;
    drawnWidth = avail;
    const shown = arrange(layout, avail, telemetry(), frozen);
    const { mode, scale, width } = shown;
    view = { mode, scale, width };
    const fixed = mode === 'fixed';

    const focused = area.contains(document.activeElement) ? document.activeElement.dataset.f : null;
    // Die Panels werden weiterverwendet, verlieren beim Umhängen aber ihre Bildlaufposition
    const scrolled = [...area.querySelectorAll('.tile-panel .panel > *')].filter((n) => n.scrollTop).map((n) => [n, n.scrollTop]);

    area.className = `canvas-area is-${mode}`;
    Object.assign(area.style, {
      width: fixed ? `${width}px` : '',
      height: '',
      transform: scale === 1 ? '' : `scale(${scale})`,
    });
    root.style.height = '';
    shownHeight = height = shown.height;
    if (fixed) setHeight(height);
    area.replaceChildren(...(fixed ? fixedEntries(shown.items) : shown.items).map(itemTile), ghost);

    for (const [node, top] of scrolled) node.scrollTop = top;
    if (focused) area.querySelector(`[data-f="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  }

  // Meldet sich höchstens einmal je Bild
  const observer = new ResizeObserver(() => {
    const avail = availableWidth();
    if (avail && avail !== drawnWidth) redraw();
  });
  observer.observe(probe);

  return {
    el: root,
    /** now: sofort zeichnen, auch während eines Klicks. Beim Bearbeiten immer, dort löst kein Klick etwas im Spiel aus. */
    render(next, isEditing, now = isEditing) {
      layout = next;
      editing = isEditing;
      pending = true;
      if (now) draw();
      else flush();
    },
    view: () => view,
    /** Breite, die jetzt zur Verfügung steht, auch wenn die Ansicht eingefroren ist. */
    width: availableWidth,
    /** Art, Maßstab und Breite festhalten, z. B. beim Bearbeiten. */
    freeze: () => (frozen = view),
    unfreeze() {
      frozen = undefined;
    },
    /** Punkt im Fenster -> Punkt auf der Fläche. */
    toCanvas(clientX, clientY) {
      const rect = area.getBoundingClientRect();
      return { x: (clientX - rect.left) / view.scale, y: (clientY - rect.top) / view.scale };
    },
    /** Vorschau beim Ziehen: Platz auf der Fläche und der Ordner, in den abgelegt wird. null blendet sie aus. */
    showGhost(box, folderId = null) {
      ghost.hidden = !box;
      if (box) {
        Object.assign(ghost.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` });
        // Nur wachsen: Schrumpfen verschöbe die Seite unter dem Zeiger
        if (box.y + box.h > height) setHeight(box.y + box.h);
      } else if (height > shownHeight) {
        setHeight(shownHeight);
      }
      const target = box && folderId !== null ? `folder:${folderId}` : null;
      for (const node of area.querySelectorAll('.tile-folder')) node.classList.toggle('is-target', node.dataset.ref === target);
    },
    destroy() {
      observer.disconnect();
      off.abort();
      settled();
    },
  };
}
