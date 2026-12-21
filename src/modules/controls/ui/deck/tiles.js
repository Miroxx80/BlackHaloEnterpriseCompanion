// Einfache Deck-Kacheln. Rein: Daten rein, SVG-Text raus (Aufruf siehe draw.js). Jede Funktion nimmt (daten, { compact }).
//   toggle  { label, state }    state: on | off | deploying | retracting | waiting | unknown | unavailable, siehe toggleState()
//   lamp    { label, state }    state wie vehicle.annunciators, fehlt er: kein Wert
//   trigger { label, icon, tint, held, danger, locked, unavailable }    Aktion bzw. gesperrte Kachel
//   page    { label, active, crumb, arrow, index, count }
//   folder  { label, icon, back }
//   gauge   { label, text, value, low, high, ratio, trail, history, view, look }
import { COLORS as C, TINT } from './tokens.js';
import { monitor } from './monitor.js';
import {
  BAND_COLOR, CAP, DIGIT_CAP, aside, bandOf, bar, clamp01, dashedRing, fit, fitValue, ground, heading, icon, isNum, mix, num, padlock, pick, rect, ref, ring, segments, text,
  trace, valueText, widthOf,
} from './draw.js';

/** Beschriftungen nie kleiner als min, im kleinen Raster nie unter 18 Einheiten. */
const least = (min, compact) => (compact ? Math.max(min, 18) : min);

// ---------- Schalter ----------
/** Zustände, die das Spiel meldet. Dazu "plain": Telemetrie ist aus, die Taste steht ohne LED da. */
const REPORTED = ['on', 'off', 'deploying', 'retracting', 'waiting', 'unavailable'];
const TOGGLE_STATES = [...REPORTED, 'plain'];
const RAW_STATES = { deployed: 'on', retracted: 'off', open: 'on', closed: 'off', locked: 'on', unlocked: 'off' };

/** Telemetrie-Wert eines Schalterfelds (bool, availability, Ausfahrzustand, Türen) als Zustand. invert: an und aus tauschen. */
export function toggleState(value, { invert = false } = {}) {
  let state = 'unknown';
  if (typeof value === 'boolean') state = value ? 'on' : 'off';
  else if (REPORTED.includes(value)) state = value;
  else state = pick(RAW_STATES, value, 'unknown');
  return invert && (state === 'on' || state === 'off') ? (state === 'on' ? 'off' : 'on') : state;
}

export function toggle({ label, state }, { compact = false } = {}) {
  const known = TOGGLE_STATES.includes(state);
  const moving = state === 'deploying' || state === 'retracting' || state === 'waiting';
  const lit = moving || state === 'on';
  const missing = !known || state === 'unavailable';
  const color = state === 'on' ? C.ready : moving ? C.caution : missing ? C.absentText : C.value;
  const pulse = moving ? { class: 'dk-pulse' } : {};
  const f = fit(label, 80, 36, least(13, compact));
  return ground()
    + (lit ? rect(48, 18, 48, 11, 5, color, { opacity: 0.55, filter: ref('glow') }) : '')
    + (state === 'plain' ? '' : rect(50, 20, 44, 7, 3.5, lit ? color : C.capTop, lit ? pulse : { opacity: 0.8 }))
    + rect(26, 42, 92, 84, 7, C.capShadow)
    + rect(26, 38, 92, 84, 7, ref('cap'), { stroke: mix(C.capBottom, C.black, 0.4), 'stroke-width': 1.5 })
    + `<path d="M33 39.5H111" stroke="${C.capTop}" stroke-width="1.5" opacity=".6"/>`
    + text(f.t, 72, 80 + (f.size * CAP) / 2, f.size, color, pulse)
    // Grau allein ist zu nah an "aus": Ohne Platz für den Text zeigt der gestrichelte Rahmen, dass kein Wert da ist.
    + (missing ? (compact ? dashedRing() : text(state === 'unavailable' ? 'N/A' : 'NO DATA', 72, 115, 15, C.absentText)) : '')
    + (moving ? trace(C.active, 4, state === 'retracting') : '');
}

