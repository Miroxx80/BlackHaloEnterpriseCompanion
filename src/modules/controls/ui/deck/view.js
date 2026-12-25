// Was eine Deck-Kachel gerade zeigt und ob sie sich drücken lässt: Layout + Telemetrie -> SVG, Name, Grund. Rein: kein DOM, kein Netz,
// kein Weg zu einem Tastendruck. Ausgelöst wird nur in index.js.
import { band, face } from './draw.js';
import { fieldTile, viewOf } from './fields.js';
import { createHistory, createTrail, createTrend, createTrip } from './history.js';
import { decorate } from './look.js';
import { boost, boostPhase, gameState, master, mission, operator, quantum, quantumPhase, status } from './instruments.js';
import { pageLit, pageOf, pressId } from './model.js';
import { boostWord, gameWord, gaugeWord, lampWord, masterWord, operatorWord, quantumWord, toggleWord, whatIs } from './names.js';
import { pageIdOf } from './shape.js';
import { folder, lamp, page, toggle, toggleState, trigger } from './tiles.js';

/** Länger bleibt das Deck nach dem Tod nicht rot: Vielleicht meldet das Spiel den Respawn nicht. */
export const DEAD_MS = 30_000;
const PASSPHRASE = /^(Passphrase fehlt|Zu viele Fehlversuche mit der Passphrase)/;

const isLive = (snapshot) => snapshot?.status === 'connected';

/** Schleier des ganzen Decks. snapshot null: Telemetrie ist ausgeschaltet. online: Verbindung zum PC. deadMs: so lange schon tot, sonst null. */
export function veilOf(snapshot, { online = true, deadMs = null } = {}) {
  if (!online) return 'offline';
  if (!snapshot || snapshot.source === 'off' || snapshot.status === 'off') return null;
  if (snapshot.status === 'stale' || snapshot.status === 'idle') return 'stale';
  if (!isLive(snapshot)) return PASSPHRASE.test(snapshot.reason ?? '') ? 'passphrase' : 'offline';
  return deadMs !== null && deadMs < DEAD_MS ? 'dead' : null;
}

/** Verlauf, Nachlauf, Beschleunigung und Sprungstrecke aller Kacheln eines Decks. update() aus einem Zeitgeber aufrufen. */
export function createMemory(deck) {
  const gauges = Object.entries(deck.tiles).filter(([, t]) => t.type === 'gauge').map(([id, { field, view }]) => {
    const shown = viewOf(field, view);
    return {
      id, field,
      history: shown === 'line' ? createHistory() : null,
      trail: shown === 'tank' || shown === 'cells' ? createTrail() : null,
      trend: field === 'vehicle.speed' && shown !== 'line' ? createTrend() : null,
    };
  }).filter((g) => g.history || g.trail || g.trend);
  const trip = createTrip();
  const extras = new Map(); // ID -> { history, trail, acceleration }
  let journey = { start: null, etaSeen: false };
  return {
    update(snapshot, now, online = true) {
      const state = snapshot?.state ?? {};
      const known = online ? snapshot?.status : 'stale';
      for (const { id, field, history, trail, trend } of gauges) {
        extras.set(id, {
          ...(history ? { history: history.update(state[field], now, known) } : {}),
          ...(trail ? { trail: trail.update(state[field], now, known) } : {}),
          ...(trend ? { acceleration: trend.update(state[field], now, known) } : {}),
        });
      }
      journey = trip.update({ quantum: state['vehicle.quantum'], eta: state['vehicle.quantumEta'], distance: state['vehicle.quantumDistance'] }, known);
    },
    of: (id) => extras.get(id) ?? {},
    trip: () => journey,
  };
}

const TRIGGERS = ['toggle', 'action', 'gauge', 'master', 'operator', 'quantum'];
/** Soll diese Kachel etwas auslösen? Eine Anzeige nur mit Aktion oder Taste, die anderen Arten immer (sonst fehlt ihnen etwas). */
export const isTrigger = (tile) => TRIGGERS.includes(tile.type) && (tile.type !== 'gauge' || Boolean(tile.action || tile.key));
/** Tut sich beim Antippen etwas? Sonst ist die Kachel eine reine Anzeige. */
export const isPressable = (tile) => isTrigger(tile) || ['page', 'folder', 'status', 'locked'].includes(tile.type);
export const isHeld = (tile) => tile.type === 'action' && tile.press === 'held';
/** Nicht umkehrbar (Schleudersitz, Selbstzerstörung ...): So lange muss man drücken, damit ein Fehlgriff nichts auslöst. */
export const DANGER_MS = 1000;
/** Zählt bei dieser Kachel, wie lange man drückt? Ausgelöst wird dann beim Loslassen. */
export const takesHold = (tile) => isHeld(tile) || tile.danger === true;

