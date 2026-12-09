import { constants as fsConstants, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isObject } from '../../core/json.js';
import type { ProfileId } from '../../core/types.js';
import { CELL, LAYOUT_VERSION, newBudget, type SearchBudget } from './ui/canvasLayout.js';
import { growMask, type CellMask } from './ui/shapeGeometry.js';
import {
  bodyRect, GROUP_LIMITS, GROUP_STYLES, GROUP_TEXT_MAX, isGroupId, isGroupStyle, MAX_GROUPS, membership, pairConflict, solidConflict, type GroupStyle,
} from './ui/groupGeometry.js';

/**
 * Freie Anordnung der Controls-Seite: jedes Element (Button, Rückmeldung, Telemetrie, Schiff) ist ein Rechteck
 * auf einer Fläche mit quadratischem Raster. Dazu kommen Gestaltungselemente (Überschrift, Trennlinie), die es
 * nur in der Anordnung gibt. Gespeichert wird je Gerät und Profil im Datenordner des Moduls:
 * <dataDir>/layouts/<geräte-id>-<profil>.json. Der Datenordner liegt außerhalb des Programmordners und
 * übersteht deshalb Updates.
 *
 * Die Anordnung ändert nur Lage und Aussehen, nie Tasten oder Aktionen der Buttons (die stehen je Profil in
 * buttons-<profil>.json, siehe buttons.ts). Dazu kommt die Liste der auf diesem Gerät ausgeblendeten Buttons und
 * Panels (hidden). Die Grenzen hier müssen zu src/modules/controls/ui/canvasLayout.js passen.
 *
 * Überlappung: Zwei Elemente dürfen keine Rasterzelle teilen. Ein Element belegt sein ganzes Rechteck, ein Button mit
 * eigener Form (shapes.ts) nur die Zellen seiner Maske (ui/shapeGeometry.js, shapeMask); welche Maske gilt, liefert
 * occupancy je Profil. Ein anderes Element darf so in eine Aussparung der Form.
 *
 * Gruppenrahmen ("#g-...", experimentell): Rahmen mit Titelleiste im Hintergrund. Ein anderes Element liegt ganz in
 * seinem Körper (dann ist es Mitglied) oder ganz außerhalb des Rahmens; Rahmen schneiden sich nicht. Die Regeln und die
 * abgeleitete Mitgliedschaft stehen in ui/groupGeometry.js (dieselbe Datei prüft in der Oberfläche).
 *
 * Raster: Ab Version 2 (0.3.10) ist eine Zelle 12 px groß, bis 0.3.9 (Version 1) waren es 24 px. Dateien der Version 1
 * werden beim nachsichtigen Lesen umgerechnet (migrateV1: alle Lagen und Größen ×2, gleiche Pixel), gespeichert wird
 * nur Version 2. Vor dem ersten Überschreiben einer Datei der Version 1 bleibt eine Kopie <datei>.json.v1 liegen (für
 * die Rückkehr zu einer älteren Version). Grenzen werden in px gedacht (Button mindestens 96 × 72 px usw.).
 */

/** Dateiformat-Version (2: Zellen zu 12 px) und Kantenlänge einer Zelle in px: aus ui/canvasLayout.js wie in der Oberfläche. */
export { LAYOUT_VERSION };
export const CANVAS_CELL: number = CELL;
/** Kantenlänge einer Zelle in Version 1 (bis 0.3.9). */
const V1_CELL = 24;
/** Größte Ausdehnung der Fläche in Zellen (x + w und y + h): 800 Zellen = 9600 px. */
const CANVAS_MAX = 800;
/**
 * Feste Elemente neben den Buttons. Ihre IDs beginnen mit "@"; Buttons behalten ihre ID aus der Config
 * (siehe buttonKey), deshalb kann keine Button-ID mit einem Panel zusammenfallen.
 */
export const PANEL_IDS = { log: '@log', telemetry: '@telemetry', ship: '@ship' } as const;

/**
 * Schlüssel eines Buttons in der Anordnung: seine ID; beginnt sie mit "@" oder "#", wird ein "@" vorangestellt.
 * So bleiben Button-IDs frei wählbar und überschneiden sich nie mit PANEL_IDS oder Gestaltungselementen ("#...").
 * Muss zu buttonKey in ui/canvasLayout.js passen.
 */
export const buttonKey = (id: string): string => (id.startsWith('@') || id.startsWith('#') ? `@${id}` : id);

/** Höchstzahl gespeicherter Anordnungen (Geräte × Profile); schützt den Datenordner vor beliebig vielen Dateien. */
export const MAX_LAYOUT_FILES = 200;
/** Höchstzahl Überschriften und Trennlinien je Anordnung (Gruppenrahmen zählen getrennt, MAX_GROUPS). */
export const MAX_DECOR = 100;
/** Höchstlänge des Texts einer Überschrift (Zeichen). */
export const DECOR_TEXT_MAX = 60;
/** Höchstlänge des Gerätenamens (Zeichen). */
export const NAME_MAX = 40;

export type ElementType = 'button' | 'panel';
export type DecorType = 'heading' | 'line' | 'group';
/**
 * Kleinste und größte Größe je Elementart in Zellen (in px: Button 96 × 72 bis 1920 × 1440, Panel 192 × 144 bis
 * 1920 × 1440, Überschrift 72 × 24 bis 1920 × 96). Trennlinie: zusätzlich genau LINE_THICK Zellen (24 px) dick und
 * mindestens LINE_MIN Zellen (48 px) lang (siehe checkRect). Muss zu LIMITS in ui/canvasLayout.js passen.
 */
const SIZE_LIMITS: Record<ElementType | DecorType, { minW: number; minH: number; maxW: number; maxH: number }> = {
  button: { minW: 8, minH: 6, maxW: 160, maxH: 120 },
  panel: { minW: 16, minH: 12, maxW: 160, maxH: 120 },
  heading: { minW: 6, minH: 2, maxW: 160, maxH: 8 },
  line: { minW: 2, minH: 2, maxW: 160, maxH: 120 },
  group: GROUP_LIMITS,
};
const LINE_THICK = 2;
const LINE_MIN = 4;
/** Abstand beim Neu-Platzieren (24 px, wie GAP in ui/canvasLayout.js). */
const GAP = 2;

