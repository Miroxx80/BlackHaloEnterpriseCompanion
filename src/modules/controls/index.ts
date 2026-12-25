import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyReply } from 'fastify';
import { isObject } from '../../core/json.js';
import { CONTROLS_TELEMETRY_SERVICE, CORE_SETTINGS_SERVICE, type BhModule, type ControlsTelemetryService, type CoreSettingsService, type Logger } from '../../core/types.js';
import { createGameClient, type GameClient } from './game/client.js';
import { createPassphraseSource, GAME_LOCATOR_SERVICE, systemLocator, type GameLocator } from './game/gameDir.js';
import { createGrpcActionTransport } from './input/actionTransport.js';
import { ActionError, createGameActionDriver } from './input/gameActionDriver.js';
import { KEYS_DRIVER_SERVICE, type DriverFactory, type DriverOptions, type InputDriver } from './input/driver.js';
import { DEFAULT_FOREGROUND, TargetError } from './input/foreground.js';
import { createMockDriver } from './input/mockDriver.js';
import { createRoutedDriver } from './input/routedDriver.js';
import { DEFAULT_TIMING } from './input/sequence.js';
import { createWindowsDriver } from './input/windowsDriver.js';
import { anyToJson, buttonsOf, isDeck, lockedLabel, showsPersonal, withHold, type DeckButton } from './deckLayout.js';
import { allButtons, LayoutError, num, type LayoutButton } from './layout.js';
import { LayoutConflictError, loadTemplate } from './layoutStore.js';
import { createPresetStore, loadTemplates, PresetError, STANDARD } from './presetStore.js';
import { parseTelemetryConfig } from './telemetry/config.js';
import { createGrpcSource } from './telemetry/grpc.js';
import { createTelemetryHub } from './telemetry/hub.js';
import { loadShipIndex, resolveShip } from './telemetry/ships.js';
import { parseFieldmap, type FieldMap } from './telemetry/model.js';
import type { TelemetrySource } from './telemetry/source.js';
import type { GridId } from './ui/deck/model.js';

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
  customKeys: DriverFactory | undefined,
): Promise<InputDriver> {
  const wanted = String(cfg.driver ?? 'auto');
  // Kein automatisches Ausweichen: Knöpfe mit Spiel-Aktion gehen nur ans Spiel, auch wenn es nicht erreichbar ist
  if (wanted === 'game-action') return createRoutedDriver(makeGameAction(), () => (customKeys ?? createWindowsDriver)(log, options));
  const isKeys = wanted === 'auto' || wanted === 'keys';
  const name = isKeys ? (process.platform === 'win32' ? 'windows' : 'mock') : wanted;
  const factory = customKeys && (isKeys || name === 'windows') ? customKeys : drivers[name];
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
    version: '0.13.0',
    roles: ['companion'],
    nav: { label: 'Controls', icon: 'controls', description: 'Fernbedienung' },
    ui: true,
  },

  async setup(ctx) {
    // Erst alles prüfen, dann den Treiber laden: Tippfehler in der Config fallen sofort auf
    const profile = ctx.services.get<CoreSettingsService>(CORE_SETTINGS_SERVICE)?.get().profile ?? 'live';
    const presets = createPresetStore({
      dataDir: ctx.dataDir,
      profile,
      template: loadTemplate(ctx.dir, ctx.config.buttons),
      log: ctx.log,
    });
    const templateKeys = Object.fromEntries(allButtons(presets.standard.template).map((b) => [b.id, b.combo?.spec ?? null]));
    const templates = loadTemplates(ctx.dir, ctx.log);
    const options = parseOptions(ctx.config, ctx.log);
    const telemetry = parseTelemetryConfig(ctx.config.telemetry);

    // Ein gRPC-Client für Telemetrie und Befehle (bei source "off" nur für Befehle, falls game-action gewählt ist)
    let client: GameClient | undefined;
    const needClient = telemetry.source === 'grpc' || ctx.config.driver === 'game-action';
    if (needClient) {
      const locator = ctx.services.get<GameLocator>(GAME_LOCATOR_SERVICE) ?? systemLocator(TARGET_PROCESS);
      client = createGameClient({
        protoDir: join(ctx.dataDir, 'proto'),
        host: telemetry.grpc.host,
        port: telemetry.grpc.port,
        passphrase: createPassphraseSource(telemetry, locator, ctx.log),
        log: ctx.log,
      });
    }
    const driver = await createDriver(
      ctx.config,
      ctx.log,
      options,
      () => createGameActionDriver({ log: ctx.log, transport: createGrpcActionTransport(client!) }),
      ctx.services.get<DriverFactory>(KEYS_DRIVER_SERVICE),
    );

    /** Anzeige „Aufladen“ auf allen Geräten: ms > 0 = Taste ist jetzt unten, 0 = abgebrochen. Wirft nie, die Taste ist dabei unten. */
    function sendCharge(preset: string, id: string, ms: number): void {
      try {
        ctx.ws.broadcast('charge', { preset, id, ms });
      } catch (err) {
        ctx.log.error(`Aufladen von "${id}" nicht gemeldet:`, err);
      }
    }

    /** Löst den Knopf beim Treiber aus und meldet bei einer Haltezeit den Beginn, nach einem Fehler auch den Abbruch. */
    async function drive(preset: string, { id, combo, hold, action }: LayoutButton): Promise<void> {
      // ohne Taste nur bei game-action mit Aktion, dort zählt die Taste nicht (siehe press)
      if (!hold) return driver.press(combo!, hold, action);
      let begun = false;
      try {
        await driver.press(combo!, hold, action, () => {
          begun = true;
          sendCharge(preset, id, hold);
        });
      } catch (err) {
        if (begun) sendCharge(preset, id, 0);
        throw err;
      }
    }

    // Warteschlange: Drücke laufen strikt nacheinander, sonst vermischen sich z. B. Alt und N zweier Buttons
    let chain: Promise<unknown> = Promise.resolve();
    let pending = 0;
    function enqueue(preset: string, button: LayoutButton): Promise<void> {
      if (pending >= MAX_QUEUE) return Promise.reject(new BusyError('Zu viele Eingaben auf einmal'));
      pending++;
      const run = chain.then(() => drive(preset, button));
      chain = run.catch(() => {}).finally(() => pending--);
      return run;
    }

    /** Führt einen Button aus. Gibt eine Fehlermeldung für den Nutzer zurück oder null bei Erfolg. */
    async function press(preset: string, button: LayoutButton): Promise<{ status: number; message: string } | null> {
      const usesActions = driver.name === 'game-action';
      if (!button.combo && !(usesActions && button.action)) {
        return {
          status: 409,
          message: usesActions
            ? 'Für diesen Knopf ist weder eine Spiel-Aktion noch eine Taste hinterlegt. Im Bearbeitungsmodus eine davon festlegen.'
            : 'Für diesen Knopf ist keine Taste hinterlegt. Im Bearbeitungsmodus eine Taste festlegen.',
        };
      }
      try {
        await enqueue(preset, button);
      } catch (err) {
        if (err instanceof ActionError) return { status: err.status, message: err.message };
        if (err instanceof TargetError) return { status: 409, message: err.message };
        if (err instanceof BusyError) return { status: 429, message: err.message };
        ctx.log.error(`Button "${button.id}" (Layout ${preset}) fehlgeschlagen:`, err);
        return { status: 500, message: `Tastendruck fehlgeschlagen: ${(err as Error).message}` };
      }
      ctx.ws.broadcast('pressed', { preset, id: button.id, label: button.label });
      return null;
    }

    // Telemetrie: nur anzeigen. Kein Weg führt von hier zu enqueue()/press().
    const source: TelemetrySource | null = telemetry.source === 'grpc' ? createGrpcSource({ client: client!, log: ctx.log }) : null;
    const shipIndex = telemetry.source === 'off'
      ? null
      : loadShipIndex(join(ctx.dir, 'data', 'ships', 'index.json'), join(ctx.dir, 'ui', 'ships'), (m) => ctx.log.warn(m));
    /** Deck-Seite, die ein Gerät gerade zeigt (Client-ID -> Seite). Nur für die Freigabe der persönlichen Werte. */
    const deckViews = new Map<string, { preset: string; page: string; grid: GridId }>();
    const hub = createTelemetryHub({
      kind: telemetry.source,
      source,
      fieldmap: telemetry.source === 'off' ? {} : loadFieldmap(ctx.dataDir, ctx.dir, ctx.log),
      uiHz: telemetry.uiHz,
      resolveShip: shipIndex ? (st) => resolveShip(st, shipIndex) : undefined,
      send: (msg) => ctx.ws.broadcast('telemetry', msg),
      clientCount: () => ctx.ws.clientCount(),
      // Jedes Mal am aktuellen Layout geprüft: Verschwindet die Kachel oder das Deck, endet auch die Freigabe
      wantsPersonal: () => [...deckViews.values()].some(({ preset, page, grid }) => {
        const store = presets.get(preset);
        return store !== undefined && showsPersonal(store.get(), page, grid);
      }),
      log: ctx.log,
    });
    // Übergabe an andere Module; bisher nutzt noch kein Modul diesen Service.
    const service: ControlsTelemetryService = { get: () => hub.snapshot(), location: () => hub.location(), onChange: (fn) => hub.onChange(fn) };
    ctx.services.provide(CONTROLS_TELEMETRY_SERVICE, service);

    /** true/false, null = unbekannt (Tasten-Treiber, Knopf ohne Aktion oder Liste noch nicht geladen). */
    function availableOf(action: string | undefined): boolean | null {
      const avail = driver.availability?.() ?? null;
      if (!avail || !action) return null;
      return avail[action] === true;
    }
    type Store = typeof presets.standard;
    const availableMap = (store: Store) => Object.fromEntries(buttonsOf(store.get()).map((b) => [b.id, availableOf(b.action)]));
    const view = (preset: string, store: Store) => ({ preset, rev: store.rev(), layout: anyToJson(store.get()), available: availableMap(store) });
    /** Hinweis des Treibers (Befehle im Spiel aus) nur, wenn ein Knopf in irgendeinem Layout eine Spiel-Aktion hat. */
    const updateNotice = () => {
      const usesActions = presets.all().some(([, store]) => buttonsOf(store.get()).some((b) => b.action));
      hub.setNotice(usesActions ? driver.notice?.() ?? null : null);
    };
    const publish = (preset: string, store: Store) => {
      const v = view(preset, store);
      ctx.ws.broadcast('layout', v);
      hub.personalChanged();
      updateNotice();
      return v;
    };
    const publishList = () => {
      const v = { presets: presets.list() };
      ctx.ws.broadcast('layouts', v);
      updateNotice();
      return v;
    };
    /** Ohne Angabe gilt Standard (alte Tabs). Ein unbekanntes Layout ergibt nichts, nie ersatzweise Standard: Dort kann dieselbe ID eine andere Taste haben. */
    function find(id: unknown, preset: unknown = STANDARD, ms?: unknown): { preset: string; button: DeckButton } | { status: number; error: string; id?: string } {
      const store = presets.get(preset);
      if (!store) return { status: 404, error: 'Unbekanntes Layout' };
      const locked = lockedLabel(store.get(), id);
      if (locked !== null) return { status: 409, id: id as string, error: `„${locked}“ ist gesperrt: Das Tool löst diese Aktion nie aus.` };
      const button = buttonsOf(store.get()).find((b) => b.id === id);
      if (!button) return { status: 404, error: 'Unbekannter Button' };
      try {
        return { preset: preset as string, button: withHold(button, ms) };
      } catch (err) {
        return { status: 400, id: button.id, error: (err as Error).message };
      }
    }
    const offAvailability = driver.onAvailability?.(() => {
      updateNotice();
      for (const [preset, store] of presets.all()) ctx.ws.broadcast('availability', { preset, available: availableMap(store) });
    });

    ctx.http.get('/telemetry', async () => ({ kind: 'full', ...hub.snapshot() }));

    const full = (preset: string, store: Store) => ({
      driver: driver.name,
      target: options.target.process,
      testMode: driver.name === 'mock',
      telemetry: telemetry.source,
      profile,
      templateKeys,
      presets: presets.list(),
      ...view(preset, store),
    });
    type PresetQuery = { Querystring: { preset?: unknown } };
    ctx.http.get<PresetQuery>('/layout', async (req) => {
      const store = presets.get(req.query.preset);
      return store ? full(req.query.preset as string, store) : full(STANDARD, presets.standard);
    });

    const layoutBody = { bodyLimit: 128 * 1024, errorHandler: bodyErrorHandler('Layout', '128 KB', ctx.log) };
    ctx.http.put<{ Body: unknown } & PresetQuery>('/layout', layoutBody, async (req, reply) => {
      const { preset = STANDARD } = req.query;
      const store = presets.get(preset);
      if (!store) return reply.code(404).send({ error: 'Unbekanntes Layout' });
      const { layout, rev } = (req.body ?? {}) as { layout?: unknown; rev?: unknown };
      try {
        store.save(layout, rev);
        return publish(preset as string, store);
      } catch (err) {
        if (err instanceof LayoutError) return reply.code(400).send({ error: err.message });
        if (err instanceof LayoutConflictError) return reply.code(409).send({ error: err.message, ...view(preset as string, store) });
        ctx.log.error('Layout nicht gespeichert:', err);
        return reply.code(500).send({ error: `Layout nicht gespeichert: ${(err as Error).message}` });
      }
    });

    ctx.http.delete<PresetQuery>('/layout', async (req, reply) => {
      const { preset = STANDARD } = req.query;
      if (!presets.get(preset)) return reply.code(404).send({ error: 'Unbekanntes Layout' });
      if (preset !== STANDARD) return reply.code(400).send({ error: 'Nur „Standard“ lässt sich zurücksetzen' });
      try {
        presets.standard.reset();
        return publish(STANDARD, presets.standard);
      } catch (err) {
        ctx.log.error('Layout nicht zurückgesetzt:', err);
        return reply.code(500).send({ error: `Layout nicht zurückgesetzt: ${(err as Error).message}` });
      }
    });

    ctx.http.get('/layouts/templates', async () => ({ templates }));

    const presetFailed = (reply: FastifyReply, err: unknown, what: string) => {
      if (err instanceof LayoutError) return reply.code(400).send({ error: err.message });
      if (err instanceof PresetError) return reply.code(err.status).send({ error: err.message });
      ctx.log.error(`Layout nicht ${what}:`, err);
      return reply.code(500).send({ error: `Layout nicht ${what}: ${(err as Error).message}` });
    };

    ctx.http.post<{ Body: unknown }>('/layouts', layoutBody, async (req, reply) => {
      const { name, layout } = (req.body ?? {}) as { name?: unknown; layout?: unknown };
      try {
        const id = presets.create(name, layout);
        publishList();
        return full(id, presets.get(id)!);
      } catch (err) {
        return presetFailed(reply, err, 'angelegt');
      }
    });

    ctx.http.patch<{ Params: { id: string }; Body: unknown }>('/layouts/:id', layoutBody, async (req, reply) => {
      try {
        presets.rename(req.params.id, ((req.body ?? {}) as { name?: unknown }).name);
        return publishList();
      } catch (err) {
        return presetFailed(reply, err, 'umbenannt');
      }
    });

    ctx.http.delete<{ Params: { id: string } }>('/layouts/:id', async (req, reply) => {
      try {
        presets.remove(req.params.id);
        hub.personalChanged();
        return publishList();
      } catch (err) {
        return presetFailed(reply, err, 'gelöscht');
      }
    });

    ctx.http.post<{ Params: { id: string }; Querystring: { preset?: unknown; ms?: unknown } }>('/press/:id', async (req, reply) => {
      // Taste und Aktion nur aus dem Layout des Servers, nie vom Client. ms gilt nur bei Kacheln mit press "held"
      const { preset, ms } = req.query;
      const found = find(req.params.id, preset, typeof ms === 'string' && /^\d{1,9}$/.test(ms) ? Number(ms) : ms);
      if ('error' in found) return reply.code(found.status).send({ error: found.error });
      const failed = await press(found.preset, found.button);
      if (failed) return reply.code(failed.status).send({ error: failed.message });
      return { ok: true };
    });

    ctx.ws.on('press', async (payload, client) => {
      const { id, preset = STANDARD, ms } = (payload ?? {}) as { id?: unknown; preset?: unknown; ms?: unknown };
      const found = find(id, preset, ms);
      if ('error' in found) return client.send('error', { preset, ...(found.id === undefined ? {} : { id: found.id }), message: found.error });
      const failed = await press(found.preset, found.button);
      if (failed) client.send('error', { preset, id: found.button.id, message: failed.message });
    });

    // Gezeigte Deck-Seite { preset, page, grid }; null (und alles Ungültige) meldet ab. Entscheidet nur über persönliche Werte.
    ctx.ws.on('deck-view', (payload, client) => {
      const { preset, page, grid } = (payload ?? {}) as { preset?: unknown; page?: unknown; grid?: unknown };
      if (typeof preset === 'string' && typeof page === 'string' && (grid === 'xl' || grid === 'compact')) deckViews.set(client.id, { preset, page, grid });
      else deckViews.delete(client.id);
      hub.personalChanged();
    });
    ctx.ws.onDisconnect((id) => {
      if (deckViews.delete(id)) hub.personalChanged();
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

    const shown = presets.standard.get();
    const folders = isDeck(shown) ? 0 : shown.items.filter((i) => i.type === 'folder').length;
    ctx.log.info(`${buttonsOf(shown).length} Knöpfe, ${folders} Ordner (Layout ${profile}), ${presets.all().length - 1} eigene Layouts, Treiber: ${driver.name}, Telemetrie: ${telemetry.source}`);
  },

  async stop() {
    const r = running;
    running = undefined;
    await r?.stop();
  },
};

export default mod;
