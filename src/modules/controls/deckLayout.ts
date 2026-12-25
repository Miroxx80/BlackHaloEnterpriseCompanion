// Layout Version 3: das Deck. Kacheln stehen einmal in tiles und liegen beliebig oft auf Seiten. Im Speicher und in der
// Datei hat es dieselbe Form. Unten die Weiche zwischen freier Fläche (Version 2, layout.ts) und Deck.
import { isObject } from '../../core/json.js';
import { parseCombo } from './input/keys.js';
import { allButtons, ident, layoutToJson, LayoutError, num, parseLayout, readLayout, text, type Layout, type LayoutButton } from './layout.js';
import { parseFolderStyle } from './ui/style.js';
import { ANNUNCIATOR_LAMPS, PERSONAL_FIELDS, type StateField } from './telemetry/model.js';
import { GRIDS, isDeck, NAV_SUFFIX, pageTiles, type DeckLayout, type DeckPage, type DeckTile, type DeckTileType, type GridId, type Placement } from './ui/deck/model.js';

export { isDeck };

const MAX_PAGES = 16;
const MAX_TILES = 200;
/** Grenzen für "Halten solange gedrückt", gleich HOLD_LIMITS in ui/deck/hold.js (ein Test vergleicht sie). */
export const HOLD_MS = { min: 50, max: 10000 };

/** Erlaubt auf Schaltern: Felder, die toggleState() in ui/deck/tiles.js als an oder aus versteht. */
export const TOGGLE_FIELDS: readonly StateField[] = [
  'vehicle.gear', 'vehicle.vtol', 'vehicle.lights', 'vehicle.lightAmp', 'vehicle.doors', 'vehicle.doorsLocked',
  'vehicle.powerAll', 'vehicle.power.engines', 'vehicle.power.weapons', 'vehicle.power.shields',
  'vehicle.ifcs.decoupled', 'vehicle.ifcs.esp', 'vehicle.ifcs.gravityComp', 'vehicle.ifcs.gSafe', 'vehicle.ifcs.cruise',
  'vehicle.ifcs.speedLimiter', 'vehicle.ifcs.proximityAssist', 'vehicle.ifcs.stability', 'vehicle.ifcs.core',
  'vehicle.ifcs.proximityLanding', 'vehicle.ifcs.gSafeOffInBoost', 'vehicle.ifcs.brakeBoost', 'vehicle.ifcs.surfaces', 'vehicle.ifcs.windComp',
  'weapons.gimbalsLocked', 'weapons.staggered', 'weapons.precisionLines', 'weapons.singlePip', 'weapons.lagPip', 'weapons.pipFade', 'weapons.magnified',
];
/** Erlaubt auf Anzeigen: was fieldTile() in ui/deck/fields.js zeichnet (FIELD_TILES, ein Test vergleicht sie). */
export const TILE_GAUGE_FIELDS: readonly StateField[] = [
  'vehicle.speed', 'vehicle.shields', 'vehicle.health', 'vehicle.hydrogenFuel', 'vehicle.quantumFuel', 'vehicle.gForce', 'vehicle.airDensity',
  'vehicle.ifcs.proximityLanding', 'vehicle.ifcs.gSafeOffInBoost', 'vehicle.ifcs.brakeBoost',
  'actor.health', 'actor.oxygen', 'actor.hunger', 'actor.thirst', 'actor.bodyTemp', 'actor.heartRate', 'actor.intoxication',
  'actor.gravity', 'actor.pressure', 'actor.locomotion', 'actor.crewRole', 'actor.crimeStat', 'actor.balance',
  'environment.radiation', 'environment.breathable', 'environment.temperature',
];
const GAUGE_VIEWS = ['number', 'bar', 'side', 'tank', 'cells', 'ring', 'segments', 'line', 'monitor'];

// ---------- Prüfung ----------
/** Prüft ein Feld einer Kachel. undefined: Standard, wird nicht gespeichert. */
type Parser = (raw: unknown) => unknown;

