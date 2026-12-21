// Namen und Zustände der Kacheln auf Deutsch, für Vorlesehilfe, Tooltip und Bearbeiten. Reine Daten und Texte, kein DOM.
import { isNum, pick } from './draw.js';

const FIELDS = {
  'vehicle.gear': 'Fahrwerk', 'vehicle.vtol': 'VTOL-Triebwerke', 'vehicle.lights': 'Außenlicht', 'vehicle.lightAmp': 'Restlichtverstärker',
  'vehicle.doors': 'Türen', 'vehicle.doorsLocked': 'Türverriegelung', 'vehicle.powerAll': 'Energie gesamt', 'vehicle.power.engines': 'Triebwerke',
  'vehicle.power.weapons': 'Waffen-Energie', 'vehicle.power.shields': 'Schildgeneratoren', 'vehicle.ifcs.decoupled': 'Entkoppelter Flug',
  'vehicle.ifcs.esp': 'Zielhilfe ESP', 'vehicle.ifcs.gravityComp': 'Schwerkraft-Ausgleich', 'vehicle.ifcs.gSafe': 'G-Safe', 'vehicle.ifcs.cruise': 'Tempomat',
  'vehicle.ifcs.speedLimiter': 'Tempobegrenzer', 'vehicle.ifcs.proximityAssist': 'Annäherungshilfe', 'vehicle.ifcs.stability': 'Stabilitätshilfe',
  'vehicle.ifcs.core': 'IFCS-Kern', 'vehicle.ifcs.proximityLanding': 'Annäherungshilfe beim Landen', 'vehicle.ifcs.gSafeOffInBoost': 'G-Safe bei Boost aus',
  'vehicle.ifcs.brakeBoost': 'Bremse löst Boost aus', 'vehicle.ifcs.surfaces': 'Steuerflächen', 'vehicle.ifcs.windComp': 'Wind-Ausgleich',
  'weapons.gimbalsLocked': 'Waffen-Gimbal', 'weapons.staggered': 'Versetztes Feuer', 'weapons.precisionLines': 'Ziellinien', 'weapons.singlePip': 'Einzelner Zielpunkt',
  'weapons.lagPip': 'Nachlaufender Zielpunkt', 'weapons.pipFade': 'Zielpunkte ausblenden', 'weapons.magnified': 'Vergrößerte Waffenanzeige',
  'vehicle.speed': 'Geschwindigkeit', 'vehicle.shields': 'Schilde', 'vehicle.health': 'Hülle', 'vehicle.hydrogenFuel': 'Wasserstoff', 'vehicle.quantumFuel': 'Quantum-Treibstoff',
  'vehicle.gForce': 'G-Kraft', 'vehicle.airDensity': 'Luftdichte', 'actor.health': 'Gesundheit', 'actor.oxygen': 'Sauerstoff', 'actor.hunger': 'Hunger', 'actor.thirst': 'Durst',
  'actor.bodyTemp': 'Körpertemperatur', 'actor.heartRate': 'Herzfrequenz', 'actor.intoxication': 'Rausch', 'actor.gravity': 'Schwerkraft', 'actor.pressure': 'Luftdruck',
  'actor.locomotion': 'Fortbewegung', 'actor.crewRole': 'Rolle an Bord', 'actor.crimeStat': 'CrimeStat', 'actor.balance': 'Kontostand',
  'environment.radiation': 'Strahlung', 'environment.breathable': 'Atemluft', 'environment.temperature': 'Außentemperatur',
};
const LAMPS = {
  pwr: 'Warnlampe Energie', wpn: 'Warnlampe Waffen', thr: 'Warnlampe Triebwerke', shld: 'Warnlampe Schilde', cool: 'Warnlampe Kühlung',
  qdrv: 'Warnlampe Quantum-Antrieb', radr: 'Warnlampe Radar', prox: 'Warnlampe Annäherung', hit: 'Warnlampe Treffer', misl: 'Warnlampe Rakete',
};
const TYPES = { boost: 'Boost', master: 'Master-Modus', operator: 'Betriebsmodus', quantum: 'Quantum-Antrieb', mission: 'Verfolgter Auftrag', status: 'Spielzustand' };

/** Was die Kachel ist, unabhängig vom Zustand. Leer, wenn die Beschriftung alles sagt. */
export function whatIs(tile) {
  if (tile.type === 'lamp') return pick(LAMPS, tile.lamp, '');
  if (tile.type === 'toggle' || tile.type === 'gauge') return pick(FIELDS, tile.field, '');
  return pick(TYPES, tile.type, '');
}

const TOGGLE = {
  on: 'an', off: 'aus', deploying: 'fährt aus', retracting: 'fährt ein', waiting: 'wartet',
  unavailable: 'in diesem Schiff nicht vorhanden', plain: 'Zustand unbekannt',
};
const OUT = { on: 'ausgefahren', off: 'eingefahren' };
const TOGGLE_BY_FIELD = {
  'vehicle.gear': OUT, 'vehicle.vtol': OUT, 'vehicle.doors': { on: 'offen', off: 'geschlossen' },
  'vehicle.doorsLocked': { on: 'verriegelt', off: 'entriegelt' }, 'weapons.gimbalsLocked': { on: 'frei', off: 'fest' },
};
export const toggleWord = (field, state) => pick(pick(TOGGLE_BY_FIELD, field, {}), state, null) ?? pick(TOGGLE, state, 'unbekannt');

