// Reine Darstellungslogik für die Controls-Seite. Keine Importe, damit sie in Node testbar ist.

const GEAR = {
  retracted: ['EINGEFAHREN', 'off'],
  deploying: ['FÄHRT AUS', 'moving'],
  deployed: ['AUSGEFAHREN', 'on'],
  retracting: ['FÄHRT EIN', 'moving'],
};
const MODES = { nav: 'NAV', scm: 'SCM', stealth: 'STEALTH' };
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
    default:
      return typeof value === 'boolean' ? { text: value ? 'AN' : 'AUS', tone: value ? 'on' : 'off' } : null;
  }
}

export function stateLabel(field, value, state) {
  return describe(field, value, state)?.text ?? null;
}

export function buttonState(button, snapshot) {
  if (!button?.state || !snapshot || snapshot.source === 'off') return null;
  if (!isLive(snapshot)) return { ...UNKNOWN };
  return describe(button.state, snapshot.state?.[button.state], snapshot.state) ?? { ...UNKNOWN };
}

export function statusLine(snapshot) {
  const reason = snapshot?.reason ?? 'unbekannt';
  switch (snapshot?.status) {
    case 'connected': return { text: `Telemetrie verbunden · ${NF0.format(snapshot.hz ?? 0)} Hz`, tone: 'ok' };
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
    size: ship.size ?? null,
    known: !!ship.known,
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
