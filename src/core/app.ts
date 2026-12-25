import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import { invalidLocalSwitches, loadConfig, localExperimental, localModuleSwitches } from './config.js';
import { createEventBus, createServiceRegistry } from './events.js';
import { createLogger } from './logger.js';
import { loadModules } from './moduleLoader.js';
import { createCoreSettings } from './settings.js';
import { createWsHub, type RawSocket } from './ws.js';
import { CORE_SETTINGS_SERVICE, type AppConfig, type ResolvedProfile } from './types.js';
import { EXPERIMENTAL_SERVICE, type ExperimentalView } from './experimental.js';

/** So lange haben Geräte beim Beenden Zeit, das Schließen ihres WebSockets zu bestätigen (ws selbst wartet 30 s). */
const WS_CLOSE_MS = 1000;

export interface BhApp {
  config: AppConfig;
  /** Tatsächlich genutzter Port (wichtig bei port: 0). */
  port: number;
  stop(): Promise<void>;
}

export interface CreateAppOptions {
  /** Überschreibt Teile der Config (z. B. in Tests). */
  overrides?: Record<string, unknown>;
  /** Eigener Modul-Ordner (Standard: dist/modules). */
  modulesDir?: string;
  /** Eigener Datenordner (Standard: <projekt>/data). */
  dataRoot?: string;
  /** Pfad der lokalen Config (Standard: <projekt>/config/local.json). */
  localConfigPath?: string;
  /** Services der Umgebung (z. B. "desktop.screen" aus der Desktop-App), für Module über ctx.services. */
  services?: Record<string, unknown>;
  /** Wird nach einem Profilwechsel aufgerufen (die Desktop-App startet dann neu). */
  requestRestart?: () => void;
}

/** Zeitkonstanter Vergleich. Über den Hash haben beide Seiten gleiche Länge. */
function tokenMatches(given: unknown, expected: string): boolean {
  if (typeof given !== 'string') return false;
  const h = (v: string) => createHash('sha256').update(v).digest();
  return timingSafeEqual(h(given), h(expected));
}

