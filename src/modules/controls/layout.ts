import { isBlockedAction } from './input/blocklist.js';
import { parseCombo, type KeyCombo } from './input/keys.js';
import { BUTTON_STATE_FIELDS } from './telemetry/model.js';
import { parseFolderStyle, parseStyle, type Style } from './ui/style.js';

export class LayoutError extends Error {}

/** Platz und Größe in px, Vielfache von 5. Entweder haben alle Elemente eines Layouts alle vier Werte oder keines. */
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Im Ordner zählt der Platz ab der linken oberen Ecke des Inhalts. */
export interface LayoutButton extends Partial<Box> {
  id: string;
  label: string;
  /** Fehlt die Taste, sendet der Knopf nichts (Treiber game-action: dort zählt action). */
  combo?: KeyCombo;
  /** Taste so lange halten (ms). Ohne: kurzer Druck. */
  hold?: number;
  /** Icon-Name aus web/icons.js (z. B. "gear"). Unbekannte Namen zeigt die Oberfläche als neutrales Icon. */
  icon?: string;
  /** Hervorgehoben (Warnrahmen, größer), keine Abfrage. */
  guarded?: boolean;
  note?: string;
  /** Aktionsname des Spiels (Treiber game-action), z. B. "v_lights". */
  action?: string;
  /** Normfeld aus der Telemetrie, dessen Wert der Knopf anzeigt (nur Anzeige, löst nie etwas aus). */
  state?: string;
  /** Eigenes Aussehen. Fehlt es, gilt der Standard. */
  style?: Style;
}

type PanelId = 'log' | 'instruments' | 'ship';
type ButtonItem = { type: 'button' } & LayoutButton;
/** Platz und Größe sind das Außenmaß auf der Fläche. */
type FolderItem = { type: 'folder'; id: string; label: string; code: string; style?: Omit<Style, 'charge'>; buttons: LayoutButton[] } & Partial<Box>;
type PanelItem = { type: 'panel'; id: PanelId } & Partial<Box>;
type LayoutItem = ButtonItem | FolderItem | PanelItem;

export interface Layout {
  version: 2;
  items: LayoutItem[];
}

/** Gleiche Werte wie in ui/geometry.js (ein Test vergleicht sie). */
export const LIMITS = {
  button: { minW: 80, minH: 60, maxW: 800, maxH: 600 },
  folder: { minW: 200, minH: 140, maxW: 4000, maxH: 4000 },
  panel: { minW: 200, minH: 120, maxW: 4000, maxH: 2000 },
  folders: 12, perFolder: 24, loose: 48, area: 10000,
};
const GRID = 5;
/** Platz im Ordner rund um den Inhalt, wie FOLDER in ui/geometry.js. */
const FOLDER_EXTRA = { w: 30, h: 80 };
const PANELS: readonly unknown[] = ['log', 'instruments', 'ship'] satisfies PanelId[];
const ID = /^[A-Za-z0-9_-]{1,40}$/;

export function num(raw: unknown, name: string, min: number, max: number, fallback?: number): number | undefined {
  if (raw === undefined) return fallback;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < min || raw > max) {
    throw new Error(`${name} muss eine Zahl zwischen ${min} und ${max} sein`);
  }
  return raw;
}

/** Steuerzeichen, Zeilenumbrüche und unsichtbare Zeichen. Der Verbinder U+200D bleibt erlaubt (zusammengesetzte Emoji). */
const BAD_CHARS = /(?!\u200d)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\u115f\u1160\u2800\u3164\uffa0]/u;
const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u;

export function text(raw: unknown, name: string, max: number): string {
  if (typeof raw !== 'string' || raw.length < 1 || raw.length > max) throw new Error(`${name} muss ein Text mit 1 bis ${max} Zeichen sein`);
  if (BAD_CHARS.test(raw) || !VISIBLE.test(raw)) throw new Error(`${name} braucht sichtbaren Text ohne Steuerzeichen oder unsichtbare Zeichen`);
  return raw;
}

function ident(raw: unknown): string {
  if (typeof raw !== 'string' || !ID.test(raw)) throw new Error('id muss aus 1 bis 40 Zeichen A-Z, a-z, 0-9, _ und - bestehen');
  return raw;
}

interface EntryKind<T> {
  /** Bezeichnung in Meldungen, z. B. "Button". */
  what: string;
  seen: Set<string>;
  parse: (raw: unknown) => T;
  /** Ort hinter der Bezeichnung, z. B. ' in Ordner "g"'. */
  where?: string;
}

