// Telemetrie-Modell: Normfelder, Fieldmap-Auswertung, Normalisierung und Diff. Reine Funktionen.
import { isObject } from '../../../core/json.js';
import type { TelemetryPlace } from '../../../core/types.js';

interface Warning { name: string; level: 'minor' | 'major'; flashing: boolean }
/** Warnlampen der Proto (VehicleAnnunciator), in deren Reihenfolge. */
export const ANNUNCIATOR_LAMPS = ['pwr', 'wpn', 'thr', 'shld', 'cool', 'qdrv', 'radr', 'prox', 'hit', 'misl'] as const;
export type AnnunciatorLamp = (typeof ANNUNCIATOR_LAMPS)[number];
export type LampState = 'nominal' | 'off' | 'minorFlashing' | 'minorOn' | 'majorFlashing' | 'majorOn';
/** Zustand je Lampe. Fehlt eine Lampe, hat das Spiel keinen Zustand gesendet (UNSPECIFIED). */
export type Annunciators = Partial<Record<AnnunciatorLamp, LampState>>;
/** Verfolgter Auftrag, wie er im Bild steht. details kommt nur einmal je revision, siehe createContractMemory. */
interface TrackedContract { revision: number; details?: ContractDetails }
/** Nur was die Kachel zeigt. endsAt: UTC-Millisekunden, fehlt ohne Zeitlimit. */
interface ContractDetails { title: string; completed: number; total: number; endsAt?: number }
/** Auftrag, wie ihn die Clients bekommen. updating: neuer Stand angekündigt, Details noch nicht da. */
export type ContractState = { updating: true } | ContractDetails;
type StateValue = string | number | boolean | Warning[] | Annunciators | TrackedContract | ContractState | TelemetryPlace[];

const STATE_FIELDS = [
  'actor.locomotion', 'vehicle.name', 'vehicle.className', 'vehicle.manufacturer', 'vehicle.type',
  'vehicle.lights', 'vehicle.landed', 'vehicle.gear', 'vehicle.vtol', 'vehicle.doors', 'vehicle.doorsLocked',
  'vehicle.masterMode', 'vehicle.spooled', 'vehicle.speed', 'vehicle.verticalSpeed', 'vehicle.altitude',
  'vehicle.radarAltitude', 'vehicle.hydrogenFuel', 'vehicle.quantumFuel', 'vehicle.health', 'vehicle.shields',
  'vehicle.boost', 'vehicle.power', 'vehicle.warnings', 'vehicle.annunciators',
  // frame.sequence ist intern (Erkennung "eingefroren" im Hub) und wird nicht an Clients gesendet.
  'frame.sequence',
  // actor.location ebenso: nur für andere Module auf dem PC (Hub: location()).
  'actor.location',
  'game.state', 'game.menuOpen',
  'vehicle.ifcs.decoupled', 'vehicle.ifcs.esp', 'vehicle.ifcs.gravityComp', 'vehicle.ifcs.gSafe', 'vehicle.ifcs.cruise',
  'vehicle.ifcs.speedLimiter', 'vehicle.ifcs.proximityAssist', 'vehicle.ifcs.stability', 'vehicle.ifcs.core',
  'vehicle.power.engines', 'vehicle.power.weapons', 'vehicle.power.shields', 'vehicle.power.coolers',
  'vehicle.power.lifeSupport', 'vehicle.power.gravity', 'vehicle.power.sensors',
  'vehicle.quantum', 'actor.crewRole', 'actor.operatorMode', 'weapons.gimbalsLocked',
  'vehicle.lightAmp', 'vehicle.powerAll', 'vehicle.gForce', 'vehicle.airDensity',
  'vehicle.boostReserves', 'vehicle.boostOutput', 'vehicle.boostCritical',
  'vehicle.ifcs.proximityLanding', 'vehicle.ifcs.gSafeOffInBoost', 'vehicle.ifcs.brakeBoost', 'vehicle.ifcs.surfaces', 'vehicle.ifcs.windComp',
  'vehicle.quantumSpool', 'vehicle.quantumCalibration', 'vehicle.quantumDestination', 'vehicle.quantumEta', 'vehicle.quantumDistance',
  'weapons.staggered', 'weapons.precisionLines', 'weapons.singlePip', 'weapons.lagPip', 'weapons.pipFade', 'weapons.magnified',
  'actor.health', 'actor.oxygen', 'actor.hunger', 'actor.thirst', 'actor.bodyTemp', 'actor.heartRate', 'actor.intoxication',
  'actor.gravity', 'actor.pressure', 'environment.radiation', 'environment.breathable', 'environment.temperature',
  'actor.crimeStat', 'actor.balance', 'actor.contract', 'game.fps', 'game.serverFps',
  // Abgeleitet aus actor.health, steht nicht in der Fieldmap.
  'actor.dead',
] as const;
export type StateField = (typeof STATE_FIELDS)[number];

