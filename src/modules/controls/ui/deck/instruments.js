// Instrumente des Decks. Rein: Daten rein, SVG-Text raus (Aufruf siehe draw.js). Jede Zeichenfunktion nimmt (daten, { compact }).
// label ist überall frei wählbar, voreingestellt ist die Bezeichnung aus der Vorlage. Ein fehlender Wert (undefined, null, NaN)
// ergibt "—", nie 0 und nie einen Zustand, den das Spiel nicht gemeldet hat.
//   boost     { label, phase, ratio }                 aus boostPhase(felder)
//   quantum   { label, state, ratio, word, destination, eta }   aus quantumPhase(felder)
//   status    { state, view, fps, serverFps }         state aus gameState(felder)
//   speed     { label, value m/s, acceleration m/s² } acceleration aus createTrend (history.js)
//   density   { label, value kg/m³ }
//   master    { label, mode, spooled }                vehicle.masterMode, vehicle.spooled
//   operator  { label, mode }                         actor.operatorMode
//   crimestat { label, level, personalAvailable }     actor.crimeStat
//   balance   { label, value, history, personalAvailable }   actor.balance
//   mission   { label, contract, now, personalAvailable }                actor.contract: { title, completed, total, endsAt } oder { updating: true }, now = Date.now().
// personalAvailable (CrimeStat, Kontostand, Auftrag sind persönlich und kommen nur auf Wunsch):
//   true       Werte sind freigegeben und die Verbindung steht. Nur dann heißt ein fehlender Auftrag "NO CONTRACT".
//   false      gesperrt: "HIDDEN", auch wenn noch ein alter Wert vorliegt
//   undefined  unbekannt: Fehlt der Wert, steht "NO DATA"
//   heartRate, bodyTemp, radiation, gravity  { label, value }
import { COLORS as C } from './tokens.js';
import {
  BAND_COLOR, DIGIT_CAP, aside, band, bandOf, clamp01, dashedRing, fit, fitValue, framedHeading, ground, heading, isNum, mix, noData, num, pick, rect, ring, segments, text, trace,
  valueText,
} from './draw.js';
import { gauge } from './tiles.js';

const VALUE = { class: 'dk-value' };
const PULSE = { class: 'dk-pulse' };