/** Kachel als Knopf: ID, die gesendet wird, und was der Server daraus macht. */
export function buttonOf(id, tile, masterMode) {
  const target = pressId(id, tile, masterMode);
  return { id: target, label: tile.label, key: tile.key, hold: tile.hold, action: target === id ? tile.action : tile.actionNav, held: isHeld(tile) || undefined };
}
/** Alle Knöpfe eines Decks, "master" ergibt zwei. */
export function buttonsOfDeck(deck) {
  return Object.entries(deck.tiles).filter(([, t]) => isTrigger(t)).flatMap(([id, t]) => {
    const normal = buttonOf(id, t);
    const nav = buttonOf(id, t, 'nav');
    return nav.id === normal.id ? [normal] : [normal, nav];
  });
}

/** Hat der Druck bei diesem Treiber ein Ziel? Beim Treiber "Tasten" zählt nur die Taste. */
const hasTarget = (b, usesActions) => Boolean(b.key || (usesActions && b.action));

/** Zustand eines Schalters. Ohne Telemetrie "plain": drückbar, ohne an oder aus zu behaupten. */
function toggleNow(id, tile, env) {
  if (!env.snapshot) return 'plain';
  if (env.waiting?.(id)) return 'waiting';
  return toggleState(env.snapshot.state?.[tile.field], { invert: tile.invert });
}
function quantumNow(env) {
  const s = env.snapshot?.state ?? {};
  return quantumPhase({
    inVehicle: s['actor.locomotion'] === 'seated' || s['vehicle.className'] !== undefined, quantum: s['vehicle.quantum'], masterMode: s['vehicle.masterMode'], spool: s['vehicle.quantumSpool'],
    calibration: s['vehicle.quantumCalibration'], destination: s['vehicle.quantumDestination'], eta: s['vehicle.quantumEta'], distance: s['vehicle.quantumDistance'], trip: env.memory.trip(),
  });
}

/**
 * Warum ein Druck nichts auslösen darf: null oder { text }. Text leer: Die Kachel zeigt den Grund schon (Übergang, wartet).
 * Den Zustand prüft nur, wer frische Telemetrie hat; sonst entscheidet der Server und meldet den Grund.
 */
export function blocked(id, tile, env) {
  if (tile.type === 'locked') return { text: 'Gesperrt: Das Tool löst diese Aktion nie aus, sie lässt sich nicht rückgängig machen.' };
  const state = env.snapshot?.state ?? {};
  const b = buttonOf(id, tile, state['vehicle.masterMode']);
  if (!hasTarget(b, env.usesActions)) {
    return {
      text: env.usesActions || !b.action
        ? 'Für diese Kachel ist weder eine Spiel-Aktion noch eine Taste hinterlegt. Über „Bearbeiten“ festlegen.'
        : 'Beim Treiber „Tasten“ braucht diese Kachel eine Taste. Über „Bearbeiten“ eine festlegen oder in den Einstellungen den Treiber „Spielaktion“ wählen.',
    };
  }
  // Die Aktion nennt den Zielmodus (NAV oder SCM), die Taste schaltet nur um: Nur für die Aktion muss der Modus bekannt sein
  if (tile.type === 'master' && env.usesActions && b.action && !state['vehicle.masterMode']) {
    return { text: 'Der Modus des Schiffs ist gerade nicht bekannt, deshalb wird nichts gesendet. Dafür muss die Telemetrie laufen.' };
  }
  if (!isLive(env.snapshot)) return null;
  const unknown = { text: 'Das Spiel meldet dazu gerade keinen Zustand, deshalb wird nichts gesendet.' };
  if (tile.type === 'toggle') {
    const now = toggleNow(id, tile, env);
    if (now === 'deploying' || now === 'retracting' || now === 'waiting') return { text: '' };
    if (now === 'unavailable') return { text: 'Das gibt es in diesem Schiff nicht.' };
    if (now === 'unknown') return unknown;
  }
  if (tile.type === 'quantum') {
    const { state: phase } = quantumNow(env);
    if (phase === 'none') return { text: 'Dieses Schiff hat keinen Quantum-Antrieb.' };
    if (phase === 'unknown') return unknown;
  }
  return null;
}

// ---------- Inhalt ----------
/** „Zurück“ nennt den Reiter, zu dem es am Handy führt (COMMS statt SOCIAL). */
const labelOf = (tile, env) => (tile.back && env.backLabel) || tile.label;

function missionWord(contract, personalAvailable) {
  if (!contract) return personalAvailable === true ? 'kein Auftrag' : 'kein Wert';
  const progress = !contract.updating && contract.total > 0 ? `${contract.completed ?? 0} von ${contract.total} erledigt` : 'wird aktualisiert';
  return [contract.title, progress].filter(Boolean).join(', ');
}

