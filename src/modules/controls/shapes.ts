import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isObject } from '../../core/json.js';
import { checkText } from './canvas.js';
import { checkShapeGeometry, MAX_SHAPES, SHAPE_ID_RE, SHAPE_NAME_MAX, type CustomShape } from './ui/shapeGeometry.js';

/**
 * Bibliothek eigener Button-Formen (experimentell, Funktion controls.shapeEditor), für beide Profile gemeinsam:
 * <dataDir>/shapes.json (dataDir = <dataRoot>/controls). Modell, Prüfung und Geometrie stehen in ui/shapeGeometry.js
 * (dieselbe Datei rechnet in der Oberfläche). Ein Button verweist mit shape = "custom:<id>" auf eine Form.
 *
 * Laden nachsichtig (ungültige Einträge fallen mit Warnung weg), Schreiben streng und atomar (.tmp, umbenennen),
 * vorheriger lesbarer Stand als .bak (wie buttons.ts und canvas.ts).
 */

const FILE_VERSION = 1;
/** Felder, die der Client setzen darf (ID, w und h vergibt bzw. rechnet der Server). */
const INPUT_KEYS = ['name', 'points', 'label', 'parts'];

export type { CustomShape };

export class ShapeError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export interface ShapeStore {
  list(): CustomShape[];
  get(id: string): CustomShape | undefined;
  /** Prüft eine neue Form und vergibt die ID; speichert nicht (siehe save). Wirft ShapeError (400, 409). */
  prepareCreate(raw: unknown): CustomShape;
  /**
   * Prüft eine Änderung (partial: nur angegebene Felder, label bzw. parts null entfernt das Feld; ein angegebenes
   * label ersetzt vorhandene parts und umgekehrt); speichert nicht.
   */
  prepareUpdate(id: string, raw: unknown, opts: { partial: boolean }): CustomShape;
  /** Speichert eine geprüfte Form (neu oder ersetzt). */
  save(shape: CustomShape): void;
  /** Löscht die Form (mit Sicherung). false, wenn es sie nicht gab. Ob sie benutzt wird, prüft der Aufrufer. */
  remove(id: string): boolean;
}

const nameKey = (n: string) => n.toLocaleLowerCase('de');

/** Prüft Name und Geometrie; existing: Felder, die bei partial fehlen. Gibt die normalisierte Form zurück. */
function checkShape(raw: unknown, id: string, others: CustomShape[], existing?: CustomShape): CustomShape {
  if (!isObject(raw)) throw new ShapeError('Form muss ein Objekt sein');
  const extra = Object.keys(raw).filter((k) => !INPUT_KEYS.includes(k));
  if (extra.length) throw new ShapeError(`Unbekannte Felder: ${extra.slice(0, 5).map((k) => k.slice(0, 32)).join(', ')}`);
  const has = (k: string) => Object.prototype.hasOwnProperty.call(raw, k) && raw[k] !== undefined;
  let name = existing?.name;
  if (has('name') || !existing) {
    const t = checkText(raw.name, SHAPE_NAME_MAX);
    if (typeof t !== 'string') throw new ShapeError(`Name ${t.error}`);
    name = t;
  }
  if (others.some((s) => s.id !== id && nameKey(s.name) === nameKey(name!))) throw new ShapeError(`Eine Form „${name}“ gibt es schon`, 409);
  const points = has('points') || !existing ? raw.points : existing.points;
  let label = has('label') ? raw.label : existing?.label;
  let parts = has('parts') ? raw.parts : existing?.parts;
  // PATCH: der angegebene Modus (Eigenes bzw. Frei) ersetzt den anderen
  if (existing && has('parts') && raw.parts != null && !has('label')) label = undefined;
  if (existing && has('label') && raw.label != null && !has('parts')) parts = undefined;
  const geo = checkShapeGeometry({ points, label, parts });
  if (geo.error !== undefined) throw new ShapeError(geo.error);
  return { id, name: name!, ...geo.shape };
}

