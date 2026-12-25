import type { FastifyInstance } from 'fastify';
import type { ExperimentalView } from './experimental.js';

/** companion = läuft auf dem Gaming-PC jedes Nutzers; hub = zentraler Org-Server (später). */
export type Role = 'companion' | 'hub';

export interface Logger {
  debug(msg: string, ...args: unknown[]): void;
  info(msg: string, ...args: unknown[]): void;
  warn(msg: string, ...args: unknown[]): void;
  error(msg: string, ...args: unknown[]): void;
}

export interface ModuleNav { label: string; icon?: string; description?: string; order?: number; within?: string; place?: 'nav' | 'corner' }

export interface ModuleManifest {
  /** Eindeutige ID. Muss dem Ordnernamen entsprechen. */
  id: string;
  name: string;
  version: string;
  /** In welchen Rollen das Modul geladen wird. */
  roles: Role[];
  /** Module, die vorher geladen sein müssen. */
  dependsOn?: string[];
  /**
   * Eintrag in der Navigation. Ohne nav taucht das Modul dort nicht auf.
   * icon: Name aus web/icons.js (z. B. "mining"), description: Unterzeile im Seitenkopf.
   * order: Position in der Navigation (kleiner = weiter oben, Standard 0; gleiche Werte nach ID).
   * within: ID eines Moduls, das dieses auf seiner Seite zeigt. Läuft es, entfällt der eigene Eintrag und die Adresse
   * #<id> führt dorthin; sonst (z. B. im Hub) bleibt der eigene Eintrag.
   * place: 'corner' = nur als Symbol unten rechts über der Verbindungsanzeige (Handy: rechts in der unteren Leiste) statt im Menü.
   * Ausgeschaltete Module (enabled: false) zeigt die Navigation nicht.
   */
  nav?: ModuleNav;
  /** true, wenn das Modul einen Ordner ui/ mit index.js mitbringt. */
  ui?: boolean;
}

/** Ein verbundenes Gerät (Browser auf Handy/Tablet/PC). */
export interface WsClient {
  id: string;
  send(name: string, payload?: unknown): void;
}

export interface WsApi {
  /** Reagiert auf Nachrichten "<modulId>:<name>" von Clients. */
  on(name: string, handler: (payload: unknown, client: WsClient) => void | Promise<void>): void;
  /** Sendet "<modulId>:<name>" an alle verbundenen Clients. */
  broadcast(name: string, payload?: unknown): void;
  clientCount(): number;
  /** Meldet jedes Verbindungsende, auch von Clients, die dem Modul nie etwas geschickt haben. */
  onDisconnect(handler: (clientId: string) => void): void;
}

export interface EventBus {
  on(event: string, handler: (payload: unknown) => void): () => void;
  emit(event: string, payload?: unknown): void;
}

export interface ServiceRegistry {
  provide<T>(name: string, impl: T): void;
  get<T>(name: string): T | undefined;
  require<T>(name: string): T;
}

/**
 * Service "desktop.screen": Bildschirmaufnahme des Spiel-PCs. Gibt es nur, wenn der Server in der Desktop-App läuft.
 * Nur Aufnahme über Windows, kein Eingriff ins Spiel.
 */
export interface ScreenCaptureService {
  /** PNG des Hauptbildschirms (1920x1080), oder nur ein Ausschnitt davon (Koordinaten in 1920x1080). */
  capture(region?: CaptureRegion): Promise<Buffer>;
  /**
   * Schnelle Aufnahme eines Ausschnitts fürs Live-Lesen (Koordinaten in 1920x1080), als RGB-Pixel ohne PNG.
   * Optional: Fehlt sie, nimmt das Live-Lesen capture(region).
   */
  captureRegion?(region: CaptureRegion): Promise<RegionImage>;
}
/** Ergebnis von captureRegion: RGB, 3 Byte je Pixel, in Größe des angefragten Ausschnitts. */
export interface RegionImage {
  width: number;
  height: number;
  channels: 3;
  data: Buffer;
  /** Womit aufgenommen (Anzeige im Status): z. B. "GDI" (schnell) oder "Screenshot" (alter, langsamer Weg). */
  method: string;
  /** Warum gerade der langsame Weg genommen wird (sonst leer). */
  note?: string;
}
export const SCREEN_CAPTURE_SERVICE = 'desktop.screen';
/** Stand der App-Updates (nur Desktop-App, installierte Version). */
export interface UpdateState {
  status: 'idle' | 'checking' | 'available' | 'none' | 'downloading' | 'ready' | 'error' | 'unsupported';
  current: string;
  latest?: string;
  /** Download-Fortschritt in %. */
  progress?: number;
  error?: string;
  notes?: string;
}
/** Service "desktop.update": Updates über die Desktop-App (GitHub Releases). */
export interface UpdateService {
  state(): UpdateState;
  check(): Promise<UpdateState>;
  /** Herunterladen und installieren; die App startet danach neu. */
  install(): Promise<UpdateState>;
  onChange(fn: (s: UpdateState) => void): () => void;
}
export const UPDATE_SERVICE = 'desktop.update';

