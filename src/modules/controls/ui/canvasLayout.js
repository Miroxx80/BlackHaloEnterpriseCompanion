// Freie Anordnung der Controls-Seite: reine Rechenfunktionen ohne DOM (in Node testbar).
// Ein Layout ist eine Map id -> { x, y, w, h } in Rasterzellen (0-basiert, Zelle = CELL = 12 Pixel im Quadrat, ab
// Layout-Version 2; bis 0.3.9 waren es 24 px, siehe migrateV1 in canvas.ts). Grenzen werden in Pixeln gedacht und
// dokumentiert (z. B. Button mindestens 96 × 72 px), im Code stehen sie als Zellen.
// Elemente: [{ id, kind }] mit kind 'button' | 'log' | 'telemetry' | 'ship'. IDs: buttonKey(Button-ID) bzw. PANEL_IDS.
// Gestaltungselemente (kind 'heading' | 'line' | 'group') gibt es nur in der Anordnung, IDs "#h-...", "#l-..." bzw. "#g-...".
// Die Grenzen müssen zu src/modules/controls/canvas.ts passen (der Server prüft genauso).
//
// Belegung (occ): Zwei Elemente dürfen keine Rasterzelle teilen. Ohne occ belegt jedes Element sein ganzes Rechteck.
// occ(id, w, h) liefert für ein Element die Maske seiner belegten Zellen (Uint8Array w*h, siehe
// shapeMask in shapeGeometry.js) oder null (ganzes Rechteck); so passt ein anderes Element in die Aussparung eines
// Buttons mit eigener Form. Alle Funktionen, die Plätze prüfen oder suchen, nehmen occ als letzten Parameter.
//
// Gruppenrahmen ("#g-...", kind 'group', experimentell): Rahmen mit Titelleiste im Hintergrund; Mitglied ist, was ganz
// im Körper unter der Titelleiste liegt (abgeleitet, nicht gespeichert). Regeln, Mitgliedschaft: groupGeometry.js (rechnet
// genauso im Server). Prüfen (canPlace, collisions) gilt im Regelmodus; jede automatische Platzierung (findFree,
// placeNewButtons, fehlende Elemente, Ausweichen) im Solid-Modus: Rahmen belegen ihr ganzes Rechteck, die Automatik legt
// so nie etwas in einen fremden Rahmen. Algorithmen, die Elemente verschieben, behandeln Rahmen und Inhalt als Block.
// Ohne Gruppenrahmen gelten nur die Zellregeln oben.
import { growMask, occupiedOverlap } from './shapeGeometry.js';
import {
  GROUP_LIMITS, GROUP_TEXT_MAX, GROUP_TITLE_H, MAX_GROUPS, bodyRect, isGroupId, isGroupStyle, membership, pairConflict, rectsIntersect, solidConflict, titleRect,
} from './groupGeometry.js';

export { GROUP_STYLES, GROUP_TEXT_MAX, MAX_GROUPS, groupOf, isGroupId, membersOf } from './groupGeometry.js';

/** IDs der festen Elemente; beginnen mit "@", damit keine Button-ID mit ihnen zusammenfällt (wie im Server). */
export const PANEL_IDS = { log: '@log', telemetry: '@telemetry', ship: '@ship' };
/** Schlüssel eines Buttons in der Anordnung: seine ID, mit zusätzlichem "@" falls sie mit "@" oder "#" beginnt. */
export const buttonKey = (id) => (id.startsWith('@') || id.startsWith('#') ? `@${id}` : id);

/** Kantenlänge einer Zelle in Pixeln. */
export const CELL = 12;
/** Version der gespeicherten Anordnung (wie LAYOUT_VERSION in canvas.ts): 2 = Zellen zu 12 px. */
export const LAYOUT_VERSION = 2;
/** Größte Ausdehnung in Zellen (x + w und y + h): 800 Zellen = 9600 px. */
export const CANVAS_MAX = 800;
/**
 * Kleinste und größte Größe je Elementart in Zellen (wie SIZE_LIMITS in canvas.ts). Panels: Rückmeldung, Telemetrie,
 * Schiff. In px: Button 96 × 72 bis 1920 × 1440, Panel 192 × 144 bis 1920 × 1440, Überschrift 72 × 24 bis 1920 × 96.
 */
const LIMITS = {
  button: { minW: 8, minH: 6, maxW: 160, maxH: 120 },
  panel: { minW: 16, minH: 12, maxW: 160, maxH: 120 },
  heading: { minW: 6, minH: 2, maxW: 160, maxH: 8 },
  // Trennlinie: genau LINE_THICK Zellen (24 px) dick, mindestens LINE_MIN (48 px) lang, waagerecht oder senkrecht je
  // nach Größe (siehe clampSize)
  line: { minW: 2, minH: 2, maxW: 160, maxH: 120 },
  group: GROUP_LIMITS,
};
/** Dicke einer Trennlinie in Zellen (24 px) und ihre Mindestlänge (48 px). */
export const LINE_THICK = 2;
const LINE_MIN = 4;
/** Höchstzahl Überschriften und Trennlinien (Gruppenrahmen zählen getrennt, MAX_GROUPS), Textlängen (wie im Server). */
export const MAX_DECOR = 100;
export const DECOR_TEXT_MAX = 60;
export const NAME_MAX = 40;
/** Standardgröße neuer Gestaltungselemente (Überschrift 288 × 48 px, Linie 288 × 24 px, Rahmen 384 × 192 px). */
const DECOR_SIZE = { heading: { w: 24, h: 4 }, line: { w: 24, h: 2 }, group: { w: 32, h: 16 } };
/** Standardgröße eines Buttons (192 × 144 px). */
const TILE = { w: 16, h: 12 };
/** Breite der Rückmeldung, wenn sie rechts neben den Buttons steht (312 px). */
const LOG_W = 26;
/** Abstand zwischen Elementen der automatischen Anordnung (24 px). */
export const GAP = 2;
/**
 * Höchstzahl geprüfter Lagen je Vorgang der Platzsuche (findFree, mehrere Aufrufe teilen sich ein Budget, siehe
 * newBudget). Erschöpft heißt „kein Platz“ (wie eine volle Fläche). Deterministisch (kein Zeitlimit), damit Server und
 * Oberfläche gleich entscheiden; schützt den Server vor sekundenlangen Suchen auf einer vollen Fläche (Tastendrücke
 * laufen über denselben Prozess). Gemessen: siehe ENTWICKLUNG.md (Platzsuche).
 */
export const SEARCH_BUDGET = 200_000;
/** Neues Prüfbudget für einen Vorgang (ein Objekt, das alle Suchen des Vorgangs gemeinsam aufbrauchen). */
export const newBudget = (left = SEARCH_BUDGET) => ({ left });

const limitsOf = (kind) => LIMITS[kind] ?? LIMITS.panel;

/** Art eines Gestaltungselements aus seiner ID ('heading' | 'line' | 'group') oder null. */
export function decorKind(id) {
  const m = /^#([hlg])-[a-z0-9]{8}$/.exec(id);
  return m ? (m[1] === 'h' ? 'heading' : m[1] === 'l' ? 'line' : 'group') : null;
}

/** Neue ID für ein Gestaltungselement: "#h-", "#l-" bzw. "#g-" und 8 zufällige Zeichen a-z/0-9. */
export function newDecorId(kind, c = globalThis.crypto) {
  const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const b = c.getRandomValues(new Uint8Array(8));
  return `#${kind === 'heading' ? 'h' : kind === 'group' ? 'g' : 'l'}-${[...b].map((v) => abc[v % abc.length]).join('')}`;
}

/**
 * Nicht erlaubt (wie im Server): Steuerzeichen, Zeilenumbrüche, unsichtbare Zeichen (Nullbreite, Wortverbinder,
 * BOM), wie Leerraum aussehende Zeichen (Hangul-Füllzeichen, leeres Braille), Tag-Zeichen, Schreibrichtungs-Zeichen
 * (auch U+200E/U+200F/U+061C) und einzelne Surrogate. Ein Verbinder (ZWJ) zwischen zwei Emoji ist erlaubt.
 */
