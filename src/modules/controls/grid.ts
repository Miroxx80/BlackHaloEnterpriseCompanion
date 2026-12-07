import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isObject } from '../../core/json.js';
import type { ProfileId } from '../../core/types.js';

/**
 * Freie Anordnung der Buttons (Testversion): Positionen im Raster, getrennt von den Button-Definitionen.
 * Eine Datei je Profil im Datenordner des Moduls (grid-live.json / grid-ptu.json).
 */

/** Spalten des Rasters (fest). */
export const GRID_COLS = 6;
/** Höchste Zeile + 1 (y liegt in 0..GRID_ROWS-1). */
export const GRID_ROWS = 200;
/** Größte Breite/Höhe eines Buttons in Zellen. */
export const GRID_MAX_SPAN = 3;

export interface GridItem { x: number; y: number; w: number; h: number }
export interface GridLayout { cols: number; items: Record<string, GridItem> }

export class GridError extends Error {}

const ITEM_KEYS = ['x', 'y', 'w', 'h'] as const;

function isInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v);
}

/**
 * Prüft eine Anordnung streng. knownIds: erlaubte Button-IDs.
 * dropUnknown: unbekannte IDs still weglassen (beim Laden der Datei), sonst Fehler (beim Speichern).
 */
export function parseGrid(raw: unknown, knownIds: ReadonlySet<string>, { dropUnknown = false } = {}): GridLayout {
  if (!isObject(raw)) throw new GridError('Anordnung muss ein Objekt sein');
  const extra = Object.keys(raw).filter((k) => k !== 'cols' && k !== 'items');
  if (extra.length) throw new GridError(`Unbekannte Felder: ${extra.slice(0, 5).join(', ')}`);
  if (raw.cols !== undefined && raw.cols !== GRID_COLS) throw new GridError(`cols muss ${GRID_COLS} sein`);
  if (!isObject(raw.items)) throw new GridError('items muss ein Objekt sein');
  const entries = Object.entries(raw.items);
  if (!dropUnknown && entries.length > knownIds.size) throw new GridError('Mehr Einträge als Buttons');

  const items: Record<string, GridItem> = Object.create(null);
  const used = new Set<number>();
  for (const [id, v] of entries) {
    if (!knownIds.has(id)) {
      if (dropUnknown) continue;
      throw new GridError(`Unbekannter Button "${id.slice(0, 64)}"`);
    }
    const where = `Button "${id}"`;
    if (!isObject(v)) throw new GridError(`${where}: Position muss ein Objekt sein`);
    const extraKeys = Object.keys(v).filter((k) => !(ITEM_KEYS as readonly string[]).includes(k));
    if (extraKeys.length) throw new GridError(`${where}: unbekannte Felder ${extraKeys.slice(0, 5).join(', ')}`);
    const { x, y, w, h } = v;
    if (!isInt(x) || !isInt(y) || !isInt(w) || !isInt(h)) throw new GridError(`${where}: x, y, w und h müssen ganze Zahlen sein`);
    if (w < 1 || w > GRID_MAX_SPAN || h < 1 || h > GRID_MAX_SPAN) throw new GridError(`${where}: Breite und Höhe müssen zwischen 1 und ${GRID_MAX_SPAN} liegen`);
    if (x < 0 || x + w > GRID_COLS) throw new GridError(`${where}: liegt außerhalb der ${GRID_COLS} Spalten`);
    if (y < 0 || y + h > GRID_ROWS) throw new GridError(`${where}: Zeile muss zwischen 0 und ${GRID_ROWS - 1} liegen`);
    for (let r = y; r < y + h; r++) {
      for (let c = x; c < x + w; c++) {
        const cell = r * GRID_COLS + c;
        if (used.has(cell)) throw new GridError(`${where}: überlappt einen anderen Button`);
        used.add(cell);
      }
    }
    items[id] = { x, y, w, h };
  }
  return { cols: GRID_COLS, items: { ...items } };
}

export interface GridStore {
  /** Gespeicherte Anordnung des laufenden Profils (veraltete IDs entfernt). */
  get(): GridLayout;
  /** Prüft und speichert; wirft GridError bei ungültigen Daten. */
  put(raw: unknown): GridLayout;
}

export function createGridStore(opts: {
  dataDir: string;
  profile: () => ProfileId;
  knownIds: ReadonlySet<string>;
  warn: (msg: string) => void;
}): GridStore {
  // Pfad nur aus festen Profil-IDs, nie aus Eingaben des Clients
  function fileOf(): string {
    const p = opts.profile();
    return join(opts.dataDir, p === 'ptu' ? 'grid-ptu.json' : 'grid-live.json');
  }

  return {
    get() {
      const file = fileOf();
      if (!existsSync(file)) return { cols: GRID_COLS, items: {} };
      try {
        return parseGrid(JSON.parse(readFileSync(file, 'utf8')), opts.knownIds, { dropUnknown: true });
      } catch (err) {
        opts.warn(`${file} ist nicht nutzbar (${(err as Error).message}), Buttons werden automatisch angeordnet.`);
        return { cols: GRID_COLS, items: {} };
      }
    },
    put(raw) {
      const layout = parseGrid(raw, opts.knownIds);
      const file = fileOf();
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, JSON.stringify(layout, null, 2));
      renameSync(tmp, file);
      return layout;
    },
  };
}
