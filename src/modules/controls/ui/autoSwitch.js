// Layout automatisch nach der Situation im Spiel wählen (wie der Seitenwechsel von StarDeck). Keine Importe, damit es in Node testbar ist.
// Ändert nur, welches Layout dieses Gerät zeigt: Von hier führt kein Weg zu einem Tastendruck oder zum Treiber.

/** Situationen in der Reihenfolge des Dialogs. fallback: gilt, wenn für diese Situation nichts eingestellt ist. */
export const SITUATIONS = [
  { id: 'pilot', label: 'Pilotensitz' },
  { id: 'crew', label: 'Crew-Sitz', fallback: 'pilot' },
  { id: 'gunner', label: 'Geschützsitz', fallback: 'crew' },
  { id: 'foot', label: 'Zu Fuß' },
  { id: 'eva', label: 'EVA', fallback: 'foot' },
  { id: 'mining', label: 'Mining-Modus' },
  { id: 'salvage', label: 'Salvage-Modus' },
  { id: 'scan', label: 'Scan-Modus' },
];
const BY_ID = new Map(SITUATIONS.map((s) => [s.id, s]));
const has = (table, key) => Object.prototype.hasOwnProperty.call(table, key);

/** Betriebsmodus mit eigener Situation: geht vor der Rolle im Sitz. */
const MODES = { mining: 'mining', salvage: 'salvage', scanning: 'scan' };
const ROLES = { pilot: 'pilot', crew: 'crew', gunner: 'gunner' };
const LOCOMOTION = { onFoot: 'foot', eva: 'eva' };

/** So lange muss eine neue Situation anliegen, bevor gewechselt wird: Beim Sitzwechsel flackern die Felder. */
export const SETTLE_MS = 1000;
/** Steht ein Wechsel nur noch wegen Bearbeiten, Dialog o. Ä. aus, so oft nachsehen, auch wenn keine Telemetrie kommt. */
const RETRY_MS = 500;

/**
 * Situation aus dem Telemetrie-Stand: 'pilot' | 'crew' | 'gunner' | 'foot' | 'eva' | 'mining' | 'salvage' | 'scan' | null (unbekannt).
 * Zu Fuß und EVA gelten vor allem anderen: Rolle und Modus gehören zu einem Sitz, den man dann nicht mehr hat.
 * Im Sitz (oder ohne Angabe dazu) geht Mining/Salvage/Scan vor der Rolle.
 */
export function situationOf(snapshot) {
  const state = snapshot?.state;
  if (!state || typeof state !== 'object') return null;
  const locomotion = state['actor.locomotion'];
  if (has(LOCOMOTION, locomotion)) return LOCOMOTION[locomotion];
  if (locomotion !== undefined && locomotion !== null && locomotion !== 'seated') return null;
  const mode = state['actor.operatorMode'];
  if (has(MODES, mode)) return MODES[mode];
  const role = state['actor.crewRole'];
  return has(ROLES, role) ? ROLES[role] : null;
}

/**
 * Layout-ID für situation nach mapping ({ situation: id }), sonst über die Ersatz-Situation (EVA -> Zu Fuß, Geschütz -> Crew -> Pilot).
 * Ein eingestelltes Layout, das es nicht mehr gibt, zählt wie keins. null: nicht wechseln.
 */
export function pickLayout(situation, mapping, presets) {
  const ids = new Set((presets ?? []).map((p) => p.id));
  for (let s = BY_ID.get(situation); s; s = BY_ID.get(s.fallback)) {
    const id = mapping && has(mapping, s.id) ? mapping[s.id] : null;
    if (typeof id === 'string' && ids.has(id)) return id;
  }
  return null;
}

/** Vorbelegung, solange auf diesem Gerät nichts eingestellt ist: Layouts mit dem Namen der passenden Vorlage. */
const DEFAULT_NAMES = { mining: 'Mining', salvage: 'Salvage', gunner: 'Kampf' };
const nameKey = (s) => String(s).normalize('NFC').trim().toLowerCase();

export function defaultMapping(presets) {
  const map = {};
  for (const [situation, name] of Object.entries(DEFAULT_NAMES)) {
    const hit = (presets ?? []).find((p) => nameKey(p.name) === nameKey(name));
    if (hit) map[situation] = hit.id;
  }
  return map;
}

// ---- Seiten im Deck ----
/** Seiten (IDs der Vorlage) je Situation, die erste vorhandene gilt. Mining, Salvage und Scan: sonst die Seite des Sitzes. */
const PAGES = {
  pilot: ['pilot'], crew: ['ship', 'pilot'], gunner: ['wep', 'ship'], foot: ['self'], eva: ['self'], mining: ['mine'], salvage: ['salv'], scan: ['scan'],
};

