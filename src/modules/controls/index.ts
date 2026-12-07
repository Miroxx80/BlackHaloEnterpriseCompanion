import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isObject } from '../../core/json.js';
import { CONTROLS_TELEMETRY_SERVICE, CORE_SETTINGS_SERVICE, type BhModule, type ControlsTelemetryService, type CoreSettingsService, type Logger } from '../../core/types.js';
import { buttonKey, CanvasError, createCanvasStore, PANEL_IDS, type ElementType } from './canvas.js';
import { createGameClient, type GameClient } from './game/client.js';
import { createGrpcActionTransport } from './input/actionTransport.js';
import { isBlockedAction } from './input/blocklist.js';
import { ActionError, createGameActionDriver } from './input/gameActionDriver.js';
import type { DriverFactory, DriverOptions, InputDriver } from './input/driver.js';
import { DEFAULT_FOREGROUND, TargetError } from './input/foreground.js';
import { parseCombo, type KeyCombo } from './input/keys.js';
import { createMockDriver } from './input/mockDriver.js';
import { DEFAULT_TIMING } from './input/sequence.js';
import { createWindowsDriver } from './input/windowsDriver.js';
import { parseTelemetryConfig } from './telemetry/config.js';
import { createGrpcSource } from './telemetry/grpc.js';
import { createTelemetryHub } from './telemetry/hub.js';
import { loadShipIndex, resolveShip } from './telemetry/ships.js';
import { BUTTON_STATE_FIELDS, parseFieldmap, type FieldMap } from './telemetry/model.js';
import type { TelemetrySource } from './telemetry/source.js';

interface Button {
  id: string;
  label: string;
  combo: KeyCombo;
  /** Taste so lange halten (ms). Ohne: kurzer Druck. */
  hold?: number;
  /** Icon-Name aus web/icons.js (z. B. "gear"). Unbekannte Namen zeigt die Oberfläche als neutrales Icon. */
  icon?: string;
  /** Normfeld aus der Telemetrie, dessen Wert der Button anzeigt (nur Anzeige, löst nie etwas aus). */
  state?: string;
  /** Aktionsname des Spiels (Treiber game-action), z. B. "v_lights". */
  action?: string;
}

/** Verfügbare Eingabe-Treiber. "auto" wählt unter Windows "windows", sonst "mock". */
const drivers: Record<string, DriverFactory> = {
  mock: createMockDriver,
  windows: createWindowsDriver,
};

/** Mehr wartende Drücke werden abgelehnt, statt sich aufzustauen (z. B. Dauerfeuer auf einen Button). */
const MAX_QUEUE = 5;

class BusyError extends Error {}

function num(raw: unknown, name: string, min: number, max: number, fallback?: number): number | undefined {
  if (raw === undefined) return fallback;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < min || raw > max) {
    throw new Error(`${name} muss eine Zahl zwischen ${min} und ${max} sein`);
  }
  return raw;
}

