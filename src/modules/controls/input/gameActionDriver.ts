import type { Logger } from '../../../core/types.js';
import { LoopbackError } from '../game/loopback.js';
import { UNIMPLEMENTED_REASON } from '../game/messages.js';
import { SchemaError } from '../game/schema.js';
import { backoffMs } from '../game/backoff.js';
import type { ActionTransport } from './actionTransport.js';
import type { InputDriver } from './driver.js';
import { isBlockedAction } from './blocklist.js';

export class ActionError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

const TRIGGER_MESSAGES: Record<'UNKNOWN_ACTION' | 'MAP_INACTIVE' | 'RATE_LIMITED' | 'FAILED' | 'HOLD_NOT_ALLOWED' | 'FILTERED', string> = {
  UNKNOWN_ACTION: 'Das Spiel kennt die Aktion „${action}“ nicht (Spielversion geändert?).',
  MAP_INACTIVE: 'Gerade nicht möglich: Die Steuerung dafür ist im Spiel nicht aktiv (z. B. nicht im Pilotensitz).',
  RATE_LIMITED: 'Zu schnell hintereinander: Das Spiel hat den Befehl verworfen. Kurz warten.',
  FAILED: 'Das Spiel konnte die Aktion nicht ausführen.',
  HOLD_NOT_ALLOWED: 'Diese Aktion kann man nicht halten: am Knopf „Auslösen“ auf „Tippen“ stellen.',
  FILTERED: 'Das Spiel lässt diese Aktion von außen nicht zu.',
};

const UNREACHABLE = 'Spiel nicht erreichbar: Läuft Star Citizen (PTU) mit eingeschalteter Telemetrie?';
const GRPC_DEADLINE_EXCEEDED = 4;
const GRPC_UNAVAILABLE = 14;
const GRPC_UNIMPLEMENTED = 12;

export function createGameActionDriver(opts: { log: Logger; transport: ActionTransport; refreshMs?: number; backoff?: (n: number) => number }): InputDriver {
  const { log, transport } = opts;
  const refreshMs = opts.refreshMs ?? 30000;
  const backoff = opts.backoff ?? backoffMs;
  let avail: Record<string, boolean> | null = null;
  const listeners = new Set<() => void>();
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  let failures = 0;
  let refreshing = false;

  function setAvail(next: Record<string, boolean> | null): void {
    if (JSON.stringify(next) === JSON.stringify(avail)) return;
    avail = next;
    for (const fn of listeners) {
      try { fn(); } catch (err) { log.error('Verfügbarkeits-Listener fehlgeschlagen:', err); }
    }
  }

  function schedule(ms: number): void {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(() => { void refresh(); }, ms);
    timer.unref?.();
  }

  async function refresh(): Promise<void> {
    if (stopped || refreshing) return;
    refreshing = true;
    clearTimeout(timer);
    try {
      const list = await transport.list();
      if (stopped) return;
      failures = 0;
      const next: Record<string, boolean> = {};
      for (const a of list) next[a.name] = !isBlockedAction(a.name);
      setAvail(next);
      schedule(refreshMs);
    } catch (err) {
      if (stopped) return;
      log.debug(`Aktionsliste nicht abrufbar: ${(err as Error).message}`);
      setAvail(null);
      schedule(backoff(failures++));
    } finally {
      refreshing = false;
    }
  }
  void refresh();

  function toActionError(err: unknown): unknown {
    if (err instanceof ActionError) return err;
    if (err instanceof SchemaError || err instanceof LoopbackError) return new ActionError(err.message, 409);
    const code = (err as { code?: unknown } | null)?.code;
    if (code === GRPC_UNAVAILABLE || code === GRPC_DEADLINE_EXCEEDED) return new ActionError(UNREACHABLE, 409);
    if (code === GRPC_UNIMPLEMENTED) return new ActionError(UNIMPLEMENTED_REASON, 409);
    if (typeof code === 'number') return new ActionError(`Das Spiel hat den Befehl abgelehnt (Code ${code}).`, 409);
    return err;
  }

  return {
    name: 'game-action',
    async press(_combo, holdMs, action, onDown) {
      if (!action) throw new ActionError('Für diesen Knopf ist keine Spiel-Aktion hinterlegt (im Bearbeitungsmodus eintragen).', 409);
      if (isBlockedAction(action)) throw new ActionError(`Aktion „${action}“ ist gesperrt.`, 409);
      try {
        onDown?.(); // genauer geht es nicht: Das Spiel meldet den Beginn nicht
      } catch (err) {
        log.error('Meldung über den Beginn des Haltens fehlgeschlagen:', err); // nur Anzeige, der Befehl geht trotzdem raus
      }
      let res;
      try {
        res = await transport.trigger(action, holdMs);
      } catch (err) {
        throw toActionError(err);
      }
      if (res.status === 'OK') return;
      if (res.status === 'UNKNOWN_ACTION') void refresh();
      if (Object.prototype.hasOwnProperty.call(TRIGGER_MESSAGES, res.status)) {
        const known = res.status as keyof typeof TRIGGER_MESSAGES;
        throw new ActionError(TRIGGER_MESSAGES[known].replace('${action}', action), known === 'RATE_LIMITED' ? 429 : 409);
      }
      throw new ActionError(`Unbekannte Antwort vom Spiel (${res.status}).`, 409);
    },
    availability: () => (avail ? { ...avail } : null),
    onAvailability(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    async stop() {
      stopped = true;
      clearTimeout(timer);
      listeners.clear();
    },
  };
}