// ---------- Warnlampe ----------
const LAMPS = {
  off: { color: C.lampOff, fill: 0.04, edge: 0.13, ink: C.lampOffText },
  nominal: { color: C.lampNominal, fill: 0.13, edge: 0.3, ink: C.lampNominalText },
  minorOn: { color: C.lampMinor, fill: 0.42, edge: 0.3, ink: C.lampMinorText },
  minorFlashing: { color: C.lampMinor, fill: 0.52, edge: 0.4, ink: C.lampMinorLit },
  majorOn: { color: C.lampMajor, fill: 0.46, edge: 0.35, ink: C.lampMajorText },
  majorFlashing: { color: C.lampMajor, fill: 0.62, edge: 0.5, ink: C.lampMajorLit },
};
function lampFace(label, state, compact) {
  const { color, fill, edge, ink } = LAMPS[state];
  const f = fit(label, 104, 46, 18);
  const glow = state === 'off' ? '' : Array.from({ length: 8 }, (_, i) =>
    `<rect x="${8.5 + i}" y="${8.5 + i}" width="${127 - 2 * i}" height="${127 - 2 * i}" rx="${19.5 - i}" fill="none" stroke="${color}" opacity="${num(edge * (1 - i / 8))}"/>`).join('');
  return rect(8, 8, 128, 128, 20, color, { opacity: fill }) + glow + ring(4, color, { 'stroke-opacity': num(Math.min(1, edge * 2.4)) })
    + text(f.t, 72, 72 + (f.size * CAP) / 2, f.size, ink);
}
export function lamp({ label, state }, { compact = false } = {}) {
  if (!pick(LAMPS, state, null)) {
    // Kein Zustand gesendet: darf nicht wie "aus" aussehen
    const f = fit(label, 104, 46, 18);
    return ground(C.well) + dashedRing() + text(f.t, 72, 72 + (f.size * CAP) / 2, f.size, C.absentText) + aside(compact, 'NO DATA', 72, 118, 15, C.absentText);
  }
  if (!state.endsWith('Flashing')) return ground(C.well) + lampFace(label, state);
  // Blinken: Die leuchtende Lampe liegt über der dunklen und wird aus- und eingeblendet
  return ground(C.well) + lampFace(label, 'off')
    + `<g class="dk-blink${state === 'majorFlashing' ? ' dk-fast' : ''}">${rect(6, 6, 132, 132, 22, C.well)}${lampFace(label, state)}</g>`;
}

// ---------- Aktion ----------
const holdMark = (compact) => (compact
  ? `<path d="M110 27h22M121 9v11M115 15l6 6 6-6" fill="none" stroke="${C.label}" stroke-width="3.5"/>`
  : text('HOLD', 132, 25, 16, C.label, { anchor: 'end' }));
export function trigger({ label, icon: id, tint, held, danger, locked, unavailable, note }, { compact = false } = {}) {
  const color = locked || unavailable ? C.actionLocked : danger ? C.danger : C.action;
  const f = fit(label, 120, 26, least(16, compact));
  return ground(pick(TINT, tint, TINT.general)) + icon(id, 39, 20, 66, color) + text(f.t, 72, 127, f.size, color)
    + (locked ? padlock(102, 8, 1.4) : note ? text(note, 72, 22, compact ? 19 : 16, C.label) : held ? holdMark(compact) : '');
}

// ---------- Navigation ----------
export function page({ label, active = false, crumb = '', arrow = false, index = -1, count = 0 }, { compact = false } = {}) {
  const lit = mix(C.accent, C.white, 0.45);
  const ink = active ? C.face : C.value;
  const sub = active ? C.navSub : C.label;
  const f = fit(label, arrow ? 98 : 122, 38, least(13, compact));
  let s = ground() + rect(4, 4, 136, 136, 16, active ? lit : C.plate);
  if (active) s += `<path d="M24 14a7 7 0 0 1 7 7c0 5-7 12-7 12s-7-7-7-12a7 7 0 0 1 7-7z" fill="${ink}"/><circle cx="24" cy="21" r="2.6" fill="${lit}"/>`;
  if (crumb && !compact) {
    const c = fit(crumb, 74, 15, 15);
    s += text(c.t, 128, 28, 15, sub, { anchor: 'end' }) + `<circle cx="${num(120 - widthOf(c.t, 15))}" cy="22.5" r="3.5" fill="${sub}"/>`;
  }
  s += text(f.t, arrow ? 63 : 72, 86, f.size, ink);
  if (arrow) s += `<path d="M119 60l11 12-11 12" fill="none" stroke="${ink}" stroke-width="3.5"/>`;
  const dots = Math.max(0, Math.min(12, Math.trunc(num(count))));
  let x = 72 - ((dots - 1) * 9 + 14) / 2;
  for (let i = 0; i < dots; i++) {
    s += i === index ? rect(x, 124.5, 14, 5, 2.5, ink) : `<circle cx="${num(x + 2)}" cy="127" r="2" fill="${ink}" opacity=".7"/>`;
    x += i === index ? 19 : 9;
  }
  return s;
}
export function folder({ label, icon: id, back = false }, { compact = false } = {}) {
  const f = fit(label, 122, 30, least(13, compact));
  return ground() + rect(4, 4, 136, 136, 16, C.plate) + icon(back ? 'back' : id, 49, 32, 46, C.value) + text(f.t, 72, 110, f.size, C.value)
    + aside(compact, back ? 'BACK' : 'FOLDER', 128, 25, 14, C.label, { anchor: 'end' })
    + (back ? '' : Array.from({ length: 6 }, (_, i) => rect(47 + i * 9, 122, 5, 5, 1, C.value, { opacity: 0.7 })).join(''));
}