/** ID eines Gestaltungselements: "#h-" (Überschrift), "#l-" (Trennlinie) oder "#g-" (Gruppenrahmen) und 8 Zeichen a-z/0-9. */
const DECOR_ID_RE = /^#([hlg])-[a-z0-9]{8}$/;
function decorTypeOf(id: string): DecorType | null {
  const m = DECOR_ID_RE.exec(id);
  return m ? (m[1] === 'h' ? 'heading' : m[1] === 'l' ? 'line' : 'group') : null;
}
const DECOR_NAME: Record<DecorType, string> = { heading: 'Überschrift', line: 'Trennlinie', group: 'Gruppenrahmen' };

export interface CanvasRect { x: number; y: number; w: number; h: number }
/** Gestaltungselement: Überschrift mit text, Trennlinie, Gruppenrahmen mit text (Titel) und style. */
export interface DecorItem extends CanvasRect { text?: string; style?: GroupStyle }
export interface CanvasLayout {
  version: number;
  cell: number;
  /** Name des Geräts (frei wählbar, leer = unbenannt). */
  name: string;
  /** Zeitpunkt der letzten Speicherung (ISO), null ohne Datei. */
  updatedAt: string | null;
  items: Record<string, CanvasRect>;
  decor: Record<string, DecorItem>;
  /**
   * Auf diesem Gerät ausgeblendete Buttons und Panels (Schlüssel wie in items, siehe buttonKey). Haben keine Position.
   * Alle Elemente ausgeblendet und items leer („Alles löschen“) ist eine gültige, leere Arbeitsfläche.
   */
  hidden: string[];
}
/** Eintrag der Geräteliste (nur diese Angaben, keine Positionen). */
export interface CanvasDevice { device: string; name: string; updatedAt: string | null; items: number }

/**
 * Ungültige Anordnung (status 400), gesperrte Änderung (status 403, z. B. Gruppenrahmen bei ausgeschaltetem Schalter)
 * oder veraltete Seite (status 409, code 'veraltet'). code: Kennung für die Oberfläche (optional).
 */
export class CanvasError extends Error {
  status?: number;
  code?: string;
  constructor(message: string, status?: number, code?: string) {
    super(message);
    if (status !== undefined) this.status = status;
    if (code !== undefined) this.code = code;
  }
}
/** Meldung an eine Seite einer älteren Version (Raster 24 px), die eine Anordnung speichern will. */
const STALE_MESSAGE = 'Diese Seite stammt von einer älteren Version und kann die Anordnung nicht mehr speichern. Bitte die Seite neu laden.';
/** Meldung, wenn Gruppenrahmen angelegt oder in Titel/Stil geändert werden, obwohl die experimentelle Funktion aus ist. */
const GROUP_GATE_MESSAGE =
  'Gruppenrahmen sind eine experimentelle Funktion: Neue Rahmen anlegen und Titel oder Stil ändern geht nur mit eingeschaltetem Schalter „Experimentelle Funktionen“ (Einstellungen → Allgemein). Verschieben, Größe ändern und Löschen gehen immer.';

/**
 * Belegung je Element: Maske (Uint8Array w*h, 1 = belegt) für ein Element mit dieser ID und Größe, oder null (ganzes
 * Rechteck). Gestaltungselemente belegen immer ihr Rechteck.
 */
export type Occupancy = (id: string, w: number, h: number) => CellMask | null;
const RECTS: Occupancy = () => null;

/** Geräte-ID: nur eine UUID (wie crypto.randomUUID()), kleingeschrieben. Alles andere wird nie zu einem Pfad. */
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const DEVICE_RE = new RegExp(`^${UUID}$`);
/**
 * Anordnung oder (falls nur die noch da ist) ihre Sicherung. Die Kopie aus Version 1 (.json.v1) passt absichtlich nicht:
 * Sie zählt nicht zu MAX_LAYOUT_FILES und erscheint nicht in der Geräteliste.
 */
const FILE_RE = new RegExp(`^(${UUID})-(live|ptu)\\.json(?:\\.bak)?$`);
function isDeviceId(v: unknown): v is string {
  return typeof v === 'string' && DEVICE_RE.test(v);
}

const ITEM_KEYS = ['x', 'y', 'w', 'h'];
const PUT_KEYS = ['version', 'items', 'cell', 'decor', 'name', 'hidden'];
const FILE_KEYS = [...PUT_KEYS, 'updatedAt'];
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
/** Platziertes Element mit seiner Belegung; group: Gruppenrahmen (Regeln siehe ui/groupGeometry.js). */
interface Placed { id: string; rect: CanvasRect; mask: CellMask | null; group: boolean }
/**
 * Erstes Element in placed, mit dem rect (Belegung mask, Gruppenrahmen wenn group) nicht zusammenpasst. solid:
 * Gruppenrahmen belegen ihr ganzes Rechteck (automatische Platzierung), sonst gelten die Regeln (pairConflict).
 */
const hits = (placed: Placed[], rect: CanvasRect, mask: CellMask | null, group = false, solid = false) => {
  const cand = { rect, mask, group };
  return placed.find((p) => (solid ? solidConflict(p, cand) : pairConflict(p, cand)));
};
/**
 * Nicht in Texten: Steuerzeichen, Zeilenumbrüche, unsichtbare Zeichen (Nullbreite, Wortverbinder, BOM), Zeichen, die
 * wie Leerraum aussehen (Hangul-Füllzeichen U+115F/U+1160/U+3164/U+FFA0, leeres Braille U+2800), Tag-Zeichen und
 * Variantenwähler aus U+E0000-U+E01EF, Zeichen zur Schreibrichtung (auch U+200E/U+200F/U+061C) und einzelne
 * Surrogate. Muss zu ui/canvasLayout.js passen.
 */