const BAD_CHARS = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u115f\u1160\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\ufff9-\ufffb\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]|\p{Cs}/u;
const EMOJI_ZWJ = /(\p{Extended_Pictographic}(?:\ufe0f|\p{Emoji_Modifier})?)\u200d(?=\p{Extended_Pictographic})/gu;
const hasBadChars = (v) => BAD_CHARS.test(v.replace(EMOJI_ZWJ, '$1'));
/** Mindestens ein sichtbares Zeichen (Buchstabe, Ziffer, Satz- oder Sonderzeichen). */
const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u;
/** Mehr als drei Akzente hintereinander auf einem Zeichen: Text würde über seine Zeile hinaus wachsen. */
const MARK_PILE = /\p{M}{4,}/u;
/** Kurzer Text (Überschrift, Gerätename): getrimmt, ohne Steuerzeichen; Fehlermeldung als { error }. */
export function cleanText(v, max) {
  if (typeof v !== 'string') return { error: 'Bitte einen Text eingeben.' };
  const pasted = v.replace(/[\r\n\t]+/g, ' ');
  if (hasBadChars(pasted)) return { error: 'Steuerzeichen und unsichtbare Zeichen sind nicht erlaubt.' };
  const t = pasted.trim(); // wie im Server erst nach der Prüfung (trim entfernt auch ein BOM am Anfang)
  if (!t) return { error: 'Bitte einen Text eingeben.' };
  if (!VISIBLE.test(t)) return { error: 'Bitte mindestens ein sichtbares Zeichen eingeben.' };
  if (MARK_PILE.test(t)) return { error: 'Zu viele Akzente auf einem Zeichen.' };
  if ([...t].length > max) return { error: `Höchstens ${max} Zeichen.` };
  return t;
}

/** Pixel in ganze Zellen (auf die nächste Zelle gerundet). */
export function snap(px) {
  const n = Math.round(px / CELL);
  return n === 0 ? 0 : n; // kein -0
}

/**
 * Einrasten mit Hysterese (Finger, Stift): Die Zelle wechselt von prev erst, wenn der Weg px mehr als eine halbe Zelle
 * plus slop Pixel von prev · CELL entfernt ist. Zittern um eine Grenze lässt die Lage so stehen.
 */
export function snapSticky(px, prev, slop) {
  if (Math.abs(px - prev * CELL) <= CELL / 2 + slop) return prev;
  return snap(px);
}

/** Schneiden sich zwei Rechtecke (gemeinsame Fläche)? Dieselbe Funktion wie rectsIntersect in groupGeometry.js. */
export const overlaps = rectsIntersect;

/** Maske eines Elements nach occ (null: ganzes Rechteck, auch ohne occ, ohne ID und bei Gruppenrahmen). */
const maskOf = (occ, id, r) => (occ && id != null && !isGroupId(id) ? occ(id, r.w, r.h) : null);

/** Innerhalb der Fläche: nicht links/oberhalb, nicht über CANVAS_MAX hinaus. */
const inCanvas = (r) => r.x >= 0 && r.y >= 0 && r.x + r.w <= CANVAS_MAX && r.y + r.h <= CANVAS_MAX;

/**
 * IDs, die mit rect nicht zusammenpassen (ohne exceptId): gemeinsame belegte Zelle, bei Gruppenrahmen die Regeln aus
 * groupGeometry.js (pairConflict). self: ID, deren Belegung und Art für rect gilt (Standard exceptId; ohne: ganzes
 * Rechteck, kein Rahmen); gap: rect samt Belegung um so viele Zellen vergrößert (Abstand, dieselben Regeln); occ: siehe
 * oben; groupsSolid: Rahmen belegen ihr ganzes Rechteck (automatische Platzierung).
 */
export function collisions(layout, rect, exceptId, opts = {}) {
  return collider(layout, rect.w, rect.h, exceptId, opts)(rect.x, rect.y);
}

/**
 * collisions für viele Lagen eines w × h-Rechtecks (Platzsuche): Masken und Arten der anderen Elemente werden einmal
 * bestimmt, nicht je Lage. Gibt (x, y) => IDs zurück, Ergebnis wie collisions(layout, { x, y, w, h }, exceptId, opts).
 */
function collider(layout, w, h, exceptId, { occ = null, self = exceptId, gap = 0, groupsSolid = false } = {}) {
  const mask = growMask(maskOf(occ, self, { w, h }), w, h, gap);
  const selfGroup = isGroupId(self);
  const test = groupsSolid ? solidConflict : pairConflict;
  const others = [];
  for (const [id, p] of layout) if (id !== exceptId) others.push({ id, p, group: isGroupId(id), m: maskOf(occ, id, p) });
  // Jede Regel verlangt, dass sich die Rechtecke schneiden: je Zeile nur die Elemente, die ihre Höhe schneiden
  let bandY = null;
  let band = others;
  return (x, y) => {
    const cand = { x: x - gap, y: y - gap, w: w + 2 * gap, h: h + 2 * gap };
    if (y !== bandY) {
      bandY = y;
      band = others.filter(({ p }) => p.y < cand.y + cand.h && cand.y < p.y + p.h);
    }
    const out = [];
    for (const { id, p, group, m } of band) {
      const hit = group || selfGroup
        ? test({ rect: p, mask: null, group }, { rect: cand, mask, group: selfGroup })
        : occupiedOverlap(p, m, cand, mask);
      if (hit) out.push(id);
    }
    return out;
  };
}

/** true, wenn rect für id an dieser Stelle erlaubt ist (in der Fläche, keine Überlappung, Regeln der Gruppenrahmen). */
export function canPlace(layout, id, rect, occ = null) {
  return inCanvas(rect) && collisions(layout, rect, id, { occ }).length === 0;
}

/** Senkrechte Trennlinie (schmal und höher als breit)? */
export const isVerticalLine = (r) => r.w === LINE_THICK && r.h > LINE_THICK;

/**
 * Größe auf die Grenzen der Elementart begrenzen. Trennlinie: die längere Seite bestimmt die Richtung,
 * die andere ist genau LINE_THICK Zellen (mindestens LINE_MIN Zellen lang).
 */
export function clampSize(kind, w, h) {
  const l = limitsOf(kind);
  const cw = (v) => Math.min(l.maxW, Math.max(l.minW, v));
  const ch = (v) => Math.min(l.maxH, Math.max(l.minH, v));
  if (kind === 'line') return w >= h ? { w: Math.max(LINE_MIN, cw(w)), h: LINE_THICK } : { w: LINE_THICK, h: Math.max(LINE_MIN, ch(h)) };
  return { w: cw(w), h: ch(h) };
}

/** Gültiger Eintrag für diese Elementart (ganze Zahlen, Größe in den Grenzen, in der Fläche)? */
function isValidRect(r, kind) {
  if (!r || typeof r !== 'object' || ![r.x, r.y, r.w, r.h].every(Number.isInteger)) return false;
  const l = limitsOf(kind);
  if (kind === 'line' && (Math.min(r.w, r.h) !== LINE_THICK || Math.max(r.w, r.h) < LINE_MIN)) return false;
  return r.w >= l.minW && r.h >= l.minH && r.w <= l.maxW && r.h <= l.maxH && inCanvas(r);
}

/** Verschieben um dx/dy Pixel (eingerastet). Prüft nichts, siehe canPlace. */
export function moveRect(orig, dx, dy) {
  return { x: orig.x + snap(dx), y: orig.y + snap(dy), w: orig.w, h: orig.h };
}

/**
 * Größe um dw/dh Zellen ändern, auf die Grenzen der Art begrenzt. Eine Trennlinie behält dabei ihre Richtung
 * (nur die Länge ändert sich); umdrehen geht mit rotateLine.
 */
export function resizeBy(orig, kind, dw, dh) {
  if (kind === 'line') {
    const l = LIMITS.line;
    return isVerticalLine(orig)
      ? { x: orig.x, y: orig.y, w: LINE_THICK, h: Math.min(l.maxH, Math.max(LINE_MIN, orig.h + dh)) }
      : { x: orig.x, y: orig.y, w: Math.min(l.maxW, Math.max(LINE_MIN, orig.w + dw)), h: LINE_THICK };
  }
  return { x: orig.x, y: orig.y, ...clampSize(kind, orig.w + dw, orig.h + dh) };
}