/** Schalter im Menü "Dev" (Entwickler-Einstellungen). Für normale Nutzung ist alles aus. */
export interface DevSettings {
  /** Jeden OCR-Scan als Bild + Ergebnis speichern (ocr-samples), "Alles geprüft" legt die Wahrheit dazu (Trainingsdaten). */
  saveOcrSamples: boolean;
  /** Bilder vom Live-Lesen der Radar-Signaturen speichern (signature-samples). */
  saveSignatureSamples: boolean;
  /** Fehlersuche: beim Live-Lesen alle paar Sekunden das Bild mit allen gefundenen Kästen speichern, auch ohne Treffer. */
  saveSignatureFrames: boolean;
  /** Messung: beim Live-Lesen jedes Bild mit Kästen, Lesungen und Entscheidungen des Trackers speichern (signature-frames-dense). */
  saveSignatureFramesDense: boolean;
}
export const DEV_DEFAULTS: DevSettings = { saveOcrSamples: false, saveSignatureSamples: false, saveSignatureFrames: false, saveSignatureFramesDense: false };
/** Service "dev.settings": aktueller Stand der Dev-Schalter (Modul "dev"). Fehlt das Modul, gilt DEV_DEFAULTS. */
export interface DevSettingsService {
  get(): DevSettings;
  onChange(fn: (s: DevSettings) => void): () => void;
}
export const DEV_SETTINGS_SERVICE = 'dev.settings';

// --- Zentrale Einstellungen (Profile live/ptu) ---
export type ProfileId = 'live' | 'ptu';
export type LanguagePack = 'standard' | 'starstrings';
export type ControlsDriver = 'game-action' | 'keys';
export type TelemetrySourceKind = 'off' | 'grpc';
/** Standard-Port der gRPC-Telemetrie im Spiel (einzige Stelle für diesen Wert). */
export const DEFAULT_GRPC_PORT = 2942;
/** idle: seit 2 s kein Bild; stale: Bilder kommen, aber die Bildnummer steht seit 5 s (nur im Spiel ohne Menü). */
export type TelemetryStatus = 'off' | 'searching' | 'connected' | 'idle' | 'stale' | 'error';
/** gRPC-Telemetrie eines Profils, wie sie gilt (Standardwerte mit Nutzerwerten überlagert). */
export interface GrpcSettings {
  port: number;
  /** Eigene Telemetrie-Passphrase (im Spiel unter Optionen > Comms). Geheim: nie in API-Antworten oder Logs. */
  passphrase?: string;
  /** Passphrase automatisch aus dem Spielprofil lesen, wenn eine eigene fehlt oder das Spiel sie ablehnt. */
  passphraseAuto: boolean;
  /**
   * Vom Nutzer gesetzter Ordner des Spielkanals (z. B. ...\StarCitizen\LIVE), darunter
   * USER\Client\<id>\Profiles\default\attributes.xml. Fehlt er, sucht ihn das Tool selbst.
   */
  gameDir?: string;
}
export interface TelemetrySettings {
  source: TelemetrySourceKind;
  grpc?: GrpcSettings;
}
/** gRPC-Telemetrie für die API: statt der Passphrase nur, ob eine gesetzt ist. */
export interface GrpcSettingsView {
  port: number;
  passphraseSet: boolean;
  passphraseAuto: boolean;
  /** null: automatisch suchen. */
  gameDir: string | null;
}
export interface TelemetrySettingsView {
  source: TelemetrySourceKind;
  grpc?: GrpcSettingsView;
}
export type ShipSizeClass = 'snub' | 'small' | 'medium' | 'large' | 'capital';
/** Erkanntes Schiff samt Bild (eigener Umriss je Größenklasse oder Bild aus data/ships/index.json). */
export interface ShipInfo { key: string | null; label: string; size: ShipSizeClass | null; image: string; known: boolean; source?: string; license?: string }
/** Stand der Telemetrie, wie Controls ihn per REST und WS ausgibt. */
export interface TelemetrySnapshot {
  source: TelemetrySourceKind;
  status: TelemetryStatus;
  reason?: string;
  /** Hinweis zusätzlich zum Status, z. B. welcher Schalter für Befehle im Spiel fehlt. */
  notice?: string;
  /**
   * Persönliche Werte (Kontostand, CrimeStat, Auftrag): true = freigegeben, false = gesperrt, weil kein Gerät sie gerade zeigt;
   * fehlt = freigegeben, aber ohne Verbindung noch unbekannt, oder Telemetrie aus.
   */
  personalAvailable?: boolean;
  /** Normfelder aus controls/telemetry/model.ts, fehlend = unbekannt. */
  state: Record<string, unknown>;
  /** Alter des letzten Frames beim Erstellen der Nachricht. */
  ageMs: number | null;
  /** Frames in der letzten Sekunde. */
  hz: number;
  /** Steigt mit jeder gesendeten Nachricht. */
  seq: number;
  /** Erkanntes Schiff, null ohne Schiff. */
  ship: ShipInfo | null;
}
export type TelemetryMessage =
  | ({ kind: 'full' } & TelemetrySnapshot)
  | { kind: 'delta'; seq: number; changed: Record<string, unknown>; removed: string[]; ageMs: number | null; ship?: ShipInfo | null };
