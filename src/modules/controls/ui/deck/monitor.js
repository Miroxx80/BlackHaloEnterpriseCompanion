// Monitor-Anzeige: eine Messgröße wie auf einem kleinen Bildschirm mit Rahmen, Zeilenraster und leuchtender Zahl.
// Rein: Daten rein, SVG-Text raus (Aufruf siehe tiles.js gauge() mit view "monitor" und instruments.js boost()). Eigene Farben gibt es nicht,
// alles wird aus tokens.js gemischt. Die Definitionen (Zeilenraster, Schirmverlauf, Leuchten) stehen in draw.js DEFS.
//   monitor { label, text, ratio, unit, color, level, pulse }
//     text: fertiger Wert, null oder leer = kein Signal ("—", nie 0). ratio 0 bis 1: Leiste unten, ohne ratio bleibt sie dunkel.
//     color: Farbe der Zahl und Leiste, voreingestellt das Monitorgrün, bei level warning/danger/critical die Warnfarbe.
import { COLORS as C } from './tokens.js';
import { BAND_COLOR, DIGIT_CAP, aside, clamp01, fit, fitValue, isNum, mix, num, rect, ref, text, valueText } from './draw.js';

export const SCREEN = '#00eeb8'; // C.lampNominalText: das Grün der Anzeigen im Spiel
const CELLS = 16;

export function monitor({ label, text: shown, ratio, unit, color, level = 'ok', pulse = false } = {}, { compact = false } = {}) {
  const value = typeof shown === 'number' ? (Number.isFinite(shown) ? String(shown) : '') : String(shown ?? '').trim();
  const absent = value === '';
  const hue = absent ? C.absentText : level === 'ok' ? color ?? SCREEN : BAND_COLOR[level];
  const dim = mix(hue, C.black, 0.45);
  const name = fit(label ?? '', compact ? 100 : unit ? 66 : 96, 17, compact ? 18 : 12);
  const f = fitValue(absent ? '—' : value, 96, 46, 16);
  const y = 82 + (f.size * DIGIT_CAP) / 2 - 8;
  const mark = { class: [pulse ? 'dk-pulse' : '', 'dk-value'].join(' ').trim() };
  const lit = isNum(ratio) && !absent ? Math.round(clamp01(ratio) * CELLS) : 0;
  const size = (92 - 2 * (CELLS - 1)) / CELLS;
  const cells = Array.from({ length: CELLS }, (_, i) => rect(num(26 + i * (size + 2)), 101, num(size), 9, 1.5, i < lit ? hue : mix(hue, C.black, 0.86), i < lit ? { opacity: 0.95 } : {})).join('');
  return rect(6, 6, 132, 132, 20, mix(C.capTop, C.black, 0.55)) // Rahmen
    + rect(9, 9, 126, 126, 17, C.well)
    + rect(16, 16, 112, 112, 10, ref('screen'), { stroke: mix(hue, C.black, 0.7), 'stroke-width': 1.5 })
    + text(name.t, 25, 16 + 6 + name.size * 0.74, name.size, mix(hue, C.value, 0.15), { anchor: 'start', opacity: 0.85 })
    + (absent || !unit ? '' : aside(compact, String(unit), 119, 37, 14, dim, { anchor: 'end' }))
    + valueText(f, 72, y, hue, { ...mark, filter: ref('halo'), ...(absent ? { opacity: 0.5 } : {}) })
    + cells
    + (absent ? aside(compact, 'NO SIGNAL', 72, 121, 12, dim) : '')
    + `<rect x="16" y="16" width="112" height="112" rx="10" fill="${ref('scan')}"/>`
    + '<path d="M22 16h58L16 80V26a10 10 0 0 1 6-10z" fill="#fff" opacity=".06"/>';
}
