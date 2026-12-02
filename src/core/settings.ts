import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type {
  ControlsDriver,
  CoreSettingsService,
  LanguagePack,
  Logger,
  ProfileId,
  ProfilePatch,
  ProfileSettings,
  ProfileView,
  ResolvedProfile,
  Role,
  SettingsFile,
  TelemetrySettings,
  TelemetrySourceKind,
} from './types.js';

export const CHANNELS: Record<
  ProfileId,
  { label: string; channelFolder: string; dataVersion: string; languagePacks: LanguagePack[]; drivers: ControlsDriver[]; telemetrySources: TelemetrySourceKind[] }
> = {
  live: { label: 'LIVE', channelFolder: 'LIVE', dataVersion: '4.10', languagePacks: ['standard', 'starstrings'], drivers: ['keys'], telemetrySources: ['off'] },
  ptu: { label: 'PTU', channelFolder: 'PTU', dataVersion: '5.0', languagePacks: ['standard'], drivers: ['game-action', 'keys'], telemetrySources: ['off', 'grpc', 'mock'] },
};

const PROFILE_IDS = Object.keys(CHANNELS) as ProfileId[];
const DEFAULT_GRPC_PORT = 2942;

export const DEFAULT_SETTINGS: SettingsFile = {
  version: 1,
  activeProfile: 'live',
  profiles: {
    live: { languagePack: 'standard', modules: { controls: { enabled: false, telemetry: { source: 'off' } } } },
    ptu: {
      languagePack: 'standard',
      modules: { controls: { enabled: true, driver: 'game-action', telemetry: { source: 'grpc', grpc: { port: DEFAULT_GRPC_PORT } } } },
    },
  },
};

export const RESTART_REQUIRED: Record<'languagePack' | 'controls.enabled' | 'controls.driver' | 'controls.telemetry', boolean> = {
  languagePack: false,
  'controls.enabled': true,
  'controls.driver': true,
  'controls.telemetry': true,
};

/** Eingabefehler (HTTP 400). */
export class SettingsError extends Error {}

/** Nur die Werte, die der Nutzer selbst gesetzt hat (flach; in der Datei verschachtelt wie ProfileSettings). */
interface UserValues {
  languagePack?: LanguagePack;
  enabled?: boolean;
  driver?: ControlsDriver;
  source?: TelemetrySourceKind;
  port?: number;
}
type UserProfiles = Record<ProfileId, UserValues>;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isPort = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 65535;
const emptyUser = (): UserProfiles => ({ live: {}, ptu: {} });

/** Gültige Felder eines Profils aus unbekannten Rohdaten; alles andere fällt weg. */
function pickUser(id: ProfileId, raw: unknown): UserValues {
  const out: UserValues = {};
  if (!isObj(raw)) return out;
  const ch = CHANNELS[id];
  if (typeof raw.languagePack === 'string' && (ch.languagePacks as string[]).includes(raw.languagePack)) out.languagePack = raw.languagePack as LanguagePack;
  const controls = isObj(raw.modules) && isObj(raw.modules.controls) ? raw.modules.controls : {};
  if (typeof controls.enabled === 'boolean') out.enabled = controls.enabled;
  if (typeof controls.driver === 'string' && (ch.drivers as string[]).includes(controls.driver)) out.driver = controls.driver as ControlsDriver;
  const tel = isObj(controls.telemetry) ? controls.telemetry : {};
  if (typeof tel.source === 'string' && (ch.telemetrySources as string[]).includes(tel.source)) out.source = tel.source as TelemetrySourceKind;
  if (DEFAULT_SETTINGS.profiles[id].modules.controls.telemetry.grpc && isObj(tel.grpc) && isPort(tel.grpc.port)) out.port = tel.grpc.port;
  return out;
}

function parseFile(raw: unknown): { activeProfile: ProfileId; user: UserProfiles } {
  const user = emptyUser();
  if (!isObj(raw) || raw.version !== 1) return { activeProfile: 'live', user };
  const profiles = isObj(raw.profiles) ? raw.profiles : {};
  for (const id of PROFILE_IDS) user[id] = pickUser(id, profiles[id]);
  const active = typeof raw.activeProfile === 'string' && (PROFILE_IDS as string[]).includes(raw.activeProfile) ? (raw.activeProfile as ProfileId) : 'live';
  return { activeProfile: active, user };
}

/** Standardwerte des Profils mit den Nutzerwerten überlagert. */
function resolveProfile(id: ProfileId, u: UserValues): ProfileSettings {
  const def = DEFAULT_SETTINGS.profiles[id].modules.controls;
  const telemetry: TelemetrySettings = { source: u.source ?? def.telemetry.source };
  if (def.telemetry.grpc) telemetry.grpc = { port: u.port ?? def.telemetry.grpc.port };
  const controls: ProfileSettings['modules']['controls'] = { enabled: u.enabled ?? def.enabled, telemetry };
  const driver = u.driver ?? def.driver;
  if (driver) controls.driver = driver;
  return { languagePack: u.languagePack ?? DEFAULT_SETTINGS.profiles[id].languagePack, modules: { controls } };
}