/** Listeneintrag Nummer n prüfen: einfache Fehler bekommen die Stelle vorangestellt, IDs müssen eindeutig sein. */
function entry<T extends { id: string }>(raw: unknown, n: number, { what, seen, parse, where = '' }: EntryKind<T>): T {
  const { id, label } = (raw ?? {}) as Record<string, unknown>;
  try {
    const item = parse(raw);
    if (seen.has(item.id)) throw new LayoutError(`${what}-ID "${item.id}" kommt doppelt vor`);
    seen.add(item.id);
    return item;
  } catch (err) {
    if (err instanceof LayoutError) throw err;
    const name = typeof label === 'string' && label ? `, „${label.slice(0, 40)}“` : '';
    throw new LayoutError(`${what} #${n}${typeof id === 'string' ? ` ("${id.slice(0, 40)}")` : ''}${where}${name}: ${(err as Error).message}`);
  }
}

function parseBox(raw: unknown, kind: 'button' | 'folder' | 'panel'): Partial<Box> {
  const { x, y, w, h } = (raw ?? {}) as Record<string, unknown>;
  const given = [x, y, w, h].filter((v) => v !== undefined).length;
  if (given === 0) return {};
  if (given < 4) throw new Error('x, y, w und h gehören zusammen');
  const { minW, minH, maxW, maxH } = LIMITS[kind];
  const side = (v: unknown, name: string, min: number, max: number): number => {
    const n = num(v, name, min, max)!;
    if (n % GRID !== 0) throw new Error(`${name} muss ein Vielfaches von ${GRID} sein`);
    return n;
  };
  const box = { x: side(x, 'x', 0, LIMITS.area), y: side(y, 'y', 0, LIMITS.area), w: side(w, 'w', minW, maxW), h: side(h, 'h', minH, maxH) };
  if (box.x + box.w > LIMITS.area || box.y + box.h > LIMITS.area) throw new Error(`ragt über die Fläche hinaus (höchstens ${LIMITS.area})`);
  return box;
}

const isPlaced = (item: Partial<Box>): item is Box => item.x !== undefined;

function parseButton(raw: unknown): LayoutButton {
  const { id, label, key, hold, icon, guarded, note, action, state, style } = (raw ?? {}) as Record<string, unknown>;
  const bid = ident(id);
  if (icon !== undefined && (typeof icon !== 'string' || !/^[A-Za-z][A-Za-z0-9]{0,31}$/.test(icon))) {
    throw new Error('icon muss ein Icon-Name sein (z. B. "gear")');
  }
  if (state !== undefined && (typeof state !== 'string' || !(BUTTON_STATE_FIELDS as readonly string[]).includes(state))) {
    throw new Error(`state "${String(state)}" ist kein erlaubtes Feld (erlaubt: ${BUTTON_STATE_FIELDS.join(', ')})`);
  }
  if (action !== undefined) {
    if (typeof action !== 'string' || !/^[a-z][a-z0-9_]{1,63}$/.test(action)) throw new Error('Spiel-Aktion muss ein Aktionsname sein (z. B. "v_lights")');
    if (isBlockedAction(action)) throw new Error(`Spiel-Aktion "${action}" ist gesperrt (unwiderruflich)`);
  }
  if (guarded !== undefined && typeof guarded !== 'boolean') throw new Error('guarded muss true oder false sein');
  if (key !== undefined && (typeof key !== 'string' || key.length > 100)) throw new Error('key muss ein Tastenname sein (z. B. "n", "lalt+n", "f1")');
  const combo = key === undefined ? undefined : parseCombo(key);
  return {
    id: bid,
    label: text(label, 'label', 40),
    combo,
    hold: num(hold, 'hold', 10, 10000),
    icon,
    guarded,
    note: note === undefined ? undefined : text(note, 'note', 60),
    action,
    state,
    style: parseStyle(style),
    ...parseBox(raw, 'button'),
  };
}

function parseFolder(raw: unknown, buttonIds: Set<string>): FolderItem {
  const { id, label, code, style, buttons } = (raw ?? {}) as Record<string, unknown>;
  const fid = ident(id);
  if (typeof code !== 'string' || !/^[A-Z0-9]{2,3}$/.test(code)) throw new Error('code muss aus 2 bis 3 Zeichen A-Z und 0-9 bestehen');
  if (!Array.isArray(buttons)) throw new Error('buttons muss eine Liste sein');
  if (buttons.length > LIMITS.perFolder) throw new Error(`Je Ordner sind höchstens ${LIMITS.perFolder} Buttons erlaubt`);
  const kind = { what: 'Button', seen: buttonIds, parse: parseButton, where: ` in Ordner "${fid}"` };
  const folder: FolderItem = {
    type: 'folder',
    id: fid,
    label: text(label, 'label', 40),
    code,
    style: parseFolderStyle(style),
    buttons: buttons.map((b, i) => entry(b, i + 1, kind)),
    ...parseBox(raw, 'folder'),
  };
  // Knöpfe ohne Platz meldet parseLayout für das ganze Layout
  if (isPlaced(folder) && folder.buttons.some((b) => isPlaced(b) && (b.x + b.w + FOLDER_EXTRA.w > folder.w! || b.y + b.h + FOLDER_EXTRA.h > folder.h!))) {
    throw new Error('ist kleiner als sein Inhalt');
  }
  return folder;
}