export const BAD_CHARS = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u115f\u1160\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\ufff9-\ufffb\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]|\p{Cs}/u;
/** Verbinder (ZWJ) innerhalb eines Emojis wie Familie oder Astronautin: dort erlaubt, sonst unsichtbar und gesperrt. */
const EMOJI_ZWJ = /(\p{Extended_Pictographic}(?:\ufe0f|\p{Emoji_Modifier})?)\u200d(?=\p{Extended_Pictographic})/gu;
/** Enthält der Text gesperrte Zeichen? (ZWJ nur zwischen zwei Emoji erlaubt) */
export const hasBadChars = (v: string) => BAD_CHARS.test(v.replace(EMOJI_ZWJ, '$1'));
/** Mindestens ein sichtbares Zeichen (Buchstabe, Ziffer, Satz- oder Sonderzeichen). */
const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u;
/** Mehr als drei Akzente hintereinander auf einem Zeichen: Text würde über seine Zeile hinaus wachsen. */
const MARK_PILE = /\p{M}{4,}/u;

/**
 * Prüft einen kurzen Text (Überschrift, Gerätename): String, ohne Steuerzeichen, getrimmt höchstens max Zeichen.
 * Gibt den getrimmten Text oder eine Fehlermeldung ({ error }) zurück.
 */
export function checkText(v: unknown, max: number, { allowEmpty = false } = {}): string | { error: string } {
  if (typeof v !== 'string') return { error: 'muss Text sein' };
  if (hasBadChars(v)) return { error: 'darf keine Steuerzeichen, unsichtbaren Zeichen oder Zeilenumbrüche enthalten' };
  const t = v.trim();
  if (!t && !allowEmpty) return { error: 'darf nicht leer sein' };
  if (t && !VISIBLE.test(t)) return { error: 'braucht mindestens ein sichtbares Zeichen' };
  if (MARK_PILE.test(t)) return { error: 'hat zu viele Akzente auf einem Zeichen' };
  if ([...t].length > max) return { error: `höchstens ${max} Zeichen` };
  return t;
}

/** Prüft einen Eintrag; gibt die Fehlermeldung zurück oder null. keys: erlaubte Felder. */
function checkRect(v: unknown, type: ElementType | DecorType, keys = ITEM_KEYS): string | null {
  if (!isObject(v)) return 'Position muss ein Objekt sein';
  const extra = Object.keys(v).filter((k) => !keys.includes(k));
  if (extra.length) return `unbekannte Felder ${extra.slice(0, 5).join(', ')}`;
  const { x, y, w, h } = v;
  if (!isInt(x) || !isInt(y) || !isInt(w) || !isInt(h)) return `x, y, w und h müssen ganze Zahlen sein (Raster ${CANVAS_CELL} px)`;
  const lim = SIZE_LIMITS[type];
  const px = (a: number, b: number) => `${a}×${b} Zellen (${a * CANVAS_CELL}×${b * CANVAS_CELL} px)`;
  const what = type === 'button' ? 'Button' : type === 'panel' ? 'Panel' : DECOR_NAME[type];
  if (type === 'line') {
    if (Math.min(w, h) !== LINE_THICK || Math.max(w, h) < LINE_MIN || w > lim.maxW || h > lim.maxH) {
      if (w > lim.maxW || h > lim.maxH) return `${what} darf höchstens ${px(lim.maxW, lim.maxH)} groß sein`;
      return `Trennlinie muss ${LINE_THICK} Zellen (${LINE_THICK * CANVAS_CELL} px) dick und mindestens ${LINE_MIN} Zellen (${LINE_MIN * CANVAS_CELL} px) lang sein`;
    }
  } else {
    if (w < lim.minW || h < lim.minH) return `${what} muss mindestens ${px(lim.minW, lim.minH)} groß sein`;
    if (w > lim.maxW || h > lim.maxH) return `${what} darf höchstens ${px(lim.maxW, lim.maxH)} groß sein`;
  }
  if (x < 0 || y < 0) return 'liegt links oder oberhalb der Fläche';
  if (x + w > CANVAS_MAX || y + h > CANVAS_MAX) return `ragt über die Fläche hinaus (liegt außerhalb der Fläche: höchstens ${CANVAS_MAX} Zellen = ${CANVAS_MAX * CANVAS_CELL} px)`;
  return null;
}

/**
 * Anordnung der Version 1 (Zellen zu 24 px, bis 0.3.9) in Version 2 (12 px) umrechnen: x, y, w und h aller Einträge
 * in items und decor ×2 (gleiche Pixel), version 2, cell 12. Alles andere (Name, Texte, Stile, Reihenfolge, hidden,
 * updatedAt) bleibt. Rein: raw wird nicht verändert. Einträge, die keine Objekte sind oder keine Zahlen haben, bleiben
 * unverändert (die Prüfung danach lässt sie weg). Nur für das nachsichtige Lesen gespeicherter Dateien.
 */
export function migrateV1(raw: Record<string, unknown>): Record<string, unknown> {
  const f = V1_CELL / CANVAS_CELL;
  const scale = (v: unknown) => {
    if (!isObject(v)) return v;
    const out: Record<string, unknown> = { ...v };
    for (const k of ITEM_KEYS) if (typeof out[k] === 'number') out[k] = (out[k] as number) * f;
    return out;
  };
  const map = (o: unknown) => {
    if (!isObject(o)) return o;
    const out: Record<string, unknown> = Object.create(null);
    for (const [k, v] of Object.entries(o)) out[k] = scale(v);
    return out;
  };
  const out: Record<string, unknown> = { ...raw, version: LAYOUT_VERSION, cell: CANVAS_CELL };
  if ('items' in raw) out.items = map(raw.items);
  if ('decor' in raw) out.decor = map(raw.decor);
  return out;
}
/** Ist raw eine Anordnung der Version 1 (version 1, cell 24 oder ohne cell)? */
const isV1 = (raw: Record<string, unknown>) => raw.version === 1 && (raw.cell === undefined || raw.cell === V1_CELL);

/**
 * Prüft eine Anordnung. known: erlaubte Element-IDs mit ihrer Art; occ: Belegung der Elemente (Masken).
 * lenient (beim Laden der Datei): unbekannte, ungültige oder überlappende Einträge still weglassen (in Dateireihenfolge
 * bleibt das erste; die Oberfläche gibt den weggelassenen einen freien Platz).
 * Sonst (beim Speichern) führt jeder Fehler zu CanvasError.
 */