function resolveAll(activeProfile: ProfileId, user: UserProfiles): SettingsFile {
  return { version: 1, activeProfile, profiles: { live: resolveProfile('live', user.live), ptu: resolveProfile('ptu', user.ptu) } };
}

export function sanitizeSettings(raw: unknown): SettingsFile {
  const { activeProfile, user } = parseFile(raw);
  return resolveAll(activeProfile, user);
}

/** Sparse-Form für die Datei (nur Nutzerwerte, verschachtelt). */
function toFileProfile(u: UserValues): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (u.languagePack !== undefined) out.languagePack = u.languagePack;
  const controls: Record<string, unknown> = {};
  if (u.enabled !== undefined) controls.enabled = u.enabled;
  if (u.driver !== undefined) controls.driver = u.driver;
  const tel: Record<string, unknown> = {};
  if (u.source !== undefined) tel.source = u.source;
  if (u.port !== undefined) tel.grpc = { port: u.port };
  if (Object.keys(tel).length) controls.telemetry = tel;
  if (Object.keys(controls).length) out.modules = { controls };
  return out;
}

function checkKeys(obj: Record<string, unknown>, allowed: string[], where: string): void {
  const unknown = Object.keys(obj).filter((k) => !allowed.includes(k));
  if (unknown.length) throw new SettingsError(`Unbekannte Einstellung${unknown.length > 1 ? 'en' : ''} in ${where}: ${unknown.join(', ')}`);
}

/** Prüft einen Patch strikt und liefert die flachen Werte; wirft SettingsError. */
function validatePatch(id: ProfileId, patch: unknown): UserValues {
  const ch = CHANNELS[id];
  if (!isObj(patch)) throw new SettingsError('Erwartet ein Objekt mit Einstellungen');
  checkKeys(patch, ['languagePack', 'modules'], 'Profil');
  const out: UserValues = {};
  if ('languagePack' in patch) {
    const v = patch.languagePack;
    if (typeof v !== 'string' || !(ch.languagePacks as string[]).includes(v)) throw new SettingsError(`Sprachpaket "${String(v)}" ist unter ${ch.label} nicht erlaubt`);
    out.languagePack = v as LanguagePack;
  }
  if ('modules' in patch) {
    const m = patch.modules;
    if (!isObj(m)) throw new SettingsError('modules muss ein Objekt sein');
    checkKeys(m, ['controls'], 'modules');
    if ('controls' in m) {
      const c = m.controls;
      if (!isObj(c)) throw new SettingsError('modules.controls muss ein Objekt sein');
      checkKeys(c, ['enabled', 'driver', 'telemetry'], 'modules.controls');
      if ('enabled' in c) {
        if (typeof c.enabled !== 'boolean') throw new SettingsError('enabled muss true oder false sein');
        out.enabled = c.enabled;
      }
      if ('driver' in c) {
        if (typeof c.driver !== 'string' || !(ch.drivers as string[]).includes(c.driver)) throw new SettingsError(`Treiber "${String(c.driver)}" ist unter ${ch.label} nicht erlaubt`);
        out.driver = c.driver as ControlsDriver;
      }
      if ('telemetry' in c) {
        const t = c.telemetry;
        if (!isObj(t)) throw new SettingsError('telemetry muss ein Objekt sein');
        checkKeys(t, ['source', 'grpc'], 'telemetry');
        if ('source' in t) {
          if (typeof t.source !== 'string' || !(ch.telemetrySources as string[]).includes(t.source)) throw new SettingsError(`Telemetrie-Quelle "${String(t.source)}" ist unter ${ch.label} nicht erlaubt`);
          out.source = t.source as TelemetrySourceKind;
        }
        if ('grpc' in t) {
          const g = t.grpc;
          if (!isObj(g)) throw new SettingsError('grpc muss ein Objekt sein');
          checkKeys(g, ['port'], 'grpc');
          if ('port' in g) {
            if (!ch.telemetrySources.includes('grpc')) throw new SettingsError(`gRPC-Port gibt es unter ${ch.label} nicht`);
            if (!isPort(g.port)) throw new SettingsError('Port muss eine ganze Zahl von 1 bis 65535 sein');
            out.port = g.port;
          }
        }
      }
    }
  }
  return out;
}

function changedKeys(a: ProfileSettings, b: ProfileSettings): (keyof typeof RESTART_REQUIRED)[] {
  const ca = a.modules.controls;
  const cb = b.modules.controls;
  const out: (keyof typeof RESTART_REQUIRED)[] = [];
  if (a.languagePack !== b.languagePack) out.push('languagePack');
  if (ca.enabled !== cb.enabled) out.push('controls.enabled');
  if (ca.driver !== cb.driver) out.push('controls.driver');
  if (JSON.stringify(ca.telemetry) !== JSON.stringify(cb.telemetry)) out.push('controls.telemetry');
  return out;
}