function parseButtons(raw: unknown): Button[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.map((b, i) => {
    const { id, label, key, hold, icon, state, action } = (b ?? {}) as Record<string, unknown>;
    const where = `Button #${i + 1}${typeof id === 'string' ? ` ("${id}")` : ''}`;
    if (typeof id !== 'string' || typeof label !== 'string' || typeof key !== 'string') {
      throw new Error(`${where}: id, label und key müssen Strings sein`);
    }
    if (icon !== undefined && (typeof icon !== 'string' || !/^[A-Za-z][A-Za-z0-9]{0,31}$/.test(icon))) {
      throw new Error(`${where}: icon muss ein Icon-Name sein (z. B. "gear")`);
    }
    if (state !== undefined && (typeof state !== 'string' || !(BUTTON_STATE_FIELDS as readonly string[]).includes(state))) {
      throw new Error(`${where}: state "${String(state)}" ist kein erlaubtes Feld (erlaubt: ${BUTTON_STATE_FIELDS.join(', ')})`);
    }
    if (action !== undefined) {
      if (typeof action !== 'string' || !/^[a-z][a-z0-9_]{1,63}$/.test(action)) {
        throw new Error(`${where}: action muss ein Aktionsname sein (z. B. "v_lights")`);
      }
      if (isBlockedAction(action)) throw new Error(`${where}: Aktion "${action}" ist gesperrt (unwiderruflich)`);
    }
    if (seen.has(id)) throw new Error(`Button-ID "${id}" kommt doppelt vor`);
    seen.add(id);
    try {
      return { id, label, combo: parseCombo(key), hold: num(hold, 'hold', 10, 10000), icon: icon as string | undefined, state: state as string | undefined, action: action as string | undefined };
    } catch (err) {
      throw new Error(`${where}: ${(err as Error).message}`);
    }
  });
}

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
    version: '0.4.0',
    roles: ['companion'],
    nav: { label: 'Controls', icon: 'controls', description: 'Fernbedienung' },
    ui: true,
  },

  async setup(ctx) {
    // Erst alles prüfen, dann den Treiber laden: Tippfehler in der Config fallen sofort auf
    const buttons = parseButtons(ctx.config.buttons);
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

    // Warteschlange: Drücke laufen strikt nacheinander, sonst vermischen sich z. B. Alt und N zweier Buttons
    let chain: Promise<unknown> = Promise.resolve();
    let pending = 0;
    function enqueue(combo: KeyCombo, holdMs?: number, action?: string): Promise<void> {
      if (pending >= MAX_QUEUE) return Promise.reject(new BusyError('Zu viele Eingaben auf einmal'));
      pending++;
      const run = chain.then(() => driver.press(combo, holdMs, action));
      chain = run.catch(() => {}).finally(() => pending--);
      return run;
    }

    /** Führt einen Button aus. Gibt eine Fehlermeldung für den Nutzer zurück oder null bei Erfolg. */
    async function press(button: Button): Promise<{ status: number; message: string } | null> {
      try {
        await enqueue(button.combo, button.hold, button.action);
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
    const offAvailability = driver.onAvailability?.(() => {
      const map: Record<string, boolean | null> = {};
      for (const b of buttons) map[b.id] = availableOf(b.action);
      ctx.ws.broadcast('availability', map);
    });

    ctx.http.get('/telemetry', async () => ({ kind: 'full', ...hub.snapshot() }));

    ctx.http.get('/buttons', async () => ({
      driver: driver.name,
      target: options.target.process,
      testMode: driver.name === 'mock',
      telemetry: telemetry.source,
      buttons: buttons.map(({ id, label, combo, hold, icon, state, action }) => ({ id, label, keys: combo.spec, hold, icon, state, action, available: availableOf(action) })),
    }));

    // Freie Anordnung je Gerät: Positionen getrennt von den Button-Definitionen, Profil nur vom Server
    const settings = ctx.services.get<CoreSettingsService>(CORE_SETTINGS_SERVICE);
    const known = new Map<string, ElementType>(buttons.map((b) => [buttonKey(b.id), 'button']));
    known.set(PANEL_IDS.log, 'panel');
    if (telemetry.source !== 'off') {
      known.set(PANEL_IDS.telemetry, 'panel');
      known.set(PANEL_IDS.ship, 'panel');
    }
    const canvas = createCanvasStore({
      dataDir: ctx.dataDir,
      profile: () => settings?.get().profile ?? 'live',
      known,
      warn: (m) => ctx.log.warn(m),
    });
    const deviceOf = (req: { query: unknown }) => (req.query as { device?: unknown } | undefined)?.device;
    ctx.http.get('/canvas', async (req, reply) => {
      try {
        return canvas.get(deviceOf(req));
      } catch (err) {
        if (err instanceof CanvasError) return reply.code(400).send({ error: err.message });
        throw err;
      }
    });
    // Gespeicherte Anordnungen im laufenden Profil (für "Von Gerät übernehmen"): nur Kennung, Name, Zeit, Anzahl
    ctx.http.get('/canvas/devices', async () => ({ devices: canvas.devices() }));
    ctx.http.delete('/canvas', async (req, reply) => {
      try {
        if (!canvas.remove(deviceOf(req))) return reply.code(404).send({ error: 'Für dieses Gerät ist keine Anordnung gespeichert' });
        return { ok: true };
      } catch (err) {
        if (err instanceof CanvasError) return reply.code(400).send({ error: err.message });
        ctx.log.error('Anordnung nicht gelöscht:', err);
        return reply.code(500).send({ error: `Anordnung nicht gelöscht: ${(err as Error).message}` });
      }
    });
    // Fehler beim Einlesen des Körpers (kein JSON, __proto__, zu groß) mit deutscher Meldung statt der von Fastify
    const bodyError = (err: { statusCode?: number; message: string }, _req: unknown, reply: { code(n: number): { send(b: unknown): unknown } }) => {
      const status = err.statusCode ?? 500;
      if (status === 413) return reply.code(413).send({ error: 'Anordnung ist zu groß (höchstens 64 KB)' });
      if (status === 415) return reply.code(415).send({ error: 'Anordnung muss als JSON gesendet werden' });
      if (status === 400) return reply.code(400).send({ error: 'Anordnung ist kein gültiges JSON' });
      ctx.log.error('Anordnung nicht gespeichert:', err);
      return reply.code(status >= 400 && status < 600 ? status : 500).send({ error: `Anordnung nicht gespeichert: ${err.message}` });
    };
    ctx.http.put('/canvas', { bodyLimit: 64 * 1024, errorHandler: bodyError }, async (req, reply) => {
      try {
        return canvas.put(deviceOf(req), req.body);
      } catch (err) {
        if (err instanceof CanvasError) return reply.code(400).send({ error: err.message });
        ctx.log.error('Anordnung nicht gespeichert:', err);
        return reply.code(500).send({ error: `Anordnung nicht gespeichert: ${(err as Error).message}` });
      }
    });

    ctx.http.post<{ Params: { id: string } }>('/press/:id', async (req, reply) => {
      const button = buttons.find((b) => b.id === req.params.id);
      if (!button) return reply.code(404).send({ error: 'Unbekannter Button' });
      const failed = await press(button);
      if (failed) return reply.code(failed.status).send({ error: failed.message });
      return { ok: true };
    });

    ctx.ws.on('press', async (payload, client) => {
      const id = (payload as { id?: unknown } | null)?.id;
      const button = typeof id === 'string' ? buttons.find((b) => b.id === id) : undefined;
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

    ctx.log.info(`${buttons.length} Buttons, Treiber: ${driver.name}, Telemetrie: ${telemetry.source}`);
  },

  async stop() {
    const r = running;
    running = undefined;
    await r?.stop();
  },
};

export default mod;
