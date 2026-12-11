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

const FIELDS = ['border', 'width', 'edge', 'glow', 'face'];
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
  };
  const set = Object.entries(style).filter(([, v]) => v !== undefined);
  return set.length ? Object.fromEntries(set) : undefined;
}

/** Relative Leuchtdichte nach WCAG. */
function luminance(hex) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Schriftfarbe auf eigenem Hintergrund. Reines Weiß oder Schwarz: Nur damit sind immer mindestens 4,5:1 sicher. */
export function inkOn(hex) {
  const l = luminance(hex);
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.05 ? '#ffffff' : '#000000';
}

/** CSS-Klassen und Variablen zu einem Aussehen in Normalform, ohne Aussehen leer. */
export function lookOf(style) {
  if (!style) return { classes: [], vars: {} };
  const { border = 'solid', width = 'thin', edge, glow, face } = style;
  const classes = ['look'];
  if (border !== 'solid') classes.push(`look-${border}`);
  if (glow) classes.push('look-glow');
  if (face) classes.push('look-face');
  const vars = { '--look-t': `${THICKNESS[border][width]}px` };
  if (edge) vars['--look-edge'] = edge;
  if (face) Object.assign(vars, { '--look-face': face, '--look-ink': inkOn(face) });
  return { classes, vars };
}