/**
 * Persönliche Werte: normalize liefert sie nur auf Anforderung, der Hub gibt sie nur weiter, solange eine Anzeige sie
 * braucht. Nie loggen.
 */
export const PERSONAL_FIELDS: readonly StateField[] = ['actor.balance', 'actor.crimeStat', 'actor.contract'];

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

/** Erlaubt auf Kacheln im Deck. Anteile (Treibstoff, Schilde, Boost, Vitalwerte, Quantum) sind 0 bis 1. */
export const DECK_FIELDS: readonly StateField[] = [
  'vehicle.speed', 'vehicle.shields', 'vehicle.health', 'vehicle.hydrogenFuel', 'vehicle.quantumFuel', 'vehicle.gForce', 'vehicle.airDensity',
  'vehicle.boost', 'vehicle.boostReserves', 'vehicle.boostOutput', 'vehicle.boostCritical',
  'vehicle.masterMode', 'vehicle.spooled', 'vehicle.annunciators',
  'vehicle.gear', 'vehicle.vtol', 'vehicle.lights', 'vehicle.lightAmp', 'vehicle.doors', 'vehicle.doorsLocked',
  'vehicle.powerAll', 'vehicle.power.engines', 'vehicle.power.weapons', 'vehicle.power.shields',
  'vehicle.ifcs.decoupled', 'vehicle.ifcs.esp', 'vehicle.ifcs.gravityComp', 'vehicle.ifcs.gSafe', 'vehicle.ifcs.cruise',
  'vehicle.ifcs.speedLimiter', 'vehicle.ifcs.proximityAssist', 'vehicle.ifcs.stability', 'vehicle.ifcs.core',
  'vehicle.ifcs.proximityLanding', 'vehicle.ifcs.gSafeOffInBoost', 'vehicle.ifcs.brakeBoost', 'vehicle.ifcs.surfaces', 'vehicle.ifcs.windComp',
  'vehicle.quantum', 'vehicle.quantumSpool', 'vehicle.quantumCalibration', 'vehicle.quantumDestination', 'vehicle.quantumEta', 'vehicle.quantumDistance',
  'weapons.gimbalsLocked', 'weapons.staggered', 'weapons.precisionLines', 'weapons.singlePip', 'weapons.lagPip', 'weapons.pipFade', 'weapons.magnified',
  'actor.locomotion', 'actor.crewRole', 'actor.operatorMode', 'actor.dead',
  'actor.health', 'actor.oxygen', 'actor.hunger', 'actor.thirst', 'actor.bodyTemp', 'actor.heartRate', 'actor.intoxication',
  'actor.gravity', 'actor.pressure', 'environment.radiation', 'environment.breathable', 'environment.temperature',
  'actor.crimeStat', 'actor.balance', 'actor.contract', 'game.state', 'game.menuOpen', 'game.fps', 'game.serverFps',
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
  type: 'string' | 'number' | 'bool' | 'enum' | 'annunciators' | 'lamps' | 'availability' | 'gauge' | 'allTrue' | 'firstPresent' | 'contract' | 'location';
  paths: string[];
  implicit?: string | number | boolean;
  values?: Record<string, string>;
  /** Nur availability: an/aus tauschen (z. B. "entkoppelt" aus ifcs_coupled). */
  invert?: boolean;
  /** Nur gauge ({ current, max }): "ratio" = current / max (0 bis 1), sonst current. */
  scale?: 'current' | 'ratio';
  /** Nur allTrue: diese Schalter des Objekts müssen alle an sein. */
  keys?: string[];
}
export type FieldMap = Partial<Record<StateField, FieldSpec>>;