// ---------- Anzeige ----------
/** Aussehen je Größe: Farbe der Füllung, des Nachlaufs usw. */
const LOOKS = {
  plain: {},
  shield: { trail: C.trailShield },
  health: { accent: C.health, track: C.healthTrack, trail: C.trailHealth, ground: C.black, max: 66, drip: true },
};

/** Tank aus 16 x 16 Zellen. */
function cells(ratio, trail, accent, look) {
  const count = 16;
  const gap = 2;
  const size = (128 - gap * (count - 1)) / count;
  const side = num(size - 3);
  const lit = Math.round(ratio * count);
  const lead = Math.round(trail * count);
  return Array.from({ length: count }, (_, row) => {
    const step = count - 1 - row;
    const on = step < lit;
    const lost = !on && step < lead;
    const path = Array.from({ length: count }, (__, k) =>
      `M${num(8 + k * (size + gap) + 1.5)} ${num(8 + row * (size + gap))}h${side}q1.5 0 1.5 1.5v${side}q0 1.5-1.5 1.5h-${side}q-1.5 0-1.5-1.5v-${side}q0-1.5 1.5-1.5z`).join('');
    return `<path d="${path}" fill="${on ? accent : lost ? look.trail ?? C.trailShield : C.track}" opacity="${on || lost ? 0.55 : 0.6}"/>`;
  }).join('');
}
function tank(ratio, trail, accent, look) {
  const y = 8 + 128 * (1 - ratio);
  const drops = look.drip && ratio > 0 ? `<path d="${[18, 37, 55, 79, 101, 122].map((x, i) => {
    const d = 8 + ((i * 7) % 13);
    return `M${x - 4} ${num(y + 2)}h8q-1 ${d}-4 ${d + 4}q-3-4-4-${d + 4}z`;
  }).join('')}" fill="${accent}" opacity=".55"/>` : '';
  return (trail > ratio ? rect(8, 8 + 128 * (1 - trail), 128, 128 * (trail - ratio), 0, look.trail ?? C.trailShield, { opacity: 0.9 }) : '')
    + rect(8, y, 128, 136 - y, 0, accent, { opacity: 0.32 }) + (ratio > 0 && ratio < 1 ? rect(8, y, 128, 3, 0, accent) : '') + drops;
}
function dial(cy, r, ratio, accent, segmented) {
  const length = 2 * Math.PI * r;
  const arc = (color, dash, offset = 0, cap = '') =>
    `<circle cx="72" cy="${num(cy)}" r="${num(r)}" fill="none" stroke="${color}" stroke-width="9"${dash ? ` stroke-dasharray="${dash}" stroke-dashoffset="${num(offset)}"` : ''}${cap} transform="rotate(-90 72 ${num(cy)})"/>`;
  if (!segmented) return arc(C.track) + (ratio > 0 ? arc(accent, `${num(length * ratio)} ${num(length)}`, 0, ' stroke-linecap="round"') : '');
  const step = length / 20;
  const lit = Math.round(ratio * 20);
  return Array.from({ length: 20 }, (_, i) => arc(i < lit ? accent : C.track, `${num(step * 0.62)} ${num(length - step * 0.62)}`, -i * step)).join('');
}
/** Verlauf: Werte 0 bis 1, null ist eine Lücke. Der Punkt am Ende ist der jüngste Wert, fehlt er, fehlt der Punkt. */
function sparkline(history, top, accent) {
  const y = (q) => 124 - (116 - top) * clamp01(q);
  const runs = [[]];
  history.forEach((q, i) => {
    if (isNum(q)) runs.at(-1).push([16 + (112 * i) / Math.max(1, history.length - 1), y(q)]);
    else if (runs.at(-1).length) runs.push([]);
  });
  const lines = runs.filter((r) => r.length > 1).map((r) => {
    const d = `M${r.map((p) => p.map(num).join(' ')).join('L')}`;
    return `<path d="${d}L${num(r.at(-1)[0])} 128L${num(r[0][0])} 128Z" fill="${accent}" mask="${ref('fade')}"/><path d="${d}" fill="none" stroke="${accent}" stroke-width="3" stroke-linejoin="round"/>`;
  }).join('');
  const newest = history.at(-1);
  return rect(16, 127, 112, 1, 0, C.track) + lines + (isNum(newest) ? `<circle cx="${history.length > 1 ? 128 : 16}" cy="${num(y(newest))}" r="4.5" fill="${accent}"/>` : '');
}

