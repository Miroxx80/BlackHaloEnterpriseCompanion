// Telemetrie-Quelle: Schnittstelle, Backoff und Status-Automat. Reine Logik ohne Timer.
import type { TelemetryStatus } from '../../../core/types.js';

export interface SourceStatus { status: 'searching' | 'connected' | 'error'; reason?: string }
export interface TelemetrySource {
  start(onFrame: (raw: unknown) => void, onStatus: (s: SourceStatus) => void): void;
  stop(): Promise<void>;
}

export { backoffMs } from '../game/backoff.js';

const IDLE_MS = 2000;
export const IDLE_REASON = 'Seit über 2 s keine Daten vom Spiel (Menü, Ladebildschirm oder Spiel beendet?)';

const STALE_MS = 5000;
export const STALE_REASON = 'Spiel sendet seit über 5 s dasselbe Bild (eingefroren?)';

interface StatusInfo { status: TelemetryStatus; reason?: string; lastFrameAt: number | null }
/** Was ein Bild für die Erkennung "eingefroren" ausmacht. inPlay: im Spiel und kein Menü offen. */
export interface FrameMark { sequence?: number; inPlay: boolean }

const RECEIVING: ReadonlySet<TelemetryStatus> = new Set(['connected', 'idle', 'stale']);

export function createStatusTracker() {
  let status: TelemetryStatus = 'searching';
  let reason: string | undefined;
  let lastFrameAt: number | null = null;
  let connectedAt: number | null = null;
  let initial = true;
  // Erkennung "eingefroren": dieselbe Bildnummer seit seenSince (nur im Spiel ohne Menü, sonst null)
  let seenSequence: number | null = null;
  let seenSince = 0;

  function forgetSequence(): void { seenSequence = null; }
  function frozen(now: number): boolean { return seenSequence !== null && now - seenSince >= STALE_MS; }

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
        if (RECEIVING.has(status)) return false;
        connectedAt = now;
        lastFrameAt = null;
        forgetSequence();
        return set('connected', undefined);
      }
      connectedAt = null;
      lastFrameAt = null;
      forgetSequence();
      return set(s.status, s.reason);
    },
    /** Ein Bild kam an. Ohne mark (oder ohne Bildnummer) gibt es keine Erkennung "eingefroren". */
    frame(now: number, mark?: FrameMark): boolean {
      if (!RECEIVING.has(status)) return false;
      lastFrameAt = now;
      if (!mark?.inPlay || mark.sequence === undefined) forgetSequence();
      else if (mark.sequence !== seenSequence) { seenSequence = mark.sequence; seenSince = now; }
      return frozen(now) ? set('stale', STALE_REASON) : set('connected', undefined);
    },
    check(now: number): boolean {
      if (status !== 'connected' && status !== 'stale') return false;
      const ref = lastFrameAt ?? connectedAt;
      if (ref !== null && now - ref > IDLE_MS) {
        forgetSequence();
        return set('idle', IDLE_REASON);
      }
      return status === 'connected' && frozen(now) ? set('stale', STALE_REASON) : false;
    },
    current(): StatusInfo {
      const info: StatusInfo = { status, lastFrameAt };
      if (reason !== undefined) info.reason = reason;
      return info;
    },
  };
}
