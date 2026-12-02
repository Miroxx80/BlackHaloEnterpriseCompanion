// Schiffserkennung: Klassenname aus der Telemetrie -> Größenklasse und Bild. Das Bild kommt aus data/ships/index.json,
// neue Bilder brauchen keine Codeänderung. Fehlt ein Bild, gilt der eigene Umriss der Größenklasse.
import { existsSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ShipInfo, ShipSizeClass } from '../../../core/types.js';
import type { ShipState } from './model.js';

export const SIZE_CLASSES: readonly ShipSizeClass[] = ['snub', 'small', 'medium', 'large', 'capital'];
const IMAGE_RE = /^[A-Za-z0-9_\-/]+\.(svg|png|webp|jpg)$/;
const URL_BASE = '/modules/controls/ships/';

export interface ShipEntry { size: ShipSizeClass; image: string | null; label?: string; source?: string; license?: string }
export interface ShipIndex { outlines: Record<ShipSizeClass, string>; ships: Record<string, ShipEntry> }

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Pfad relativ zu ui/ships; null bei unsicherem Pfad oder fehlender Datei. */
function checkImage(path: unknown, uiDir: string, what: string, warn: (m: string) => void): string | null {
  if (typeof path !== 'string' || !IMAGE_RE.test(path) || path.split('/').some((p) => p === '..' || p === '') || path.startsWith('/')) {
    warn(`Schiffsindex: ${what}: ungültiger Bildpfad.`);
    return null;
  }
  if (!existsSync(join(uiDir, path))) {
    warn(`Schiffsindex: ${what}: Datei ${path} fehlt, es gilt der Umriss.`);
    return null;
  }
  return path;
}

export function parseShipIndex(raw: unknown, uiDir: string, warn: (m: string) => void = () => {}): ShipIndex {
  const outlines = {} as Record<ShipSizeClass, string>;
  const rawOutlines = isObj(raw) && isObj(raw.outlines) ? raw.outlines : {};
  for (const s of SIZE_CLASSES) {
    outlines[s] = checkImage(rawOutlines[s], uiDir, `Umriss ${s}`, warn) ?? `outlines/${s}.svg`;
  }
  const ships: Record<string, ShipEntry> = {};
  const rawShips = isObj(raw) && isObj(raw.ships) ? raw.ships : {};
  for (const [key, val] of Object.entries(rawShips)) {
    if (!isObj(val) || !SIZE_CLASSES.includes(val.size as ShipSizeClass)) {
      warn(`Schiffsindex: ${key}: ungültige Größenklasse, Eintrag ignoriert.`);
      continue;
    }
    const entry: ShipEntry = {
      size: val.size as ShipSizeClass,
      image: val.image === null || val.image === undefined ? null : checkImage(val.image, uiDir, key, warn),
    };
    if (typeof val.label === 'string') entry.label = val.label;
    if (typeof val.source === 'string') entry.source = val.source;
    if (typeof val.license === 'string') entry.license = val.license;
    ships[key] = entry;
  }
  return { outlines, ships };
}

export function loadShipIndex(file: string, uiDir: string, warn: (m: string) => void = () => {}): ShipIndex {
  let raw: unknown = null;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    warn(`Schiffsindex ${file} nicht lesbar (${(err as Error).message}), nur Umrisse.`);
  }
  return parseShipIndex(raw, uiDir, warn);
}

function lookup(key: string, index: ShipIndex): { key: string; entry: ShipEntry } | null {
  const names = Object.keys(index.ships);
  if (index.ships[key]) return { key, entry: index.ships[key]! };
  const lower = key.toLowerCase();
  const ci = names.find((n) => n.toLowerCase() === lower);
  if (ci) return { key: ci, entry: index.ships[ci]! };
  let best: string | null = null;
  for (const n of names) {
    if (lower.startsWith(`${n.toLowerCase()}_`) && (best === null || n.length > best.length)) best = n;
  }
  return best ? { key: best, entry: index.ships[best]! } : null;
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

export function resolveShip(state: ShipState, index: ShipIndex): ShipInfo | null {
  const className = str(state['vehicle.className']);
  const name = str(state['vehicle.name']);
  const manufacturer = str(state['vehicle.manufacturer']);
  const wanted = className || name;
  if (!wanted) return null;
  const hit = lookup(wanted, index);
  const label = [manufacturer, name].filter(Boolean).join(' ') || hit?.entry.label || hit?.key || wanted;
  if (!hit) return { key: wanted, label, size: null, image: URL_BASE + index.outlines.medium, known: false };
  const info: ShipInfo = {
    key: hit.key,
    label,
    size: hit.entry.size,
    image: URL_BASE + (hit.entry.image ?? index.outlines[hit.entry.size]),
    known: true,
  };
  if (hit.entry.source) info.source = hit.entry.source;
  if (hit.entry.license) info.license = hit.entry.license;
  return info;
}
