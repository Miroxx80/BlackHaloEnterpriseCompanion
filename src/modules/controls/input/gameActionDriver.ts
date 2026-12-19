import type { Logger } from '../../../core/types.js';
import { LoopbackError } from '../game/loopback.js';
import {
  ACTIONS_OFF_REASON, RESOURCE_EXHAUSTED_REASON, RESOURCE_EXHAUSTED_WAIT_MS, UNAUTHENTICATED_REASON, UNIMPLEMENTED_REASON, UNREACHABLE_HINT,
} from '../game/messages.js';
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
  FILTERED: 'Das Spiel blockiert die Aktion gerade (z. B. Menü offen).',
};

const UNREACHABLE = `Spiel nicht erreichbar: ${UNREACHABLE_HINT}`;
/** Leere Liste: Befehle sind im Spiel aus. Öfter nachsehen, damit das Einschalten bald wirkt. */
const EMPTY_REFRESH_MS = 5000;
const GRPC_DEADLINE_EXCEEDED = 4;
const GRPC_RESOURCE_EXHAUSTED = 8;
const GRPC_UNAUTHENTICATED = 16;
const GRPC_UNAVAILABLE = 14;
const GRPC_UNIMPLEMENTED = 12;

export function createGameActionDriver(opts: { log: Logger; transport: ActionTransport; refreshMs?: number; backoff?: (n: number) => number }): InputDriver {
  const { log, transport } = opts;
  const refreshMs = opts.refreshMs ?? 30000;
  const backoff = opts.backoff ?? backoffMs;
  let avail: Record<string, boolean> | null = null;
  const actionsOff = (): boolean => avail !== null && Object.keys(avail).length === 0;
  /** Haltbar laut Spiel (letzte Liste, bleibt bei deren Ausfall gültig). Kein Eintrag: unbekannt. */
  const holdable = new Map<string, boolean>();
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
      holdable.clear();
      for (const a of list) {
        next[a.name] = !isBlockedAction(a.name);
        holdable.set(a.name, a.holdable);
      }
      const wasOff = actionsOff();
      setAvail(next);
      if (actionsOff() && !wasOff) log.warn(ACTIONS_OFF_REASON);
      schedule(actionsOff() ? Math.min(refreshMs, EMPTY_REFRESH_MS) : refreshMs);
    } catch (err) {
      if (stopped) return;
      log.debug(`Aktionsliste nicht abrufbar: ${(err as Error).message}`);
      setAvail(null);
      const code = (err as { code?: unknown } | null)?.code;
      // Falsche Passphrase: lange Pause statt schneller Schleife. Sperre: mindestens 1 s warten.
      if (code === GRPC_UNAUTHENTICATED) schedule(backoff(5));
      else if (code === GRPC_RESOURCE_EXHAUSTED) schedule(Math.max(RESOURCE_EXHAUSTED_WAIT_MS, backoff(failures++)));
      else schedule(backoff(failures++));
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
    if (code === GRPC_UNAUTHENTICATED) return new ActionError(UNAUTHENTICATED_REASON, 409);
    if (code === GRPC_RESOURCE_EXHAUSTED) return new ActionError(RESOURCE_EXHAUSTED_REASON, 429);
    if (typeof code === 'number' && actionsOff()) return new ActionError(ACTIONS_OFF_REASON, 409);
    if (typeof code === 'number') return new ActionError(`Das Spiel hat den Befehl abgelehnt (Code ${code}).`, 409);
    return err;
  }

  async function send(action: string, holdMs?: number): Promise<{ status: string }> {
    try {
      return await transport.trigger(action, holdMs);
    } catch (err) {
      throw toActionError(err);
    }
  }

  /**
   * Haltezeit nur bei haltbaren Aktionen senden, sonst antippen. Weiß das Tool es noch nicht, versucht es das Halten;
   * lehnt das Spiel genau das ab (HOLD_NOT_ALLOWED, also nichts ausgelöst), einmal ohne. Nach jedem anderen Ausgang
   * (auch Zeitüberschreitung) nie ein zweiter Versuch: Die Aktion könnte schon gelaufen sein.
   */
  async function trigger(action: string, holdMs: number): Promise<{ status: string }> {
    const known = holdable.get(action);
    if (known === false) return send(action);
    const res = await send(action, holdMs);
    if (res.status === 'OK') holdable.set(action, true);
    if (res.status !== 'HOLD_NOT_ALLOWED') return res;
    holdable.set(action, false);
    return known === undefined ? send(action) : res;
  }

  return {
    name: 'game-action',
    async press(_combo, holdMs, action, onDown) {
      if (!action) throw new ActionError('Für diesen Knopf ist keine Spiel-Aktion hinterlegt (im Bearbeitungsmodus eintragen).', 409);
      if (isBlockedAction(action)) throw new ActionError(`Aktion „${action}“ ist gesperrt.`, 409);
      // Beginn nur melden, wenn sicher gehalten wird. Genauer geht es nicht: Das Spiel meldet den Beginn nicht
      if (holdMs && holdable.get(action) === true) {
        try {
          onDown?.();
        } catch (err) {
          log.error('Meldung über den Beginn des Haltens fehlgeschlagen:', err); // nur Anzeige, der Befehl geht trotzdem raus
        }
      }
      const res = holdMs ? await trigger(action, holdMs) : await send(action);
      if (res.status === 'OK') return;
      if (actionsOff()) throw new ActionError(ACTIONS_OFF_REASON, 409);
      if (res.status === 'UNKNOWN_ACTION') void refresh();
      if (Object.prototype.hasOwnProperty.call(TRIGGER_MESSAGES, res.status)) {
        const known = res.status as keyof typeof TRIGGER_MESSAGES;
        throw new ActionError(TRIGGER_MESSAGES[known].replace('${action}', action), known === 'RATE_LIMITED' ? 429 : 409);
      }
      throw new ActionError(`Unbekannte Antwort vom Spiel (${res.status}).`, 409);
    },
    // Leere Liste: nichts über einzelne Knöpfe sagen, notice und ein Druck nennen den Grund
    availability: () => (avail && !actionsOff() ? { ...avail } : null),
    notice: () => (actionsOff() ? ACTIONS_OFF_REASON : null),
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
