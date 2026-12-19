// Telemetrie-Modell: Normfelder, Fieldmap-Auswertung, Normalisierung und Diff. Reine Funktionen.
import { isObject } from '../../../core/json.js';

interface Warning { name: string; level: 'minor' | 'major'; flashing: boolean }
/** Warnlampen der Proto (VehicleAnnunciator), in deren Reihenfolge. */
export const ANNUNCIATOR_LAMPS = ['pwr', 'wpn', 'thr', 'shld', 'cool', 'qdrv', 'radr', 'prox', 'hit', 'misl'] as const;
export type AnnunciatorLamp = (typeof ANNUNCIATOR_LAMPS)[number];
export type LampState = 'nominal' | 'off' | 'minorFlashing' | 'minorOn' | 'majorFlashing' | 'majorOn';
/** Zustand je Lampe. Fehlt eine Lampe, hat das Spiel keinen Zustand gesendet (UNSPECIFIED). */
export type Annunciators = Partial<Record<AnnunciatorLamp, LampState>>;
type StateValue = string | number | boolean | Warning[] | Annunciators;

const STATE_FIELDS = [
  'actor.locomotion', 'vehicle.name', 'vehicle.className', 'vehicle.manufacturer', 'vehicle.type',
  'vehicle.lights', 'vehicle.landed', 'vehicle.gear', 'vehicle.vtol', 'vehicle.doors', 'vehicle.doorsLocked',
  'vehicle.masterMode', 'vehicle.spooled', 'vehicle.speed', 'vehicle.verticalSpeed', 'vehicle.altitude',
  'vehicle.radarAltitude', 'vehicle.hydrogenFuel', 'vehicle.quantumFuel', 'vehicle.health', 'vehicle.shields',
  'vehicle.boost', 'vehicle.power', 'vehicle.warnings', 'vehicle.annunciators',
  // frame.sequence ist intern (Erkennung "eingefroren" im Hub) und wird nicht an Clients gesendet.
  'frame.sequence', 'game.state', 'game.menuOpen',
  'vehicle.ifcs.decoupled', 'vehicle.ifcs.esp', 'vehicle.ifcs.gravityComp', 'vehicle.ifcs.gSafe', 'vehicle.ifcs.cruise',
  'vehicle.ifcs.speedLimiter', 'vehicle.ifcs.proximityAssist', 'vehicle.ifcs.stability', 'vehicle.ifcs.core',
  'vehicle.power.engines', 'vehicle.power.weapons', 'vehicle.power.shields', 'vehicle.power.coolers',
  'vehicle.power.lifeSupport', 'vehicle.power.gravity', 'vehicle.power.sensors',
  'vehicle.quantum', 'actor.crewRole', 'actor.operatorMode', 'weapons.gimbalsLocked',
] as const;
export type StateField = (typeof STATE_FIELDS)[number];

/** Erlaubt im Button-Feld "state". */
export const BUTTON_STATE_FIELDS: readonly StateField[] = [
  'vehicle.lights', 'vehicle.landed', 'vehicle.gear', 'vehicle.vtol', 'vehicle.doors', 'vehicle.doorsLocked',
  'vehicle.masterMode', 'vehicle.spooled', 'vehicle.boost', 'vehicle.power',
  'vehicle.ifcs.decoupled', 'vehicle.ifcs.esp', 'vehicle.ifcs.gravityComp', 'vehicle.ifcs.gSafe', 'vehicle.ifcs.cruise',
  'vehicle.ifcs.speedLimiter', 'vehicle.ifcs.proximityAssist', 'vehicle.ifcs.stability', 'vehicle.ifcs.core',
  'vehicle.power.engines', 'vehicle.power.weapons', 'vehicle.power.shields', 'vehicle.power.coolers',
  'vehicle.power.lifeSupport', 'vehicle.power.gravity', 'vehicle.power.sensors',
  'vehicle.quantum', 'actor.crewRole', 'actor.operatorMode', 'weapons.gimbalsLocked',
];

/** Erlaubt im Feld "field" einer Anzeige (gauge): nur Zahlen. Treibstoff, Hülle und Schilde sind Anteile von 0 bis 1. */
export const GAUGE_FIELDS: readonly StateField[] = [
  'vehicle.speed', 'vehicle.verticalSpeed', 'vehicle.altitude', 'vehicle.radarAltitude',
  'vehicle.hydrogenFuel', 'vehicle.quantumFuel', 'vehicle.health', 'vehicle.shields',
];

const DEPLOY = ['retracted', 'deploying', 'deployed', 'retracting'] as const;
const ENUM_VALUES: Partial<Record<StateField, readonly string[]>> = {
  'actor.locomotion': ['onFoot', 'eva', 'seated'],
  'vehicle.type': ['spaceship', 'ground', 'gravlev', 'boat'],
  'vehicle.gear': DEPLOY,
  'vehicle.vtol': DEPLOY,
  'vehicle.doors': ['open', 'closed'],
  'vehicle.doorsLocked': ['locked', 'unlocked'],
  'vehicle.masterMode': ['nav', 'scm', 'stealth'],
  'game.state': ['frontEnd', 'loading', 'inGame'],
  'vehicle.quantum': ['off', 'idle', 'aligning', 'traveling', 'cooldown'],
  'actor.crewRole': ['pilot', 'gunner', 'crew'],
  'actor.operatorMode': ['inactive', 'flight', 'combat', 'turret', 'missile', 'scanning', 'mining', 'quantumNav', 'refuel', 'salvage'],
};

