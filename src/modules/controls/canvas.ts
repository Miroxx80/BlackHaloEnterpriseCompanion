import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isObject } from '../../core/json.js';
import type { ProfileId } from '../../core/types.js';

/**
 * Freie Anordnung der Controls-Seite: jedes Element (Button, Rückmeldung, Telemetrie, Schiff) ist ein Rechteck
 * auf einer Fläche mit quadratischem Raster. Gespeichert wird je Gerät und Profil im Datenordner des Moduls:
 * <dataDir>/layouts/<geräte-id>-<profil>.json. Der Datenordner liegt außerhalb des Programmordners und
 * übersteht deshalb Updates.
 *
 * Die Grenzen hier müssen zu src/modules/controls/ui/canvasLayout.js passen.
 */

/** Dateiformat-Version. */
export const LAYOUT_VERSION = 1;
/** Kantenlänge einer Rasterzelle in Pixeln (nur Information für die Oberfläche). */
export const CANVAS_CELL = 24;
/** Größte Ausdehnung der Fläche in Zellen (x + w und y + h). */
export const CANVAS_MAX = 400;
/**
 * Feste Elemente neben den Buttons. Ihre IDs beginnen mit "@"; Buttons behalten ihre ID aus der Config
 * (siehe buttonKey), deshalb kann keine Button-ID mit einem Panel zusammenfallen.
 */
export const PANEL_IDS = { log: '@log', telemetry: '@telemetry', ship: '@ship' } as const;

/**
 * Schlüssel eines Buttons in der Anordnung: seine ID; beginnt sie selbst mit "@", wird ein weiteres "@"
 * vorangestellt. So bleiben Button-IDs frei wählbar und überschneiden sich nie mit PANEL_IDS.
 * Muss zu buttonKey in ui/canvasLayout.js passen.
 */
export const buttonKey = (id: string): string => (id.startsWith('@') ? `@${id}` : id);

/** Höchstzahl gespeicherter Anordnungen (Geräte × Profile); schützt den Datenordner vor beliebig vielen Dateien. */
export const MAX_LAYOUT_FILES = 200;

export type ElementType = 'button' | 'panel';
/** Kleinste und größte Größe je Elementart in Zellen. */
export const SIZE_LIMITS: Record<ElementType, { minW: number; minH: number; maxW: number; maxH: number }> = {
  button: { minW: 4, minH: 3, maxW: 80, maxH: 60 },
  panel: { minW: 8, minH: 6, maxW: 80, maxH: 60 },
};

export interface CanvasRect { x: number; y: number; w: number; h: number }
export interface CanvasLayout { version: number; cell: number; items: Record<string, CanvasRect> }

export class CanvasError extends Error {}

/** Geräte-ID: nur eine UUID (wie crypto.randomUUID()), kleingeschrieben. Alles andere wird nie zu einem Pfad. */
const DEVICE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function isDeviceId(v: unknown): v is string {
  return typeof v === 'string' && DEVICE_RE.test(v);
}

