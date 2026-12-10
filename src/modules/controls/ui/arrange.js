// Was auf der Controls-Fläche wo gezeigt wird: feste Plätze, automatisch oder untereinander. Kein DOM, die Eingabe bleibt unverändert.
import {
  GAP, COLUMN_MIN, AUTO_MIN, SCALE_MIN, WIDE_FROM, LIMITS, FOLDER, SIZES,
  snapDown, settle, freeSpot, bounds, folderMin, buttonSize, keyOf, isPlaced, visibleItems,
} from './geometry.js';

const TELEMETRY_PANELS = ['instruments', 'ship'];
/** Höchstmaße der Knöpfe beim automatischen Anordnen: Erst wenn etwas über die Grenzen ragt, gilt die nächste Stufe. */
const BUTTON_CAPS = [{ w: Infinity, h: Infinity }, SIZES.button, { w: 160, h: 100 }];

const isTelemetry = (item) => item.type === 'panel' && TELEMETRY_PANELS.includes(item.id);
const byPosition = (a, b) => a.y - b.y || a.x - b.x;

/** Wie settle, aber für Elemente ohne eigenen Schlüssel. */
function settleBy(items, key, first) {
  const settled = settle(items.map((i) => ({ key: key(i), x: i.x, y: i.y, w: i.w, h: i.h })), first);
  return items.map((item, n) => ({ ...item, y: settled[n].y }));
}

function settleFolder(folder, first) {
  const buttons = settleBy(folder.buttons, (b) => `button:${b.id}`, first);
  const min = folderMin(buttons);
  return { ...folder, buttons, w: Math.max(folder.w, min.w), h: Math.max(folder.h, min.h) };
}

/** Überlappung auflösen, nur für Layouts mit Positionen. Telemetrie-Panels weichen allen anderen, außer sie stehen in first. */
export function settleLayout(layout, telemetry, first = []) {
  const items = layout.items.map((i) => (i.type === 'folder' ? settleFolder(i, first) : { ...i }));
  const visible = visibleItems({ items }, telemetry);
  const others = visible.filter((i) => !isTelemetry(i)).sort(byPosition).map(keyOf);
  const settled = new Map(settleBy(visible, keyOf, [...first, ...others]).map((i) => [keyOf(i), i]));
  return { ...layout, items: items.map((i) => settled.get(keyOf(i)) ?? i) };
}

/** Knöpfe der Reihe nach auf den jeweils ersten freien Platz. */
function flow(buttons, width, cap) {
  const placed = [];
  for (const button of buttons) {
    const { w, h } = buttonSize(button);
    const size = { w: Math.min(w, cap.w), h: Math.min(h, cap.h) };
    placed.push({ ...button, ...freeSpot(placed, size, width), ...size });
  }
  return placed;
}

function placeAll(layout, width, telemetry, cap) {
  const placed = new Map();
  const put = (item, box) => placed.set(keyOf(item), { ...item, ...box });
  const below = () => (placed.size ? bounds([...placed.values()]).h + GAP : 0);
  const panels = TELEMETRY_PANELS.map((id) => layout.items.find((i) => i.type === 'panel' && i.id === id)).filter(Boolean);
  const putPanels = () => panels.forEach((p) => put(p, { x: 0, y: below(), w: Math.min(width, LIMITS.panel.maxW), h: SIZES[p.id].h }));

  if (telemetry) putPanels();
  const count = Math.max(1, Math.floor((width + GAP) / (COLUMN_MIN + GAP)));
  const w = snapDown((width - (count - 1) * GAP) / count);
  const ends = Array(count).fill(below());
  const putInColumn = (item, h) => {
    const column = ends.indexOf(Math.min(...ends));
    put(item, { x: column * (w + GAP), y: ends[column], w, h });
    ends[column] += h + GAP;
  };
  for (const folder of layout.items.filter((i) => i.type === 'folder')) {
    const buttons = flow(folder.buttons, w - FOLDER.left - FOLDER.right, cap);
    putInColumn({ ...folder, buttons }, folderMin(buttons).h);
  }
  const loose = layout.items.filter((i) => i.type === 'button');
  if (loose.length) {
    const top = below();
    flow(loose, width, cap).forEach((b) => put(b, { y: top + b.y }));
    ends.fill(below());
  }
  const log = layout.items.find((i) => i.type === 'panel' && i.id === 'log');
  if (log) putInColumn(log, SIZES.log.h);
  if (!telemetry) putPanels();
  return { ...layout, items: layout.items.map((i) => placed.get(keyOf(i))) };
}

const withinLimits = ({ items }) => bounds(items).h <= LIMITS.area
  && items.every((i) => i.type !== 'folder' || i.h <= LIMITS.folder.maxH);

/** Alle Elemente neu in gleich breite Spalten legen, auch ausgeblendete. */
export function autoLayout(layout, width, telemetry) {
  const area = Math.min(snapDown(width), LIMITS.area);
  let out;
  for (const cap of BUTTON_CAPS) {
    out = placeAll(layout, area, telemetry, cap);
    if (withinLimits(out)) break;
  }
  return out;
}

const place = (layout, width, telemetry) => (isPlaced(layout) ? settleLayout(layout, telemetry) : autoLayout(layout, width, telemetry));

function stackItems(layout, telemetry) {
  const ordered = (list) => (isPlaced(layout) ? [...list].sort(byPosition) : list);
  const isWide = (button) => buttonSize(button).w >= WIDE_FROM;
  return ordered(visibleItems(layout, telemetry)).map((item) => {
    if (item.type === 'button') return { item, wide: isWide(item) };
    if (item.type === 'panel') return { item, wide: true };
    return { item, wide: true, buttons: ordered(item.buttons).map((button) => ({ button, wide: isWide(button) })) };
  });
}

/** Ansicht für die verfügbare Breite. Mit frozen bleiben Art, Maßstab und Breite, z. B. beim Bearbeiten. Untereinander bestimmt der Inhalt die Höhe (height 0). */
export function arrange(layout, avail, telemetry, frozen) {
  const stack = () => ({ mode: 'stack', scale: 1, width: snapDown(avail), ...frozen, height: 0, items: stackItems(layout, telemetry) });
  if (frozen ? frozen.mode === 'stack' : !isPlaced(layout) && avail < AUTO_MIN) return stack();

  const items = visibleItems(place(layout, frozen?.width ?? avail, telemetry), telemetry);
  const size = bounds(items);
  const scale = size.w <= avail ? 1 : avail / size.w;
  if (!frozen && scale < SCALE_MIN) return stack();
  // max: avail / scale kann durch Rundung knapp unter der Layoutbreite liegen.
  const width = Math.max(snapDown(avail / scale), size.w);
  return { mode: 'fixed', scale, width, ...frozen, height: size.h, items };
}

/** Startstand zum Bearbeiten, passend zur gezeigten Ansicht. */
export function draftFor(layout, view, telemetry) {
  const copy = structuredClone(layout);
  return view.mode === 'stack' ? copy : place(copy, view.width, telemetry);
}
