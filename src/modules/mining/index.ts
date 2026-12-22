import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { FastifyReply } from 'fastify';
import {
  CONTROLS_TELEMETRY_SERVICE,
  DEV_DEFAULTS,
  DEV_SETTINGS_SERVICE,
  SAMPLE_STORES_SERVICE,
  SCREEN_CAPTURE_SERVICE,
  type BhModule,
  type ControlsTelemetryService,
  type DevSettings,
  type DevSettingsService,
  type SampleStore,
  type ScreenCaptureService,
} from '../../core/types.js';
import { calculate, DEFAULT_OPTIONS, InputError, PCT_SUM_RANGE, POWER_BONUS_RANGE } from './calc.js';
import { overlayLabel } from './overlayText.js';
import { kiloClass, knownSignatures, matchSignature, parseSignature, signatureTable, summarizeSignature } from './signature.js';
import { createScanValidator, emptyDraft, MAX_PARTS, type ScanDraft } from './scanState.js';
import { noDetector, noReader, type LineReader, type TextDetector } from './ocr/engine.js';
import { ScreenError } from './ocr/image.js';
import { readScan, type OcrResult } from './ocr/pipeline.js';
import { confirmByWitnesses, fieldValue, type WitnessRead } from './ocr/witness.js';
import { createPaddleDetector, createPaddleReader } from './ocr/paddle.js';
import { BLACKHALO_MODEL, BlackHaloLoadError, createBlackHaloReader, type BlackHaloReader } from './ocr/blackhalo.js';
import { loadGlyphModel } from './ocr/glyphs.js';
import { DEFAULT_TRACKER, liveFrame, readSignatures, SIGNATURE_BAND, SignatureTracker, trackerOptionsFor, type LiveContact, type LiveFrameState, type SignatureTrace } from './ocr/signatures.js';
import { frameHash } from '../../core/frameHash.js';
import { loadTagFont } from './ocr/tagfont.js';
import { DEFAULT_LIVE_PACING, DEFAULT_SCAN_PACING, FrameRate, isLiveMode, liveInterval, livePause, scanPause, ScanScheduler, SharedCpu, type LiveMode, type ScanOutcome, type ScanPhase, type ScanReadResult, type ScanWhy } from './livePacing.js';
import { ChangeDetector } from './panelChange.js';
import { LiveScanVoter } from './liveScan.js';
import { AutoPlace } from './autoPlace.js';
import { DEFAULT_SERVER_PERF, parseServerPerfSettings, SERVER_FPS_RANGE, ServerPerf } from './serverPerf.js';
import { PROSPECTOR_1080 } from './ocr/layout.js';
import { loadWin32 } from '../controls/input/win32.js';
import sharp from 'sharp';
import type { CalcOptions, Dataset, LoadoutInput, ScanInput } from './types.js';

/** Ein gespeichertes Loadout (Schiff + Laser + Module). */
interface SavedLoadout extends LoadoutInput {
  id: string;
  name: string;
  shipId: string;
}

interface LoadoutStore {
  activeId: string;
  loadouts: SavedLoadout[];
  /**
   * Zählt jede Änderung hoch. Ein Gerät muss beim Speichern den Stand mitschicken, den es kennt.
   * So überschreibt das Handy nicht, was am PC inzwischen geändert wurde (HTTP 409).
   */
  revision: number;
  /**
   * Loadouts, die nicht mehr zu den Spieldaten passen (z. B. Modul nach einem Patch entfernt).
   * Sie bleiben in der Datei erhalten, damit nichts verloren geht, werden aber nicht angeboten.
   */
  stale: unknown[];
}

const MAX_LOADOUTS = 50;

/** Wählbare Texterkennung (Zeilenerkennung): BlackHaloOCR (eigenes Modell, Standard seit 0.3.2) oder PaddleOCR. */
type OcrEngineId = 'paddle' | 'blackhalo';
/** Live-Bild verworfen, weil während des Lesens die Texterkennung gewechselt hat (kein Fehler). */
class EngineSwitched extends Error {}

/** Ausstehendes Speichern beim Beenden sofort erledigen (gesetzt in setup). */
let flushPending: (() => void) | null = null;
let stopLive: (() => void) | null = null;
let stopScanLive: (() => void) | null = null;
/** Laufende Vergleichsbilder abbrechen (gesetzt in setup). */
let cancelWitnesses: (() => void) | null = null;

/** Zeitstempel für Dateinamen (ISO ohne ":" und "."). */
const stamp = (d = new Date()) => d.toISOString().replace(/[:.]/g, '-');

function loadDataset(dir: string): Dataset {
  const file = join(dir, 'data', 'dataset.json');
  if (!existsSync(file)) throw new Error(`Datensatz fehlt: ${file} (npm run build kopiert ihn nach dist)`);
  return JSON.parse(readFileSync(file, 'utf8')) as Dataset;
}

/**
 * Mining Companion: Scan-Werte eingeben oder per OCR einlesen, Loadout wählen, Ergebnis wie Bedrock.
 * Rechenkern: calc.ts. Daten: data/dataset.json (scripts/mining-data.mjs).
 */