/** Inhalt der Kachel und ihr Zustand als Wort. */
function content(id, tile, env, options) {
  const { label } = tile;
  const state = env.snapshot?.state ?? {};
  const personalAvailable = env.snapshot?.personalAvailable;
  switch (tile.type) {
    case 'toggle': {
      const now = toggleNow(id, tile, env);
      return [toggle({ label, state: now }, options), toggleWord(tile.field, now)];
    }
    case 'lamp': {
      const value = state['vehicle.annunciators']?.[tile.lamp];
      return [lamp({ label, state: value }, options), lampWord(value)];
    }
    case 'gauge': {
      const value = state[tile.field];
      const hidden = personalAvailable === false && ['actor.balance', 'actor.crimeStat'].includes(tile.field);
      return [fieldTile({ ...env.memory.of(id), field: tile.field, value, label, view: tile.view, personalAvailable }, options), hidden ? 'verborgen' : gaugeWord(tile.field, value)];
    }
    case 'master': {
      const [mode, spooled] = [state['vehicle.masterMode'], state['vehicle.spooled']];
      return [master({ label, mode, spooled }, options), masterWord(mode, spooled)];
    }
    case 'operator': return [operator({ label, mode: state['actor.operatorMode'] }, options), operatorWord(state['actor.operatorMode'])];
    case 'quantum': {
      const phase = quantumNow(env);
      return [quantum({ ...phase, label }, options), quantumWord(phase)];
    }
    case 'boost': {
      const phase = boostPhase({ engaged: state['vehicle.boost'], output: state['vehicle.boostOutput'], reserves: state['vehicle.boostReserves'], critical: state['vehicle.boostCritical'] });
      return [boost({ ...phase, label }, options), boostWord(phase.phase, phase.ratio)];
    }
    case 'mission': return [mission({ label, contract: state['actor.contract'], now: env.date, personalAvailable }, options), missionWord(state['actor.contract'], personalAvailable)];
    case 'status': {
      const game = gameState({ status: env.online ? env.snapshot?.status : undefined, state: state['game.state'], menuOpen: state['game.menuOpen'] });
      return [status({ state: game, view: env.statusView, fps: state['game.fps'], serverFps: state['game.serverFps'] }, options), gameWord(game)];
    }
    case 'page': {
      const here = pageOf(env.deck, pageIdOf(env.view));
      const home = here.folder ? pageOf(env.deck, here.parent) ?? here : here;
      const active = pageLit(env.deck, home.id, tile.page);
      const pages = env.deck.pages.filter((p) => !p.folder);
      const crumb = active && home.id !== tile.page ? home.label : '';
      return [page({ label, active, arrow: tile.arrow, crumb, index: pages.indexOf(home), count: pages.length }, options), active ? 'wird gezeigt' : ''];
    }
    case 'folder': return [folder({ label: labelOf(tile, env), icon: tile.icon, back: tile.back }, options), ''];
    default: return [trigger({ ...tile, held: takesHold(tile), locked: tile.type === 'locked', ...options.marks }, options), tile.type === 'locked' ? 'gesperrt' : ''];
  }
}

const VEIL_WORDS = { stale: 'Telemetrie eingefroren', offline: 'keine Verbindung', dead: 'gestorben', passphrase: 'Passphrase fehlt' };
function kindOf(tile) {
  if (tile.type === 'page') return 'Seite';
  if (tile.type === 'folder') return tile.back ? 'Zurück' : 'Ordner';
  return whatIs(tile);
}

/**
 * Kachel fertig gezeichnet: { html, name, disabled }.
 * env: { deck, view, snapshot (null: Telemetrie aus), online, veil, compact, memory, date, usesActions, available(id) -> true | false | null,
 *        waiting(id), inop(id), statusView, backLabel }.
 */
export function drawTile(id, tile, env) {
  const options = { compact: env.compact };
  const b = isTrigger(tile) ? buttonOf(id, tile, env.snapshot?.state?.['vehicle.masterMode']) : null;
  const note = !b ? null : !hasTarget(b, env.usesActions) ? 'NO KEY' : env.available?.(b.id) === false ? 'NO CMD' : null;
  if (note && tile.type === 'action') options.marks = { unavailable: true, note };
  const [inner, word] = content(id, tile, env, options);
  // Seite, Ordner und Status bleiben bedienbar. Reine Tasten hängen beim Treiber "Tasten" nicht an der Telemetrie.
  const bare = ['page', 'folder', 'status'].includes(tile.type) || (tile.type === 'action' && !env.usesActions && env.online);
  const veil = env.inop?.(id) ? 'inop' : bare ? null : env.veil;
  const styled = decorate(inner, tile.style, tile.type); // Zustände (Schleier, Hinweis) liegen darüber und haben Vorrang
  const html = face(note && tile.type !== 'action' ? styled + band(note, undefined, env.compact) : styled, { veil, compact: env.compact });
  const name = [
    [labelOf(tile, env), kindOf(tile)].filter(Boolean).join(', ') + (word ? `: ${word}` : ''),
    isHeld(tile) && 'gedrückt halten, gesendet wird beim Loslassen',
    tile.danger && 'zum Auslösen eine Sekunde gedrückt halten',
    note === 'NO KEY' && (env.usesActions ? 'keine Aktion und keine Taste' : 'keine Taste'),
    note === 'NO CMD' && 'im Spiel nicht verfügbar',
    veil && VEIL_WORDS[veil],
  ].filter(Boolean).join(', ');
  return { html, name, disabled: tile.type === 'locked' || Boolean(note) };
}
