// Grundbausteine der Deck-Kacheln (Text, Balken, Ringe, Schleier). Rein: Daten rein, SVG-Text raus. Kein DOM, kein Netz, kein Senden.
//
// So wird eine Kachel gezeichnet (Anbindung an Seite und Telemetrie liegt außerhalb):
//   1. Einmal je Seite DEFS ins Dokument setzen und web/deck.css laden (Schrift, Bewegung).
//   2. inner = <Zeichenfunktion>(daten, { compact })    aus tiles.js, instruments.js oder fields.js
//   3. element.innerHTML = face(inner, { veil, compact })    nur wenn sich der Text geändert hat
// compact: isCompact(Kachelgröße in px). Nebentexte entfallen dann, statt unlesbar klein zu werden. Was sie sagen, gehört in
// den zugänglichen Namen der Kachel (das SVG selbst ist aria-hidden).
// veil: null | 'stale' | 'offline' | 'dead' | 'inop' | 'passphrase'. Seite, Ordner und Status bekommen nie einen Schleier.
// Maße sind Kachel-Einheiten (144 x 144). Alles, was von außen kommt, läuft durch text() (maskiert) oder num() (Zahl).
import { COLORS as C, COMPACT_BELOW } from './tokens.js';
import { ICONS } from './icons.js';
import { advance } from './metrics.js';

/** Versalhöhe der Beschriftung bzw. der Ziffern als Anteil der Schriftgröße. */
export const CAP = 0.74;
export const DIGIT_CAP = 0.7;
/** Kleinste Schrift im kleinen Raster: 18 Einheiten sind bei 86 px knapp 11 px. */
const COMPACT_MIN = 18;

