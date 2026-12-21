// Aussehen von Knöpfen und Ordnern: Prüfung, Palette, Schriftfarbe, Klassen und Variablen. Kein DOM.
// Läuft auch auf dem Server (layout.ts), deshalb ohne Importe. Typen: style.d.ts.

export const BORDERS = ['solid', 'dashed', 'striped'];
export const WIDTHS = ['thin', 'medium', 'thick'];
/** Sichtbarer Rand in px nach innen. Je Randart, weil Streifen bei 1 px nicht zu erkennen sind. */
export const THICKNESS = {
  solid: { thin: 1, medium: 3, thick: 6 },
  dashed: { thin: 2, medium: 4, thick: 6 },
  striped: { thin: 4, medium: 6, thick: 8 },
};
/** Orange fehlt absichtlich: Es ist die Farbe für „gedrückt“. */
export const PALETTE = [
  { name: 'Graphit', hex: '#2b3036' },
  { name: 'Nachtblau', hex: '#1b2a41' },
  { name: 'Tannengrün', hex: '#1f3a2c' },
  { name: 'Weinrot', hex: '#4a1d24' },
  { name: 'Weiß', hex: '#ece9e2' },
  { name: 'Silber', hex: '#aeb2b5' },
  { name: 'Gelb', hex: '#f5d547' },
  { name: 'Grün', hex: '#4cc96f' },
  { name: 'Türkis', hex: '#2fc4b2' },
  { name: 'Himmelblau', hex: '#4fb3ff' },
  { name: 'Violett', hex: '#a98bff' },
  { name: 'Rot', hex: '#e5484d' },
];

const FIELDS = ['border', 'width', 'edge', 'glow', 'face', 'charge'];
const HEX = /^#[0-9a-f]{6}$/i;

function choice(raw, name, allowed) {
  if (raw === undefined) return undefined;
  if (!allowed.includes(raw)) throw new Error(`style.${name} muss ${allowed.slice(0, -1).join(', ')} oder ${allowed.at(-1)} sein`);
  return raw === allowed[0] ? undefined : raw; // der erste Wert ist der Standard
}

function color(raw, name) {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || !HEX.test(raw)) throw new Error(`style.${name} muss eine Farbe wie #4fb3ff sein`);
  return raw.toLowerCase();
}

/**
 * Streng geprüft und in Normalform: feste Reihenfolge, Farben klein geschrieben, ohne Standardwerte. Bleibt nichts übrig: undefined.
 * sameLayout vergleicht als JSON-Text und verlässt sich darauf.
 */
export function parseStyle(raw) {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('style muss ein Objekt sein');
  const unknown = Object.keys(raw).find((k) => !FIELDS.includes(k));
  if (unknown !== undefined) throw new Error(`style: unbekanntes Feld „${unknown.slice(0, 16)}“`);
  if (raw.glow !== undefined && typeof raw.glow !== 'boolean') throw new Error('style.glow muss true oder false sein');
  const style = {
    border: choice(raw.border, 'border', BORDERS),
    width: choice(raw.width, 'width', WIDTHS),
    edge: color(raw.edge, 'edge'),
    glow: raw.glow || undefined,
    face: color(raw.face, 'face'),
    charge: color(raw.charge, 'charge'),
  };
  const set = Object.entries(style).filter(([, v]) => v !== undefined);
  return set.length ? Object.fromEntries(set) : undefined;
}

/** Aussehen eines Ordners: wie parseStyle, aber ohne die Farbe beim Aufladen, Ordner laden nicht auf. */
export function parseFolderStyle(raw) {
  if (Object.hasOwn(Object(raw), 'charge')) throw new Error('style: unbekanntes Feld „charge“ (gibt es nur am Knopf)');
  return parseStyle(raw);
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Relative Leuchtdichte nach WCAG. */
function luminance(hex) {
  const [r, g, b] = rgb(hex)
    .map((c) => c / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Kontrastverhältnis zweier Farben nach WCAG, von 1 (gleich) bis 21 (schwarz auf weiß). */
export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Schriftfarbe auf eigenem Hintergrund. Reines Weiß oder Schwarz: Nur damit sind immer mindestens 4,5:1 sicher. */
export function inkOn(hex) {
  const l = luminance(hex);
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.05 ? '#ffffff' : '#000000';
}

const DARK = '#0a0b0d'; // --bg-deep in web/shell.css, dort mischt sich auch das Orange ohne eigene Farbe damit

/** Farbe auf dem Weg von dunkel (0) über hex (1) bis weiß (2). */
function shade(hex, at) {
  const [from, to, share] = at <= 1 ? [DARK, hex, at] : [hex, '#ffffff', at - 1];
  const b = rgb(to);
  return `#${rgb(from).map((v, i) => Math.round(v + (b[i] - v) * share).toString(16).padStart(2, '0')).join('')}`;
}

/** Ab at so weit aufhellen oder abdunkeln, bis die Leuchtdichte zwischen min und max liegt. */
function within(hex, at, min, max) {
  const light = (step) => luminance(shade(hex, step / 100));
  let step = at * 100;
  while (step > 0 && light(step) > max) step--;
  while (step < 200 && light(step) < min) step++;
  return shade(hex, step / 100);
}

/**
 * Farben der Füllung beim Aufladen: line Oberkante, top direkt darunter, fill Rest, still gleichmäßige Tönung ohne Bewegung.
 * Die Grenzen halten die helle Schrift und das Symbol auf jeder Farbe lesbar und die Füllung auf der dunklen Fläche sichtbar.
 */
export const chargeColors = (hex) => ({
  line: within(hex, 1, 0.3, 1),
  top: within(hex, 0.55, 0.07, 0.125),
  fill: within(hex, 0.4, 0.045, 0.072),
  still: within(hex, 0.2, 0.022, 0.04),
});

function chargeVars(hex) {
  const { line, top, fill, still } = chargeColors(hex);
  return { '--look-charge': line, '--look-charge-top': top, '--look-charge-fill': fill, '--look-charge-still': still };
}

/** CSS-Klassen und Variablen zu einem Aussehen in Normalform, ohne Aussehen leer. */
export function lookOf(style) {
  if (!style) return { classes: [], vars: {} };
  const { charge, ...look } = style;
  const charged = charge ? chargeVars(charge) : {};
  if (!Object.keys(look).length) return { classes: [], vars: charged }; // Rand, Fläche und Warnstreifen bleiben Standard
  const { border = 'solid', width = 'thin', edge, glow, face } = look;
  const classes = ['look'];
  if (border !== 'solid') classes.push(`look-${border}`);
  if (glow) classes.push('look-glow');
  if (face) classes.push('look-face');
  const vars = { '--look-t': `${THICKNESS[border][width]}px` };
  if (edge) vars['--look-edge'] = edge;
  if (face) Object.assign(vars, { '--look-face': face, '--look-ink': inkOn(face) });
  return { classes, vars: { ...vars, ...charged } };
}