function parsePanel(raw: unknown): PanelItem {
  const { id } = (raw ?? {}) as Record<string, unknown>;
  if (!PANELS.includes(id)) throw new Error('id muss log, instruments oder ship sein');
  return { type: 'panel', id: id as PanelId, ...parseBox(raw, 'panel') };
}

/** Streng, nur Version 2. Für gespeicherte Dateien und Vorlagen: readLayout. */
export function parseLayout(raw: unknown): Layout {
  const { version, items } = (raw ?? {}) as Record<string, unknown>;
  if (version === 1) throw new LayoutError('Diese Seite ist veraltet. Bitte neu laden und noch einmal speichern.');
  if (version !== 2) throw new LayoutError('Layout: version muss 2 sein');
  if (!Array.isArray(items)) throw new LayoutError('Layout: items muss eine Liste sein');
  const typeOf = (item: unknown) => ((item ?? {}) as Record<string, unknown>).type;
  const count = (type: string) => items.filter((i) => typeOf(i) === type).length;
  if (count('folder') > LIMITS.folders) throw new LayoutError(`Höchstens ${LIMITS.folders} Ordner erlaubt`);
  if (count('button') > LIMITS.loose) throw new LayoutError(`Höchstens ${LIMITS.loose} lose Buttons erlaubt`);

  const buttonIds = new Set<string>(); // lose und in Ordnern gemeinsam: Gedrückt wird nur über die ID
  const kinds: Record<string, EntryKind<LayoutItem>> = {
    button: { what: 'Button', seen: buttonIds, parse: (b) => ({ type: 'button', ...parseButton(b) }) },
    folder: { what: 'Ordner', seen: new Set(), parse: (f) => parseFolder(f, buttonIds) },
    panel: { what: 'Panel', seen: new Set(), parse: parsePanel },
  };
  const unknownKind: EntryKind<LayoutItem> = {
    what: 'Element',
    seen: new Set(),
    parse: () => { throw new Error('type muss "button", "folder" oder "panel" sein'); },
  };
  const numbers = new Map<string, number>(); // gezählt wird je Typ
  const layout: Layout = {
    version: 2,
    items: items.map((item, i) => {
      const type = typeOf(item);
      if (typeof type !== 'string' || !Object.hasOwn(kinds, type)) return entry(item, i + 1, unknownKind);
      const n = (numbers.get(type) ?? 0) + 1;
      numbers.set(type, n);
      return entry(item, n, kinds[type]);
    }),
  };
  const all = layout.items.flatMap((i): Partial<Box>[] => (i.type === 'folder' ? [i, ...i.buttons] : [i]));
  if (all.some(isPlaced) && !all.every(isPlaced)) throw new LayoutError('Layout: Entweder haben alle Elemente Platz und Größe oder keines');
  return layout;
}

/** Version 1 kennt weder Plätze noch Aussehen: Gleichnamige Felder sind dort bedeutungslos und dürfen die Datei nicht unlesbar machen. */
function withoutBox(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null) return raw;
  const { x, y, w, h, style, ...rest } = raw as Record<string, unknown>;
  return rest;
}

/** Gespeicherte Datei oder Vorlage: Version 1 wird umgewandelt (Gruppen werden Ordner, Panels kommen dazu), dann streng geprüft. */
export function readLayout(raw: unknown): Layout {
  const { version, groups } = (raw ?? {}) as Record<string, unknown>;
  if (version !== 1) return parseLayout(raw);
  if (!Array.isArray(groups)) throw new LayoutError('Layout: groups muss eine Liste sein');
  const folders = groups.map((group) => {
    const folder = { ...(withoutBox(group) as Record<string, unknown> | null), type: 'folder' } as Record<string, unknown>;
    return Array.isArray(folder.buttons) ? { ...folder, buttons: folder.buttons.map(withoutBox) } : folder;
  });
  return parseLayout({ version: 2, items: [{ type: 'panel', id: 'instruments' }, { type: 'panel', id: 'ship' }, ...folders, { type: 'panel', id: 'log' }] });
}

/** Gespeicherte Form: `key` statt `combo`, leere Felder weggelassen. */
export function layoutToJson(layout: Layout): unknown {
  const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
  const button = ({ combo, ...b }: LayoutButton) => clean({ ...b, key: combo?.spec });
  return {
    version: 2,
    items: layout.items.map((i) => {
      if (i.type === 'button') return button(i);
      return i.type === 'folder' ? clean({ ...i, buttons: i.buttons.map(button) }) : i;
    }),
  };
}

/** Alle Knöpfe in der Reihenfolge von items, Ordner aufgelöst. */
export function allButtons(layout: Layout): LayoutButton[] {
  return layout.items.flatMap((i): LayoutButton[] => (i.type === 'folder' ? i.buttons : i.type === 'button' ? [i] : []));
}