const oneOf = (name: string, allowed: readonly string[]): Parser => (raw) => {
  if (typeof raw !== 'string' || !allowed.includes(raw)) throw new Error(`${name} "${String(raw).slice(0, 60)}" ist nicht erlaubt (erlaubt: ${allowed.join(', ')})`);
  return raw;
};
const flag = (name: string): Parser => (raw) => {
  if (typeof raw !== 'boolean') throw new Error(`${name} muss true oder false sein`);
  return raw || undefined;
};
const pattern = (name: string, re: RegExp, what: string): Parser => (raw) => {
  if (typeof raw !== 'string' || !re.test(raw)) throw new Error(`${name} muss ${what} sein`);
  return raw;
};
const action: Parser = (raw) => {
  if (typeof raw !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{1,63}$/.test(raw)) throw new Error('Spiel-Aktion muss ein Aktionsname sein (z. B. "v_lights")');
  return raw;
};
const key: Parser = (raw) => {
  if (typeof raw !== 'string' || raw.length > 100) throw new Error('key muss ein Tastenname sein (z. B. "n", "lalt+n", "f1")');
  return parseCombo(raw).spec;
};
const page: Parser = (raw) => ident(raw, 'page');
const icon = pattern('icon', /^[A-Za-z][A-Za-z0-9]{0,31}$/, 'ein Symbolname (z. B. "scan")');
const tint = pattern('tint', /^[a-z][a-z_]{0,31}$/, 'eine Kategorie (z. B. "scanning")');
const SENDS = { action, key, hold: (raw: unknown) => num(raw, 'hold', 10, 10000) };

/** Felder je Kachelart. Alles andere wird abgelehnt, damit Tippfehler auffallen. */
const TILE_KEYS: Record<DeckTileType, Record<string, Parser>> = {
  toggle: { field: oneOf('field', TOGGLE_FIELDS), invert: flag('invert'), ...SENDS },
  action: { icon, tint, ...SENDS, press: oneOf('press', ['held']), danger: flag('danger') },
  locked: { icon, tint },
  page: { page, arrow: flag('arrow') },
  folder: { page, icon, back: flag('back') },
  lamp: { lamp: oneOf('lamp', ANNUNCIATOR_LAMPS) },
  gauge: { field: oneOf('field', TILE_GAUGE_FIELDS), view: oneOf('view', GAUGE_VIEWS), ...SENDS },
  master: { ...SENDS, actionNav: action },
  operator: SENDS,
  quantum: SENDS,
  boost: {},
  mission: {},
  status: {},
};
const REQUIRED: readonly string[] = ['field', 'lamp', 'page'];

/** Bis 0.4.2 waren diese vier Kacheln der Vorlage gesperrt. Gespeicherte Decks bekommen beim Lesen die Aktion dazu. */
const UNLOCKED: Readonly<Record<string, string>> = {
  'locked-eject': 'v_eject', 'locked-destruct': 'v_self_destruct', 'locked-exit-seat': 'v_emergency_exit', 'locked-jettison': 'v_jettison_volatile_cargo',
};
const unlock = (id: string, raw: unknown): unknown =>
  (isObject(raw) && raw.type === 'locked' && Object.hasOwn(UNLOCKED, id) ? { ...raw, type: 'action', action: UNLOCKED[id], danger: true } : raw);

function parseTile(raw: unknown): DeckTile {
  if (!isObject(raw)) throw new Error('muss ein Objekt sein');
  const { type, label, style, ...rest } = raw;
  if (typeof type !== 'string' || !Object.hasOwn(TILE_KEYS, type)) throw new Error(`type muss einer von ${Object.keys(TILE_KEYS).join(', ')} sein`);
  const parsers = TILE_KEYS[type as DeckTileType];
  const unknown = Object.keys(rest).find((name) => !Object.hasOwn(parsers, name));
  if (unknown !== undefined) {
    throw new Error(type === 'locked' ? `eine gesperrte Kachel hat kein Feld "${unknown.slice(0, 40)}"` : `Feld "${unknown.slice(0, 40)}" gibt es bei "${type}" nicht`);
  }
  const tile: Record<string, unknown> = { type, label: text(label, 'label', 40) };
  // Aussehen: für jede Art erlaubt, auch gesperrte Kacheln. Es ändert nur die Darstellung, nie, was ein Druck sendet.
  const look = style === undefined ? undefined : parseFolderStyle(style);
  if (look) tile.style = look;
  for (const [name, parse] of Object.entries(parsers)) {
    if (rest[name] === undefined && !REQUIRED.includes(name)) continue;
    const value = parse(rest[name]);
    if (value !== undefined) tile[name] = value;
  }
  if (tile.press && tile.hold) throw new Error('press "held" und hold schließen sich aus');
  return tile as unknown as DeckTile;
}