/**
 * Pfeiltaste beim Anordnen: Lage (resize: Größe) von id einen Schritt in Richtung dx/dy. Ist der Schritt nur wegen der
 * Rahmenregel ungültig (Element halb in einem Rahmen bzw. auf der Titelleiste), geht es in derselben Richtung weiter bis
 * zur ersten gültigen Lage: ganz hinein unter die Titelleiste oder ganz hinaus. Ein wachsender Rahmen wächst weiter, bis
 * angeschnittene Elemente ganz im Körper liegen. Nie über ein gewöhnliches Element oder einen anderen Rahmen hinweg.
 * Gibt das Rechteck oder null zurück. Rahmen verschieben: canMoveGroup (hier nicht).
 */
export function keyStep(layout, id, kind, dx, dy, resize = false, occ = null) {
  const p = layout.get(id);
  if (!p) return null;
  const group = isGroupId(id);
  const grows = resize && group && (dx > 0 || dy > 0);
  let prev = p;
  for (let i = 1; ; i++) {
    const next = resize ? resizeBy(p, kind, dx * i, dy * i) : { x: p.x + dx * i, y: p.y + dy * i, w: p.w, h: p.h };
    if (next.x === prev.x && next.y === prev.y && next.w === prev.w && next.h === prev.h) return null; // Größengrenze
    if (!inCanvas(next)) return null;
    const hit = collisions(layout, next, id, { occ });
    if (!hit.length) return next;
    const acrossFrame = resize ? grows && !hit.some(isGroupId) : !group && hit.some(isGroupId);
    if (!acrossFrame) return null;
    prev = next;
  }
}

/** Größe ändern an Kante 'e' (rechts), 's' (unten) oder 'se' (Ecke); auf die Grenzen der Art begrenzt. */
export function resizeRect(orig, kind, edge, dx, dy) {
  return resizeBy(orig, kind, edge.includes('e') ? snap(dx) : 0, edge.includes('s') ? snap(dy) : 0);
}

/** Trennlinie drehen (waagerecht <-> senkrecht) um ihre linke obere Ecke. Prüft nichts, siehe canPlace. */
export function rotateLine(r) {
  return { x: r.x, y: r.y, w: Math.min(LIMITS.line.maxW, r.h), h: Math.min(LIMITS.line.maxH, r.w) };
}

/** Benötigte Fläche in Zellen (rechte und untere Kante des äußersten Elements). */
export function extent(layout) {
  let w = 0;
  let h = 0;
  for (const p of layout.values()) {
    w = Math.max(w, p.x + p.w);
    h = Math.max(h, p.y + p.h);
  }
  return { w, h };
}

/** Kleinstes Vielfaches von step, das mindestens v ist. */
const ceilTo = (v, step) => Math.ceil(v / step) * step;

/**
 * Erster freier Platz für ein w×h-Rechteck, zeilenweise von oben links (ab Zeile fromY), innerhalb von cols
 * Spalten (ist das Rechteck breiter als cols, dann ganz links). gap: so viele Zellen Abstand zu anderen
 * Elementen. id: Element, das dorthin soll (seine Belegung nach occ; ohne: ganzes Rechteck). null, wenn die
 * Fläche voll ist oder das Prüfbudget aufgebraucht. Optionen: groupsSolid (Standard: an, automatische Platzierung legt
 * nie etwas in einen Rahmen), x0/y0/maxY: kleinerer Suchbereich (Spalten x0 bis cols - w, Zeilen y0 bis maxY - h, z. B.
 * Körper eines Rahmens), budget: gemeinsames Prüfbudget des Vorgangs (newBudget; ohne: eigenes mit SEARCH_BUDGET).
 * Suchraster: erst nur gerade x und y (24-px-Raster: automatisch platzierte Elemente landen dort, wo sie in Layout-Version 1
 * lagen), danach, wenn dort nichts frei ist, jede Zelle (feine Lücken). Zeilen werden höchstens bis unter das
 * unterste Element (plus Abstand) geprüft: Ab dort ist jede Lage frei, das ändert kein Ergebnis.
 */
export function findFree(layout, w, h, cols, fromY = 0, gap = 0, occ = null, id = null, { groupsSolid = true, x0 = 0, y0 = 0, maxY = CANVAS_MAX, budget = newBudget() } = {}) {
  const lastX = Math.max(x0, Math.min(cols, CANVAS_MAX) - w);
  const own = maskOf(occ, id, { w, h });
  // Überspringen ist nur sicher, wo jede Lage bis hinter das störende Element ebenfalls stört: nicht bei Masken und im
  // Regelmodus nicht bei Rahmen (weiter rechts kann ein Element ganz im Körper liegen)
  const skip = !own && (groupsSolid || !isGroupId(id));
  const lastRow = Math.min(maxY, CANVAS_MAX) - h;
  const start = Math.max(y0, fromY);
  // Unterkante aller Elemente plus Abstand: Eine Lage ab dieser Zeile schneidet nichts mehr
  let below = 0;
  for (const p of layout.values()) below = Math.max(below, p.y + p.h + gap);
  const hits = collider(layout, w, h, id ?? undefined, { occ, self: id, gap, groupsSolid });
  for (const step of [2, 1]) {
    const lastY = Math.min(lastRow, Math.max(ceilTo(start, step), ceilTo(below, step)));
    for (let y = ceilTo(start, step); y <= lastY; y += step) {
      for (let x = ceilTo(x0, step); x <= lastX; x += step) {
        // Gerade Lagen hat der erste Durchgang schon geprüft
        if (step === 1 && x % 2 === 0 && y % 2 === 0) continue;
        if (budget.left <= 0) return null;
        budget.left--;
        const hit = hits(x, y);
        if (hit.length === 0) return { x, y, w, h };
        // Hinter das störende Element springen (spart Prüfungen); nur über Rechtecke, eine Aussparung könnte frei sein
        if (!skip) continue;
        const rects = hit.filter((o) => !maskOf(occ, o, layout.get(o)) && (groupsSolid || !isGroupId(o)));
        if (rects.length) x = Math.max(x, ceilTo(Math.max(...rects.map((o) => layout.get(o).x + layout.get(o).w + gap)), step) - step);
      }
    }
  }
  return null;
}

/**
 * Freier Platz für n gleich große Buttons (tile) als geschlossener Block: Reihen von links nach rechts mit GAP
 * Abstand wie in autoLayout, statt jeden Button einzeln in eine Lücke zu setzen (das ergab versetzte, treppenartige
 * Reihen, z. B. nach „Vorlage laden → Ersetzen“). Gewählt wird der Block, der am weitesten oben endet, bei gleichem
 * Ende der breiteste. gap: Abstand zu anderen Elementen. Gibt die Rechtecke in Reihenfolge zurück oder null.
 */
export function findFreeBlock(layout, n, tile, cols, fromY = 0, gap = 0, occ = null, budget = newBudget()) {
  if (n < 1) return [];
  const width = Math.min(Math.max(cols, tile.w), CANVAS_MAX);
  const maxPer = Math.max(1, Math.min(n, Math.floor((width + GAP) / (tile.w + GAP))));
  let best = null;
  for (let per = maxPer; per >= 1; per--) {
    const rows = Math.ceil(n / per);
    const spot = findFree(layout, per * (tile.w + GAP) - GAP, rows * (tile.h + GAP) - GAP, width, fromY, gap, occ, null, { budget });
    if (spot && (!best || spot.y + spot.h < best.spot.y + best.spot.h)) best = { spot, per };
  }
  if (!best) return null;
  const { spot, per } = best;
  return Array.from({ length: n }, (_, i) => ({
    x: spot.x + (i % per) * (tile.w + GAP),
    y: spot.y + Math.floor(i / per) * (tile.h + GAP),
    w: tile.w,
    h: tile.h,
  }));
}

/**
 * Plätze für fehlende Buttons (missing), wie man sie erwartet: Sind alle Buttons neu (z. B. „Vorlage laden →
 * Ersetzen“), wo autoLayout sie hinlegen würde, sofern dort mit gap Abstand nichts liegt; sonst als geschlossener Block
 * (findFreeBlock). Gibt die Rechtecke in Reihenfolge von missing zurück oder null (dann einzeln platzieren). budget:
 * Prüfbudget des Vorgangs (siehe findFree).
 */
