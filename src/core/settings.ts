import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isObject } from './json.js';
import {
  DEFAULT_GRPC_PORT,
  type ControlsDriver,
  type CoreSettingsService,
  type GeneralPatch,
  type GeneralSettings,
  type LanguagePack,
  type Logger,
  type ProfileId,
  type ProfilePatch,
  type ProfileSettings,
  type ProfileView,
  type ResolvedProfile,
  type Role,
  type SettingsFile,
  type TelemetrySettings,
  type TelemetrySourceKind,
} from './types.js';

const CHANNELS: Record<
  ProfileId,
  { label: string; dataVersion: string; languagePacks: LanguagePack[]; drivers: ControlsDriver[]; telemetrySources: TelemetrySourceKind[] }
> = {
  live: { label: 'LIVE', dataVersion: '4.10', languagePacks: ['standard', 'starstrings'], drivers: ['keys'], telemetrySources: ['off'] },
  ptu: { label: 'PTU', dataVersion: '5.0', languagePacks: ['standard'], drivers: ['game-action', 'keys'], telemetrySources: ['off', 'grpc'] },
};

const PROFILE_IDS = Object.keys(CHANNELS) as ProfileId[];

/**
 * Standardwerte je Profil. Auf dem Companion die einzige Quelle für diese Werte: Die Profil-Schicht liegt in
 * loadConfig über config/default.json, deshalb stehen controls.enabled, telemetry.source und der Port dort nicht.
 * Allgemein (für alle Profile gleich): Das Dev-Modul ist aus, bis der Nutzer es in den Einstellungen einschaltet.
 */
const DEFAULT_SETTINGS: SettingsFile = {
  version: 1,
  activeProfile: 'live',
  profiles: {
    live: { languagePack: 'standard', modules: { controls: { enabled: false, telemetry: { source: 'off' } } } },
    ptu: {
      languagePack: 'standard',
      modules: { controls: { enabled: true, driver: 'game-action', telemetry: { source: 'grpc', grpc: { port: DEFAULT_GRPC_PORT } } } },
    },
  },
  general: { dev: { enabled: false } },
};