export const isCompact = (tilePx) => tilePx < COMPACT_BELOW;
export const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
export const clamp01 = (v) => (isNum(v) ? Math.max(0, Math.min(1, v)) : 0);
/** Zahl für ein SVG-Attribut, höchstens zwei Nachkommastellen. */
export const num = (v) => +(+v).toFixed(2) || 0;
/** Eintrag einer Tabelle, sonst fallback. Geerbte Namen wie "constructor" zählen nicht. */
export const pick = (table, key, fallback) => (typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : fallback);

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
// Steuerzeichen und Zeichen, die die Schreibrichtung umkehren
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;
export const clean = (s) => String(s ?? '').replace(CONTROL, '');
export const esc = (s) => clean(s).replace(/[&<>"']/g, (c) => ENTITIES[c]);

const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
/** Farbe a, um den Anteil t nach b verschoben. */
export const mix = (a, b, t) => {
  const to = rgb(b);
  return `#${rgb(a).map((v, i) => Math.round(v + (to[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
};

// ---------- Text ----------
export const widthOf = (t, size = 1) => [...t].reduce((w, c) => w + advance(c), 0) * size;

/** In Schritten von 0,5 bis min verkleinern, erst dann mit "…" kürzen. */
export function fit(raw, room, max, min) {
  const t = clean(raw);
  let size = max;
  while (size > min && widthOf(t, size) > room) size -= 0.5;
  if (widthOf(t, size) <= room) return { t, size };
  const chars = [...t];
  while (chars.length > 1 && widthOf(`${chars.join('')}…`, size) > room) chars.pop();
  return { t: `${chars.join('').trimEnd()}…`, size };
}

// Die Schrift hat keine Tabellenziffern. Damit ein Wert nicht springt, steht jedes Zeichen einzeln in einer gleich breiten Zelle.
const DIGIT = Math.max(...[...'0123456789'].map(advance));
const cell = (c) => (/\d/.test(c) ? DIGIT : advance(c));
const isNumeric = (t) => /\d/.test(t) && !/[A-Z]{3}/i.test(t);
const cellWidth = (t) => [...t].reduce((w, c) => w + cell(c), 0);

/** Wie fit, aber eine Zahl wird nicht gekürzt, solange sie mit 10 Einheiten noch passt: Eine halbe Zahl wäre falsch. */
export function fitValue(raw, room, max, min) {
  const t = clean(raw);
  if (!isNumeric(t)) return fit(t, room, max, min);
  let size = max;
  while (size > 10 && cellWidth(t) * size > room) size -= 0.5;
  return cellWidth(t) * size <= room ? { t, size } : fit(t, room, size, size);
}

const attrs = (o) => Object.entries(o).map(([k, v]) => ` ${k}="${v}"`).join('');
/** extra: feste Attribute aus diesem Ordner, nie Daten von außen. */
export const text = (t, x, y, size, fill, { anchor = 'middle', ...extra } = {}) =>
  `<text x="${num(x)}" y="${num(y)}" font-size="${num(size)}" fill="${fill}" text-anchor="${anchor}"${attrs(extra)}>${esc(t)}</text>`;

/** Wert aus fitValue, um x zentriert. */
export function valueText(f, x, y, fill, extra = {}) {
  if (!isNumeric(f.t)) return text(f.t, x, y, f.size, fill, extra);
  let at = x - (cellWidth(f.t) * f.size) / 2;
  const xs = [...f.t].map((c) => {
    const w = cell(c) * f.size;
    at += w;
    return num(at - w / 2);
  });
  return `<text x="${xs.join(' ')}" y="${num(y)}" font-size="${num(f.size)}" fill="${fill}" text-anchor="middle"${attrs(extra)}>${esc(f.t)}</text>`;
}

/** Beschriftung oben. h: Höhe, darunter 10 Einheiten Luft lassen. */
export function heading(t, { room = 112, max = 32, x = 72, compact = false } = {}) {
  const f = fit(t, room, max, compact ? COMPACT_MIN : 14);
  return { h: f.size * CAP, svg: text(f.t, x, 16 + f.size * CAP, f.size, C.label) };
}
/** Beschriftung in einer Rahmen-Kachel: feste Grundlinie, schmalerer Platz. */
export const framedHeading = (t, y, size, room = 100) => {
  const f = fit(t, room, size, COMPACT_MIN);
  return text(f.t, 72, y, f.size, C.label);
};
/** Nebentext: entfällt im kleinen Raster. */
export const aside = (compact, ...args) => (compact ? '' : text(...args));

// ---------- Flächen ----------
export const rect = (x, y, w, h, rx, fill, extra = {}) =>
  (w > 0 && h > 0 ? `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" rx="${num(rx)}" fill="${fill}"${attrs(extra)}/>` : '');
export const ground = (fill = C.ground) => `<rect width="144" height="144" fill="${fill}"/>`;

/** Rahmen: 8 Einheiten Abstand, w breit. */
export const ring = (w, stroke, extra = {}) =>
  `<rect x="${8 + w / 2}" y="${8 + w / 2}" width="${128 - w}" height="${128 - w}" rx="${20 - w / 2}" fill="none" stroke="${stroke}" stroke-width="${w}"${attrs(extra)}/>`;
/** Gestrichelt: nicht vorhanden oder kein Wert. */
export const dashedRing = () => ring(3, C.absent, { 'stroke-dasharray': '9 7' });
/** Umlaufendes Segment (25 %): in Bewegung. */
export const trace = (color, w = 4, reverse = false) =>
  ring(w, color, { 'stroke-opacity': 0.18 }) + ring(w, color, { pathLength: 100, 'stroke-dasharray': '25 75', class: `dk-spin${reverse ? ' dk-reverse' : ''}` });

export const icon = (id, x, y, size, color) =>
  `<g transform="translate(${x} ${y}) scale(${num(size / 24)})" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="square" stroke-linejoin="miter">${pick(ICONS, id, ICONS.dot)}</g>`;
export const padlock = (x, y, scale) =>
  `<g transform="translate(${x} ${y}) scale(${scale})"><rect x="3" y="10" width="18" height="12" rx="2" fill="${C.lock}"/><path d="M7 10V7a5 5 0 0 1 10 0v3" fill="none" stroke="${C.lock}" stroke-width="3"/></g>`;

export const bar = (x, y, w, h, ratio, color, track = C.track) =>
  rect(x, y, w, h, 4, track) + rect(x + 3, y + 3, Math.round((w - 6) * clamp01(ratio)), h - 6, 3, color);
/** Senkrechter Balken aus Segmenten, von unten gefüllt. */
export function segments(x, y, w, h, ratio, color, count = 10) {
  const gap = 3;
  const size = (h - gap * (count - 1)) / count;
  const lit = Math.round(clamp01(ratio) * count);
  return Array.from({ length: count }, (_, i) => rect(x, y + h - i * (size + gap) - size, w, size, 2, i < lit ? color : C.track)).join('');
}

// ---------- Schwellen ----------
/** 'ok' | 'warning' | 'danger' | 'critical'. low/high: { warning, danger, critical } in der Einheit von value. */
export function bandOf(value, { low, high } = {}) {
  if (!isNum(value)) return 'ok';
  return ['critical', 'danger', 'warning'].find((b) => value <= (low?.[b] ?? -Infinity) || value >= (high?.[b] ?? Infinity)) ?? 'ok';
}
export const BAND_COLOR = { ok: C.value, warning: C.caution, danger: C.danger, critical: C.danger };

/** Rahmen-Kachel ohne Wert: gestrichelt, "—". Für Instrumente, deren Feld fehlt. word: Grund, entfällt im kleinen Raster. */
export const noData = (label, { compact = false, word = 'NO DATA' } = {}) =>
  ground() + dashedRing() + framedHeading(label, 38, 22) + text('—', 72, 86, 34, C.absentText) + aside(compact, word, 72, 112, 18, C.absentText);

// ---------- Schleier und Hülle ----------
const ID = { bezel: 'dk-bezel', glow: 'dk-glow', cap: 'dk-cap', fade: 'dk-fade', halo: 'dk-halo', scan: 'dk-scan', screen: 'dk-screen' };
// Monitor-Anzeige (monitor.js): Zeilenraster und Schirmverlauf, von Hand in monitor.js als dk-scan und dk-screen angesprochen
export const ref = (name) => `url(#${ID[name]})`;
/** Gemeinsame Definitionen, einmal je Dokument. Die Kacheln selbst enthalten keine IDs. */
export const DEFS = '<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs>'
  + `<clipPath id="${ID.bezel}"><rect x="8" y="8" width="128" height="128" rx="20"/></clipPath>`
  + `<filter id="${ID.glow}" x="-50%" y="-200%" width="200%" height="500%"><feGaussianBlur stdDeviation="3"/></filter>`
  + `<filter id="${ID.halo}" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur in="SourceGraphic" stdDeviation="2.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`
  + `<linearGradient id="${ID.cap}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${mix(C.capTop, C.capBottom, 0.45)}"/><stop offset="1" stop-color="${mix(C.capBottom, C.black, 0.15)}"/></linearGradient>`
  + `<linearGradient id="${ID.fade}-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>`
  + `<mask id="${ID.fade}" maskContentUnits="objectBoundingBox"><rect width="1" height="1" fill="url(#${ID.fade}-g)"/></mask>`
  + '<pattern id="dk-scan" width="144" height="3.5" patternUnits="userSpaceOnUse"><rect width="144" height="1.4" fill="#000" fill-opacity=".34"/></pattern>'
  + `<linearGradient id="dk-screen" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${mix(C.face, C.accent, 0.1)}"/><stop offset="1" stop-color="${mix(C.well, C.black, 0.4)}"/></linearGradient>`
  + '</defs></svg>';

/** Band unten in der Kachel (STALE, OFFLINE, LOADING). Im kleinen Raster größer, weil es den Zustand sagt. */
export function band(word, color = C.label, compact = false) {
  const size = compact ? 21 : 18;
  return `<g clip-path="${ref('bezel')}">${rect(8, 106, 128, 30, 0, C.veilBand)}${rect(8, 105, 128, 2, 0, C.veilLine)}</g>`
    + text(word, 73, compact ? 128.5 : 127, size, color, { 'letter-spacing': 2 });
}

const VEILS = {
  dead: (inner) => `<g class="dk-still">${inner}</g><rect width="144" height="144" fill="${C.deadTint}" style="mix-blend-mode:multiply"/><rect width="144" height="144" fill="${C.deadShade}" opacity=".3"/>${ring(4, C.deadRim)}`,
  passphrase: () => ground(C.passphrase) + ring(6, C.lock) + padlock(44, 22, 2.35) + text('PASSPHRASE', 72, 112, 23, C.passphraseText),
  inop: () => ground(C.inop) + ring(8, C.danger) + text('INOP', 72, 88, 42, C.inopText),
};
const frozen = (word) => (inner, compact) => `<g class="dk-veil">${inner}</g>${band(word, C.veilText, compact)}`;
VEILS.stale = frozen('STALE');
VEILS.offline = frozen('OFFLINE');

/** Fertiges SVG. Ein unbekannter Schleier zählt als offline: Lieber zu wenig zeigen als einen alten Wert für echt ausgeben. */
export function face(inner, { veil = null, compact = false } = {}) {
  const body = veil ? pick(VEILS, veil, VEILS.offline)(inner, compact) : inner;
  return `<svg class="dk-face" viewBox="0 0 144 144" aria-hidden="true" focusable="false">${body}</svg>`;
}