/** "4:12", ab einer Stunde "1:02:03". Aufgerundet. */
export function countdown(seconds) {
  const all = Math.max(0, Math.ceil(seconds));
  const [h, m, s] = [Math.floor(all / 3600), Math.floor(all / 60) % 60, all % 60];
  const two = (v) => String(v).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

// ---------- Boost ----------
const BOOST = {
  idle: { label: 'BOOST', ink: C.value, color: C.accent },
  spool: { label: 'SPOOL', ink: C.value, color: C.caution },
  active: { label: 'BOOST', ink: C.value, color: C.accent },
  low: { label: 'BOOST LOW', ink: C.danger, color: C.danger, pulse: true },
  recharge: { label: 'RECHARGE', ink: C.value, color: C.charge, pulse: true },
};
/** Phase aus vehicle.boost, .boostOutput, .boostReserves, .boostCritical. Ohne Schub oder Vorrat keine Phase, "critical" allein fehlt = nein. */
export function boostPhase({ engaged, output, reserves, critical } = {}) {
  if (!isNum(output) || !isNum(reserves)) return { phase: null, ratio: null };
  const ratio = clamp01(reserves);
  // Messwerte sind nie genau 0 oder 1
  if (output <= 0.01 && engaged !== true) return { phase: reserves < 0.995 ? 'recharge' : 'idle', ratio };
  if (critical === true) return { phase: 'low', ratio };
  return output >= 0.98 ? { phase: 'active', ratio } : { phase: 'spool', ratio: clamp01(output) };
}
export function boost({ label, phase, ratio }, { compact = false } = {}) {
  const p = pick(BOOST, phase, null);
  if (!p || !isNum(ratio)) return gauge({ label: label ?? 'BOOST', text: null }, { compact });
  // Eine eigene Beschriftung gilt nur im Ruhezustand: In den anderen Phasen sagt sie, was gerade passiert
  const head = heading(p.label === 'BOOST' ? label ?? p.label : p.label, { room: 84, x: 58, compact });
  const f = fitValue(`${Math.round(clamp01(ratio) * 100)}%`, 84, 56, 18);
  return ground() + head.svg + valueText(f, 58, (26 + head.h + 128) / 2 + (f.size * DIGIT_CAP) / 2, p.ink, VALUE)
    + `<g${p.pulse ? ' class="dk-pulse"' : ''}>${segments(110, 16, 18, 112, ratio, p.color)}</g>`;
}

// ---------- Flug ----------
const framed = (label, right, room) => {
  const f = fit(label, room, 22, 14);
  return ground() + ring(5, mix(C.face, C.accent, 0.45)) + text(f.t, 21, 37, f.size, C.label, { anchor: 'start' }) + right;
};
const speedText = (v) => {
  const a = Math.abs(v);
  if (a >= 1e6) return `${Math.round(v / 1e6)}M`;
  if (a >= 1e5) return `${Math.round(v / 1e3)}K`;
  return a >= 1e4 ? `${(v / 1e3).toFixed(1)}K` : String(Math.round(v) + 0);
};
/** Balken logarithmisch, voll bei 1500 m/s. */
export function speed({ label = 'SPEED', value, acceleration }, { compact = false } = {}) {
  if (!isNum(value)) return gauge({ label, text: null }, { compact });
  const f = fitValue(speedText(value), 106, 44, 16);
  const steady = isNum(acceleration) && Math.abs(acceleration) < 0.5;
  const trend = !isNum(acceleration) ? '' : steady ? 'STEADY' : `${acceleration > 0 ? '+' : '-'}${Math.round(Math.abs(acceleration))} M/S²`;
  return framed(compact ? `${label} M/S` : label, aside(compact, 'M/S', 123, 36, 16, C.label, { anchor: 'end' }), compact ? 102 : 70) + valueText(f, 72, 78, C.value, VALUE)
    + rect(22, 90, 100, 6, 3, C.track) + rect(22, 90, 100 * clamp01(Math.log1p(Math.max(0, value)) / Math.log1p(1500)), 6, 3, C.accent)
    + (trend ? aside(compact, trend, 72, 117, 18, steady ? C.label : C.value) : '');
}

const LAYERS = [['VAC', 0.01, 0.15], ['THIN', 0.3, 0.35], ['MID', 0.9, 0.6], ['DENSE', Infinity, 1]];
export function density({ label = 'DENS', value }, { compact = false } = {}) {
  if (!isNum(value)) return gauge({ label, text: null }, { compact });
  const current = LAYERS.findIndex(([, below]) => value < below);
  const f = fitValue(Math.max(0, value).toFixed(2), 46, 20, 14);
  return framed(label, text(f.t, 123, 37, f.size, C.value, { anchor: 'end', ...VALUE }), 56) + LAYERS.map(([word, , opacity], i) => {
    const y = 46 + 20 * i;
    const on = i === current;
    return rect(34, y, 16, 16, 2, C.accent, { opacity }) + text(word, 57, y + 14.5, 19, on ? C.value : C.absentText, { anchor: 'start' })
      + (on ? `<path d="M22 ${y + 2}l8 6-8 6z" fill="${C.white}"/>` : '');
  }).join('');
}

// ---------- Modus ----------
const MASTER = { nav: ['NAV', C.accent], scm: ['SCM', C.caution], stealth: ['SMP', C.mode] };
/** spooled === false: Das Schiff wechselt noch in den Modus. */
export function master({ label = 'MASTR', mode, spooled }, { compact = false } = {}) {
  const current = pick(MASTER, mode, null);
  if (!current) return noData(label, { compact });
  const [word, color] = current;
  const changing = spooled === false;
  return ground() + (changing ? trace(color, 4) : ring(3, color, { 'stroke-opacity': 0.85 })) + framedHeading(label, 37, 24) + text(word, 72, 77, 40, color)
    + (changing ? aside(compact, 'SPOOLING', 72, 96, 16, C.label) : '')
    + Object.values(MASTER).map(([w], i) => {
      const x = 20 + i * 36;
      const on = w === word;
      // Ohne Text bleibt die Leiste als Stellungsanzeige
      return rect(x, compact ? 106 : 102, 32, compact ? 12 : 24, 4, on ? color : C.track) + aside(compact, w, x + 16, 120, 16, on ? C.face : C.label);
    }).join('');
}

const OPERATOR = {
  inactive: ['OFF', C.absentText], flight: ['FLIGHT', C.accent], combat: ['GUNS', C.danger], turret: ['TURRET', C.danger], missile: ['MSL', C.danger], scanning: ['SCAN', C.charge],
  mining: ['MINE', C.caution], salvage: ['SALV', C.caution], refuel: ['FUEL', C.caution], quantumNav: ['QT', C.mode],
};
export function operator({ label = 'OPER', mode }, { compact = false } = {}) {
  const current = pick(OPERATOR, mode, null);
  if (!current) return noData(label, { compact });
  const f = fit(current[0], 108, 40, 16);
  return ground() + ring(3, current[1], { 'stroke-opacity': 0.85 }) + framedHeading(label, 42, 26) + text(f.t, 72, 92, f.size, current[1]);
}

// ---------- Quantum ----------
const UNMARKED = 'UNMARKED';
/**
 * Zustand aus vehicle.quantum, .masterMode, .quantumSpool, .quantumCalibration, .quantumDestination, .quantumEta, .quantumDistance.
 * inVehicle: Spieler sitzt in einem Fahrzeug. trip: createTrip() aus history.js.
 * Fehlt vehicle.quantum, hat das Schiff keinen Antrieb; kommt trotzdem ein Ladestand, ist der Zustand nur unbekannt.
 */
export function quantumPhase({ inVehicle, quantum, masterMode, spool, calibration, destination, eta, distance, trip } = {}) {
  const target = typeof destination === 'string' && destination.trim() ? destination.trim().toUpperCase() : null;
  switch (quantum) {
    case 'off': return { state: 'off' };
    case 'aligning': return { state: 'align', destination: target ?? UNMARKED };
    case 'cooldown': return { state: 'cooldown' };
    case 'traveling': {
      // Die Ankunftszeit verschwindet, sobald der Sprung zu Ende geht
      if (isNum(eta) ? eta <= 0 : trip?.etaSeen) return { state: 'cooldown' };
      const ratio = isNum(distance) && isNum(trip?.start) && trip.start > 0 ? clamp01(1 - distance / trip.start) : null;
      return { state: 'travel', destination: target ?? UNMARKED, eta: isNum(eta) ? eta : null, ratio };
    }
    case 'idle': {
      // Springen geht nur im Modus NAV
      if (masterMode === 'scm' || masterMode === 'stealth') return { state: 'off' };
      if (isNum(spool) && spool < 0.999 && (spool > 0 || target)) return { state: 'spool', ratio: clamp01(spool), word: 'SPOOLING' };
      if (isNum(spool) && spool >= 0.999 && isNum(calibration)) {
        if (calibration >= 0.999) return { state: 'ready' };
        if (calibration > 0 || target) return { state: 'spool', ratio: clamp01(calibration), word: 'CALIBRATING' };
      }
      return { state: 'idle', destination: target };
    }
    default: return { state: quantum === undefined && inVehicle === true && !isNum(spool) ? 'none' : 'unknown' };
  }
}
export function quantum({ label = 'QDRIVE', state, ratio, word, destination, eta }, { compact = false } = {}) {
  const head = framedHeading(label, 38, 22);
  const lines = (main, sub, color, extra) => {
    const a = fit(main, 108, 34, 14);
    const b = fit(sub, 104, 18, 14);
    return valueText(a, 72, 86, color, extra) + aside(compact, b.t, 72, 112, b.size, C.label);
  };
  switch (state) {
    case 'off': return ground() + dashedRing() + head + lines('OFF', 'NAV MODE', C.absentText);
    case 'none': return ground() + dashedRing() + head + lines('NO DRIVE', 'NOT FITTED', C.absentText);
    case 'idle': return ground() + ring(3, C.mode, { 'stroke-opacity': 0.6 }) + head + lines('IDLE', destination || 'NO TARGET', C.value);
    case 'spool': return ground() + trace(C.active, 5) + head + lines(isNum(ratio) ? `${Math.round(clamp01(ratio) * 100)}%` : '—', word ?? 'SPOOLING', C.value);
    case 'ready': return ground() + ring(5, C.ready) + head
      + `<g class="dk-slow">${rect(22, 50, 100, 66, 8, C.ready)}${text('READY', 72, 81, 32, C.face)}${text('TO JUMP', 72, 105, 22, C.face)}</g>`;
    case 'align': return ground() + ring(5, C.caution) + head + lines('ALIGN', destination || UNMARKED, C.caution, PULSE);
    case 'travel': {
      const to = fit(destination || UNMARKED, 104, 18, 14);
      const known = isNum(ratio);
      const done = 96 * clamp01(ratio);
      const time = isNum(eta) ? valueText(fitValue(countdown(eta), 108, 38, 16), 72, 78, C.value, VALUE) : text('RAMP UP', 72, 78, 28, C.value);
      return ground() + ring(5, C.mode) + head + time + aside(compact, to.t, 72, 99, to.size, C.label)
        + (known ? rect(24, 112, 96, 4, 2, C.track) + rect(24, 112, done, 4, 2, C.mode) + `<path d="M${num(24 + Math.min(done + 6, 98))} 114l-9-6v12z" fill="${C.white}"/>` : '');
    }
    case 'cooldown': return ground() + ring(5, C.danger, PULSE) + head + lines('COOLING', 'DRIVE', C.danger);
    default: return noData(label, { compact });
  }
}

// ---------- Person ----------
const hidden = (label, compact) => noData(label, { compact, word: 'HIDDEN' });

export function crimestat({ label = 'CRIMESTAT', level, personalAvailable }, { compact = false } = {}) {
  if (personalAvailable === false) return hidden(label, compact);
  if (!isNum(level) || level < 0) return noData(label, { compact });
  const n = Math.trunc(level);
  const color = n === 0 ? C.crimeClean : n === 1 ? C.crimeLow : n === 2 ? C.crimeMid : C.crimeHigh;
  return ground() + ring(5, mix(C.face, n ? color : C.accent, 0.45)) + framedHeading(label, 35, 21)
    + `<path d="M72 42l25 8v19c0 15-11 23-25 29c-14-6-25-14-25-29V50z" fill="none" stroke="${color}" stroke-width="4"/>`
    + text(n, 72, 83, n > 9 ? 26 : 36, color, n > 2 ? PULSE : {}) + text(n === 0 ? 'CLEAN' : n < 4 ? 'WANTED' : 'HIGH', 72, 123, 20, color);
}

/** Abgerundet, damit nie mehr dasteht, als da ist: 1234567 -> "1.23M". */
function creditText(v) {
  const a = Math.abs(v);
  const [unit, size, digits] = a >= 1e9 ? ['B', 1e9, 2] : a >= 1e6 ? ['M', 1e6, 2] : a >= 1e5 ? ['K', 1e3, 0] : a >= 1e4 ? ['K', 1e3, 1] : ['', 1, 0];
  return `${v < 0 ? '-' : ''}${(Math.floor((a * 10 ** digits) / size) / 10 ** digits).toFixed(digits)}${unit}`;
}
export function balance({ label = 'UEC', value, history, personalAvailable }, { compact = false } = {}) {
  if (personalAvailable === false) return hidden(label, compact);
  return gauge({ label, text: isNum(value) ? creditText(value) : null, view: 'line', history }, { compact });
}

const MOST_DIAMONDS = 12;
export function mission({ label = 'MISSION', contract, now, personalAvailable }, { compact = false } = {}) {
  if (personalAvailable === false) return hidden(label, compact);
  if (!contract && personalAvailable !== true) return noData(label, { compact });
  if (!contract) return ground() + dashedRing() + framedHeading(label, 42, 24) + text('NO', 72, 80, 28, C.absentText) + text('CONTRACT', 72, 106, 24, C.absentText);
  const { completed: done, total, title, endsAt, updating } = contract;
  const secondsLeft = isNum(endsAt) && isNum(now) ? (endsAt - now) / 1000 : null;
  const open = ground() + ring(3, C.gold, { 'stroke-opacity': 0.85 }) + framedHeading(label, 37, 22);
  if (updating) return open + text('UPDATING', 72, 84, 26, C.label);

  let body = text('—', 72, 74, 38, C.absentText);
  if (isNum(done) && isNum(total) && total > 0) {
    body = valueText(fitValue(`${Math.trunc(done)}/${Math.trunc(total)}`, 108, 38, 16), 72, 74, C.value, VALUE);
    if (total > MOST_DIAMONDS) body += rect(20, 88, 104, 8, 4, mix(C.gold, C.ground, 0.85)) + rect(20, 88, 104 * clamp01(done / total), 8, 4, C.gold);
    else {
      const size = Math.min(16, 108 / (total * 1.6 - 0.6));
      const half = size / 2;
      const left = 72 - (size * (total * 1.6 - 0.6)) / 2 + half;
      for (let i = 0; i < Math.trunc(total); i++) {
        body += `<path d="M${num(left + i * size * 1.6)} ${num(92 - half)}l${num(half)} ${num(half)}-${num(half)} ${num(half)}-${num(half)}-${num(half)}z" fill="${i < done ? C.gold : mix(C.gold, C.ground, 0.85)}" stroke="${C.gold}" stroke-width="1.8"/>`;
      }
    }
  }
  // Läuft eine Frist, ist sie wichtiger als der Titel
  if (isNum(secondsLeft)) return open + body + text(countdown(secondsLeft), 72, 124, 22, secondsLeft <= 120 ? C.danger : C.value, VALUE);
  const f = fit(title, 104, 18, 14);
  return open + body + aside(compact, f.t, 72, 123, f.size, C.value);
}

export function heartRate({ label = 'HEART RATE', value }, { compact = false } = {}) {
  if (!isNum(value)) return gauge({ label, text: null }, { compact });
  const head = heading(label, { compact });
  const f = fitValue(String(Math.round(value)), 112, 44, 14);
  const base = 26 + head.h + f.size * DIGIT_CAP;
  const top = base + 8;
  const mid = 113;
  const grid = Array.from({ length: 9 }, (_, i) => `M${16 + 14 * i} ${num(top)}V128`).join('') + [0, 1, 2].map((i) => `M16 ${num(top + ((128 - top) * i) / 2)}H128`).join('');
  const beat = value > 0 ? [22, 60, 98].map((x) => `H${x}q3-4 6 0h2l2 3 4-${num(mid - top)} 4 ${num(mid - top + 8)} 3-11h3q4-6 8 0`).join('') : '';
  // Das innere SVG schneidet die Kurve am Rand ab
  return ground() + head.svg + valueText(f, 72, base, C.value, VALUE) + `<path d="${grid}" stroke="${C.track}" stroke-width="1"/>`
    + `<svg x="16" y="${num(top)}" width="112" height="${num(128 - top)}" viewBox="16 ${num(top)} 112 ${num(128 - top)}" overflow="hidden"><path d="M16 ${mid}${beat}H128" fill="none" stroke="${C.accent}" stroke-width="2.5" stroke-linejoin="round"/>`
    + `<rect x="16" y="${num(top)}" width="12" height="${num(128 - top)}" fill="${C.ground}" class="dk-sweep"/></svg>`;
}

const TEMP = { low: { warning: 35.5, danger: 35, critical: 34 }, high: { warning: 38, danger: 39, critical: 40 } };
const TEMP_ZONES = [[33, 35, C.danger], [35, 35.5, C.caution], [35.5, 38, C.accent], [38, 39, C.caution], [39, 41, C.danger]];
export function bodyTemp({ label = 'BODYTMP', value }, { compact = false } = {}) {
  if (!isNum(value)) return gauge({ label, text: null }, { compact });
  const head = heading(label, { compact });
  const level = bandOf(value, TEMP);
  const ink = BAND_COLOR[level];
  const at = (t) => clamp01((t - 33) / 8);
  const x = 14 + 116 * at(value);
  const zones = TEMP_ZONES.map(([from, to, color]) => rect(14 + 116 * at(from), 94, 116 * (at(to) - at(from)) - 1.5, 8, 1, color, { opacity: at(value) >= at(from) && at(value) <= at(to) ? 1 : 0.4 })).join('');
  return ground() + head.svg + valueText(fitValue(`${value.toFixed(1)}°`, 112, 30, 14), 72, 75, ink, { class: level === 'critical' ? 'dk-value dk-critical' : 'dk-value' }) + zones
    + `<path d="M${num(x)} 92l-7-10h14z" fill="${ink}"/>` + text(value <= 35.5 ? 'HYPO' : value >= 38 ? 'HYPER' : 'NORMAL', 72, 125, 20, level === 'ok' ? C.label : ink);
}

const RADIATION = { high: { warning: 0.3, danger: 0.7, critical: 1.5 } };
const RADIATION_WORD = { ok: 'SAFE', warning: 'WARNING', danger: 'DANGER', critical: 'CRITICAL' };
export function radiation({ label = 'RAD', value }, { compact = false } = {}) {
  if (!isNum(value)) return gauge({ label, text: null }, { compact });
  const [count, cy, r] = [16, 90, 42];
  const head = heading(label, { max: 26, compact });
  const level = bandOf(value, RADIATION);
  const ink = BAND_COLOR[level];
  // Logarithmisch von 0,001 bis 10
  const lit = Math.round(Math.max(0.06, clamp01(Math.log10(Math.max(value, 1e-9) / 0.001) / 4)) * count);
  const arc = Array.from({ length: count }, (_, i) => {
    const [from, to] = [i + 0.08, i + 0.92].map((k) => ((130 + (280 * k) / count) * Math.PI) / 180);
    const color = i < 6 ? C.ready : i < 10 ? C.caution : C.danger;
    return `<path d="M${num(72 + r * Math.cos(from))} ${num(cy + r * Math.sin(from))}A${r} ${r} 0 0 1 ${num(72 + r * Math.cos(to))} ${num(cy + r * Math.sin(to))}" stroke="${i < lit ? color : C.track}" stroke-width="10" fill="none"/>`;
  }).join('');
  return ground() + head.svg + arc + valueText(fitValue(value.toFixed(3), 62, 26, 12), 72, 99, ink, { class: level === 'critical' ? 'dk-value dk-critical' : 'dk-value' })
    + aside(compact, RADIATION_WORD[level], 72, 129, 16, level === 'ok' ? C.ready : ink);
}

export function gravity({ label = 'GRAV', value }, { compact = false } = {}) {
  if (!isNum(value)) return gauge({ label, text: null }, { compact });
  const [cy, r] = [82, 34];
  const head = heading(label, { max: 26, compact });
  const ticks = Array.from({ length: 12 }, (_, i) => `<path d="M72 ${cy - r - 5}v5" stroke="${C.label}" stroke-width="1.5" transform="rotate(${i * 30} 72 ${cy})"/>`).join('');
  const rings = [30, 25, 20].map((q, i) =>
    `<circle cx="72" cy="${cy}" r="${q}" fill="none" stroke="${C.accent}" stroke-width="2" opacity="${num(0.75 - 0.2 * i)}" class="dk-pull" style="animation-delay:${num(-0.7 * i)}s"/>`).join('');
  return ground() + head.svg + `<circle cx="72" cy="${cy}" r="${r}" fill="none" stroke="${C.track}" stroke-width="3"/>` + ticks + rings + rect(50, cy - 13, 44, 26, 13, C.ground, { opacity: 0.9 })
    + valueText(fitValue(value.toFixed(2), 40, 22, 12), 72, cy + 8, C.value, VALUE) + aside(compact, Math.abs(value) < 0.02 ? 'ZERO G' : 'G FIELD', 72, 135, 15, C.label);
}

// ---------- Spiel ----------
const GAME = { game: null, loading: 'LOADING', menu: 'MENU', paused: 'PAUSED', starting: 'STARTING', stale: 'STALE', offline: null };
/** Zustand der Statuskachel aus snapshot.status, game.state und game.menuOpen. */
export function gameState({ status, state, menuOpen } = {}) {
  if (status === 'stale') return 'stale';
  if (status !== 'connected') return 'offline';
  if (state === 'loading') return 'loading';
  if (state === 'frontEnd') return 'menu';
  if (state === 'inGame') return menuOpen === true ? 'paused' : 'game';
  return 'unknown';
}
/** Eigenes Zeichen (Ring mit Umlaufbahn), kein Emblem aus dem Spiel. */
const mark = (color, y, size) =>
  `<g transform="translate(${72 - size / 2} ${y}) scale(${num(size / 96)})" fill="none" stroke="${color}"><circle cx="48" cy="48" r="36" stroke-width="7"/><path d="M5 62C28 76 70 62 92 34" stroke-width="5"/><circle cx="48" cy="48" r="15" fill="${color}" stroke="none"/></g>`;
/** view: mark | fps | serverFps. Bildraten sendet das Spiel nur mit eingeschaltetem Debug. */
export function status({ state, view = 'mark', fps, serverFps }, { compact = false } = {}) {
  const word = pick(GAME, state, null);
  const live = state === 'game' || state === 'loading' || state === 'menu' || state === 'paused';
  if (view === 'fps' || view === 'serverFps') {
    const name = view === 'fps' ? 'FPS' : 'SERVER FPS';
    if (!live) return noData(name, { compact }); // Diese Kachel bekommt keinen Schleier, also hier keine alte Bildrate zeigen
    const rate = view === 'fps' ? fps : serverFps;
    const shown = isNum(rate) && rate > 0;
    return ground() + ring(5, C.accent) + framedHeading(name, 42, 30)
      + (shown ? valueText(fitValue(String(Math.round(rate)), 104, 52, 18), 72, 104, C.value, VALUE) : text('DEBUG OFF', 72, 98, 25, C.absentText));
  }
  const color = live ? C.accent : C.absent;
  const known = live || state === 'offline' || state === 'starting' || state === 'stale';
  return ground() + mark(color, word ? 16 : 24, word ? 80 : 96) + (word ? band(word, live ? C.accent : C.label, compact) : '')
    + (state === 'loading' || state === 'starting' ? trace(color, 5) : known ? ring(5, color) : dashedRing());
}