export const DEFAULT_THRESHOLDS: Partial<Record<StateField, number>> = {
  'vehicle.speed': 0.5, 'vehicle.verticalSpeed': 0.2, 'vehicle.altitude': 1, 'vehicle.radarAltitude': 1,
  'vehicle.hydrogenFuel': 0.002, 'vehicle.quantumFuel': 0.002, 'vehicle.health': 0.005, 'vehicle.shields': 0.005,
  'vehicle.gForce': 0.05, 'vehicle.airDensity': 0.005, 'vehicle.boostReserves': 0.01, 'vehicle.boostOutput': 0.01,
  'vehicle.quantumSpool': 0.01, 'vehicle.quantumCalibration': 0.01, 'vehicle.quantumEta': 0.5, 'vehicle.quantumDistance': 1_000_000,
  'actor.health': 0.005, 'actor.oxygen': 0.005, 'actor.hunger': 0.005, 'actor.thirst': 0.005, 'actor.bodyTemp': 0.1, 'actor.heartRate': 1,
  'actor.gravity': 0.01, 'actor.pressure': 0.001, 'environment.radiation': 0.001, 'environment.temperature': 0.1,
  'game.fps': 1, 'game.serverFps': 0.5,
};

/**
 * Hier zählt das genaue Erreichen von 0 oder 1 (leer, voll, sprungbereit), auch unterhalb der Schwelle. Nur in diese
 * Richtung, damit ein um 1 zitternder Wert nicht ständig gesendet wird.
 */
const EXACT_ENDS: ReadonlySet<StateField> = new Set<StateField>([
  'vehicle.boostReserves', 'vehicle.boostOutput', 'vehicle.quantumSpool', 'vehicle.quantumCalibration',
  'actor.health', 'actor.oxygen', 'actor.hunger', 'actor.thirst', 'actor.heartRate',
]);

const FIELD_SET: ReadonlySet<string> = new Set(STATE_FIELDS);
const TYPES = ['string', 'number', 'bool', 'enum', 'annunciators', 'lamps', 'availability', 'gauge', 'allTrue', 'firstPresent', 'contract', 'location'];