/** Version aus package.json; ohne Datei (z. B. in Tests mit eigenem Ordner) "0.0.0". */
function readVersion(rootDir: string): string {
  try {
    const v = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8')).version;
    return typeof v === 'string' ? v : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/**
 * Braucht diese Anfrage das Token? Geprüft wird die Route, die der Router tatsächlich gewählt hat, und
 * zusätzlich der dekodierte Pfad. Nur die rohe URL zu prüfen reicht nicht: "/%61pi/..." würde als "/api/..."
 * geroutet, aber die Prüfung umgehen. Im Zweifel (nicht dekodierbar) wird geschützt.
 */
function needsToken(routeUrl: string | undefined, rawUrl: string): boolean {
  const isProtected = (p: string) => p === '/ws' || p === '/api' || p.startsWith('/api/');
  if (routeUrl && isProtected(routeUrl)) return true;
  let path: string;
  try {
    path = decodeURIComponent(rawUrl.split('?')[0]);
  } catch {
    return true;
  }
  // Mehrfache Schrägstriche und "." zusammenfassen, wie ein Router es tun könnte
  const normalized = ('/' + path.split('/').filter((s) => s !== '' && s !== '.').join('/')).toLowerCase();
  return isProtected(normalized) || normalized.startsWith('/api');
}

export async function startApp(options: CreateAppOptions = {}): Promise<BhApp> {
  const coreDir = dirname(fileURLToPath(import.meta.url)); // dist/core
  const distDir = join(coreDir, '..');
  const rootDir = join(distDir, '..');

  const log = createLogger('core');
  const localPath = options.localConfigPath ?? join(rootDir, 'config', 'local.json');
  const dataRoot = options.dataRoot ?? join(rootDir, 'data');
  const base = loadConfig(rootDir, options.overrides, localPath);
  for (const id of invalidLocalSwitches(localPath)) {
    log.warn(`modules.${id}.enabled in ${localPath} ist kein true/false und wird ignoriert (es gilt der Schalter unter „Allgemein“).`);
  }
  const localEx = localExperimental(localPath);
  if (localEx.invalid) log.warn(`experimental.enabled in ${localPath} ist kein true/false und wird ignoriert (es gilt der Schalter unter „Allgemein“).`);
  const settings = createCoreSettings({
    role: base.role,
    file: join(dataRoot, 'core', 'settings.json'),
    localSwitches: localModuleSwitches(localPath),
    localExperimental: localEx.enabled,
    requestRestart: options.requestRestart,
    log: createLogger('settings'),
  });
  const config = base.role === 'companion' ? loadConfig(rootDir, options.overrides, localPath, { profileModules: settings.moduleLayer() }) : base;
  // Die Einstellungen sind nicht abschaltbar (sonst ließe sich nichts mehr einschalten), auch nicht über local.json
  if (config.role === 'companion' && config.modules.settings?.enabled === false) {
    log.warn('modules.settings.enabled = false wird ignoriert: Die Einstellungen lassen sich nicht abschalten.');
    delete config.modules.settings.enabled;
  }
  const profile = (): ResolvedProfile | null => (config.role === 'companion' ? settings.service.get() : null);
  const version = readVersion(rootDir);
  const events = createEventBus(log);
  const services = createServiceRegistry();
  for (const [name, impl] of Object.entries(options.services ?? {})) services.provide(name, impl);
  services.provide(CORE_SETTINGS_SERVICE, settings.service);
  services.provide(EXPERIMENTAL_SERVICE, settings.experimental);
  const ws = createWsHub(log);
  // Experimentelle Funktionen: Stand in /api/modules und core:hello, Änderungen als core:experimental an alle Geräte
  const experimental = (): { enabled: boolean; features: string[] } => {
    const v: ExperimentalView = settings.experimental.view();
    return { enabled: v.enabled, features: v.enabled ? v.features.map((f) => f.id) : [] };
  };
  const coreWs = ws.forModule('core');
  const offExperimental = settings.experimental.onChange(() => coreWs.broadcast('experimental', experimental()));

  // Browser öffnen Verbindungen auf Vorrat. Ohne Anfrage gelten sie nicht als „idle“ und hielten das Beenden sonst auf
  const app = Fastify({ logger: false, forceCloseConnections: true });
  await app.register(fastifyWebsocket, { options: { maxPayload: 64 * 1024 } });

  // Optionaler Zugriffsschutz: Token als Header "x-bh-token" oder Query "?token=".
  // Gilt für /api und /ws. Die statische Shell bleibt frei erreichbar und übergibt das Token dann selbst.
  const token = config.security.token;
  if (token) {
    app.addHook('onRequest', async (req, reply) => {
      // Ausnahme nur für Routen, die sich selbst als offen melden (Zahlencode zum Verbinden); es zählt die gewählte Route
      if (req.routeOptions?.config?.public === true) return;
      if (!needsToken(req.routeOptions?.url, req.url)) return;
      const given = req.headers['x-bh-token'] ?? (req.query as Record<string, unknown> | undefined)?.token;
      if (!tokenMatches(given, token)) return reply.code(401).send({ error: 'Token fehlt oder ist falsch' });
    });
  }

  // Module laden (Fehler einzelner Module werden isoliert)
  const result = await loadModules({
    app,
    config,
    modulesDir: options.modulesDir ?? join(distDir, 'modules'),
    dataRoot,
    ws,
    events,
    services,
    log,
  });

  app.get('/api/modules', async () => ({ role: config.role, version, profile: profile(), experimental: experimental(), modules: result.statuses }));

  app.get('/ws', { websocket: true }, (socket) => {
    ws.attach(socket as unknown as RawSocket, () => ({ role: config.role, version, profile: profile(), experimental: experimental(), modules: result.statuses }));
  });

  // UI-Dateien der Module unter /modules/<id>/
  for (const [id, { mod, dir }] of result.running) {
    const uiDir = join(dir, 'ui');
    if (mod.manifest.ui && existsSync(uiDir)) {
      await app.register(fastifyStatic, {
        root: uiDir,
        prefix: `/modules/${id}/`,
        decorateReply: false,
      });
    } else if (mod.manifest.ui) {
      log.warn(`Modul "${id}" meldet ui: true, aber ${uiDir} existiert nicht`);
    }
  }

  // Die Shell (index.html, shell.js, ...)
  await app.register(fastifyStatic, { root: join(rootDir, 'web'), prefix: '/', decorateReply: false });

  await app.listen({ host: config.server.host, port: config.server.port });
  const address = app.server.address();
  const port = typeof address === 'object' && address ? address.port : config.server.port;

  return {
    config,
    port,
    async stop() {
      offExperimental();
      await result.stopAll();
      // Ein Handy im Standby bestätigt das Schließen nicht mehr: Verbindung dann hart trennen
      const stuck = setTimeout(() => {
        for (const client of app.websocketServer.clients) client.terminate();
      }, WS_CLOSE_MS);
      try {
        await app.close();
      } finally {
        clearTimeout(stuck);
      }
    },
  };
}
