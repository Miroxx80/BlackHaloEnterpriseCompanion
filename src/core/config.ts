import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isObject } from './json.js';
import { isValidToken, TOKEN_RULE } from './token.js';
import type { AppConfig } from './types.js';

type Json = Record<string, unknown>;

function deepMerge(base: Json, over: Json): Json {
  const out: Json = { ...base };
  for (const [k, v] of Object.entries(over)) {
    out[k] = isObject(v) && isObject(out[k]) ? deepMerge(out[k] as Json, v) : v;
  }
  return out;
}

function readJson(path: string): Json {
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as Json;
  } catch {
    // Ohne die Meldung von JSON.parse: Sie zitiert einen Ausschnitt der Datei, darin können Passphrase oder Token stehen
    throw new Error(`Config-Datei ${path} ist nicht lesbar oder kein gültiges JSON`);
  }
}

/** Module der lokalen Config, deren `enabled` kein Boolean ist (z. B. "false", 0, null). */
function badSwitchIds(local: Json): string[] {
  if (!isObject(local.modules)) return [];
  return Object.entries(local.modules)
    .filter(([, m]) => isObject(m) && 'enabled' in m && typeof m.enabled !== 'boolean')
    .map(([id]) => id);
}

/**
 * Lokale Config ohne ungültige Modul-Schalter: Ein Wert wie "false" würde sonst den Schalter aus den Einstellungen
 * überschreiben, das Modul liefe (der Lader prüft auf === false), die Seite zeigte aber den Schalter der Einstellungen.
 */
function withoutBadSwitches(local: Json): Json {
  const bad = badSwitchIds(local);
  if (!bad.length) return local;
  const modules = { ...(local.modules as Json) };
  for (const id of bad) {
    const { enabled: _ignored, ...rest } = modules[id] as Json;
    modules[id] = rest;
  }
  return { ...local, modules };
}

/** Für die Warnung beim Start: Module mit ungültigem Schalter in der lokalen Config (werden ignoriert). */
export function invalidLocalSwitches(localConfigPath: string): string[] {
  try {
    return badSwitchIds(readJson(localConfigPath));
  } catch {
    return [];
  }
}

/**
 * Reihenfolge (spätere gewinnen):
 * config/default.json -> Profil (aktives Profil aus data/core/settings.json, nur Companion)
 * -> lokale Config (nicht im Git) -> Umgebungsvariablen -> overrides
 *
 * Die lokale Config liegt standardmäßig unter config/local.json. Die Desktop-App legt sie
 * unter %APPDATA%\BlackHalo\config\local.json ab, weil der Installationsordner nicht beschreibbar ist.
 */
export function loadConfig(
  rootDir: string,
  overrides: Json = {},
  localConfigPath = join(rootDir, 'config', 'local.json'),
  layers: { profileModules?: Record<string, unknown> } = {},
): AppConfig {
  let cfg = readJson(join(rootDir, 'config', 'default.json'));
  if (layers.profileModules) cfg = deepMerge(cfg, { modules: layers.profileModules });
  cfg = deepMerge(cfg, withoutBadSwitches(readJson(localConfigPath)));

  const env: Json = {};
  if (process.env.BH_ROLE) env.role = process.env.BH_ROLE;
  if (process.env.BH_PORT) env.server = { port: Number(process.env.BH_PORT) };
  if (process.env.BH_TOKEN) env.security = { token: process.env.BH_TOKEN };
  cfg = deepMerge(cfg, env);
  cfg = deepMerge(cfg, overrides);

  const role = cfg.role;
  if (role !== 'companion' && role !== 'hub') {
    throw new Error(`Ungültige role "${String(role)}" (erlaubt: companion, hub)`);
  }
  const server = cfg.server as Json | undefined;
  const port = server?.port;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Ungültiger server.port "${String(port)}" (erlaubt: 0 bis 65535)`);
  }
  if (typeof server?.host !== 'string' || server.host === '') {
    throw new Error('server.host fehlt');
  }
  const security = cfg.security as Json | undefined;
  if (security?.token !== undefined && typeof security.token !== 'string') {
    throw new Error('security.token muss ein String sein');
  }
  if (typeof security?.token === 'string' && security.token !== '' && !isValidToken(security.token)) {
    throw new Error(`security.token enthält ungültige Zeichen. Erlaubt: ${TOKEN_RULE}`);
  }
  if (!isObject(cfg.security)) cfg.security = { token: '' };
  if (!isObject(cfg.modules)) cfg.modules = {};
  return cfg as unknown as AppConfig;
}

/** Modul-Schalter, die der Nutzer in der lokalen Config gesetzt hat (`modules.<id>.enabled` als Boolean). Fehlende oder kaputte Datei: leer. */
export function localModuleSwitches(localConfigPath: string): Record<string, boolean> {
  let local: Json;
  try {
    local = readJson(localConfigPath);
  } catch {
    return {};
  }
  const out: Record<string, boolean> = {};
  if (!isObject(local.modules)) return out;
  for (const [id, m] of Object.entries(local.modules)) {
    if (isObject(m) && typeof m.enabled === 'boolean') out[id] = m.enabled;
  }
  return out;
}

/**
 * Schalter für experimentelle Funktionen aus der lokalen Config (`"experimental": { "enabled": true }`). enabled nur,
 * wenn true/false dasteht; invalid, wenn dort etwas anderes steht (wird mit Warnung ignoriert).
 */
export function localExperimental(localConfigPath: string): { enabled?: boolean; invalid: boolean } {
  let local: Json;
  try {
    local = readJson(localConfigPath);
  } catch {
    return { invalid: false };
  }
  const ex = local.experimental;
  if (ex === undefined) return { invalid: false };
  if (isObject(ex) && typeof ex.enabled === 'boolean') return { enabled: ex.enabled, invalid: false };
  return { invalid: !(isObject(ex) && !('enabled' in ex)) };
}