const mod: BhModule = {
  manifest: {
    id: 'mining',
    name: 'Mining',
    version: '0.4.0',
    roles: ['companion'],
    nav: { label: 'Mining', icon: 'mining', description: 'Mining Companion' },
    ui: true,
  },

  setup(ctx) {
    const data = loadDataset(ctx.dir);
    const storeFile = join(ctx.dataDir, 'loadouts.json');

    const defaultLoadout = (): SavedLoadout => {
      const ship = data.ships[0];
      return { id: randomUUID(), name: `${ship.name} (Standard)`, shipId: ship.id, laserId: ship.heads[0].stockLaser, moduleIds: [], powerBonusPct: 0 };
    };

    /** Prüft ein Loadout gegen den Datensatz. Wirft InputError mit verständlicher Meldung. */
    function validateLoadout(raw: unknown): SavedLoadout {
      const l = (raw ?? {}) as Record<string, unknown>;
      const name = typeof l.name === 'string' ? l.name.trim().slice(0, 60) : '';
      if (!name) throw new InputError('Loadout braucht einen Namen');
      const ship = data.ships.find((s) => s.id === l.shipId);
      if (!ship) throw new InputError(`Unbekanntes Schiff "${String(l.shipId)}"`);
      const laser = data.lasers.find((x) => x.id === l.laserId);
      if (!laser) throw new InputError(`Unbekannter Laser "${String(l.laserId)}"`);
      const head = ship.heads[0];
      if (laser.size !== head.size) throw new InputError(`${laser.name} (S${laser.size}) passt nicht in die ${ship.name} (S${head.size})`);
      // Sonderlaser (Pitman, Hyūn) tragen den Schiffsnamen als Pflicht-Tag, z. B. "DRAK_Golem"
      const special = laser.requiredTags.filter((t) => t !== 'miningMount');
      if (special.length && !special.includes(ship.id)) throw new InputError(`${laser.name} passt nur in ein bestimmtes Schiff`);
      const moduleIds = Array.isArray(l.moduleIds) ? l.moduleIds.filter((x): x is string => typeof x === 'string' && x !== '') : [];
      if (moduleIds.length > laser.slots) throw new InputError(`${laser.name} hat nur ${laser.slots} Modul-Slot(s)`);
      for (const id of moduleIds) if (!data.modules.some((m) => m.id === id)) throw new InputError(`Unbekanntes Modul "${id}"`);
      const id = typeof l.id === 'string' && /^[\w-]{1,64}$/.test(l.id) ? l.id : randomUUID();
      // Crafting-Bonus auf die Laserleistung in %, fehlt bei älteren Einträgen
      const bonus = l.powerBonusPct ?? 0;
      if (typeof bonus !== 'number' || !Number.isFinite(bonus) || bonus < POWER_BONUS_RANGE[0] || bonus > POWER_BONUS_RANGE[1]) {
        throw new InputError(`Crafting-Bonus muss zwischen ${POWER_BONUS_RANGE[0]} und ${POWER_BONUS_RANGE[1]} % liegen`);
      }
      return { id, name, shipId: ship.id, laserId: laser.id, moduleIds, powerBonusPct: Math.round(bonus * 100) / 100 };
    }

    function freshStore(stale: unknown[] = []): LoadoutStore {
      const d = defaultLoadout();
      return { activeId: d.id, loadouts: [d], revision: 1, stale };
    }

    /** Sicherungskopie einer Datei, die nicht gelesen werden konnte, bevor sie ersetzt wird. */
    function backupBrokenFile(reason: string) {
      const backup = `${storeFile}.kaputt-${stamp()}`;
      try {
        copyFileSync(storeFile, backup);
        ctx.log.warn(`loadouts.json nicht lesbar (${reason}), Sicherung: ${backup}. Starte mit Standard.`);
      } catch {
        ctx.log.warn(`loadouts.json nicht lesbar (${reason}). Starte mit Standard.`);
      }
    }

    function readStore(): LoadoutStore {
      if (!existsSync(storeFile)) return freshStore();
      let raw: Partial<LoadoutStore>;
      try {
        raw = JSON.parse(readFileSync(storeFile, 'utf8'));
        if (typeof raw !== 'object' || raw === null || !Array.isArray(raw.loadouts)) throw new Error('unerwarteter Aufbau');
      } catch (err) {
        backupBrokenFile((err as Error).message);
        return freshStore();
      }
      const stale: unknown[] = Array.isArray(raw.stale) ? raw.stale : [];
      const loadouts: SavedLoadout[] = [];
      for (const l of raw.loadouts!) {
        try {
          loadouts.push(validateLoadout(l));
        } catch (err) {
          // Nicht löschen, sondern beiseitelegen: nach einem Daten-Update evtl. reparierbar
          stale.push(l);
          ctx.log.warn(`Loadout "${(l as { name?: string })?.name}" passt nicht mehr zu den Spieldaten: ${(err as Error).message}`);
        }
      }
      if (!loadouts.length) return freshStore(stale);
      const activeId = loadouts.some((l) => l.id === raw.activeId) ? raw.activeId! : loadouts[0].id;
      const revision = Number.isInteger(raw.revision) && raw.revision! > 0 ? raw.revision! : 1;
      return { activeId, loadouts, revision, stale };
    }

    function writeStore(store: LoadoutStore) {
      writeFileSync(storeFile + '.tmp', JSON.stringify(store, null, 2));
      renameSync(storeFile + '.tmp', storeFile);
    }

    let store = readStore();

    const badRequest = (reply: { code(n: number): { send(b: unknown): unknown } }, err: unknown) => {
      if (err instanceof InputError) return reply.code(400).send({ error: err.message });
      throw err;
    };

    /** Datensatz für die Oberfläche (Auswahllisten). */
    ctx.http.get('/data', async () => ({
      build: data.build,
      ships: data.ships,
      lasers: data.lasers,
      modules: data.modules,
      gadgets: data.gadgets,
      ores: data.ores,
      defaults: DEFAULT_OPTIONS,
      /** Grenzen, die die Oberfläche schon beim Tippen prüft (dieselben wie hier im Server). */
      limits: { powerBonus: POWER_BONUS_RANGE, maxParts: MAX_PARTS, pctSum: PCT_SUM_RANGE },
      signatures: {
        table: signatureTable(data),
        families: data.signatures.families,
        debris: data.signatures.debris,
        locations: data.signatures.locations.map(({ id, name, system }) => ({ id, name, system })),
      },
    }));

    /** GET /api/mining/signature?value=6370[&location=HPP_Stanton1d]: Radar-Signatur deuten. */
    ctx.http.get<{ Querystring: { value?: string; location?: string } }>('/signature', async (req, reply) => {
      const value = parseSignature(req.query.value ?? '');
      if (value == null) return reply.code(400).send({ error: 'Signatur als Zahl eingeben (z. B. 6370 oder 6.370).' });
      const location = typeof req.query.location === 'string' && /^[\w-]{1,64}$/.test(req.query.location) ? req.query.location : undefined;
      return matchSignature(value, data, { location });
    });

    /** Was die Oberfläche sieht: ohne die beiseitegelegten Einträge, nur deren Anzahl. */
    const publicStore = () => ({
      activeId: store.activeId,
      loadouts: store.loadouts,
      revision: store.revision,
      staleCount: store.stale.length,
    });

    ctx.http.get('/loadouts', async () => publicStore());

    // ---------- Gemeinsamer aktueller Scan (für alle Geräte) ----------
    const validator = createScanValidator(data);
    const scanFile = join(ctx.dataDir, 'scan.json');
    let current = { revision: 1, scan: emptyDraft() };
    /**
     * Zählt Änderungen an den Zeilen (Zeile hinzu/weg, ganzer Scan ersetzt oder zurückgesetzt). Danach gehören die
     * Zeilen-Markierungen nicht mehr sicher zu den Zeilen des Bilds; Vergleichsbilder bestätigen dort dann nichts.
     */
    let rowEdits = 0;
    /** Zählt jede übernommene OCR hoch (und Beenden): Der neue Scan bricht laufende Vergleichsbilder zum alten ab. */
    let witnessGen = 0;
    /** "Live lesen" des Scan-Panels: welche Lesung wann in die Felder kommt (liveScan.ts). */
    const liveVoter = new LiveScanVoter();
    /** Zählt Lesungen, die per Knopf/Screenshot übernommen wurden: Eine Live-Lesung von davor zählt dann nicht mehr. */
    let manualApplied = 0;
    /**
     * Laufende Live-Lesung (Promise bis zu ihrem Ende) und Zahl laufender Lesungen per Knopf/Screenshot: Nie zwei
     * Lesungen gleichzeitig (CPU-Grenze), in beide Richtungen. Der Knopf wartet auf die Live-Lesung (die er ohnehin
     * verwirft), Live lesen wartet, solange eine Knopf-Lesung läuft.
     */
    let scanReading: Promise<unknown> | null = null;
    let manualReads = 0;
    if (existsSync(scanFile)) {
      try {
        const raw = JSON.parse(readFileSync(scanFile, 'utf8')) as { revision?: unknown; scan?: unknown };
        current = {
          revision: Number.isInteger(raw.revision) && (raw.revision as number) > 0 ? (raw.revision as number) : 1,
          scan: validator.validateDraft(raw.scan),
        };
      } catch (err) {
        ctx.log.warn(`scan.json nicht lesbar, starte leer: ${(err as Error).message}`);
      }
    }
    // Schreiben gebündelt: Beim Tippen kommen viele kleine Änderungen hintereinander
    let saveTimer: NodeJS.Timeout | null = null;
    const writeScan = () => {
      try {
        writeFileSync(scanFile + '.tmp', JSON.stringify(current));
        renameSync(scanFile + '.tmp', scanFile);
      } catch (err) {
        ctx.log.warn(`scan.json konnte nicht gespeichert werden: ${(err as Error).message}`);
      }
    };
    const saveScan = () => {
      if (saveTimer) return;
      saveTimer = setTimeout(() => {
        saveTimer = null;
        writeScan();
      }, 300);
    };
    flushPending = () => {
      if (!saveTimer) return;
      clearTimeout(saveTimer);
      saveTimer = null;
      writeScan();
    };

    /** Overlay neu verteilen (wird unten gesetzt, sobald alles da ist). */
    let notifyOverlay = () => {};
    /** Änderung übernehmen, speichern und an alle Geräte verteilen. origin: wer geändert hat (Gerät/OCR). */
    function commitScan(next: ScanDraft, origin: string) {
      current = { revision: current.revision + 1, scan: next };
      saveScan();
      ctx.ws.broadcast('scan', { ...current, origin });
      return current;
    }

    ctx.http.get('/scan', async () => current);

    // ---------- OCR: Screenshot einlesen ----------
    // Texterkennung: PaddleOCR (Modell in data/ocr) oder BlackHaloOCR (eigenes Modell, data/ocr/blackhalo), wählbar in der
    // Oberfläche (Einstellung "Texterkennung", für alle Geräte, bleibt nach Neustart: data/mining/ocr-engine.json; Start-
    // wert modules.mining.ocrEngine, sonst BlackHaloOCR, seit 0.3.2; fehlt das Modell, PaddleOCR). Die Text-Detektion ist immer PaddleOCR; BlackHaloOCR liest nur
    // Zeilen, die Beschriftungen des Panels ("MASS:") liest weiter PaddleOCR (hat das Modell nie gelernt). Umschalten
    // wirkt sofort (Modell wird beim Umschalten geladen und geprüft). Lässt sich BlackHaloOCR nicht laden (Datei fehlt,
    // beschädigt, Zeichensatz passt nicht), liest PaddleOCR, und alle Geräte sehen den Grund (ocrInfo, 'ocr-engine').
    // Abschaltbar per Config modules.mining.ocr = false.
    const ocrDir = join(ctx.dir, 'data', 'ocr');
    const paddleReader: LineReader = ctx.config.ocr === false ? noReader : createPaddleReader(ocrDir);
    // Modellordner: Standard data/ocr/blackhalo; modules.mining.blackHaloDir (absoluter Pfad) zum Ausprobieren eines neuen
    // Modells ohne die mitgelieferten Dateien zu ersetzen (und für Tests: fehlendes oder beschädigtes Modell)
    const blackHaloDir = typeof ctx.config.blackHaloDir === 'string' && ctx.config.blackHaloDir ? ctx.config.blackHaloDir : join(ocrDir, 'blackhalo');
    /** Modelldatei vorhanden? (bei jeder Frage neu: nachträglich kopiert zählt ohne Neustart) */
    const blackHaloInstalled = () => ctx.config.ocr !== false && existsSync(join(blackHaloDir, BLACKHALO_MODEL));
    let blackHaloReader: BlackHaloReader | null = null;
    /** Grund, warum BlackHaloOCR zuletzt nicht geladen werden konnte (null = kein Fehler bekannt). */
    let blackHaloError: string | null = null;
    const blackHalo = () => (blackHaloReader ??= createBlackHaloReader(blackHaloDir, { fallback: paddleReader, confirm: paddleReader }));
    /** Zähler der Umschaltungen: Ein Live-Bild oder eine Scan-Lesung, während der umgeschaltet wurde, zählt nicht (radarFrame, scanRead). */
    let engineGen = 0;
    const engineFile = join(ctx.dataDir, 'ocr-engine.json');
    const validEngine = (v: unknown): v is OcrEngineId => v === 'paddle' || v === 'blackhalo';
    // Standard BlackHaloOCR (seit 0.3.2, Entscheidung des Besitzers nach dem Live-Test); eine gespeicherte Wahl gilt weiter
    let engine: OcrEngineId = validEngine(ctx.config.ocrEngine) ? ctx.config.ocrEngine : 'blackhalo';
    let chosen = validEngine(ctx.config.ocrEngine);
    try {
      if (existsSync(engineFile)) {
        const saved = JSON.parse(readFileSync(engineFile, 'utf8')).engine;
        if (validEngine(saved)) {
          engine = saved;
          chosen = true;
        }
      }
    } catch (err) {
      ctx.log.warn(`Einstellung Texterkennung nicht lesbar: ${(err as Error).message}`);
    }
    if (engine === 'blackhalo' && !blackHaloInstalled()) {
      // Texterkennung abgeschaltet (ocr = false): kein Grund zu warnen
      if (ctx.config.ocr !== false) ctx.log.warn(`${chosen ? 'BlackHaloOCR gewählt, aber das Modell fehlt' : 'Modell BlackHaloOCR fehlt'} (data/ocr/blackhalo): PaddleOCR wird benutzt.`);
      engine = 'paddle';
    }
    /** Zeilenerkennung der gewählten Texterkennung (zur Zeit des Aufrufs, ohne zu laden). */
    const activeReader = (): LineReader => (engine === 'blackhalo' ? blackHalo() : paddleReader);
    /**
     * Zeilenerkennung zum Lesen: BlackHaloOCR erst laden und prüfen (einmal, danach sofort). Scheitert das, liest ab
     * jetzt PaddleOCR (gewählt bleibt BlackHaloOCR in ocr-engine.json, ein Neustart oder erneutes Wählen versucht es neu).
     */
    const readerNow = async (): Promise<LineReader> => {
      if (engine !== 'blackhalo') return paddleReader;
      try {
        await blackHalo().load();
        return blackHalo();
      } catch (err) {
        if (!(err instanceof BlackHaloLoadError)) throw err;
        blackHaloBroken(err);
        return paddleReader;
      }
    };
    /** BlackHaloOCR lässt sich nicht laden: melden, auf PaddleOCR umstellen (nur im Speicher), allen Geräten sagen. */
    const blackHaloBroken = (err: BlackHaloLoadError) => {
      if (blackHaloError !== err.message) ctx.log.warn(`${err.message}${err.detail ? ` (${err.detail})` : ''} PaddleOCR liest.`);
      blackHaloError = err.message;
      if (engine === 'blackhalo') {
        engine = 'paddle';
        onEngineChange();
        ctx.ws.broadcast('ocr-engine', ocrInfo());
      }
    };
    const detector: TextDetector = ctx.config.ocr === false ? noDetector : createPaddleDetector(ocrDir);
    // Eigene Ziffernerkennung (bestätigt nur zweifelhafte Ziffern); fehlt das Modell, bleibt alles markiert wie bisher
    const glyphs = ctx.config.ocr === false ? null : loadGlyphModel(ocrDir);
    // Schrift der Radar-Schilder (zweiter Leser beim Live-Lesen); fehlt das Modell, liest das Live-Lesen keine Signaturen
    // (nur unsichere Kandidaten)
    const tagFont = ctx.config.ocr === false ? null : loadTagFont(ocrDir);
    /** Schalter aus dem Menü "Dev" (zur Zeit des Aufrufs gelesen); ohne Dev-Modul gilt der Standard (aus). */
    const devSetting = (key: keyof DevSettings) => ctx.services.get<DevSettingsService>(DEV_SETTINGS_SERVICE)?.get()[key] ?? DEV_DEFAULTS[key];
    /** Läuft das Dev-Modul? Nur dann gehen technische Hinweise (diag) an die Anzeige. */
    const devRunning = () => ctx.services.get<DevSettingsService>(DEV_SETTINGS_SERVICE) !== undefined;
    const samplesDir = join(ctx.dataDir, 'ocr-samples');
    const confirmedDir = join(samplesDir, 'confirmed');
    /** Vergleichsbilder eigens (2 je Aufnahme): Sonst verdrängen sie die primären Beispiele vor "Alles geprüft". */
    const witnessSamplesDir = join(samplesDir, 'witness');
    const MAX_SAMPLES = 120;
    const MAX_WITNESS_SAMPLES = 2 * MAX_SAMPLES;
    const MAX_CONFIRMED = 200;
    /** Älteste Beispiele (Bild + JSON-Dateien mit derselben Kennung) über der Grenze löschen. */
    function rotate(dir: string, max: number, image = '-panel.png') {
      const files = readdirSync(dir).filter((f) => f.endsWith(image)).sort();
      for (const old of files.slice(0, Math.max(0, files.length - max))) {
        const id = old.slice(0, -image.length);
        for (const f of readdirSync(dir)) if (f.startsWith(id + '-')) rmSync(join(dir, f), { force: true });
      }
    }
    /**
     * Kennung einer OCR (Zeitstempel). Jede OCR bekommt eine, auch wenn kein Bild gespeichert wird: Sie schützt den
     * neuen Scan vor verspäteten Änderungen zum alten (409 bei POST /scan, "Alles geprüft" nur für den gesehenen Scan)
     * und zeigt "Werte bitte prüfen" an allen Geräten. Gleicher Zeitstempel zweimal (sehr selten): Zähler anhängen.
     */
    let lastOcrId = '';
    let sameIdCount = 0;
    function newOcrId(): string {
      const t = stamp();
      sameIdCount = t === lastOcrId.slice(0, t.length) ? sameIdCount + 1 : 0;
      lastOcrId = sameIdCount ? `${t}-${sameIdCount}` : t;
      return lastOcrId;
    }
    /** Panel-Ausschnitt + Ergebnis unter der Kennung der OCR aufheben (verlustfreie Beispiele, um die Erkennung zu verbessern). */
    function keepSample(id: string, panelPng: Buffer, result: unknown, dir: string, max: number, nativePng?: Buffer) {
      try {
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, `${id}-panel.png`), panelPng);
        // Bei höherer Auflösung als 1920x1080 zusätzlich der unverkleinerte Ausschnitt (rotiert und bestätigt mit dem Beispiel)
        if (nativePng) writeFileSync(join(dir, `${id}-native.png`), nativePng);
        writeFileSync(join(dir, `${id}-result.json`), JSON.stringify(result, null, 2));
        rotate(dir, max);
      } catch (err) {
        ctx.log.warn(`OCR-Beispiel nicht gespeichert: ${(err as Error).message}`);
      }
    }
    /**
     * Zuletzt bestätigtes Beispiel, dessen Wahrheit späteren Korrekturen noch folgt (updateConfirmed). Gemessen an 19
     * am Handy bestätigten Scans: In einem kamen neun Zahlen-Korrekturen in der Wahrheit an, vier Erz-Auswahlen und die
     * Resistenz aber nicht. "Alles geprüft" schrieb die Wahrheit im Moment des Drückens; was danach noch korrigiert
     * wurde (erst die gelben Zahlen, bestätigen, dann die leeren Erzfelder bemerken), änderte nur noch den Scan.
     * Endet mit der nächsten Lesung (auch ohne Panel), mit "Scan leeren"/Ersetzen und nach CONFIRM_FOLLOW_MS: Danach
     * gehören Eingaben vermutlich schon zum nächsten Stein und dürfen diese Wahrheit nicht mehr verändern.
     */
    let followConfirmed: { id: string; until: number } | null = null;
    const CONFIRM_FOLLOW_MS = 180_000;
    /** Spätere Korrektur am eben bestätigten Scan: Wahrheit neu schreiben (confirmedAt bleibt, updatedAt kommt dazu). */
    function updateConfirmed(scan: ScanDraft) {
      const f = followConfirmed;
      if (!f) return;
      if (Date.now() > f.until) {
        followConfirmed = null;
        return;
      }
      try {
        const file = join(confirmedDir, `${f.id}-truth.json`);
        if (!existsSync(file)) return; // schon rotiert oder nie gespeichert
        const old = JSON.parse(readFileSync(file, 'utf8')) as { confirmedAt?: string; scan?: unknown };
        const { marks: _m, ocrSample: _o, ...truth } = scan;
        if (JSON.stringify(old.scan) === JSON.stringify(truth)) return;
        writeFileSync(file, JSON.stringify({ confirmedAt: old.confirmedAt, updatedAt: new Date().toISOString(), scan: truth }, null, 2));
        ctx.log.info(`OCR-Beispiel ${f.id}: Wahrheit nach späterer Korrektur aktualisiert`);
      } catch (err) {
        ctx.log.warn(`OCR-Beispiel nicht aktualisiert: ${(err as Error).message}`);
      }
    }
    /**
     * "Alles geprüft" nach einer OCR: Beispiel nach confirmed/ verschieben und den bestätigten Scan als Wahrheit
     * daneben legen (Trainingsdaten). Bestätigte Beispiele werden nicht mit den übrigen rotiert.
     */
    function confirmSample(id: string, scan: ScanDraft) {
      try {
        const panel = join(samplesDir, `${id}-panel.png`);
        if (!existsSync(panel)) return; // schon rotiert
        mkdirSync(confirmedDir, { recursive: true });
        for (const suffix of ['-panel.png', '-native.png', '-result.json']) {
          if (existsSync(join(samplesDir, id + suffix))) renameSync(join(samplesDir, id + suffix), join(confirmedDir, id + suffix));
        }
        const { marks: _m, ocrSample: _o, ...truth } = scan;
        writeFileSync(join(confirmedDir, `${id}-truth.json`), JSON.stringify({ confirmedAt: new Date().toISOString(), scan: truth }, null, 2));
        rotate(confirmedDir, MAX_CONFIRMED);
        followConfirmed = { id, until: Date.now() + CONFIRM_FOLLOW_MS };
        ctx.log.info(`OCR-Beispiel ${id} bestätigt (Trainingsdaten)`);
      } catch (err) {
        ctx.log.warn(`OCR-Beispiel nicht bestätigt: ${(err as Error).message}`);
      }
    }

    // Bilder kommen als rohe Bytes (Content-Type image/png, image/jpeg, image/webp)
    ctx.http.addContentTypeParser(
      ['image/png', 'image/jpeg', 'image/webp', 'application/octet-stream'],
      { parseAs: 'buffer', bodyLimit: 20 * 1024 * 1024 },
      (_req, body, done) => done(null, body),
    );

    /**
     * Screenshot lesen; apply: Ergebnis in den gemeinsamen Scan übernehmen (nur wenn das Panel gefunden wurde).
     * afterApply: nach dem Übernehmen aufgerufen (Vergleichsbilder starten), gibt die Zahl der geplanten Bilder zurück.
     */
    async function ocrImage(image: Buffer, apply: boolean, reply: FastifyReply, afterApply?: (sample: string, result: OcrResult, reader: LineReader) => number) {
      // Neue Lesung (auch ohne Panel oder ohne Übernehmen): Der bestätigte Scan davor ist abgeschlossen
      followConfirmed = null;
      manualReads++;
      try {
        // Läuft gerade eine Live-Lesung: erst deren Ende abwarten (sie wird danach verworfen, siehe manualApplied)
        if (scanReading) await scanReading.catch(() => undefined);
        const reader = await readerNow();
        const { result, panelPng, nativePng } = await readScan(image, reader, data.ores, { detector, glyphs });
        const sample = newOcrId();
        // Beispielbild nur, wenn im Menü "Dev" eingeschaltet (sonst wächst der Ordner bei jedem Scan).
        // Ohne Bild bleibt "Alles geprüft" harmlos: confirmSample findet kein Bild und speichert nichts.
        if (devSetting('saveOcrSamples')) keepSample(sample, panelPng, result, samplesDir, MAX_SAMPLES, nativePng);
        let applied = false;
        if (apply && result.panelFound) {
          const done = commitScan(validator.validateDraft({ ...result.draft, marks: result.marks, ocrSample: sample }), 'ocr');
          // Live lesen: Diese Lesung ist jetzt der aktuelle Stein (verbessert wird sie wie eine eigene)
          liveVoter.adopt({ panelFound: true, draft: result.draft, marks: result.marks }, done.scan);
          manualApplied++;
          applied = true;
          witnessGen++; // neuer Scan: Vergleichsbilder zum alten sind überholt
        }
        ctx.log.info(`OCR (${result.engine}, ${result.ms} ms): Panel ${result.panelFound ? 'gefunden' : 'nicht gefunden'}${result.scale !== 1 ? ` (HUD-Maßstab ${result.scale.toFixed(2)})` : ''}, ${Object.keys(result.marks).length} Feld(er) zu prüfen`);
        // Technische Hinweise (Panel verschoben, anderes FOV umgerechnet) nur für die Fehlersuche: ins Log, wenn
        // Scans gespeichert werden; in der Anzeige nur mit laufendem Dev-Modul (sonst leer)
        if (devSetting('saveOcrSamples') && result.diag.length) ctx.log.info(`OCR-Hinweis ${sample}: ${result.diag.join(' ')}`);
        const witnesses = applied && afterApply ? afterApply(sample, result, reader) : 0;
        return { ...result, diag: devRunning() ? result.diag : [], applied, sample, ...(witnesses ? { witnesses } : {}) };
      } catch (err) {
        if (err instanceof ScreenError) return reply.code(400).send({ error: err.message });
        ctx.log.error('OCR fehlgeschlagen:', err);
        return reply.code(500).send({ error: `Screenshot konnte nicht gelesen werden: ${(err as Error).message}` });
      } finally {
        manualReads--;
      }
    }

    /** POST /api/mining/ocr[?apply=1] mit dem Screenshot als Body. */
    ctx.http.post<{ Querystring: { apply?: string } }>('/ocr', async (req, reply) => {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return reply.code(400).send({ error: 'Screenshot fehlt (PNG, JPG oder WebP als Body senden)' });
      }
      return ocrImage(req.body, req.query.apply === '1', reply);
    });

    // Bildschirmaufnahme am Spiel-PC: nur in der Desktop-App. Hotkeys kommen im Spiel nicht an (Star Citizen
    // blockiert sie), deshalb löst man die Aufnahme per Knopf aus, z. B. am Handy.
    const screen = ctx.services.get<ScreenCaptureService>(SCREEN_CAPTURE_SERVICE);
    let capturing = false;
    const gameProcess = String(ctx.config.gameProcess ?? 'StarCitizen.exe').toLowerCase();
    /** Ist das Spiel im Vordergrund? Unter Windows über die Fenster-API (wie Controls), sonst immer ja. */
    const gameInFront = async () => {
      if (process.platform !== 'win32') return true;
      try {
        const w = await loadWin32();
        return w.processName(w.foreground()).toLowerCase() === gameProcess;
      } catch {
        return true;
      }
    };

    // ---------- Vergleichsbilder ----------
    // Hat "Am PC einlesen" gelbe Felder, nimmt der Server danach (die Antwort ist schon raus) WITNESS_SHOTS weitere
    // Bilder auf und liest sie genauso. Gelbe Felder, die ein anderes Bild sicher mit demselben Wert liest, werden
    // grün (Regel und Begründung: ocr/witness.ts). Nur Bildschirm lesen, nie das Spiel steuern.
    const WITNESS_SHOTS = 2;
    /** Pause zwischen dem Ende einer Lesung und der nächsten Aufnahme (Lesen dauert ~0,6–0,9 s). */
    const WITNESS_PAUSE_MS = 300;
    /** Laufende Vergleichsbilder (Live lesen wartet so lange, damit nie zwei Lesungen gleichzeitig laufen). */
    let witnessRuns = 0;
    cancelWitnesses = () => {
      witnessGen++;
    };
    const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref());

    /**
     * Vergleichsbilder zur OCR sample aufnehmen, lesen und bestätigte Markierungen im gemeinsamen Scan entfernen.
     * Bricht still ab, sobald gen veraltet ist (neue OCR). rowsAt: Stand von rowEdits beim Übernehmen der OCR. reader: die
     * Erkennung der ersten Lesung (Vergleichsbilder lesen mit derselben, auch wenn inzwischen umgeschaltet wurde).
     */
    async function runWitnesses(gen: number, sample: string, primary: WitnessRead, rowsAt: number, reader: LineReader) {
      const stale = () => gen !== witnessGen;
      const t0 = Date.now();
      const reads: WitnessRead[] = [];
      let skipped: string | undefined;
      for (let i = 0; i < WITNESS_SHOTS; i++) {
        await pause(WITNESS_PAUSE_MS);
        if (stale()) return;
        if (!(await gameInFront())) {
          skipped = 'Star Citizen ist nicht im Vordergrund';
          break;
        }
        if (stale()) return;
        let png: Buffer;
        try {
          png = await screen!.capture();
        } catch (err) {
          skipped = `Bildschirmaufnahme fehlgeschlagen: ${(err as Error).message}`;
          break;
        }
        if (stale()) return;
        const { result, panelPng } = await readScan(png, reader, data.ores, { detector, glyphs });
        // Dev: jedes Vergleichsbild als eigenes Beispiel (eigene Kennung, eigener Ordner mit eigener Rotation;
        // "Alles geprüft" bestätigt nur das primäre)
        if (devSetting('saveOcrSamples')) keepSample(newOcrId(), panelPng, { ...result, witnessOf: sample }, witnessSamplesDir, MAX_WITNESS_SAMPLES);
        reads.push({ panelFound: result.panelFound, draft: result.draft, marks: result.marks });
        if (stale()) return;
      }
      const total = Object.keys(primary.marks).length;
      const outcome = confirmByWitnesses(primary, reads);
      // Ab hier ohne await: Zwischen Prüfen und Übernehmen kann nichts dazwischenkommen
      if (stale()) return;
      const scan = current.scan;
      const done: string[] = [];
      if (scan.ocrSample === sample && outcome.cleared.length) {
        const rowsSame = rowEdits === rowsAt && scan.parts.length === primary.draft.parts.length;
        const marks = { ...(scan.marks ?? {}) };
        for (const k of outcome.cleared) {
          if (!marks[k]) continue; // inzwischen geprüft oder geändert
          if (k.startsWith('parts.') && !rowsSame) continue; // Zeilen verschoben: Markierung gehört evtl. zu einer anderen Zeile
          if (fieldValue(scan, k) !== fieldValue(primary.draft, k)) continue; // inzwischen von Hand geändert
          delete marks[k];
          done.push(k);
        }
        if (done.length) commitScan(validator.validateDraft({ ...scan, marks }), 'ocr-witness');
      }
      ctx.log.info(
        `Vergleichsbilder (${Date.now() - t0} ms): ${done.length} von ${total} gelben Feldern bestätigt, ${outcome.counted} Bild(er) gezählt` +
          (skipped ? `, abgebrochen: ${skipped}` : '') +
          (done.length < outcome.cleared.length ? ` (${outcome.cleared.length - done.length} inzwischen geändert)` : ''),
      );
      ctx.ws.broadcast('ocr-witness', { sample, shots: reads.length, counted: outcome.counted, cleared: done.length });
    }

    /** Vergleichsbilder im Hintergrund starten (nur bei gelben Feldern). Gibt die Zahl der geplanten Bilder zurück. */
    function startWitnesses(sample: string, result: OcrResult, reader: LineReader): number {
      if (!screen || Object.keys(result.marks).length === 0) return 0;
      const gen = ++witnessGen;
      const primary: WitnessRead = structuredClone({ panelFound: result.panelFound, draft: result.draft, marks: result.marks });
      witnessRuns++;
      runWitnesses(gen, sample, primary, rowEdits, reader)
        .catch((err) => {
          ctx.log.error('Vergleichsbilder fehlgeschlagen:', err);
          if (gen === witnessGen) ctx.ws.broadcast('ocr-witness', { sample, shots: 0, counted: 0, cleared: 0 });
        })
        .finally(() => {
          witnessRuns--;
        });
      return WITNESS_SHOTS;
    }

    /**
     * GET /api/mining/ocr: Was ist möglich? engine: Name der aktiven Erkennung (wie OcrResult.engine), engineId: gewählte
     * Texterkennung, engines: zur Wahl (available false: Modell fehlt oder lässt sich nicht laden, error: warum).
     */
    const ocrInfo = () => ({
      engine: activeReader().name,
      engineId: engine,
      engines: [
        { id: 'blackhalo', label: 'BlackHaloOCR (Standard)', available: blackHaloInstalled() && !blackHaloError, ...(blackHaloError ? { error: blackHaloError } : {}) },
        { id: 'paddle', label: 'PaddleOCR', available: ctx.config.ocr !== false },
      ],
      capture: Boolean(screen),
      // "OCR-Scans als Bild speichern" an: Nur dann braucht es "Alles geprüft" auch ohne gelbe Felder (Trainingsdaten)
      keepSamples: devSetting('saveOcrSamples'),
    });
    /** Dev-Schalter umgelegt: allen Geräten sagen, ob gespeichert wird (Leiste "Werte bitte prüfen"). Erst bei Bedarf, weil
     * das Dev-Modul seinen Dienst eventuell nach diesem Modul anmeldet. */
    let devWatched = false;
    const watchDev = () => {
      if (devWatched) return;
      const dev = ctx.services.get<DevSettingsService>(DEV_SETTINGS_SERVICE);
      if (!dev) return;
      devWatched = true;
      let keep = dev.get().saveOcrSamples;
      dev.onChange((s) => {
        if (s.saveOcrSamples === keep) return;
        keep = s.saveOcrSamples;
        ctx.ws.broadcast('ocr-samples', { keepSamples: keep });
      });
    };
    watchDev();
    ctx.http.get('/ocr', async () => {
      watchDev();
      return ocrInfo();
    });

    /**
     * POST /api/mining/ocr/engine { engine: "paddle" | "blackhalo" }: Texterkennung wählen (für alle Geräte, gespeichert).
     * BlackHaloOCR wird dabei geladen und geprüft (409 mit Grund, wenn das nicht geht). Wirkt ab der nächsten Lesung; das
     * Live-Lesen beginnt mit leerer Kontaktliste (ein Bild, während dessen umgeschaltet wurde, wird verworfen: Lesungen
     * zweier Erkennungen werden nicht gemischt).
     */
    ctx.http.post('/ocr/engine', async (req, reply) => {
      const next = ((req.body ?? {}) as { engine?: unknown }).engine;
      if (!validEngine(next)) return reply.code(400).send({ error: 'engine: "paddle" oder "blackhalo"' });
      if (ctx.config.ocr === false) return reply.code(409).send({ error: 'Texterkennung ist abgeschaltet (modules.mining.ocr = false).' });
      if (next === 'blackhalo' && !blackHaloInstalled()) return reply.code(409).send({ error: 'BlackHaloOCR ist nicht installiert (Modell fehlt).' });
      if (next === 'blackhalo') {
        try {
          await blackHalo().load();
          if (blackHaloError) ctx.log.info('BlackHaloOCR lädt wieder.');
          blackHaloError = null;
        } catch (err) {
          if (!(err instanceof BlackHaloLoadError)) throw err;
          blackHaloBroken(err);
          ctx.ws.broadcast('ocr-engine', ocrInfo());
          return reply.code(409).send({ error: `${err.message} PaddleOCR liest weiter.` });
        }
      }
      // Die Wahl immer speichern (auch wenn PaddleOCR schon liest, weil BlackHaloOCR nicht lud: dann gilt sie ab jetzt)
      try {
        writeFileSync(engineFile, JSON.stringify({ engine: next }));
      } catch (err) {
        ctx.log.warn(`Einstellung Texterkennung nicht gespeichert: ${(err as Error).message}`);
      }
      if (next !== engine) {
        engine = next;
        ctx.log.info(`Texterkennung: ${activeReader().name}`);
        onEngineChange();
        ctx.ws.broadcast('ocr-engine', ocrInfo());
      }
      return ocrInfo();
    });
    /** Wird unten gesetzt (Live-Lesen neu beginnen). */
    let onEngineChange = () => {};

    /** POST /api/mining/ocr/capture: Screenshot am Spiel-PC aufnehmen, lesen und übernehmen. */
    ctx.http.post('/ocr/capture', async (_req, reply) => {
      if (!screen) return reply.code(501).send({ error: 'Aufnahme am PC geht nur, wenn Black Halo als Desktop-App läuft.' });
      if (capturing) return reply.code(409).send({ error: 'Es wird gerade schon ein Screenshot gelesen.' });
      capturing = true;
      // Laufende Vergleichsbilder zum alten Scan bricht erst die übernommene neue OCR ab (in ocrImage): Findet diese
      // Aufnahme kein Panel oder schlägt sie fehl, gilt der alte Scan weiter, und seine Vergleichsbilder auch.
      try {
        // Spiel vorne? (gleichzeitig mit der Aufnahme geprüft) Sonst keine Vergleichsbilder, z. B. Knopf im
        // App-Fenster auf dem zweiten Bildschirm: Den Hinweis "Panel im Blick halten" könnte man nicht befolgen.
        const front = gameInFront();
        let png: Buffer;
        try {
          png = await screen.capture();
        } catch (err) {
          return reply.code(502).send({ error: `Bildschirmaufnahme fehlgeschlagen: ${(err as Error).message}` });
        }
        return await ocrImage(png, true, reply, (await front) ? startWitnesses : undefined);
      } finally {
        capturing = false;
      }
    });

    // ---------- Radar-Signaturen live lesen ----------
    // Desktop-App nimmt etwa 3–4x pro Sekunde das Band um das Fadenkreuz auf (nur wenn Star Citizen vorne ist), die
    // gelesenen Zahlen werden über mehrere Bilder bestätigt und an alle Geräte verteilt. Nur anzeigen, nie steuern.
    // Takt und CPU-Grenze: livePacing.ts. Aufnahme: schnelle Bereichsaufnahme der Desktop-App (captureRegion), sonst
    // der alte Screenshot.
    // Lexikon der Live-Lesung (sonst einmalig aus isKnown bestimmt, ~3 s beim ersten Bild). isKnown über dieselbe Menge
    // (knownSignatures = genau die Werte mit matchSignature(...).exact): matchSignature kostet ~40 µs, der Tracker fragt
    // je neuem Wert einige hundert Nachbarn (Zwillinge), mit der Menge sind es Mikrosekunden.
    const known = knownSignatures(data);
    const knownSet = new Set(known);
    const isKnown = (v: number) => knownSet.has(v);
    // Einstellungen je Texterkennung (trackerOptionsFor): beim Umschalten neu gesetzt (onEngineChange)
    const tracker = new SignatureTracker(isKnown, trackerOptionsFor(activeReader()));
    // Uhr des Live-Lesens (Tracker, Bildzeiten, Overlay): monoton, beim Start an der Wanduhr ausgerichtet. Mit Date.now
    // bliebe nach einem Rücksprung der Uhr (NTP, von Hand gestellt) ein Kontakt so lange stehen, wie der Sprung war.
    const clockBase = Date.now() - performance.now();
    const liveClock = () => clockBase + performance.now();
    const pacing = { ...DEFAULT_LIVE_PACING, intervalMs: liveInterval(ctx.config.signatureIntervalMs) };
    const frameRate = new FrameRate();
    const sigSamplesDir = join(ctx.dataDir, 'signature-samples');
    // Fehlersuche (Dev): Bilder auch ohne Treffer, höchstens alle FRAME_EVERY_MS eins, die letzten MAX_FRAMES
    const sigFramesDir = join(ctx.dataDir, 'signature-frames');
    const FRAME_EVERY_MS = 3000;
    const MAX_FRAMES = 200;
    let lastFrameSaved = 0;
    // Dev-Schalter "Radar: jedes Bild speichern (dicht)": jedes gelesene Bild, für die Messung der Bestätigung über
    // mehrere Blicke (die Fehlersuche-Bilder oben sind ~3 s auseinander, live laufen ~3,5 Bilder/s). Eigener Ordner,
    // damit das Ausschalten des dichten Speicherns die Aufnahme nicht über die kleinere Grenze oben wegrotiert.
    // Band-PNG 250–300 KB (gemessen an 100 Bändern zweier Flüge, Kompression 3: ~9 ms je Bild), Trace 3–10 KB:
    // MAX_DENSE_FRAMES = 1200 sind bei 3,5 Bildern/s gut 5,5 Minuten und etwa 350 MB.
    const sigDenseDir = join(ctx.dataDir, 'signature-frames-dense');
    const MAX_DENSE_FRAMES = 1200;
    /** Rotieren nicht bei jedem Bild (Ordner mit ~2400 Dateien lesen), sondern alle so viele Bilder. */
    const DENSE_ROTATE_EVERY = 25;
    /** Höchstens so viele Bilder gleichzeitig im Speichern; mehr (Platte zu langsam): Bild auslassen und zählen. */
    const DENSE_MAX_PENDING = 3;
    const dense = { pending: 0, skipped: 0, saved: 0, chain: Promise.resolve() };
    const live = { on: false, status: 'aus', ms: 0, captureMs: 0, readMs: 0, frameAt: 0, method: '', note: '' };
    // Notschalter modules.mining.signatureFastCapture: false = immer der alte Screenshot (z. B. falls die schnelle
    // Aufnahme auf einem PC Probleme macht)
    const fastCapture = ctx.config.signatureFastCapture !== false;
    /** Band aufnehmen: schnelle Bereichsaufnahme (RGB) oder, ohne sie, Screenshot-Ausschnitt (PNG, hier entpackt). */
    const captureBand = async (region: { x: number; y: number; width: number; height: number }) => {
      if (screen!.captureRegion && fastCapture) return screen!.captureRegion(region);
      const { data, info } = await sharp(await screen!.capture(region)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      return { width: info.width, height: info.height, channels: 3 as const, data, method: 'Screenshot' };
    };
    /** RGB des Bands als PNG (zum Speichern von Beispielen; compressionLevel 3 für das dichte Speichern, schneller). */
    const bandPng = (img: { width: number; height: number; data: Buffer }, compressionLevel = 6) =>
      sharp(img.data, { raw: { width: img.width, height: img.height, channels: 3 } }).png({ compressionLevel }).toBuffer();
    let liveTimer: NodeJS.Timeout | null = null;
    // Ort fürs Live-Lesen (für alle Geräte gleich, bleibt nach Neustart): Deutungen, die dort nicht vorkommen, fallen weg
    const locationFile = join(ctx.dataDir, 'signature-location.json');
    const validLocation = (v: unknown): v is string => typeof v === 'string' && data.signatures.locations.some((l) => l.id === v);
    /** Wahl von Hand. Mit Automatik gilt sie nur, solange die keinen eindeutigen Ort hat. */
    let manualLocation: string | undefined;
    let autoLocation = true;
    const autoPlace = new AutoPlace(data.signatures.locations);
    const autoId = () => (autoLocation ? autoPlace.place : null);
    /** Der Ort, der gerade gilt. */
    const liveLocation = () => autoId() ?? manualLocation;
    /** Wurde der Ort je gewählt? (Sonst übernimmt der PC beim ersten Mal den eines Geräts.) */
    let locationChosen = existsSync(locationFile);
    try {
      const saved = locationChosen ? JSON.parse(readFileSync(locationFile, 'utf8')) : undefined;
      if (validLocation(saved?.location)) manualLocation = saved.location;
      if (saved) locationChosen = typeof saved.location === 'string';
      if (saved?.auto === false) autoLocation = false;
    } catch (err) {
      ctx.log.warn(`Ort fürs Live-Lesen nicht lesbar: ${(err as Error).message}`);
    }
    const summarize = (value: number) => summarizeSignature(value, data, liveLocation());
    /**
     * Kontakt fürs Anzeigen (Liste, Handy; das Overlay macht daraus mit overlayLabel eine Zeile): jede Alternative mit
     * ihrer Deutung (Wert: summarizeSignature, kurz "2× Beryl"; Klasse: kiloClass je nach Ort, ohne Zahl). Bestätigt mit
     * genauem Wert: candidates/outOfPlace der Deutung obendrauf (Liste und overlayLabel lesen sie).
     */
    const present = (c: LiveContact) => {
      const alternatives = c.alternatives.map((a) => {
        if (a.value === null) {
          const k = kiloClass(data, liveLocation());
          return { ...a, kind: 'class' as const, label: k.label, note: k.note };
        }
        const m = summarize(a.value);
        return { ...a, kind: 'value' as const, label: m.candidates[0]?.short ?? 'unbekannt', ...m };
      });
      if (c.state !== 'confirmed' || c.value === null) return { ...c, alternatives };
      const { candidates, outOfPlace } = summarize(c.value);
      return { ...c, alternatives, candidates, ...(outOfPlace ? { outOfPlace } : {}) };
    };
    /** Kennung für "hat sich die Anzeige geändert?": Zustand und Werte jeder Alternative. */
    const contactKey = (c: LiveContact) => `${c.id}:${c.state}:${c.value ?? ''}:${c.alternatives.map((a) => a.value ?? 'k').join('/')}${c.more ? '+' : ''}`;
    const liveState = () => ({
      on: live.on,
      status: live.status,
      ms: live.ms,
      captureMs: live.captureMs,
      readMs: live.readMs,
      /** Aufnahme des letzten Bilds: "GDI" (schnell) oder "Screenshot" (langsam), note: Grund für den langsamen Weg. */
      method: live.method,
      note: live.note,
      fps: Math.round(frameRate.fps(liveClock()) * 10) / 10,
      capture: Boolean(screen),
      // Ort, der gilt. null: noch nie gewählt; '': bewusst "Ort: egal"
      location: autoId() ?? (locationChosen ? (manualLocation ?? '') : null),
      /** Automatik: an/aus, erkannter Ort (Mining-ID, nie der Standort aus dem Spiel selbst) oder Grund, warum keiner. */
      auto: { on: autoLocation, place: autoPlace.place, gap: autoPlace.gap },
      /** Name der Texterkennung, die liest (wie OcrResult.engine). */
      engine: activeReader().name,
      contacts: tracker.contacts(liveClock()).map(present),
    });
    let lastBroadcast = '';
    let lastBroadcastAt = 0;
    /** Nur "zuletzt gesehen" geändert: höchstens so oft an die Geräte (bei 3–4 Bildern/s sonst jedes Bild). */
    const SEEN_BROADCAST_MS = 1000;
    const broadcastLive = (force = false) => {
      const state = liveState();
      // Zeiten und Messwerte ändern sich jedes Bild; sofort senden nur bei echten Änderungen (Kontakte, Status, Ort)
      const key = JSON.stringify({ ...state, ms: 0, captureMs: 0, readMs: 0, fps: 0, contacts: state.contacts.map(contactKey) });
      const now = Date.now();
      if (!force && key === lastBroadcast && now - lastBroadcastAt < SEEN_BROADCAST_MS) return;
      lastBroadcast = key;
      lastBroadcastAt = now;
      ctx.ws.broadcast('signatures', state);
    };
    const placeClock = setInterval(() => {
      // Jedes Mal neu holen: Controls kann aus sein oder erst später starten. Den Standort nie loggen oder weitergeben.
      const telemetry = ctx.services.get<ControlsTelemetryService>(CONTROLS_TELEMETRY_SERVICE);
      if (!autoPlace.sample(telemetry?.get(), telemetry?.location() ?? null) || !autoLocation) return;
      broadcastLive(true);
      notifyOverlay();
    }, 1000);
    placeClock.unref();
    /** Bild des Suchbands plus JSON (id-band.png, id<jsonSuffix>) in dir aufheben, höchstens max Bilder. */
    const keepBand = (dir: string, max: number, jsonSuffix: string, what: string) => (png: Buffer, info: unknown) => {
      try {
        mkdirSync(dir, { recursive: true });
        const id = stamp();
        writeFileSync(join(dir, `${id}-band.png`), png);
        writeFileSync(join(dir, `${id}${jsonSuffix}`), JSON.stringify(info, null, 2));
        rotate(dir, max, '-band.png');
      } catch (err) {
        ctx.log.warn(`${what} nicht gespeichert: ${(err as Error).message}`);
      }
    };
    /** Bild mit neu bestätigter Signatur aufheben (Trainingsdaten für die eigene Erkennung). */
    const keepSignatureSample = keepBand(sigSamplesDir, MAX_SAMPLES, '-reads.json', 'Signatur-Beispiel');

    // Beispiel-Ordner fürs Menü "Dev": Größe anzeigen und leeren (nur Dateien direkt im Ordner, confirmed/ ist ein eigener)
    const sampleStore = (id: string, label: string, dir: string, image: string): SampleStore => {
      const files = () => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile()) : []);
      return {
        id,
        label,
        path: dir,
        stats() {
          const list = files();
          let bytes = 0;
          for (const f of list) {
            try {
              bytes += statSync(join(dir, f.name)).size;
            } catch {
              // inzwischen gelöscht (Rotation)
            }
          }
          return { files: list.length, bytes, samples: list.filter((f) => f.name.endsWith(image)).length };
        },
        clear() {
          let n = 0;
          for (const f of files()) {
            rmSync(join(dir, f.name), { force: true });
            n++;
          }
          return n;
        },
      };
    };
    ctx.services.provide<SampleStore[]>(SAMPLE_STORES_SERVICE, [
      sampleStore('ocr', 'OCR-Scans (letzte Lesungen)', samplesDir, '-panel.png'),
      sampleStore('ocr-confirmed', 'OCR-Scans bestätigt (Trainingsdaten)', confirmedDir, '-panel.png'),
      sampleStore('ocr-witness', 'OCR-Vergleichsbilder', witnessSamplesDir, '-panel.png'),
      sampleStore('signature', 'Radar-Signaturen', sigSamplesDir, '-band.png'),
      sampleStore('signature-frames', 'Radar-Bilder (Fehlersuche)', sigFramesDir, '-band.png'),
      sampleStore('signature-frames-dense', 'Radar-Bilder dicht (Mehrbild-Messung)', sigDenseDir, '-band.png'),
    ]);
    /** Fehlersuche: Bild des Suchbands mit allen Kästen und Lesungen aufheben (auch ohne Treffer). */
    const keepFrame = keepBand(sigFramesDir, MAX_FRAMES, '-trace.json', 'Radar-Bild (Fehlersuche)');
    /**
     * Dichtes Speichern (Dev): jedes Bild, ohne auf die Platte zu warten (das Lesen läuft weiter; die CPU-Zeit des
     * PNG-Kodierens, ~9 ms je Bild, kann den Takt über die CPU-Grenze leicht senken). Kennung mit Millisekunden.
     */
    const keepDenseFrame = (band: { width: number; height: number; data: Buffer }, info: Record<string, unknown>) => {
      if (dense.pending >= DENSE_MAX_PENDING) {
        dense.skipped++;
        return;
      }
      dense.pending++;
      const skipped = dense.skipped;
      dense.chain = dense.chain
        .then(async () => {
          const png = await bandPng(band, 3);
          mkdirSync(sigDenseDir, { recursive: true });
          const id = stamp(new Date(Number(info.t)));
          writeFileSync(join(sigDenseDir, `${id}-band.png`), png);
          writeFileSync(join(sigDenseDir, `${id}-trace.json`), JSON.stringify({ ...info, skippedBefore: skipped }));
          // beim ersten Bild nach dem Start und dann alle DENSE_ROTATE_EVERY: die Grenze hält auch über viele kurze Aufnahmen
          if (++dense.saved % DENSE_ROTATE_EVERY === 1) rotate(sigDenseDir, MAX_DENSE_FRAMES, '-band.png');
        })
        .catch((err) => ctx.log.warn(`Radar-Bild (dicht) nicht gespeichert: ${(err as Error).message}`))
        .finally(() => {
          dense.pending--;
        });
    };
    /** Radar-Bilder und Scan-Lesungen laufen nebeneinander: Wer zählt welche CPU (siehe SharedCpu). */
    const sharedCpu = new SharedCpu();
    /** Live lesen: Paar vergessen (wird unten gesetzt). */
    let resetScanPair = () => {};
    /** Fehler hintereinander (für die Pause, siehe livePause). */
    let liveErrors = 0;
    /** Fingerabdruck und Lesungen des letzten Bilds: bitgleiches Bild nicht neu lesen (siehe SignatureTracker.add). */
    let lastFrame: LiveFrameState | null = null;
    /** Zählt jedes Ein-/Ausschalten: Ein Bild, das beim Aus- und wieder Einschalten noch lief, plant kein weiteres (sonst zwei Schleifen). */
    let liveGen = 0;
    const liveTick = async () => {
      liveTimer = null;
      if (!live.on || !screen) return;
      await radarFrame(liveGen);
    };
    const radarFrame = async (gen: number) => {
      if (!live.on || gen !== liveGen) return;
      const radarMark = sharedCpu.radarBegin();
      const t0 = Date.now();
      const cpu0 = process.cpuUsage();
      let screenshot = false;
      let failed = false;
      try {
        if (!(await gameInFront())) {
          live.status = 'pausiert: Star Citizen ist nicht im Vordergrund';
          if (tracker.contacts(liveClock()).length === 0) tracker.clear();
        } else {
          const [x, y, width, height] = SIGNATURE_BAND;
          const band = await captureBand({ x, y, width, height });
          live.captureMs = Date.now() - t0;
          live.method = band.method;
          live.note = band.note ?? '';
          screenshot = band.method === 'Screenshot';
          // bestätigte Kontakte vorher (Beispiele speichern: nur neu bestätigte)
          const shownBefore = tracker.contacts(liveClock());
          const before = new Set(shownBefore.filter((c) => c.state === 'confirmed').map((c) => c.id));
          const seenBefore = new Set(shownBefore.map((c) => c.id));
          const frames = devSetting('saveSignatureFrames') && Date.now() - lastFrameSaved >= FRAME_EVERY_MS;
          const denseOn = devSetting('saveSignatureFramesDense');
          const trace: SignatureTrace[] | undefined = frames || denseOn ? [] : undefined;
          // Bitgleich zum vorigen Bild (Spiel steht still, Menü): dieselben Lesungen, ohne neu zu lesen, und für die
          // Bestätigung kein neues Bild (liveFrame). Ein laufendes Spiel liefert praktisch nie zweimal dieselben Pixel.
          // Die Dev-Schalter ändern daran nichts (das dichte Speichern soll genau das Live-Verhalten aufzeichnen): Für ein
          // Fehlersuche-Bild wird ein bitgleiches Bild nur neu gelesen, damit die Kästen im Trace stehen; der Tracker
          // sieht es trotzdem als Wiederholung. hints: was ein Leser allein gelesen hätte (Widerspruchs-Kandidaten).
          const frameAt = liveClock();
          const img = { width: band.width, height: band.height, data: band.data };
          const engineAt = engineGen;
          const reader = await readerNow();
          const step = await liveFrame(tracker, lastFrame, frameHash(band.data), frameAt, (hints, pins) => readSignatures(img, reader, detector, isKnown, [0, 0, band.width, band.height], [x, y], trace, { known, tagFont, hints, pins }), frames);
          if (engineAt !== engineGen) {
            // Während dieses Bilds umgeschaltet: Seine Lesungen (alte Erkennung) sind schon im Tracker, also nochmal leeren
            tracker.clear();
            lastFrame = null;
            live.status = 'läuft';
            throw new EngineSwitched();
          }
          const { reads, hints, pins, repeat } = step;
          lastFrame = step;
          live.frameAt = frameAt;
          frameRate.add(live.frameAt);
          const contacts = tracker.contacts(liveClock());
          const fresh = contacts.filter((c) => c.state === 'confirmed' && !before.has(c.id));
          // Beispiel aufheben, wenn eine Signatur neu bestätigt wurde ODER ein Kontakt neu erscheint, auch unsicher. Vorher
          // nur bei neu bestätigten: Das ergab ein Bild je Signatur, und gerade die unsicher gelesenen (für das Lernen die
          // wertvollsten) wurden nie gespeichert. appeared: neu angezeigte Kontakte mit Zustand und Möglichkeiten.
          const appeared = contacts.filter((c) => !seenBefore.has(c.id));
          if ((fresh.length || appeared.length) && devSetting('saveSignatureSamples')) {
            keepSignatureSample(await bandPng(band), {
              engine: reader.name,
              reads,
              confirmed: fresh.map((c) => c.value ?? 'klasse'),
              appeared: appeared.map((c) => ({ state: c.state, value: c.value, alternatives: c.alternatives.map((a) => a.value ?? `k${(a.values ?? []).join('/')}`) })),
            });
          }
          // Trace: je Kontakt Zustand, Alternativen und warum (noch) nicht bestätigt; votes: je Kontakt die Kandidaten
          const shownTrace = contacts.map((c) => ({ id: c.id, state: c.state, value: c.value, alt: c.alternatives.map((a) => a.value ?? `k${(a.values ?? []).join('/')}`), more: c.more, why: c.why }));
          if (frames) {
            lastFrameSaved = Date.now();
            keepFrame(await bandPng(band), { band: SIGNATURE_BAND, engine: reader.name, capture: band.method, ms: Date.now() - t0, repeat, boxes: trace, reads, hints, pins, votes: tracker.votes(), contacts: shownTrace });
          }
          // votes: Entscheidung des Trackers je Lesung (neuer Blick?, lookDiff, Grund fürs Warten), siehe SignatureVote
          if (denseOn) keepDenseFrame(band, { band: SIGNATURE_BAND, engine: reader.name, t: live.frameAt, capture: band.method, ms: Date.now() - t0, repeat, boxes: step.reused ? null : trace, reads, hints, pins, votes: tracker.votes(), contacts: shownTrace });
          live.ms = Date.now() - t0;
          live.readMs = live.ms - live.captureMs;
          live.status = 'läuft';
        }
        liveErrors = 0;
      } catch (err) {
        if (!(err instanceof EngineSwitched)) {
          live.status = `Fehler: ${(err as Error).message}`;
          failed = true;
          liveErrors++;
        }
      }
      broadcastLive();
      notifyOverlay();
      if (live.on && gen === liveGen) {
        const used = process.cpuUsage(cpu0);
        let cpu = (used.user + used.system) / 1000;
        // Lief währenddessen eine Scan-Lesung, steckt ihre CPU-Zeit mit drin: Wert des letzten sauberen Bilds nehmen
        cpu = sharedCpu.radarEnd(radarMark, cpu);
        liveTimer = setTimeout(liveTick, livePause(Date.now() - t0, cpu, pacing, screenshot, failed ? liveErrors : 0));
      }
    };
    // Andere Texterkennung: Kontakte und letztes Bild verwerfen (Lesungen zweier Erkennungen nicht mischen)
    onEngineChange = () => {
      engineGen++;
      resetScanPair();
      tracker.configure({ ...DEFAULT_TRACKER, ...trackerOptionsFor(activeReader()) });
      lastFrame = null;
      broadcastLive(true);
      notifyOverlay();
    };
    // Gespeicherte Wahl BlackHaloOCR: gleich beim Start laden und prüfen (scheitert es, liest PaddleOCR, siehe readerNow)
    if (engine === 'blackhalo') void readerNow().catch((err) => ctx.log.warn(`BlackHaloOCR: ${(err as Error).message}`));
    const setLive = (on: boolean) => {
      liveGen++;
      live.on = on;
      live.status = on ? 'startet' : 'aus';
      frameRate.clear();
      lastFrame = null;
      liveErrors = 0;
      if (liveTimer) clearTimeout(liveTimer);
      liveTimer = null;
      if (on) void liveTick();
      broadcastLive(true);
    };
    /** GET /api/mining/signature/live: Stand des Live-Lesens (an, Status, bestätigte Kontakte). */
    ctx.http.get('/signature/live', async () => liveState());

    /**
     * POST /api/mining/signature/live { on?: true|false, location?: "<Ort-ID>"|"", auto?: true|false }: Live-Lesen
     * ein/aus und Ort für die Deutung (für alle Geräte; "" = Ort egal). Eine Wahl von Hand geht immer vor: Hat die
     * Automatik gerade einen Ort, schaltet location sie aus. Sonst bleibt sie an und die Wahl gilt, bis sie einen findet.
     */
    ctx.http.post('/signature/live', async (req, reply) => {
      const body = (req.body ?? {}) as { on?: unknown; location?: unknown; auto?: unknown };
      const hasOn = 'on' in body;
      const hasLocation = 'location' in body;
      const hasAuto = 'auto' in body;
      if (!hasOn && !hasLocation && !hasAuto) return reply.code(400).send({ error: 'on: true oder false, location oder auto' });
      if (hasAuto && typeof body.auto !== 'boolean') return reply.code(400).send({ error: 'auto: true oder false' });
      if (hasOn && typeof body.on !== 'boolean') return reply.code(400).send({ error: 'on: true oder false' });
      if (hasLocation && body.location !== '' && !validLocation(body.location)) return reply.code(400).send({ error: 'Unbekannter Ort' });
      if (body.on === true && !screen) return reply.code(501).send({ error: 'Live-Lesen geht nur, wenn Black Halo als Desktop-App läuft.' });
      if (hasLocation || hasAuto) {
        const next = !hasLocation ? manualLocation : body.location === '' ? undefined : (body.location as string);
        const nextAuto = hasAuto ? (body.auto as boolean) : autoLocation && autoPlace.place === null;
        if (next !== manualLocation || (hasLocation && !locationChosen) || nextAuto !== autoLocation) {
          manualLocation = next;
          if (hasLocation) locationChosen = true;
          autoLocation = nextAuto;
          try {
            writeFileSync(locationFile, JSON.stringify({ ...(locationChosen ? { location: manualLocation ?? '' } : {}), auto: autoLocation }));
          } catch (err) {
            ctx.log.warn(`Ort fürs Live-Lesen nicht gespeichert: ${(err as Error).message}`);
          }
          broadcastLive(true);
          notifyOverlay();
        }
      }
      if (hasOn) setLive(body.on as boolean);
      return liveState();
    });

    // ---------- Scan-Panel live lesen ----------
    // Schalter "Live lesen" im Kasten Scan: Die Desktop-App nimmt den Suchbereich des Scan-Panels regelmäßig auf und liest
    // ihn mit derselben Erkennung wie "Am PC einlesen" (readScan, gewählte Texterkennung). In die Felder kommt eine Lesung
    // nur über liveScan.ts (zwei gleiche Lesungen hintereinander, grün erst nach PAIR_HOLD_MS gleicher Lesung, Eingaben
    // des Nutzers bleiben; in Power vorher als gelbe Vorschau). Nur anzeigen, nie
    // steuern: hier wird nichts an das Spiel gesendet. Läuft nur, solange eine Mining-Seite offen ist (scan-watch) und
    // Star Citizen vorne ist.
    // Takt (livePacing.ts, ScanScheduler): alle ~250 ms eine Prüfung (Bereichsaufnahme + Änderungsdetektor,
    // panelChange.ts); gelesen wird bei einer Änderung, solange die Abstimmung offen ist, und ohne Anlass etwa alle 5 s,
    // alles innerhalb des CPU-Kontos (0,3 Kern je 10 s; Power dazu ein Gesamtkonto von 0,6 Kern). Ohne schnelle Aufnahme (Screenshot): wie bis Mining 0.3.0 nach
    // jeder Lesung scanPause, aufgenommen wird aber erst, wenn das Konto eine Lesung zulässt. Aufnahme: schnelle
    // Bereichsaufnahme wie beim Radar (bei 1920x1080 pixelgleich zum Screenshot), sonst der Screenshot-Ausschnitt.
    // readScan bekommt den Ausschnitt mit seiner Lage als RGB (dieselben Pixel wie ein 1920x1080-PNG damit, also gleiche
    // Schwellen wie beim Screenshot) und die Panel-Lage der letzten Lesung (liest dann nur die Beschriftungen dort, siehe
    // ReadScanOptions.hint).
    // Leistung (seit 0.3.11, Mining 0.4.0; für alle Geräte, am PC gespeichert in scan-live.json, Startwert Config
    // modules.mining.scanLiveMode): "sparsam" (Standard, wie oben) oder "power" (Test): nach einer Änderung sofort lesen,
    // Werte sofort gelb zeigen, dann ~1 Lesung/s bis alles grün ist (höchstens 5); grün wie bisher (liveScan.ts Regel 7,
    // livePacing.ts). Zeitleiste: je Lesung einer Episode eine Zeile "Live-Zeitleiste" im Log (beide Modi).
    const SCAN_REGION = (() => {
      const [x, y, width, height] = PROSPECTOR_1080.wide;
      return { x, y, width, height };
    })();
    /** Ohne Meldung einer Mining-Seite so lange gilt sie als geschlossen (Seite meldet sich alle 10 s). */
    const WATCH_TTL_MS = 25_000;
    /** Pausiert (nichts zu lesen): so oft nachsehen, ob es weitergehen kann. */
    const SCAN_IDLE_CHECK_MS = 2000;
    // CPU-Grenze aus der Config (modules.mining.scanLiveCpuShare, 0,1..1), z. B. für einen langsamen PC; sonst 0,3
    const scanShare = Number(ctx.config.scanLiveCpuShare);
    const scanPacing = { ...DEFAULT_SCAN_PACING, ...(Number.isFinite(scanShare) && scanShare > 0 ? { cpuShare: Math.min(1, Math.max(0.1, scanShare)) } : {}) };
    const scanModeFile = join(ctx.dataDir, 'scan-live.json');
    let scanMode: LiveMode = isLiveMode(ctx.config.scanLiveMode) ? ctx.config.scanLiveMode : 'sparsam';
    try {
      if (existsSync(scanModeFile)) {
        const saved = JSON.parse(readFileSync(scanModeFile, 'utf8')).mode;
        if (isLiveMode(saved)) scanMode = saved;
      }
    } catch (err) {
      ctx.log.warn(`Einstellung Live-Leistung nicht lesbar: ${(err as Error).message}`);
    }
    const scanSchedule = new ScanScheduler({ cpuShare: scanPacing.cpuShare, mode: scanMode });
    liveVoter.setMode(scanMode);
    /** Zeitleisten-Log: höchstens so viele Zeilen je "Live an" (Config scanTimelineMaxLines nur für Tests). */
    const timelineMax = Number.isInteger(ctx.config.scanTimelineMaxLines) && (ctx.config.scanTimelineMaxLines as number) > 0 ? (ctx.config.scanTimelineMaxLines as number) : 3000;
    /** Zeitleiste: geschriebene Zeilen, Nummer der Episode, Lesung darin, läuft eine Episode. */
    const timeline = { lines: 0, episode: 0, read: 0, open: false, first: true };
    const panelChanges = new ChangeDetector([SCAN_REGION.x, SCAN_REGION.y], PROSPECTOR_1080.panel, PROSPECTOR_1080.search);
    /** Panel-Lage der letzten Lesung (Versatz bei Maßstab 1) als Hinweis für die nächste; null: unbekannt. */
    let scanHint: [number, number] | null = null;
    /** Power: Kennung der laufenden Vorschau (behält die Übernahme); null: keine Vorschau. */
    let previewSample: string | null = null;
    const scanLive = {
      on: false,
      status: 'aus',
      phase: 'pausiert' as ScanPhase,
      /** Zeit der letzten Übernahme in die Felder (ISO) und Kennung des Steins. */
      appliedAt: '',
      sample: '',
      /** Hinweise zur Lesung des aktuellen Steins (einmal je Stein angezeigt), diag nur mit Dev-Modul. */
      notes: [] as string[],
      diag: [] as string[],
      ms: 0,
      cpuMs: 0,
      method: '',
      errors: 0,
    };
    let scanTimer: NodeJS.Timeout | null = null;
    let scanGen = 0;
    /** Eine Prüfung oder Lesung läuft (nie zwei gleichzeitig). */
    let scanBusy = false;
    /** Fingerabdruck des zuletzt gelesenen Ausschnitts: bitgleich (Spiel steht) = keine neue Lesung. */
    let lastScanHash = -1;
    /** Die letzte Aufnahme kam über den Screenshot: vor der nächsten erst das Konto fragen (scanTick). */
    let scanSlow = false;
    resetScanPair = () => {
      liveVoter.forgetPair();
      lastScanHash = -1;
      panelChanges.reset();
      scanSchedule.reset();
    };
    /** Offene Mining-Seiten: Geräte-Verbindung -> gültig bis. */
    const watchers = new Map<string, number>();
    const watched = () => {
      if (ctx.ws.clientCount() === 0) {
        watchers.clear();
        return false;
      }
      const now = Date.now();
      for (const [id, until] of watchers) if (until < now) watchers.delete(id);
      return watchers.size > 0;
    };
    const scanLiveState = () => ({
      on: scanLive.on,
      status: scanLive.status,
      appliedAt: scanLive.appliedAt,
      sample: scanLive.sample,
      notes: scanLive.notes,
      diag: scanLive.diag,
      ms: scanLive.ms,
      cpuMs: scanLive.cpuMs,
      method: scanLive.method,
      capture: Boolean(screen),
      mode: scanMode,
    });
    let lastScanBroadcast = '';
    /** Nur bei Änderung an die Geräte (nicht jede Lesung): Zustand, Übernahme, Stein. */
    const broadcastScanLive = (force = false) => {
      const st = scanLiveState();
      const key = JSON.stringify({ ...st, ms: 0, cpuMs: 0 });
      if (!force && key === lastScanBroadcast) return;
      lastScanBroadcast = key;
      ctx.ws.broadcast('scan-live', st);
    };
    /** Ausschnitt aufnehmen (RGB). */
    const capturePanel = async () => {
      if (screen!.captureRegion && fastCapture) return screen!.captureRegion(SCAN_REGION);
      const { data, info } = await sharp(await screen!.capture(SCAN_REGION)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      return { width: info.width, height: info.height, channels: 3 as const, data, method: 'Screenshot' };
    };
    type PanelImage = Awaited<ReturnType<typeof capturePanel>>;
    /** CPU-Zeit des Server-Prozesses seit c0 (ms). */
    const cpuSince = (c0: NodeJS.CpuUsage) => {
      const c = process.cpuUsage(c0);
      return (c.user + c.system) / 1000;
    };
    /** Läuft gerade ein Einlesen per Knopf oder laufen Vergleichsbilder? Dann keine Live-Lesung (nie zwei gleichzeitig). */
    const otherReading = () => capturing || witnessRuns > 0 || manualReads > 0;

    /** Zeitleiste: Felder des Scans (6 + 3 je Zeile), davon grün (unmarkiert, nicht leer) und gelb. */
    const fieldCount = (d: ScanDraft) => {
      const keys = ['mass', 'resistance', 'resColor', 'instability', 'instColor', 'scu', ...d.parts.flatMap((_, i) => ['pct', 'ore', 'quality'].map((f) => `parts.${i}.${f}`))];
      const marks = d.marks ?? {};
      return { fields: keys.length, green: keys.filter((k) => !marks[k] && !!fieldValue(d, k)).length, yellow: keys.filter((k) => marks[k]).length };
    };
    type ScanReadOut = ScanReadResult & { phase: ScanPhase; verdict: string; wrote: boolean; greenDelta: number };
    /**
     * Eine Lesung des aufgenommenen Bilds. Gibt die Lage für Anzeige und Takt zurück; null: verworfen (inzwischen aus-
     * oder umgeschaltet oder per Knopf eingelesen). Der Aufrufer hat geprüft, dass sonst nichts liest, und setzt
     * scanReading gleich nach dem Aufruf (ohne await dazwischen). changed: gelesen wegen einer Änderung (der Detektor
     * sieht seit der letzten Lesung ein anderes Bild); dann bildet diese Lesung kein Paar mit der letzten (siehe unten).
     * moved: Das Bild ist seit der letzten Lesung anders, stand vor der Lesung nicht still oder ist nicht verglichen
     * (Screenshot); dann bildet sie nur ein Paar, wenn sie alle sicheren Werte genauso liest (liveScan.ts, Regel 1).
     * at: Beginn der Lesung (Date.now()); ein Paar zählt erst, wenn die Werte seit PAIR_HOLD_MS gleich gelesen werden
     * (liveScan.ts, Regel 6). reported: Der Detektor meldete vor der Lesung eine Änderung (nur Power: Vorschau, P; siehe
     * liveScan.ts Regel 7). verdict, wrote und greenDelta im Ergebnis: Ergebnis, "Felder geschrieben" und Änderung der
     * Zahl grüner Felder für das Zeitleisten-Log.
     */
    const scanRead = async (gen: number, img: PanelImage, hash: number, changed: boolean, moved: boolean, at: number, reported: boolean): Promise<ScanReadOut | null> => {
      const engineAt = engineGen;
      const manualAt = manualApplied;
      sharedCpu.scanBegin();
      let read0: Awaited<ReturnType<typeof readScan>>;
      try {
        const reader = await readerNow();
        // Beispielbild nur, wenn es gespeichert werden könnte (Dev-Schalter), sonst spart das ~20 ms
        read0 = await readScan({ ...img, left: SCAN_REGION.x, top: SCAN_REGION.y }, reader, data.ores, { detector, glyphs, hint: scanHint, sampleImage: devSetting('saveOcrSamples') });
      } finally {
        sharedCpu.scanEnd();
      }
      const { result, panelPng, nativePng } = read0;
      // Inzwischen ausgeschaltet, umgeschaltet oder per Knopf eingelesen: Lesung verwerfen
      if (gen !== scanGen || !scanLive.on) return null;
      if (engineAt !== engineGen || manualAt !== manualApplied) {
        resetScanPair();
        return null;
      }
      lastScanHash = hash;
      const offset = result.panelFound && result.scale === 1 ? result.offset : null;
      scanHint = offset;
      panelChanges.setReference(img, offset);
      const read = { panelFound: result.panelFound, draft: result.draft, marks: result.marks };
      // Bild hat sich seit der letzten Lesung sichtbar geändert (neuer Stein, Werte eingeblendet): kein Paar über die
      // Änderung hinweg. Sonst kann die letzte Lesung des alten mit der ersten des neuen Steins ein "stabiles" Paar
      // bilden (fast alles gelb) und als derselbe Stein zählen (gemessen: Steine mit gleichen Qualitäten blieben dann
      // bis zu ~10 s beim alten). Strenger, nie lockerer: Es braucht dann zwei Lesungen nach der Änderung. Bei den
      // Lesungen danach nur strenger (moved): Hintergrund und Bewegung hinter dem Panel ändern das Bild auch beim selben
      // Stein etwas, ein Paar mit überall gleich gelesenen sicheren Werten ist dann trotzdem in Ordnung; zwei
      // Zwischenstände hochzählender Werte (Einblenden) bilden so kein Paar, solange sich das Bild zwischen ihnen
      // ändert. Bleibt ein Zwischenstand stehen, lesen zwei Lesungen dasselbe Bild: Dagegen zählt ein Paar erst, wenn
      // die Werte seit PAIR_HOLD_MS (3 s) gleich gelesen werden (at, liveScan.ts Regel 6).
      // Liest die Lesung dasselbe wie die davor (nur für den Takt): wegen einer Änderung ein Fehlalarm, in ein bewegtes
      // Bild nur Wackeln (kein Hochzählen).
      const same = liveVoter.repeats(read);
      const falseAlarm = changed && same;
      if (changed) liveVoter.forgetPair();
      const greenBefore = fieldCount(current.scan).green;
      const step = liveVoter.next(read, current.scan, moved, at, reported);
      if (step.kind === 'new') {
        // Power: Übernahme nach einer Vorschau behält deren Kennung (Eingaben während der Vorschau gehören zu diesem
        // Stein; das Feld, in dem gerade getippt wird, bleibt auf den Geräten stehen, adoptRemote sameScan)
        const sample = previewSample && current.scan.ocrSample === previewSample ? previewSample : newOcrId();
        // Wie beim Knopf: Beispielbild nur mit Dev-Schalter, eins je Stein (nicht jede Lesung)
        if (devSetting('saveOcrSamples') && panelPng.length) keepSample(sample, panelPng, { ...result, live: true }, samplesDir, MAX_SAMPLES, nativePng);
        followConfirmed = null;
        commitScan(validator.validateDraft({ ...step.scan, ocrSample: sample }), 'ocr-live');
        rowEdits++;
        witnessGen++; // Vergleichsbilder zum alten Scan sind überholt
        Object.assign(scanLive, { appliedAt: new Date().toISOString(), sample, notes: result.notes, diag: devRunning() ? result.diag : [] });
        ctx.log.info(`Live lesen (${result.engine}, ${result.ms} ms): neuer Stein übernommen, ${Object.keys(step.scan.marks ?? {}).length} Feld(er) zu prüfen`);
        if (devSetting('saveOcrSamples') && result.diag.length) ctx.log.info(`OCR-Hinweis ${sample}: ${result.diag.join(' ')}`);
      } else if (step.kind === 'update') {
        commitScan(validator.validateDraft(step.scan), 'ocr-live');
        scanLive.appliedAt = new Date().toISOString();
        ctx.log.debug(`Live lesen: ${step.changed.join(', ')} verbessert`);
      } else if (step.kind === 'preview') {
        // Power: nur Anzeige. Die Vorschau eines neuen Steins bekommt eine eigene (vorläufige) Kennung, die die Übernahme
        // behält: Eingaben zum alten Stein, die erst jetzt ankommen, lehnt der Server ab (base), Eingaben während der
        // Vorschau gelten weiter. Kein Dev-Beispiel bis zur Übernahme ("Alles geprüft" schreibt ohne Bild keine Wahrheit).
        // Bis zum Bugtest 0.3.11 hatte die Vorschau keine Kennung (409-Schutz fehlte, Mischwerte beim Tippen).
        let scan = step.scan;
        if (step.fresh) {
          if (!previewSample || current.scan.ocrSample !== previewSample) previewSample = newOcrId();
          scan = { ...step.scan, ocrSample: previewSample };
          followConfirmed = null;
          rowEdits++;
          witnessGen++;
        }
        commitScan(validator.validateDraft(scan), 'ocr-live');
      }
      if (!liveVoter.inPreview) previewSample = null;
      scanLive.ms = result.ms;
      // Abstimmung offen (noch kein stabiles Paar, Stein unklar): gleich weiterlesen, Anzeige "liest". Nach einem
      // Fehlalarm ist sie nur offen, weil das Paar oben vergessen wurde: keine Folge-Lesungen.
      const verdict = step.kind === 'none' || step.kind === 'preview' ? step.why : null;
      const open = !falseAlarm && (verdict === 'wartet' || verdict === 'unklar') && result.panelFound;
      const phase: ScanPhase = !result.panelFound ? 'kein Panel' : !open && liveVoter.isCurrentRock(read) ? 'übernommen' : 'liest';
      const outcome: ScanOutcome = open ? 'offen' : result.panelFound && Object.keys(current.scan.marks ?? {}).length ? 'verbessern' : 'ruhig';
      const p = liveVoter.power;
      const tl =
        step.kind === 'new' ? 'neu' : step.kind === 'update' ? 'besser' : step.kind === 'preview' ? (step.fresh ? 'Vorschau neu' : 'Vorschau') : falseAlarm ? 'Fehlalarm' : step.why;
      return {
        phase,
        outcome,
        panel: result.panelFound,
        news: step.kind === 'new' || step.kind === 'update',
        adopted: step.kind === 'new',
        same,
        pairAt: liveVoter.pairFrom ?? undefined,
        ...(scanMode === 'power' ? { shown: p.shown, more: p.more, greened: p.greened, greenable: p.greenable, fresh: p.fresh, newRock: p.newRock, anyGreen: p.anyGreen } : {}),
        verdict: tl,
        wrote: step.kind !== 'none',
        greenDelta: fieldCount(current.scan).green - greenBefore,
      };
    };

    /**
     * Ein Schritt von "Live lesen": aufnehmen, prüfen (Änderungsdetektor), wenn der Takt es sagt lesen. Ohne schnelle
     * Aufnahme (Screenshot) lesen, wenn das CPU-Konto es zulässt, und danach mindestens die Pause wie bis Mining 0.3.0
     * (scanPause). War die letzte Aufnahme ein Screenshot, wird erst gefragt, ob gelesen werden darf, und sonst bis dahin
     * gewartet (waitSlow): Ein Screenshot kostet im Hauptprozess ~0,7 s, die das Konto nicht sieht; in der ersten
     * Fassung von Mining 0.3.1 wurde er oft aufgenommen und dann verworfen.
     */
    const scanTick = async () => {
      scanTimer = null;
      if (!scanLive.on || !screen || scanBusy) return;
      const gen = scanGen;
      scanBusy = true;
      let next = SCAN_IDLE_CHECK_MS;
      try {
        if (!watched()) {
          scanLive.status = 'pausiert: keine Mining-Seite offen';
          scanLive.phase = 'pausiert';
          resetScanPair();
        } else if (otherReading()) {
          // Einlesen per Knopf läuft gerade (nie zwei Lesungen gleichzeitig): gleich nochmal
          next = 500;
        } else if (!(await gameInFront())) {
          scanLive.status = 'pausiert: Star Citizen ist nicht im Vordergrund';
          scanLive.phase = 'pausiert';
          // Bild danach nicht mit dem von vorher vergleichen (anderes Fenster dazwischen): erste Prüfung liest gleich
          panelChanges.reset();
          scanSchedule.reset();
        } else if (scanSlow && !scanSchedule.decideSlow(Date.now())) {
          // Screenshot-Weg: nicht aufnehmen, solange nicht gelesen werden darf
          next = Math.max(100, scanSchedule.waitSlow(Date.now()));
        } else {
          if (scanLive.phase === 'pausiert' && scanLive.status !== 'liest') scanLive.status = 'liest';
          const t0 = Date.now();
          const c0 = process.cpuUsage();
          const img = await capturePanel();
          scanLive.method = img.method;
          const slow = img.method === 'Screenshot';
          scanSlow = slow;
          // Screenshot (auch ein einzelner Rückfall der schnellen Aufnahme): ohne Detektor, aber nur mit Platz im Konto
          let why: ScanWhy | null = slow ? scanSchedule.decideSlow(Date.now()) : null;
          let changed = false;
          let moved = true;
          if (!slow) {
            const check = panelChanges.check(img, scanSchedule.wantsSteady);
            changed = check.changed === true;
            moved = check.changed !== false || check.steady === false;
            const now = Date.now();
            scanSchedule.tick(now, cpuSince(c0));
            why = scanSchedule.decide(now, check);
            next = scanSchedule.nextDelay(now);
          }
          // Bitgleich zum zuletzt gelesenen Bild (Spiel steht): keine neue Lesung (zählt auch nicht als zweite gleiche)
          const r0 = Date.now();
          const rc = process.cpuUsage();
          const radar0 = sharedCpu.radarInScan;
          const hash = why ? frameHash(img.data) : lastScanHash;
          if (why && hash !== lastScanHash && gen === scanGen && scanLive.on && !otherReading()) {
            const reading = scanRead(gen, img, hash, changed && why === 'Änderung', moved, r0, changed);
            scanReading = reading;
            let r: Awaited<typeof reading>;
            try {
              r = await reading;
            } finally {
              if (scanReading === reading) scanReading = null;
            }
            const end = Date.now();
            // ohne die Radar-Bilder, die ganz in dieser Lesung liefen (SharedCpu)
            const cpu = sharedCpu.scanCpu(cpuSince(rc), radar0);
            if (r && gen === scanGen && scanLive.on) {
              scanLive.phase = r.phase;
              scanLive.status = r.phase;
              scanLive.cpuMs = Math.round(cpu);
              scanSchedule.read(end, cpu, why, { ...r, wall: end - r0 });
              next = slow ? scanPause(r.phase, end - t0, cpu, scanPacing, true) : scanSchedule.nextDelay(end);
              logTimeline(why, r0, end, cpu, r.verdict, r.wrote, r.greenDelta);
            } else {
              // verworfen: CPU ist trotzdem verbraucht
              scanSchedule.discarded(end, cpu);
              next = slow ? scanPause('liest', end - r0, cpu, scanPacing, true) : scanSchedule.nextDelay(end);
              if (gen === scanGen && scanLive.on) logTimeline(why, r0, end, cpu, 'verworfen', false, 0);
            }
          } else if (slow) {
            next = scanPause(scanLive.phase === 'pausiert' ? 'liest' : scanLive.phase, Date.now() - t0, cpuSince(c0), scanPacing, true);
          }
          scanLive.errors = 0;
        }
      } catch (err) {
        scanLive.errors++;
        scanLive.status = `Fehler: ${(err as Error).message}`;
        next = scanPause('pausiert', 0, 0, scanPacing, false, scanLive.errors);
        if (scanLive.errors === 1) ctx.log.warn(`Live lesen: ${(err as Error).message}`);
      } finally {
        scanBusy = false;
      }
      if (gen !== scanGen) {
        // Während dieses Schritts aus- und wieder eingeschaltet: setScanLive konnte nicht starten (Schritt lief noch),
        // also hier weitermachen, sonst bliebe der Schalter an und es würde nie mehr gelesen.
        if (scanLive.on && !scanTimer) scanTimer = setTimeout(scanTick, 0);
        return;
      }
      broadcastScanLive();
      if (scanLive.on) scanTimer = setTimeout(scanTick, next);
    };

    /** Ortszeit mit ms (hh:mm:ss.mmm; der Logger schreibt nur Sekunden). */
    const clockMs = (t: number) => {
      const d = new Date(t);
      const two = (n: number) => String(n).padStart(2, '0');
      return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`;
    };
    /**
     * Zeitleisten-Log (beide Modi, Level info): eine Zeile je Lesung einer Episode (ab "Änderung" bzw. der ersten Lesung
     * nach "Live an", bis die Abstimmung entschieden ist und kein Burst mehr läuft) und je Lesung, die Felder geändert
     * hat. So lässt sich die echte Zeitleiste im Spiel aus %APPDATA%\BlackHalo\logs\blackhalo.log ablesen. Höchstens
     * timelineMax Zeilen je "Live an" (~0,5 MB).
     */
    const logTimeline = (why: ScanWhy, start: number, end: number, cpu: number, verdict: string, wrote: boolean, greenDelta: number) => {
      const info = scanSchedule.burstInfo;
      if (why === 'Änderung' || timeline.first) {
        timeline.episode++;
        timeline.read = 0;
        timeline.open = true;
      }
      timeline.first = false;
      if (timeline.open) timeline.read++;
      const inEpisode = timeline.open;
      if (timeline.open && !info.active && !info.open) timeline.open = false;
      if (!inEpisode && !wrote) return;
      if (timeline.lines >= timelineMax) {
        if (timeline.lines === timelineMax) ctx.log.info(`Live-Zeitleiste: ${timelineMax} Zeilen erreicht, weitere erst nach Live aus/an`);
        timeline.lines = timelineMax + 1;
        return;
      }
      timeline.lines++;
      const n = fieldCount(current.scan);
      const since = inEpisode && info.episodeAt !== null ? `t+${Math.round(start - info.episodeAt)}` : 't+-';
      const tail = info.endReason ? ` · Ende: ${info.endReason}, weiter sparsam` : info.active && info.due !== null ? ` · Folge in ${Math.max(0, Math.round(info.due - end))} ms` : '';
      // (+N/-N): so viele grüne Felder mehr/weniger als vor der Lesung (beide Modi; bis zum Bugtest 0.3.11 nur Power)
      const delta = `${greenDelta < 0 ? '-' : '+'}${Math.abs(greenDelta)}`;
      ctx.log.info(
        `Live-Zeitleiste ${scanMode} E${inEpisode ? timeline.episode : '-'} L${inEpisode ? timeline.read : '-'} ${why === 'folgen' ? 'Folge' : why} @${clockMs(start)} ${since} Lesung ${Math.round(end - start)} ms CPU ${Math.round(cpu)} ms -> ${verdict} grün ${n.green}/${n.fields} (${delta}) gelb ${n.yellow}${tail}`,
      );
    };

    const setScanLive = (on: boolean) => {
      if (on === scanLive.on) return;
      scanGen++;
      Object.assign(timeline, { lines: 0, episode: 0, read: 0, open: false, first: true });
      scanLive.on = on;
      scanLive.status = on ? 'startet' : 'aus';
      scanLive.phase = 'pausiert';
      scanLive.errors = 0;
      resetScanPair();
      if (scanTimer) clearTimeout(scanTimer);
      scanTimer = null;
      if (on) void scanTick();
      broadcastScanLive(true);
    };
    stopScanLive = () => {
      scanGen++;
      scanLive.on = false;
      if (scanTimer) clearTimeout(scanTimer);
      scanTimer = null;
    };

    /** GET /api/mining/scan/live: Stand von "Live lesen" (an, Zustand, letzte Übernahme). */
    ctx.http.get('/scan/live', async () => scanLiveState());

    /** POST /api/mining/scan/live { on: true|false }: "Live lesen" des Scan-Panels ein/aus (für alle Geräte). */
    ctx.http.post('/scan/live', async (req, reply) => {
      const body = (req.body ?? {}) as { on?: unknown };
      if (typeof body !== 'object' || typeof body.on !== 'boolean') return reply.code(400).send({ error: 'on: true oder false' });
      if (body.on && !screen) return reply.code(501).send({ error: 'Live lesen geht nur, wenn Black Halo als Desktop-App läuft.' });
      if (body.on && ctx.config.ocr === false) return reply.code(409).send({ error: 'Texterkennung ist abgeschaltet (modules.mining.ocr = false).' });
      setScanLive(body.on);
      return scanLiveState();
    });

    /**
     * POST /api/mining/scan/live/mode { mode: "sparsam" | "power" }: Leistung für "Live lesen" (für alle Geräte, am PC
     * gespeichert). Geht auch ohne Desktop-App und bei ausgeschaltetem Live lesen (nur Einstellung).
     */
    ctx.http.post('/scan/live/mode', async (req, reply) => {
      const mode = ((req.body ?? {}) as { mode?: unknown }).mode;
      if (!isLiveMode(mode)) return reply.code(400).send({ error: 'mode: "sparsam" oder "power"' });
      // Nicht gespeichert: gilt bis zum Neustart, die Antwort sagt es (warning), die Oberfläche zeigt es an
      let warning: string | undefined;
      try {
        writeFileSync(scanModeFile, JSON.stringify({ mode }));
      } catch (err) {
        ctx.log.warn(`Einstellung Live-Leistung nicht gespeichert: ${(err as Error).message}`);
        warning = 'Einstellung nicht gespeichert, sie gilt nur bis zum Neustart.';
      }
      if (mode !== scanMode) {
        scanMode = mode;
        liveVoter.setMode(mode);
        scanSchedule.setMode(mode);
        resetScanPair();
        ctx.log.info(`Live lesen: Leistung ${mode === 'power' ? 'Power' : 'Sparsam'}`);
        broadcastScanLive(true);
      }
      return warning ? { ...scanLiveState(), warning } : scanLiveState();
    });

    /**
     * WS "mining:scan-watch" { on: true|false }: Eine Mining-Seite ist offen (alle 10 s wiederholt) bzw. wird
     * geschlossen. Ohne offene Seite liest "Live lesen" nicht (Schalter bleibt, es geht weiter, sobald eine Seite da ist).
     */
    ctx.ws.on('scan-watch', (payload, client) => {
      const on = (payload as { on?: unknown } | null)?.on;
      if (typeof on !== 'boolean') return;
      if (!on) {
        watchers.delete(client.id);
        return;
      }
      const wasWatched = watched();
      watchers.set(client.id, Date.now() + WATCH_TTL_MS);
      // Seite (wieder) offen: nicht bis zur nächsten Prüfung warten
      if (!wasWatched && scanLive.on && !scanBusy) {
        if (scanTimer) clearTimeout(scanTimer);
        scanTimer = null;
        void scanTick();
      }
    });

    // ---------- Overlay über dem Spiel ----------
    // Die Desktop-App zeigt ein durchsichtiges, durchklickbares Fenster (nur Anzeige). Es lädt /modules/mining/overlay.html
    // und zeigt die Deutung live gelesener Radar-Signaturen neben dem Marker. Ein/aus vom Handy aus.
    // (Ein Band am Energie-Bogen wurde getestet und verworfen: Das HUD wackelt ständig mit dem Kopf, das Overlay
    // müsste etwa 10x pro Sekunde nachgeführt werden.)
    const overlayPrefs = { visible: true };
    // Nur Signaturen der letzten Bilder: Marker bewegen sich, alte Beschriftungen würden überlappen. Bei ~1 Bild/s war
    // das genau das letzte Bild. Bei 3–4 Bildern/s würde eine einzelne verpasste Lesung die Beschriftung kurz
    // ausblenden (Flackern); deshalb zählen Lesungen bis OVERLAY_GRACE_MS vor dem letzten Bild (1–2 Bilder).
    const OVERLAY_GRACE_MS = 600;
    // ---------- Serverleistung ----------
    // Server-FPS aus der Telemetrie von Controls, rein lesend (Regeln: serverPerf.ts). Gemessen wird im eigenen
    // Sekundentakt statt über onChange: Das meldet jede Änderung (bis 20x pro Sekunde), aber keinen Statuswechsel.
    const perfFile = join(ctx.dataDir, 'server-perf.json');
    let perfSettings = { ...DEFAULT_SERVER_PERF };
    try {
      if (existsSync(perfFile)) {
        const saved = parseServerPerfSettings(JSON.parse(readFileSync(perfFile, 'utf8')));
        if (saved) perfSettings = saved;
        else ctx.log.warn('Einstellung Serverleistung ungültig, Standardwerte gelten.');
      }
    } catch (err) {
      ctx.log.warn(`Einstellung Serverleistung nicht lesbar: ${(err as Error).message}`);
    }
    const serverPerf = new ServerPerf(perfSettings);
    let lastPerf = '';
    const notifyPerf = () => {
      const state = serverPerf.state();
      const key = JSON.stringify(state);
      // Mit Messwert jede Sekunde senden, auch unverändert: Daran merkt die Seite, dass die Verbindung noch steht
      if (key === lastPerf && state.fps === null) return;
      lastPerf = key;
      ctx.ws.broadcast('server-perf', state);
    };
    const perfClock = setInterval(() => {
      // Jedes Mal neu holen: Controls kann aus sein oder erst später starten
      serverPerf.sample(ctx.services.get<ControlsTelemetryService>(CONTROLS_TELEMETRY_SERVICE)?.get(), performance.now());
      notifyPerf();
      notifyOverlay();
    }, 1000);
    perfClock.unref();

    /** GET /api/mining/server-perf: Server-FPS, Einstufung, Verlauf und Grenzen. */
    ctx.http.get('/server-perf', async () => serverPerf.state());

    /** POST /api/mining/server-perf { good, bad, overlay }: Grenzen und Overlay-Warnung (alle Geräte, am PC gespeichert). */
    ctx.http.post('/server-perf', async (req, reply) => {
      const next = parseServerPerfSettings(req.body);
      if (!next) {
        return reply.code(400).send({ error: `Beide Grenzen zwischen ${SERVER_FPS_RANGE[0]} und ${SERVER_FPS_RANGE[1]} FPS, „schlecht“ kleiner als „gut“.` });
      }
      // Nicht gespeichert: gilt bis zum Neustart, die Antwort sagt es (notSaved)
      let notSaved: string | undefined;
      try {
        writeFileSync(perfFile, JSON.stringify(next));
      } catch (err) {
        ctx.log.warn(`Einstellung Serverleistung nicht gespeichert: ${(err as Error).message}`);
        notSaved = 'Einstellung nicht gespeichert, sie gilt nur bis zum Neustart.';
      }
      serverPerf.setSettings(next, performance.now());
      notifyPerf();
      notifyOverlay();
      return notSaved ? { ...serverPerf.state(), notSaved } : serverPerf.state();
    });

    const overlayState = () => ({
      ...overlayPrefs,
      /** Eine Zeile oben im Bild, null = nichts. */
      serverWarning: serverPerf.overlayLine(),
      contacts: tracker
        .contacts(liveClock())
        .filter((c) => live.on && c.lastSeen >= live.frameAt - OVERLAY_GRACE_MS && liveClock() - c.lastSeen < 3000)
        // Je Kontakt nur eine Zeile: die wahrscheinlichste Deutung, sure = normale Schrift, sonst schräg (overlayText.ts)
        .map((c) => {
          const p = present(c);
          return { id: p.id, ...overlayLabel(p), x: p.x, y: p.y, lastSeen: p.lastSeen };
        }),
    });
    // Signatur-Beschriftungen nach 3 s ausblenden, auch wenn kein neues Bild kommt (z. B. Spiel nicht vorne)
    const overlayClock = setInterval(() => notifyOverlay(), 1000);
    overlayClock.unref();
    stopLive = () => {
      live.on = false;
      if (liveTimer) clearTimeout(liveTimer);
      liveTimer = null;
      clearInterval(overlayClock);
      clearInterval(perfClock);
      clearInterval(placeClock);
    };
    let lastOverlay = '';
    notifyOverlay = () => {
      const state = overlayState();
      const key = JSON.stringify(state);
      if (key === lastOverlay) return;
      lastOverlay = key;
      ctx.ws.broadcast('overlay', state);
    };

    /** GET /api/mining/overlay: was das Overlay zeichnet. */
    ctx.http.get('/overlay', async () => overlayState());

    /** POST /api/mining/overlay { visible }: Overlay ein/aus (für alle Geräte). */
    ctx.http.post('/overlay', async (req, reply) => {
      const visible = (req.body as { visible?: unknown } | null)?.visible;
      if (typeof visible !== 'boolean') return reply.code(400).send({ error: 'visible: true oder false' });
      overlayPrefs.visible = visible;
      notifyOverlay();
      return overlayState();
    });

    /** Änderungen als Befehle: { ops: [...], origin: "<geräte-id>" }. Antwort: neuer Stand. */
    ctx.http.post('/scan', async (req, reply) => {
      try {
        const body = (req.body ?? {}) as { ops?: unknown; origin?: unknown; base?: unknown };
        const origin = typeof body.origin === 'string' && /^[\w-]{1,64}$/.test(body.origin) ? body.origin : 'unbekannt';
        // base: OCR-Stand, auf den sich die Änderungen beziehen ('' = keiner). Kam inzwischen eine andere OCR, würden
        // die Änderungen den neuen Scan verfälschen (z. B. verspätet gesendet nach einem Funkloch): ablehnen.
        const now = current.scan.ocrSample ?? '';
        if (typeof body.base === 'string' && now && body.base !== now) {
          // Ins Log: So lässt sich nachvollziehen, wenn Eingaben eines Geräts nicht ankamen (veralteter Stand am Handy)
          ctx.log.warn(`Scan-Änderung von ${origin} abgelehnt: ${Array.isArray(body.ops) ? body.ops.length : 0} Befehl(e) zu Scan "${body.base}", aktuell ist "${now}"`);
          return reply.code(409).send({ error: 'Inzwischen wurde ein neuer Scan eingelesen. Die Änderung wurde nicht übernommen.', current });
        }
        // "Alles geprüft" nach einer OCR: korrigierten Scan (Stand beim Bestätigen) als Wahrheit speichern.
        // Erst nach erfolgreicher Anwendung aller Befehle schreiben.
        const confirmed: [string, ScanDraft][] = [];
        const next = validator.apply(current.scan, body.ops, (sample, scan) => confirmed.push([sample, scan]));
        for (const [sample, scan] of confirmed) confirmSample(sample, scan);
        // Live lesen: Was der Nutzer selbst eingetragen oder bestätigt hat, überschreibt es für diesen Stein nie
        liveVoter.userOps(body.ops as unknown[], current.scan.ocrSample);
        const kinds = (body.ops as { op?: unknown }[]).map((o) => String(o?.op));
        if (kinds.some((k) => ['addPart', 'removePart', 'replace', 'reset'].includes(k))) rowEdits++;
        // Korrektur nach "Alles geprüft": Wahrheit nachziehen. Leeren oder Ersetzen beginnt einen neuen Scan.
        if (kinds.some((k) => k === 'reset' || k === 'replace')) followConfirmed = null;
        else if (!confirmed.length && !next.ocrSample) updateConfirmed(next);
        return commitScan(next, origin);
      } catch (err) {
        if (err instanceof InputError) {
          const b = (req.body ?? {}) as { ops?: unknown; origin?: unknown };
          ctx.log.warn(`Scan-Änderung von ${typeof b.origin === 'string' ? b.origin.slice(0, 64) : 'unbekannt'} ungültig (${err.message}): ${Array.isArray(b.ops) ? b.ops.length : 0} Befehl(e) nicht übernommen`);
        }
        return badRequest(reply, err);
      }
    });

    /** Ganze Liste speichern (einfach und robust bei wenigen Einträgen), mit Schutz vor veraltetem Stand. */
    ctx.http.put('/loadouts', async (req, reply) => {
      try {
        const body = (req.body ?? {}) as Partial<LoadoutStore>;
        if (body.revision !== store.revision) {
          return reply.code(409).send({
            error: 'Die Loadouts wurden inzwischen auf einem anderen Gerät geändert. Der aktuelle Stand wurde geladen.',
            current: publicStore(),
          });
        }
        if (!Array.isArray(body.loadouts) || body.loadouts.length === 0) throw new InputError('Mindestens ein Loadout nötig');
        if (body.loadouts.length > MAX_LOADOUTS) throw new InputError(`Höchstens ${MAX_LOADOUTS} Loadouts`);
        const loadouts = body.loadouts.map(validateLoadout);
        if (new Set(loadouts.map((l) => l.id)).size !== loadouts.length) throw new InputError('Doppelte Loadout-ID');
        const activeId = loadouts.some((l) => l.id === body.activeId) ? body.activeId! : loadouts[0].id;
        store = { activeId, loadouts, revision: store.revision + 1, stale: store.stale };
        writeStore(store);
        // Andere Geräte (z. B. Handy) übernehmen Loadout-Wechsel sofort
        ctx.ws.broadcast('loadouts', publicStore());
        return publicStore();
      } catch (err) {
        return badRequest(reply, err);
      }
    });

    ctx.http.post('/calc', async (req, reply) => {
      try {
        const body = (req.body ?? {}) as { scan?: ScanInput; loadout?: LoadoutInput; options?: Partial<CalcOptions> };
        if (!body.scan || typeof body.scan !== 'object') throw new InputError('Scan-Werte fehlen');
        const loadout = body.loadout ?? store.loadouts.find((l) => l.id === store.activeId)!;
        const options = { ...DEFAULT_OPTIONS, ...(body.options ?? {}) };
        return calculate(data, body.scan, loadout, options);
      } catch (err) {
        return badRequest(reply, err);
      }
    });

    ctx.log.info(`Spieldaten ${data.build}: ${data.lasers.length} Laser, ${data.modules.length} Module, ${data.gadgets.length} Gadgets`);
  },

  stop() {
    stopScanLive?.();
    stopScanLive = null;
    cancelWitnesses?.();
    cancelWitnesses = null;
    stopLive?.();
    stopLive = null;
    flushPending?.();
    flushPending = null;
  },
};

export default mod;
