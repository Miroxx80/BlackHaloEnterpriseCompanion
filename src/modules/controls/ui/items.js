// Layout-Änderungen der Controls-Fläche: jede Funktion liefert ein neues Layout, die Eingabe bleibt unverändert. Kein DOM.
// Ob das Ergebnis erlaubt ist, sagt erst limitError: Wegrücken und Wachsen können über die Grenzen führen.
import {
  GAP, COLUMN_MIN, LIMITS, FOLDER, SIZES,
  snapDown, clampBox, settle, freeSpot, bounds, folderMin, buttonSize, keyOf, isPlaced, visibleItems,
} from './geometry.js';

const FOLDER_SIDES = FOLDER.left + FOLDER.right;

const umlauts = (s) => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss');
const boxOf = ({ x, y, w, h }) => (x === undefined ? {} : { x, y, w, h });
const contentOf = ({ type, x, y, w, h, ...content }) => content;
/** type steht nur auf der Fläche, im Ordner liegen ohnehin nur Knöpfe. */
const buttonItem = (button, folderId) => (folderId === null ? { type: 'button', ...contentOf(button) } : contentOf(button));

/** Ändert item: Aussehen ersetzen, undefined entfernt es. */
function withStyle(item, style) {
  if (style) item.style = style;
  else delete item.style;
  return item;
}

export function find(layout, { type, id }) {
  const item = layout.items.find((i) => i.type === type && i.id === id);
  if (item) return { item, folder: null };
  if (type !== 'button') return null;
  for (const folder of layout.items.filter((i) => i.type === 'folder')) {
    const button = folder.buttons.find((b) => b.id === id);
    if (button) return { item: button, folder };
  }
  return null;
}

const findFolder = (layout, id) => find(layout, { type: 'folder', id })?.item;
const isTarget = (layout, folderId) => folderId === null || Boolean(findFolder(layout, folderId));

/** Ändert items: Überlappendes rückt nach unten, Elemente aus first behalten Vorrang. */
function settleItems(items, first) {
  const rects = items.map(({ x, y, w, h }, key) => ({ key, x, y, w, h }));
  settle(rects, first.map((i) => items.indexOf(i))).forEach(({ y }, n) => { items[n].y = y; });
}

/** Kopie zum Ändern. Ohne Telemetrie gespeicherte Panels können etwas überdecken: Sie weichen zuerst, sonst schöbe eine Änderung am Handy die Ordner vom PC weg. */
function settledCopy(layout, { telemetry }) {
  const next = structuredClone(layout);
  if (isPlaced(next)) {
    const others = visibleItems(next, false).sort((a, b) => a.y - b.y || a.x - b.x);
    settleItems(visibleItems(next, telemetry), others);
  }
  return next;
}

/** Nach einer Änderung an item: Geschwister weichen, der Ordner wächst mit dem Inhalt, dann weicht die Fläche dem Ordner. */
function makeRoom(layout, item, folder, { telemetry }) {
  if (folder) {
    settleItems(folder.buttons, [item]);
    const min = folderMin(folder.buttons);
    folder.w = Math.max(folder.w, min.w);
    folder.h = Math.max(folder.h, min.h);
  }
  settleItems(visibleItems(layout, telemetry), [folder ?? item]);
}

/** Ein Ordner darf bis an den Rand der Fläche wachsen, höchstens auf sein Höchstmaß. */
const rightOf = (folder, { width }) => (folder ? Math.max(folder.w, Math.min(LIMITS.folder.maxW, width - folder.x)) - FOLDER_SIDES : width);

/** Eingerastet und in den Grenzen des Elements und seiner Umgebung. */
function fitBox(type, item, folder, box, ctx) {
  const min = type === 'folder' ? folderMin(item.buttons) : { w: 0, h: 0 };
  return clampBox(type, box, { minW: min.w, minH: min.h, right: rightOf(folder, ctx) });
}

/** Entweder haben alle Elemente einen Platz oder keines, sonst lehnt der Server ab. */
const givesPlaces = (layout, { stacked }) => isPlaced(layout) || (!stacked && !layout.items.length);

function freePlace(layout, folder, size, { width, telemetry, stacked }) {
  if (folder) return freeSpot(folder.buttons, size, folder.w - FOLDER_SIDES);
  // Am Handy sieht man die Plätze nicht: unter alles, auch unter Ausgeblendetes.
  if (stacked) return { x: 0, y: bounds(layout.items).h + GAP };
  return freeSpot(visibleItems(layout, telemetry), size, width);
}

/** Neues Element einsetzen. Hat box nur w und h, kommt es auf einen freien Platz. */
function insert(layout, item, folderId, box, ctx) {
  const next = settledCopy(layout, ctx);
  const folder = folderId === null ? null : findFolder(next, folderId);
  const list = folder ? folder.buttons : next.items;
  if (!givesPlaces(next, ctx)) {
    list.push(item);
    return next;
  }
  const { w, h, ...place } = clampBox(item.type ?? 'button', { x: 0, y: 0, ...box }, { right: rightOf(folder, ctx) });
  const placed = { ...item, ...(box.x === undefined ? freePlace(next, folder, { w, h }, ctx) : place), w, h };
  list.push(placed);
  makeRoom(next, placed, folder, ctx);
  return next;
}

