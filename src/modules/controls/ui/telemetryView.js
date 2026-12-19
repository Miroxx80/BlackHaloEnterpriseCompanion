// Reine Darstellungslogik für die Controls-Seite. Keine Importe, damit sie in Node testbar ist.

const GEAR = {
  retracted: ['EINGEFAHREN', 'off'],
  deploying: ['FÄHRT AUS', 'moving'],
  deployed: ['AUSGEFAHREN', 'on'],
  retracting: ['FÄHRT EIN', 'moving'],
};
const MODES = { nav: 'NAV', scm: 'SCM', stealth: 'STEALTH' };
/** Schalter mit Feldtyp availability: on/off, unavailable = im Schiff nicht vorhanden. */
const AVAILABILITY = { on: ['AN', 'on'], off: ['AUS', 'off'], unavailable: ['–', 'off'] };
const QUANTUM = {
  off: ['AUS', 'off'], idle: ['BEREIT', 'on'], aligning: ['AUSRICHTEN', 'moving'], traveling: ['SPRUNG', 'on'], cooldown: ['ABKÜHLEN', 'moving'],
};
const CREW_ROLES = { pilot: 'PILOT', gunner: 'SCHÜTZE', crew: 'CREW' };
const OPERATOR_MODES = {
  inactive: ['INAKTIV', 'off'], flight: ['FLUG', 'off'], combat: ['KAMPF', 'on'], turret: ['GESCHÜTZ', 'on'], missile: ['RAKETEN', 'on'],
  scanning: ['SCAN', 'on'], mining: ['MINING', 'on'], quantumNav: ['QUANTUM', 'on'], refuel: ['TANKEN', 'on'], salvage: ['SALVAGE', 'on'],
};
/** Spiel-Aktion eines Knopfs -> Betriebsmodus, den er einschaltet. Nur passt der aktuelle Modus dazu, ist der Knopf an. */
const MODE_ACTIONS = { v_set_scan_mode: 'scanning', v_set_mining_mode: 'mining', v_set_salvage_mode: 'salvage' };
const pair = (table, value) => {
  const p = Object.prototype.hasOwnProperty.call(table, value) ? table[value] : null;
  return p ? { text: p[0], tone: p[1] } : null;
};
const UNKNOWN = { text: 'unbekannt', tone: 'unknown' };