export function placeNewButtons(layout, elements, missing, cols, fromY = 0, gap = 0, occ = null, budget = newBudget()) {
  if (missing.length < 2) return null;
  if (missing.length === elements.filter((e) => e.kind === 'button').length) {
    const auto = autoLayout(elements, cols, occ);
    const rects = missing.map((e) => auto.get(e.id));
    if (rects.every((r) => r && inCanvas(r) && collisions(layout, r, undefined, { occ, gap, groupsSolid: true }).length === 0)) return rects;
  }
  const tile = defaultSize('button', cols);
  return findFreeBlock(layout, missing.length, tile, cols, fromY, gap, occ, budget) ?? findFreeBlock(layout, missing.length, tile, cols, 0, gap, occ, budget);
}

/**
 * Buttongröße der automatischen Anordnung: TILE, auf schmalen Flächen (Handy) so, dass zwei nebeneinander passen; die
 * Breite auf ganze 24 px abgerundet (gleiche Größen wie in Layout-Version 1).
 */
export function tileFor(cols) {
  if (cols >= 2 * TILE.w + GAP) return { ...TILE };
  return { w: Math.max(LIMITS.button.minW, 2 * Math.floor((cols - GAP) / 4)), h: 10 };
}

/** Standardgröße eines Elements für die automatische Platzierung (cols: verfügbare Breite in Zellen). */
export function defaultSize(kind, cols) {
  const wide = Math.max(LIMITS.panel.minW, Math.min(cols, 96));
  if (kind === 'button') return tileFor(cols);
  if (kind === 'heading' || kind === 'line' || kind === 'group') return clampSize(kind, Math.min(cols, DECOR_SIZE[kind].w), DECOR_SIZE[kind].h);
  if (kind === 'log') return clampSize('log', LOG_W, 32);
  if (kind === 'telemetry') return clampSize(kind, wide, wide >= 80 ? 28 : 40);
  return clampSize(kind, wide, 32); // ship
}

/** Instrumente und Schiff nebeneinander, wenn jedes mindestens so viele Zellen (480 px) breit wird. */
const SIDE_BY_SIDE_W = 40;

/**
 * Automatische Anordnung für eine Fläche mit cols Spalten: oben links die Buttons in Reihen (TILE, GAP
 * Abstand; am Handy zwei je Reihe), damit sie ohne Scrollen sichtbar sind; darunter Instrumente und Schiff (nebeneinander, wenn
 * Platz ist, sonst untereinander); die Rückmeldung rechts daneben über die ganze Höhe (bei zu wenig
 * Breite ganz unten).
 */
export function autoLayout(elements, cols, occ = null) {
  cols = Math.max(TILE.w, Math.min(CANVAS_MAX, Math.floor(cols) || 0));
  const layout = new Map();
  const buttons = elements.filter((e) => e.kind === 'button');
  const idOf = (kind) => elements.find((e) => e.kind === kind)?.id;
  const logId = idOf('log');
  const telId = idOf('telemetry');
  const shipId = idOf('ship');
  const sideLog = !!logId && cols >= 2 * (TILE.w + GAP) + LOG_W;
  const left = sideLog ? cols - LOG_W - GAP : cols;
  const panelW = Math.max(LIMITS.panel.minW, Math.min(LIMITS.panel.maxW, left));
  // Statuszeile und eine Reihe Instrumente; ist es schmal, brechen die Instrumente in mehrere Reihen um
  const telH = (w) => (w >= 80 ? 28 : 40);
  let y = 0;

  const tile = tileFor(cols);
  const perRow = Math.max(1, Math.floor((left + GAP) / (tile.w + GAP)));
  buttons.forEach((b, i) => {
    const col = i % perRow;
    const row = Math.floor(i / perRow);
    layout.set(b.id, { x: col * (tile.w + GAP), y: row * (tile.h + GAP), w: tile.w, h: tile.h });
  });
  if (buttons.length) y += Math.ceil(buttons.length / perRow) * (tile.h + GAP);

  if (telId && shipId && left - GAP >= 2 * SIDE_BY_SIDE_W) {
    const tw = Math.min(LIMITS.panel.maxW, 2 * Math.ceil((left - GAP) / 4)); // auf 24 px (wie in Layout-Version 1)
    const sw = Math.min(LIMITS.panel.maxW, left - GAP - tw);
    const h = Math.max(telH(tw), 32);
    layout.set(telId, { x: 0, y, w: tw, h });
    layout.set(shipId, { x: tw + GAP, y, w: sw, h });
    y += h + GAP;
  } else {
    if (telId) {
      layout.set(telId, { x: 0, y, w: panelW, h: telH(panelW) });
      y += telH(panelW) + GAP;
    }
    if (shipId) {
      layout.set(shipId, { x: 0, y, w: panelW, h: 32 });
      y += 32 + GAP;
    }
  }
  if (logId) {
    if (sideLog) layout.set(logId, { x: left + GAP, y: 0, w: LOG_W, h: Math.max(32, Math.min(LIMITS.panel.maxH, y - GAP)) });
    else layout.set(logId, { x: 0, y, w: Math.max(LIMITS.panel.minW, Math.min(left, 64)), h: 20 });
  }
  // Was nicht in die Fläche passt (sehr viele Buttons), bekommt einen freien Platz
  const budget = newBudget();
  for (const e of elements) {
    const p = layout.get(e.id);
    if (p && inCanvas(p)) continue;
    layout.delete(e.id);
    const s = defaultSize(e.kind, cols);
    const free = findFree(layout, s.w, s.h, cols, 0, 0, occ, e.id, { budget });
    if (free) layout.set(e.id, free);
  }
  return layout;
}

/**
 * Gültige Gestaltungselemente aus decor ({ id: { x, y, w, h, text?, style? } }) in layout eintragen, sofern sie dort
 * passen: erst Überschriften und Trennlinien, Gruppenrahmen zuletzt (wie der Server; ein ungültiger Rahmen fällt weg,
 * sein Inhalt bleibt). Gibt { texts, groups } zurück (Map id -> Text der Überschriften, Map id -> { text, style }).
 */
function addDecor(layout, decor, occ) {
  const texts = new Map();
  const groups = new Map();
  const entries = Object.entries(decor ?? {});
  let count = 0;
  for (const [id, p] of entries) {
    const kind = decorKind(id);
    if (!kind || kind === 'group' || count >= MAX_DECOR || !isValidRect(p, kind)) continue;
    let text = '';
    if (kind === 'heading') {
      text = cleanText(p.text, DECOR_TEXT_MAX);
      if (typeof text !== 'string') continue;
    }
    const r = { x: p.x, y: p.y, w: p.w, h: p.h };
    if (collisions(layout, r, undefined, { occ }).length) continue;
    layout.set(id, r);
    if (kind === 'heading') texts.set(id, text);
    count++;
  }
  for (const [id, p] of entries) {
    if (decorKind(id) !== 'group' || groups.size >= MAX_GROUPS || !isValidRect(p, 'group') || !isGroupStyle(p.style)) continue;
    const text = cleanText(p.text, GROUP_TEXT_MAX);
    if (typeof text !== 'string') continue;
    const r = { x: p.x, y: p.y, w: p.w, h: p.h };
    if (collisions(layout, r, undefined, { occ, self: id }).length) continue;
    layout.set(id, r);
    groups.set(id, { text, style: p.style });
  }
  return { texts, groups };
}

/**
 * Vollständiges Layout: gespeicherte Positionen (sofern gültig und frei), Überschriften, Trennlinien und Gruppenrahmen
 * aus decor, fehlende Elemente (z. B. ein neuer Button nach einem Update) auf den ersten freien Platz (nie in einen
 * Rahmen). Ist für kein Element etwas gespeichert, gilt die automatische Anordnung (unter vorhandenen
 * Gestaltungselementen). Unbekannte IDs werden ignoriert.
 * Gibt { layout, texts, groups } zurück (texts: Map id -> Text der Überschriften; groups: Map id -> { text, style }).
 */
