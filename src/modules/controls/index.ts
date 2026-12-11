import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isObject } from '../../core/json.js';
import { CONTROLS_TELEMETRY_SERVICE, CORE_SETTINGS_SERVICE, type BhModule, type ControlsTelemetryService, type CoreSettingsService, type Logger } from '../../core/types.js';
import { createGameClient, type GameClient } from './game/client.js';
import { createGrpcActionTransport } from './input/actionTransport.js';
import { ActionError, createGameActionDriver } from './input/gameActionDriver.js';
import type { DriverFactory, DriverOptions, InputDriver } from './input/driver.js';
import { DEFAULT_FOREGROUND, TargetError } from './input/foreground.js';
import { createMockDriver } from './input/mockDriver.js';
import { DEFAULT_TIMING } from './input/sequence.js';
import { createWindowsDriver } from './input/windowsDriver.js';
import { allButtons, LayoutError, layoutToJson, num, type LayoutButton } from './layout.js';
import { createLayoutStore, LayoutConflictError, loadTemplate } from './layoutStore.js';
import { parseTelemetryConfig } from './telemetry/config.js';
import { createGrpcSource } from './telemetry/grpc.js';
import { createTelemetryHub } from './telemetry/hub.js';
import { loadShipIndex, resolveShip } from './telemetry/ships.js';
import { parseFieldmap, type FieldMap } from './telemetry/model.js';
import type { TelemetrySource } from './telemetry/source.js';

/** Verfügbare Eingabe-Treiber. "auto" wählt unter Windows "windows", sonst "mock". */
const drivers: Record<string, DriverFactory> = {
  mock: createMockDriver,
  windows: createWindowsDriver,
};

/** Mehr wartende Drücke werden abgelehnt, statt sich aufzustauen (z. B. Dauerfeuer auf einen Button). */
const MAX_QUEUE = 5;

class BusyError extends Error {}

/** Einziges Ziel für Tastendrücke. Fest, nicht einstellbar: Tasten gehen nur an Star Citizen. */
const TARGET_PROCESS = 'StarCitizen.exe';

function parseOptions(cfg: Record<string, unknown>, log: Logger): DriverOptions {
  // Früher einstellbar (target.process, z. B. notepad.exe zum Testen). Ein anderer Wert aus config/local.json wird
  // ignoriert, damit Tasten nie an ein anderes Programm gehen.
  const wanted = isObject(cfg.target) ? cfg.target.process : cfg.target;
  if (wanted !== undefined && !(typeof wanted === 'string' && wanted.trim().toLowerCase() === TARGET_PROCESS.toLowerCase())) {
    log.warn(`modules.controls.target.process (${JSON.stringify(wanted)}) wird ignoriert: Tasten gehen immer nur an ${TARGET_PROCESS}.`);
  }
  return {
    target: { process: TARGET_PROCESS },
    timing: {
      tapMs: num(cfg.tapMs, 'tapMs', 10, 1000, DEFAULT_TIMING.tapMs)!,
      comboGapMs: num(cfg.comboGapMs, 'comboGapMs', 0, 500, DEFAULT_TIMING.comboGapMs)!,
    },
    foreground: {
      ...DEFAULT_FOREGROUND,
      settleMs: num(cfg.focusSettleMs, 'focusSettleMs', 0, 2000, DEFAULT_FOREGROUND.settleMs)!,
    },
  };
}

/** Fastify-Fehler beim Einlesen eines Körpers (kein JSON, zu groß, …) als deutsche Meldung. what: z. B. "Layout". */
function bodyErrorHandler(what: string, limit: string, log: Logger) {
  return (err: { statusCode?: number; message: string }, _req: unknown, reply: { code(n: number): { send(b: unknown): unknown } }) => {
    const status = err.statusCode ?? 500;
    if (status === 413) return reply.code(413).send({ error: `${what} ist zu groß (höchstens ${limit})` });
    if (status === 415) return reply.code(415).send({ error: `${what} muss als JSON gesendet werden` });
    if (status === 400) return reply.code(400).send({ error: `${what} ist kein gültiges JSON` });
    log.error(`${what} nicht gespeichert:`, err);
    return reply.code(status >= 400 && status < 600 ? status : 500).send({ error: `${what} nicht gespeichert: ${err.message}` });
  };
}

async function createDriver(
  cfg: Record<string, unknown>,
  log: Logger,
  options: DriverOptions,
  makeGameAction: () => InputDriver,
): Promise<InputDriver> {
  const wanted = String(cfg.driver ?? 'auto');
  // Kein automatisches Ausweichen: game-action bleibt game-action, auch wenn das Spiel nicht erreichbar ist
  if (wanted === 'game-action') return makeGameAction();
  const name = wanted === 'auto' || wanted === 'keys' ? (process.platform === 'win32' ? 'windows' : 'mock') : wanted;
  const factory = drivers[name];
  if (!factory) {
    throw new Error(`Unbekannter Treiber "${wanted}" (verfügbar: auto, keys, game-action, ${Object.keys(drivers).join(', ')})`);
  }
  return factory(log, options);
}

