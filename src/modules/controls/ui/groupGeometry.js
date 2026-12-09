// Gruppenrahmen der Controls-Seite: Modell und Belegungsregeln. Reine Rechenfunktionen ohne DOM.
// Dieselbe Datei prüft in der Oberfläche (canvasLayout.js) und auf dem Server (canvas.ts über groupGeometry.d.ts):
// eine Quelle der Wahrheit, Server und Client können nicht auseinanderlaufen.
//
// Modell: Gestaltungselement in decor mit ID "#g-" und 8 Zeichen a-z/0-9:
//   "#g-ab12cd34": { x, y, w, h, text, style }
// - text: Titel (Pflicht, höchstens GROUP_TEXT_MAX Zeichen, Regeln wie bei Überschriften).
// - style: Rahmenstil aus GROUP_STYLES. Eine Farbe gibt es nicht.
// - Titelleiste: die oberen GROUP_TITLE_H Zeilen; Körper: der Rest darunter.
//
// Mitgliedschaft wird nicht gespeichert, sondern aus der Lage abgeleitet: Mitglied einer Gruppe ist jedes andere
// Element (Button, Panel, Überschrift, Trennlinie), dessen Rechteck ganz im Körper liegt. Die Regeln unten machen das
// eindeutig (Rahmen schneiden sich nie, ein Element liegt ganz in einem Körper oder ganz außerhalb des Rahmens).
//
// Belegungsregeln (paarweise, symmetrisch, siehe pairConflict):
//   I1 zwei Nicht-Gruppen-Elemente teilen keine belegte Zelle (Masken eigener Formen zählen, occupiedOverlap);
//   I2 ein Nicht-Gruppen-Element liegt ganz im Körper einer Gruppe oder schneidet ihr Rechteck nicht (Titelleiste und
//      Überstehen sind damit ausgeschlossen; eigene Formen zählen hier mit ihrem Rechteck, nicht mit der Maske);
//   I3 zwei Gruppen schneiden sich nicht (Berühren ist erlaubt, keine Verschachtelung).
// Solid-Modus (automatische Platzierung): Gruppen belegen ihr ganzes Rechteck; so legt die Automatik nie etwas in
// eine fremde Gruppe.
import { occupiedOverlap } from './shapeGeometry.js';

/** Höhe der Titelleiste in Zellen (4 × 12 px = 48 px: Tippziel am Handy mindestens 44 px). */
export const GROUP_TITLE_H = 4;
/**
 * Größe eines Gruppenrahmens in Zellen (12 px): mindestens 144 × 120 px (Griff, Werkzeuge, Rand; Titelleiste plus
 * kleinster Button), höchstens 1920 × 2400 px.
 */
export const GROUP_LIMITS = { minW: 12, minH: 10, maxW: 160, maxH: 200 };
/** Höchstzahl Gruppenrahmen je Anordnung (getrennt von Überschriften und Trennlinien gezählt). */
export const MAX_GROUPS = 20;
/** Höchstlänge des Titels (Zeichen). */
export const GROUP_TEXT_MAX = 40;
/** Rahmenstile: durchgezogen, gestrichelt, Warnstreifen. */
export const GROUP_STYLES = ['solid', 'dashed', 'hazard'];
/** ID eines Gruppenrahmens. */
const GROUP_ID_RE = /^#g-[a-z0-9]{8}$/;

/** Ist id die ID eines Gruppenrahmens? */
export const isGroupId = (id) => typeof id === 'string' && GROUP_ID_RE.test(id);
/** Gültiger Rahmenstil? */
export const isGroupStyle = (v) => typeof v === 'string' && GROUP_STYLES.includes(v);

