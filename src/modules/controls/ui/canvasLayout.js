// Freie Anordnung der Controls-Seite: reine Rechenfunktionen ohne DOM (in Node testbar).
// Ein Layout ist eine Map id -> { x, y, w, h } in Rasterzellen (0-basiert, Zelle = CELL Pixel im Quadrat).
// Elemente: [{ id, kind }] mit kind 'button' | 'log' | 'telemetry' | 'ship'. IDs: buttonKey(Button-ID) bzw. PANEL_IDS.
// Die Grenzen müssen zu src/modules/controls/canvas.ts passen (der Server prüft genauso).

/** IDs der festen Elemente; beginnen mit "@", damit keine Button-ID mit ihnen zusammenfällt (wie im Server). */
export const PANEL_IDS = { log: '@log', telemetry: '@telemetry', ship: '@ship' };
/** Schlüssel eines Buttons in der Anordnung: seine ID, mit zusätzlichem "@" falls sie selbst mit "@" beginnt. */
export const buttonKey = (id) => (id.startsWith('@') ? `@${id}` : id);

/** Kantenlänge einer Zelle in Pixeln. */
export const CELL = 24;
/** Größte Ausdehnung in Zellen (x + w und y + h). */
export const CANVAS_MAX = 400;
/** Kleinste und größte Größe je Elementart. Panels: Rückmeldung, Telemetrie, Schiff. */
export const LIMITS = {
  button: { minW: 4, minH: 3, maxW: 80, maxH: 60 },
  panel: { minW: 8, minH: 6, maxW: 80, maxH: 60 },
};
/** Standardgröße eines Buttons (etwa so groß wie bisher: 192 × 144 px). */
export const TILE = { w: 8, h: 6 };
/** Breite der Rückmeldung, wenn sie rechts neben den Buttons steht (312 px, wie bisher 300 px). */
export const LOG_W = 13;
/** Abstand zwischen Elementen der automatischen Anordnung. */
export const GAP = 1;

export const limitsOf = (kind) => (kind === 'button' ? LIMITS.button : LIMITS.panel);

/** Pixel in ganze Zellen (auf die nächste Zelle gerundet). */
export function snap(px) {
  const n = Math.round(px / CELL);
  return n === 0 ? 0 : n; // kein -0
}

export const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Innerhalb der Fläche: nicht links/oberhalb, nicht über CANVAS_MAX hinaus. */
export const inCanvas = (r) => r.x >= 0 && r.y >= 0 && r.x + r.w <= CANVAS_MAX && r.y + r.h <= CANVAS_MAX;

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

/** Größe auf die Grenzen der Elementart begrenzen. */
export function clampSize(kind, w, h) {
  const l = limitsOf(kind);
  return { w: Math.min(l.maxW, Math.max(l.minW, w)), h: Math.min(l.maxH, Math.max(l.minH, h)) };
}

/** Gültiger Eintrag für diese Elementart (ganze Zahlen, Größe in den Grenzen, in der Fläche)? */
export function isValidRect(r, kind) {
  if (!r || typeof r !== 'object' || ![r.x, r.y, r.w, r.h].every(Number.isInteger)) return false;
  const l = limitsOf(kind);
  return r.w >= l.minW && r.h >= l.minH && r.w <= l.maxW && r.h <= l.maxH && inCanvas(r);
}

/** Verschieben um dx/dy Pixel (eingerastet). Prüft nichts, siehe canPlace. */
export function moveRect(orig, dx, dy) {
  return { x: orig.x + snap(dx), y: orig.y + snap(dy), w: orig.w, h: orig.h };
}

/** Größe ändern an Kante 'e' (rechts), 's' (unten) oder 'se' (Ecke); auf die Grenzen der Art begrenzt. */
export function resizeRect(orig, kind, edge, dx, dy) {
  const w = edge.includes('e') ? orig.w + snap(dx) : orig.w;
  const h = edge.includes('s') ? orig.h + snap(dy) : orig.h;
  return { x: orig.x, y: orig.y, ...clampSize(kind, w, h) };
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
 * Erster freier Platz für ein w×h-Rechteck, zeilenweise von oben links, innerhalb von cols Spalten
 * (ist das Rechteck breiter als cols, dann ganz links). null, wenn die Fläche voll ist.
 */
export function findFree(layout, w, h, cols) {
  const lastX = Math.max(0, Math.min(cols, CANVAS_MAX) - w);
  for (let y = 0; y + h <= CANVAS_MAX; y++) {
    for (let x = 0; x <= lastX; x++) {
      const r = { x, y, w, h };
      const hit = collisions(layout, r);
      if (hit.length === 0) return r;
      // Hinter das störende Element springen (spart Prüfungen)
      x = Math.max(...hit.map((id) => layout.get(id).x + layout.get(id).w)) - 1;
    }
  }
  return null;
}

/** Standardgröße eines Elements für die automatische Platzierung (cols: verfügbare Breite in Zellen). */
export function defaultSize(kind, cols) {
  const wide = Math.max(LIMITS.panel.minW, Math.min(cols, 48));
  if (kind === 'button') return { ...TILE };
  if (kind === 'log') return clampSize('log', LOG_W, 16);
  if (kind === 'telemetry') return clampSize(kind, wide, wide >= 40 ? 14 : 20);
  return clampSize(kind, wide, 16); // ship
}

/** Instrumente und Schiff nebeneinander, wenn jedes mindestens so viele Zellen breit wird. */
export const SIDE_BY_SIDE_W = 20;

/**
 * Automatische Anordnung für eine Fläche mit cols Spalten: oben links die Buttons in Reihen (TILE, 1 Zelle
 * Abstand), damit sie ohne Scrollen sichtbar sind; darunter Instrumente und Schiff (nebeneinander, wenn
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

  const perRow = Math.max(1, Math.floor((left + GAP) / (TILE.w + GAP)));
  buttons.forEach((b, i) => {
    const col = i % perRow;
    const row = Math.floor(i / perRow);
    layout.set(b.id, { x: col * (TILE.w + GAP), y: row * (TILE.h + GAP), w: TILE.w, h: TILE.h });
  });
  if (buttons.length) y += Math.ceil(buttons.length / perRow) * (TILE.h + GAP);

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
 * Vollständiges Layout: gespeicherte Positionen (sofern gültig und frei), fehlende Elemente
 * (z. B. ein neuer Button nach einem Update) auf den ersten freien Platz. Ist nichts gespeichert,
 * gilt die automatische Anordnung. Unbekannte IDs in saved werden ignoriert.
 */
export function completeLayout(elements, saved, cols) {
  const layout = new Map();
  for (const e of elements) {
    const p = saved?.[e.id];
    if (!isValidRect(p, e.kind)) continue;
    const r = { x: p.x, y: p.y, w: p.w, h: p.h };
    if (collisions(layout, r).length === 0) layout.set(e.id, r);
  }
  if (layout.size === 0) return autoLayout(elements, cols);
  for (const e of elements) {
    if (layout.has(e.id)) continue;
    const s = defaultSize(e.kind, cols);
    const free = findFree(layout, s.w, s.h, Math.max(cols, extent(layout).w));
    if (free) layout.set(e.id, free);
  }
  return layout;
}

/** Element-IDs in Lesereihenfolge (oben nach unten, links nach rechts). */
export function readingOrder(layout) {
  return [...layout].sort(([, a], [, b]) => a.y - b.y || a.x - b.x).map(([id]) => id);
}

// ---- Geräte-ID ----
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