/** Eigene Fieldmap im Datenordner, falls vorhanden und brauchbar, sonst die mitgelieferte. */
function loadFieldmap(dataDir: string, bundledDir: string, log: Logger): FieldMap {
  const read = (file: string): FieldMap => parseFieldmap(JSON.parse(readFileSync(file, 'utf8')), (m) => log.warn(`${file}: ${m}`));
  const own = join(dataDir, 'fieldmap.json');
  if (existsSync(own)) {
    try {
      const map = read(own);
      if (Object.keys(map).length > 0) return map;
      log.warn(`${own} enthält kein gültiges Feld, es gilt die mitgelieferte Fieldmap.`);
    } catch (err) {
      log.warn(`${own} ist nicht lesbar (${(err as Error).message}), es gilt die mitgelieferte Fieldmap.`);
    }
  }
  try {
    return read(join(bundledDir, 'data', 'fieldmap.json'));
  } catch (err) {
    log.error('Mitgelieferte Fieldmap nicht lesbar, Telemetrie liefert keine Felder:', err);
    return {};
  }
}

let running: { stop(): Promise<void> } | undefined;

/** Live-Interface mit Buttons (GameGlass-Prinzip). Nur auf dem Companion sinnvoll. */
const mod: BhModule = {
  manifest: {
    id: 'controls',
    name: 'Controls',
    version: '0.10.0',
    roles: ['companion'],
    nav: { label: 'Controls', icon: 'controls', description: 'Fernbedienung' },
    ui: true,
  },

  async setup(ctx) {
    // Erst alles prüfen, dann den Treiber laden: Tippfehler in der Config fallen sofort auf
    const profile = ctx.services.get<CoreSettingsService>(CORE_SETTINGS_SERVICE)?.get().profile ?? 'live';
    const store = createLayoutStore({
      file: join(ctx.dataDir, `layout-${profile}.json`),
      template: loadTemplate(ctx.dir, profile, ctx.config.buttons),
      log: ctx.log,
    });
    const templateKeys = Object.fromEntries(allButtons(store.template).map((b) => [b.id, b.combo?.spec ?? null]));
    const options = parseOptions(ctx.config, ctx.log);
    const telemetry = parseTelemetryConfig(ctx.config.telemetry);

    // Ein gRPC-Client für Telemetrie und Befehle (bei source "off" nur für Befehle, falls game-action gewählt ist)
    let client: GameClient | undefined;
    const needClient = telemetry.source === 'grpc' || ctx.config.driver === 'game-action';
    if (needClient) {
      client = createGameClient({ protoDir: join(ctx.dataDir, 'proto'), host: telemetry.grpc.host, port: telemetry.grpc.port });
    }
    const driver = await createDriver(ctx.config, ctx.log, options, () =>
      createGameActionDriver({ log: ctx.log, transport: createGrpcActionTransport(client!) }),
    );

    /** Anzeige „Aufladen“ auf allen Geräten: ms > 0 = Taste ist jetzt unten, 0 = abgebrochen. Wirft nie, die Taste ist dabei unten. */
    function sendCharge(id: string, ms: number): void {
      try {
        ctx.ws.broadcast('charge', { id, ms });
      } catch (err) {
        ctx.log.error(`Aufladen von "${id}" nicht gemeldet:`, err);
      }
    }

    /** Löst den Knopf beim Treiber aus und meldet bei einer Haltezeit den Beginn, nach einem Fehler auch den Abbruch. */
    async function drive({ id, combo, hold, action }: LayoutButton): Promise<void> {
      // ohne Taste nur bei game-action, das die Taste nicht nutzt
      if (!hold) return driver.press(combo!, hold, action);
      let begun = false;
      try {
        await driver.press(combo!, hold, action, () => {
          begun = true;
          sendCharge(id, hold);
        });
      } catch (err) {
        if (begun) sendCharge(id, 0);
        throw err;
      }
    }

    // Warteschlange: Drücke laufen strikt nacheinander, sonst vermischen sich z. B. Alt und N zweier Buttons
    let chain: Promise<unknown> = Promise.resolve();
    let pending = 0;
    function enqueue(button: LayoutButton): Promise<void> {
      if (pending >= MAX_QUEUE) return Promise.reject(new BusyError('Zu viele Eingaben auf einmal'));
      pending++;
      const run = chain.then(() => drive(button));
      chain = run.catch(() => {}).finally(() => pending--);
      return run;
    }

    /** Führt einen Button aus. Gibt eine Fehlermeldung für den Nutzer zurück oder null bei Erfolg. */
    async function press(button: LayoutButton): Promise<{ status: number; message: string } | null> {
      if (!button.combo && driver.name !== 'game-action') {
        return { status: 409, message: 'Für diesen Knopf ist keine Taste hinterlegt. Im Bearbeitungsmodus eine Taste festlegen.' };
      }
      try {
        await enqueue(button);
      } catch (err) {
        if (err instanceof ActionError) return { status: err.status, message: err.message };
        if (err instanceof TargetError) return { status: 409, message: err.message };
        if (err instanceof BusyError) return { status: 429, message: err.message };
        ctx.log.error(`Button "${button.id}" fehlgeschlagen:`, err);
        return { status: 500, message: `Tastendruck fehlgeschlagen: ${(err as Error).message}` };
      }
      ctx.ws.broadcast('pressed', { id: button.id, label: button.label });
      return null;
    }

    // Telemetrie: nur anzeigen. Kein Weg führt von hier zu enqueue()/press().
    const source: TelemetrySource | null = telemetry.source === 'grpc' ? createGrpcSource({ client: client!, log: ctx.log }) : null;
    const shipIndex = telemetry.source === 'off'
      ? null
      : loadShipIndex(join(ctx.dir, 'data', 'ships', 'index.json'), join(ctx.dir, 'ui', 'ships'), (m) => ctx.log.warn(m));
    const hub = createTelemetryHub({
      kind: telemetry.source,
      source,
      fieldmap: telemetry.source === 'off' ? {} : loadFieldmap(ctx.dataDir, ctx.dir, ctx.log),
      uiHz: telemetry.uiHz,
      resolveShip: shipIndex ? (st) => resolveShip(st, shipIndex) : undefined,
      send: (msg) => ctx.ws.broadcast('telemetry', msg),
      clientCount: () => ctx.ws.clientCount(),
      log: ctx.log,
    });
    // Übergabe an andere Module; bisher nutzt noch kein Modul diesen Service.
    const service: ControlsTelemetryService = { get: () => hub.snapshot(), onChange: (fn) => hub.onChange(fn) };
    ctx.services.provide(CONTROLS_TELEMETRY_SERVICE, service);

    /** true/false, null = unbekannt (Tasten-Treiber, Knopf ohne Aktion oder Liste noch nicht geladen). */
    function availableOf(action: string | undefined): boolean | null {
      const avail = driver.availability?.() ?? null;
      if (!avail || !action) return null;
      return avail[action] === true;
    }
    const availableMap = () => Object.fromEntries(allButtons(store.get()).map((b) => [b.id, availableOf(b.action)]));
    const view = () => ({ rev: store.rev(), layout: layoutToJson(store.get()), available: availableMap() });
    const publish = () => {
      const v = view();
      ctx.ws.broadcast('layout', v);
      return v;
    };
    const find = (id: string) => allButtons(store.get()).find((b) => b.id === id);
    const offAvailability = driver.onAvailability?.(() => ctx.ws.broadcast('availability', availableMap()));

    ctx.http.get('/telemetry', async () => ({ kind: 'full', ...hub.snapshot() }));

    ctx.http.get('/layout', async () => ({
      driver: driver.name,
      target: options.target.process,
      testMode: driver.name === 'mock',
      telemetry: telemetry.source,
      profile,
      templateKeys,
      ...view(),
    }));

    const layoutBody = { bodyLimit: 128 * 1024, errorHandler: bodyErrorHandler('Layout', '128 KB', ctx.log) };
    ctx.http.put<{ Body: unknown }>('/layout', layoutBody, async (req, reply) => {
      const { layout, rev } = (req.body ?? {}) as { layout?: unknown; rev?: unknown };
      try {
        store.save(layout, rev);
        return publish();
      } catch (err) {
        if (err instanceof LayoutError) return reply.code(400).send({ error: err.message });
        if (err instanceof LayoutConflictError) return reply.code(409).send({ error: err.message, ...view() });
        ctx.log.error('Layout nicht gespeichert:', err);
        return reply.code(500).send({ error: `Layout nicht gespeichert: ${(err as Error).message}` });
      }
    });

    ctx.http.delete('/layout', async (_req, reply) => {
      try {
        store.reset();
        return publish();
      } catch (err) {
        ctx.log.error('Layout nicht zurückgesetzt:', err);
        return reply.code(500).send({ error: `Layout nicht zurückgesetzt: ${(err as Error).message}` });
      }
    });

    ctx.http.post<{ Params: { id: string } }>('/press/:id', async (req, reply) => {
      // Taste und Aktion nur aus dem Layout des Servers, nie vom Client
      const button = find(req.params.id);
      if (!button) return reply.code(404).send({ error: 'Unbekannter Button' });
      const failed = await press(button);
      if (failed) return reply.code(failed.status).send({ error: failed.message });
      return { ok: true };
    });

    ctx.ws.on('press', async (payload, client) => {
      const id = (payload as { id?: unknown } | null)?.id;
      const button = typeof id === 'string' ? find(id) : undefined;
      if (!button) return client.send('error', { message: 'Unbekannter Button' });
      const failed = await press(button);
      if (failed) client.send('error', { id: button.id, message: failed.message });
    });

    running = {
      async stop() {
        offAvailability?.();
        await driver.stop?.();
        await hub.stop();
        client?.close();
      },
    };
    hub.start();

    ctx.log.info(`${allButtons(store.get()).length} Knöpfe, ${store.get().items.filter((i) => i.type === 'folder').length} Ordner (Layout ${profile}), Treiber: ${driver.name}, Telemetrie: ${telemetry.source}`);
  },

  async stop() {
    const r = running;
    running = undefined;
    await r?.stop();
  },
};

export default mod;