export function completeLayout(elements, saved, cols, decor = {}, occ = null) {
  const layout = new Map();
  for (const e of elements) {
    const p = saved?.[e.id];
    if (!isValidRect(p, e.kind)) continue;
    const r = { x: p.x, y: p.y, w: p.w, h: p.h };
    // Überlappt es (alte Datei, Form auf einem anderen Gerät geändert): weglassen, bekommt unten einen freien Platz
    if (collisions(layout, r, e.id, { occ }).length === 0) layout.set(e.id, r);
  }
  const placed = layout.size;
  const { texts, groups } = addDecor(layout, decor, occ);
  if (placed === 0) {
    // Kein Element gespeichert (neues Gerät, „Alles löschen“): automatische Anordnung als geschlossener Block, bei
    // vorhandenen Überschriften, Linien oder Rahmen so weit nach unten versetzt, dass er mit GAP Abstand frei liegt
    // (nie darüber, sonst fielen sie weg; nie in einen Rahmen). Spätestens unter allen Gestaltungselementen ist frei.
    const auto = [...autoLayout(elements, cols, occ)];
    const last = layout.size ? extent(layout).h + GAP : 0;
    for (let dy = 0; dy <= last; dy++) {
      const moved = auto.map(([id, r]) => [id, shift(r, 0, dy)]);
      const free = moved.every(([id, r]) => inCanvas(r) && (dy === last || collisions(layout, r, id, { occ, gap: GAP, groupsSolid: true }).length === 0));
      if (!free) continue;
      for (const [id, r] of moved) layout.set(id, r);
      return { layout, texts, groups };
    }
  }
  // Fehlende Buttons (z. B. nach einer Vorlage auf einem anderen Gerät) als Block, wie in autoLayout
  const budget = newBudget();
  const missing = elements.filter((e) => e.kind === 'button' && !layout.has(e.id));
  const block = placeNewButtons(layout, elements, missing, Math.max(cols, extent(layout).w), 0, 0, occ, budget);
  if (block) missing.forEach((e, i) => layout.set(e.id, block[i]));
  for (const e of elements) {
    if (layout.has(e.id)) continue;
    const s = defaultSize(e.kind, cols);
    const free = findFree(layout, s.w, s.h, Math.max(cols, extent(layout).w), 0, 0, occ, e.id, { budget });
    if (free) layout.set(e.id, free);
  }
  return { layout, texts, groups };
}

/** Rechteck um gap Zellen nach allen Seiten vergrößert (für Abstandsprüfungen). */
const grow = (r, gap) => ({ x: r.x - gap, y: r.y - gap, w: r.w + 2 * gap, h: r.h + 2 * gap });
/** Rechteck um dx/dy versetzt. */
const shift = (p, dx, dy) => ({ ...p, x: p.x + dx, y: p.y + dy });
/** Mitglieder (ids) eines Rahmens in Körper-Koordinaten (Ursprung: linke obere Ecke des Körpers). */
const toBody = (layout, g, ids) => new Map(ids.map((id) => [id, shift(layout.get(id), -g.x, -(g.y + GROUP_TITLE_H))]));

/**
 * Überlappungen auflösen: in Lesereihenfolge bleibt jedes Element, wo es ist, wenn dort frei ist; sonst rutscht
 * es unter das störende Element (so oft wie nötig), mit gap Zellen Abstand zu allem um es herum. Passt es unten
 * nicht mehr in die Fläche, bekommt es den ersten freien Platz. Gibt ein neues Layout zurück.
 * Gruppenrahmen: Es zählt nur die oberste Ebene (Rahmen als ganzes Rechteck, freie Elemente mit Maske); verschiebt sich
 * ein Rahmen, wandert sein Inhalt mit. members: Map Rahmen-ID -> Mitglieder (ohne: aus der Lage abgeleitet).
 */
export function pushDown(layout, cols = CANVAS_MAX, gap = 0, occ = null, members = null) {
  const own = members ?? membership(layout).members;
  const inGroup = new Set([...own.values()].flat());
  const out = new Map();
  const top = new Map(); // oberste Ebene von out (Rahmen decken ihren Inhalt ab)
  const moved = new Set();
  // Abstand gilt für verschobene Elemente (zu allen) und zu verschobenen; was vorher schon (auch ohne Abstand)
  // nebeneinander lag, bleibt so
  // Rahmen gegen alles: ganzes Rechteck (auch gegen die leeren Zellen einer eigenen Form, wie in den Regeln)
  const hits = (id, r) => {
    const group = isGroupId(id);
    const mask = maskOf(occ, id, r);
    const near = grow(r, gap);
    const nearMask = growMask(mask, r.w, r.h, gap);
    const mine = moved.has(id);
    return [...top]
      .filter(([o, p]) => {
        const rectOnly = group || isGroupId(o);
        const other = rectOnly ? null : maskOf(occ, o, p);
        return mine || moved.has(o) ? occupiedOverlap(p, other, near, rectOnly ? null : nearMask) : occupiedOverlap(p, other, r, rectOnly ? null : mask);
      })
      .map(([o]) => o);
  };
  for (const id of readingOrder(layout)) {
    if (inGroup.has(id)) continue;
    const orig = layout.get(id);
    const r = { ...orig };
    for (let hit = hits(id, r); hit.length; hit = hits(id, r)) {
      r.y = Math.max(...hit.map((h) => top.get(h).y + top.get(h).h)) + gap;
      moved.add(id);
    }
    if (!inCanvas(r)) {
      const free = findFree(top, r.w, r.h, cols, 0, gap, occ, id) ?? findFree(top, r.w, r.h, cols, 0, 0, occ, id);
      if (!free) continue; // Fläche voll: kann praktisch nicht vorkommen (800 × 800 Zellen) oder Prüfbudget aufgebraucht
      Object.assign(r, free);
    }
    out.set(id, r);
    top.set(id, r);
    for (const m of own.get(id) ?? []) if (layout.has(m)) out.set(m, shift(layout.get(m), r.x - orig.x, r.y - orig.y));
  }
  return out;
}

/** Unter diesem Faktor wird bei „An Breite anpassen“ neu angeordnet statt gestaucht (z. B. PC-Anordnung aufs Handy). */
const REFLOW_FACTOR = 0.6;

/** Inhalt eines Rahmens (Körper-Koordinaten) als Rahmengröße: Breite mindestens w, Höhe Titel + Inhalt (mindestens minH). */
function groupSize(inner, w, minH) {
  const ext = extent(inner);
  return { w: Math.max(w, ext.w), h: Math.max(minH, GROUP_LIMITS.minH, GROUP_TITLE_H + ext.h) };
}
/** Passt ein Rahmen dieser Größe noch in die Grenzen? Sonst wird er aufgelöst (Inhalt wird frei). */
const groupFits = (s) => s.w <= GROUP_LIMITS.maxW && s.h <= GROUP_LIMITS.maxH;

/**
 * Neu anordnen für eine viel schmalere Fläche: etwa in Lesereihenfolge nacheinander auf den ersten freien Platz (ab
 * der Zeile des vorigen Elements, damit die Reihenfolge bleibt), mit GAP Abstand. Buttons in der Größe der
 * automatischen Anordnung (am Handy zwei je Reihe), Panels in ihrer Standardgröße, Überschriften und waagerechte
 * Linien über die ganze Breite (Höhe bleibt), senkrechte Linien behalten ihre Länge. Ein Gruppenrahmen wird so breit
 * wie die Fläche (in seinen Grenzen), sein Inhalt darin genauso neu angeordnet und die Höhe angepasst; der Rahmen kommt
 * samt Inhalt als Block auf den ersten freien Platz. Würde er höher als erlaubt, wird er aufgelöst.
 */
