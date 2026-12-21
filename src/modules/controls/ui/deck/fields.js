// Telemetrie-Feld -> Anzeige: Maßstab, Text, Schwellen und Darstellung je Normfeld (Liste DECK_FIELDS in telemetry/model.ts).
// Rein: Daten rein, SVG-Text raus. Schalter, Warnlampen, Modi, Boost, Quantum, Auftrag und Status zeichnen tiles.js und instruments.js,
// weil sie mehrere Felder oder einen Druck brauchen.
import { isNum, pick } from './draw.js';
import { balance, bodyTemp, crimestat, density, gravity, heartRate, radiation, speed } from './instruments.js';
import { gauge } from './tiles.js';

/** Anteil 0 bis 1 -> Prozent. Nur ein leerer Wert zeigt 0: Knapp darüber steht mindestens die kleinste Stufe. */
const percent = (digits = 0) => (v) => ({ text: Math.max(v > 0 ? 10 ** -digits : 0, v * 100).toFixed(digits), value: v * 100, ratio: v });
const fixed = (digits, unit = '', factor = 1) => (v) => {
  const text = (v * factor).toFixed(digits);
  return { text: `${Number(text) === 0 ? text.replace('-', '') : text}${unit}`, value: v };
};
const words = (table) => (v) => ({ text: pick(table, String(v), null) });
const SWITCH = words({ on: 'ON', off: 'OFF', true: 'ON', false: 'OFF', unavailable: 'N/A' });

const FUEL = { low: { warning: 50, danger: 20 } };
const VITAL = { low: { warning: 50, danger: 25, critical: 10 } };
const HPA = 1013.25;

/** read: roher Wert -> { text, value, ratio } für gauge(), der Rest sind feste Angaben dazu. */
const GAUGES = {
  'vehicle.shields': { read: percent(), view: 'cells', look: 'shield' },
  'vehicle.health': { read: percent(), view: 'bar' },
  'vehicle.hydrogenFuel': { read: percent(), view: 'bar', ...FUEL },
  'vehicle.quantumFuel': { read: percent(), view: 'bar', ...FUEL },
  'vehicle.gForce': { read: fixed(1) },
  'vehicle.ifcs.proximityLanding': { read: SWITCH },
  'vehicle.ifcs.gSafeOffInBoost': { read: SWITCH },
  'vehicle.ifcs.brakeBoost': { read: SWITCH },
  'actor.health': { read: percent(), view: 'tank', look: 'health', ...VITAL },
  'actor.oxygen': { read: percent(), view: 'segments', ...VITAL },
  'actor.hunger': { read: percent(1), view: 'bar' },
  'actor.thirst': { read: percent(1), view: 'bar' },
  'actor.intoxication': { read: words({ 0: 'SOBER', 1: 'MILD', 2: 'INTOX', 3: 'OVERDOSE' }) },
  'actor.pressure': { read: fixed(0, '', HPA), view: 'line' },
  'actor.locomotion': { read: words({ onFoot: 'ON FOOT', eva: 'EVA', seated: 'SEATED' }) },
  'actor.crewRole': { read: words({ pilot: 'PILOT', gunner: 'GUNNER', crew: 'CREW' }) },
  'environment.breathable': { read: words({ true: 'AIR OK', false: 'HAZARD' }) },
  'environment.temperature': { read: fixed(1, '°'), view: 'line', low: { warning: -20 }, high: { warning: 40 } },
};
const INSTRUMENTS = {
  'vehicle.speed': speed, 'vehicle.airDensity': density, 'actor.heartRate': heartRate, 'actor.bodyTemp': bodyTemp, 'actor.gravity': gravity,
  'environment.radiation': radiation, 'actor.balance': balance,
  'actor.crimeStat': ({ value, ...rest }, options) => crimestat({ ...rest, level: value }, options),
};
const NUMERIC = new Set(['vehicle.shields', 'vehicle.health', 'vehicle.hydrogenFuel', 'vehicle.quantumFuel', 'vehicle.gForce', 'actor.health', 'actor.oxygen', 'actor.hunger',
  'actor.thirst', 'actor.pressure', 'environment.temperature']);

/** Darstellung einer Anzeige: die gewählte, sonst die übliche des Felds. */
export const viewOf = (field, view) => view ?? (field === 'actor.balance' ? 'line' : pick(GAUGES, field, {}).view);

/** Felder, die fieldTile() zeichnen kann. */
export const FIELD_TILES = [...Object.keys(GAUGES), ...Object.keys(INSTRUMENTS)];

/**
 * Anzeige-Kachel eines Felds. value: Wert aus snapshot.state[field], fehlt er, steht "—".
 * Wahlfrei: label, view (statt der üblichen Darstellung), trail (createTrail), history (createHistory), acceleration (nur Tempo), personalAvailable.
 */
export function fieldTile({ field, value, label, view, ...rest }, options = {}) {
  const instrument = pick(INSTRUMENTS, field, null);
  if (instrument && !(field === 'vehicle.speed' && (view === 'line' || view === 'monitor'))) return instrument({ label, value, ...rest }, options);
  if (field === 'vehicle.speed') return gauge({ ...rest, label: `${label ?? 'SPEED'}${options.compact && isNum(value) ? ' M/S' : ''}`, text: isNum(value) ? String(Math.round(value) + 0) : null, unit: 'M/S', view, ...(view === 'monitor' && isNum(value) ? { ratio: Math.min(1, Math.log1p(Math.max(0, value)) / Math.log1p(1500)) } : {}) }, options);
  const { read, ...fixedParts } = pick(GAUGES, field, { read: () => ({ text: null }) });
  const known = NUMERIC.has(field) ? isNum(value) : value !== undefined && value !== null;
  return gauge({ ...rest, ...fixedParts, ...(view ? { view } : {}), label, ...(known ? read(value) : { text: null }) }, options);
}
