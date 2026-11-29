// Wachhund fürs Overlay: entscheidet aus dem Herzschlag der Overlay-Seite, ob sie neu geladen oder das Fenster neu
// aufgebaut werden muss. Nur Regeln, ohne Electron, testbar (test/overlay.test.mjs). Die Messung macht overlay.ts.
//
// Warum: Das Overlay fiel im Spiel ein paar Mal am Tag aus und kam erst über das Tray (Aus/An = neues Fenster, neue
// Seite) wieder. Die bekannten Ursachen (Absturz, Hänger, Ladefehler, Vordergrund verloren) heilt overlay.ts schon
// direkt. Der Wachhund fängt alles andere ab, ohne die Ursache kennen zu müssen: Seite antwortet nicht, ihr Takt steht,
// das Skript läuft nicht, keine Verbindung zum Server, obwohl der läuft, Seite gilt als verdeckt.
//
// Regeln:
// - Ein Befund muss graceMs lang bestehen, bevor etwas passiert (einzelne Aussetzer heilen nichts).
// - Erst neu laden, besteht der Befund danach weiter: Fenster neu aufbauen (wie Tray Aus/An).
// - Nach jeder Heilung settleMs Ruhe (neue Seite muss laden und sich verbinden).
// - healthyResetMs ohne Befund: wieder bei "neu laden" anfangen.
// - Keine Schleife: höchstens maxHeals Heilungen in healWindowMs, danach nur noch alle backoffMs ein Versuch, bis die
//   Seite healthyResetMs lang gesund war. Gilt auch für Heilungen von außen (allowHeal).
// - Kein Befund, wenn die Ladung gescheitert ist (Server weg, HTTP-Fehler) oder der Server nicht läuft und die Seite
//   deshalb nicht lädt: Das erneute Laden mit wachsendem Abstand (LoadRetry) bzw. setServer beim Serverstart kümmert
//   sich darum. Neuladen oder ein neues Fenster hilft da nicht.

/** Was die Seite über sich meldet (in der Seite gerechnet, Alter in ms). */
export interface OverlayBeat {
  /** Alter des letzten Takts der Seite (läuft alle 500 ms). */
  tickAge: number;
  /** WebSocket zum Server offen. */
  wsOpen: boolean;
  /** Seit wann der WebSocket im jetzigen Zustand ist (offen bzw. zu). */
  wsAge: number;
  /** document.visibilityState === 'hidden' (mit backgroundThrottling: false sollte das nie sein). */
  hidden: boolean;
  /** Server hat den Zugangsschlüssel abgelehnt (401/403). */
  authFailed: boolean;
}

export type OverlayProbe =
  | { kind: 'beat'; beat: OverlayBeat }
  /** Seite geladen, aber kein Herzschlag (Skript nicht gelaufen, Fehlerseite). */
  | { kind: 'missing' }
  /** Seite antwortet nicht in der Zeit (Darstellungsprozess hängt). */
  | { kind: 'timeout' }
  /** Seite lädt gerade. */
  | { kind: 'loading' }
  /**
   * Letzte Ladung gescheitert (Server nicht erreichbar, Fehlerseite von Chromium) oder Server antwortet mit
   * HTTP-Fehler (z. B. 404, Mining-Modul aus). Das erneute Laden (LoadRetry in overlay.ts) kümmert sich darum, Neuladen
   * oder ein neues Fenster würde daran nichts ändern.
   */
  | { kind: 'failed' };

export interface WatchdogContext {
  now: number;
  /** Server läuft (ohne Server ist eine fehlende Verbindung erwartet, kein Befund). */
  serverUp: boolean;
  /** Seit wann die jetzige Seite lädt bzw. geladen wurde. */
  loadedAt: number;
}

export type WatchdogDecision =
  | { action: 'none'; log?: string }
  | { action: 'reload' | 'rebuild'; reason: string };

export interface WatchdogOptions {
  graceMs: number;
  settleMs: number;
  healthyResetMs: number;
  tickStaleMs: number;
  wsDownMs: number;
  loadStuckMs: number;
  missingMs: number;
  maxHeals: number;
  healWindowMs: number;
  backoffMs: number;
}