const RESTART_REQUIRED: Record<'languagePack' | 'controls.enabled' | 'controls.driver' | 'controls.telemetry', boolean> = {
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
/** Allgemeine Werte, die der Nutzer selbst gesetzt hat (in der Datei unter "general"). */
interface UserGeneral {
  /** general.dev.enabled */
  devEnabled?: boolean;
}
interface State {
  activeProfile: ProfileId;
  user: UserProfiles;
  general: UserGeneral;
}

const isPort = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 65535;
const emptyUser = (): UserProfiles => ({ live: {}, ptu: {} });

/** Gültige Felder eines Profils aus unbekannten Rohdaten; alles andere fällt weg. */
function pickUser(id: ProfileId, raw: unknown): UserValues {
  const out: UserValues = {};
  if (!isObject(raw)) return out;
  const ch = CHANNELS[id];
  if (typeof raw.languagePack === 'string' && (ch.languagePacks as string[]).includes(raw.languagePack)) out.languagePack = raw.languagePack as LanguagePack;
  const modules = isObject(raw.modules) ? raw.modules : {};
  const controls = isObject(modules.controls) ? modules.controls : {};
  if (typeof controls.enabled === 'boolean') out.enabled = controls.enabled;
  if (typeof controls.driver === 'string' && (ch.drivers as string[]).includes(controls.driver)) out.driver = controls.driver as ControlsDriver;
  const tel = isObject(controls.telemetry) ? controls.telemetry : {};
  if (typeof tel.source === 'string' && (ch.telemetrySources as string[]).includes(tel.source)) out.source = tel.source as TelemetrySourceKind;
  if (DEFAULT_SETTINGS.profiles[id].modules.controls.telemetry.grpc && isObject(tel.grpc) && isPort(tel.grpc.port)) out.port = tel.grpc.port;
  return out;
}

/** Steht in settings.json noch die entfernte Telemetrie-Quelle "mock" (bis 0.3.3)? */
function legacyMockSource(raw: unknown): boolean {
  if (!isObject(raw) || !isObject(raw.profiles)) return false;
  return Object.values(raw.profiles).some((p) => {
    const m = isObject(p) && isObject(p.modules) ? p.modules : null;
    const c = m && isObject(m.controls) ? m.controls : null;
    const t = c && isObject(c.telemetry) ? c.telemetry : null;
    return t?.source === 'mock';
  });
}

/**
 * Dev-Schalter aus der Datei. Kurzzeitig stand er je Profil unter profiles.<id>.modules.dev.enabled; fehlt
 * general.dev.enabled, gilt von dort: an, wenn er in irgendeinem Profil an war. Gespeichert wird nur noch "general".
 */
function pickGeneral(raw: Record<string, unknown>, profiles: Record<string, unknown>): { general: UserGeneral; migrated: boolean } {
  const g = isObject(raw.general) ? raw.general : {};
  const dev = isObject(g.dev) ? g.dev : {};
  if (typeof dev.enabled === 'boolean') return { general: { devEnabled: dev.enabled }, migrated: false };
  const old = PROFILE_IDS.map((id) => {
    const p = profiles[id];
    const m = isObject(p) && isObject(p.modules) ? p.modules : null;
    const d = m && isObject(m.dev) ? m.dev : null;
    return d?.enabled;
  }).filter((v): v is boolean => typeof v === 'boolean');
  if (!old.length) return { general: {}, migrated: false };
  return { general: { devEnabled: old.includes(true) }, migrated: true };
}

function parseFile(raw: unknown): State & { migrated: boolean } {
  const user = emptyUser();
  if (!isObject(raw) || raw.version !== 1) return { activeProfile: 'live', user, general: {}, migrated: false };
  const profiles = isObject(raw.profiles) ? raw.profiles : {};
  for (const id of PROFILE_IDS) user[id] = pickUser(id, profiles[id]);
  const active = typeof raw.activeProfile === 'string' && (PROFILE_IDS as string[]).includes(raw.activeProfile) ? (raw.activeProfile as ProfileId) : 'live';
  const { general, migrated } = pickGeneral(raw, profiles);
  return { activeProfile: active, user, general, migrated };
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

function resolveGeneral(g: UserGeneral): GeneralSettings {
  return { dev: { enabled: g.devEnabled ?? DEFAULT_SETTINGS.general.dev.enabled } };
}

function resolveAll(s: State): SettingsFile {
  return {
    version: 1,
    activeProfile: s.activeProfile,
    profiles: { live: resolveProfile('live', s.user.live), ptu: resolveProfile('ptu', s.user.ptu) },
    general: resolveGeneral(s.general),
  };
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
  const modules: Record<string, unknown> = {};
  if (Object.keys(controls).length) modules.controls = controls;
  if (Object.keys(modules).length) out.modules = modules;
  return out;
}

function checkKeys(obj: Record<string, unknown>, allowed: string[], where: string): void {
  const unknown = Object.keys(obj).filter((k) => !allowed.includes(k));
  if (unknown.length) throw new SettingsError(`Unbekannte Einstellung${unknown.length > 1 ? 'en' : ''} in ${where}: ${unknown.join(', ')}`);
}

/** Prüft einen Patch strikt und liefert die flachen Werte; wirft SettingsError. */
function validatePatch(id: ProfileId, patch: unknown): UserValues {
  const ch = CHANNELS[id];
  if (!isObject(patch)) throw new SettingsError('Erwartet ein Objekt mit Einstellungen');
  checkKeys(patch, ['languagePack', 'modules'], 'Profil');
  const out: UserValues = {};
  if ('languagePack' in patch) {
    const v = patch.languagePack;
    if (typeof v !== 'string' || !(ch.languagePacks as string[]).includes(v)) throw new SettingsError(`Sprachpaket "${String(v)}" ist unter ${ch.label} nicht erlaubt`);
    out.languagePack = v as LanguagePack;
  }
  if ('modules' in patch) {
    const m = patch.modules;
    if (!isObject(m)) throw new SettingsError('modules muss ein Objekt sein');
    checkKeys(m, ['controls'], 'modules');
    if ('controls' in m) {
      const c = m.controls;
      if (!isObject(c)) throw new SettingsError('modules.controls muss ein Objekt sein');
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
        if (!isObject(t)) throw new SettingsError('telemetry muss ein Objekt sein');
        checkKeys(t, ['source', 'grpc'], 'telemetry');
        if ('source' in t) {
          if (typeof t.source !== 'string' || !(ch.telemetrySources as string[]).includes(t.source)) throw new SettingsError(`Telemetrie-Quelle "${String(t.source)}" ist unter ${ch.label} nicht erlaubt`);
          out.source = t.source as TelemetrySourceKind;
        }
        if ('grpc' in t) {
          const g = t.grpc;
          if (!isObject(g)) throw new SettingsError('grpc muss ein Objekt sein');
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

/** Prüft einen Patch der allgemeinen Einstellungen strikt; wirft SettingsError. */
function validateGeneralPatch(patch: unknown): UserGeneral {
  if (!isObject(patch)) throw new SettingsError('Erwartet ein Objekt mit Einstellungen');
  checkKeys(patch, ['dev'], 'Allgemein');
  const out: UserGeneral = {};
  if ('dev' in patch) {
    const d = patch.dev;
    if (!isObject(d)) throw new SettingsError('dev muss ein Objekt sein');
    checkKeys(d, ['enabled'], 'dev');
    if ('enabled' in d) {
      if (typeof d.enabled !== 'boolean') throw new SettingsError('enabled muss true oder false sein');
      out.devEnabled = d.enabled;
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
  let state: State = { activeProfile: 'live', user: emptyUser(), general: {} };
  if (companion && existsSync(file)) {
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8'));
      const { migrated, ...parsed } = parseFile(raw);
      state = parsed;
      // Kurzzeitig stand der Dev-Schalter je Profil; er gilt jetzt allgemein (beim nächsten Speichern unter "general").
      if (migrated) log.info(`Dev-Modul: Schalter je Profil übernommen als allgemeine Einstellung (${state.general.devEnabled ? 'an' : 'aus'})`);
      // Bis 0.3.3 gab es unter PTU die Telemetrie-Quelle "mock" ("Test", Tasten nur im Protokoll). Sie ist entfernt;
      // gespeichert fällt sie auf den Standard zurück (gRPC, mit Treiber game-action gehen Befehle wieder ans Spiel).
      if (legacyMockSource(raw)) log.warn('Telemetrie-Quelle "Test" (mock) gibt es nicht mehr: unter PTU gilt wieder der Standard (gRPC); Befehle mit dem Treiber "game-action" gehen ans Spiel.');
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

  const resolved = () => resolveAll(state);
  /** Dev-Schalter, wie er gilt: local.json vor settings.json. */
  const devView = (g: UserGeneral): { enabled: boolean; enabledSource: 'settings' | 'local' } => {
    const local = localSwitches.dev;
    return typeof local === 'boolean' ? { enabled: local, enabledSource: 'local' } : { enabled: resolveGeneral(g).dev.enabled, enabledSource: 'settings' };
  };

  function get(): ResolvedProfile {
    const p = resolveProfile(running, state.user[running]);
    const ch = CHANNELS[running];
    return { profile: running, label: ch.label, dataVersion: ch.dataVersion, languagePack: p.languagePack };
  }

  /** Atomar schreiben, erst danach den Zustand übernehmen. */
  function commit(next: State): void {
    const data: Record<string, unknown> = {
      version: 1,
      activeProfile: next.activeProfile,
      profiles: { live: toFileProfile(next.user.live), ptu: toFileProfile(next.user.ptu) },
    };
    if (next.general.devEnabled !== undefined) data.general = { dev: { enabled: next.general.devEnabled } };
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
      return {
        bootId,
        active: state.activeProfile,
        running,
        restartAvailable: !!requestRestart && companion,
        current: get(),
        profiles,
        general: { dev: devView(state.general) },
      };
    },
    update(profileId, patch: ProfilePatch) {
      requireCompanion();
      const id = parseId(profileId);
      const values = validatePatch(id, patch);
      const before = resolveProfile(id, state.user[id]);
      const user: UserProfiles = { live: { ...state.user.live }, ptu: { ...state.user.ptu } };
      user[id] = { ...user[id], ...values };
      const after = resolveProfile(id, user[id]);
      commit({ ...state, user });
      const needed = id === running && changedKeys(before, after).some((k) => RESTART_REQUIRED[k]);
      return { restart: needed && scheduleRestart() };
    },
    switchProfile(idRaw) {
      requireCompanion();
      const id = parseId(idRaw);
      commit({ ...state, activeProfile: id });
      if (id !== running) scheduleRestart();
      return { restart: restartScheduled };
    },
    updateGeneral(patch: GeneralPatch) {
      requireCompanion();
      const values = validateGeneralPatch(patch);
      // Wie bei Controls: Ist der Schalter in local.json festgelegt, wird der Wert trotzdem gespeichert, wirkt aber
      // erst, wenn local.json ihn nicht mehr festlegt. Neustart nur, wenn sich der geltende Wert ändert.
      const before = devView(state.general).enabled;
      const general: UserGeneral = { ...state.general, ...values };
      commit({ ...state, general });
      const needed = devView(general).enabled !== before;
      return { restart: needed && scheduleRestart() };
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };

  return {
    service,
    // Module des laufenden Profils plus die allgemeinen Modul-Schalter (dev), so wie der Modul-Lader sie erwartet
    moduleLayer: () =>
      companion
        ? { ...structuredClone(resolveProfile(running, state.user[running]).modules), dev: { enabled: resolveGeneral(state.general).dev.enabled } }
        : {},
  };
}