/** Ein Ort, wie das Spiel ihn meldet: id = fester Name im Spiel, name = Anzeigename in der Spielsprache. */
export interface TelemetryPlace { id: string; name: string }
/** Service "controls.telemetry": Telemetrie-Stand für andere Module. */
export interface ControlsTelemetryService {
  get(): TelemetrySnapshot;
  /**
   * Standort der Spielfigur, außen zuerst (System, Planet, Mond, lokaler Ort). Endet am ersten Ort, den die Starmap
   * verbirgt. [] = das Spiel nennt keinen Ort, null = keine Angabe (keine Verbindung, Menü). Bei status "stale" der letzte.
   * Nur für Module auf dem PC: steht weder in get() noch in Nachrichten an die Geräte. Nie loggen.
   */
  location(): readonly TelemetryPlace[] | null;
  /** Auch bei einem neuen Standort. */
  onChange(fn: (s: TelemetrySnapshot) => void): () => void;
}
export const CONTROLS_TELEMETRY_SERVICE = 'controls.telemetry';
/** Controls je Profil: Treiber und Telemetrie. An/aus ist allgemein (GeneralSettings.modules.controls). */
export interface ControlsProfile {
  driver: ControlsDriver;
  telemetry: TelemetrySettings;
}
export interface ProfileSettings {
  languagePack: LanguagePack;
  modules: { controls: ControlsProfile };
}
/**
 * Module, die sich unter Einstellungen -> "Allgemein" ein- und ausschalten lassen (Reihenfolge = Anzeige). Das Modul
 * "settings" fehlt absichtlich: Ohne die Einstellungen ließe sich nichts mehr einschalten.
 */