function reflow(layout, kindOf, cols, occ) {
  const { members } = membership(layout);
  const inGroup = new Set([...members.values()].flat());
  const out = new Map();
  let fromY = 0;
  // Panels zählen mit ihrer unteren Kante: Buttons und Überschriften neben einem hohen Panel (z. B. der
  // Rückmeldung rechts) kommen vor ihm, statt einzeln unter ihm zu landen
  const isPanel = (id) => !isGroupId(id) && !['button', 'heading', 'line'].includes(kindOf(id));
  const key = (id) => {
    const p = layout.get(id);
    return isPanel(id) ? p.y + p.h - GAP : p.y; // Beginn der untersten 24-px-Zeile (Reihenfolge wie in Layout-Version 1)
  };
  const spotFor = (id, w, h) => findFree(out, w, h, cols, fromY, GAP, occ, id) ?? findFree(out, w, h, cols, 0, GAP, occ, id) ?? findFree(out, w, h, cols, 0, 0, occ, id);
  const placeOne = (id) => {
    const p = layout.get(id);
    const kind = kindOf(id);
    let size;
    if (kind === 'button') size = tileFor(cols);
    else if (kind === 'heading') size = clampSize(kind, cols, p.h);
    else if (kind === 'line') size = isVerticalLine(p) ? { w: LINE_THICK, h: p.h } : clampSize(kind, cols, LINE_THICK);
    else {
      const d = defaultSize(kind, cols);
      size = { w: Math.min(d.w, Math.max(limitsOf(kind).minW, cols)), h: d.h };
    }
    const spot = spotFor(id, size.w, size.h);
    if (!spot) return; // Fläche voll: kann praktisch nicht vorkommen
    out.set(id, spot);
    fromY = spot.y;
  };
  const order = [...layout.keys()].filter((id) => !inGroup.has(id)).sort((a, b) => key(a) - key(b) || layout.get(a).x - layout.get(b).x);
  for (const id of order) {
    if (!isGroupId(id)) {
      placeOne(id);
      continue;
    }
    const g = layout.get(id);
    const ids = members.get(id);
    const w = clampSize('group', cols, g.h).w;
    const inner = ids.length ? reflow(toBody(layout, g, ids), kindOf, w, occ) : new Map();
    const size = groupSize(inner, w, 0);
    if (!groupFits(size)) {
      // Zu hoch: Rahmen fällt weg, sein Inhalt wird einzeln angeordnet
      for (const m of readingOrder(new Map(ids.map((m) => [m, layout.get(m)])))) placeOne(m);
      continue;
    }
    const spot = spotFor(id, size.w, size.h);
    if (!spot) continue;
    out.set(id, spot);
    for (const [m, p] of inner) out.set(m, shift(p, spot.x, spot.y + GROUP_TITLE_H));
    fromY = spot.y;
  }
  return out;
}

/**
 * Strecken bzw. stauchen auf cols Spalten, used: bisher genutzte Breite (siehe fitWidth). Rahmen skalieren wie andere
 * Elemente; ihr Inhalt wird in Körper-Koordinaten genauso an die neue Rahmenbreite angepasst (bei gleicher Breite
 * bleibt er), die Höhe wächst bei Bedarf mit. Würde ein Rahmen zu groß, wird er aufgelöst (Inhalt wird frei).
 */
function fitTo(layout, kindOf, cols, used, occ) {
  if (cols < used && (cols / used < REFLOW_FACTOR || cols < 2 * TILE.w + GAP)) return reflow(layout, kindOf, cols, occ);
  const { members } = membership(layout);
  const inGroup = new Set([...members.values()].flat());
  // Jedes Element samt Abstand rechts davon skalieren: Was vor dem Skalieren GAP Abstand hatte, behält ihn. Liegt alles
  // auf dem 24-px-Raster (gerade x und Breiten, z. B. jede umgerechnete Anordnung der Layout-Version 1), wird auch auf
  // 24 px gerundet: gleiche Ergebnisse wie in Layout-Version 1. Sonst auf 12 px.
  const f = (cols + GAP) / (used + GAP);
  const u = [...layout.values()].every((p) => p.x % 2 === 0 && p.w % 2 === 0) ? 2 : 1;
  const round = (v) => u * Math.round(v / u);
  const scaled = new Map();
  for (const [id, p] of layout) {
    if (inGroup.has(id)) continue;
    const kind = isGroupId(id) ? 'group' : kindOf(id);
    let x = round(p.x * f);
    const right = round((p.x + p.w + GAP) * f) - GAP;
    let size;
    if (kind === 'line' && isVerticalLine(p)) size = { w: LINE_THICK, h: p.h }; // senkrechte Linie bleibt schmal
    else size = clampSize(kind, Math.max(1, right - x), kind === 'line' ? LINE_THICK : p.h);
    if (x + size.w > cols) x = Math.max(0, cols - size.w);
    scaled.set(id, { x, y: p.y, ...size });
  }
  const carried = new Map();
  for (const [gid, ids] of members) {
    const g = layout.get(gid);
    const ng = scaled.get(gid);
    const inner = toBody(layout, g, ids);
    const fitted = ng.w === g.w || !inner.size ? inner : fitTo(inner, kindOf, ng.w, Math.max(g.w, extent(inner).w), occ);
    const size = groupSize(fitted, ng.w, g.h);
    if (groupFits(size)) {
      Object.assign(ng, size);
      if (ng.x + ng.w > cols) ng.x = Math.max(0, cols - ng.w);
      carried.set(gid, [...fitted.keys()]);
    } else scaled.delete(gid); // Rahmen aufgelöst, Inhalt bleibt als freie Elemente
    for (const [id, p] of fitted) scaled.set(id, shift(p, ng.x, ng.y + GROUP_TITLE_H));
  }
  return pushDown(scaled, cols, GAP, occ, carried);
}

/**
 * „An Breite anpassen“: x und Breite aller Elemente im Verhältnis cols / genutzte Breite strecken bzw. stauchen
 * (eingerastet, Grenzen je Art), Höhen bleiben. Abstände von mindestens GAP zwischen Elementen bleiben erhalten
 * (Buttons berühren sich danach nicht). Was danach überlappt, rutscht mit Abstand nach unten (pushDown). Wird
 * stark gestaucht (Faktor unter REFLOW_FACTOR oder so schmal, dass keine zwei normalen Buttons nebeneinander
 * passen), wird neu angeordnet (reflow). kindOf(id) liefert die Art eines Elements. Gruppenrahmen samt Inhalt siehe
 * fitTo und reflow.
 */
export function fitWidth(layout, kindOf, cols, occ = null) {
  cols = Math.max(1, Math.min(CANVAS_MAX, Math.floor(cols) || 0));
  const used = extent(layout).w;
  if (!used) return new Map(layout);
  return fitTo(layout, kindOf, cols, used, occ);
}

/**
 * Überlappungen nach occ auflösen (wie relocateLayout im Server, zwei Stufen):
 * 1. Je Gruppenrahmen dessen Mitglieder unter sich: Erst bleiben die Elemente aus fixed, dann die anderen in
 *    Lesereihenfolge, solange ihr Platz frei ist; die übrigen bekommen den ersten freien Platz im Körper (GAP Abstand
 *    ab ihrer Zeile, sonst ab oben, sonst ohne Abstand). Ohne Platz im Körper wandern sie auf die oberste Ebene.
 * 2. Oberste Ebene (Rahmen als ganzes Rechteck samt Inhalt, freie Elemente, Wanderer) genauso, mit Platz ab ihrer Zeile
 *    innerhalb von cols bzw. der genutzten Breite, sonst ab oben, sonst ohne Abstand. Ein Rahmen nimmt seinen Inhalt mit.
 * Größen bleiben. Gibt { layout, moved } zurück (neues Layout, verschobene IDs); ohne Überlappung dasselbe Layout.
 * budget: Prüfbudget des ganzen Vorgangs (siehe findFree); ist es aufgebraucht, fällt ein Element ohne Platz weg wie
 * bei voller Fläche.
 */
