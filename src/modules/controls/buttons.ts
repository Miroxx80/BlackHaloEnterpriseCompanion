import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isObject } from '../../core/json.js';
import type { ProfileId } from '../../core/types.js';
import { BAD_CHARS, checkText } from './canvas.js';
import { isBlockedAction } from './input/blocklist.js';
import { parseCombo, type KeyCombo } from './input/keys.js';
import { BUTTON_STATE_FIELDS } from './telemetry/model.js';
import { checkStyle, sanitizeStyle, type ButtonStyle } from './ui/buttonStyle.js';
import { CUSTOM_PREFIX, customShapeId } from './ui/shapeGeometry.js';

/**
 * Buttons der Controls-Seite, je Profil (LIVE/PTU) für alle Geräte gemeinsam: <dataDir>/buttons-<profil>.json.
 * Gibt es die Datei noch nicht, gelten die Buttons aus der Config (modules.controls.buttons); gespeichert wird
 * erst bei der ersten Änderung. Wo ein Button auf einem Gerät liegt (oder ob er dort ausgeblendet ist), steht in
 * der Anordnung des Geräts (canvas.ts).
 *
 * Sicherheit: Beim Drücken schickt die Oberfläche nur die Button-ID. Taste und Aktion kommen immer aus diesem
 * Speicher, nie vom Client.
 */

/**
 * Standardformen eines Buttons. Nur das Aussehen: Sie belegen auf der Fläche ihr ganzes Rechteck. Dazu kommen eigene
 * Formen aus der Bibliothek (shapes.ts) als "custom:<id>"; die belegen nur die Zellen, die ihre Form berührt.
 */
export const BUTTON_SHAPES = ['eckig', 'schraeg', 'rund', 'abgerundet'] as const;
export type StandardShape = (typeof BUTTON_SHAPES)[number];
/** Standardform oder eigene Form ("custom:<id>", siehe ui/shapeGeometry.js). */
export type ButtonShape = StandardShape | `custom:${string}`;
export const DEFAULT_SHAPE: StandardShape = 'eckig';
/** Höchstzahl Buttons je Profil. */
export const MAX_BUTTONS = 64;
/** Höchstlänge der Beschriftung (sichtbare Zeichen). */
export const LABEL_MAX = 40;
/** Halten: Grenzen in Millisekunden. */
export const HOLD_MIN = 10;
export const HOLD_MAX = 10000;
const FILE_VERSION = 1;
const ID_MAX = 64;
/** Aktionsname des Spiels (Treiber game-action), z. B. "v_lights". */
export const ACTION_RE = /^[a-z][a-z0-9_]{1,63}$/;
const ICON_RE = /^[A-Za-z][A-Za-z0-9]{0,31}$/;
/** Felder, die der Client setzen darf (die ID vergibt der Server). */
const INPUT_KEYS = ['label', 'key', 'hold', 'icon', 'state', 'action', 'shape', 'style'] as const;
const OPTIONAL_KEYS = ['hold', 'icon', 'state', 'action', 'shape', 'style'] as const;

export interface ButtonDef {
  id: string;
  label: string;
  /** Tastenname bzw. Kombination, normalisiert (z. B. "lalt+n"). */
  key: string;
  hold?: number;
  icon?: string;
  state?: string;
  action?: string;
  shape: ButtonShape;
  /**
   * Gestaltung (experimentell, controls.buttonStyle; ui/buttonStyle.js): Farben, Randstärke, Randstil, Leuchten in
   * Normalform. Fehlt = Aussehen wie bis 0.3.9. Ältere Builds (bis 0.3.9) verwerfen das Feld beim nächsten Speichern.
   */
  style?: ButtonStyle;
}
export interface Button extends ButtonDef {
  combo: KeyCombo;
}
type Fields = Omit<ButtonDef, 'id'>;

export class ButtonError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

/** Gültige Button-ID (aus Config oder Datei): 1–64 Zeichen ohne Leerraum, Steuer- oder unsichtbare Zeichen. */
export function isButtonId(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= ID_MAX && !/\s/u.test(v) && !BAD_CHARS.test(v);
}

/**
 * Prüft die Felder eines Buttons. partial: nur die angegebenen Felder (PATCH); null löscht dort ein optionales
 * Feld. Wirft ButtonError mit deutscher Meldung. hasIcon: bekannte Icon-Namen (web/icons.js). hasShape: gibt es die
 * eigene Form (ID)? Ohne hasShape gilt jede eigene Form in gültiger Schreibweise (Laden: eine fehlende Form, z. B.
 * nach einer kaputten shapes.json, soll den Verweis nicht löschen).
 */