const nf = (d) => new Intl.NumberFormat('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const NF0 = nf(0);
const NF1 = nf(1);

export function isLive(snapshot) {
  return snapshot?.status === 'connected';
}

/** Neuer Stand aus einer WS-Nachricht. Delta ohne vorhandenen Stand lässt den Stand unverändert. */
export function applyMessage(snapshot, msg) {
  if (!msg) return snapshot ?? null;
  if (msg.kind === 'full') {
    const { kind, ...rest } = msg;
    return { ...rest, state: { ...(rest.state ?? {}) } };
  }
  if (msg.kind === 'delta') {
    if (!snapshot) return snapshot ?? null;
    const state = { ...snapshot.state, ...(msg.changed ?? {}) };
    for (const k of msg.removed ?? []) delete state[k];
    const next = { ...snapshot, state, seq: msg.seq, ageMs: msg.ageMs };
    if ('ship' in msg) next.ship = msg.ship ?? null;
    return next;
  }
  return snapshot ?? null;
}

/** { text, tone } für einen vorhandenen Wert, sonst null (unbekannt). */
function describe(field, value, state = {}) {
  if (value === undefined || value === null) return null;
  switch (field) {
    case 'vehicle.gear':
    case 'vehicle.vtol': {
      const g = GEAR[value];
      return g ? { text: g[0], tone: g[1] } : null;
    }
    case 'vehicle.landed':
      return typeof value === 'boolean' ? { text: value ? 'GELANDET' : 'IN DER LUFT', tone: value ? 'on' : 'off' } : null;
    case 'vehicle.doors':
      return value === 'open' ? { text: 'OFFEN', tone: 'on' } : value === 'closed' ? { text: 'ZU', tone: 'off' } : null;
    case 'vehicle.doorsLocked':
      return value === 'locked' ? { text: 'VERRIEGELT', tone: 'on' } : value === 'unlocked' ? { text: 'ENTRIEGELT', tone: 'off' } : null;
    case 'vehicle.masterMode':
      if (!MODES[value]) return null;
      return value === 'nav' && state['vehicle.spooled'] === true ? { text: 'QT BEREIT', tone: 'on' } : { text: MODES[value], tone: 'off' };
    case 'vehicle.spooled':
      return typeof value === 'boolean' ? { text: value ? 'BEREIT' : '–', tone: value ? 'on' : 'off' } : null;
    case 'vehicle.quantum':
      return pair(QUANTUM, value);
    case 'actor.crewRole':
      return Object.prototype.hasOwnProperty.call(CREW_ROLES, value) ? { text: CREW_ROLES[value], tone: 'on' } : null;
    case 'actor.operatorMode':
      return pair(OPERATOR_MODES, value);
    case 'weapons.gimbalsLocked':
      return typeof value === 'boolean' ? { text: value ? 'FEST' : 'FREI', tone: value ? 'off' : 'on' } : null;
    default:
      if (field.startsWith('vehicle.ifcs.')) return pair(AVAILABILITY, value);
      return typeof value === 'boolean' ? { text: value ? 'AN' : 'AUS', tone: value ? 'on' : 'off' } : null;
  }
}

export function stateLabel(field, value, state) {
  return describe(field, value, state)?.text ?? null;
}

/** Knopf, der einen Betriebsmodus einschaltet: an nur in seinem Modus, sonst aus. Der Text bleibt der aktuelle Modus. */
function forModeButton(button, value, d) {
  const target = button.state === 'actor.operatorMode' && typeof button.action === 'string' && Object.hasOwn(MODE_ACTIONS, button.action)
    ? MODE_ACTIONS[button.action] : null;
  return d && target ? { text: d.text, tone: value === target ? 'on' : 'off' } : d;
}

export function buttonState(button, snapshot) {
  if (!button?.state || !snapshot || snapshot.source === 'off') return null;
  const value = snapshot.state?.[button.state];
  const d = forModeButton(button, value, describe(button.state, value, snapshot.state));
  // Eingefroren: letzten Wert grau stehen lassen
  if (snapshot.status === 'stale') return d ? { text: d.text, tone: 'stale' } : { ...UNKNOWN };
  if (!isLive(snapshot)) return { ...UNKNOWN };
  return d ?? { ...UNKNOWN };
}

/** Spielzustand für die Statuszeile: "Im Spiel", "Menü", "Lädt" oder null (unbekannt). */
export function gameLabel(state = {}) {
  const s = state['game.state'];
  if (s === 'loading') return 'Lädt';
  if (s === 'frontEnd' || (s === 'inGame' && state['game.menuOpen'] === true)) return 'Menü';
  if (s === 'inGame') return 'Im Spiel';
  return null;
}

export function statusLine(snapshot) {
  const reason = snapshot?.reason ?? 'unbekannt';
  const game = gameLabel(snapshot?.state);
  const withGame = (text) => (game ? `${text} · ${game}` : text);
  switch (snapshot?.status) {
    case 'connected': {
      const text = withGame(`Telemetrie verbunden · ${NF0.format(snapshot.hz ?? 0)} Hz`);
      return snapshot.notice ? { text: `${text} · ${snapshot.notice}`, tone: 'warn' } : { text, tone: 'ok' };
    }
    case 'stale': return { text: withGame(`Telemetrie eingefroren: ${reason}`), tone: 'warn' };
    case 'idle': return { text: `Telemetrie: ${reason}`, tone: 'warn' };
    case 'searching': return { text: `Telemetrie sucht: ${reason}`, tone: 'warn' };
    case 'error': return { text: `Telemetrie-Fehler: ${reason}`, tone: 'bad' };
    default: return { text: 'Telemetrie aus', tone: 'off' };
  }
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const pct = (v) => (isNum(v) && v >= 0 && v <= 1 ? `${NF0.format(v * 100)} %` : null);
const meters = (unit, d, sign) => (v) => {
  if (!isNum(v)) return null;
  return `${sign && v > 0 ? '+' : ''}${(d ? NF1 : NF0).format(v)} ${unit}`;
};

const ROWS = [
  { id: 'ship', label: 'Schiff', fmt: (s) => {
    const name = s['vehicle.name'];
    if (typeof name !== 'string' || !name) return null;
    const m = s['vehicle.manufacturer'];
    return typeof m === 'string' && m ? `${m} ${name}` : name;
  } },
  { id: 'mode', label: 'Modus', fmt: (s) => stateLabel('vehicle.masterMode', s['vehicle.masterMode'], s) },
  { id: 'speed', label: 'Geschwindigkeit', fmt: (s) => meters('m/s', 0)(s['vehicle.speed']) },
  { id: 'verticalSpeed', label: 'Vertikal', fmt: (s) => meters('m/s', 1, true)(s['vehicle.verticalSpeed']) },
  { id: 'radarAltitude', label: 'Radarhöhe', fmt: (s) => meters('m', 0)(s['vehicle.radarAltitude']) },
  { id: 'hydrogenFuel', label: 'Wasserstoff', fmt: (s) => pct(s['vehicle.hydrogenFuel']) },
  { id: 'quantumFuel', label: 'Quantum', fmt: (s) => pct(s['vehicle.quantumFuel']) },
  { id: 'health', label: 'Hülle', fmt: (s) => pct(s['vehicle.health']) },
  { id: 'shields', label: 'Schilde', fmt: (s) => pct(s['vehicle.shields']) },
  { id: 'gear', label: 'Fahrwerk', fmt: (s) => stateLabel('vehicle.gear', s['vehicle.gear']) },
  { id: 'lights', label: 'Lichter', fmt: (s) => stateLabel('vehicle.lights', s['vehicle.lights']) },
  { id: 'doors', label: 'Türen', fmt: (s) => stateLabel('vehicle.doors', s['vehicle.doors']) },
  { id: 'warnings', label: 'Warnungen', fmt: (s) => {
    const w = s['vehicle.warnings'];
    if (!Array.isArray(w)) return null;
    return w.length ? w.map((x) => x?.name).filter(Boolean).join(', ') : 'keine';
  } },
];

const TONES = {
  gear: 'vehicle.gear', lights: 'vehicle.lights', doors: 'vehicle.doors', mode: 'vehicle.masterMode',
};

export function instrumentRows(snapshot) {
  const state = snapshot?.state ?? {};
  const stale = !isLive(snapshot);
  return ROWS.map(({ id, label, fmt }) => {
    const value = fmt(state);
    let tone = value === null ? 'unknown' : 'plain';
    if (value !== null && TONES[id]) tone = describe(TONES[id], state[TONES[id]], state)?.tone ?? 'plain';
    if (id === 'warnings' && value !== null) tone = value === 'keine' ? 'plain' : 'bad';
    return { id, label, value: value ?? '–', tone, stale };
  });
}

/** Schiffsansicht: null = keine Ansicht (Quelle aus), sonst Hinweis oder Schiff. */
export function shipPanel(snapshot) {
  if (!snapshot || snapshot.source === 'off' || snapshot.status === 'off') return null;
  const { status } = snapshot;
  if (status === 'searching' || status === 'error') {
    return { mode: 'hint', text: `Keine Telemetrie: ${snapshot.reason ?? 'unbekannt'}` };
  }
  const ship = snapshot.ship;
  if (!ship || !ship.image) return { mode: 'hint', text: 'Kein Schiff erkannt (zu Fuß oder nicht im Sitz)' };
  return {
    mode: 'ship',
    title: ship.known ? ship.label : `${ship.label} (nicht in der Liste)`,
    image: ship.image,
    stale: status !== 'connected',
  };
}

const FIELDS = [
  ['gear', 'Fahrwerk', 'vehicle.gear'],
  ['lights', 'Lichter', 'vehicle.lights'],
  ['doors', 'Türen', 'vehicle.doors'],
  ['boost', 'Boost', 'vehicle.boost'],
  ['mode', 'Modus', 'vehicle.masterMode'],
  ['landed', 'Gelandet', 'vehicle.landed'],
];

export function shipFields(snapshot) {
  const state = snapshot?.state ?? {};
  return FIELDS.map(([id, label, field]) => {
    const d = describe(field, state[field], state);
    return { id, label, text: d?.text ?? 'unbekannt', tone: d?.tone ?? 'unknown' };
  });
}

// ---- Anzeigen (gauge) ----
/** Schwellen für Anteile (Treibstoff, Hülle, Schilde): darunter gelb bzw. rot. */
export const GAUGE_LEVELS = { low: 0.25, critical: 0.1 };
/** Einheit und Format je Feld. percent: Anteil von 0 bis 1, als Balken darstellbar. */
const GAUGE_FORMATS = {
  'vehicle.speed': { fmt: meters('m/s', 0) },
  'vehicle.verticalSpeed': { fmt: meters('m/s', 1, true) },
  'vehicle.altitude': { fmt: meters('m', 0) },
  'vehicle.radarAltitude': { fmt: meters('m', 0) },
  'vehicle.hydrogenFuel': { fmt: pct, percent: true },
  'vehicle.quantumFuel': { fmt: pct, percent: true },
  'vehicle.health': { fmt: pct, percent: true },
  'vehicle.shields': { fmt: pct, percent: true },
};
/** Auswahl im Dialog, gleiche Felder wie GAUGE_FIELDS in telemetry/model.ts (ein Test vergleicht sie). */
export const GAUGE_FIELD_LABELS = {
  'vehicle.speed': 'Geschwindigkeit', 'vehicle.verticalSpeed': 'Vertikal', 'vehicle.altitude': 'Höhe', 'vehicle.radarAltitude': 'Radarhöhe',
  'vehicle.hydrogenFuel': 'Wasserstoff', 'vehicle.quantumFuel': 'Quantum-Treibstoff', 'vehicle.health': 'Hülle', 'vehicle.shields': 'Schilde',
};
const NO_VALUE = { text: '–', tone: 'unknown', ratio: null };

/** Ist field ein Anteil (Balken möglich)? */
export const isPercentField = (field) => Boolean(Object.hasOwn(GAUGE_FORMATS, field) && GAUGE_FORMATS[field].percent);

/**
 * Anzeige eines Werts: { text, tone, ratio }. ratio (0 bis 1) nur bei Stil "bar" und Anteilen, sonst null.
 * tone: plain, warn (unter GAUGE_LEVELS.low), bad (unter critical), stale (eingefroren, letzter Wert) oder unknown ("–").
 */
export function gaugeView(gauge, snapshot) {
  const spec = gauge && Object.hasOwn(GAUGE_FORMATS, gauge.field) ? GAUGE_FORMATS[gauge.field] : null;
  if (!spec || !snapshot || snapshot.source === 'off' || (!isLive(snapshot) && snapshot.status !== 'stale')) return { ...NO_VALUE };
  const value = snapshot.state?.[gauge.field];
  const text = spec.fmt(value);
  if (text === null) return { ...NO_VALUE };
  const ratio = gauge.style === 'bar' && spec.percent ? value : null;
  if (snapshot.status === 'stale') return { text, tone: 'stale', ratio };
  let tone = 'plain';
  if (spec.percent) {
    // Schwelle auf den gezeigten, gerundeten Wert: "10 %" ist nie rot
    const shown = Math.round(value * 100);
    tone = shown < GAUGE_LEVELS.critical * 100 ? 'bad' : shown < GAUGE_LEVELS.low * 100 ? 'warn' : 'plain';
  }
  return { text, tone, ratio };
}

// ---- Warnlampen (vehicle.annunciators) ----
/** Lampen in der Reihenfolge der Proto (VehicleAnnunciator), gleiche Liste wie ANNUNCIATOR_LAMPS in telemetry/model.ts (ein Test vergleicht sie). */
export const WARNING_LAMPS = [
  ['pwr', 'PWR', 'Energie'], ['wpn', 'WPN', 'Waffen'], ['thr', 'THR', 'Triebwerke'], ['shld', 'SHLD', 'Schilde'], ['cool', 'COOL', 'Kühlung'],
  ['qdrv', 'QDRV', 'Quantum-Antrieb'], ['radr', 'RADR', 'Radar'], ['prox', 'PROX', 'Annäherung'], ['hit', 'HIT', 'Treffer'], ['misl', 'MISL', 'Rakete'],
];
/** Zustand -> [Text, Farbe, blinkt]. Farbe: off dunkel, nominal gedämpft grün, minor gelb, major rot. */
const LAMP_STATES = {
  off: ['AUS', 'off', false],
  nominal: ['OK', 'nominal', false],
  minorOn: ['WARNUNG', 'minor', false],
  minorFlashing: ['WARNUNG', 'minor', true],
  majorOn: ['ALARM', 'major', false],
  majorFlashing: ['ALARM', 'major', true],
};

/**
 * Alle Warnlampen: { id, label, title, text, tone, blink }.
 * tone: off, nominal, minor, major, stale (eingefroren, letzter Wert grau, blinkt nie) oder unknown (ohne Telemetrie oder Wert: "–", dunkel).
 */
export function warningLamps(snapshot) {
  const live = isLive(snapshot);
  const usable = snapshot && snapshot.source !== 'off' && (live || snapshot.status === 'stale');
  const lamps = usable ? snapshot.state?.['vehicle.annunciators'] : null;
  const known = lamps && typeof lamps === 'object' && !Array.isArray(lamps) ? lamps : null;
  return WARNING_LAMPS.map(([id, label, title]) => {
    const value = known && Object.hasOwn(known, id) ? known[id] : undefined;
    const s = typeof value === 'string' && Object.hasOwn(LAMP_STATES, value) ? LAMP_STATES[value] : null;
    if (!s) return { id, label, title, text: '–', tone: 'unknown', blink: false };
    if (!live) return { id, label, title, text: s[0], tone: 'stale', blink: false };
    return { id, label, title, text: s[0], tone: s[1], blink: s[2] };
  });
}