export type ShipState = Partial<Record<StateField, StateValue>>;

interface FieldSpec {
  type: 'string' | 'number' | 'bool' | 'enum' | 'annunciators' | 'lamps' | 'availability';
  paths: string[];
  implicit?: string | number | boolean;
  values?: Record<string, string>;
  /** Nur availability: an/aus tauschen (z. B. "entkoppelt" aus ifcs_coupled). */
  invert?: boolean;
}
export type FieldMap = Partial<Record<StateField, FieldSpec>>;

export const DEFAULT_THRESHOLDS: Partial<Record<StateField, number>> = {
  'vehicle.speed': 0.5, 'vehicle.verticalSpeed': 0.2, 'vehicle.altitude': 1, 'vehicle.radarAltitude': 1,
  'vehicle.hydrogenFuel': 0.002, 'vehicle.quantumFuel': 0.002, 'vehicle.health': 0.005, 'vehicle.shields': 0.005,
};

const FIELD_SET: ReadonlySet<string> = new Set(STATE_FIELDS);
const TYPES = ['string', 'number', 'bool', 'enum', 'annunciators', 'lamps', 'availability'];

export function parseFieldmap(raw: unknown, warn: (msg: string) => void = () => {}): FieldMap {
  const out: FieldMap = {};
  if (!isObject(raw) || !isObject(raw.fields)) {
    warn('Fieldmap: Datei hat kein Objekt "fields".');
    return out;
  }
  for (const [key, val] of Object.entries(raw.fields)) {
    if (!FIELD_SET.has(key)) { warn(`Fieldmap: unbekanntes Feld "${key}" ignoriert.`); continue; }
    const field = key as StateField;
    if (!isObject(val) || typeof val.type !== 'string' || !TYPES.includes(val.type)) {
      warn(`Fieldmap: Feld "${key}" hat keinen gültigen Typ.`); continue;
    }
    const paths = Array.isArray(val.paths) ? val.paths.filter((p): p is string => typeof p === 'string' && p.length > 0) : [];
    if (paths.length === 0) { warn(`Fieldmap: Feld "${key}" hat keine Pfade.`); continue; }
    const spec: FieldSpec = { type: val.type as FieldSpec['type'], paths };
    if (typeof val.implicit === 'string' || typeof val.implicit === 'number' || typeof val.implicit === 'boolean') spec.implicit = val.implicit;
    if (val.invert !== undefined) {
      if (spec.type !== 'availability' || typeof val.invert !== 'boolean') { warn(`Fieldmap: Feld "${key}" hat ungültiges "invert".`); continue; }
      if (val.invert) spec.invert = true;
    }
    if (spec.type === 'enum') {
      const allowed = ENUM_VALUES[field];
      const values: Record<string, string> = {};
      let ok = !!allowed && isObject(val.values);
      if (ok) {
        for (const [rk, rv] of Object.entries(val.values as Record<string, unknown>)) {
          if (typeof rv !== 'string' || !allowed!.includes(rv)) { ok = false; break; }
          values[rk] = rv;
        }
      }
      if (!ok || Object.keys(values).length === 0) { warn(`Fieldmap: Feld "${key}" hat ungültige Enum-Werte.`); continue; }
      spec.values = values;
    }
    out[field] = spec;
  }
  return out;
}

type Lookup = { leaf: unknown; parentIsObject: boolean };
function lookup(raw: unknown, path: string): Lookup {
  const segs = path.split('.');
  let cur: unknown = raw;
  for (let i = 0; i < segs.length - 1; i++) {
    if (!isObject(cur)) return { leaf: undefined, parentIsObject: false };
    cur = cur[segs[i]];
  }
  if (!isObject(cur)) return { leaf: undefined, parentIsObject: false };
  return { leaf: cur[segs[segs.length - 1]], parentIsObject: true };
}

const ANNUNCIATOR_NAMES: Record<string, [Warning['level'], boolean]> = {
  MINOR_ON: ['minor', false], MINOR_FLASHING: ['minor', true], MAJOR_ON: ['major', false], MAJOR_FLASHING: ['major', true],
};
// Zahlenwerte laut offizieller Proto (VehicleAnnunciator.AnnunciatorState, SDK 0.2.0 / SC 5.0.0):
// 1 NOMINAL, 2 OFF, 3 MINOR_FLASHING, 4 MINOR_ON, 5 MAJOR_FLASHING, 6 MAJOR_ON.
const ANNUNCIATOR_NUMBERS: Record<number, [Warning['level'], boolean]> = {
  3: ['minor', true], 4: ['minor', false], 5: ['major', true], 6: ['major', false],
};