export function checkButtonFields(
  raw: unknown,
  hasIcon: (name: string) => boolean,
  { partial = false, hasShape }: { partial?: boolean; hasShape?: (id: string) => boolean } = {},
): Partial<Fields> {
  if (!isObject(raw)) throw new ButtonError('Button muss ein Objekt sein');
  const extra = Object.keys(raw).filter((k) => !(INPUT_KEYS as readonly string[]).includes(k));
  if (extra.length) throw new ButtonError(`Unbekannte Felder: ${extra.slice(0, 5).map((k) => k.slice(0, 32)).join(', ')}`);
  const out: Record<string, unknown> = {};
  const has = (k: string) => Object.prototype.hasOwnProperty.call(raw, k) && raw[k] !== undefined;
  if (!partial || has('label')) {
    const t = checkText(raw.label, LABEL_MAX);
    if (typeof t !== 'string') throw new ButtonError(`Beschriftung ${t.error}`);
    out.label = t;
  }
  if (!partial || has('key')) {
    if (typeof raw.key !== 'string' || raw.key.length > 100) throw new ButtonError('Taste muss ein Tastenname sein (z. B. "n", "lalt+n", "f1")');
    try {
      out.key = parseCombo(raw.key).spec;
    } catch (err) {
      throw new ButtonError(`Taste: ${(err as Error).message}`);
    }
  }
  for (const k of OPTIONAL_KEYS) {
    if (!has(k)) continue;
    const v = raw[k];
    if (v === null) {
      if (!partial) continue;
      out[k] = null; // löschen
      continue;
    }
    if (k === 'hold') {
      if (typeof v !== 'number' || !Number.isInteger(v) || v < HOLD_MIN || v > HOLD_MAX) {
        throw new ButtonError(`Halten muss eine ganze Zahl zwischen ${HOLD_MIN} und ${HOLD_MAX} ms sein`);
      }
      out.hold = v;
    } else if (k === 'icon') {
      if (typeof v !== 'string' || !ICON_RE.test(v) || !hasIcon(v)) throw new ButtonError(`Symbol "${String(v).slice(0, 32)}" gibt es nicht`);
      out.icon = v;
    } else if (k === 'state') {
      if (typeof v !== 'string' || !(BUTTON_STATE_FIELDS as readonly string[]).includes(v)) {
        throw new ButtonError(`Zustand "${String(v).slice(0, 40)}" ist kein erlaubtes Feld (erlaubt: ${BUTTON_STATE_FIELDS.join(', ')})`);
      }
      out.state = v;
    } else if (k === 'style') {
      const r = checkStyle(v);
      if (r.error !== undefined) throw new ButtonError(r.error);
      // Leere Gestaltung ({}) = keine; bei PATCH löscht sie wie null
      if (r.style) out.style = r.style;
      else if (partial) out.style = null;
    } else if (k === 'action') {
      if (typeof v !== 'string' || !ACTION_RE.test(v)) throw new ButtonError('Spiel-Aktion muss ein Aktionsname sein (z. B. "v_lights")');
      if (isBlockedAction(v)) throw new ButtonError(`Spiel-Aktion "${v}" ist gesperrt (unwiderruflich)`);
      out.action = v;
    } else {
      const custom = customShapeId(v);
      if (custom) {
        if (hasShape && !hasShape(custom)) throw new ButtonError(`Eigene Form "${custom}" gibt es nicht`);
        out.shape = v as ButtonShape;
      } else if (typeof v === 'string' && (BUTTON_SHAPES as readonly string[]).includes(v)) {
        out.shape = v as ButtonShape;
      } else {
        throw new ButtonError(`Form muss eine von ${BUTTON_SHAPES.join(', ')} oder eine eigene Form (${CUSTOM_PREFIX}<id>) sein`);
      }
    }
  }
  return out as Partial<Fields>;
}

/** Vollständiger Button aus ID und Feldern (Felder vorher geprüft). */
function build(id: string, f: Partial<Fields>): Button {
  const b: Button = { id, label: f.label!, key: f.key!, shape: f.shape ?? DEFAULT_SHAPE, combo: parseCombo(f.key!) };
  if (f.hold != null) b.hold = f.hold;
  if (f.icon != null) b.icon = f.icon;
  if (f.state != null) b.state = f.state;
  if (f.action != null) b.action = f.action;
  if (f.style != null) b.style = f.style;
  return b;
}