export const SWITCHABLE_MODULES = ['controls', 'mining', 'mining-location', 'blueprints', 'navigation', 'pairing', 'status', 'dev'] as const;
export type SwitchableModuleId = (typeof SWITCHABLE_MODULES)[number];
/** Allgemeine Einstellungen, unabhängig vom Profil. */
export interface GeneralSettings {
  /** Modul-Schalter (ein Modul, das aus ist, wird beim Start gar nicht geladen). */
  modules: Record<SwitchableModuleId, { enabled: boolean }>;
  /** Experimentelle Funktionen (src/core/experimental.ts), wirken ohne Neustart. */
  experimental: { enabled: boolean };
}
export interface SettingsFile {
  version: 2;
  activeProfile: ProfileId;
  profiles: Record<ProfileId, ProfileSettings>;
  general: GeneralSettings;
}
/** Aufgelöstes Profil, mit dem der Server gerade läuft. */
export interface ResolvedProfile {
  profile: ProfileId;
  label: string;
  /** Spielversion des Kanals (z. B. "5.0"), nicht der Stand der mitgelieferten Spieldaten. */
  dataVersion: string;
  languagePack: LanguagePack;
}
export interface ProfileView {
  id: ProfileId;
  label: string;
  /** Wie ResolvedProfile.dataVersion. */
  dataVersion: string;
  languagePack: LanguagePack;
  languagePacks: LanguagePack[];
  drivers: ControlsDriver[];
  telemetrySources: TelemetrySourceKind[];
  modules: {
    controls: { driver: ControlsDriver; telemetry: TelemetrySettingsView };
  };
}
/** Ein Modul-Schalter, wie er gilt: local.json ("local") vor settings.json ("settings"). */
export interface ModuleSwitchView {
  label: string;
  enabled: boolean;
  enabledSource: 'settings' | 'local';
}
export interface SettingsView {
  /** Eindeutig pro Start der App; die Seite erkennt daran, dass ein Neustart stattgefunden hat. */
  bootId: string;
  active: ProfileId;
  running: ProfileId;
  restartAvailable: boolean;
  current: ResolvedProfile;
  profiles: ProfileView[];
  /** Allgemeine Einstellungen (für alle Profile gleich). */
  general: { modules: Record<SwitchableModuleId, ModuleSwitchView>; experimental: ExperimentalView };
}
export interface ProfilePatch {
  languagePack?: unknown;
  modules?: {
    controls?: {
      driver?: unknown;
      /** grpc.passphrase: Text setzt, null oder "" löscht. grpc.gameDir: null oder "" heißt automatisch suchen. */
      telemetry?: { source?: unknown; grpc?: { port?: unknown; passphrase?: unknown; passphraseAuto?: unknown; gameDir?: unknown } };
    };
  };
}
export interface GeneralPatch {
  modules?: Record<string, { enabled?: unknown }>;
  experimental?: { enabled?: unknown };
}
export interface CoreSettingsService {
  get(): ResolvedProfile;
  profiles(): SettingsView;
  update(profileId: string, patch: ProfilePatch): { restart: boolean };
  switchProfile(id: string): { restart: boolean };
  /** Allgemeine Einstellungen ändern (gelten in jedem Profil). */
  updateGeneral(patch: GeneralPatch): { restart: boolean };
  onChange(fn: (p: ResolvedProfile) => void): () => void;
}
export const CORE_SETTINGS_SERVICE = 'core.settings';
/** Ein Ordner mit gespeicherten Beispielbildern, den das Dev-Menü anzeigt und leeren kann. */
export interface SampleStore {
  id: string;
  label: string;
  /** Absoluter Pfad (zur Anzeige). */
  path: string;
  stats(): { files: number; bytes: number; samples: number };
  /** Alle Beispiele löschen; gibt die Zahl gelöschter Dateien zurück. */
  clear(): number;
}
/** Service "mining.samples": die Beispiel-Ordner des Mining-Moduls. */
export const SAMPLE_STORES_SERVICE = 'mining.samples';

export interface CaptureRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Route ohne Zugangsschlüssel erreichbar. Nur für das Verbinden neuer Geräte; die Route muss sich selbst schützen. */
    public?: boolean;
  }
}

export interface ModuleContext {
  manifest: ModuleManifest;
  role: Role;
  log: Logger;
  /** Nur der eigene Config-Abschnitt "modules.<id>". */
  config: Record<string, unknown>;
  events: EventBus;
  services: ServiceRegistry;
  /** Fastify-Scope mit Prefix /api/<id>. */
  http: FastifyInstance;
  ws: WsApi;
  /** Eigener Datenordner des Moduls (existiert bereits, wenn setup() läuft). */
  dataDir: string;
  /** Verzeichnis des Moduls (für eigene Assets). */
  dir: string;
}

export interface BhModule {
  manifest: ModuleManifest;
  setup(ctx: ModuleContext): void | Promise<void>;
  stop?(): void | Promise<void>;
}

export type ModuleState = 'running' | 'disabled' | 'skipped' | 'failed';

export interface ModuleStatus {
  id: string;
  name: string;
  version: string;
  state: ModuleState;
  nav?: ModuleNav;
  ui: boolean;
  error?: string;
}

export interface AppConfig {
  role: Role;
  server: { host: string; port: number };
  security: { token: string };
  modules: Record<string, Record<string, unknown> & { enabled?: boolean }>;
}
