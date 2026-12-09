// Button-Gestaltung (experimentell, controls.buttonStyle): Farben für Fläche, Rand, Symbol und Text, Randstärke,
// Randstil und Leuchten. Dieselbe Datei läuft im Browser (Button-Dialog, Darstellung) und auf dem Server (Prüfung in
// buttons.ts), wie shapeGeometry.js.
//
// Modell (am Button in buttons-<profil>.json, alle Felder optional, fehlend = Standardaussehen):
//   { face, edge, icon, text: "#rrggbb", border: { width: none|thin|medium|thick, line: solid|dashed|dotted, glow } }
// Normalform: Farben klein geschrieben, feste Reihenfolge, Standardrand (thin, solid, ohne Leuchten) weggelassen,
// bei width none weder line noch glow, leere Gestaltung = null. So vergleichen Server und Client per JSON-Text.
//
// Darstellung (web/shell.css, Abschnitt „Button-Gestaltung“): Alle Farben kommen als CSS-Variablen (--st-*, styleVars)
// an den Knopf; die Zustände (gedrückt, Fokus, Fehler, nicht verfügbar, Anordnen) überschreiben sie. Fläche,
// Rand und Leuchten zeichnet ein SVG aus demselben Umriss wie der clip-path des Knopfs (outlinePath). Der Rand liegt mit
// doppelter Breite mittig auf dem Umriss, der Clip schneidet die äußere Hälfte ab: sichtbar bleibt genau die gewählte
// Stärke, nach innen. Ebenso das Leuchten. Nichts ragt aus dem Umriss, also nichts aus den belegten Zellen.
import { scaledPolygon } from './shapeGeometry.js';

