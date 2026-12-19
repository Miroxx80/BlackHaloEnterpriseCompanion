import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, posix } from 'node:path';
import { isObject } from './json.js';
import { experimentalView, isExperimentalFeature, type ExperimentalService, type ExperimentalView } from './experimental.js';
import {
  DEFAULT_GRPC_PORT,
  DEFAULT_PTU_GAME_DIR,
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
  type ModuleSwitchView,
  type SettingsFile,
  type SwitchableModuleId,
  type TelemetrySettings,
  type TelemetrySettingsView,
  type TelemetrySourceKind,
  SWITCHABLE_MODULES,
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
 * Version der Datei. 1 (bis 0.3.7): Controls an/aus je Profil. 2 (ab 0.3.8): alle Modul-Schalter allgemein unter
 * general.modules. Eine Datei mit Version 1 wird gelesen und beim nächsten Speichern als Version 2 geschrieben.
 * Ab 0.3.9 optional general.experimental.enabled (fehlt es, gilt aus; deshalb weiter Version 2).
 * Unter PTU optional modules.controls.telemetry.grpc.passphrase / passphraseAuto / gameDir (fehlen sie, gilt der
 * Standard; deshalb weiter Version 2). Die Passphrase steht im Klartext in der Datei (wie bei StarDeck).
 */
const SETTINGS_VERSION = 2;

/**
 * Standardwerte. Auf dem Companion die einzige Quelle für diese Werte: Die Einstellungs-Schicht liegt in loadConfig
 * über config/default.json, deshalb stehen die Modul-Schalter, telemetry.source und der Port dort nicht.
 * Allgemein (für alle Profile gleich): alle Module an, außer Controls (sendet Tasten ans Spiel, erst bewusst
 * einschalten; wie bisher unter dem Standardprofil LIVE) und Dev (nur für Entwickler).
 */
const DEFAULT_SETTINGS: SettingsFile = {
  version: SETTINGS_VERSION,
  activeProfile: 'live',
  profiles: {
    live: { languagePack: 'standard', modules: { controls: { telemetry: { source: 'off' } } } },
    ptu: {
      languagePack: 'standard',
      modules: {
        controls: {
          driver: 'game-action',
          telemetry: { source: 'grpc', grpc: { port: DEFAULT_GRPC_PORT, passphraseAuto: true, gameDir: DEFAULT_PTU_GAME_DIR } },
        },
      },
    },
  },
  general: {
    modules: {
      controls: { enabled: false },
      mining: { enabled: true },
      navigation: { enabled: true },
      pairing: { enabled: true },
      status: { enabled: true },
      dev: { enabled: false },
    },
    experimental: { enabled: false },
  },
};

/** Namen der Module für die Seite "Einstellungen" (wie in der Navigation). */
const MODULE_LABELS: Record<SwitchableModuleId, string> = {
  controls: 'Controls',
  mining: 'Mining',
  navigation: 'Sprunghilfen',
  pairing: 'Verbinden',
  status: 'Status',
  dev: 'Dev',
};

/** Bis 0.3.7 stand der Controls-Schalter je Profil; das waren die Standardwerte (für die Übernahme). */
const LEGACY_CONTROLS_DEFAULT: Record<ProfileId, boolean> = { live: false, ptu: true };

const RESTART_REQUIRED: Record<'languagePack' | 'controls.driver' | 'controls.telemetry', boolean> = {
  languagePack: false,
  'controls.driver': true,
  'controls.telemetry': true,
};

/** Eingabefehler (HTTP 400). */
export class SettingsError extends Error {}

/** Längste Telemetrie-Passphrase, die das Spiel annimmt. */
export const PASSPHRASE_MAX = 128;

/**
 * Gültige Telemetrie-Passphrase: 1 bis 128 druckbare ASCII-Zeichen (0x20 bis 0x7E), ohne Leerzeichen am Rand. Das Spiel
 * schickt sie als "authorization: Bearer <passphrase>"; andere Zeichen gehen in einem gRPC-Header nicht.
 */
export function isValidPassphrase(v: unknown): v is string {
  return typeof v === 'string' && v.length >= 1 && v.length <= PASSPHRASE_MAX && /^[\x20-\x7e]+$/.test(v) && v.trim() === v;
}

const GAME_DIR_MAX = 1024;
/** Regel für isGameDir in Worten, für Fehlermeldungen. */
export const GAME_DIR_RULE = `ein Ordner auf einem lokalen Laufwerk sein, z. B. C:\\Spiele\\StarCitizen\\PTU (keine Netzwerk- oder Gerätepfade, höchstens ${GAME_DIR_MAX} Zeichen, ohne Leerzeichen am Anfang oder Ende)`;
/**
 * Absoluter Pfad mit Laufwerksbuchstaben, ohne Steuerzeichen und ohne Leerzeichen am Rand. Keine Netzwerk- und Gerätepfade
 * (\\server, \\?\, \\.\): Windows würde sich beim Lesen am fremden Rechner anmelden. POSIX-Pfade gelten nur außerhalb
 * von Windows.
 */
export const isGameDir = (v: unknown, platform: string = process.platform): v is string =>
  typeof v === 'string' &&
  v.length <= GAME_DIR_MAX &&
  v.trim() === v &&
  !/[\x00-\x1f\x7f]/.test(v) &&
  !/^[\\/]{2}/.test(v) &&
  (/^[a-z]:[\\/]/i.test(v) || (platform !== 'win32' && posix.isAbsolute(v)));

/** Nur die Werte, die der Nutzer selbst gesetzt hat (flach; in der Datei verschachtelt wie ProfileSettings). */
interface UserValues {
  languagePack?: LanguagePack;
  driver?: ControlsDriver;
  source?: TelemetrySourceKind;
  port?: number;
  passphrase?: string;
  passphraseAuto?: boolean;
  gameDir?: string;
}
/** Werte aus einem Patch: null bei passphrase/gameDir heißt löschen (Standard). */
type PatchValues = Omit<UserValues, 'passphrase' | 'gameDir'> & { passphrase?: string | null; gameDir?: string | null };
type UserProfiles = Record<ProfileId, UserValues>;
/**
 * Allgemeine Werte, die der Nutzer selbst gesetzt hat (in der Datei unter "general.modules.<id>.enabled" und
 * "general.experimental.enabled"; experimental ist optional, ältere Dateien mit Version 2 bleiben gültig).
 */
interface UserGeneral {
  modules: Partial<Record<SwitchableModuleId, boolean>>;
  experimental?: boolean;
}
interface State {
  activeProfile: ProfileId;
  user: UserProfiles;
  general: UserGeneral;
}

const isPort = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 65535;
const emptyUser = (): UserProfiles => ({ live: {}, ptu: {} });
const emptyGeneral = (): UserGeneral => ({ modules: {} });
const isSwitchable = (id: string): id is SwitchableModuleId => (SWITCHABLE_MODULES as readonly string[]).includes(id);
/** raw.modules.<id> eines Profils (oder null). */
function profileModule(profile: unknown, id: string): Record<string, unknown> | null {
  const m = isObject(profile) && isObject(profile.modules) ? profile.modules : null;
  return m && isObject(m[id]) ? m[id] : null;
}

/** Gültige Felder eines Profils aus unbekannten Rohdaten; alles andere fällt weg. */
function pickUser(id: ProfileId, raw: unknown): UserValues {
  const out: UserValues = {};
  if (!isObject(raw)) return out;
  const ch = CHANNELS[id];
  if (typeof raw.languagePack === 'string' && (ch.languagePacks as string[]).includes(raw.languagePack)) out.languagePack = raw.languagePack as LanguagePack;
  const modules = isObject(raw.modules) ? raw.modules : {};
  const controls = isObject(modules.controls) ? modules.controls : {};
  if (typeof controls.driver === 'string' && (ch.drivers as string[]).includes(controls.driver)) out.driver = controls.driver as ControlsDriver;
  const tel = isObject(controls.telemetry) ? controls.telemetry : {};
  if (typeof tel.source === 'string' && (ch.telemetrySources as string[]).includes(tel.source)) out.source = tel.source as TelemetrySourceKind;
  if (DEFAULT_SETTINGS.profiles[id].modules.controls.telemetry.grpc && isObject(tel.grpc)) {
    const g = tel.grpc;
    if (isPort(g.port)) out.port = g.port;
    if (isValidPassphrase(g.passphrase)) out.passphrase = g.passphrase;
    if (typeof g.passphraseAuto === 'boolean') out.passphraseAuto = g.passphraseAuto;
    if (isGameDir(g.gameDir)) out.gameDir = g.gameDir;
  }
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

/** Übernommene Werte aus älteren Dateien (für das Log). */
interface Migrated {
  dev?: boolean;
  controls?: { enabled: boolean; from: ProfileId };
}

/**
 * Modul-Schalter aus der Datei (Version 2: general.modules.<id>.enabled). Aus Version 1 (bis 0.3.7) übernommen,
 * gespeichert wird beim nächsten Speichern nur noch general.modules:
 * - Dev: 0.3.4 bis 0.3.7 unter general.dev.enabled, kurz davor je Profil (an, wenn er in irgendeinem Profil an war).
 * - Controls: je Profil (profiles.<id>.modules.controls.enabled, Standard LIVE aus, PTU an). Übernommen wird der Wert,
 *   der im aktiven Profil galt (Nutzerwert, sonst der damalige Standard des Profils). local.json zählt dabei nicht: Ein
 *   Schalter dort gilt weiter über allem.
 */
function pickGeneral(raw: Record<string, unknown>, profiles: Record<string, unknown>, active: ProfileId): { general: UserGeneral; migrated: Migrated } {
  const g = isObject(raw.general) ? raw.general : {};
  const general = emptyGeneral();
  const migrated: Migrated = {};
  if (raw.version === SETTINGS_VERSION) {
    const gm = isObject(g.modules) ? g.modules : {};
    for (const id of SWITCHABLE_MODULES) {
      const m = isObject(gm[id]) ? gm[id] : null;
      if (typeof m?.enabled === 'boolean') general.modules[id] = m.enabled;
    }
    const ex = isObject(g.experimental) ? g.experimental : null;
    if (typeof ex?.enabled === 'boolean') general.experimental = ex.enabled;
    return { general, migrated };
  }
  // Version 1
  const dev = isObject(g.dev) ? g.dev : {};
  const devPerProfile = PROFILE_IDS.map((id) => profileModule(profiles[id], 'dev')?.enabled).filter((v): v is boolean => typeof v === 'boolean');
  if (typeof dev.enabled === 'boolean') general.modules.dev = dev.enabled;
  else if (devPerProfile.length) general.modules.dev = migrated.dev = devPerProfile.includes(true);
  const controls = profileModule(profiles[active], 'controls')?.enabled;
  const enabled = typeof controls === 'boolean' ? controls : LEGACY_CONTROLS_DEFAULT[active];
  general.modules.controls = enabled;
  migrated.controls = { enabled, from: active };
  return { general, migrated };
}

function parseFile(raw: unknown): State & { migrated: Migrated } {
  const user = emptyUser();
  if (!isObject(raw) || (raw.version !== 1 && raw.version !== SETTINGS_VERSION)) return { activeProfile: 'live', user, general: emptyGeneral(), migrated: {} };
  const profiles = isObject(raw.profiles) ? raw.profiles : {};
  for (const id of PROFILE_IDS) user[id] = pickUser(id, profiles[id]);
  const active = typeof raw.activeProfile === 'string' && (PROFILE_IDS as string[]).includes(raw.activeProfile) ? (raw.activeProfile as ProfileId) : 'live';
  const { general, migrated } = pickGeneral(raw, profiles, active);
  return { activeProfile: active, user, general, migrated };
}

/** Standardwerte des Profils mit den Nutzerwerten überlagert. */
function resolveProfile(id: ProfileId, u: UserValues): ProfileSettings {
  const def = DEFAULT_SETTINGS.profiles[id].modules.controls;
  const telemetry: TelemetrySettings = { source: u.source ?? def.telemetry.source };
  if (def.telemetry.grpc) {
    const g = def.telemetry.grpc;
    telemetry.grpc = { port: u.port ?? g.port, passphraseAuto: u.passphraseAuto ?? g.passphraseAuto, gameDir: u.gameDir ?? g.gameDir };
    if (u.passphrase !== undefined) telemetry.grpc.passphrase = u.passphrase;
  }
  const controls: ProfileSettings['modules']['controls'] = { telemetry };
  const driver = u.driver ?? def.driver;
  if (driver) controls.driver = driver;
  return { languagePack: u.languagePack ?? DEFAULT_SETTINGS.profiles[id].languagePack, modules: { controls } };
}

/** Telemetrie für die API: die Passphrase selbst geht nie hinaus, nur ob eine gesetzt ist. */
function telemetryView(t: TelemetrySettings): TelemetrySettingsView {
  const out: TelemetrySettingsView = { source: t.source };
  if (t.grpc) out.grpc = { port: t.grpc.port, passphraseSet: t.grpc.passphrase !== undefined, passphraseAuto: t.grpc.passphraseAuto, gameDir: t.grpc.gameDir };
  return out;
}

function resolveGeneral(g: UserGeneral): GeneralSettings {
  const modules = {} as GeneralSettings['modules'];
  for (const id of SWITCHABLE_MODULES) modules[id] = { enabled: g.modules[id] ?? DEFAULT_SETTINGS.general.modules[id].enabled };
  return { modules, experimental: { enabled: g.experimental ?? DEFAULT_SETTINGS.general.experimental.enabled } };
}

function resolveAll(s: State): SettingsFile {
  return {
    version: SETTINGS_VERSION,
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
  if (u.driver !== undefined) controls.driver = u.driver;
  const tel: Record<string, unknown> = {};
  if (u.source !== undefined) tel.source = u.source;
  const grpc: Record<string, unknown> = {};
  if (u.port !== undefined) grpc.port = u.port;
  if (u.passphrase !== undefined) grpc.passphrase = u.passphrase;
  if (u.passphraseAuto !== undefined) grpc.passphraseAuto = u.passphraseAuto;
  if (u.gameDir !== undefined) grpc.gameDir = u.gameDir;
  if (Object.keys(grpc).length) tel.grpc = grpc;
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
function validatePatch(id: ProfileId, patch: unknown): PatchValues {
  const ch = CHANNELS[id];
  if (!isObject(patch)) throw new SettingsError('Erwartet ein Objekt mit Einstellungen');
  checkKeys(patch, ['languagePack', 'modules'], 'Profil');
  const out: PatchValues = {};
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
      if ('enabled' in c) throw new SettingsError('Controls gilt für alle Profile: unter „Allgemein“ ein- oder ausschalten');
      checkKeys(c, ['driver', 'telemetry'], 'modules.controls');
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
          checkKeys(g, ['port', 'passphrase', 'passphraseAuto', 'gameDir'], 'grpc');
          if (Object.keys(g).length && !ch.telemetrySources.includes('grpc')) throw new SettingsError(`gRPC-Einstellungen gibt es unter ${ch.label} nicht`);
          if ('port' in g) {
            if (!isPort(g.port)) throw new SettingsError('Port muss eine ganze Zahl von 1 bis 65535 sein');
            out.port = g.port;
          }
          // Die Passphrase steht nie in einer Fehlermeldung (die geht an die Seite und ins Log)
          if ('passphrase' in g) {
            if (g.passphrase === null || g.passphrase === '') out.passphrase = null;
            else if (isValidPassphrase(g.passphrase)) out.passphrase = g.passphrase;
            else throw new SettingsError(`Passphrase ungültig: 1 bis ${PASSPHRASE_MAX} druckbare ASCII-Zeichen, ohne Leerzeichen am Anfang oder Ende`);
          }
          if ('passphraseAuto' in g) {
            if (typeof g.passphraseAuto !== 'boolean') throw new SettingsError('passphraseAuto muss true oder false sein');
            out.passphraseAuto = g.passphraseAuto;
          }
          if ('gameDir' in g) {
            if (g.gameDir === null || g.gameDir === '') out.gameDir = null;
            else if (isGameDir(g.gameDir)) out.gameDir = g.gameDir;
            else throw new SettingsError(`Spielordner muss ${GAME_DIR_RULE}`);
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
  checkKeys(patch, ['modules', 'experimental'], 'Allgemein');
  const out: UserGeneral = { modules: {} };
  if ('experimental' in patch) {
    const e = patch.experimental;
    if (!isObject(e)) throw new SettingsError('experimental muss ein Objekt sein');
    checkKeys(e, ['enabled'], 'experimental');
    if ('enabled' in e) {
      if (typeof e.enabled !== 'boolean') throw new SettingsError('enabled muss true oder false sein');
      out.experimental = e.enabled;
    }
  }
  if ('modules' in patch) {
    const m = patch.modules;
    if (!isObject(m)) throw new SettingsError('modules muss ein Objekt sein');
    if ('settings' in m) throw new SettingsError('Die Einstellungen lassen sich nicht abschalten');
    const unknown = Object.keys(m).filter((id) => !isSwitchable(id));
    if (unknown.length) throw new SettingsError(`Unbekannte${unknown.length > 1 ? ' Module' : 's Modul'} in modules: ${unknown.join(', ')}`);
    for (const [id, v] of Object.entries(m)) {
      if (!isObject(v)) throw new SettingsError(`modules.${id} muss ein Objekt sein`);
      checkKeys(v, ['enabled'], `modules.${id}`);
      if ('enabled' in v) {
        if (typeof v.enabled !== 'boolean') throw new SettingsError('enabled muss true oder false sein');
        out.modules[id as SwitchableModuleId] = v.enabled;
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
  if (ca.driver !== cb.driver) out.push('controls.driver');
  if (JSON.stringify(ca.telemetry) !== JSON.stringify(cb.telemetry)) out.push('controls.telemetry');
  return out;
}

export function createCoreSettings(opts: {
  role: Role;
  file: string;
  localSwitches: Record<string, boolean>;
  /** experimental.enabled aus local.json (legt den Schalter fest), sonst undefined. */
  localExperimental?: boolean;
  requestRestart?: () => void;
  restartDelayMs?: number;
  log: Logger;
}): { service: CoreSettingsService; experimental: ExperimentalService; moduleLayer(): Record<string, Record<string, unknown>> } {
  const { role, file, localSwitches, localExperimental, requestRestart, log } = opts;
  const companion = role === 'companion';
  let state: State = { activeProfile: 'live', user: emptyUser(), general: emptyGeneral() };
  if (companion && existsSync(file)) {
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8'));
      const { migrated, ...parsed } = parseFile(raw);
      state = parsed;
      // Frühere Schalter je Profil gelten jetzt allgemein (beim nächsten Speichern unter "general.modules")
      const onOff = (v: boolean) => (v ? 'an' : 'aus');
      if (migrated.dev !== undefined) log.info(`Dev-Modul: Schalter je Profil übernommen als allgemeine Einstellung (${onOff(migrated.dev)})`);
      if (migrated.controls) {
        log.info(`Controls: Schalter des aktiven Profils ${CHANNELS[migrated.controls.from].label} übernommen als allgemeine Einstellung (${onOff(migrated.controls.enabled)})`);
      }
      // Bis 0.3.3 gab es unter PTU die Telemetrie-Quelle "mock" ("Test", Tasten nur im Protokoll). Sie ist entfernt;
      // gespeichert fällt sie auf den Standard zurück (gRPC, mit Treiber game-action gehen Befehle wieder ans Spiel).
      if (legacyMockSource(raw)) log.warn('Telemetrie-Quelle "Test" (mock) gibt es nicht mehr: unter PTU gilt wieder der Standard (gRPC); Befehle mit dem Treiber "game-action" gehen ans Spiel.');
    } catch (err) {
      // Ohne die Meldung von JSON.parse: Sie zitiert einen Ausschnitt der Datei, darin kann die Passphrase stehen
      log.warn(`${file} ist kein gültiges JSON, Einstellungen auf Standard`);
    }
  }
  const running: ProfileId = state.activeProfile;
  const listeners = new Set<(p: ResolvedProfile) => void>();
  const experimentalListeners = new Set<(v: ExperimentalView) => void>();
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
  /** Modul-Schalter, wie sie gelten: local.json vor settings.json. */
  const switchesView = (g: UserGeneral): Record<SwitchableModuleId, ModuleSwitchView> => {
    const saved = resolveGeneral(g).modules;
    const out = {} as Record<SwitchableModuleId, ModuleSwitchView>;
    for (const id of SWITCHABLE_MODULES) {
      const local = localSwitches[id];
      out[id] = typeof local === 'boolean'
        ? { label: MODULE_LABELS[id], enabled: local, enabledSource: 'local' }
        : { label: MODULE_LABELS[id], enabled: saved[id].enabled, enabledSource: 'settings' };
    }
    return out;
  };
  /** Experimentelle Funktionen, wie sie gelten: local.json vor settings.json; im Hub immer aus. */
  const experimentalOf = (g: UserGeneral): ExperimentalView => {
    if (!companion) return experimentalView(false, 'settings');
    if (typeof localExperimental === 'boolean') return experimentalView(localExperimental, 'local');
    return experimentalView(resolveGeneral(g).experimental.enabled, 'settings');
  };

  function get(): ResolvedProfile {
    const p = resolveProfile(running, state.user[running]);
    const ch = CHANNELS[running];
    return { profile: running, label: ch.label, dataVersion: ch.dataVersion, languagePack: p.languagePack };
  }

  /** Atomar schreiben, erst danach den Zustand übernehmen. */
  function commit(next: State): void {
    const data: Record<string, unknown> = {
      version: SETTINGS_VERSION,
      activeProfile: next.activeProfile,
      profiles: { live: toFileProfile(next.user.live), ptu: toFileProfile(next.user.ptu) },
    };
    const modules: Record<string, { enabled: boolean }> = {};
    for (const id of SWITCHABLE_MODULES) {
      const v = next.general.modules[id];
      if (v !== undefined) modules[id] = { enabled: v };
    }
    const general: Record<string, unknown> = {};
    if (Object.keys(modules).length) general.modules = modules;
    if (next.general.experimental !== undefined) general.experimental = { enabled: next.general.experimental };
    if (Object.keys(general).length) data.general = general;
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(data, null, 2));
    renameSync(tmp, file);
    const exBefore = experimentalOf(state.general).enabled;
    state = next;
    const notify = <T>(fns: Set<(v: T) => void>, v: T) => {
      for (const fn of fns) {
        try {
          fn(v);
        } catch (err) {
          log.warn(`Einstellungen: Listener fehlgeschlagen: ${(err as Error).message}`);
        }
      }
    };
    notify(listeners, get());
    const ex = experimentalOf(state.general);
    if (ex.enabled !== exBefore) notify(experimentalListeners, ex);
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
              driver: p.modules.controls.driver ?? 'keys',
              telemetry: telemetryView(p.modules.controls.telemetry),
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
        general: { modules: switchesView(state.general), experimental: experimentalOf(state.general) },
      };
    },
    update(profileId, patch: ProfilePatch) {
      requireCompanion();
      const id = parseId(profileId);
      const values = validatePatch(id, patch);
      const before = resolveProfile(id, state.user[id]);
      const user: UserProfiles = { live: { ...state.user.live }, ptu: { ...state.user.ptu } };
      const { passphrase, gameDir, ...rest } = values;
      const next: UserValues = { ...user[id], ...rest };
      if (passphrase === null) delete next.passphrase;
      else if (passphrase !== undefined) next.passphrase = passphrase;
      if (gameDir === null) delete next.gameDir;
      else if (gameDir !== undefined) next.gameDir = gameDir;
      user[id] = next;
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
      // Ist ein Schalter in local.json festgelegt, wird der Wert trotzdem gespeichert, wirkt aber erst, wenn local.json
      // ihn nicht mehr festlegt. Module werden nur beim Start geladen: Neustart, wenn sich ein geltender Wert ändert.
      // Experimentelle Funktionen wirken ohne Neustart (Listener in commit).
      const before = switchesView(state.general);
      const general: UserGeneral = { ...state.general, modules: { ...state.general.modules, ...values.modules } };
      if (values.experimental !== undefined) general.experimental = values.experimental;
      commit({ ...state, general });
      const after = switchesView(general);
      const needed = SWITCHABLE_MODULES.some((id) => after[id].enabled !== before[id].enabled);
      return { restart: needed && scheduleRestart() };
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };

  const experimental: ExperimentalService = {
    enabled: () => experimentalOf(state.general).enabled,
    isOn: (id) => isExperimentalFeature(id) && experimentalOf(state.general).enabled,
    view: () => experimentalOf(state.general),
    onChange(fn) {
      experimentalListeners.add(fn);
      return () => experimentalListeners.delete(fn);
    },
  };

  return {
    service,
    experimental,
    // Module des laufenden Profils (Controls: Treiber, Telemetrie) plus die allgemeinen Modul-Schalter, so wie der
    // Modul-Lader sie erwartet (modules.<id>.enabled)
    moduleLayer: () => {
      if (!companion) return {};
      const general = resolveGeneral(state.general).modules;
      const layer: Record<string, Record<string, unknown>> = {};
      for (const id of SWITCHABLE_MODULES) layer[id] = { enabled: general[id].enabled };
      layer.controls = { ...structuredClone(resolveProfile(running, state.user[running]).modules.controls), ...layer.controls };
      return layer;
    },
  };
}
