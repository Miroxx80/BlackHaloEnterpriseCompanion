import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isObject } from '../../core/json.js';
import type { ProfileId } from '../../core/types.js';

/**
 * Freie Anordnung der Controls-Seite: jedes Element (Button, Rückmeldung, Telemetrie, Schiff) ist ein Rechteck
 * auf einer Fläche mit quadratischem Raster. Dazu kommen Gestaltungselemente (Überschrift, Trennlinie), die es
 * nur in der Anordnung gibt. Gespeichert wird je Gerät und Profil im Datenordner des Moduls:
 * <dataDir>/layouts/<geräte-id>-<profil>.json. Der Datenordner liegt außerhalb des Programmordners und
 * übersteht deshalb Updates.
 *
 * Die Anordnung ändert nur Lage und Aussehen, nie Tasten oder Aktionen der Buttons (die stehen je Profil in
 * buttons-<profil>.json, siehe buttons.ts). Dazu kommt die Liste der auf diesem Gerät ausgeblendeten Buttons
 * (hidden). Die Grenzen hier müssen zu src/modules/controls/ui/canvasLayout.js passen.
 */

/** Dateiformat-Version. */
const LAYOUT_VERSION = 1;
/** Kantenlänge einer Rasterzelle in Pixeln (nur Information für die Oberfläche). */
const CANVAS_CELL = 24;
/** Größte Ausdehnung der Fläche in Zellen (x + w und y + h). */
const CANVAS_MAX = 400;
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
/** Höchstzahl Gestaltungselemente (Überschriften und Trennlinien) je Anordnung. */
export const MAX_DECOR = 100;
/** Höchstlänge des Texts einer Überschrift (Zeichen). */
export const DECOR_TEXT_MAX = 60;
/** Höchstlänge des Gerätenamens (Zeichen). */
export const NAME_MAX = 40;

export type ElementType = 'button' | 'panel';
export type DecorType = 'heading' | 'line';
/** Kleinste und größte Größe je Elementart in Zellen. Trennlinie: zusätzlich genau 1 Zelle dick (siehe checkRect). */
const SIZE_LIMITS: Record<ElementType | DecorType, { minW: number; minH: number; maxW: number; maxH: number }> = {
  button: { minW: 4, minH: 3, maxW: 80, maxH: 60 },
  panel: { minW: 8, minH: 6, maxW: 80, maxH: 60 },
  heading: { minW: 3, minH: 1, maxW: 80, maxH: 4 },
  line: { minW: 1, minH: 1, maxW: 80, maxH: 60 },
};

/** ID eines Gestaltungselements: "#h-" (Überschrift) oder "#l-" (Trennlinie) und 8 Zeichen a-z/0-9. */
const DECOR_ID_RE = /^#([hl])-[a-z0-9]{8}$/;
function decorTypeOf(id: string): DecorType | null {
  const m = DECOR_ID_RE.exec(id);
  return m ? (m[1] === 'h' ? 'heading' : 'line') : null;
}

export interface CanvasRect { x: number; y: number; w: number; h: number }
export interface DecorItem extends CanvasRect { text?: string }
export interface CanvasLayout {
  version: number;
  cell: number;
  /** Name des Geräts (frei wählbar, leer = unbenannt). */
  name: string;
  /** Zeitpunkt der letzten Speicherung (ISO), null ohne Datei. */
  updatedAt: string | null;
  items: Record<string, CanvasRect>;
  decor: Record<string, DecorItem>;
  /** Auf diesem Gerät ausgeblendete Buttons (Schlüssel wie in items, siehe buttonKey). Haben keine Position. */
  hidden: string[];
}
/** Eintrag der Geräteliste (nur diese Angaben, keine Positionen). */
export interface CanvasDevice { device: string; name: string; updatedAt: string | null; items: number }

export class CanvasError extends Error {}

/** Geräte-ID: nur eine UUID (wie crypto.randomUUID()), kleingeschrieben. Alles andere wird nie zu einem Pfad. */
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const DEVICE_RE = new RegExp(`^${UUID}$`);
/** Anordnung oder (falls nur die noch da ist) ihre Sicherung. */
const FILE_RE = new RegExp(`^(${UUID})-(live|ptu)\\.json(?:\\.bak)?$`);
function isDeviceId(v: unknown): v is string {
  return typeof v === 'string' && DEVICE_RE.test(v);
}