function parseCanvas(input: unknown, known: ReadonlyMap<string, ElementType>, { lenient = false, occ = RECTS }: { lenient?: boolean; occ?: Occupancy } = {}): CanvasLayout {
  if (!isObject(input)) throw new CanvasError('Anordnung muss ein Objekt sein');
  let raw: Record<string, unknown> = input;
  if (lenient) {
    // Datei aus 0.3.9 oder älter: einmalig beim Lesen umrechnen (geschrieben wird erst beim nächsten Speichern)
    if (isV1(raw)) raw = migrateV1(raw);
    if (raw.version !== LAYOUT_VERSION) throw new CanvasError(`Anordnung hat unbekannte Version ${String(raw.version).slice(0, 16)}`);
  } else {
    // Seite einer älteren Version (rechnet in 24-px-Zellen): klar ablehnen, sie soll neu laden
    if (raw.version === 1 || raw.cell === V1_CELL) throw new CanvasError(STALE_MESSAGE, 409, 'veraltet');
    if (raw.version !== LAYOUT_VERSION) throw new CanvasError(`version muss ${LAYOUT_VERSION} sein`);
  }
  const extra = Object.keys(raw).filter((k) => !(lenient ? FILE_KEYS : PUT_KEYS).includes(k));
  if (extra.length) throw new CanvasError(`Unbekannte Felder: ${extra.slice(0, 5).join(', ')}`);
  if (raw.cell !== undefined && raw.cell !== CANVAS_CELL) throw new CanvasError(`cell muss ${CANVAS_CELL} sein`);
  if (!isObject(raw.items)) throw new CanvasError('items muss ein Objekt sein');
  if (raw.decor !== undefined && !isObject(raw.decor)) throw new CanvasError('decor muss ein Objekt sein');
  if (raw.hidden !== undefined && !Array.isArray(raw.hidden) && !lenient) throw new CanvasError('hidden muss eine Liste sein');

  let name = '';
  if (raw.name !== undefined) {
    const t = checkText(raw.name, NAME_MAX, { allowEmpty: true });
    if (typeof t === 'string') name = t;
    else if (!lenient) throw new CanvasError(`Gerätename ${t.error}`);
  }
  const updatedAt = lenient && typeof raw.updatedAt === 'string' && !Number.isNaN(Date.parse(raw.updatedAt)) ? raw.updatedAt : null;

  const entries = Object.entries(raw.items);
  if (!lenient && entries.length > known.size) throw new CanvasError('Mehr Einträge als Elemente');
  const decorEntries = Object.entries(raw.decor ?? {});
  if (!lenient) {
    if (decorEntries.length > MAX_DECOR + MAX_GROUPS) throw new CanvasError(`Höchstens ${MAX_DECOR} Überschriften und Trennlinien und ${MAX_GROUPS} Gruppenrahmen`);
    const groupCount = decorEntries.filter(([id]) => decorTypeOf(id) === 'group').length;
    if (decorEntries.length - groupCount > MAX_DECOR) throw new CanvasError(`Höchstens ${MAX_DECOR} Überschriften und Trennlinien`);
    if (groupCount > MAX_GROUPS) throw new CanvasError(`Höchstens ${MAX_GROUPS} Gruppenrahmen`);
  }

  // Ausgeblendete Buttons und Panels („Alles löschen“): nur bekannte Elemente, jedes einmal; beim Laden fällt
  // Unbekanntes still weg (z. B. ein Telemetrie-Panel, wenn die Telemetrie aus ist)
  const hidden: string[] = [];
  const hiddenRaw: unknown[] = Array.isArray(raw.hidden) ? raw.hidden : [];
  if (!lenient && hiddenRaw.length > known.size) throw new CanvasError('Mehr ausgeblendete Elemente als Elemente');
  for (const id of hiddenRaw) {
    const ok = typeof id === 'string' && known.has(id) && !hidden.includes(id);
    if (ok) hidden.push(id);
    else if (!lenient) {
      if (typeof id !== 'string') throw new CanvasError('hidden darf nur IDs von Buttons und Panels enthalten');
      if (hidden.includes(id)) throw new CanvasError(`Element "${id.slice(0, 64)}" ist doppelt ausgeblendet`);
      throw new CanvasError(`Unbekanntes Element "${id.slice(0, 64)}" in hidden`);
    }
  }

  const items: Record<string, CanvasRect> = Object.create(null);
  const decor: Record<string, DecorItem> = Object.create(null);
  const placed: Placed[] = [];
  const fail = (where: string, problem: string) => {
    if (!lenient) throw new CanvasError(`${where}: ${problem}`);
  };
  for (const [id, v] of entries) {
    const type = known.get(id);
    if (!type) {
      if (lenient) continue;
      throw new CanvasError(`Unbekanntes Element "${id.slice(0, 64)}"`);
    }
    const where = `Element "${id}"`;
    if (hidden.includes(id)) {
      fail(where, 'ist auf diesem Gerät ausgeblendet und hat deshalb keine Position');
      continue;
    }
    const problem = checkRect(v, type);
    if (problem) {
      fail(where, problem);
      continue;
    }
    const { x, y, w, h } = v as unknown as CanvasRect;
    const rect = { x, y, w, h };
    const mask = occ(id, w, h);
    const other = hits(placed, rect, mask);
    if (other) {
      fail(where, `überlappt "${other.id.slice(0, 64)}"`);
      continue;
    }
    placed.push({ id, rect, mask, group: false });
    items[id] = rect;
  }
  // Erst Überschriften und Trennlinien, Gruppenrahmen zuletzt: Ein ungültiger Rahmen fällt beim Laden weg, sein Inhalt
  // ist dann schon platziert und bleibt (ein Element verliert seinen Platz nie wegen eines Rahmens)
  const counts = { deco: 0, group: 0 };
  for (const pass of ['deco', 'group'] as const) {
    for (const [id, v] of decorEntries) {
      const type = decorTypeOf(id);
      if (!type) {
        if (lenient) continue;
        throw new CanvasError(`Ungültige ID "${id.slice(0, 64)}" für Überschrift, Trennlinie oder Gruppenrahmen`);
      }
      const isGroup = type === 'group';
      if (isGroup !== (pass === 'group')) continue;
      // Höchstzahl: nur beim Laden möglich, beim Speichern oben abgelehnt
      if (isGroup ? counts.group >= MAX_GROUPS : counts.deco >= MAX_DECOR) continue;
      const where = `${DECOR_NAME[type]} "${id}"`;
      const keys = type === 'line' ? ITEM_KEYS : isGroup ? [...ITEM_KEYS, 'text', 'style'] : [...ITEM_KEYS, 'text'];
      const problem = checkRect(v, type, keys);
      if (problem) {
        fail(where, problem);
        continue;
      }
      const { x, y, w, h, text, style } = v as unknown as DecorItem;
      const item: DecorItem = { x, y, w, h };
      if (type !== 'line') {
        const t = checkText(text, isGroup ? GROUP_TEXT_MAX : DECOR_TEXT_MAX);
        if (typeof t !== 'string') {
          fail(where, `${isGroup ? 'Titel' : 'Text'} ${t.error}`);
          continue;
        }
        item.text = t;
      }
      if (isGroup) {
        if (!isGroupStyle(style)) {
          fail(where, `Stil muss ${GROUP_STYLES.join(', ').replace(/, (?=[^,]*$)/, ' oder ')} sein`);
          continue;
        }
        item.style = style;
      }
      const rect = { x, y, w, h };
      const other = hits(placed, rect, null, isGroup);
      if (other) {
        if (!isGroup) fail(where, `überlappt "${other.id.slice(0, 64)}"`);
        else fail(where, other.group ? `überlappt Gruppenrahmen "${other.id}"` : `"${other.id.slice(0, 64)}" ragt in den Rahmen (ein Element liegt ganz im Rahmen unter der Titelleiste oder ganz außerhalb)`);
        continue;
      }
      placed.push({ id, rect, mask: null, group: isGroup });
      decor[id] = item;
      counts[pass]++;
    }
  }
  return { version: LAYOUT_VERSION, cell: CANVAS_CELL, name, updatedAt, items: { ...items }, decor: { ...decor }, hidden };
}