/** Farbfelder des Modells (Reihenfolge = Normalform). */
export const STYLE_COLORS = ['face', 'edge', 'icon', 'text'];
/** Deutsche Namen der Farbfelder (Meldungen, Dialog). */
export const COLOR_NAMES = { face: 'Fläche', edge: 'Rand', icon: 'Symbol', text: 'Text' };
/** Sichtbare Randstärke in px (nach innen). */
export const BORDER_WIDTHS = { none: 0, thin: 1, medium: 2, thick: 4 };
export const BORDER_LINES = ['solid', 'dashed', 'dotted'];
/** Standardrand ohne Angabe: 1 px, durchgezogen, ohne Leuchten. */
export const DEFAULT_BORDER = { width: 'thin', line: 'solid', glow: false };
const BORDER_KEYS = ['width', 'line', 'glow'];
const STYLE_KEYS = [...STYLE_COLORS, 'border'];
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Palette (12 Farben, abgestimmt auf die Black-Halo-Farben; Kontrast gemessen gegen --bg #0e1012 und --s1 #171a1d).
 * use "face": dunkle Flächen (gegen den Hintergrund trägt dann der Rand), "accent": helle Farben für Rand, Symbol und
 * Text (alle ab 4,4:1 gegen --s1). Amber/Orange fehlt absichtlich: Es ist die Farbe für „gedrückt“.
 */
export const PALETTE = [
  { name: 'Graphit', hex: '#2b3036', use: 'face' },
  { name: 'Nachtblau', hex: '#1b2a41', use: 'face' },
  { name: 'Tannengrün', hex: '#1f3a2c', use: 'face' },
  { name: 'Weinrot', hex: '#4a1d24', use: 'face' },
  { name: 'Weiß', hex: '#ece9e2', use: 'accent' },
  { name: 'Silber', hex: '#aeb2b5', use: 'accent' },
  { name: 'Gelb', hex: '#f5d547', use: 'accent' },
  { name: 'Grün', hex: '#4cc96f', use: 'accent' },
  { name: 'Türkis', hex: '#2fc4b2', use: 'accent' },
  { name: 'Himmelblau', hex: '#4fb3ff', use: 'accent' },
  { name: 'Violett', hex: '#a98bff', use: 'accent' },
  { name: 'Rot', hex: '#e5484d', use: 'accent' },
];

/** Farben der Oberfläche, gegen die geprüft wird (wie :root in web/shell.css). */
export const BASE = { bg: '#0e1012', face: '#171a1d', edge: '#454c53', text: '#ece9e2', amber: '#ff8f1f' };
/** Helle und dunkle Tinte für Text auf einer eigenen Fläche (autoInk). */
const INK_LIGHT = '#ece9e2';
const INK_DARK = '#0e1012';

/** Grenzwerte der Hinweise (WCAG-Kontrast bzw. Abstand in OKLab). */
export const MIN_TEXT_CONTRAST = 4.5;
export const MIN_ICON_CONTRAST = 3;
export const MIN_EDGE_CONTRAST = 1.5;
export const MIN_FACE_CONTRAST = 1.2;
export const MIN_PRESSED_DISTANCE = 0.08;

/**
 * Umriss der Standardformen in px, gleich wie ihr clip-path in web/shell.css (.key, .key[data-shape=…]): Ecke unten
 * rechts (eckig) und Schräge (schraeg) 18 px, Rundung (abgerundet) 16 px, rund = Langloch mit halber kurzer Seite.
 */
export const CHAMFER_PX = 18;
export const SLANT_PX = 18;
export const ROUND_PX = 16;

const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined;
const short = (k) => String(k).slice(0, 16);
export const isHexColor = (v) => typeof v === 'string' && HEX_RE.test(v);

/**
 * Wert im Textfeld, wenn im Dialog „Eigene“ gewählt wird: der eingetippte Text, ohne ihn die Farbe, die das Farbfeld
 * daneben schon zeigt (picked, kleingeschrieben). So gilt immer, was zu sehen ist.
 */
export const customColorText = (typed, picked) => (typed.trim() ? typed : isHexColor(picked?.toLowerCase()) ? picked.toLowerCase() : typed);

/** Meldung bei falscher Farbe (auch für das Textfeld im Dialog). */
export const colorError = (k) => `Farbe für ${COLOR_NAMES[k]} muss im Format #rrggbb sein (z. B. #4fb3ff)`;

/** Normalform aus geprüften Teilen (Standardrand weg, bei none nur width, leer = null). */
function normalForm(colors, border) {
  const out = {};
  for (const k of STYLE_COLORS) if (colors[k]) out[k] = colors[k];
  if (border) {
    const b = { width: border.width ?? DEFAULT_BORDER.width, line: border.line ?? DEFAULT_BORDER.line, glow: border.glow ?? DEFAULT_BORDER.glow };
    if (b.width === 'none') out.border = { width: 'none' };
    else if (b.width !== DEFAULT_BORDER.width || b.line !== DEFAULT_BORDER.line || b.glow !== DEFAULT_BORDER.glow) out.border = b;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * Prüft eine Gestaltung streng (POST/PATCH, Dialog). null, undefined und {} = keine Gestaltung. Farbfelder mit null
 * gelten als Standard. Gibt { style } (Normalform oder null) oder { error } (deutsche Meldung) zurück.
 */
export function checkStyle(raw) {
  if (raw === null || raw === undefined) return { style: null };
  if (!isObj(raw)) return { error: 'Gestaltung muss ein Objekt sein' };
  const extra = Object.keys(raw).filter((k) => !STYLE_KEYS.includes(k));
  if (extra.length) {
    const names = extra.slice(0, 3).map((k) => `„${short(k)}“`).join(', ');
    return { error: `Gestaltung: ${extra.length === 1 ? 'unbekanntes Feld' : 'unbekannte Felder'} ${names}` };
  }
  const colors = {};
  for (const k of STYLE_COLORS) {
    if (!has(raw, k) || raw[k] === null) continue;
    if (!isHexColor(raw[k])) return { error: colorError(k) };
    colors[k] = raw[k].toLowerCase();
  }
  let border = null;
  if (has(raw, 'border') && raw.border !== null) {
    const b = raw.border;
    if (!isObj(b)) return { error: 'Rand muss ein Objekt sein' };
    const bad = Object.keys(b).filter((k) => !BORDER_KEYS.includes(k));
    if (bad.length) {
      const names = bad.slice(0, 3).map((k) => `„${short(k)}“`).join(', ');
      return { error: `Rand: ${bad.length === 1 ? 'unbekanntes Feld' : 'unbekannte Felder'} ${names}` };
    }
    border = {};
    if (has(b, 'width')) {
      if (!Object.prototype.hasOwnProperty.call(BORDER_WIDTHS, b.width) || typeof b.width !== 'string') return { error: 'Randstärke muss none, thin, medium oder thick sein' };
      border.width = b.width;
    }
    if (has(b, 'line')) {
      if (!BORDER_LINES.includes(b.line)) return { error: 'Randstil muss solid, dashed oder dotted sein' };
      border.line = b.line;
    }
    if (has(b, 'glow')) {
      if (typeof b.glow !== 'boolean') return { error: 'Leuchten muss true oder false sein' };
      border.glow = b.glow;
    }
  }
  return { style: normalForm(colors, border) };
}

/**
 * Nachsichtig (Laden der Datei): Ungültige Felder fallen einzeln weg, der Rest bleibt. Gibt { style, dropped } zurück;
 * dropped: deutsche Namen der verworfenen Felder (leer, wenn alles gültig war).
 */
export function sanitizeStyle(raw) {
  if (raw === null || raw === undefined) return { style: null, dropped: [] };
  if (!isObj(raw)) return { style: null, dropped: ['Gestaltung'] };
  const dropped = [];
  const colors = {};
  for (const k of Object.keys(raw)) if (!STYLE_KEYS.includes(k)) dropped.push(`„${short(k)}“`);
  for (const k of STYLE_COLORS) {
    if (!has(raw, k) || raw[k] === null) continue;
    if (isHexColor(raw[k])) colors[k] = raw[k].toLowerCase();
    else dropped.push(COLOR_NAMES[k]);
  }
  let border = null;
  if (has(raw, 'border') && raw.border !== null) {
    const b = raw.border;
    if (!isObj(b)) dropped.push('Rand');
    else {
      border = {};
      for (const k of Object.keys(b)) if (!BORDER_KEYS.includes(k)) dropped.push(`Rand „${short(k)}“`);
      if (has(b, 'width')) {
        if (typeof b.width === 'string' && Object.prototype.hasOwnProperty.call(BORDER_WIDTHS, b.width)) border.width = b.width;
        else dropped.push('Randstärke');
      }
      if (has(b, 'line')) {
        if (BORDER_LINES.includes(b.line)) border.line = b.line;
        else dropped.push('Randstil');
      }
      if (has(b, 'glow')) {
        if (typeof b.glow === 'boolean') border.glow = b.glow;
        else dropped.push('Leuchten');
      }
    }
  }
  return { style: normalForm(colors, border), dropped };
}

/** Schlüssel zum Vergleich zweier Gestaltungen (Normalform oder null). */
export const styleKey = (style) => JSON.stringify(style ?? null);

// ---- Farbe und Kontrast ----

const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const luminance = (hex) => {
  const [r, g, b] = rgbOf(hex).map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG-Kontrast (1 bis 21) zweier Farben #rrggbb. */
export function contrast(a, b) {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
function oklab(hex) {
  const [r, g, b] = rgbOf(hex).map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
/** Abstand zweier Farben in OKLab (0 = gleich; ab etwa 0,08 deutlich verschieden). */
export function oklabDistance(a, b) {
  const x = oklab(a);
  const y = oklab(b);
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}
/** Text auf einer eigenen Fläche: helle oder dunkle Tinte, je nachdem, was mehr Kontrast hat. */
export const autoInk = (face) => (contrast(INK_LIGHT, face) >= contrast(INK_DARK, face) ? INK_LIGHT : INK_DARK);

/**
 * Wirksame Farben nach der Automatik (Bezug der Hinweise und der Darstellung): Fläche ohne Angabe = --s1; Text ohne
 * Angabe auf eigener Fläche = autoInk; Symbol ohne Angabe bleibt Amber, außer es hebt sich (unter 3:1) nicht von der
 * Fläche ab, dann autoInk; Rand ohne Angabe = --line-strong.
 */
export function effectiveColors(style) {
  const s = style ?? {};
  const face = s.face ?? BASE.face;
  const ink = s.face ? autoInk(s.face) : null;
  const iconAuto = !s.icon && s.face && contrast(BASE.amber, s.face) < MIN_ICON_CONTRAST ? ink : null;
  return {
    face,
    edge: s.edge ?? BASE.edge,
    text: s.text ?? ink ?? BASE.text,
    icon: s.icon ?? iconAuto ?? BASE.amber,
    ink,
    iconAuto,
  };
}

const fmtRatio = (v) => (Math.floor(v * 10) / 10).toFixed(1).replace('.', ',');

/** Hinweise zur Lesbarkeit (deutsch; Speichern bleibt erlaubt). Palettenflächen mit Automatik lösen keinen aus. */
export function styleWarnings(style) {
  if (!style) return [];
  const c = effectiveColors(style);
  const out = [];
  const text = contrast(c.text, c.face);
  if (text < MIN_TEXT_CONTRAST) out.push(`Text ist auf dieser Fläche schlecht lesbar (Kontrast ${fmtRatio(text)}:1, empfohlen ab 4,5:1).`);
  const ic = contrast(c.icon, c.face);
  if (ic < MIN_ICON_CONTRAST) out.push(`Symbol hebt sich kaum von der Fläche ab (${fmtRatio(ic)}:1, empfohlen ab 3:1).`);
  const width = style.border?.width ?? DEFAULT_BORDER.width;
  if (width !== 'none') {
    if (contrast(c.edge, c.face) < MIN_EDGE_CONTRAST && contrast(c.edge, BASE.bg) < MIN_EDGE_CONTRAST) out.push('Rand ist kaum zu sehen.');
  } else if (contrast(c.face, BASE.bg) < MIN_FACE_CONTRAST) {
    out.push('Ohne Rand hebt sich der Button kaum vom Hintergrund ab.');
  }
  if (style.face && oklabDistance(style.face, BASE.amber) < MIN_PRESSED_DISTANCE) {
    out.push('Fläche ähnelt der Farbe für „gedrückt“; die Rückmeldung beim Drücken ist schwerer zu sehen.');
  }
  return out;
}

// ---- Darstellung ----

/** stroke-dasharray für den sichtbaren Rand (t px nach innen; der Strich ist 2 t breit, halb abgeschnitten). */
export function dashFor(width, line) {
  const t = BORDER_WIDTHS[width] ?? BORDER_WIDTHS.thin;
  if (line === 'dashed') return `${Math.max(4, 3 * t)} ${Math.max(3, 2 * t)}`;
  if (line === 'dotted') return `0 ${Math.max(3, 3 * t)}`;
  return 'none';
}

/**
 * CSS-Variablen für den Knopf (nur gesetzte Werte; Zustände in shell.css überschreiben sie). Leer ohne Gestaltung.
 * --st-face/-hi, --st-edge/-hi, --st-text, --st-ink (Automatik), --st-cap (Tastenkappe), --st-icon, --st-ic-auto,
 * --st-bw (sichtbare Randstärke), --st-dash, --st-glow (1/0).
 */
export function styleVars(style) {
  if (!style) return {};
  const v = {};
  const c = effectiveColors(style);
  if (style.face) {
    v['--st-face'] = style.face;
    v['--st-face-hi'] = `color-mix(in srgb, ${style.face} 88%, #ffffff)`;
  }
  if (style.edge) {
    v['--st-edge'] = style.edge;
    v['--st-edge-hi'] = `color-mix(in srgb, ${style.edge} 75%, #ffffff)`;
  }
  if (style.text) v['--st-text'] = style.text;
  else if (c.ink) v['--st-ink'] = c.ink;
  if (style.text || c.ink) v['--st-cap'] = style.text ?? c.ink;
  if (style.icon) v['--st-icon'] = style.icon;
  else if (c.iconAuto) v['--st-ic-auto'] = c.iconAuto;
  const b = style.border ?? DEFAULT_BORDER;
  v['--st-bw'] = `${BORDER_WIDTHS[b.width]}px`;
  v['--st-dash'] = b.width === 'none' ? 'none' : dashFor(b.width, b.line ?? 'solid');
  v['--st-glow'] = b.glow ? '1' : '0';
  return v;
}

/** Zeichnet der Rand mit runden Enden (gepunktet)? */
export const isDotted = (style) => style?.border?.width !== 'none' && style?.border?.line === 'dotted';

const n = (v) => {
  const r = Math.round(v * 100) / 100;
  return Object.is(r, -0) ? '0' : String(r);
};

/**
 * SVG-Pfad des Umrisses in px (viewBox "0 0 W H"), gleich wie der clip-path des Knopfs. kind: eckig, schraeg, rund,
 * abgerundet oder custom (dann shape: eigene Form, Umriss wie clipPathOf). W, H: Größe des Knopfs in px.
 */
export function outlinePath(kind, W, H, shape = null) {
  if (kind === 'custom' && shape) return `M${scaledPolygon(shape, W, H).map(([x, y]) => `${n(x)} ${n(y)}`).join(' L')} Z`;
  if (kind === 'schraeg') {
    const s = Math.min(SLANT_PX, W / 2);
    return `M${n(s)} 0 L${n(W)} 0 L${n(W - s)} ${n(H)} L0 ${n(H)} Z`;
  }
  if (kind === 'rund' || kind === 'abgerundet') {
    // CSS inset(0 round r): r wird bei zu kleinem Knopf auf die halbe kurze Seite begrenzt (wie border-radius)
    const r = kind === 'rund' ? Math.min(W, H) / 2 : Math.min(ROUND_PX, W / 2, H / 2);
    return `M${n(r)} 0 L${n(W - r)} 0 A${n(r)} ${n(r)} 0 0 1 ${n(W)} ${n(r)} L${n(W)} ${n(H - r)} A${n(r)} ${n(r)} 0 0 1 ${n(W - r)} ${n(H)} L${n(r)} ${n(H)} A${n(r)} ${n(r)} 0 0 1 0 ${n(H - r)} L0 ${n(r)} A${n(r)} ${n(r)} 0 0 1 ${n(r)} 0 Z`;
  }
  const c = Math.min(CHAMFER_PX, W, H);
  return `M0 0 L${n(W)} 0 L${n(W)} ${n(H - c)} L${n(W - c)} ${n(H)} L0 ${n(H)} Z`;
}