/** Liest Formen nachsichtig: ungültige Einträge, doppelte IDs und alles über MAX_SHAPES fallen mit Warnung weg. */
function parseList(raw: unknown, warn: (m: string) => void, where: string): CustomShape[] {
  if (!Array.isArray(raw)) throw new Error('shapes ist keine Liste');
  const out: CustomShape[] = [];
  for (const [i, entry] of raw.entries()) {
    const id = isObject(entry) ? entry.id : undefined;
    const name = `${where}: Form #${i + 1}${typeof id === 'string' ? ` ("${id.slice(0, 16)}")` : ''}`;
    if (!isObject(entry) || typeof id !== 'string' || !SHAPE_ID_RE.test(id)) {
      warn(`${name} hat keine gültige ID und wird ignoriert`);
      continue;
    }
    if (out.some((s) => s.id === id)) {
      warn(`${name} kommt doppelt vor und wird ignoriert`);
      continue;
    }
    if (out.length >= MAX_SHAPES) {
      warn(`${where}: mehr als ${MAX_SHAPES} Formen, der Rest wird ignoriert`);
      break;
    }
    try {
      // w und h rechnet die Prüfung selbst (normalisiert); doppelte Namen bekommen beim Laden keinen Fehler
      const { name: n, points } = entry;
      const label = entry.label ?? undefined;
      const parts = entry.parts ?? undefined;
      let shape: CustomShape;
      if (parts === undefined) shape = checkShape({ name: n, points, label }, id, []);
      else {
        try {
          // Beides gespeichert (Handarbeit): die freie Platzierung gilt
          shape = checkShape({ name: n, points, parts }, id, []);
          if (label !== undefined) warn(`${name} hat Beschriftungsfeld und freie Platzierung, das Beschriftungsfeld wird ignoriert`);
        } catch (err) {
          // Eine ungültige freie Platzierung macht die Form nie unbrauchbar: ohne parts erneut prüfen, zuerst mit dem
          // gespeicherten Beschriftungsfeld; ist auch das ungültig (oder fehlt es), ohne beides (automatisch)
          const why = `freie Platzierung ungültig (${(err as Error).message})`;
          let withLabel: CustomShape | null = null;
          let labelError = '';
          if (label !== undefined) {
            try {
              withLabel = checkShape({ name: n, points, label }, id, []);
            } catch (e) {
              labelError = ` und Beschriftungsfeld ungültig (${(e as Error).message})`;
            }
          }
          if (withLabel) {
            shape = withLabel;
            warn(`${name}: ${why}, es gilt das gespeicherte Beschriftungsfeld`);
          } else {
            shape = checkShape({ name: n, points }, id, []);
            warn(`${name}: ${why}${labelError}, Symbol, Text und Taste werden automatisch platziert`);
          }
        }
      }
      out.push(shape);
    } catch (err) {
      warn(`${name} wird ignoriert: ${(err as Error).message}`);
    }
  }
  return out;
}

export function createShapeStore(opts: {
  dataDir: string;
  warn: (msg: string) => void;
  /** Zufall für neue IDs (Tests). */
  random?: (n: number) => Uint8Array;
}): ShapeStore {
  const file = join(opts.dataDir, 'shapes.json');
  const random = opts.random ?? ((n: number) => randomBytes(n));
  let cache: CustomShape[] | null = null;

  function read(f: string, warn = opts.warn): CustomShape[] {
    const raw: unknown = JSON.parse(readFileSync(f, 'utf8'));
    if (!isObject(raw) || raw.version !== FILE_VERSION) throw new Error(`version muss ${FILE_VERSION} sein`);
    return parseList(raw.shapes, warn, f);
  }

  function load(): CustomShape[] {
    const bak = `${file}.bak`;
    for (const f of [file, bak]) {
      if (!existsSync(f)) continue;
      try {
        return read(f);
      } catch (err) {
        opts.warn(`${f} ist nicht nutzbar (${(err as Error).message})${f === file ? ', versuche die Sicherung' : ''}.`);
      }
    }
    if (existsSync(file) || existsSync(bak)) opts.warn('Keine nutzbare Formen-Datei: Buttons mit eigener Form erscheinen eckig und belegen ihr ganzes Rechteck.');
    return [];
  }
  const current = () => (cache ??= load());

  function write(list: CustomShape[]): void {
    mkdirSync(opts.dataDir, { recursive: true });
    if (existsSync(file)) {
      let usable = false;
      try {
        read(file, () => {});
        usable = true;
      } catch { /* nicht nutzbar: Sicherung bleibt */ }
      if (usable) {
        copyFileSync(file, `${file}.bak.tmp`);
        renameSync(`${file}.bak.tmp`, `${file}.bak`);
      }
    }
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ version: FILE_VERSION, updatedAt: new Date().toISOString(), shapes: list }, null, 2));
    renameSync(tmp, file);
    cache = list;
  }

  function newId(): string {
    const ids = new Set(current().map((s) => s.id));
    const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
    for (;;) {
      const id = `s-${[...random(8)].map((v) => abc[v % abc.length]).join('')}`;
      if (!ids.has(id)) return id;
    }
  }

  return {
    list: () => current().slice(),
    get: (id) => current().find((s) => s.id === id),
    prepareCreate(raw) {
      const list = current();
      const shape = checkShape(raw, newId(), list);
      if (list.length >= MAX_SHAPES) throw new ShapeError(`Höchstens ${MAX_SHAPES} eigene Formen`, 409);
      return shape;
    },
    prepareUpdate(id, raw, { partial }) {
      const list = current();
      const old = list.find((s) => s.id === id);
      if (!old) throw new ShapeError('Unbekannte Form', 404);
      return checkShape(raw, id, list, partial ? old : undefined);
    },
    save(shape) {
      const list = current();
      const i = list.findIndex((s) => s.id === shape.id);
      write(i < 0 ? [...list, shape] : list.map((s, j) => (j === i ? shape : s)));
    },
    remove(id) {
      const list = current();
      if (!list.some((s) => s.id === id)) return false;
      write(list.filter((s) => s.id !== id));
      return true;
    },
  };
}