/** Elemente einer Anordnung in Lesereihenfolge (oben nach unten, links nach rechts, dann ID). */
function readingOrder(entries: Placed[]): Placed[] {
  return entries.slice().sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Alle Elemente einer Anordnung mit Belegung nach occ (Buttons und Panels), Gestaltungselemente als Rechteck. */
function placedOf(layout: CanvasLayout, occ: Occupancy): Placed[] {
  return [
    ...Object.entries(layout.items).map(([id, r]) => ({ id, rect: { x: r.x, y: r.y, w: r.w, h: r.h }, mask: occ(id, r.w, r.h), group: false })),
    ...Object.entries(layout.decor).map(([id, r]) => ({ id, rect: { x: r.x, y: r.y, w: r.w, h: r.h }, mask: null, group: isGroupId(id) })),
  ];
}

/** Paare von Elementen, die nach occ nicht zusammenpassen (gemeinsame Zelle, Element ragt in einen Rahmen; leer: Anordnung passt). */
export function layoutConflicts(layout: CanvasLayout, occ: Occupancy): [string, string][] {
  const all = placedOf(layout, occ);
  const pairs: [string, string][] = [];
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      if (pairConflict(all[i], all[j])) pairs.push([all[i].id, all[j].id]);
    }
  }
  return pairs;
}

/**
 * Suchbereich von findSpot: Spalten x0 bis cols - w, Zeilen y0 bzw. fromY bis maxY - h; solid siehe hits; budget:
 * gemeinsames Prüfbudget des Vorgangs (siehe findFree in ui/canvasLayout.js).
 */
interface SpotArea { x0?: number; y0?: number; maxY?: number; solid?: boolean; budget?: SearchBudget }
const ceilTo = (v: number, step: number) => Math.ceil(v / step) * step;

/**
 * Erster freier Platz (zeilenweise ab fromY, Spalten 0 bis cols - w) für ein Element mit dieser Belegung, mit gap Zellen
 * Abstand zu allem in placed (das vergrößerte Rechteck wird mit denselben Regeln geprüft). area: kleinerer Suchbereich
 * (z. B. der Körper eines Gruppenrahmens), Solid-Modus und Prüfbudget. null, wenn nichts frei ist oder das Budget
 * aufgebraucht. Suchraster wie findFree in ui/canvasLayout.js: erst gerade x/y (24-px-Raster), dann jede Zelle; Zeilen
 * höchstens bis unter das unterste Element (plus Abstand), ab dort ist jede Lage frei.
 */
function findSpot(placed: Placed[], rect: CanvasRect, mask: CellMask | null, cols: number, fromY: number, gap: number, area: SpotArea = {}): CanvasRect | null {
  const { w, h } = rect;
  const grown = growMask(mask, w, h, gap);
  const { x0 = 0, y0 = 0, maxY = CANVAS_MAX, solid = false, budget = newBudget() } = area;
  const lastX = Math.min(cols, CANVAS_MAX) - w;
  const lastRow = Math.min(maxY, CANVAS_MAX) - h;
  const start = Math.max(y0, fromY);
  let below = 0;
  for (const p of placed) below = Math.max(below, p.rect.y + p.rect.h + gap);
  for (const step of [2, 1]) {
    const lastY = Math.min(lastRow, Math.max(ceilTo(start, step), ceilTo(below, step)));
    for (let y = ceilTo(start, step); y <= lastY; y += step) {
      for (let x = ceilTo(x0, step); x <= lastX; x += step) {
        if (step === 1 && x % 2 === 0 && y % 2 === 0) continue; // schon im ersten Durchgang geprüft
        if (budget.left <= 0) return null;
        budget.left--;
        if (!hits(placed, { x: x - gap, y: y - gap, w: w + 2 * gap, h: h + 2 * gap }, grown, false, solid)) return { x, y, w, h };
      }
    }
  }
  return null;
}