/** Für Datei und API: ohne combo, Standardform weggelassen nur in der Datei. */
export function toDef(b: Button): ButtonDef {
  const { combo: _combo, ...def } = b;
  return def;
}
function toFile(b: Button): Record<string, unknown> {
  const { id, label, key, hold, icon, state, action, shape, style } = b;
  return { id, label, key, hold, icon, state, action, shape: shape === DEFAULT_SHAPE ? undefined : shape, style: style ?? undefined };
}

/**
 * Liest Buttons nachsichtig (Datei, Config): ungültige Einträge, doppelte IDs und alles über MAX_BUTTONS fallen mit
 * Warnung weg; ein unbekanntes Symbol wird nur entfernt (der Button bleibt).
 */
function parseList(raw: unknown, hasIcon: (n: string) => boolean, warn: (m: string) => void, where: string): Button[] {
  if (!Array.isArray(raw)) {
    warn(`${where}: keine Liste von Buttons`);
    return [];
  }
  const out: Button[] = [];
  for (const [i, entry] of raw.entries()) {
    const id = isObject(entry) ? entry.id : undefined;
    const name = `${where}: Button #${i + 1}${typeof id === 'string' ? ` ("${id.slice(0, 64)}")` : ''}`;
    if (!isObject(entry) || !isButtonId(id)) {
      warn(`${name} hat keine gültige ID und wird ignoriert`);
      continue;
    }
    if (out.some((b) => b.id === id)) {
      warn(`${name} kommt doppelt vor und wird ignoriert`);
      continue;
    }
    if (out.length >= MAX_BUTTONS) {
      warn(`${where}: mehr als ${MAX_BUTTONS} Buttons, der Rest wird ignoriert`);
      break;
    }
    // Nur bekannte Felder (die Config kennt z. B. keine Form); Altlasten aus der Config sanft anpassen
    const fields: Record<string, unknown> = {};
    for (const k of INPUT_KEYS) if (entry[k] !== undefined) fields[k] = entry[k];
    if (typeof fields.hold === 'number' && Number.isFinite(fields.hold)) fields.hold = Math.round(fields.hold);
    if (typeof fields.label === 'string' && [...fields.label.trim()].length > LABEL_MAX) {
      warn(`${name}: Beschriftung auf ${LABEL_MAX} Zeichen gekürzt`);
      fields.label = [...fields.label.trim()].slice(0, LABEL_MAX).join('').trim();
    }
    if (fields.style !== undefined) {
      // Gestaltung nachsichtig: ungültige Felder fallen einzeln weg, der Button bleibt immer erhalten
      const s = sanitizeStyle(fields.style);
      const label = typeof entry.label === 'string' ? entry.label.slice(0, 64) : id;
      if (s.dropped.length) warn(`Button ${label}: Gestaltung teilweise verworfen (${s.dropped.slice(0, 8).join(', ')})`);
      if (s.style) fields.style = s.style;
      else delete fields.style;
    }
    if (typeof fields.icon === 'string' && !hasIcon(fields.icon)) {
      warn(`${name}: Symbol "${fields.icon.slice(0, 32)}" gibt es nicht, es gilt das Standardsymbol`);
      delete fields.icon;
    }
    try {
      out.push(build(id, checkButtonFields(fields, hasIcon)));
    } catch (err) {
      warn(`${name} wird ignoriert: ${(err as Error).message}`);
    }
  }
  return out;
}

export interface PresetButton extends Omit<Fields, 'shape'> { shape?: StandardShape }
export interface Preset {
  id: string;
  name: string;
  description: string;
  /** Quellen der Tastenbelegung (Schlüssel in sources der Datei, aufgelöst zu Text). */
  source: string[];
  buttons: PresetButton[];
}