/** Schneiden sich zwei Rechtecke (gemeinsame Fläche; Berühren zählt nicht)? */
export const rectsIntersect = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** Liegt inner ganz in outer? */
export const rectInside = (inner, outer) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
/** Titelleiste einer Gruppe. */
export const titleRect = (g) => ({ x: g.x, y: g.y, w: g.w, h: Math.min(GROUP_TITLE_H, g.h) });
/** Körper einer Gruppe (unter der Titelleiste). */
export const bodyRect = (g) => ({ x: g.x, y: g.y + GROUP_TITLE_H, w: g.w, h: Math.max(0, g.h - GROUP_TITLE_H) });

/**
 * Regelmodus: Verletzen a und b eine der Regeln I1, I2, I3? a, b: { rect, mask, group } (mask: Belegung eines
 * Nicht-Gruppen-Elements oder null = ganzes Rechteck; bei Gruppen ignoriert).
 */
export function pairConflict(a, b) {
  if (a.group && b.group) return rectsIntersect(a.rect, b.rect);
  if (a.group) return rectsIntersect(a.rect, b.rect) && !rectInside(b.rect, bodyRect(a.rect));
  if (b.group) return rectsIntersect(a.rect, b.rect) && !rectInside(a.rect, bodyRect(b.rect));
  return occupiedOverlap(a.rect, a.mask, b.rect, b.mask);
}

/** Solid-Modus: Gruppen belegen ihr ganzes Rechteck, sonst wie pairConflict. */
export function solidConflict(a, b) {
  if (a.group || b.group) return rectsIntersect(a.rect, b.rect);
  return occupiedOverlap(a.rect, a.mask, b.rect, b.mask);
}

/** Einträge eines Layouts (Map id -> Rechteck oder Objekt id -> Rechteck). */
const entriesOf = (layout) => (layout instanceof Map ? [...layout] : Object.entries(layout));

/**
 * Mitglieder der Gruppe gid: alle anderen Nicht-Gruppen-Elemente, deren Rechteck ganz im Körper liegt (in der
 * Reihenfolge des Layouts). layout: Map oder Objekt id -> { x, y, w, h }.
 */
export function membersOf(layout, gid) {
  const all = entriesOf(layout);
  const g = all.find(([id]) => id === gid)?.[1];
  if (!g) return [];
  const body = bodyRect(g);
  return all.filter(([id, r]) => !isGroupId(id) && rectInside(r, body)).map(([id]) => id);
}

/**
 * Gruppe, in deren Körper das Element id liegt, oder null. Bei einer gültigen Anordnung gibt es höchstens eine; sonst
 * (z. B. Zwischenstand beim Rechnen) die erste in Lesereihenfolge (oben, links, ID).
 */
export function groupOf(layout, id) {
  const all = entriesOf(layout);
  if (isGroupId(id)) return null;
  const r = all.find(([k]) => k === id)?.[1];
  if (!r) return null;
  let best = null;
  for (const [gid, g] of all) {
    if (!isGroupId(gid) || !rectInside(r, bodyRect(g))) continue;
    if (!best || g.y < best[1].y || (g.y === best[1].y && (g.x < best[1].x || (g.x === best[1].x && gid < best[0])))) best = [gid, g];
  }
  return best ? best[0] : null;
}

/**
 * Mitgliedschaft aller Elemente: Map gid -> [ids] (jede Gruppe, auch leer) und Map id -> gid (nur Mitglieder). Jedes
 * Element gehört höchstens einer Gruppe (siehe groupOf).
 */
export function membership(layout) {
  const all = entriesOf(layout);
  const groups = all
    .filter(([id]) => isGroupId(id))
    .sort(([a, p], [b, q]) => p.y - q.y || p.x - q.x || (a < b ? -1 : a > b ? 1 : 0));
  const members = new Map(groups.map(([gid]) => [gid, []]));
  const owner = new Map();
  for (const [id, r] of all) {
    if (isGroupId(id)) continue;
    const g = groups.find(([, p]) => rectInside(r, bodyRect(p)));
    if (!g) continue;
    members.get(g[0]).push(id);
    owner.set(id, g[0]);
  }
  return { members, owner };
}
