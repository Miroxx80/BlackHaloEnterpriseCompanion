// Eigene Kacheln anlegen (Katalog, „Neue Kachel“). Rein: Daten rein, Kachel raus. Gespeichert wird sie wie jede andere im Deck (tiles), geprüft
// vom Server (deckLayout.ts, parseTile). Hier stehen nur die Auswahllisten des Dialogs: Felder, die ein Schalter versteht, und Ansichten.
import { FIELD_TILES } from './fields.js';
import { whatIs } from './names.js';

/** Gleich TOGGLE_FIELDS in deckLayout.ts (ein Test vergleicht sie). */
export const TOGGLE_FIELD_LIST = [
  'vehicle.gear', 'vehicle.vtol', 'vehicle.lights', 'vehicle.lightAmp', 'vehicle.doors', 'vehicle.doorsLocked',
  'vehicle.powerAll', 'vehicle.power.engines', 'vehicle.power.weapons', 'vehicle.power.shields',
  'vehicle.ifcs.decoupled', 'vehicle.ifcs.esp', 'vehicle.ifcs.gravityComp', 'vehicle.ifcs.gSafe', 'vehicle.ifcs.cruise',
  'vehicle.ifcs.speedLimiter', 'vehicle.ifcs.proximityAssist', 'vehicle.ifcs.stability', 'vehicle.ifcs.core',
  'vehicle.ifcs.proximityLanding', 'vehicle.ifcs.gSafeOffInBoost', 'vehicle.ifcs.brakeBoost', 'vehicle.ifcs.surfaces', 'vehicle.ifcs.windComp',
  'weapons.gimbalsLocked', 'weapons.staggered', 'weapons.precisionLines', 'weapons.singlePip', 'weapons.lagPip', 'weapons.pipFade', 'weapons.magnified',
];
/** Arten: [type, Name, Erklärung]. */
export const OWN_KINDS = [
  ['action', 'Taste', 'Sendet eine Taste oder Spiel-Aktion'],
  ['toggle', 'Schalter', 'Taste oder Aktion, dazu der Zustand aus dem Spiel'],
  ['gauge', 'Anzeige', 'Ein Wert aus dem Spiel'],
];
/** Ansichten einer Anzeige: [view, Name]. */
export const OWN_VIEWS = [['monitor', 'Monitor'], ['number', 'Zahl'], ['bar', 'Balken'], ['ring', 'Ring'], ['tank', 'Tank'], ['cells', 'Zellen'], ['segments', 'Segmente'], ['side', 'Seitenbalken']];

const named = (list) => list.map((value) => [value, whatIs({ type: 'toggle', field: value }) || value]).sort((a, b) => a[1].localeCompare(b[1], 'de'));
/** Felder zur Auswahl: [Feld, Name], nach Name sortiert. */
export const ownFields = () => ({ toggle: named(TOGGLE_FIELD_LIST), gauge: named(FIELD_TILES) });

/** Neue Kachel aus den Angaben des Dialogs: { id, tile }. id ist im Deck noch frei. null bei unvollständigen Angaben. */
export function ownTile(deck, { kind, label, field, view }) {
  const name = String(label ?? '').trim();
  if (!name || name.length > 40 || !OWN_KINDS.some(([type]) => type === kind)) return null;
  if (kind !== 'action' && !(kind === 'toggle' ? TOGGLE_FIELD_LIST : FIELD_TILES).includes(field)) return null;
  let n = 1;
  while (Object.hasOwn(deck.tiles, `own-${kind}-${n}`)) n++;
  const tile = kind === 'action' ? { type: 'action', label: name }
    : kind === 'toggle' ? { type: 'toggle', label: name, field }
      : { type: 'gauge', label: name, field, view: OWN_VIEWS.some(([v]) => v === view) ? view : 'monitor' };
  return { id: `own-${kind}-${n}`, tile };
}