/** Liest und prüft die Vorlagen (data/presets.json). Wirft Error bei jedem Fehler (Datei gehört zum Programm). */
export function parsePresets(raw: unknown, hasIcon: (n: string) => boolean): Preset[] {
  if (!isObject(raw) || raw.version !== 1 || !Array.isArray(raw.presets) || !isObject(raw.sources)) throw new Error('Vorlagen: ungültiges Format');
  const sources = raw.sources;
  const seen = new Set<string>();
  return raw.presets.map((p, i) => {
    if (!isObject(p) || typeof p.id !== 'string' || !/^[a-z][a-z0-9-]{1,31}$/.test(p.id)) throw new Error(`Vorlage #${i + 1}: ungültige ID`);
    if (seen.has(p.id)) throw new Error(`Vorlage "${p.id}" doppelt`);
    seen.add(p.id);
    const name = checkText(p.name, LABEL_MAX);
    const description = checkText(p.description, 200);
    if (typeof name !== 'string' || typeof description !== 'string') throw new Error(`Vorlage "${p.id}": Name oder Beschreibung ungültig`);
    if (!Array.isArray(p.source) || !p.source.length || !p.source.every((s) => typeof s === 'string' && typeof sources[s] === 'string')) {
      throw new Error(`Vorlage "${p.id}": Quelle fehlt oder ist unbekannt`);
    }
    if (!Array.isArray(p.buttons) || !p.buttons.length || p.buttons.length > MAX_BUTTONS) throw new Error(`Vorlage "${p.id}": 1 bis ${MAX_BUTTONS} Buttons`);
    const buttons = p.buttons.map((b, j) => {
      try {
        const f = checkButtonFields(b, hasIcon);
        if (!f.icon) throw new Error('Symbol fehlt');
        if (customShapeId(f.shape)) throw new Error('Vorlagen haben nur Standardformen');
        return f as PresetButton;
      } catch (err) {
        throw new Error(`Vorlage "${p.id}", Button #${j + 1}: ${(err as Error).message}`);
      }
    });
    return { id: p.id, name, description, source: p.source.map((s) => sources[s as string] as string), buttons };
  });
}

/** Gleicher Button wie ein vorhandener: gleiche Spiel-Aktion, oder gleiche Taste, wenn einer ohne Aktion ist. */
export function isDuplicate(a: { key: string; action?: string }, b: { key: string; action?: string }): boolean {
  if (a.action && b.action) return a.action === b.action;
  return a.key === b.key;
}

export interface PresetResult {
  added: string[];
  removed: string[];
  /** Beschriftungen der übersprungenen Buttons (schon vorhanden oder kein Platz). */
  skipped: string[];
}

export interface ButtonStore {
  /** Buttons des laufenden Profils (Reihenfolge = Anlage). */
  list(): Button[];
  /** Buttons eines bestimmten Profils (z. B. um Anordnungen beider Profile zu prüfen). */
  listOf(profile: ProfileId): Button[];
  get(id: string): Button | undefined;
  /** Neuer Button (ID vom Server). Wirft ButtonError (400, 409 bei zu vielen). */
  create(raw: unknown): Button;
  /** Felder ändern. Wirft ButtonError (400, 404). */
  update(id: string, raw: unknown): Button;
  /** Wie update, speichert aber erst mit commit() (vorher prüfen, ob die neue Form Platz hat). */
  prepareUpdate(id: string, raw: unknown): { before: Button; after: Button; commit(): Button };
  /** Löscht den Button für alle Geräte. false, wenn es ihn nicht gab. */
  remove(id: string): boolean;
  /** Vorlage anwenden: replace ersetzt alle Buttons, add ergänzt fehlende. */
  applyPreset(preset: Preset, mode: 'replace' | 'add'): PresetResult;
}