/** Element samt Belegung um dx/dy versetzt. */
const shifted = (e: Placed, dx: number, dy: number): Placed => ({ ...e, rect: { ...e.rect, x: e.rect.x + dx, y: e.rect.y + dy } });

/**
 * Überlappungen nach occ auflösen, immer gleich (deterministisch), in zwei Stufen:
 * 1. Je Gruppenrahmen dessen Mitglieder unter sich: Erst bleiben die Elemente aus fixed (z. B. der Button mit der neuen
 *    Form), dann die anderen in Lesereihenfolge an ihrem Platz, solange dort frei ist. Was nicht frei ist, bekommt den
 *    ersten freien Platz im Körper des Rahmens (GAP Abstand ab seiner Zeile, sonst ab oben, sonst ohne Abstand);
 *    gibt es dort keinen, wandert es auf die oberste Ebene.
 * 2. Oberste Ebene (Rahmen samt Inhalt als Block, freie Elemente, Wanderer) genauso, Rahmen belegen dabei ihr ganzes
 *    Rechteck: Was nicht frei ist, bekommt in Lesereihenfolge den ersten freien Platz ab seiner Zeile (GAP Abstand,
 *    innerhalb der bisher genutzten Breite), sonst ab oben, sonst ohne Abstand irgendwo auf der Fläche. Ein Rahmen
 *    nimmt dabei seinen Inhalt mit.
 * Größen bleiben. Ohne Gruppenrahmen gibt es nur Stufe 2. Alle Suchen teilen sich ein Prüfbudget (budget, Standard
 * SEARCH_BUDGET): Auf einer übervollen Fläche ist das Ergebnis dann „kein Platz“, statt den Server zu blockieren. Gibt
 * die neue Anordnung, die verschobenen IDs und die IDs ohne freien Platz zurück. Ist unplaced nicht leer, bleiben diese Elemente an ihrem alten Platz und die
 * Anordnung passt weiter nicht: dann darf sie nicht gespeichert werden.
 */
export function relocateLayout(layout: CanvasLayout, occ: Occupancy, fixed: ReadonlySet<string> = new Set(), budget: SearchBudget = newBudget()): { layout: CanvasLayout; moved: string[]; unplaced: string[] } {
  const all = readingOrder(placedOf(layout, occ));
  const fixedFirst = (list: Placed[]) => [...list.filter((e) => fixed.has(e.id)), ...list.filter((e) => !fixed.has(e.id))];
  const cols = Math.max(1, ...all.map((e) => e.rect.x + e.rect.w));
  const { members, owner } = membership(new Map(all.map((e) => [e.id, e.rect])));
  const byId = new Map(all.map((e) => [e.id, e]));
  const moved: string[] = [];
  const unplaced: Placed[] = [];
  /** Endgültige Lage der Mitglieder je Rahmen (relativ zur alten Lage des Rahmens). */
  const inner = new Map<string, Placed[]>();
  const wanderers: Placed[] = [];
  // Stufe 1: Mitglieder je Rahmen
  for (const [gid, ids] of members) {
    const g = byId.get(gid)!;
    const body = bodyRect(g.rect);
    const kept: Placed[] = [];
    const moving: Placed[] = [];
    for (const e of fixedFirst(readingOrder(ids.map((id) => byId.get(id)!)))) (hits(kept, e.rect, e.mask) ? moving : kept).push(e);
    for (const e of moving) {
      // Der Rahmen selbst gehört zur Prüfung: Abstand heißt auch Abstand zum Rahmenrand
      const around = [g, ...kept];
      const area = { x0: body.x, y0: body.y, maxY: body.y + body.h, budget };
      const right = body.x + body.w;
      const spot = findSpot(around, e.rect, e.mask, right, e.rect.y, GAP, area) ?? findSpot(around, e.rect, e.mask, right, body.y, GAP, area) ?? findSpot(around, e.rect, e.mask, right, body.y, 0, area);
      if (!spot) {
        wanderers.push(e);
        continue;
      }
      kept.push({ ...e, rect: spot });
      moved.push(e.id);
    }
    inner.set(gid, kept);
  }
  // Stufe 2: oberste Ebene, Rahmen als Block (belegen ihr Rechteck)
  const top = all.filter((e) => !owner.has(e.id));
  const kept: Placed[] = [];
  const moving: Placed[] = [];
  for (const e of fixedFirst(top)) (hits(kept, e.rect, e.mask, e.group, true) ? moving : kept).push(e);
  const done: Placed[] = [];
  for (const e of [...moving, ...wanderers]) {
    const c = Math.max(cols, e.rect.w);
    const top = { solid: true, budget };
    const spot = findSpot(kept, e.rect, e.mask, c, e.rect.y, GAP, top)
      ?? findSpot(kept, e.rect, e.mask, c, 0, GAP, top)
      ?? findSpot(kept, e.rect, e.mask, CANVAS_MAX, 0, 0, top);
    // 800 × 800 Zellen: nur bei extrem dichten, ineinander verschachtelten Anordnungen (oder Prüfbudget aufgebraucht)
    if (!spot) {
      unplaced.push(e, ...(inner.get(e.id) ?? []));
      inner.delete(e.id);
      continue;
    }
    kept.push({ ...e, rect: spot });
    if (!moved.includes(e.id)) moved.push(e.id);
    const dx = spot.x - e.rect.x;
    const dy = spot.y - e.rect.y;
    const content = inner.get(e.id);
    if (content && (dx || dy)) {
      inner.set(e.id, content.map((m) => shifted(m, dx, dy)));
      for (const m of content) if (!moved.includes(m.id)) moved.push(m.id);
    }
  }
  for (const list of inner.values()) done.push(...list);
  const rectOf = new Map([...unplaced, ...done, ...kept].map((e) => [e.id, e.rect]));
  const items: Record<string, CanvasRect> = {};
  for (const id of Object.keys(layout.items)) items[id] = { ...rectOf.get(id)! };
  const decor: Record<string, DecorItem> = {};
  for (const [id, d] of Object.entries(layout.decor)) decor[id] = { ...d, ...rectOf.get(id)! };
  return { layout: { ...layout, items, decor, hidden: layout.hidden.slice() }, moved, unplaced: unplaced.map((e) => e.id) };
}