/** Situation für das Blättern im Deck. null: bleiben, auch im Menü, beim Laden und nach dem Tod. */
export function pageSituation(snapshot) {
  const state = snapshot?.state;
  if (!state || state['actor.dead'] === true || state['game.menuOpen'] === true) return null;
  if (state['game.state'] !== undefined && state['game.state'] !== 'inGame') return null;
  return situationOf(snapshot);
}

/** ID der Deck-Seite für situation, null: nicht blättern. pageIds: vorhandene Seiten. */
export function pickPage(situation, snapshot, pageIds) {
  const seat = has(ROLES, snapshot?.state?.['actor.crewRole']) ? ROLES[snapshot.state['actor.crewRole']] : null;
  const wanted = [...(has(PAGES, situation) ? PAGES[situation] : []), ...(Object.values(MODES).includes(situation) && seat ? PAGES[seat] : [])];
  return wanted.find((id) => pageIds.includes(id)) ?? null;
}

const pageKey = (profile) => `bh-controls-autopage-${profile}`;
/** Schalter „Auto-Seite“ dieses Geräts, ohne Eintrag an. */
export function readAutoPage(profile) {
  try {
    return localStorage.getItem(pageKey(profile)) !== '0';
  } catch {
    return true; // Speicher nicht verfügbar
  }
}
export function storeAutoPage(profile, on) {
  try {
    localStorage.setItem(pageKey(profile), on ? '1' : '0');
  } catch { /* Speicher nicht verfügbar: gilt bis zum Neuladen */ }
}

// ---- Einstellung, nur für dieses Gerät ----
const storeKey = (profile) => `bh-controls-autoswitch-${profile}`;

/** Nur bekannte Situationen mit Text: Ein kaputter Eintrag stört nicht. */
function cleanMap(map) {
  const out = {};
  if (!map || typeof map !== 'object') return out;
  for (const { id } of SITUATIONS) if (has(map, id) && typeof map[id] === 'string' && map[id]) out[id] = map[id];
  return out;
}

/** { enabled, map }. Ohne Eintrag: aus, Zuordnung nach defaultMapping(presets). */
export function readAutoSwitch(profile, presets) {
  try {
    const raw = localStorage.getItem(storeKey(profile));
    if (raw) {
      const saved = JSON.parse(raw);
      return { enabled: saved?.enabled === true, map: cleanMap(saved?.map) };
    }
  } catch { /* Speicher nicht verfügbar oder Eintrag kaputt */ }
  return { enabled: false, map: defaultMapping(presets) };
}

export function storeAutoSwitch(profile, { enabled, map }) {
  try {
    localStorage.setItem(storeKey(profile), JSON.stringify({ enabled: enabled === true, map: cleanMap(map) }));
  } catch { /* Speicher nicht verfügbar: gilt bis zum Neuladen */ }
}

// ---- Wann gewechselt wird ----
/**
 * Zustandsmaschine für den Wechsel. Gewechselt wird nur beim Übergang in eine andere Situation, und erst, wenn sie settleMs
 * anliegt. Was man danach von Hand wählt, bleibt also, bis sich die Situation wieder ändert. Unbekannte Situation oder keine
 * frische Telemetrie (live false) ändert nichts: Danach zählt wieder die zuletzt umgesetzte.
 */
export function createSwitcher({ settleMs = SETTLE_MS } = {}) {
  let applied = null; // zuletzt umgesetzte Situation; null: noch keine, die erste bekannte gilt als Übergang
  let pending = null; // { situation, since }

  return {
    /**
     * Ein Schritt. live: Telemetrie ist verbunden und frisch. blocked: Bearbeiten, ungespeicherte Änderungen, offener Dialog,
     * laufender Wechsel. Der Übergang wartet dann, bis es wieder geht. Liefert die Situation, zu der jetzt gewechselt werden soll, sonst null.
     */
    step({ situation, live, blocked, now }) {
      if (!live || !situation) {
        pending = null;
        return null;
      }
      if (situation === applied) {
        pending = null; // kurz etwas anderes und zurück: kein Wechsel
        return null;
      }
      if (pending?.situation !== situation) pending = { situation, since: now };
      if (now - pending.since < settleMs || blocked) return null;
      applied = situation;
      pending = null;
      return situation;
    },
    /** ms bis zum nächsten nötigen Schritt, null: Es steht nichts aus. */
    wait(now) {
      if (!pending) return null;
      const left = pending.since + settleMs - now;
      return left > 0 ? left : RETRY_MS;
    },
    /** Von Hand gewählt: Ein noch ausstehender Übergang ist damit erledigt. */
    manual() {
      if (pending) applied = pending.situation;
      pending = null;
    },
    /** Neu beginnen (z. B. beim Einschalten): Die nächste bekannte Situation gilt als Übergang, außer sie ist known. */
    reset(known = null) {
      applied = known;
      pending = null;
    },
    /** Zuletzt umgesetzte Situation oder null. */
    applied: () => applied,
  };
}