export function resolveOverlaps(layout, cols, occ = null, fixed = [], budget = newBudget()) {
  const order = readingOrder(layout);
  const fixedFirst = (ids) => [...ids.filter((id) => fixed.includes(id)), ...ids.filter((id) => !fixed.includes(id))];
  const { members, owner } = membership(layout);
  const movedIn = [];
  const wanderers = [];
  const inner = new Map();
  for (const [gid, ids] of members) {
    const g = layout.get(gid);
    const body = bodyRect(g);
    const kept = new Map();
    const moving = [];
    for (const id of fixedFirst(readingOrder(new Map(ids.map((id) => [id, layout.get(id)]))))) {
      const r = layout.get(id);
      if (collisions(kept, r, id, { occ }).length) moving.push(id);
      else kept.set(id, r);
    }
    for (const id of moving) {
      const r = layout.get(id);
      // Der Rahmen gehört zur Prüfung (Regelmodus): Abstand heißt auch Abstand zum Rahmenrand
      const around = new Map([[gid, g], ...kept]);
      const area = { groupsSolid: false, x0: body.x, y0: body.y, maxY: body.y + body.h, budget };
      const right = body.x + body.w;
      const spot = findFree(around, r.w, r.h, right, r.y, GAP, occ, id, area)
        ?? findFree(around, r.w, r.h, right, body.y, GAP, occ, id, area)
        ?? findFree(around, r.w, r.h, right, body.y, 0, occ, id, area);
      if (spot) {
        kept.set(id, spot);
        movedIn.push(id);
      } else wanderers.push(id);
    }
    inner.set(gid, kept);
  }
  const kept = new Map();
  const moving = [];
  for (const id of fixedFirst(order.filter((id) => !owner.has(id)))) {
    const r = layout.get(id);
    if (collisions(kept, r, id, { occ, groupsSolid: true }).length) moving.push(id);
    else kept.set(id, r);
  }
  if (!moving.length && !wanderers.length && !movedIn.length) return { layout, moved: [] };
  const width = Math.max(cols, extent(layout).w);
  const carried = [];
  for (const id of [...moving, ...wanderers]) {
    const r = layout.get(id);
    const c = Math.max(width, r.w);
    const opt = { budget };
    const spot = findFree(kept, r.w, r.h, c, r.y, GAP, occ, id, opt) ?? findFree(kept, r.w, r.h, c, 0, GAP, occ, id, opt) ?? findFree(kept, r.w, r.h, CANVAS_MAX, 0, 0, occ, id, opt);
    if (!spot) {
      inner.delete(id); // Fläche voll (praktisch nie): Rahmen fällt samt Inhalt weg wie jedes andere Element
      continue;
    }
    kept.set(id, spot);
    const content = inner.get(id);
    if (content && (spot.x !== r.x || spot.y !== r.y)) {
      for (const [m, p] of content) content.set(m, shift(p, spot.x - r.x, spot.y - r.y));
      carried.push(...content.keys());
    }
  }
  for (const content of inner.values()) for (const [m, p] of content) kept.set(m, p);
  const out = new Map();
  for (const id of layout.keys()) if (kept.has(id)) out.set(id, kept.get(id));
  return { layout: out, moved: [...new Set([...movedIn, ...moving, ...wanderers, ...carried])] };
}

// ---- Gruppenrahmen: verschieben, Einklappen ----

/** Rahmen gid samt Inhalt (Mitglieder) um dx/dy Zellen versetzt (neues Layout). Prüft nichts, siehe canMoveGroup. */
export function moveGroupBy(layout, gid, dx, dy) {
  const g = layout.get(gid);
  if (!g) return new Map(layout);
  const carried = new Set([gid, ...(membership(layout).members.get(gid) ?? [])]);
  return new Map([...layout].map(([id, p]) => [id, carried.has(id) ? shift(p, dx, dy) : p]));
}

/**
 * Darf der Rahmen gid samt Inhalt nach rect (gleiche Größe oder neue Lage)? Ja, wenn rect in der Fläche liegt und kein
 * anderes Element außer seinen Mitgliedern und keinen anderen Rahmen schneidet (strenger als die Regeln: Beim
 * Verschieben schluckt ein Rahmen nie ungewollt fremde Elemente).
 */
export function canMoveGroup(layout, gid, rect) {
  if (!layout.has(gid) || !inCanvas(rect)) return false;
  const carried = new Set([gid, ...(membership(layout).members.get(gid) ?? [])]);
  for (const [id, p] of layout) if (!carried.has(id) && rectsIntersect(p, rect)) return false;
  return true;
}

/**
 * Ansicht mit eingeklappten Rahmen (nur Anzeige, nie gespeichert): Ein eingeklappter Rahmen zeigt nur seine Titelleiste,
 * sein Inhalt ist verborgen (hiddenIds). Was darunter liegt, rückt nur nach oben, wenn dabei garantiert nichts
 * überlappt: Kein anderes sichtbares Element (auch kein anderer Rahmen) schneidet die frei werdenden Zeilen
 * [y + GROUP_TITLE_H, y + h) irgendwo über die ganze Breite. Dann rücken alle sichtbaren Elemente ab y + h (Rahmen samt
 * Inhalt) um h - GROUP_TITLE_H nach oben; sonst bleibt der Platz frei.
 * Beweis: Unter der Bedingung liegt jedes sichtbare Element ganz über y + GROUP_TITLE_H oder ganz ab y + h. Die untere Menge wird
 * gleichmäßig verschoben (ihre Lage untereinander bleibt) und landet in Zeilen ab y + GROUP_TITLE_H, die obere liegt in Zeilen
 * darüber: getrennte Zeilenbereiche, also keine Überlappung, unabhängig von Masken. Jeder Schritt startet von einer
 * überlappungsfreien Ansicht, das gilt also auch für mehrere Rahmen (in Lesereihenfolge des vollen Layouts).
 * collapsed: IDs eingeklappter Rahmen (Unbekanntes wird ignoriert). Gibt { view, hiddenIds } zurück (neues Layout, Set).
 */
export function collapseView(layout, collapsed) {
  const { members } = membership(layout);
  const view = new Map([...layout].map(([id, p]) => [id, { ...p }]));
  const hiddenIds = new Set();
  const list = [...new Set(collapsed)]
    .filter((gid) => members.has(gid))
    .sort((a, b) => layout.get(a).y - layout.get(b).y || layout.get(a).x - layout.get(b).x || (a < b ? -1 : a > b ? 1 : 0));
  for (const gid of list) {
    const g = view.get(gid);
    for (const m of members.get(gid)) hiddenIds.add(m);
    const { y, h } = g;
    const d = h - GROUP_TITLE_H;
    g.h = GROUP_TITLE_H;
    if (d <= 0) continue;
    const visible = [...view].filter(([id]) => id !== gid && !hiddenIds.has(id));
    if (visible.some(([, p]) => p.y < y + h && p.y + p.h > y + GROUP_TITLE_H)) continue;
    const up = visible.filter(([, p]) => p.y >= y + h).map(([id]) => id);
    // Verborgener Inhalt eingeklappter Rahmen wandert mit seinem Rahmen
    for (const id of up) for (const m of members.get(id) ?? []) if (hiddenIds.has(m)) view.get(m).y -= d;
    for (const id of up) view.get(id).y -= d;
  }
  return { view, hiddenIds };
}

// ---- Schwebende Werkzeugleiste eines gewählten Elements (Anordnen-Modus) ----

/** Platz der Werkzeugleiste (Bearbeiten, Löschen; 76 × 40 px) in Zellen: 96 × 48 px. */
export const TOOLBAR = { w: 8, h: 4 };
/**
 * Leiste innen oben rechts, wenn das Element (bzw. das Beschriftungsfeld einer eigenen Form) mindestens so breit ist
 * (144 px): Griff links (bis 32 px am Finger), Leiste (76 px) und rechts Abstand zum Größen-Griff (bis 24 px) passen
 * nebeneinander.
 */
export const TOOLBAR_IN_W = 12;
/** Kompakte Werkzeuge (zwei 24-px-Knöpfe ohne Polster): 48 × 24 px in Zellen. */
const COMPACT = { w: 4, h: 2 };

/**
 * Wohin die Werkzeugleiste des Elements id kommt, ohne je ein anderes Element zu verdecken (ein Klick darauf trifft so nie
 * ein fremdes Element). inner: Fläche im Element in Zellen relativ zu seiner linken oberen Ecke (eigene Form: ihr
 * Beschriftungsfeld, nie die Aussparung; ohne: das ganze Rechteck); cols: sichtbare Breite in Zellen.
 * Reihenfolge:
 *   1. 'in': innen oben rechts (inner mindestens TOOLBAR_IN_W × 2).
 *   2. 'below', 'above', 'right', 'left': außen bündig, nur wenn die TOOLBAR-Zellen (96 × 48 px) in der Fläche liegen
 *      (rechts höchstens bis cols bzw. zur genutzten Breite) und keine belegte Zelle eines anderen Elements schneiden
 *      (Masken zählen).
 *   3. 'compact' (24-px-Werkzeuge ohne Polster): 4 × 2 Zellen (48 × 24 px) innen oben rechts neben dem Griff;
 *      senkrechte Linie: 2 × 4 unter dem Griff (Länge ≥ 6 Zellen).
 *   4. sonst 'compact' innen über dem Griff (Ziehen dann per Langdruck oder Pfeiltasten); bei einer eigenen Form mit
 *      sehr kleinem Beschriftungsfeld auf einem 4 × 2 bzw. 2 × 4 Zellen großen Stück eigener Zellen.
 * Gruppenrahmen: Von ihnen zählt nur die Titelleiste, der Körper ist Hintergrund. Ein Rahmen selbst bekommt seine Leiste
 * immer innen in der Titelleiste ('in', mindestens 6 Zellen breit).
 * Gibt { mode, dir, x, y, w, h } zurück: dir 'h' (nebeneinander) oder 'v' (untereinander), x/y/w/h das Rechteck der
 * Leiste in Zellen der Fläche (bei eigener Form auch Bruchteile), oder null ohne Element.
 */