export function createButtonStore(opts: {
  dataDir: string;
  profile: () => ProfileId;
  /** Buttons aus der Config (modules.controls.buttons): gelten, solange es keine Datei gibt. */
  seed: unknown;
  hasIcon: (name: string) => boolean;
  /** Gibt es die eigene Form (Bibliothek, shapes.ts)? Geprüft beim Anlegen und Ändern, nicht beim Laden. */
  hasShape?: (id: string) => boolean;
  warn: (msg: string) => void;
  /** Zufall für neue IDs (Tests). */
  random?: (n: number) => Uint8Array;
}): ButtonStore {
  const profileId = (): 'live' | 'ptu' => (opts.profile() === 'ptu' ? 'ptu' : 'live');
  const fileOf = (p: string) => join(opts.dataDir, `buttons-${p}.json`);
  const random = opts.random ?? ((n: number) => randomBytes(n));
  const cache = new Map<string, Button[]>();

  /** Liest eine Button-Datei. Wirft, wenn sie nicht nutzbar ist (dann gilt die Sicherung). */
  function read(file: string, warn = opts.warn): Button[] {
    const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (!isObject(raw) || raw.version !== FILE_VERSION) throw new Error(`version muss ${FILE_VERSION} sein`);
    if (!Array.isArray(raw.buttons)) throw new Error('buttons ist keine Liste');
    return parseList(raw.buttons, opts.hasIcon, warn, file);
  }

  function load(p: string): Button[] {
    const file = fileOf(p);
    const bak = `${file}.bak`;
    for (const f of [file, bak]) {
      if (!existsSync(f)) continue;
      try {
        return read(f);
      } catch (err) {
        opts.warn(`${f} ist nicht nutzbar (${(err as Error).message})${f === file ? ', versuche die Sicherung' : ''}.`);
      }
    }
    if (existsSync(file) || existsSync(bak)) opts.warn('Keine nutzbare Button-Datei, es gelten die Buttons aus der Config.');
    return parseList(opts.seed ?? [], opts.hasIcon, opts.warn, 'Config modules.controls.buttons');
  }

  function listFor(p: 'live' | 'ptu'): Button[] {
    let list = cache.get(p);
    if (!list) cache.set(p, (list = load(p)));
    return list;
  }
  const current = () => listFor(profileId());
  const strict = { hasShape: opts.hasShape };

  /** Speichert atomar; der vorige lesbare Stand bleibt als .bak. Erst danach gilt die neue Liste. */
  function save(list: Button[]): void {
    const p = profileId();
    const file = fileOf(p);
    mkdirSync(opts.dataDir, { recursive: true });
    if (existsSync(file)) {
      // Nur einen nutzbaren Stand sichern (wie canvas.ts): gültiges JSON reicht nicht (z. B. Version einer neueren
      // App oder buttons keine Liste), sonst ginge die gute Sicherung verloren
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
    writeFileSync(tmp, JSON.stringify({ version: FILE_VERSION, updatedAt: new Date().toISOString(), buttons: list.map(toFile) }, null, 2));
    renameSync(tmp, file);
    cache.set(p, list);
  }

  function newId(taken: Iterable<Button>): string {
    const ids = new Set([...taken].map((b) => b.id));
    const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
    for (;;) {
      const id = `b-${[...random(8)].map((v) => abc[v % abc.length]).join('')}`;
      if (!ids.has(id)) return id;
    }
  }

  function prepareUpdate(id: string, raw: unknown) {
    const list = current();
    const i = list.findIndex((b) => b.id === id);
    if (i < 0) throw new ButtonError('Unbekannter Button', 404);
    const f = checkButtonFields(raw, opts.hasIcon, { partial: true, ...strict });
    const merged: Record<string, unknown> = { ...toDef(list[i]) };
    for (const [k, v] of Object.entries(f)) {
      if (v === null) delete merged[k];
      else merged[k] = v;
    }
    const b = build(id, merged as Partial<Fields>);
    return {
      before: list[i],
      after: b,
      commit() {
        save(current().map((o) => (o.id === id ? b : o)));
        return b;
      },
    };
  }

  return {
    list: () => current().slice(),
    listOf: (p) => listFor(p === 'ptu' ? 'ptu' : 'live').slice(),
    get: (id) => current().find((b) => b.id === id),
    create(raw) {
      const list = current();
      const f = checkButtonFields(raw, opts.hasIcon, strict);
      if (list.length >= MAX_BUTTONS) throw new ButtonError(`Höchstens ${MAX_BUTTONS} Buttons je Profil`, 409);
      const b = build(newId(list), f);
      save([...list, b]);
      return b;
    },
    update(id, raw) {
      return prepareUpdate(id, raw).commit();
    },
    prepareUpdate,
    remove(id) {
      const list = current();
      if (!list.some((b) => b.id === id)) return false;
      save(list.filter((b) => b.id !== id));
      return true;
    },
    applyPreset(preset, mode) {
      const old = current();
      const result: PresetResult = { added: [], removed: [], skipped: [] };
      const next: Button[] = mode === 'replace' ? [] : old.slice();
      if (mode === 'replace') result.removed = old.map((b) => b.id);
      for (const pb of preset.buttons) {
        if (next.some((b) => isDuplicate(b, pb)) || next.length >= MAX_BUTTONS) {
          result.skipped.push(pb.label);
          continue;
        }
        const b = build(newId([...old, ...next]), pb);
        next.push(b);
        result.added.push(b.id);
      }
      save(next);
      return result;
    },
  };
}