const ITEM_KEYS = ['x', 'y', 'w', 'h'];
const PUT_KEYS = ['version', 'items', 'cell', 'decor', 'name', 'hidden'];
const FILE_KEYS = [...PUT_KEYS, 'updatedAt'];
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const overlaps = (a: CanvasRect, b: CanvasRect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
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
  if (!isInt(x) || !isInt(y) || !isInt(w) || !isInt(h)) return 'x, y, w und h müssen ganze Zahlen sein';
  const lim = SIZE_LIMITS[type];
  if (w < lim.minW || h < lim.minH) return `mindestens ${lim.minW}×${lim.minH} Zellen groß`;
  if (w > lim.maxW || h > lim.maxH) return `höchstens ${lim.maxW}×${lim.maxH} Zellen groß`;
  if (type === 'line' && (Math.min(w, h) !== 1 || Math.max(w, h) < 2)) return 'Trennlinie muss 1 Zelle dick und mindestens 2 Zellen lang sein';
  if (x < 0 || y < 0) return 'liegt links oder oberhalb der Fläche';
  if (x + w > CANVAS_MAX || y + h > CANVAS_MAX) return `ragt über die Fläche hinaus (höchstens ${CANVAS_MAX} Zellen)`;
  return null;
}

/**
 * Prüft eine Anordnung. known: erlaubte Element-IDs mit ihrer Art.
 * lenient (beim Laden der Datei): unbekannte, ungültige oder überlappende Einträge still weglassen.
 * Sonst (beim Speichern) führt jeder Fehler zu CanvasError.
 */
function parseCanvas(raw: unknown, known: ReadonlyMap<string, ElementType>, { lenient = false } = {}): CanvasLayout {
  if (!isObject(raw)) throw new CanvasError('Anordnung muss ein Objekt sein');
  const extra = Object.keys(raw).filter((k) => !(lenient ? FILE_KEYS : PUT_KEYS).includes(k));
  if (extra.length) throw new CanvasError(`Unbekannte Felder: ${extra.slice(0, 5).join(', ')}`);
  if (raw.version !== LAYOUT_VERSION) throw new CanvasError(`version muss ${LAYOUT_VERSION} sein`);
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
  if (!lenient && decorEntries.length > MAX_DECOR) throw new CanvasError(`Höchstens ${MAX_DECOR} Überschriften und Trennlinien`);

  // Ausgeblendete Buttons: nur bekannte Buttons, jeder einmal; beim Laden fällt Unbekanntes still weg
  const hidden: string[] = [];
  const hiddenRaw: unknown[] = Array.isArray(raw.hidden) ? raw.hidden : [];
  if (!lenient && hiddenRaw.length > known.size) throw new CanvasError('Mehr ausgeblendete Buttons als Elemente');
  for (const id of hiddenRaw) {
    const ok = typeof id === 'string' && known.get(id) === 'button' && !hidden.includes(id);
    if (ok) hidden.push(id);
    else if (!lenient) {
      if (typeof id !== 'string') throw new CanvasError('hidden darf nur Button-IDs enthalten');
      if (hidden.includes(id)) throw new CanvasError(`Button "${id.slice(0, 64)}" ist doppelt ausgeblendet`);
      throw new CanvasError(`Unbekannter Button "${id.slice(0, 64)}" in hidden`);
    }
  }

  const items: Record<string, CanvasRect> = Object.create(null);
  const decor: Record<string, DecorItem> = Object.create(null);
  const placed: CanvasRect[] = [];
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
    if (placed.some((p) => overlaps(p, rect))) {
      fail(where, 'überlappt ein anderes Element');
      continue;
    }
    placed.push(rect);
    items[id] = rect;
  }
  let decorCount = 0;
  for (const [id, v] of decorEntries) {
    const type = decorTypeOf(id);
    if (!type) {
      if (lenient) continue;
      throw new CanvasError(`Ungültige ID "${id.slice(0, 64)}" für Überschrift oder Trennlinie`);
    }
    const where = type === 'heading' ? `Überschrift "${id}"` : `Trennlinie "${id}"`;
    if (decorCount >= MAX_DECOR) break; // nur beim Laden möglich, beim Speichern oben abgelehnt
    const problem = checkRect(v, type, type === 'heading' ? [...ITEM_KEYS, 'text'] : ITEM_KEYS);
    if (problem) {
      fail(where, problem);
      continue;
    }
    const { x, y, w, h, text } = v as unknown as DecorItem;
    const item: DecorItem = { x, y, w, h };
    if (type === 'heading') {
      const t = checkText(text, DECOR_TEXT_MAX);
      if (typeof t !== 'string') {
        fail(where, `Text ${t.error}`);
        continue;
      }
      item.text = t;
    }
    if (placed.some((p) => overlaps(p, item))) {
      fail(where, 'überlappt ein anderes Element');
      continue;
    }
    placed.push(item);
    decor[id] = item;
    decorCount++;
  }
  return { version: LAYOUT_VERSION, cell: CANVAS_CELL, name, updatedAt, items: { ...items }, decor: { ...decor }, hidden };
}