export const WATCHDOG_DEFAULTS: WatchdogOptions = {
  graceMs: 10_000,
  settleMs: 20_000,
  healthyResetMs: 60_000,
  tickStaleMs: 10_000,
  wsDownMs: 20_000,
  loadStuckMs: 30_000,
  missingMs: 15_000,
  maxHeals: 5,
  healWindowMs: 10 * 60_000,
  backoffMs: 5 * 60_000,
};

const sec = (ms: number) => `${Math.round(ms / 1000)} s`;

/** Befund aus einer Messung, null = in Ordnung (oder noch zu früh, um etwas zu sagen). */
export function overlayProblem(probe: OverlayProbe, ctx: WatchdogContext, o: WatchdogOptions = WATCHDOG_DEFAULTS): string | null {
  const sinceLoad = ctx.now - ctx.loadedAt;
  switch (probe.kind) {
    case 'failed':
      return null;
    case 'loading':
      // Ohne Server kann die Seite nicht laden; das erneute Laden nach dem Start des Servers macht setServer
      return ctx.serverUp && sinceLoad > o.loadStuckMs ? `Seite lädt seit ${sec(sinceLoad)}` : null;
    case 'timeout':
      return 'Seite antwortet nicht';
    case 'missing':
      return ctx.serverUp && sinceLoad > o.missingMs ? 'Overlay-Skript läuft nicht (kein Herzschlag)' : null;
    case 'beat': {
      const b = probe.beat;
      if (!(b.tickAge <= o.tickStaleMs)) return `Seite steht (letzter Takt vor ${sec(b.tickAge)})`;
      if (b.hidden) return 'Seite gilt als verdeckt (zeichnet nicht)';
      if (b.authFailed) return 'Zugangsschlüssel abgelehnt';
      if (ctx.serverUp && !b.wsOpen && b.wsAge > o.wsDownMs) return `keine Verbindung zum Server seit ${sec(b.wsAge)}`;
      return null;
    }
  }
}

export class OverlayWatchdog {
  private readonly o: WatchdogOptions;
  private problemSince: number | null = null;
  private healthySince: number | null = null;
  /** 0 = nächste Heilung lädt neu, 1 = baut neu auf. */
  private step = 0;
  private quietUntil = 0;
  private heals: number[] = [];
  private backingOff = false;
  private backoffUntil = 0;

  constructor(opts: Partial<WatchdogOptions> = {}) {
    this.o = { ...WATCHDOG_DEFAULTS, ...opts };
  }

  /** Heilung von außen (Absturz, Grafikprozess, Bildschirm): zählt für die Schleifen-Grenze, danach Ruhe. */
  noteHeal(now: number) {
    this.heals.push(now);
    this.quietUntil = now + this.o.settleMs;
    this.problemSince = null;
    // "gesund seit" beginnt nach der Heilung neu: sonst hebt eine lange gesunde Zeit vor einer Serie von Heilungen
    // von außen (die check() nicht sieht) die Pause sofort wieder auf
    this.healthySince = null;
  }

  /**
   * Darf eine Heilung von außen (Absturz, Grafikprozess, Bildschirm, Fenster geschlossen) jetzt laufen? Gleiche
   * Schleifen-Grenze wie für die eigenen. Ja: zählt sie (noteHeal). Nein: frühester neuer Versuch, beim Eintritt in die
   * Pause einmal eine Logzeile.
   */
  allowHeal(now: number, reason: string): { ok: true } | { ok: false; retryAt: number; log?: string } {
    const g = this.gate(now, reason);
    if (g.ok) this.noteHeal(now);
    return g;
  }

