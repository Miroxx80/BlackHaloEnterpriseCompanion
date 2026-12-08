// Freie Anordnung der Controls-Seite: reine Rechenfunktionen ohne DOM (in Node testbar).
// Ein Layout ist eine Map id -> { x, y, w, h } in Rasterzellen (0-basiert, Zelle = CELL Pixel im Quadrat).
// Elemente: [{ id, kind }] mit kind 'button' | 'log' | 'telemetry' | 'ship'. IDs: buttonKey(Button-ID) bzw. PANEL_IDS.
// Gestaltungselemente (kind 'heading' | 'line') gibt es nur in der Anordnung, IDs "#h-..." bzw. "#l-...".
// Die Grenzen müssen zu src/modules/controls/canvas.ts passen (der Server prüft genauso).

/** IDs der festen Elemente; beginnen mit "@", damit keine Button-ID mit ihnen zusammenfällt (wie im Server). */
export const PANEL_IDS = { log: '@log', telemetry: '@telemetry', ship: '@ship' };
/** Schlüssel eines Buttons in der Anordnung: seine ID, mit zusätzlichem "@" falls sie mit "@" oder "#" beginnt. */
export const buttonKey = (id) => (id.startsWith('@') || id.startsWith('#') ? `@${id}` : id);

/** Kantenlänge einer Zelle in Pixeln. */
export const CELL = 24;
/** Größte Ausdehnung in Zellen (x + w und y + h). */
export const CANVAS_MAX = 400;
/** Kleinste und größte Größe je Elementart. Panels: Rückmeldung, Telemetrie, Schiff. */
const LIMITS = {
  button: { minW: 4, minH: 3, maxW: 80, maxH: 60 },
  panel: { minW: 8, minH: 6, maxW: 80, maxH: 60 },
  heading: { minW: 3, minH: 1, maxW: 80, maxH: 4 },
  // Trennlinie: genau 1 Zelle dick, waagerecht oder senkrecht je nach Größe (siehe clampSize)
  line: { minW: 1, minH: 1, maxW: 80, maxH: 60 },
};
/** Höchstzahl Überschriften und Trennlinien, Textlängen (wie im Server). */
export const MAX_DECOR = 100;
export const DECOR_TEXT_MAX = 60;
export const NAME_MAX = 40;
/** Standardgröße neuer Gestaltungselemente. */
const DECOR_SIZE = { heading: { w: 12, h: 2 }, line: { w: 12, h: 1 } };
/** Standardgröße eines Buttons (192 × 144 px). */
const TILE = { w: 8, h: 6 };
/** Breite der Rückmeldung, wenn sie rechts neben den Buttons steht (312 px). */
const LOG_W = 13;
/** Abstand zwischen Elementen der automatischen Anordnung. */
export const GAP = 1;

const limitsOf = (kind) => LIMITS[kind] ?? LIMITS.panel;

/** Art eines Gestaltungselements aus seiner ID ('heading' | 'line') oder null. */
export function decorKind(id) {
  const m = /^#([hl])-[a-z0-9]{8}$/.exec(id);
  return m ? (m[1] === 'h' ? 'heading' : 'line') : null;
}