/** Anordnung eines Geräts, die zu einer geplanten Änderung der Belegung nicht mehr passt. */
export interface LayoutConflict {
  profile: ProfileId;
  device: string;
  /** Gerätename (leer = unbenannt). */
  name: string;
  /** Elemente, die sich nach der Änderung eine Zelle teilen würden. */
  pairs: [string, string][];
  /** Elemente, die „Betroffene Elemente neu platzieren“ verschieben würde. */
  moved: string[];
  /** Elemente, für die es keinen freien Platz gibt (nicht leer: Neu-Platzieren geht nicht, apply() wirft). */
  unplaced: string[];
}
/** Geplante Änderung der Belegung (siehe planChange). */
export interface OccupancyPlan {
  conflicts: LayoutConflict[];
  /**
   * Verschiebt die betroffenen Elemente (geprüft gegen die neue Belegung) und speichert. Gibt die Geräte zurück.
   * Wirft CanvasError, wenn ein Konflikt Elemente ohne freien Platz hat (dann wird nichts gespeichert).
   */
  apply(): string[];
}

export interface CanvasStore {
  /** Gespeicherte Anordnung des Geräts im laufenden Profil (leer, wenn keine). Wirft CanvasError bei ungültiger ID. */
  get(device: unknown): CanvasLayout;
  /**
   * Prüft und speichert. Wirft CanvasError bei ungültiger Geräte-ID oder ungültigen Daten (status 400). groupEdits false
   * (experimentelle Funktion aus): Gruppenrahmen dürfen nicht neu sein und Titel und Stil nicht ändern, sonst
   * CanvasError mit status 403; Verschieben, Größe ändern und Löschen gehen immer.
   */
  put(device: unknown, raw: unknown, opts?: { groupEdits?: boolean }): CanvasLayout;
  /** Löscht die Anordnung des Geräts im laufenden Profil (mit Sicherung). false, wenn es keine gab. */
  remove(device: unknown): boolean;
  /** Gespeicherte Anordnungen im laufenden Profil, neueste zuerst (nur Name, Zeit, Anzahl). */
  devices(): CanvasDevice[];
  /**
   * Prüft alle gespeicherten Anordnungen eines Profils gegen eine neue Belegung (z. B. neue Form eines Buttons).
   * fixed: Elemente, die beim Neu-Platzieren bleiben, wo sie sind. budget: Prüfbudget für alle Anordnungen zusammen
   * (ohne: ein neues mit SEARCH_BUDGET); ist es aufgebraucht, gelten die Elemente der übrigen Konflikte als ohne Platz.
   * Ändert nichts, bis apply() aufgerufen wird.
   */
  planChange(profile: ProfileId, occ: Occupancy, fixed: ReadonlySet<string>, budget?: SearchBudget): OccupancyPlan;
}

const empty = (): CanvasLayout => ({ version: LAYOUT_VERSION, cell: CANVAS_CELL, name: '', updatedAt: null, items: {}, decor: {}, hidden: [] });

