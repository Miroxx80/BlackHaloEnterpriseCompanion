// Telemetrie-Quelle: Schnittstelle, Backoff und Status-Automat. Reine Logik ohne Timer.
import type { TelemetryStatus } from '../../../core/types.js';

export interface SourceStatus { status: 'searching' | 'connected' | 'error'; reason?: string }
export interface TelemetrySource {
  readonly kind: 'grpc' | 'mock';
  start(onFrame: (raw: unknown) => void, onStatus: (s: SourceStatus) => void): void;
  stop(): Promise<void>;
}

/** Wartezeit vor dem n-ten Wiederverbindungsversuch (0-basiert): 1, 2, 4, 8, 16, dann 30 s. */
export function backoffMs(attempt: number): number {
  const a = Number.isFinite(attempt) ? Math.max(0, Math.floor(attempt)) : 0;
  return a >= 5 ? 30000 : 1000 * 2 ** a;
}

export const IDLE_MS = 2000;
export const IDLE_REASON = 'Seit über 2 s keine Daten vom Spiel (Menü, Ladebildschirm oder Spiel beendet?)';

export interface StatusInfo { status: TelemetryStatus; reason?: string; lastFrameAt: number | null }

export function createStatusTracker(opts: { idleMs?: number } = {}) {
  const idleMs = opts.idleMs ?? IDLE_MS;
  let status: TelemetryStatus = 'searching';
  let reason: string | undefined;
  let lastFrameAt: number | null = null;
  let connectedAt: number | null = null;
  let initial = true;

  function set(next: TelemetryStatus, nextReason: string | undefined): boolean {
    const changed = initial || next !== status || nextReason !== reason;
    initial = false;
    status = next;
    reason = nextReason;
    return changed;
  }

  return {
    source(s: SourceStatus, now: number): boolean {
      if (s.status === 'connected') {
        if (status === 'connected' || status === 'idle') return false;
        connectedAt = now;
        lastFrameAt = null;
        return set('connected', undefined);
      }
      connectedAt = null;
      lastFrameAt = null;
      return set(s.status, s.reason);
    },
    frame(now: number): boolean {
      if (status !== 'connected' && status !== 'idle') return false;
      lastFrameAt = now;
      return set('connected', undefined);
    },
    check(now: number): boolean {
      if (status !== 'connected') return false;
      const ref = lastFrameAt ?? connectedAt;
      if (ref === null || now - ref <= idleMs) return false;
      return set('idle', IDLE_REASON);
    },
    current(): StatusInfo {
      const info: StatusInfo = { status, lastFrameAt };
      if (reason !== undefined) info.reason = reason;
      return info;
    },
  };
}