/** Neue ID für ein Gestaltungselement: "#h-" bzw. "#l-" und 8 zufällige Zeichen a-z/0-9. */
export function newDecorId(kind, c = globalThis.crypto) {
  const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const b = c.getRandomValues(new Uint8Array(8));
  return `#${kind === 'heading' ? 'h' : 'l'}-${[...b].map((v) => abc[v % abc.length]).join('')}`;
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

export const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Innerhalb der Fläche: nicht links/oberhalb, nicht über CANVAS_MAX hinaus. */
const inCanvas = (r) => r.x >= 0 && r.y >= 0 && r.x + r.w <= CANVAS_MAX && r.y + r.h <= CANVAS_MAX;

/** IDs, deren Fläche rect berührt (ohne exceptId). */
export function collisions(layout, rect, exceptId) {
  const out = [];
  for (const [id, p] of layout) if (id !== exceptId && overlaps(p, rect)) out.push(id);
  return out;
}

/** true, wenn rect für id an dieser Stelle erlaubt ist (in der Fläche, keine Überlappung). */
export function canPlace(layout, id, rect) {
  return inCanvas(rect) && collisions(layout, rect, id).length === 0;
}

/**
 * Größe auf die Grenzen der Elementart begrenzen. Trennlinie: die längere Seite bestimmt die Richtung,
 * die andere ist genau 1 Zelle (mindestens 2 Zellen lang).
 */
export function clampSize(kind, w, h) {
  const l = limitsOf(kind);
  const cw = (v) => Math.min(l.maxW, Math.max(l.minW, v));
  const ch = (v) => Math.min(l.maxH, Math.max(l.minH, v));
  if (kind === 'line') return w >= h ? { w: Math.max(2, cw(w)), h: 1 } : { w: 1, h: Math.max(2, ch(h)) };
  return { w: cw(w), h: ch(h) };
}

/** Gültiger Eintrag für diese Elementart (ganze Zahlen, Größe in den Grenzen, in der Fläche)? */
function isValidRect(r, kind) {
  if (!r || typeof r !== 'object' || ![r.x, r.y, r.w, r.h].every(Number.isInteger)) return false;
  const l = limitsOf(kind);
  if (kind === 'line' && (Math.min(r.w, r.h) !== 1 || Math.max(r.w, r.h) < 2)) return false;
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
    const vertical = orig.w === 1 && orig.h > 1;
    return vertical
      ? { x: orig.x, y: orig.y, w: 1, h: Math.min(l.maxH, Math.max(2, orig.h + dh)) }
      : { x: orig.x, y: orig.y, w: Math.min(l.maxW, Math.max(2, orig.w + dw)), h: 1 };
  }
  return { x: orig.x, y: orig.y, ...clampSize(kind, orig.w + dw, orig.h + dh) };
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

/**
 * Erster freier Platz für ein w×h-Rechteck, zeilenweise von oben links (ab Zeile fromY), innerhalb von cols
 * Spalten (ist das Rechteck breiter als cols, dann ganz links). gap: so viele Zellen Abstand zu anderen
 * Elementen. null, wenn die Fläche voll ist.
 */
export function findFree(layout, w, h, cols, fromY = 0, gap = 0) {
  const lastX = Math.max(0, Math.min(cols, CANVAS_MAX) - w);
  for (let y = Math.max(0, fromY); y + h <= CANVAS_MAX; y++) {
    for (let x = 0; x <= lastX; x++) {
      const hit = collisions(layout, { x: x - gap, y: y - gap, w: w + 2 * gap, h: h + 2 * gap });
      if (hit.length === 0) return { x, y, w, h };
      // Hinter das störende Element springen (spart Prüfungen)
      x = Math.max(...hit.map((id) => layout.get(id).x + layout.get(id).w + gap)) - 1;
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
export function findFreeBlock(layout, n, tile, cols, fromY = 0, gap = 0) {
  if (n < 1) return [];
  const width = Math.min(Math.max(cols, tile.w), CANVAS_MAX);
  const maxPer = Math.max(1, Math.min(n, Math.floor((width + GAP) / (tile.w + GAP))));
  let best = null;
  for (let per = maxPer; per >= 1; per--) {
    const rows = Math.ceil(n / per);
    const spot = findFree(layout, per * (tile.w + GAP) - GAP, rows * (tile.h + GAP) - GAP, width, fromY, gap);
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
 * (findFreeBlock). Gibt die Rechtecke in Reihenfolge von missing zurück oder null (dann einzeln platzieren).
 */
export function placeNewButtons(layout, elements, missing, cols, fromY = 0, gap = 0) {
  if (missing.length < 2) return null;
  if (missing.length === elements.filter((e) => e.kind === 'button').length) {
    const auto = autoLayout(elements, cols);
    const rects = missing.map((e) => auto.get(e.id));
    if (rects.every((r) => r && inCanvas(r) && collisions(layout, grow(r, gap)).length === 0)) return rects;
  }
  const tile = defaultSize('button', cols);
  return findFreeBlock(layout, missing.length, tile, cols, fromY, gap) ?? findFreeBlock(layout, missing.length, tile, cols, 0, gap);
}

/**
 * Buttongröße der automatischen Anordnung: TILE, auf schmalen Flächen (Handy) so, dass zwei nebeneinander passen.
 */
export function tileFor(cols) {
  if (cols >= 2 * TILE.w + GAP) return { ...TILE };
  return { w: Math.max(LIMITS.button.minW, Math.floor((cols - GAP) / 2)), h: 5 };
}

/** Standardgröße eines Elements für die automatische Platzierung (cols: verfügbare Breite in Zellen). */
export function defaultSize(kind, cols) {
  const wide = Math.max(LIMITS.panel.minW, Math.min(cols, 48));
  if (kind === 'button') return tileFor(cols);
  if (kind === 'heading' || kind === 'line') return clampSize(kind, Math.min(cols, DECOR_SIZE[kind].w), DECOR_SIZE[kind].h);
  if (kind === 'log') return clampSize('log', LOG_W, 16);
  if (kind === 'telemetry') return clampSize(kind, wide, wide >= 40 ? 14 : 20);
  return clampSize(kind, wide, 16); // ship
}

/** Instrumente und Schiff nebeneinander, wenn jedes mindestens so viele Zellen breit wird. */
const SIDE_BY_SIDE_W = 20;

/**
 * Automatische Anordnung für eine Fläche mit cols Spalten: oben links die Buttons in Reihen (TILE, 1 Zelle
 * Abstand; am Handy zwei je Reihe), damit sie ohne Scrollen sichtbar sind; darunter Instrumente und Schiff (nebeneinander, wenn
 * Platz ist, sonst untereinander); die Rückmeldung rechts daneben über die ganze Höhe (bei zu wenig
 * Breite ganz unten).
 */
export function autoLayout(elements, cols) {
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
  const telH = (w) => (w >= 40 ? 14 : 20);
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
    const tw = Math.min(LIMITS.panel.maxW, Math.ceil((left - GAP) / 2));
    const sw = Math.min(LIMITS.panel.maxW, left - GAP - tw);
    const h = Math.max(telH(tw), 16);
    layout.set(telId, { x: 0, y, w: tw, h });
    layout.set(shipId, { x: tw + GAP, y, w: sw, h });
    y += h + GAP;
  } else {
    if (telId) {
      layout.set(telId, { x: 0, y, w: panelW, h: telH(panelW) });
      y += telH(panelW) + GAP;
    }
    if (shipId) {
      layout.set(shipId, { x: 0, y, w: panelW, h: 16 });
      y += 16 + GAP;
    }
  }
  if (logId) {
    if (sideLog) layout.set(logId, { x: left + GAP, y: 0, w: LOG_W, h: Math.max(16, Math.min(LIMITS.panel.maxH, y - GAP)) });
    else layout.set(logId, { x: 0, y, w: Math.max(LIMITS.panel.minW, Math.min(left, 32)), h: 10 });
  }
  // Was nicht in die Fläche passt (sehr viele Buttons), bekommt einen freien Platz
  for (const e of elements) {
    const p = layout.get(e.id);
    if (p && inCanvas(p)) continue;
    layout.delete(e.id);
    const s = defaultSize(e.kind, cols);
    const free = findFree(layout, s.w, s.h, cols);
    if (free) layout.set(e.id, free);
  }
  return layout;
}

/**
 * Gültige Gestaltungselemente aus decor ({ id: { x, y, w, h, text? } }), die nichts in layout überdecken,
 * in layout eintragen. Gibt die Texte der übernommenen Überschriften zurück (Map id -> Text).
 */
function addDecor(layout, decor) {
  const texts = new Map();
  let count = 0;
  for (const [id, p] of Object.entries(decor ?? {})) {
    const kind = decorKind(id);
    if (!kind || count >= MAX_DECOR || !isValidRect(p, kind)) continue;
    let text = '';
    if (kind === 'heading') {
      text = cleanText(p.text, DECOR_TEXT_MAX);
      if (typeof text !== 'string') continue;
    }
    const r = { x: p.x, y: p.y, w: p.w, h: p.h };
    if (collisions(layout, r).length) continue;
    layout.set(id, r);
    if (kind === 'heading') texts.set(id, text);
    count++;
  }
  return texts;
}

/**
 * Vollständiges Layout: gespeicherte Positionen (sofern gültig und frei), Überschriften und Trennlinien aus
 * decor, fehlende Elemente (z. B. ein neuer Button nach einem Update) auf den ersten freien Platz. Ist für
 * kein Element etwas gespeichert, gilt die automatische Anordnung. Unbekannte IDs werden ignoriert.
 * Gibt { layout, texts } zurück (texts: Map id -> Text der Überschriften).
 */
export function completeLayout(elements, saved, cols, decor = {}) {
  const layout = new Map();
  for (const e of elements) {
    const p = saved?.[e.id];
    if (!isValidRect(p, e.kind)) continue;
    const r = { x: p.x, y: p.y, w: p.w, h: p.h };
    if (collisions(layout, r).length === 0) layout.set(e.id, r);
  }
  if (layout.size === 0) {
    const auto = autoLayout(elements, cols);
    return { layout: auto, texts: addDecor(auto, decor) };
  }
  const texts = addDecor(layout, decor);
  // Fehlende Buttons (z. B. nach einer Vorlage auf einem anderen Gerät) als Block, wie in autoLayout
  const missing = elements.filter((e) => e.kind === 'button' && !layout.has(e.id));
  const block = placeNewButtons(layout, elements, missing, Math.max(cols, extent(layout).w));
  if (block) missing.forEach((e, i) => layout.set(e.id, block[i]));
  for (const e of elements) {
    if (layout.has(e.id)) continue;
    const s = defaultSize(e.kind, cols);
    const free = findFree(layout, s.w, s.h, Math.max(cols, extent(layout).w));
    if (free) layout.set(e.id, free);
  }
  return { layout, texts };
}

/** Rechteck um gap Zellen nach allen Seiten vergrößert (für Abstandsprüfungen). */
const grow = (r, gap) => ({ x: r.x - gap, y: r.y - gap, w: r.w + 2 * gap, h: r.h + 2 * gap });

/**
 * Überlappungen auflösen: in Lesereihenfolge bleibt jedes Element, wo es ist, wenn dort frei ist; sonst rutscht
 * es unter das störende Element (so oft wie nötig), mit gap Zellen Abstand zu allem um es herum. Passt es unten
 * nicht mehr in die Fläche, bekommt es den ersten freien Platz. Gibt ein neues Layout zurück.
 */
export function pushDown(layout, cols = CANVAS_MAX, gap = 0) {
  const out = new Map();
  const moved = new Set();
  // Abstand gilt für verschobene Elemente (zu allen) und zu verschobenen; was vorher schon (auch ohne Abstand)
  // nebeneinander lag, bleibt so
  const hits = (id, r) => {
    const near = grow(r, gap);
    const mine = moved.has(id);
    return [...out].filter(([o, p]) => overlaps(p, mine || moved.has(o) ? near : r)).map(([o]) => o);
  };
  for (const id of readingOrder(layout)) {
    const r = { ...layout.get(id) };
    for (let hit = hits(id, r); hit.length; hit = hits(id, r)) {
      r.y = Math.max(...hit.map((h) => out.get(h).y + out.get(h).h)) + gap;
      moved.add(id);
    }
    if (!inCanvas(r)) {
      const free = findFree(out, r.w, r.h, cols, 0, gap) ?? findFree(out, r.w, r.h, cols);
      if (!free) continue; // Fläche voll: kann praktisch nicht vorkommen (400 × 400 Zellen)
      Object.assign(r, free);
    }
    out.set(id, r);
  }
  return out;
}

/** Unter diesem Faktor wird bei „An Breite anpassen“ neu angeordnet statt gestaucht (z. B. PC-Anordnung aufs Handy). */
const REFLOW_FACTOR = 0.6;

/**
 * Neu anordnen für eine viel schmalere Fläche: etwa in Lesereihenfolge nacheinander auf den ersten freien Platz (ab
 * der Zeile des vorigen Elements, damit die Reihenfolge bleibt), mit GAP Abstand. Buttons in der Größe der
 * automatischen Anordnung (am Handy zwei je Reihe), Panels in ihrer Standardgröße, Überschriften und waagerechte
 * Linien über die ganze Breite (Höhe bleibt), senkrechte Linien behalten ihre Länge.
 */
function reflow(layout, kindOf, cols) {
  const out = new Map();
  let fromY = 0;
  // Panels zählen mit ihrer unteren Kante: Buttons und Überschriften neben einem hohen Panel (z. B. der
  // Rückmeldung rechts) kommen vor ihm, statt einzeln unter ihm zu landen
  const isPanel = (id) => !['button', 'heading', 'line'].includes(kindOf(id));
  const key = (id) => {
    const p = layout.get(id);
    return isPanel(id) ? p.y + p.h - 1 : p.y;
  };
  const order = [...layout.keys()].sort((a, b) => key(a) - key(b) || layout.get(a).x - layout.get(b).x);
  for (const id of order) {
    const p = layout.get(id);
    const kind = kindOf(id);
    let size;
    if (kind === 'button') size = tileFor(cols);
    else if (kind === 'heading') size = clampSize(kind, cols, p.h);
    else if (kind === 'line') size = p.w === 1 && p.h > 1 ? { w: 1, h: p.h } : clampSize(kind, cols, 1);
    else {
      const d = defaultSize(kind, cols);
      size = { w: Math.min(d.w, Math.max(limitsOf(kind).minW, cols)), h: d.h };
    }
    const spot = findFree(out, size.w, size.h, cols, fromY, GAP) ?? findFree(out, size.w, size.h, cols, 0, GAP) ?? findFree(out, size.w, size.h, cols);
    if (!spot) continue; // Fläche voll: kann praktisch nicht vorkommen
    out.set(id, spot);
    fromY = spot.y;
  }
  return out;
}

/**
 * „An Breite anpassen“: x und Breite aller Elemente im Verhältnis cols / genutzte Breite strecken bzw. stauchen
 * (eingerastet, Grenzen je Art), Höhen bleiben. Abstände von mindestens GAP zwischen Elementen bleiben erhalten
 * (Buttons berühren sich danach nicht). Was danach überlappt, rutscht mit Abstand nach unten (pushDown). Wird
 * stark gestaucht (Faktor unter REFLOW_FACTOR oder so schmal, dass keine zwei normalen Buttons nebeneinander
 * passen), wird neu angeordnet (reflow). kindOf(id) liefert die Art eines Elements.
 */
export function fitWidth(layout, kindOf, cols) {
  cols = Math.max(1, Math.min(CANVAS_MAX, Math.floor(cols) || 0));
  const used = extent(layout).w;
  if (!used) return new Map(layout);
  if (cols < used && (cols / used < REFLOW_FACTOR || cols < 2 * TILE.w + GAP)) return reflow(layout, kindOf, cols);
  // Jedes Element samt Abstand rechts davon skalieren: Was vorher GAP Abstand hatte, behält ihn
  const f = (cols + GAP) / (used + GAP);
  const scaled = new Map();
  for (const [id, p] of layout) {
    const kind = kindOf(id);
    let x = Math.round(p.x * f);
    const right = Math.round((p.x + p.w + GAP) * f) - GAP;
    let size;
    if (kind === 'line' && p.w === 1) size = { w: 1, h: p.h }; // senkrechte Linie bleibt 1 Zelle breit
    else size = clampSize(kind, Math.max(1, right - x), kind === 'line' ? 1 : p.h);
    if (x + size.w > cols) x = Math.max(0, cols - size.w);
    scaled.set(id, { x, y: p.y, ...size });
  }
  return pushDown(scaled, cols, GAP);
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