const NEEDS_RATIO = ['bar', 'side', 'tank', 'cells', 'ring', 'segments'];
/**
 * text: fertig formatierter Wert, null oder leer = kein Wert ("—", nie 0). value mit low/high: Schwellen, siehe bandOf().
 * ratio 0 bis 1: Füllung. trail 0 bis 1: Nachlauf (createTrail in history.js). history: Werte 0 bis 1 (createHistory).
 * view: number | bar | side | tank | cells | ring | segments | line | monitor, ohne Angabe bar, wenn es ratio gibt. look: plain | shield | health.
 */
export function gauge(g, { compact = false } = {}) {
  const shown = shownText(g.text);
  const absent = shown === '';
  const look = pick(LOOKS, g.look, LOOKS.plain);
  const level = absent ? 'ok' : bandOf(g.value, g);
  let view = g.view ?? (isNum(g.ratio) ? 'bar' : 'number');
  // Monitor: Prozentwerte (Verhältnis ohne eigene Einheit) tragen ihr %, ohne Wert zeigt er "kein Signal" statt der Zahlenansicht
  if (view === 'monitor') return monitor({ label: g.label, text: absent ? null : `${shown}${isNum(g.ratio) && !g.unit ? '%' : ''}`, ratio: g.ratio, unit: g.unit, level }, { compact });
  if (absent || (NEEDS_RATIO.includes(view) && !isNum(g.ratio))) view = 'number';

  const filled = view === 'tank' || view === 'cells';
  const ink = absent ? C.absentText : filled ? C.value : BAND_COLOR[level];
  const accent = level === 'ok' ? look.accent ?? C.accent : BAND_COLOR[level];
  const mark = { class: level === 'critical' ? 'dk-value dk-critical' : 'dk-value' };
  const base = absent ? C.ground : look.ground ?? C.ground;
  const ratio = clamp01(g.ratio);
  const side = view === 'side';
  const head = heading(g.label, { compact, ...(side ? { room: 84, x: 58 } : {}) });
  const top = 16 + head.h + 10;
  const value = absent ? '—' : shown;
  const centred = (x, room, max) => {
    const f = fitValue(value, room, max, 18);
    return valueText(f, x, (top + 128) / 2 + (f.size * DIGIT_CAP) / 2, ink, mark);
  };

  if (side) return ground(base) + head.svg + centred(58, 84, 56) + segments(110, 16, 18, 112, ratio, accent);
  if (filled) {
    const trail = Math.max(ratio, isNum(g.trail) ? clamp01(g.trail) : ratio);
    const fill = view === 'cells' ? cells(ratio, trail, accent, look) : tank(ratio, trail, accent, look);
    return ground(base) + `<g clip-path="${ref('bezel')}">${fill}</g>`
      + `<g paint-order="stroke" stroke="${mix(base, C.black, 0.3)}" stroke-width="4" stroke-linejoin="round">${head.svg}${centred(72, 112, look.max ?? 56)}</g>`;
  }
  if (view === 'bar') {
    const f = fitValue(value, 112, 44, 16);
    const h = f.size * DIGIT_CAP;
    const y = top + Math.max(0, (128 - top - h - 28) / 2);
    return ground(base) + head.svg + valueText(f, 72, y + h, ink, mark) + bar(16, y + h + 10, 112, 18, ratio, accent, look.track);
  }
  if (view === 'ring' || view === 'segments') {
    const r = (128 - top) / 2 - 4.5;
    const cy = (top + 128) / 2;
    const f = fitValue(value, (r * 2 * 38) / 51.5, 56, 10);
    return ground(base) + head.svg + dial(cy, r, ratio, accent, view === 'segments') + valueText(f, 72, cy + (f.size * DIGIT_CAP) / 2, ink, mark);
  }
  if (view === 'line') {
    const unit = absent || compact ? '' : shownText(g.unit);
    const space = unit ? widthOf(unit, 15) + 5 : 0;
    const f = fitValue(value, 112 - space, 44, 14);
    const y = top + f.size * DIGIT_CAP;
    const wide = widthOf(f.t, f.size);
    return ground(base) + head.svg + valueText(f, 72 - space / 2, y, ink, mark) + (unit ? text(unit, 72 - space / 2 + wide / 2 + 5, y, 15, C.label, { anchor: 'start' }) : '') + sparkline(Array.isArray(g.history) ? g.history : [], y + 10, accent);
  }
  return ground(base) + head.svg + centred(72, 112, 56);
}
/** Wert als Text; null, undefined und keine endliche Zahl ergeben ''. */
function shownText(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  return typeof v === 'string' ? v.trim() : '';
}