export function createCoreSettings(opts: {
  role: Role;
  file: string;
  localSwitches: Record<string, boolean>;
  requestRestart?: () => void;
  restartDelayMs?: number;
  log: Logger;
}): { service: CoreSettingsService; moduleLayer(): Record<string, Record<string, unknown>> } {
  const { role, file, localSwitches, requestRestart, log } = opts;
  const companion = role === 'companion';
  let state = { activeProfile: 'live' as ProfileId, user: emptyUser() };
  if (companion && existsSync(file)) {
    try {
      state = parseFile(JSON.parse(readFileSync(file, 'utf8')));
    } catch (err) {
      log.warn(`${file} ist kein gültiges JSON, Einstellungen auf Standard: ${(err as Error).message}`);
    }
  }
  const running: ProfileId = state.activeProfile;
  const listeners = new Set<(p: ResolvedProfile) => void>();
  const bootId = randomUUID();
  let restartScheduled = false;
  const scheduleRestart = (): boolean => {
    if (!requestRestart) return false;
    if (!restartScheduled) {
      restartScheduled = true;
      setTimeout(requestRestart, opts.restartDelayMs ?? 100);
    }
    return true;
  };

  const resolved = () => resolveAll(state.activeProfile, state.user);

  function get(): ResolvedProfile {
    const p = resolveAll(running, state.user).profiles[running];
    const ch = CHANNELS[running];
    return structuredClone({
      profile: running,
      label: ch.label,
      channelFolder: ch.channelFolder,
      dataVersion: ch.dataVersion,
      languagePack: p.languagePack,
      telemetry: p.modules.controls.telemetry,
    });
  }

  /** Atomar schreiben, erst danach den Zustand übernehmen. */
  function commit(next: { activeProfile: ProfileId; user: UserProfiles }): void {
    const data = {
      version: 1,
      activeProfile: next.activeProfile,
      profiles: { live: toFileProfile(next.user.live), ptu: toFileProfile(next.user.ptu) },
    };
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(data, null, 2));
    renameSync(tmp, file);
    state = next;
    for (const fn of listeners) {
      try {
        fn(get());
      } catch (err) {
        log.warn(`Einstellungen: Listener fehlgeschlagen: ${(err as Error).message}`);
      }
    }
  }

  const requireCompanion = () => {
    if (!companion) throw new SettingsError('Einstellungen gibt es nur auf dem Companion');
  };
  const parseId = (id: string): ProfileId => {
    if (!(PROFILE_IDS as string[]).includes(id)) throw new SettingsError(`Unbekanntes Profil: ${id}`);
    return id as ProfileId;
  };

  const service: CoreSettingsService = {
    get,
    profiles() {
      const all = resolved();
      const profiles: ProfileView[] = PROFILE_IDS.map((id) => {
        const ch = CHANNELS[id];
        const p = all.profiles[id];
        const local = localSwitches.controls;
        return {
          id,
          label: ch.label,
          channelFolder: ch.channelFolder,
          dataVersion: ch.dataVersion,
          languagePack: p.languagePack,
          languagePacks: [...ch.languagePacks],
          drivers: [...ch.drivers],
          telemetrySources: [...ch.telemetrySources],
          modules: {
            controls: {
              enabled: typeof local === 'boolean' ? local : p.modules.controls.enabled,
              enabledSource: typeof local === 'boolean' ? 'local' : 'profile',
              driver: p.modules.controls.driver ?? 'keys',
              telemetry: structuredClone(p.modules.controls.telemetry),
            },
          },
        };
      });
      return { bootId, active: state.activeProfile, running, restartAvailable: !!requestRestart && companion, current: get(), profiles };
    },
    update(profileId, patch: ProfilePatch) {
      requireCompanion();
      const id = parseId(profileId);
      const values = validatePatch(id, patch);
      const before = resolveProfile(id, state.user[id]);
      const user: UserProfiles = { live: { ...state.user.live }, ptu: { ...state.user.ptu } };
      user[id] = { ...user[id], ...values };
      const after = resolveProfile(id, user[id]);
      commit({ activeProfile: state.activeProfile, user });
      const needed = id === running && changedKeys(before, after).some((k) => RESTART_REQUIRED[k]);
      return { restart: needed && scheduleRestart() };
    },
    switchProfile(idRaw) {
      requireCompanion();
      const id = parseId(idRaw);
      commit({ activeProfile: id, user: state.user });
      if (id !== running) scheduleRestart();
      return { restart: restartScheduled };
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };

  return {
    service,
    moduleLayer: () => (companion ? structuredClone(resolveAll(running, state.user).profiles[running].modules) : {}),
  };
}