function parseGrid(raw: unknown, grid: GridId, tiles: Record<string, DeckTile>): Placement[] {
  const { cols, rows } = GRIDS[grid];
  if (!Array.isArray(raw)) throw new Error(`${grid} muss eine Liste sein`);
  const places = new Set<string>();
  const used = new Set<string>();
  const inside = (v: unknown, end: number): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < end;
  return raw.map((entry: unknown): Placement => {
    if (!Array.isArray(entry) || entry.length !== 3) throw new Error(`${grid}: Ein Platz ist [Kachel, Spalte, Reihe]`);
    const [id, col, row] = entry as unknown[];
    if (typeof id !== 'string' || !Object.hasOwn(tiles, id)) throw new Error(`${grid}: Kachel "${String(id).slice(0, 40)}" gibt es nicht`);
    if (!inside(col, cols) || !inside(row, rows)) throw new Error(`${grid}: Kachel "${id}" liegt außerhalb des Rasters (${cols} × ${rows})`);
    const place = `${col},${row}`;
    if (places.has(place)) throw new Error(`${grid}: Platz ${place} ist doppelt belegt`);
    if (used.has(id)) throw new Error(`${grid}: Kachel "${id}" liegt doppelt auf der Seite`);
    places.add(place);
    used.add(id);
    return [id, col, row];
  });
}

function parsePage(raw: unknown, tiles: Record<string, DeckTile>): DeckPage {
  if (!isObject(raw)) throw new Error('muss ein Objekt sein');
  return {
    id: ident(raw.id),
    label: text(raw.label, 'label', 40),
    ...(raw.parent === undefined ? {} : { parent: ident(raw.parent, 'parent') }),
    ...(raw.folder !== undefined && flag('folder')(raw.folder) ? { folder: true } : {}),
    xl: parseGrid(raw.xl, 'xl', tiles),
    ...(raw.compact === undefined ? {} : { compact: parseGrid(raw.compact, 'compact', tiles) }),
  };
}

/** Fehler bekommen die Stelle vorangestellt. */
function located<T>(where: string, parse: () => T): T {
  try {
    return parse();
  } catch (err) {
    throw new LayoutError(`${where}: ${(err as Error).message}`);
  }
}

export function parseDeck(raw: unknown): DeckLayout {
  if (!isObject(raw) || raw.version !== 3) throw new LayoutError('Deck: version muss 3 sein');
  if (raw.kind !== 'deck') throw new LayoutError('Layout Version 3: kind muss "deck" sein');
  if (!isObject(raw.tiles)) throw new LayoutError('Deck: tiles muss ein Objekt sein');
  if (!Array.isArray(raw.pages) || raw.pages.length === 0) throw new LayoutError('Deck: pages muss eine Liste mit mindestens einer Seite sein');
  if (raw.pages.length > MAX_PAGES) throw new LayoutError(`Höchstens ${MAX_PAGES} Seiten erlaubt`);
  const entries = Object.entries(raw.tiles);
  if (entries.length > MAX_TILES) throw new LayoutError(`Höchstens ${MAX_TILES} Kacheln erlaubt`);
  // fromEntries legt auch eine ID wie "__proto__" als eigenes Feld an
  const tiles = Object.fromEntries(entries.map(([id, tile]) => located(`Kachel "${id.slice(0, 40)}"`, () => [ident(id), parseTile(unlock(id, tile))] as const)));
  const pages = raw.pages.map((p: unknown, i) => {
    const id = isObject(p) && typeof p.id === 'string' ? ` ("${p.id.slice(0, 40)}")` : '';
    return located(`Seite #${i + 1}${id}`, () => parsePage(p, tiles));
  });
  const ids = new Set<string>();
  for (const { id } of pages) {
    if (ids.has(id)) throw new LayoutError(`Seiten-ID "${id}" kommt doppelt vor`);
    ids.add(id);
  }
  for (const { id, parent } of pages) {
    if (parent !== undefined && (parent === id || !ids.has(parent))) throw new LayoutError(`Seite "${id}": parent "${parent}" ist keine andere Seite`);
  }
  for (const [id, tile] of Object.entries(tiles)) {
    if ((tile.type === 'page' || tile.type === 'folder') && !ids.has(tile.page)) throw new LayoutError(`Kachel "${id}": Seite "${tile.page}" gibt es nicht`);
  }
  return { version: 3, kind: 'deck', tiles, pages };
}