/** Verschieben und Größe ändern. Im Ordner zählt der Platz ab der linken oberen Ecke des Inhalts. */
export function setBox(layout, ref, box, ctx) {
  const next = settledCopy(layout, ctx);
  const found = find(next, ref);
  if (!found || !isPlaced(next)) return next;
  const { item, folder } = found;
  Object.assign(item, fitBox(ref.type, item, folder, box, ctx));
  makeRoom(next, item, folder, ctx);
  return next;
}

export function addButton(layout, button, folderId, ctx) {
  if (!isTarget(layout, folderId)) return structuredClone(layout);
  return insert(layout, buttonItem(button, folderId), folderId, buttonSize(button), ctx);
}

/** Inhalt ersetzen. Im selben Ordner bleibt der Platz; size null lässt auch die Größe. */
export function updateButton(layout, button, folderId, size, ctx) {
  const ref = { type: 'button', id: button.id };
  const found = find(layout, ref);
  if (!found || !isTarget(layout, folderId)) return structuredClone(layout);
  const box = { ...boxOf(found.item), ...size };
  if ((found.folder?.id ?? null) !== folderId) {
    return addButton(removeItem(layout, ref), { ...button, w: box.w, h: box.h }, folderId, ctx);
  }
  const next = structuredClone(layout);
  const { item, folder } = find(next, ref);
  const list = folder ? folder.buttons : next.items;
  list[list.indexOf(item)] = { ...buttonItem(button, folderId), ...boxOf(item) };
  return size ? setBox(next, ref, box, ctx) : next;
}

/** Knopf an eine bestimmte Stelle im Ordner oder auf der Fläche setzen. */
export function moveButton(layout, id, folderId, box, ctx) {
  const ref = { type: 'button', id };
  const found = find(layout, ref);
  if (!found || !isTarget(layout, folderId)) return structuredClone(layout);
  if ((found.folder?.id ?? null) === folderId) return setBox(layout, ref, box, ctx);
  return insert(removeItem(layout, ref), buttonItem(found.item, folderId), folderId, box, ctx);
}

const folderAt = (layout, { x, y }) => layout.items.find((i) => i.type === 'folder' && x >= i.x && x < i.x + i.w && y >= i.y && y < i.y + i.h) ?? null;

/**
 * Wo ein gezogenes Element landet. kind 'move': grab ist der Abstand des Zeigers zur linken oberen Ecke, 'size': zur rechten unteren.
 * box gilt im Ziel (für moveButton und setBox), ghost ist derselbe Platz auf der Fläche.
 */
export function dropPlan(layout, ref, kind, grab, point, ctx) {
  const found = find(layout, ref);
  const { x, y, w, h } = found.item;
  const resize = kind === 'size';
  const target = ref.type === 'button' ? folderAt(layout, point) : null;
  const folder = resize ? found.folder : target;
  const origin = folder ? { x: folder.x + FOLDER.left, y: folder.y + FOLDER.top } : { x: 0, y: 0 };
  const corner = { x: point.x - grab.x - origin.x, y: point.y - grab.y - origin.y };
  // Am rechten Rand endet die Größe, sonst schöbe fitBox das Element nach links
  const wanted = resize ? { x, y, w: Math.min(corner.x, snapDown(rightOf(folder, ctx))) - x, h: corner.y - y } : { ...corner, w, h };
  const box = fitBox(ref.type, found.item, folder, wanted, ctx);
  return { folderId: folder?.id ?? null, box, ghost: { ...box, x: box.x + origin.x, y: box.y + origin.y } };
}

export function addFolder(layout, { id, label, code, style }, ctx) {
  return insert(layout, withStyle({ type: 'folder', id, label, code, buttons: [] }, style), null, SIZES.folder, ctx);
}

export function updateFolder(layout, { id, label, code, style }) {
  const next = structuredClone(layout);
  const folder = findFolder(next, id);
  if (folder) withStyle(Object.assign(folder, { label, code }), style);
  return next;
}

/** Gleiches Aussehen für alle Knöpfe des Ordners, undefined entfernt es. */
export function styleFolderButtons(layout, folderId, style) {
  const next = structuredClone(layout);
  findFolder(next, folderId)?.buttons.forEach((b) => withStyle(b, style));
  return next;
}

/** Anzeige (gauge) anlegen: nur auf der Fläche, nie im Ordner. */
export function addGauge(layout, { id, label, field, style }, size, ctx) {
  return insert(layout, gaugeItem({ id, label, field, style }), null, size ?? SIZES.gauge, ctx);
}

/** Inhalt einer Anzeige ersetzen, Platz bleibt; size null lässt auch die Größe. */
export function updateGauge(layout, { id, label, field, style }, size, ctx) {
  const ref = { type: 'gauge', id };
  const found = find(layout, ref);
  if (!found) return structuredClone(layout);
  const next = structuredClone(layout);
  const list = next.items;
  const at = list.findIndex((i) => i.type === 'gauge' && i.id === id);
  list[at] = { ...gaugeItem({ id, label, field, style }), ...boxOf(list[at]) };
  return size ? setBox(next, ref, { ...boxOf(found.item), ...size }, ctx) : next;
}