  /** Schleifen-Grenze: höchstens maxHeals in healWindowMs, danach ein Versuch je backoffMs. */
  private gate(now: number, reason: string): { ok: true } | { ok: false; retryAt: number; log?: string } {
    if (this.backingOff) {
      // Zu oft geheilt, ohne dass es hielt: nur noch ein Versuch je backoffMs, bis die Seite wieder gesund ist
      if (now < this.backoffUntil) return { ok: false, retryAt: this.backoffUntil };
      this.backoffUntil = now + this.o.backoffMs;
      return { ok: true };
    }
    this.heals = this.heals.filter((t) => now - t < this.o.healWindowMs);
    if (this.heals.length < this.o.maxHeals) return { ok: true };
    this.backingOff = true;
    this.backoffUntil = now + this.o.backoffMs;
    return {
      ok: false,
      retryAt: this.backoffUntil,
      log: `${this.heals.length} Heilungen in ${sec(this.o.healWindowMs)} ohne Erfolg (zuletzt: ${reason}); weitere Versuche nur noch alle ${sec(this.o.backoffMs)}`,
    };
  }

  check(probe: OverlayProbe, ctx: WatchdogContext): WatchdogDecision {
    const { now } = ctx;
    const problem = overlayProblem(probe, ctx, this.o);
    if (!problem) {
      this.problemSince = null;
      this.healthySince ??= now;
      if (now - this.healthySince >= this.o.healthyResetMs) {
        this.step = 0;
        this.backingOff = false;
      }
      return { action: 'none' };
    }
    this.healthySince = null;
    if (now < this.quietUntil) return { action: 'none' };
    this.problemSince ??= now;
    if (now - this.problemSince < this.o.graceMs) return { action: 'none' };

    const g = this.gate(now, problem);
    if (!g.ok) return g.log ? { action: 'none', log: g.log } : { action: 'none' };
    const action = this.step === 0 ? 'reload' : 'rebuild';
    this.step = 1;
    this.heals.push(now);
    this.quietUntil = now + this.o.settleMs;
    this.problemSince = null;
    return { action, reason: problem };
  }
}

export interface LoadRetryOptions {
  /** Erster Abstand nach einem Ladefehler, danach doppelt so lang ... */
  baseMs: number;
  /** ... bis höchstens maxMs. */
  maxMs: number;
  /** Abstand bei HTTP-Fehler (Seite gibt es auf dem Server nicht, z. B. Mining-Modul aus): ändert sich selten. */
  httpMs: number;
  /** Die ersten logFirst Fehlschläge einer Serie stehen im Log ... */
  logFirst: number;
  /** ... danach nur noch einer je logEveryMs (mit Zahl der Versuche). */
  logEveryMs: number;
}

export const LOAD_RETRY_DEFAULTS: LoadRetryOptions = { baseMs: 2000, maxMs: 30_000, httpMs: 60_000, logFirst: 5, logEveryMs: 5 * 60_000 };

/**
 * Erneutes Laden der Overlay-Seite nach Fehlschlägen: wachsender Abstand (2, 4, 8, 16, 30, 30 ... s), bei HTTP-Fehlern
 * fest 60 s; das Log bekommt die ersten 5 Fehlschläge einer Serie (HTTP-Fehler: den ersten), danach höchstens einen je
 * 5 Minuten. Eine Serie endet
 * erst mit einer erfolgreichen Ladung (succeeded): Electron meldet nach einem Ladefehler auch "did-finish-load" (für
 * seine Fehlerseite), das darf den Abstand nicht zurücksetzen.
 */
export class LoadRetry {
  private readonly o: LoadRetryOptions;
  private failures = 0;
  private lastLog = 0;
  private lastWhat = '';

  constructor(opts: Partial<LoadRetryOptions> = {}) {
    this.o = { ...LOAD_RETRY_DEFAULTS, ...opts };
  }

  /** Fehlschläge in Folge (0 = letzte Ladung hat geklappt). */
  get count() {
    return this.failures;
  }

  /** Ladung gescheitert: Abstand bis zum nächsten Versuch und Logtext (null = diesmal nicht ins Log). */
  failed(now: number, what: string, http = false): { delay: number; log: string | null } {
    const delay = http ? this.o.httpMs : Math.min(this.o.maxMs, this.o.baseMs * 2 ** Math.min(this.failures, 30));
    this.failures++;
    const changed = what !== this.lastWhat;
    this.lastWhat = what;
    // HTTP-Fehler ist meist ein Zustand (Modul aus), kein Aussetzer: nur der erste sofort ins Log
    const first = http ? 1 : this.o.logFirst;
    const show = this.failures <= first || changed || now - this.lastLog >= this.o.logEveryMs;
    if (!show) return { delay, log: null };
    this.lastLog = now;
    const n = this.failures > 1 ? `, ${this.failures}. Fehlschlag in Folge` : '';
    const quiet = this.failures >= first ? `; weitere nur noch alle ${sec(this.o.logEveryMs)} im Log` : '';
    return { delay, log: `${what}, neuer Versuch in ${sec(delay)}${n}${quiet}` };
  }

