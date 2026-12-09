import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { EXPERIMENTAL_SERVICE, type ExperimentalService } from '../../core/experimental.js';
import { isObject } from '../../core/json.js';
import { CONTROLS_TELEMETRY_SERVICE, CORE_SETTINGS_SERVICE, type BhModule, type ControlsTelemetryService, type CoreSettingsService, type Logger, type ProfileId } from '../../core/types.js';
import { BORDER_LINES, BORDER_WIDTHS, PALETTE, styleKey } from './ui/buttonStyle.js';
import { ACTION_RE, BUTTON_SHAPES, ButtonError, createButtonStore, HOLD_MAX, HOLD_MIN, LABEL_MAX, MAX_BUTTONS, parsePresets, toDef, type Button, type Preset } from './buttons.js';
import { buttonKey, CanvasError, createCanvasStore, PANEL_IDS, type ElementType, type LayoutConflict, type Occupancy } from './canvas.js';
import { createGameClient, type GameClient } from './game/client.js';
import { createGrpcActionTransport } from './input/actionTransport.js';
import { isBlockedAction } from './input/blocklist.js';
import { ActionError, createGameActionDriver } from './input/gameActionDriver.js';
import type { DriverFactory, DriverOptions, InputDriver } from './input/driver.js';
import { DEFAULT_FOREGROUND, TargetError } from './input/foreground.js';
import { KEY_ALIASES, KEY_NAMES, parseCombo, type KeyCombo } from './input/keys.js';
import { createMockDriver } from './input/mockDriver.js';
import { DEFAULT_TIMING } from './input/sequence.js';
import { createShapeStore, ShapeError, type CustomShape } from './shapes.js';
import { createWindowsDriver } from './input/windowsDriver.js';
import { parseTelemetryConfig } from './telemetry/config.js';
import { createGrpcSource } from './telemetry/grpc.js';
import { createTelemetryHub } from './telemetry/hub.js';
import { loadShipIndex, resolveShip } from './telemetry/ships.js';
import { BUTTON_STATE_FIELDS, parseFieldmap, type FieldMap } from './telemetry/model.js';
import type { TelemetrySource } from './telemetry/source.js';
import { BULGE_STEP, POINT_STEP, customShapeId, customShapeRef, FRAME_MAX, geometryKey, FRAME_MIN, MAX_SHAPES, POINTS_MAX, POINTS_MIN, SHAPE_NAME_MAX, shapeMask } from './ui/shapeGeometry.js';
import { newBudget } from './ui/canvasLayout.js';

/** Button aus der Config (modules.controls.buttons): nur noch Vorgabe, bis es buttons-<profil>.json gibt. */
interface ConfigButton {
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

/** Ergebnis einer Belegungsänderung: Geräte je Profil, deren gespeicherte Anordnung neu platziert wurde. */
interface OccupancyResult { devices: Partial<Record<ProfileId, string[]>> }

function num(raw: unknown, name: string, min: number, max: number, fallback?: number): number | undefined {
  if (raw === undefined) return fallback;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < min || raw > max) {
    throw new Error(`${name} muss eine Zahl zwischen ${min} und ${max} sein`);
  }
  return raw;
}