/** Ohne Stil gilt "number", gespeichert wird dann nichts. */
const gaugeItem = ({ id, label, field, style }) => {
  const item = { type: 'gauge', id, label, field };
  if (style && style !== 'number') item.style = style;
  return item;
};

export function addPanel(layout, id, ctx) {
  if (find(layout, { type: 'panel', id })) return structuredClone(layout);
  // Am Handy ist ctx.width kein echtes Maß: Ein Panel über 4000 px machte das Layout am PC unbrauchbar klein.
  const full = ctx.stacked ? Math.max(COLUMN_MIN, bounds(layout.items).w) : snapDown(ctx.width);
  return insert(layout, { type: 'panel', id }, null, { w: full, ...SIZES[id] }, ctx);
}

/** Ordner verschwinden mit ihren Knöpfen. */
export function removeItem(layout, ref) {
  const next = structuredClone(layout);
  const found = find(next, ref);
  if (!found) return next;
  const list = found.folder ? found.folder.buttons : next.items;
  list.splice(list.indexOf(found.item), 1);
  return next;
}

/** Ordner löschen, Knöpfe lose behalten, genau dort, wo man sie im Ordner sah. */
export function dissolveFolder(layout, id) {
  const next = structuredClone(layout);
  const folder = findFolder(next, id);
  if (!folder) return next;
  const loose = folder.buttons.map((b) => {
    const item = { ...buttonItem(b, null), ...boxOf(b) };
    return isPlaced(next) ? { ...item, x: folder.x + FOLDER.left + b.x, y: folder.y + FOLDER.top + b.y } : item;
  });
  next.items.splice(next.items.indexOf(folder), 1, ...loose);
  return next;
}

/** Meldung, wenn das Layout eine Grenze überschreitet (der Server lehnte es ab, oder etwas läge rechts außerhalb), sonst null. */
export function limitError(layout, { width, telemetry }) {
  const { items } = layout;
  const folders = items.filter((i) => i.type === 'folder');
  const { maxW, maxH } = LIMITS.folder;
  if (folders.length > LIMITS.folders) return `Höchstens ${LIMITS.folders} Ordner möglich.`;
  if (folders.some((f) => f.buttons.length > LIMITS.perFolder)) return `Höchstens ${LIMITS.perFolder} Knöpfe je Ordner möglich.`;
  if (items.filter((i) => i.type === 'button').length > LIMITS.loose) return `Höchstens ${LIMITS.loose} Knöpfe ohne Ordner möglich.`;
  if (items.filter((i) => i.type === 'gauge').length > LIMITS.gauges) return `Höchstens ${LIMITS.gauges} Anzeigen möglich.`;
  if (!isPlaced(layout)) return null;
  if (folders.some((f) => f.w > maxW || f.h > maxH)) return `Ein Ordner darf höchstens ${maxW} px breit und hoch sein.`;
  if (bounds(items).h > LIMITS.area) return `Unten ist kein Platz mehr (höchstens ${LIMITS.area} px).`;
  if (bounds(visibleItems(layout, telemetry)).w > Math.min(width, LIMITS.area)) return 'Rechts ist dafür kein Platz.';
  return null;
}

const byKey = (a, b) => (a < b ? -1 : 1);
/** Reihenfolge der Felder egal, leere zählen nicht. Ohne Symbol zeigt ein Knopf 'key', der Dialog trägt es ein. */
const fieldsOf = (item) => Object.entries({ icon: 'key', ...item }).filter(([, v]) => v !== undefined).sort(([a], [b]) => byKey(a, b));

/** Gleicher Inhalt? Mit Plätzen zählt die Reihenfolge der Elemente nicht, dann sieht man sie auch nicht. */
export function sameLayout(a, b) {
  const content = (layout) => {
    const list = (items) => {
      const ordered = isPlaced(layout) ? [...items].sort((p, q) => byKey(keyOf(p), keyOf(q))) : items;
      return ordered.map((i) => fieldsOf(i.buttons ? { ...i, buttons: list(i.buttons) } : i));
    };
    return JSON.stringify(list(layout.items));
  };
  return content(a) === content(b);
}

/** Slug aus dem Namen; bei Belegung (Knopf- und Ordner-IDs) -2, -3 ... */
export function uniqueId(layout, label, fallback) {
  const base = umlauts(label).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '') || fallback;
  const used = new Set(layout.items.filter((i) => i.type !== 'panel').flatMap((i) => [i.id, ...(i.buttons ?? []).map((b) => b.id)]));
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  return id;
}

/** Erste zwei Buchstaben/Ziffern in Großbuchstaben, sonst 'OR'. */
export function folderCode(label) {
  const chars = umlauts(label).replace(/[^a-z0-9]/g, '').slice(0, 2).toUpperCase();
  return chars || 'OR';
}