  /** Seite richtig geladen: Serie beendet, nächster Fehlschlag fängt wieder bei baseMs an. */
  succeeded() {
    this.failures = 0;
    this.lastWhat = '';
  }
}

/**
 * Meldungen der Overlay-Seite fürs Log begrenzen: Gleiche Meldungen nur einmal je windowMs (danach mit Zahl der
 * unterdrückten), insgesamt höchstens maxPerWindow verschiedene je windowMs. Sonst füllt z. B. ein Fehler bei jeder
 * Nachricht (3x pro Sekunde) das Log.
 */
export class LogLimiter {
  private seen = new Map<string, { at: number; suppressed: number }>();
  private windowStart = 0;
  private count = 0;
  private dropped = 0;

  constructor(
    private readonly windowMs = 60_000,
    private readonly maxPerWindow = 10,
  ) {}

  /** Text fürs Log oder null (unterdrückt). */
  take(message: string, now: number): string | null {
    if (now - this.windowStart >= this.windowMs) {
      this.windowStart = now;
      this.count = 0;
    }
    const key = message.slice(0, 300);
    const prev = this.seen.get(key);
    if (prev && now - prev.at < this.windowMs) {
      prev.suppressed++;
      return null;
    }
    if (this.count >= this.maxPerWindow) {
      this.dropped++;
      return null;
    }
    this.count++;
    const extra = [prev?.suppressed ? `${prev.suppressed}x wiederholt` : '', this.dropped ? `${this.dropped} andere unterdrückt` : '']
      .filter(Boolean)
      .join(', ');
    this.dropped = 0;
    this.seen.set(key, { at: now, suppressed: 0 });
    if (this.seen.size > 200) this.seen.delete(this.seen.keys().next().value as string);
    const text = message.length > 500 ? message.slice(0, 497) + '...' : message;
    return extra ? `${text} (seit letzter Meldung ${extra})` : text;
  }
}

/**
 * Zugangsschlüssel nie ins Log (stehen in URLs von Fehlermeldungen der Seite, z. B. "WebSocket connection to ...").
 * Den bekannten Schlüssel (roh und URL-kodiert) ersetzen, dazu alles nach "token=" bis zum Ende des Werts.
 */
export function redactToken(text: string, token = ''): string {
  let out = text;
  if (token) for (const t of new Set([encodeURIComponent(token), token])) out = out.split(t).join('***');
  return out.replace(/token=(?!\*\*\*)[^&\s'"#):/]+/g, 'token=***');
}

/**
 * Meldung der Overlay-Seite als eine Logzeile: ohne Schlüssel, Stack in einer Zeile, ohne lange Adressen. Eigene
 * Meldungen ("[overlay] ...") bringen ihren Stack mit; bei fremden (z. B. "Uncaught ...") steht die Quelle dahinter.
 */
export function pageLogText(message: string, sourceId = '', line = 0, token = ''): string {
  let text = message;
  if (!text.startsWith('[overlay]') && sourceId) text += ` (${sourceId.split('/').pop()}:${line})`;
  return redactToken(text, token)
    .replace(/https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/(modules\/mining\/)?/g, '')
    .replace(/\s*\n\s*/g, ' | ');
}

/** Passt das Fenster noch auf den Hauptbildschirm? Kleine Rundungsunterschiede (Skalierung 125 %) zählen nicht. */
export function boundsDiffer(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
  tolerance = 2,
) {
  return (
    Math.abs(a.x - b.x) > tolerance ||
    Math.abs(a.y - b.y) > tolerance ||
    Math.abs(a.width - b.width) > tolerance ||
    Math.abs(a.height - b.height) > tolerance
  );
}