function parseButtons(raw: unknown): ConfigButton[] {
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
      if (typeof action !== 'string' || !ACTION_RE.test(action)) {
        throw new Error(`${where}: action muss ein Aktionsname sein (z. B. "v_lights")`);
      }
      if (isBlockedAction(action)) throw new Error(`${where}: Aktion "${action}" ist gesperrt (unwiderruflich)`);
    }
    if (seen.has(id)) throw new Error(`Button-ID "${id}" kommt doppelt vor`);
    seen.add(id);
    try {
      return { id, label, combo: parseCombo(key), hold: num(hold, 'hold', HOLD_MIN, HOLD_MAX), icon: icon as string | undefined, state: state as string | undefined, action: action as string | undefined };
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

/**
 * Icon-Namen aus web/icons.js (dieselbe Datei wie in der Oberfläche). Fehlt sie, gilt jeder Name in Icon-Form als
 * bekannt; die Oberfläche zeigt Unbekanntes als neutrales Icon.
 */
async function loadIconCheck(moduleDir: string, log: Logger): Promise<(name: string) => boolean> {
  const file = join(moduleDir, '..', '..', '..', 'web', 'icons.js');
  try {
    const mod = (await import(pathToFileURL(file).href)) as { hasIcon?: unknown };
    if (typeof mod.hasIcon === 'function') return mod.hasIcon as (name: string) => boolean;
    throw new Error('hasIcon fehlt');
  } catch (err) {
    log.warn(`Icon-Liste nicht lesbar (${(err as Error).message}), Symbole werden nur auf die Schreibweise geprüft.`);
    return (name) => /^[A-Za-z][A-Za-z0-9]{0,31}$/.test(name);
  }
}

/** Vorlagen aus data/presets.json; bei einem Fehler keine Vorlagen (Fehler im Log). */
function loadPresets(moduleDir: string, hasIcon: (n: string) => boolean, log: Logger): Preset[] {
  try {
    return parsePresets(JSON.parse(readFileSync(join(moduleDir, 'data', 'presets.json'), 'utf8')), hasIcon);
  } catch (err) {
    log.error('Vorlagen nicht lesbar, „Vorlage laden“ ist leer:', err);
    return [];
  }
}

/** Meldung, wenn eigene Formen gesperrt sind (experimentelle Funktion aus). */
const SHAPES_OFF = 'Eigene Formen sind eine experimentelle Funktion: erst unter Einstellungen → Allgemein „Experimentelle Funktionen“ einschalten.';
const STYLE_OFF = 'Button-Gestaltung ist eine experimentelle Funktion: erst unter Einstellungen → Allgemein „Experimentelle Funktionen“ einschalten.';
const PROFILES: ProfileId[] = ['live', 'ptu'];

/** Belegung der Elemente einer Anordnung: Buttons mit eigener Form belegen die Zellen ihrer Maske. */
function occupancyOf(buttons: readonly Button[], shapeOf: (id: string) => CustomShape | undefined): Occupancy {
  const byKey = new Map<string, CustomShape>();
  for (const b of buttons) {
    const sid = customShapeId(b.shape);
    const shape = sid ? shapeOf(sid) : undefined;
    if (shape) byKey.set(buttonKey(b.id), shape);
  }
  return (id, w, h) => {
    const shape = byKey.get(id);
    return shape ? shapeMask(shape, w, h) : null;
  };
}

/** Fastify-Fehler beim Einlesen eines Körpers (kein JSON, zu groß, …) als deutsche Meldung. what: z. B. "Anordnung". */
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
    version: '0.9.0',
    roles: ['companion'],
    nav: { label: 'Controls', icon: 'controls', description: 'Fernbedienung' },
    ui: true,
  },

  async setup(ctx) {
    // Erst alles prüfen, dann den Treiber laden: Tippfehler in der Config fallen sofort auf
    const configButtons = parseButtons(ctx.config.buttons);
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

    // Buttons je Profil (für alle Geräte gleich), anfangs aus der Config. Profil nur vom Server.
    const settings = ctx.services.get<CoreSettingsService>(CORE_SETTINGS_SERVICE);
    const profile = () => settings?.get().profile ?? 'live';
    const hasIcon = await loadIconCheck(ctx.dir, ctx.log);
    // Eigene Formen (experimentell): Bibliothek für beide Profile; anlegen, ändern und wählen nur mit eingeschaltetem
    // Schalter, vorhandene Buttons mit eigener Form bleiben immer sichtbar und belegen ihre Zellen
    const experimental = ctx.services.get<ExperimentalService>(EXPERIMENTAL_SERVICE);
    const shapeEditorOn = () => experimental?.isOn('controls.shapeEditor') === true;
    /** Gruppenrahmen anlegen und Titel/Stil ändern (experimentell); vorhandene verschieben, Größe, löschen geht immer. */
    const groupsOn = () => experimental?.isOn('controls.groups') === true;
    /** Button-Gestaltung setzen, ändern oder löschen (experimentell); gespeicherte Gestaltung wird immer gezeigt. */
    const styleOn = () => experimental?.isOn('controls.buttonStyle') === true;
    const shapes = createShapeStore({ dataDir: ctx.dataDir, warn: (m) => ctx.log.warn(m) });
    const shapeOf = (id: string) => shapes.get(id);
    const store = createButtonStore({
      dataDir: ctx.dataDir,
      profile,
      seed: configButtons.map(({ combo, ...b }) => ({ ...b, key: combo.spec })),
      hasIcon,
      hasShape: (id) => !!shapes.get(id),
      warn: (m) => ctx.log.warn(m),
    });
    const presets = loadPresets(ctx.dir, hasIcon, ctx.log);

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
      for (const b of store.list()) map[b.id] = availableOf(b.action);
      ctx.ws.broadcast('availability', map);
    });

    ctx.http.get('/telemetry', async () => ({ kind: 'full', ...hub.snapshot() }));

    const view = (b: Button) => {
      const { key, ...def } = toDef(b);
      return { ...def, keys: key, available: availableOf(b.action) };
    };
    ctx.http.get('/buttons', async () => ({
      driver: driver.name,
      target: options.target.process,
      testMode: driver.name === 'mock',
      telemetry: telemetry.source,
      profile: profile(),
      limits: { buttons: MAX_BUTTONS, label: LABEL_MAX, style: { palette: PALETTE, widths: BORDER_WIDTHS, lines: BORDER_LINES } },
      shapes: BUTTON_SHAPES,
      /** Bibliothek eigener Formen (zum Zeichnen der Buttons, auch wenn die experimentelle Funktion aus ist). */
      customShapes: shapes.list(),
      stateFields: BUTTON_STATE_FIELDS,
      buttons: store.list().map(view),
    }));
    // Tastennamen des Treibers (Prüfung und Vorschläge im Button-Dialog; geprüft wird trotzdem hier)
    ctx.http.get('/keys', async () => ({ keys: KEY_NAMES, aliases: KEY_ALIASES }));

    // Andere Geräte laden ihre Buttons neu, wenn sich etwas geändert hat
    const changed = (removed: string[] = []) => ctx.ws.broadcast('buttons', { profile: profile(), removed });
    const buttonFail = (err: unknown, reply: { code(n: number): { send(b: unknown): unknown } }, what: string) => {
      if (err instanceof ButtonError) return reply.code(err.status).send({ error: err.message });
      if (err instanceof CanvasError) return reply.code(409).send({ error: `${what}: ${err.message}` });
      ctx.log.error(`${what}:`, err);
      return reply.code(500).send({ error: `${what}: ${(err as Error).message}` });
    };
    const buttonBody = { bodyLimit: 8 * 1024, errorHandler: bodyErrorHandler('Button', '8 KB', ctx.log) };
    ctx.http.post('/buttons', buttonBody, async (req, reply) => {
      try {
        const body = req.body as { shape?: unknown; style?: unknown } | null;
        if (customShapeId(body?.shape) && !shapeEditorOn()) return reply.code(403).send({ error: SHAPES_OFF });
        if (body?.style != null && !styleOn()) return reply.code(403).send({ error: STYLE_OFF });
        const b = store.create(req.body);
        changed();
        return view(b);
      } catch (err) {
        return buttonFail(err, reply, 'Button nicht angelegt');
      }
    });
    // Neue Form: belegt der Button andere Zellen, werden alle gespeicherten Anordnungen des Profils geprüft (409 bei
    // Überlappung, mit ?relocate=1 werden die betroffenen Elemente verschoben). Zurück zur Standardform geht immer.
    ctx.http.patch<{ Params: { id: string } }>('/buttons/:id', buttonBody, async (req, reply) => {
      try {
        const change = store.prepareUpdate(req.params.id, req.body);
        // Gestaltung: jede Änderung (auch Löschen) nur mit Schalter; andere Änderungen behalten die gespeicherte
        if (styleKey(change.before.style) !== styleKey(change.after.style) && !styleOn()) return reply.code(403).send({ error: STYLE_OFF });
        let moved: OccupancyResult = { devices: {} };
        if (change.before.shape !== change.after.shape) {
          if (customShapeId(change.after.shape) && !shapeEditorOn()) return reply.code(403).send({ error: SHAPES_OFF });
          const p = profile();
          const next = store.list().map((b) => (b.id === change.after.id ? change.after : b));
          const result = changeOccupancy([{ profile: p, occ: occupancyOf(next, shapeOf), fixed: new Set([buttonKey(change.after.id)]) }], relocateWanted(req), 'Die neue Form');
          if ('conflict' in result) return reply.code(409).send(result.conflict);
          moved = result;
        }
        const b = change.commit();
        changed();
        announceMoves(moved);
        return view(b);
      } catch (err) {
        return buttonFail(err, reply, 'Button nicht geändert');
      }
    });
    ctx.http.delete<{ Params: { id: string } }>('/buttons/:id', async (req, reply) => {
      try {
        if (!store.remove(req.params.id)) return reply.code(404).send({ error: 'Unbekannter Button' });
        changed([req.params.id]);
        return { ok: true };
      } catch (err) {
        return buttonFail(err, reply, 'Button nicht gelöscht');
      }
    });

    // Vorlagen (Standardbelegung von Star Citizen): ersetzen oder ergänzen
    ctx.http.get('/presets', async () => ({ presets }));
    const presetBody = { bodyLimit: 1024, errorHandler: bodyErrorHandler('Vorlage', '1 KB', ctx.log) };
    ctx.http.post<{ Params: { id: string } }>('/presets/:id', presetBody, async (req, reply) => {
      const preset = presets.find((p) => p.id === req.params.id);
      if (!preset) return reply.code(404).send({ error: 'Unbekannte Vorlage' });
      const body = req.body as { mode?: unknown } | null;
      const keys = isObject(body) ? Object.keys(body).filter((k) => k !== 'mode') : [];
      if (!isObject(body) || keys.length || (body.mode !== 'replace' && body.mode !== 'add')) {
        return reply.code(400).send({ error: 'mode muss "replace" (ersetzen) oder "add" (hinzufügen) sein' });
      }
      try {
        const result = store.applyPreset(preset, body.mode);
        changed(result.removed);
        return { ...result, buttons: store.list().map(view) };
      } catch (err) {
        return buttonFail(err, reply, 'Vorlage nicht geladen');
      }
    });

    // Freie Anordnung je Gerät: Positionen getrennt von den Button-Definitionen, Profil nur vom Server
    const panels = new Map<string, ElementType>([[PANEL_IDS.log, 'panel']]);
    if (telemetry.source !== 'off') {
      panels.set(PANEL_IDS.telemetry, 'panel');
      panels.set(PANEL_IDS.ship, 'panel');
    }
    const canvas = createCanvasStore({
      dataDir: ctx.dataDir,
      profile,
      known: (p) => new Map<string, ElementType>([...store.listOf(p).map((b): [string, ElementType] => [buttonKey(b.id), 'button']), ...panels]),
      occupancy: (p) => occupancyOf(store.listOf(p), shapeOf),
      warn: (m) => ctx.log.warn(m),
    });
    // ---- Belegung ändern (neue Form eines Buttons, geänderte eigene Form) ----
    /** Bestätigt: betroffene Elemente neu platzieren (?relocate=1). */
    const relocateWanted = (req: { query: unknown }) => (req.query as { relocate?: unknown } | undefined)?.relocate === '1';
    /** Name eines Elements für Meldungen. */
    function elementName(p: ProfileId, id: string): string {
      if (id === PANEL_IDS.log) return 'Rückmeldung';
      if (id === PANEL_IDS.telemetry) return 'Instrumente';
      if (id === PANEL_IDS.ship) return 'Schiff';
      if (id.startsWith('#h-')) return 'eine Überschrift';
      if (id.startsWith('#l-')) return 'eine Trennlinie';
      if (id.startsWith('#g-')) return 'ein Gruppenrahmen';
      const b = store.listOf(p).find((x) => buttonKey(x.id) === id);
      return b ? `„${b.label}“` : id;
    }
    /**
     * Prüft eine geplante Belegung je Profil gegen alle gespeicherten Anordnungen. Ohne Überlappung oder mit relocate:
     * betroffene Elemente verschieben und speichern (erst alle Anordnungen, danach speichert der Aufrufer die Änderung;
     * bricht es dazwischen ab, ist höchstens etwas verschoben, nie überlappend). Sonst { conflict } für eine 409.
     * Findet ein betroffenes Element keinen freien Platz, gibt es immer die 409, aber ohne relocate (Neu-Platzieren
     * ginge nicht): Der Nutzer muss erst selbst Platz schaffen.
     */
    function changeOccupancy(plans: { profile: ProfileId; occ: Occupancy; fixed: ReadonlySet<string> }[], relocate: boolean, what: string): OccupancyResult | { conflict: unknown } {
      // Ein Prüfbudget für den ganzen Vorgang (alle Profile und Anordnungen)
      const budget = newBudget();
      const planned = plans.map((x) => ({ profile: x.profile, plan: canvas.planChange(x.profile, x.occ, x.fixed, budget) }));
      const conflicts: LayoutConflict[] = planned.flatMap((x) => x.plan.conflicts);
      const stuck = conflicts.filter((c) => c.unplaced.length);
      if (conflicts.length && (!relocate || stuck.length)) {
        const both = new Set(conflicts.map((c) => c.profile)).size > 1;
        const devName = (c: LayoutConflict) => `${c.name ? `„${c.name}“` : 'unbenanntes Gerät'}${both ? ` (${c.profile.toUpperCase()})` : ''}`;
        const where = conflicts.map((c) => {
          const pairs = c.pairs.slice(0, 3).map(([a, b]) => `${elementName(c.profile, a)} und ${elementName(c.profile, b)}`);
          return `${devName(c)}: ${pairs.join(', ')}${c.pairs.length > 3 ? ' …' : ''}`;
        });
        const n = conflicts.length;
        const head = `${what} überdeckt in ${n === 1 ? 'einer gespeicherten Anordnung' : `${n} gespeicherten Anordnungen`} andere Elemente (${where.join('; ')}).`;
        const tail = stuck.length
          ? ` Neu platzieren geht nicht: Auf der Fläche ist kein freier Platz für ${stuck.map((c) => `${c.unplaced.slice(0, 3).map((id) => elementName(c.profile, id)).join(', ')}${c.unplaced.length > 3 ? ' …' : ''} (${devName(c)})`).join('; ')}. Erst in der Anordnung Platz schaffen (Elemente ausblenden oder verkleinern) oder eine kleinere Form wählen.`
          : ' „Betroffene Elemente neu platzieren“ verschiebt sie auf freie Plätze.';
        return {
          conflict: {
            error: head + tail,
            ...(stuck.length ? {} : { relocate: 'relocate=1' }),
            conflicts: conflicts.map((c) => ({
              ...c,
              names: Object.fromEntries([...new Set([...c.pairs.flat(), ...c.moved, ...c.unplaced])].map((id) => [id, elementName(c.profile, id)])),
            })),
          },
        };
      }
      const devices: Partial<Record<ProfileId, string[]>> = {};
      for (const x of planned) {
        const written = x.plan.apply();
        if (written.length) devices[x.profile] = written;
      }
      return { devices };
    }
    /** Geräte, deren gespeicherte Anordnung verschoben wurde, laden sie neu (WS controls:canvas). */
    function announceMoves(result: OccupancyResult): void {
      for (const [p, devices] of Object.entries(result.devices)) {
        ctx.log.info(`Anordnung neu platziert (${p.toUpperCase()}): ${devices.length} Gerät(e)`);
        ctx.ws.broadcast('canvas', { profile: p, devices });
      }
    }

    // ---- Eigene Formen (experimentell, Bibliothek für beide Profile) ----
    const shapeFail = (err: unknown, reply: { code(n: number): { send(b: unknown): unknown } }, what: string) => {
      if (err instanceof ShapeError) return reply.code(err.status).send({ error: err.message });
      if (err instanceof CanvasError) return reply.code(409).send({ error: err.message });
      ctx.log.error(`${what}:`, err);
      return reply.code(500).send({ error: `${what}: ${(err as Error).message}` });
    };
    /** Buttons beider Profile, die eine Form benutzen. */
    const usersOf = (id: string) =>
      PROFILES.flatMap((p) => store.listOf(p).filter((b) => b.shape === customShapeRef(id)).map((b) => ({ profile: p, id: b.id, label: b.label })));
    const shapesChanged = (ids: string[]) => ctx.ws.broadcast('shapes', { ids });
    const shapeBody = { bodyLimit: 16 * 1024, errorHandler: bodyErrorHandler('Form', '16 KB', ctx.log) };
    ctx.http.get('/shapes', async () => ({
      experimental: shapeEditorOn(),
      limits: { shapes: MAX_SHAPES, name: SHAPE_NAME_MAX, frameMin: FRAME_MIN, frameMax: FRAME_MAX, pointsMin: POINTS_MIN, pointsMax: POINTS_MAX, pointStep: POINT_STEP, bulgeStep: BULGE_STEP },
      shapes: shapes.list().map((x) => ({ ...x, usedBy: usersOf(x.id) })),
    }));
    ctx.http.post('/shapes', shapeBody, async (req, reply) => {
      if (!shapeEditorOn()) return reply.code(403).send({ error: SHAPES_OFF });
      try {
        const shape = shapes.prepareCreate(req.body);
        shapes.save(shape);
        shapesChanged([shape.id]);
        return shape;
      } catch (err) {
        return shapeFail(err, reply, 'Form nicht angelegt');
      }
    });
    /** Ändern: PUT ersetzt Name und Geometrie, PATCH nur die angegebenen Felder. Benutzte Formen: wie beim Button. */
    const updateShape = (partial: boolean) => async (req: { params: { id: string }; body: unknown; query: unknown }, reply: { code(n: number): { send(b: unknown): unknown } }) => {
      if (!shapeEditorOn()) return reply.code(403).send({ error: SHAPES_OFF });
      try {
        const id = req.params.id;
        const next = shapes.prepareUpdate(id, req.body, { partial });
        const old = shapes.get(id)!;
        let moved: OccupancyResult = { devices: {} };
        if (geometryKey(old) !== geometryKey(next)) {
          const plans = PROFILES.flatMap((p) => {
            const buttons = store.listOf(p);
            const users = buttons.filter((b) => b.shape === customShapeRef(id));
            if (!users.length) return [];
            const occ = occupancyOf(buttons, (sid) => (sid === id ? next : shapeOf(sid)));
            return [{ profile: p, occ, fixed: new Set(users.map((b) => buttonKey(b.id))) }];
          });
          const result = changeOccupancy(plans, relocateWanted(req), 'Die geänderte Form');
          if ('conflict' in result) return reply.code(409).send(result.conflict);
          moved = result;
        }
        shapes.save(next);
        shapesChanged([id]);
        announceMoves(moved);
        return next;
      } catch (err) {
        return shapeFail(err, reply, 'Form nicht geändert');
      }
    };
    ctx.http.put<{ Params: { id: string } }>('/shapes/:id', shapeBody, updateShape(false));
    ctx.http.patch<{ Params: { id: string } }>('/shapes/:id', shapeBody, updateShape(true));
    ctx.http.delete<{ Params: { id: string } }>('/shapes/:id', async (req, reply) => {
      if (!shapeEditorOn()) return reply.code(403).send({ error: SHAPES_OFF });
      try {
        const id = req.params.id;
        if (!shapes.get(id)) return reply.code(404).send({ error: 'Unbekannte Form' });
        const users = usersOf(id);
        if (users.length) {
          const list = users.slice(0, 8).map((u) => `„${u.label}“ (${u.profile.toUpperCase()})`).join(', ');
          return reply.code(409).send({ error: `Die Form wird noch benutzt von ${list}${users.length > 8 ? ' …' : ''}. Erst diesen Buttons eine andere Form geben.`, buttons: users });
        }
        shapes.remove(id);
        shapesChanged([id]);
        return { ok: true };
      } catch (err) {
        return shapeFail(err, reply, 'Form nicht gelöscht');
      }
    });

    const deviceOf = (req: { query: unknown }) => (req.query as { device?: unknown } | undefined)?.device;
    /** Antwort zu einem CanvasError: Meldung und (falls gesetzt) Kennung für die Oberfläche. */
    const canvasFail = (err: CanvasError) => (err.code ? { error: err.message, code: err.code } : { error: err.message });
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
        if (err instanceof CanvasError) return reply.code(err.status ?? 400).send(canvasFail(err));
        ctx.log.error('Anordnung nicht gelöscht:', err);
        return reply.code(500).send({ error: `Anordnung nicht gelöscht: ${(err as Error).message}` });
      }
    });
    // Fehler beim Einlesen des Körpers (kein JSON, __proto__, zu groß) mit deutscher Meldung statt der von Fastify
    ctx.http.put('/canvas', { bodyLimit: 64 * 1024, errorHandler: bodyErrorHandler('Anordnung', '64 KB', ctx.log) }, async (req, reply) => {
      try {
        return canvas.put(deviceOf(req), req.body, { groupEdits: groupsOn() });
      } catch (err) {
        // 409 mit code 'veraltet': Seite einer älteren Version (Raster 24 px), sie soll neu laden
        if (err instanceof CanvasError) return reply.code(err.status ?? 400).send(canvasFail(err));
        ctx.log.error('Anordnung nicht gespeichert:', err);
        return reply.code(500).send({ error: `Anordnung nicht gespeichert: ${(err as Error).message}` });
      }
    });

    ctx.http.post<{ Params: { id: string } }>('/press/:id', async (req, reply) => {
      // Taste und Aktion nur aus dem Speicher des Servers, nie vom Client
      const button = store.get(req.params.id);
      if (!button) return reply.code(404).send({ error: 'Unbekannter Button' });
      const failed = await press(button);
      if (failed) return reply.code(failed.status).send({ error: failed.message });
      return { ok: true };
    });

    ctx.ws.on('press', async (payload, client) => {
      const id = (payload as { id?: unknown } | null)?.id;
      const button = typeof id === 'string' ? store.get(id) : undefined;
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

    ctx.log.info(`${store.list().length} Buttons, Treiber: ${driver.name}, Telemetrie: ${telemetry.source}`);
  },

  async stop() {
    const r = running;
    running = undefined;
    await r?.stop();
  },
};

export default mod;
