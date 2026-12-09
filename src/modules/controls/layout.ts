import { isBlockedAction } from './input/blocklist.js';
import { parseCombo, type KeyCombo } from './input/keys.js';
import { BUTTON_STATE_FIELDS } from './telemetry/model.js';

export class LayoutError extends Error {}

export interface LayoutButton {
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
}

interface LayoutGroup {
  id: string;
  label: string;
  code: string;
  buttons: LayoutButton[];
}

export interface Layout {
  version: 1;
  groups: LayoutGroup[];
}

const MAX_GROUPS = 12;
const MAX_BUTTONS = 24;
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

function text(raw: unknown, name: string, max: number): string {
  if (typeof raw !== 'string' || raw.length < 1 || raw.length > max) throw new Error(`${name} muss ein Text mit 1 bis ${max} Zeichen sein`);
  if (BAD_CHARS.test(raw) || !VISIBLE.test(raw)) throw new Error(`${name} braucht sichtbaren Text ohne Steuerzeichen oder unsichtbare Zeichen`);
  return raw;
}

function ident(raw: unknown): string {
  if (typeof raw !== 'string' || !ID.test(raw)) throw new Error('id muss aus 1 bis 40 Zeichen A-Z, a-z, 0-9, _ und - bestehen');
  return raw;
}

/** Listeneintrag prüfen: einfache Fehler bekommen die Stelle vorangestellt, IDs müssen eindeutig sein. */
function entries<T extends { id: string }>(list: unknown[], what: string, idName: string, seen: Set<string>, parse: (raw: unknown) => T, where = ''): T[] {
  return list.map((raw, i) => {
    const { id, label } = (raw ?? {}) as Record<string, unknown>;
    try {
      const item = parse(raw);
      if (seen.has(item.id)) throw new LayoutError(`${idName} "${item.id}" kommt doppelt vor`);
      seen.add(item.id);
      return item;
    } catch (err) {
      if (err instanceof LayoutError) throw err;
      const name = typeof label === 'string' && label ? `, „${label.slice(0, 40)}“` : '';
      throw new LayoutError(`${what} #${i + 1}${typeof id === 'string' ? ` ("${id.slice(0, 40)}")` : ''}${where}${name}: ${(err as Error).message}`);
    }
  });
}

function parseButton(raw: unknown): LayoutButton {
  const { id, label, key, hold, icon, guarded, note, action, state } = (raw ?? {}) as Record<string, unknown>;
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
  };
}

export function parseLayout(raw: unknown): Layout {
  const { version, groups } = (raw ?? {}) as Record<string, unknown>;
  if (version !== 1) throw new LayoutError('Layout: version muss 1 sein');
  if (!Array.isArray(groups)) throw new LayoutError('Layout: groups muss eine Liste sein');
  if (groups.length > MAX_GROUPS) throw new LayoutError(`Höchstens ${MAX_GROUPS} Gruppen erlaubt`);
  const buttonIds = new Set<string>();
  const parseGroup = (raw: unknown): LayoutGroup => {
    const { id, label, code, buttons } = (raw ?? {}) as Record<string, unknown>;
    const gid = ident(id);
    if (typeof code !== 'string' || !/^[A-Z0-9]{2,3}$/.test(code)) throw new Error('code muss aus 2 bis 3 Zeichen A-Z und 0-9 bestehen');
    if (!Array.isArray(buttons)) throw new Error('buttons muss eine Liste sein');
    if (buttons.length > MAX_BUTTONS) throw new Error(`Je Gruppe sind höchstens ${MAX_BUTTONS} Buttons erlaubt`);
    return { id: gid, label: text(label, 'label', 40), code, buttons: entries(buttons, 'Button', 'Button-ID', buttonIds, parseButton, ` in Gruppe "${gid}"`) };
  };
  return { version: 1, groups: entries(groups, 'Gruppe', 'Gruppen-ID', new Set(), parseGroup) };
}

/** Gespeicherte Form: `key` statt `combo`, leere Felder weggelassen. */
export function layoutToJson(layout: Layout): unknown {
  const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
  return {
    version: 1,
    groups: layout.groups.map((g) => ({
      ...g,
      buttons: g.buttons.map(({ combo, ...b }) => clean({ ...b, key: combo?.spec })),
    })),
  };
}

export function allButtons(layout: Layout): LayoutButton[] {
  return layout.groups.flatMap((g) => g.buttons);
}