function annunciators(v: unknown): Warning[] | undefined {
  if (!isObject(v)) return undefined;
  const major: Warning[] = [];
  const minor: Warning[] = [];
  for (const [name, val] of Object.entries(v)) {
    let hit: [Warning['level'], boolean] | undefined;
    if (typeof val === 'number') hit = ANNUNCIATOR_NUMBERS[val];
    else if (typeof val === 'string') {
      const m = /(MINOR_ON|MINOR_FLASHING|MAJOR_ON|MAJOR_FLASHING)$/.exec(val);
      if (m) hit = ANNUNCIATOR_NAMES[m[1]];
    }
    if (!hit) continue;
    (hit[0] === 'major' ? major : minor).push({ name: name.toUpperCase(), level: hit[0], flashing: hit[1] });
  }
  return [...major, ...minor];
}

const LAMP_STATES: Record<number, LampState> = { 1: 'nominal', 2: 'off', 3: 'minorFlashing', 4: 'minorOn', 5: 'majorFlashing', 6: 'majorOn' };
const LAMP_NAMES: Record<string, LampState> = {
  NOMINAL: 'nominal', OFF: 'off', MINOR_FLASHING: 'minorFlashing', MINOR_ON: 'minorOn', MAJOR_FLASHING: 'majorFlashing', MAJOR_ON: 'majorOn',
};

/** Alle Lampen mit Zustand (auch NOMINAL und OFF), in fester Reihenfolge. Unbekannte Lampen und Werte fallen weg. */
function lamps(v: unknown): Annunciators | undefined {
  if (!isObject(v)) return undefined;
  const out: Annunciators = {};
  for (const lamp of ANNUNCIATOR_LAMPS) {
    const val = v[lamp];
    let hit: LampState | undefined;
    if (typeof val === 'number') hit = LAMP_STATES[val];
    else if (typeof val === 'string') {
      const m = /(?:^|_)(NOMINAL|OFF|MINOR_FLASHING|MINOR_ON|MAJOR_FLASHING|MAJOR_ON)$/.exec(val);
      if (m) hit = LAMP_NAMES[m[1]];
    }
    if (hit) out[lamp] = hit;
  }
  return out;
}

function convert(spec: FieldSpec, leaf: unknown): StateValue | undefined {
  switch (spec.type) {
    case 'string': return typeof leaf === 'string' ? leaf : undefined;
    case 'number': return typeof leaf === 'number' && Number.isFinite(leaf) ? leaf : undefined;
    case 'bool': return typeof leaf === 'boolean' ? leaf : undefined;
    case 'enum':
      if (typeof leaf !== 'string' && typeof leaf !== 'number') return undefined;
      return spec.values && Object.prototype.hasOwnProperty.call(spec.values, String(leaf)) ? spec.values[String(leaf)] : undefined;
    case 'annunciators': return annunciators(leaf);
    case 'lamps': return lamps(leaf);
    case 'availability': {
      // proto3 ohne Standardwerte: fehlendes enabled/active heißt false. enabled=false: im Schiff nicht vorhanden.
      if (!isObject(leaf)) return undefined;
      if (leaf.enabled !== true) return 'unavailable';
      return (leaf.active === true) !== (spec.invert === true) ? 'on' : 'off';
    }
  }
}

export function normalize(raw: unknown, map: FieldMap): ShipState {
  const out: ShipState = {};
  if (!isObject(raw)) return out;
  for (const field of STATE_FIELDS) {
    const spec = map[field];
    if (!spec) continue;
    let value: StateValue | undefined;
    let leafPresent = false;
    let parentThere = false;
    for (const p of spec.paths) {
      const { leaf, parentIsObject } = lookup(raw, p);
      if (parentIsObject) parentThere = true;
      if (leaf === undefined) continue;
      leafPresent = true;
      value = convert(spec, leaf);
      if (value !== undefined) break;
    }
    if (value === undefined && !leafPresent && parentThere && spec.implicit !== undefined) value = spec.implicit;
    if (value !== undefined) out[field] = value;
  }
  return out;
}

function same(a: StateValue, b: StateValue, threshold: number | undefined): boolean {
  if (typeof a === 'number' && typeof b === 'number') {
    return threshold === undefined ? a === b : Math.abs(a - b) < threshold;
  }
  // Listen und Lampen-Objekte werden in fester Reihenfolge gebaut: Vergleich über JSON genügt.
  if (typeof a === 'object' || typeof b === 'object') return JSON.stringify(a) === JSON.stringify(b);
  return a === b;
}

export function diff(prev: ShipState, next: ShipState, thresholds: Partial<Record<StateField, number>> = {}): { changed: ShipState; removed: StateField[] } {
  const changed: ShipState = {};
  const removed: StateField[] = [];
  for (const field of STATE_FIELDS) {
    const a = prev[field];
    const b = next[field];
    if (b === undefined) { if (a !== undefined) removed.push(field); continue; }
    if (a === undefined || !same(a, b, thresholds[field])) (changed as Record<string, StateValue>)[field] = b;
  }
  return { changed, removed };
}