export interface CanvasStore {
  /** Gespeicherte Anordnung des Geräts im laufenden Profil (leer, wenn keine). Wirft CanvasError bei ungültiger ID. */
  get(device: unknown): CanvasLayout;
  /** Prüft und speichert. Wirft CanvasError bei ungültiger Geräte-ID oder ungültigen Daten. */
  put(device: unknown, raw: unknown): CanvasLayout;
  /** Löscht die Anordnung des Geräts im laufenden Profil (mit Sicherung). false, wenn es keine gab. */
  remove(device: unknown): boolean;
  /** Gespeicherte Anordnungen im laufenden Profil, neueste zuerst (nur Name, Zeit, Anzahl). */
  devices(): CanvasDevice[];
}

const empty = (): CanvasLayout => ({ version: LAYOUT_VERSION, cell: CANVAS_CELL, name: '', updatedAt: null, items: {}, decor: {}, hidden: [] });

export function createCanvasStore(opts: {
  dataDir: string;
  profile: () => ProfileId;
  /** Erlaubte Element-IDs mit ihrer Art; als Funktion, wenn sie sich ändern (Buttons anlegen und löschen). */
  known: ReadonlyMap<string, ElementType> | (() => ReadonlyMap<string, ElementType>);
  warn: (msg: string) => void;
  /** Uhr für updatedAt (Tests). */
  now?: () => Date;
}): CanvasStore {
  const dir = join(opts.dataDir, 'layouts');
  const profileId = () => (opts.profile() === 'ptu' ? 'ptu' : 'live');
  const now = opts.now ?? (() => new Date());
  const known = () => (typeof opts.known === 'function' ? opts.known() : opts.known);

  /** Pfad nur aus geprüfter UUID und fester Profil-ID, nie aus anderen Eingaben des Clients. */
  function fileOf(device: unknown): string {
    if (!isDeviceId(device)) throw new CanvasError('Ungültige Geräte-ID');
    return join(dir, `${device}-${profileId()}.json`);
  }

  function read(file: string): CanvasLayout {
    return parseCanvas(JSON.parse(readFileSync(file, 'utf8')), known(), { lenient: true });
  }

  /** Datei, sonst ihre Sicherung, sonst leer. warn: Meldungen zu unlesbaren Dateien (die Geräteliste meldet nichts). */
  function load(file: string, warn = opts.warn): CanvasLayout {
    const bak = `${file}.bak`;
    if (!existsSync(file) && !existsSync(bak)) return empty();
    if (existsSync(file)) {
      try {
        return read(file);
      } catch (err) {
        warn(`${file} ist nicht nutzbar (${(err as Error).message}), versuche die Sicherung.`);
      }
    }
    if (existsSync(bak)) {
      try {
        return read(bak);
      } catch (err) {
        warn(`${bak} ist nicht nutzbar (${(err as Error).message}).`);
      }
    }
    warn('Keine nutzbare Anordnung für dieses Gerät, Elemente werden automatisch angeordnet.');
    return empty();
  }

  return {
    get(device) {
      return load(fileOf(device));
    },
    put(device, raw) {
      const file = fileOf(device);
      const layout = { ...parseCanvas(raw, known()), updatedAt: now().toISOString() };
      mkdirSync(dir, { recursive: true });
      if (!existsSync(file) && readdirSync(dir).filter((n) => n.endsWith('.json')).length >= MAX_LAYOUT_FILES) {
        throw new CanvasError(`Zu viele gespeicherte Anordnungen (höchstens ${MAX_LAYOUT_FILES}); unter „Von Gerät übernehmen …“ alte Geräte löschen`);
      }
      // Vorherigen Stand als Sicherung behalten, aber nur wenn er lesbar ist (eine kaputte Datei würde die gute Sicherung ersetzen)
      if (existsSync(file)) {
        let usable = false;
        try {
          read(file);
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
      return layout;
    },
    remove(device) {
      const file = fileOf(device);
      const existed = existsSync(file) || existsSync(`${file}.bak`);
      for (const f of [file, `${file}.bak`, `${file}.tmp`, `${file}.bak.tmp`]) rmSync(f, { force: true });
      return existed;
    },
    devices() {
      if (!existsSync(dir)) return [];
      const profile = profileId();
      const list: CanvasDevice[] = [];
      const seen = new Set<string>();
      for (const n of readdirSync(dir)) {
        const m = FILE_RE.exec(n);
        if (!m || m[2] !== profile || seen.has(m[1])) continue;
        seen.add(m[1]);
        // Still lesen: Die Liste wird bei jedem Öffnen des Dialogs geholt, Warnungen gibt es beim Laden des Geräts selbst
        const layout = load(join(dir, `${m[1]}-${profile}.json`), () => {});
        list.push({
          device: m[1],
          name: layout.name,
          updatedAt: layout.updatedAt,
          items: Object.keys(layout.items).length + Object.keys(layout.decor).length,
        });
      }
      // Neueste zuerst, Geräte ohne Zeitpunkt (ältere Dateien) am Ende
      return list.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '') || a.device.localeCompare(b.device));
    },
  };
}