// ---------- Auswertung ----------
export interface DeckButton extends LayoutButton {
  /** Haltezeit kommt vom Client (press "held"). */
  held?: true;
}

/** Kacheln mit Aktion oder Taste als Knöpfe. "master" ergibt zwei: außerhalb von NAV und im Modus NAV (ID mit NAV_SUFFIX). */
function deckButtons(deck: DeckLayout): DeckButton[] {
  return Object.entries(deck.tiles).flatMap(([id, tile]): DeckButton[] => {
    // Auch ohne beides: Ein Druck meldet dann, dass etwas fehlt, statt "Unbekannter Button"
    if (!('action' in TILE_KEYS[tile.type])) return [];
    const { label, action: act, key: spec, hold } = tile as DeckTile & { action?: string; key?: string; hold?: number };
    const button: DeckButton = { id, label, action: act, combo: spec === undefined ? undefined : parseCombo(spec), hold };
    if (tile.type === 'action' && tile.press === 'held') button.held = true;
    if (tile.type === 'gauge' && act === undefined && spec === undefined) return []; // reine Anzeige
    return tile.type === 'master' && tile.actionNav !== undefined ? [button, { ...button, id: id + NAV_SUFFIX, action: tile.actionNav }] : [button];
  });
}

/** Beschriftung, wenn id eine gesperrte Kachel ist, sonst null. */
export function lockedLabel(layout: AnyLayout, id: unknown): string | null {
  if (!isDeck(layout) || typeof id !== 'string' || !Object.hasOwn(layout.tiles, id)) return null;
  const tile = layout.tiles[id];
  return tile.type === 'locked' ? tile.label : null;
}

/** Liegt auf der Seite, so wie der Client sie zeigt, eine Kachel mit persönlichen Werten (Kontostand, CrimeStat, Auftrag)? */
export function showsPersonal(layout: AnyLayout, pageId: string, grid: GridId): boolean {
  return isDeck(layout) && pageTiles(layout, pageId, grid).tiles
    .some(({ tile }) => tile.type === 'mission' || (tile.type === 'gauge' && (PERSONAL_FIELDS as readonly string[]).includes(tile.field)));
}

/** Knopf mit der Haltezeit des Clients. Wirft bei ms an einem Knopf, der das nicht vorsieht, und bei ungültigem ms. Ohne ms: kurzer Druck. */
export function withHold(button: DeckButton, ms: unknown): DeckButton {
  if (ms === undefined) return button;
  if (!button.held) throw new LayoutError('Dieser Knopf hat keine frei wählbare Haltezeit (ms)');
  if (typeof ms !== 'number' || !Number.isFinite(ms)) throw new LayoutError('ms muss eine Zahl sein');
  return { ...button, hold: Math.round(Math.min(HOLD_MS.max, Math.max(HOLD_MS.min, ms))) };
}

// ---------- Beide Arten ----------
export type AnyLayout = Layout | DeckLayout;

const claimsDeck = (raw: unknown): boolean => isObject(raw) && (raw.version === 3 || raw.kind === 'deck');

/** Streng: freie Fläche in Version 2 oder Deck in Version 3. */
export const parseAnyLayout = (raw: unknown): AnyLayout => (claimsDeck(raw) ? parseDeck(raw) : parseLayout(raw));
/** Gespeicherte Datei oder Vorlage, auch Version 1. */
export const readAnyLayout = (raw: unknown): AnyLayout => (claimsDeck(raw) ? parseDeck(raw) : readLayout(raw));
export const anyToJson = (layout: AnyLayout): object => (isDeck(layout) ? layout : layoutToJson(layout) as object);
export const buttonsOf = (layout: AnyLayout): DeckButton[] => (isDeck(layout) ? deckButtons(layout) : allButtons(layout));