const ITEM_KEYS = ['x', 'y', 'w', 'h'];
const TOP_KEYS = ['version', 'items', 'cell'];
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const overlaps = (a: CanvasRect, b: CanvasRect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Prüft einen Eintrag; gibt die Fehlermeldung zurück oder null. */
function checkRect(v: unknown, type: ElementType): string | null {
  if (!isObject(v)) return 'Position muss ein Objekt sein';
  const extra = Object.keys(v).filter((k) => !ITEM_KEYS.includes(k));
  if (extra.length) return `unbekannte Felder ${extra.slice(0, 5).join(', ')}`;
  const { x, y, w, h } = v;
  if (!isInt(x) || !isInt(y) || !isInt(w) || !isInt(h)) return 'x, y, w und h müssen ganze Zahlen sein';
  const lim = SIZE_LIMITS[type];
  if (w < lim.minW || h < lim.minH) return `mindestens ${lim.minW}×${lim.minH} Zellen groß`;
  if (w > lim.maxW || h > lim.maxH) return `höchstens ${lim.maxW}×${lim.maxH} Zellen groß`;
  if (x < 0 || y < 0) return 'liegt links oder oberhalb der Fläche';
  if (x + w > CANVAS_MAX || y + h > CANVAS_MAX) return `ragt über die Fläche hinaus (höchstens ${CANVAS_MAX} Zellen)`;
  return null;
}

/**
 * Prüft eine Anordnung. known: erlaubte Element-IDs mit ihrer Art.
 * lenient (beim Laden der Datei): unbekannte, ungültige oder überlappende Einträge still weglassen.
 * Sonst (beim Speichern) führt jeder Fehler zu CanvasError.
 */
export function parseCanvas(raw: unknown, known: ReadonlyMap<string, ElementType>, { lenient = false } = {}): CanvasLayout {
  if (!isObject(raw)) throw new CanvasError('Anordnung muss ein Objekt sein');
  const extra = Object.keys(raw).filter((k) => !TOP_KEYS.includes(k));
  if (extra.length) throw new CanvasError(`Unbekannte Felder: ${extra.slice(0, 5).join(', ')}`);
  if (raw.version !== LAYOUT_VERSION) throw new CanvasError(`version muss ${LAYOUT_VERSION} sein`);
  if (raw.cell !== undefined && raw.cell !== CANVAS_CELL) throw new CanvasError(`cell muss ${CANVAS_CELL} sein`);
  if (!isObject(raw.items)) throw new CanvasError('items muss ein Objekt sein');
  const entries = Object.entries(raw.items);
  if (!lenient && entries.length > known.size) throw new CanvasError('Mehr Einträge als Elemente');

  const items: Record<string, CanvasRect> = Object.create(null);
  const placed: CanvasRect[] = [];
  for (const [id, v] of entries) {
    const type = known.get(id);
    if (!type) {
      if (lenient) continue;
      throw new CanvasError(`Unbekanntes Element "${id.slice(0, 64)}"`);
    }
    const where = `Element "${id}"`;
    const problem = checkRect(v, type);
    if (problem) {
      if (lenient) continue;
      throw new CanvasError(`${where}: ${problem}`);
    }
    const { x, y, w, h } = v as unknown as CanvasRect;
    const rect = { x, y, w, h };
    if (placed.some((p) => overlaps(p, rect))) {
      if (lenient) continue;
      throw new CanvasError(`${where}: überlappt ein anderes Element`);
    }
    placed.push(rect);
    items[id] = rect;
  }
  return { version: LAYOUT_VERSION, cell: CANVAS_CELL, items: { ...items } };
}

export interface CanvasStore {
  /** Gespeicherte Anordnung des Geräts im laufenden Profil (leer, wenn keine). Wirft CanvasError bei ungültiger ID. */
  get(device: unknown): CanvasLayout;
  /** Prüft und speichert. Wirft CanvasError bei ungültiger Geräte-ID oder ungültigen Daten. */
  put(device: unknown, raw: unknown): CanvasLayout;
}

const empty = (): CanvasLayout => ({ version: LAYOUT_VERSION, cell: CANVAS_CELL, items: {} });

export function createCanvasStore(opts: {
  dataDir: string;
  profile: () => ProfileId;
  known: ReadonlyMap<string, ElementType>;
  warn: (msg: string) => void;
}): CanvasStore {
  const dir = join(opts.dataDir, 'layouts');

  /** Pfad nur aus geprüfter UUID und fester Profil-ID, nie aus anderen Eingaben des Clients. */
  function fileOf(device: unknown): string {
    if (!isDeviceId(device)) throw new CanvasError('Ungültige Geräte-ID');
    const profile = opts.profile() === 'ptu' ? 'ptu' : 'live';
    return join(dir, `${device}-${profile}.json`);
  }

  function read(file: string): CanvasLayout {
    return parseCanvas(JSON.parse(readFileSync(file, 'utf8')), opts.known, { lenient: true });
  }

  return {
    get(device) {
      const file = fileOf(device);
      const bak = `${file}.bak`;
      if (!existsSync(file) && !existsSync(bak)) return empty();
      if (existsSync(file)) {
        try {
          return read(file);
        } catch (err) {
          opts.warn(`${file} ist nicht nutzbar (${(err as Error).message}), versuche die Sicherung.`);
        }
      }
      if (existsSync(bak)) {
        try {
          return read(bak);
        } catch (err) {
          opts.warn(`${bak} ist nicht nutzbar (${(err as Error).message}).`);
        }
      }
      opts.warn('Keine nutzbare Anordnung für dieses Gerät, Elemente werden automatisch angeordnet.');
      return empty();
    },
    put(device, raw) {
      const file = fileOf(device);
      const layout = parseCanvas(raw, opts.known);
      mkdirSync(dir, { recursive: true });
      if (!existsSync(file) && readdirSync(dir).filter((n) => n.endsWith('.json')).length >= MAX_LAYOUT_FILES) {
        throw new CanvasError(`Zu viele gespeicherte Anordnungen (höchstens ${MAX_LAYOUT_FILES}); alte Dateien in ${dir} löschen`);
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
  };
}