export function createCanvasStore(opts: {
  dataDir: string;
  profile: () => ProfileId;
  /** Erlaubte Element-IDs je Profil mit ihrer Art; als Funktion, wenn sie sich ändern (Buttons anlegen und löschen). */
  known: ReadonlyMap<string, ElementType> | ((profile: ProfileId) => ReadonlyMap<string, ElementType>);
  /** Belegung je Profil (Masken der Buttons mit eigener Form). Ohne: jedes Element belegt sein Rechteck. */
  occupancy?: (profile: ProfileId) => Occupancy;
  warn: (msg: string) => void;
  /** Uhr für updatedAt (Tests). */
  now?: () => Date;
}): CanvasStore {
  const dir = join(opts.dataDir, 'layouts');
  const profileId = (): ProfileId => (opts.profile() === 'ptu' ? 'ptu' : 'live');
  const now = opts.now ?? (() => new Date());
  const known = (p: ProfileId) => (typeof opts.known === 'function' ? opts.known(p) : opts.known);
  const occupancy = (p: ProfileId) => opts.occupancy?.(p) ?? RECTS;

  /** Pfad nur aus geprüfter UUID und fester Profil-ID, nie aus anderen Eingaben des Clients. */
  function fileOf(device: unknown, p = profileId()): string {
    if (!isDeviceId(device)) throw new CanvasError('Ungültige Geräte-ID');
    return join(dir, `${device}-${p}.json`);
  }

  function read(file: string, p: ProfileId): CanvasLayout {
    return parseCanvas(JSON.parse(readFileSync(file, 'utf8')), known(p), { lenient: true, occ: occupancy(p) });
  }

  /** Datei, sonst ihre Sicherung, sonst leer. warn: Meldungen zu unlesbaren Dateien (die Geräteliste meldet nichts). */
  function load(file: string, p: ProfileId, warn = opts.warn): CanvasLayout {
    const bak = `${file}.bak`;
    if (!existsSync(file) && !existsSync(bak)) return empty();
    if (existsSync(file)) {
      try {
        return read(file, p);
      } catch (err) {
        warn(`${file} ist nicht nutzbar (${(err as Error).message}), versuche die Sicherung.`);
      }
    }
    if (existsSync(bak)) {
      try {
        return read(bak, p);
      } catch (err) {
        warn(`${bak} ist nicht nutzbar (${(err as Error).message}).`);
      }
    }
    warn('Keine nutzbare Anordnung für dieses Gerät, Elemente werden automatisch angeordnet.');
    return empty();
  }

  /** Version der Datei laut JSON (undefined: fehlt; null: nicht lesbar oder kein Objekt). */
  function versionOf(file: string): unknown {
    try {
      const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
      return isObject(raw) ? raw.version : null;
    } catch {
      return null;
    }
  }

  /**
   * Vor dem ersten Überschreiben einer Anordnung der Version 1 (oder ohne version) bleibt eine Kopie <datei>.json.v1
   * liegen: Mit einer älteren Version (bis 0.3.9) lässt sie sich zurückholen. Ist die Datei selbst nicht lesbar, aber
   * ihre Sicherung (.bak) Version 1, wird die Sicherung kopiert. Nie überschrieben (eine vorhandene .v1 bleibt). Ein
   * Fehler beim Kopieren hält das Speichern nicht auf.
   */
  function keepV1(file: string): void {
    const v1 = `${file}.v1`;
    if (existsSync(v1)) return;
    const isOld = (v: unknown) => v === 1 || v === undefined;
    let source: string | null = null;
    if (existsSync(file)) {
      const v = versionOf(file);
      if (v === null) source = existsSync(`${file}.bak`) && isOld(versionOf(`${file}.bak`)) ? `${file}.bak` : null;
      else if (isOld(v)) source = file;
    } else if (existsSync(`${file}.bak`) && isOld(versionOf(`${file}.bak`))) source = `${file}.bak`;
    if (!source) return;
    try {
      copyFileSync(source, v1, fsConstants.COPYFILE_EXCL);
    } catch (err) {
      opts.warn(`Kopie der alten Anordnung (${v1}) nicht angelegt: ${(err as Error).message}`);
    }
  }

  /** Atomar schreiben; den vorherigen Stand als Sicherung behalten, aber nur wenn er lesbar ist. */
  function write(file: string, p: ProfileId, layout: CanvasLayout): void {
    mkdirSync(dir, { recursive: true });
    keepV1(file);
    // Eine kaputte Datei würde die gute Sicherung ersetzen
    if (existsSync(file)) {
      let usable = false;
      try {
        read(file, p);
        usable = true;
      } catch { /* kaputt: Sicherung bleibt wie sie ist */ }
      if (usable) {
        copyFileSync(file, `${file}.bak.tmp`);
        renameSync(`${file}.bak.tmp`, `${file}.bak`);
      }
    }
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(layout, null, 2));
    renameSync(tmp, file);
  }

  /** Geräte mit gespeicherter Anordnung (oder nur Sicherung) in einem Profil, nach Kennung sortiert. */
  function deviceIds(p: ProfileId): string[] {
    if (!existsSync(dir)) return [];
    const seen = new Set<string>();
    for (const n of readdirSync(dir)) {
      const m = FILE_RE.exec(n);
      if (m && m[2] === p) seen.add(m[1]);
    }
    return [...seen].sort();
  }

  return {
    get(device) {
      const p = profileId();
      return load(fileOf(device, p), p);
    },
    put(device, raw, { groupEdits = true } = {}) {
      const p = profileId();
      const file = fileOf(device, p);
      const layout = { ...parseCanvas(raw, known(p), { occ: occupancy(p) }), updatedAt: now().toISOString() };
      // Erst gültig (400), dann erlaubt (403): Mit ausgeschaltetem Schalter nur Rahmen, die gespeichert schon so da sind
      if (!groupEdits) {
        const before = load(file, p, () => {});
        for (const [id, d] of Object.entries(layout.decor)) {
          if (!isGroupId(id)) continue;
          const b = before.decor[id];
          if (!b || b.text !== d.text || b.style !== d.style) throw new CanvasError(GROUP_GATE_MESSAGE, 403);
        }
      }
      mkdirSync(dir, { recursive: true });
      if (!existsSync(file) && readdirSync(dir).filter((n) => n.endsWith('.json')).length >= MAX_LAYOUT_FILES) {
        throw new CanvasError(`Zu viele gespeicherte Anordnungen (höchstens ${MAX_LAYOUT_FILES}); unter „Von Gerät übernehmen …“ alte Geräte löschen`);
      }
      write(file, p, layout);
      return layout;
    },
    remove(device) {
      const file = fileOf(device);
      const existed = existsSync(file) || existsSync(`${file}.bak`);
      for (const f of [file, `${file}.bak`, `${file}.tmp`, `${file}.bak.tmp`, `${file}.v1`]) rmSync(f, { force: true });
      return existed;
    },
    devices() {
      const p = profileId();
      const list: CanvasDevice[] = deviceIds(p).map((device) => {
        // Still lesen: Die Liste wird bei jedem Öffnen des Dialogs geholt, Warnungen gibt es beim Laden des Geräts selbst
        const layout = load(join(dir, `${device}-${p}.json`), p, () => {});
        return { device, name: layout.name, updatedAt: layout.updatedAt, items: Object.keys(layout.items).length + Object.keys(layout.decor).length };
      });
      // Neueste zuerst, Geräte ohne Zeitpunkt (ältere Dateien) am Ende
      return list.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '') || a.device.localeCompare(b.device));
    },
    planChange(profile, occ, fixed, budget = newBudget()) {
      const p: ProfileId = profile === 'ptu' ? 'ptu' : 'live';
      const changes: { device: string; layout: CanvasLayout }[] = [];
      const conflicts: LayoutConflict[] = [];
      for (const device of deviceIds(p)) {
        // So, wie die Anordnung heute gilt (nachsichtig gelesen, still), dann gegen die neue Belegung prüfen
        const current = load(join(dir, `${device}-${p}.json`), p, () => {});
        const pairs = layoutConflicts(current, occ);
        if (!pairs.length) continue;
        // Ein Budget für alle Anordnungen: Viele volle Anordnungen blockieren den Server sonst ein Vielfaches
        const { layout, moved, unplaced } = relocateLayout(current, occ, fixed, budget);
        conflicts.push({ profile: p, device, name: current.name, pairs, moved, unplaced });
        changes.push({ device, layout });
      }
      return {
        conflicts,
        apply() {
          // Erst alle prüfen (streng, gegen die neue Belegung), dann schreiben
          if (conflicts.some((c) => c.unplaced.length)) throw new CanvasError('Kein freier Platz zum Neu-Platzieren');
          const checked = changes.map(({ device, layout }) => {
            const { version, name, items, decor, hidden } = layout;
            return { device, layout: { ...parseCanvas({ version, name, items, decor, hidden }, known(p), { occ }), updatedAt: now().toISOString() } };
          });
          for (const { device, layout } of checked) write(join(dir, `${device}-${p}.json`), p, layout);
          return checked.map((c) => c.device);
        },
      };
    },
  };
}