export function parseFieldmap(raw: unknown, warn: (msg: string) => void = () => {}): FieldMap {
  const out: FieldMap = {};
  if (!isObject(raw) || !isObject(raw.fields)) {
    warn('Fieldmap: Datei hat kein Objekt "fields".');
    return out;
  }
  for (const [key, val] of Object.entries(raw.fields)) {
    if (!FIELD_SET.has(key)) { warn(`Fieldmap: unbekanntes Feld "${key}" ignoriert.`); continue; }
    const field = key as StateField;
    if (field === 'actor.dead') { warn('Fieldmap: Feld "actor.dead" wird aus actor.health berechnet und hier ignoriert.'); continue; }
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
    // Der Hub baut auf der Form von contract auf, und kein anderes Feld darf Auftragsdaten tragen
    if ((field === 'actor.contract') !== (spec.type === 'contract')) { warn(`Fieldmap: Feld "${key}" hat keinen passenden Typ.`); continue; }
    // Der Hub nimmt actor.location aus dem Stand. Unter anderem Namen ginge der Standort an die Geräte
    if ((field === 'actor.location') !== (spec.type === 'location')) { warn(`Fieldmap: Feld "${key}" hat keinen passenden Typ.`); continue; }
    if (val.scale !== undefined) {
      if (spec.type !== 'gauge' || (val.scale !== 'current' && val.scale !== 'ratio')) { warn(`Fieldmap: Feld "${key}" hat ungültiges "scale".`); continue; }
      spec.scale = val.scale;
    }
    if (spec.type === 'allTrue') {
      const keys = Array.isArray(val.keys) ? val.keys.filter((k): k is string => typeof k === 'string' && k.length > 0) : [];
      if (keys.length === 0) { warn(`Fieldmap: Feld "${key}" hat keine "keys".`); continue; }
      spec.keys = keys;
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

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** Teilfeld einer Nachricht: snake_case zuerst, camelCase als Alternative. */
function part(msg: Record<string, unknown>, key: string): unknown {
  return msg[key] ?? msg[key.replace(/_(\w)/g, (_, c: string) => c.toUpperCase())];
}

/** { current, max }: proto3 lässt current 0 weg. Ohne max ist die Anzeige nicht belegt, also kein Wert. */
function gauge(v: unknown, scale: FieldSpec['scale']): number | undefined {
  if (!isObject(v)) return undefined;
  const current = v.current === undefined ? 0 : num(v.current);
  const max = num(v.max);
  if (current === undefined || max === undefined || max <= 0) return undefined;
  return scale === 'ratio' ? Math.min(1, Math.max(0, current / max)) : current;
}

/** Auftraggeber, Auftrags-ID und Zieltext werden bewusst nicht übernommen: keine Kachel zeigt sie. */
function contract(v: unknown): TrackedContract | undefined {
  if (!isObject(v)) return undefined;
  const out: TrackedContract = { revision: num(v.revision) ?? 0 };
  if (isObject(v.details)) {
    const title = part(v.details, 'title');
    out.details = {
      title: typeof title === 'string' ? title : '',
      completed: num(part(v.details, 'objectives_completed')) ?? 0,
      total: num(part(v.details, 'objectives_total')) ?? 0,
    };
    const endsAt = num(part(v.details, 'ends_at_unix_ms'));
    if (endsAt !== undefined) out.details.endsAt = endsAt;
  }
  return out;
}

/** Standort als Kette, außen zuerst. Fehlt die Liste (proto3: leer), nennt das Spiel keinen Ort. */
function location(v: unknown): TelemetryPlace[] | undefined {
  if (!isObject(v)) return undefined;
  const list = v.hierarchy ?? [];
  if (!Array.isArray(list) || !list.every(isObject)) return undefined;
  const text = (t: unknown): string => (typeof t === 'string' ? t : '');
  return list.map((p) => ({ id: text(p.id), name: text(part(p, 'display_name')) }));
}

/**
 * Das Spiel sendet die Auftragsdetails nur einmal je revision. Merkt sie sich, auch während kein Auftrag verfolgt wird
 * (derselbe kann mit gleicher revision wiederkommen). Nach einer neuen Verbindung clear(): Dann sendet das Spiel sie neu.
 */
export function createContractMemory() {
  let last: TrackedContract | null = null;
  return {
    /** Ersetzt actor.contract im Stand durch die Form für Clients. */
    apply(state: ShipState): void {
      const now = state['actor.contract'] as TrackedContract | undefined;
      if (now === undefined) return;
      if (now.details) last = now;
      state['actor.contract'] = last?.revision === now.revision && last.details ? last.details : { updating: true };
    },
    clear(): void { last = null; },
  };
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
    case 'number': return num(leaf);
    case 'gauge': return gauge(leaf, spec.scale);
    case 'allTrue': return isObject(leaf) ? spec.keys!.every((k) => part(leaf, k) === true) : undefined;
    case 'contract': return contract(leaf);
    case 'location': return location(leaf);
    case 'firstPresent':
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

/** Nur die Pfade der ersten vorhandenen Nachricht: Sie gilt auch dann, wenn ihr Schalter (aus) im Bild fehlt. */
function presentPaths(raw: unknown, paths: string[]): string[] {
  const parent = (p: string): string => p.slice(0, p.lastIndexOf('.') + 1);
  const first = paths.find((p) => lookup(raw, p).parentIsObject);
  return first === undefined ? [] : paths.filter((p) => parent(p) === parent(first));
}

/** personal: auch PERSONAL_FIELDS liefern. */
export function normalize(raw: unknown, map: FieldMap, { personal = false }: { personal?: boolean } = {}): ShipState {
  const out: ShipState = {};
  if (!isObject(raw)) return out;
  for (const field of STATE_FIELDS) {
    const spec = map[field];
    if (!spec || (!personal && PERSONAL_FIELDS.includes(field))) continue;
    let value: StateValue | undefined;
    let leafPresent = false;
    let parentThere = false;
    for (const p of spec.type === 'firstPresent' ? presentPaths(raw, spec.paths) : spec.paths) {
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
  const health = out['actor.health'];
  if (typeof health === 'number') out['actor.dead'] = health <= 0;
  return out;
}

function same(field: StateField, a: StateValue, b: StateValue, threshold: number | undefined): boolean {
  if (typeof a === 'number' && typeof b === 'number') {
    if ((b === 0 || b === 1) && EXACT_ENDS.has(field)) return a === b;
    return threshold === undefined ? a === b : Math.abs(a - b) < threshold;
  }
  // Listen, Lampen und Auftrag werden in fester Reihenfolge gebaut: Vergleich über JSON genügt.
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
    if (a === undefined || !same(field, a, b, thresholds[field])) (changed as Record<string, StateValue>)[field] = b;
  }
  return { changed, removed };
}