const LAMP = { off: 'aus', nominal: 'in Ordnung', minorOn: 'Warnung', minorFlashing: 'Warnung, blinkt', majorOn: 'Alarm', majorFlashing: 'Alarm, blinkt' };
export const lampWord = (state) => pick(LAMP, state, 'kein Wert');

const MASTER = { nav: 'NAV', scm: 'SCM', stealth: 'Stealth' };
export function masterWord(mode, spooled) {
  const word = pick(MASTER, mode, null);
  return word ? `${word}${spooled === false ? ', wechselt' : ''}` : 'unbekannt';
}

const OPERATOR = {
  inactive: 'inaktiv', flight: 'Flug', combat: 'Kampf', turret: 'Geschütz', missile: 'Raketen', scanning: 'Scannen', mining: 'Mining',
  salvage: 'Salvage', refuel: 'Tanken', quantumNav: 'Quantum',
};
export const operatorWord = (mode) => pick(OPERATOR, mode, 'unbekannt');

const BOOST = { idle: 'bereit', spool: 'lädt hoch', active: 'aktiv', low: 'fast leer', recharge: 'lädt nach' };
export function boostWord(phase, ratio) {
  const word = pick(BOOST, phase, null);
  return word && isNum(ratio) ? `${word}, ${Math.round(ratio * 100)} Prozent` : 'kein Wert';
}

const QUANTUM = {
  off: 'aus, nur im Modus NAV', none: 'nicht verbaut', idle: 'kein Ziel', spool: 'lädt', ready: 'sprungbereit', align: 'richtet aus', travel: 'unterwegs', cooldown: 'kühlt ab',
};
export function quantumWord({ state, ratio, destination }) {
  if (state === 'idle' && destination) return `bereit, Ziel ${destination}`;
  const share = state === 'spool' && isNum(ratio) ? `, ${Math.round(ratio * 100)} Prozent` : '';
  const goal = (state === 'travel' || state === 'align') && destination ? `, Ziel ${destination}` : '';
  return pick(QUANTUM, state, 'unbekannt') + share + goal;
}

const GAME = { game: 'im Spiel', loading: 'lädt', menu: 'Hauptmenü', paused: 'Menü offen', stale: 'eingefroren', offline: 'keine Verbindung zum Spiel' };
export const gameWord = (state) => pick(GAME, state, 'unbekannt');

// ---------- Anzeigen ----------
const UNITS = {
  'vehicle.speed': 'm/s', 'vehicle.shields': 'Prozent', 'vehicle.health': 'Prozent', 'vehicle.hydrogenFuel': 'Prozent', 'vehicle.quantumFuel': 'Prozent', 'vehicle.gForce': 'G',
  'vehicle.airDensity': 'kg/m³', 'actor.health': 'Prozent', 'actor.oxygen': 'Prozent', 'actor.hunger': 'Prozent', 'actor.thirst': 'Prozent', 'actor.bodyTemp': 'Grad',
  'actor.heartRate': 'Schläge pro Minute', 'actor.gravity': 'G', 'actor.pressure': 'Hektopascal', 'actor.balance': 'aUEC', 'environment.temperature': 'Grad',
};
const HECTOPASCAL = 1013.25;
const DIGITS = { 'vehicle.gForce': 1, 'vehicle.airDensity': 2, 'actor.bodyTemp': 1, 'actor.gravity': 2, 'environment.radiation': 3, 'environment.temperature': 1 };
const WORDS = {
  'actor.locomotion': { onFoot: 'zu Fuß', eva: 'EVA', seated: 'im Sitz' }, 'actor.crewRole': { pilot: 'Pilot', gunner: 'Schütze', crew: 'Crew' },
  'actor.intoxication': { 0: 'nüchtern', 1: 'leicht', 2: 'berauscht', 3: 'Überdosis' }, 'environment.breathable': { true: 'atembar', false: 'nicht atembar' },
};
const SWITCH = { true: 'an', false: 'aus', on: 'an', off: 'aus', unavailable: 'in diesem Schiff nicht vorhanden' };

/** Wert einer Anzeige mit Einheit, gerundet wie auf der Kachel. */
export function gaugeWord(field, value) {
  if (value === undefined || value === null) return 'kein Wert';
  const words = pick(WORDS, field, null);
  if (words) return pick(words, String(value), 'kein Wert');
  if (!isNum(value)) return pick(SWITCH, String(value), 'kein Wert');
  const unit = pick(UNITS, field, '');
  const shown = unit === 'Prozent' ? value * 100 : field === 'actor.pressure' ? value * HECTOPASCAL : value;
  return `${shown.toFixed(pick(DIGITS, field, 0))} ${unit}`.trim();
}
