// Serverleistung fürs Mining: Server-FPS aus der Telemetrie einstufen und bei schlechtem Server warnen.
// Reine Regeln ohne Timer und ohne Server, testbar (test/server-perf.test.mjs). Nur anzeigen, nie steuern.
import type { TelemetrySnapshot } from '../../core/types.js';

/** good: ab hier gut. bad: darunter schlecht. Dazwischen mäßig. overlay: Warnzeile im Overlay zeigen. */
export interface ServerPerfSettings {
  good: number;
  bad: number;
  overlay: boolean;
}

/**
 * Geschätzt: Für Mining gibt es keine belegten Grenzwerte (gesucht am 2026-12-22, weder CIG noch Community). Deshalb
 * auf der Mining-Seite einstellbar.
 */
export const DEFAULT_SERVER_PERF: Readonly<ServerPerfSettings> = { good: 20, bad: 10, overlay: true };
/** Erlaubter Bereich beider Grenzen. */
export const SERVER_FPS_RANGE: readonly [number, number] = [1, 60];

export type ServerLevel = 'good' | 'fair' | 'bad';
/** Warum es keinen Wert gibt. debug: Das Spiel ist verbunden, sendet aber keine Debug-Werte (Schalter im Spiel aus). */
export type ServerPerfGap = 'controls' | 'connection' | 'notInGame' | 'frozen' | 'debug' | 'server';

export interface ServerPerfState {
  fps: number | null;
  level: ServerLevel | null;
  /** Seit SERVER_WARN_HOLD_MS schlecht. */
  warning: boolean;
  gap: ServerPerfGap | null;
  /** Server-FPS der letzten Minute, eine Messung pro Sekunde, null = Lücke. Neueste zuletzt. */
  history: (number | null)[];
  settings: ServerPerfSettings;
}

/** So lange muss der Server durchgehend schlecht sein, bis gewarnt wird, und durchgehend besser, bis die Warnung endet. */
export const SERVER_WARN_HOLD_MS = 5000;
export const SERVER_HISTORY = 60;

/** Prüft Einstellungen aus Datei oder Anfrage. null = ungültig. */
export function parseServerPerfSettings(raw: unknown): ServerPerfSettings | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { good, bad, overlay } = raw as Record<string, unknown>;
  const inRange = (v: unknown): v is number => typeof v === 'number' && v >= SERVER_FPS_RANGE[0] && v <= SERVER_FPS_RANGE[1];
  if (!inRange(good) || !inRange(bad) || bad >= good || typeof overlay !== 'boolean') return null;
  return { good, bad, overlay };
}

/** Server-FPS aus dem Telemetrie-Stand. Alte Werte (Menü, eingefroren, getrennt) zählen nicht. */
export function readServerFps(snap: TelemetrySnapshot | undefined): { fps: number } | { gap: ServerPerfGap } {
  if (!snap || snap.status === 'off') return { gap: 'controls' };
  if (snap.status === 'searching' || snap.status === 'error') return { gap: 'connection' };
  if (snap.status === 'stale') return { gap: 'frozen' };
  if (snap.status === 'idle' || snap.state['game.state'] !== 'inGame') return { gap: 'notInGame' };
  const fps = snap.state['game.serverFps'];
  if (typeof fps === 'number' && fps > 0) return { fps }; // 0 zählt wie im Deck als „nicht gemeldet“
  // Eigene Bildrate da, Server-FPS nicht: Der Schalter im Spiel ist an, der Server hat nur noch nichts gemeldet
  return { gap: typeof snap.state['game.fps'] === 'number' ? 'server' : 'debug' };
}

export class ServerPerf {
  private fps: number | null = null;
  private gap: ServerPerfGap | null = 'controls';
  private warning = false;
  /** Seit wann der Server anders dasteht, als die Warnung sagt. */
  private turnedAt: number | null = null;
  private history: (number | null)[] = [];

  constructor(private settings: ServerPerfSettings) {}

  /** Eine Messung, einmal pro Sekunde. now: monotone Zeit in ms. */
  sample(snap: TelemetrySnapshot | undefined, now: number): void {
    const read = readServerFps(snap);
    this.fps = 'fps' in read ? read.fps : null;
    this.gap = 'gap' in read ? read.gap : null;
    // Lücken nur zwischen Messungen merken, sonst wüchse der Verlauf auch ohne Spiel
    if (this.fps !== null || this.history.some((v) => v !== null)) this.history.push(this.fps);
    if (this.history.length > SERVER_HISTORY) this.history.shift();
    if (!this.history.some((v) => v !== null)) this.history = [];
    this.judge(now);
  }

  setSettings(settings: ServerPerfSettings, now: number): void {
    this.settings = settings;
    this.judge(now);
  }

  private judge(now: number): void {
    if (this.fps === null) {
      // Ohne Wert keine Warnung: unbekannt ist nicht schlecht
      this.warning = false;
      this.turnedAt = null;
      return;
    }
    if (this.fps < this.settings.bad === this.warning) {
      this.turnedAt = null;
      return;
    }
    this.turnedAt ??= now;
    if (now - this.turnedAt >= SERVER_WARN_HOLD_MS) {
      this.warning = !this.warning;
      this.turnedAt = null;
    }
  }

  state(): ServerPerfState {
    const { fps, settings } = this;
    const level = fps === null ? null : fps < settings.bad ? 'bad' : fps < settings.good ? 'fair' : 'good';
    return { fps, level, warning: this.warning, gap: this.gap, history: [...this.history], settings: { ...settings } };
  }

  /** Warnzeile fürs Overlay, null = nichts zeigen. */
  overlayLine(): string | null {
    return this.warning && this.settings.overlay && this.fps !== null ? `Server langsam: ${Math.round(this.fps)} FPS` : null;
  }
}
