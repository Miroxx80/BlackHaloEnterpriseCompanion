// Eigenes Aussehen einer Kachel: Hintergrund, Rand (durchgezogen, gestrichelt, gestreift), Randstärke und Leuchten nach innen.
// Rein: SVG-Text rein, SVG-Text raus. Kein DOM, kein Netz, kein Senden. Die Werte kommen geprüft aus ui/style.js (parseFolderStyle,
// Farben nur als #rrggbb), deshalb steht hier nie ein Wert von außen, der nicht schon eine Farbe oder ein fester Name ist.
import { contrast, inkOn } from '../style.js';
import { COLORS as C } from './tokens.js';
import { num, ring } from './draw.js';

/** Randstärke in Kachel-Einheiten (144 x 144), im Kasten zwischen 8 und 136. */
export const EDGE_UNITS = { thin: 4, medium: 7, thick: 11 };
/** Randfarbe, wenn nur Art, Stärke oder Leuchten gewählt sind. */
export const DEFAULT_EDGE = C.label;
/** So viel Kontrast braucht Schrift und Symbol auf eigenem Hintergrund mindestens (große Schrift, WCAG 3:1). */
const MIN_CONTRAST = 3;
const GLOW_STEPS = 8;

const HEX = /^#[0-9a-f]{6}$/;
const safe = (color, fallback) => (typeof color === 'string' && HEX.test(color) ? color : fallback);

/**
 * Auf hellem Hintergrund bekommen Schrift und Symbole, die zu blass wären, Schwarz. Alles andere behält seine Farbe.
 * Die Kacheln sind für einen dunklen Grund gezeichnet: Auf einem dunklen eigenen Hintergrund bleibt deshalb alles, wie es ist.
 */
function legible(svg, face) {
  if (inkOn(face) !== '#000000') return svg;
  const fix = (m, before, color, after) => (contrast(color.toLowerCase(), face) >= MIN_CONTRAST ? m : before + inkOn(face) + after);
  return svg
    .replace(/(<text\b[^>]*?\sfill=")(#[0-9a-fA-F]{6})(")/g, fix)
    .replace(/(<g transform="translate\([^"]*\) scale\([^"]*\)" fill="none" stroke=")(#[0-9a-fA-F]{6})(")/g, fix);
}

function stripes(color) {
  const id = `dk-st-${color.slice(1)}`; // gleiche Farbe, gleiche Definition: doppelte IDs im Dokument schaden nicht
  return {
    paint: `url(#${id})`,
    defs: `<defs><pattern id="${id}" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="12" fill="${color}"/></pattern></defs>`,
  };
}

/** Rand und Leuchten über dem Inhalt. */
function edgeOf({ border = 'solid', width = 'thin', edge, glow }) {
  const color = safe(edge, DEFAULT_EDGE);
  const w = EDGE_UNITS[width] ?? EDGE_UNITS.thin;
  let defs = '';
  let line;
  if (border === 'striped') {
    const s = stripes(color);
    defs = s.defs;
    line = ring(w, s.paint);
  } else if (border === 'dashed') {
    line = ring(w, color, { 'stroke-dasharray': '14 9' });
  } else {
    line = ring(w, color);
  }
  const inner = !glow ? '' : Array.from({ length: GLOW_STEPS }, (_, i) => {
    const at = 8 + w + i + 0.5;
    return `<rect x="${num(at)}" y="${num(at)}" width="${num(128 - 2 * (w + i) - 1)}" height="${num(128 - 2 * (w + i) - 1)}" rx="${num(Math.max(2, 20 - w - i))}" fill="none" stroke="${color}" stroke-opacity="${num(0.55 * (1 - i / GLOW_STEPS))}"/>`;
  }).join('');
  return defs + line + inner;
}

/** Schalter tragen ihre Beschriftung auf einer dunklen Tastenkappe, die der Hintergrund nicht berührt: Dort bleibt die Schrift, wie sie ist. */
const OWN_PANEL = ['toggle'];

/** Eine Kachel mit ihrem eigenen Aussehen. type: Art der Kachel. Ohne style kommt inner unverändert zurück. */
export function decorate(inner, style, type) {
  if (!style || typeof style !== 'object') return inner;
  let svg = inner;
  const face = safe(style.face, null);
  if (face) {
    const ground = `<rect width="144" height="144" fill="${face}"/>`;
    svg = /^<rect width="144" height="144" fill="#[0-9a-fA-F]{6}"\/>/.test(svg)
      ? svg.replace(/^<rect width="144" height="144" fill="#[0-9a-fA-F]{6}"\/>/, ground)
      : ground + svg;
    // Seiten- und Ordner-Kacheln liegen auf einer Platte über dem Grund
    svg = svg.replaceAll(`fill="${C.plate}"`, `fill="${face}"`);
    if (!OWN_PANEL.includes(type)) svg = legible(svg, face);
  }
  const lined = ['border', 'width', 'edge', 'glow'].some((k) => style[k] !== undefined);
  return lined ? svg + edgeOf(style) : svg;
}
