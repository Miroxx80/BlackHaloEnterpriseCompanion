// Telemetrie-Modell: Normfelder, Fieldmap-Auswertung, Normalisierung und Diff. Reine Funktionen.

export interface Warning { name: string; level: 'minor' | 'major'; flashing: boolean }
export type StateValue = string | number | boolean | Warning[];

export const STATE_FIELDS = [
  'actor.locomotion', 'vehicle.name', 'vehicle.className', 'vehicle.manufacturer', 'vehicle.type',
  'vehicle.lights', 'vehicle.landed', 'vehicle.gear', 'vehicle.vtol', 'vehicle.doors', 'vehicle.doorsLocked',
  'vehicle.masterMode', 'vehicle.spooled', 'vehicle.speed', 'vehicle.verticalSpeed', 'vehicle.altitude',
  'vehicle.radarAltitude', 'vehicle.hydrogenFuel', 'vehicle.quantumFuel', 'vehicle.health', 'vehicle.shields',
  'vehicle.boost', 'vehicle.power', 'vehicle.warnings',
] as const;
export type StateField = (typeof STATE_FIELDS)[number];

/** Erlaubt im Button-Feld "state". */
export const BUTTON_STATE_FIELDS: readonly StateField[] = [
  'vehicle.lights', 'vehicle.landed', 'vehicle.gear', 'vehicle.vtol', 'vehicle.doors', 'vehicle.doorsLocked',
  'vehicle.masterMode', 'vehicle.spooled', 'vehicle.boost', 'vehicle.power',
];

const DEPLOY = ['retracted', 'deploying', 'deployed', 'retracting'] as const;
export const ENUM_VALUES: Partial<Record<StateField, readonly string[]>> = {
  'actor.locomotion': ['onFoot', 'eva', 'seated'],
  'vehicle.type': ['spaceship', 'ground', 'gravlev', 'boat'],
  'vehicle.gear': DEPLOY,
  'vehicle.vtol': DEPLOY,
  'vehicle.doors': ['open', 'closed'],
  'vehicle.doorsLocked': ['locked', 'unlocked'],
  'vehicle.masterMode': ['nav', 'scm', 'stealth'],
};

export type ShipState = Partial<Record<StateField, StateValue>>;

export interface FieldSpec {
  type: 'string' | 'number' | 'bool' | 'enum' | 'annunciators';
  paths: string[];
  implicit?: string | number | boolean;
  values?: Record<string, string>;
}
export type FieldMap = Partial<Record<StateField, FieldSpec>>;

export const DEFAULT_THRESHOLDS: Partial<Record<StateField, number>> = {
  'vehicle.speed': 0.5, 'vehicle.verticalSpeed': 0.2, 'vehicle.altitude': 1, 'vehicle.radarAltitude': 1,
  'vehicle.hydrogenFuel': 0.002, 'vehicle.quantumFuel': 0.002, 'vehicle.health': 0.005, 'vehicle.shields': 0.005,
};

const FIELD_SET: ReadonlySet<string> = new Set(STATE_FIELDS);
const TYPES = ['string', 'number', 'bool', 'enum', 'annunciators'];

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function parseFieldmap(raw: unknown, warn: (msg: string) => void = () => {}): FieldMap {
  const out: FieldMap = {};
  if (!isObj(raw) || !isObj(raw.fields)) {
    warn('Fieldmap: Datei hat kein Objekt "fields".');
    return out;
  }
  for (const [key, val] of Object.entries(raw.fields)) {
    if (!FIELD_SET.has(key)) { warn(`Fieldmap: unbekanntes Feld "${key}" ignoriert.`); continue; }
    const field = key as StateField;
    if (!isObj(val) || typeof val.type !== 'string' || !TYPES.includes(val.type)) {
      warn(`Fieldmap: Feld "${key}" hat keinen gültigen Typ.`); continue;
    }
    const paths = Array.isArray(val.paths) ? val.paths.filter((p): p is string => typeof p === 'string' && p.length > 0) : [];
    if (paths.length === 0) { warn(`Fieldmap: Feld "${key}" hat keine Pfade.`); continue; }
    const spec: FieldSpec = { type: val.type as FieldSpec['type'], paths };
    if (typeof val.implicit === 'string' || typeof val.implicit === 'number' || typeof val.implicit === 'boolean') spec.implicit = val.implicit;
    if (spec.type === 'enum') {
      const allowed = ENUM_VALUES[field];
      const values: Record<string, string> = {};
      let ok = !!allowed && isObj(val.values);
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
    if (!isObj(cur)) return { leaf: undefined, parentIsObject: false };
    cur = cur[segs[i]];
  }
  if (!isObj(cur)) return { leaf: undefined, parentIsObject: false };
  return { leaf: cur[segs[segs.length - 1]], parentIsObject: true };
}

const ANNUNCIATOR_NAMES: Record<string, [Warning['level'], boolean]> = {
  MINOR_ON: ['minor', false], MINOR_FLASHING: ['minor', true], MAJOR_ON: ['major', false], MAJOR_FLASHING: ['major', true],
};
const ANNUNCIATOR_NUMBERS: Record<number, [Warning['level'], boolean]> = {
  3: ['minor', false], 4: ['minor', true], 5: ['major', false], 6: ['major', true],
};

function annunciators(v: unknown): Warning[] | undefined {
  if (!isObj(v)) return undefined;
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

function convert(spec: FieldSpec, leaf: unknown): StateValue | undefined {
  switch (spec.type) {
    case 'string': return typeof leaf === 'string' ? leaf : undefined;
    case 'number': return typeof leaf === 'number' && Number.isFinite(leaf) ? leaf : undefined;
    case 'bool': return typeof leaf === 'boolean' ? leaf : undefined;
    case 'enum':
      if (typeof leaf !== 'string' && typeof leaf !== 'number') return undefined;
      return spec.values && Object.prototype.hasOwnProperty.call(spec.values, String(leaf)) ? spec.values[String(leaf)] : undefined;
    case 'annunciators': return annunciators(leaf);
  }
}

export function normalize(raw: unknown, map: FieldMap): ShipState {
  const out: ShipState = {};
  if (!isObj(raw)) return out;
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
  if (Array.isArray(a) || Array.isArray(b)) return JSON.stringify(a) === JSON.stringify(b);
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