export function toolbarSpot(layout, id, occ = null, { cols = CANVAS_MAX, inner = null } = {}) {
  const r = layout.get(id);
  if (!r) return null;
  const box = inner ?? { x: 0, y: 0, w: r.w, h: r.h };
  const at = (mode, dir, x, y, w, h) => ({ mode, dir, x, y, w, h });
  if (isGroupId(id)) return at('in', 'h', r.x + r.w - TOOLBAR.w, r.y, TOOLBAR.w, TOOLBAR.h);
  const covers = (t) => coversOther(layout, id, t, occ);
  const right = r.x + box.x + box.w;
  const top = r.y + box.y;
  if (box.w >= TOOLBAR_IN_W && box.h >= TOOLBAR.h) return at('in', 'h', right - TOOLBAR.w, top, TOOLBAR.w, TOOLBAR.h);
  const maxX = Math.min(CANVAS_MAX, Math.max(cols, extent(layout).w));
  const { w, h } = TOOLBAR;
  for (const [mode, x, y] of [['below', r.x + r.w - w, r.y + r.h], ['above', r.x + r.w - w, r.y - h], ['right', r.x + r.w, r.y], ['left', r.x - w, r.y]]) {
    const t = { x, y, w, h };
    if (x >= 0 && y >= 0 && x + w <= maxX && y + h <= CANVAS_MAX && !covers(t)) return at(mode, 'h', x, y, w, h);
  }
  const C = COMPACT;
  if (decorKind(id) === 'line' && isVerticalLine(r)) return at('compact', 'v', r.x, r.h >= C.w + LINE_THICK ? r.y + LINE_THICK : r.y, C.h, C.w);
  if (box.w >= C.w && box.h >= C.h) return at('compact', 'h', right - C.w, top, C.w, C.h);
  if (box.h >= C.w && box.w >= C.h) return at('compact', 'v', right - C.h, top, C.h, C.w);
  // Eigene Form mit winzigem Beschriftungsfeld: ein Stück eigener Zellen in der Größe der kompakten Leiste, oben rechts
  // zuerst
  const mask = maskOf(occ, id, r);
  const own = (cx, cy, w, h) => {
    if (cx < 0 || cy < 0 || cx + w > r.w || cy + h > r.h) return false;
    for (let y = cy; y < cy + h; y++) for (let x = cx; x < cx + w; x++) if (mask && mask[y * r.w + x] !== 1) return false;
    return true;
  };
  for (let cy = 0; cy < r.h; cy++) {
    for (let cx = r.w - 1; cx >= 0; cx--) {
      if (own(cx - C.w + 1, cy, C.w, C.h)) return at('compact', 'h', r.x + cx - C.w + 1, r.y + cy, C.w, C.h);
      if (own(cx - C.h + 1, cy, C.h, C.w)) return at('compact', 'v', r.x + cx - C.h + 1, r.y + cy, C.h, C.w);
    }
  }
  return at('compact', 'h', r.x + Math.max(0, r.w - C.w), r.y, Math.min(C.w, r.w), C.h);
}

/** Schneidet das Zellrechteck t eine belegte Zelle eines anderen Elements als id (bei Rahmen: nur ihre Titelleiste)? */
function coversOther(layout, id, t, occ) {
  for (const [o, p] of layout) {
    if (o === id) continue;
    if (isGroupId(o) ? rectsIntersect(titleRect(p), t) : occupiedOverlap(p, maskOf(occ, o, p), t, null)) return true;
  }
  return false;
}

/** Breite der großen Größen-Griffe eines Rahmens am Finger in Zellen (24 px). */
const GRIP = 2;

/**
 * Lage der großen Größen-Griffe eines gewählten Rahmens am Finger (je Seite s = unten, e = rechts, se = Ecke):
 * 'out' GRIP Zellen (24 px) außen am Rand, wenn dort keine belegte Zelle eines anderen Elements liegt (Rahmen: Titelleiste);
 * sonst 'in' in der untersten Zeile bzw. rechten Spalte des Körpers, wenn dort kein Inhalt liegt; sonst 'thin' (schmaler
 * Streifen innen am Rand). So fängt ein Griff nie die Berührung eines Nachbarn ab, höchstens einen schmalen Rand des
 * eigenen Inhalts. cols: sichtbare Breite in Zellen (außen rechts nur innerhalb, keine seitliche Überbreite).
 */
export function groupGrips(layout, gid, occ = null, { cols = CANVAS_MAX } = {}) {
  const g = layout.get(gid);
  if (!g) return null;
  const maxX = Math.min(CANVAS_MAX, Math.max(cols, extent(layout).w));
  const free = (t) => t.w > 0 && t.h > 0 && t.x >= 0 && t.y >= 0 && t.x + t.w <= maxX && t.y + t.h <= CANVAS_MAX && !coversOther(layout, gid, t, occ);
  const pick = (out, inner) => (free(out) ? 'out' : free(inner) ? 'in' : 'thin');
  const right = g.x + g.w;
  const bottom = g.y + g.h;
  const sideH = g.h - GROUP_TITLE_H - GRIP; // rechter Griff: unter der Titelleiste bis vor die Ecke
  return {
    s: pick({ x: g.x + GRIP, y: bottom, w: g.w - 2 * GRIP, h: GRIP }, { x: g.x + GRIP, y: bottom - GRIP, w: g.w - 2 * GRIP, h: GRIP }),
    e: pick({ x: right, y: g.y + GROUP_TITLE_H, w: GRIP, h: sideH }, { x: right - GRIP, y: g.y + GROUP_TITLE_H, w: GRIP, h: sideH }),
    se: pick({ x: right, y: bottom, w: GRIP, h: GRIP }, { x: right - GRIP, y: bottom - GRIP, w: GRIP, h: GRIP }),
  };
}

/** Element-IDs in Lesereihenfolge (oben nach unten, links nach rechts). */
export function readingOrder(layout) {
  return [...layout].sort(([, a], [, b]) => a.y - b.y || a.x - b.x).map(([id]) => id);
}

// ---- Gerät ----

/** Vorschlag für den Gerätenamen aus dem User-Agent (touchPoints: navigator.maxTouchPoints, erkennt das iPad). */
export function defaultDeviceName(ua = '', touchPoints = 0) {
  if (/Electron\//.test(ua)) return 'PC (Desktop-App)';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)) return 'iPad';
  if (/iPhone|iPod/.test(ua)) return 'iPhone';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android-Handy' : 'Android-Tablet';
  if (/CrOS/.test(ua)) return 'Chromebook';
  if (/Windows/.test(ua)) return 'PC (Browser)';
  if (/Macintosh|Mac OS X/.test(ua)) return 'Mac (Browser)';
  if (/Linux/.test(ua)) return 'Linux (Browser)';
  return 'Gerät';
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isDeviceId = (v) => typeof v === 'string' && UUID_RE.test(v);

/**
 * Neue zufällige UUID (v4). crypto.randomUUID gibt es nur in sicheren Kontexten (https, localhost);
 * Handy und Tablet öffnen die Seite per http im Heimnetz, dort aus crypto.getRandomValues bauen.
 */
export function newDeviceId(c = globalThis.crypto) {
  if (typeof c?.randomUUID === 'function') return c.randomUUID();
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map((v) => v.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
