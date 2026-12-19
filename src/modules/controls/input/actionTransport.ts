import type { GameClient } from '../game/client.js';

const GRPC_UNAUTHENTICATED = 16;
/** Höchstens so viele Passphrasen nacheinander je Aufruf (eigene, eingestellter Ordner, laufendes Spiel). */
const MAX_PASSPHRASES = 3;

export interface ActionTransport {
  list(): Promise<{ name: string; holdable: boolean }[]>;
  /** status ohne Präfix, z. B. 'OK'. */
  trigger(name: string, holdMs?: number): Promise<{ status: string; message?: string }>;
}

const STATUS_PREFIX = 'TRIGGER_GAME_ACTION_STATUS_';
const STATUS_BY_NUMBER: Record<number, string> = {
  0: 'UNSPECIFIED', 1: 'OK', 2: 'UNKNOWN_ACTION', 3: 'MAP_INACTIVE', 4: 'RATE_LIMITED', 5: 'FAILED', 6: 'HOLD_NOT_ALLOWED', 7: 'FILTERED',
};

/** proto3 lässt 0 weg: fehlendes status = UNSPECIFIED. */
function normalizeStatus(raw: unknown): string {
  if (typeof raw === 'number') return STATUS_BY_NUMBER[raw] ?? `UNBEKANNT_${raw}`;
  if (typeof raw !== 'string' || raw === '') return 'UNSPECIFIED';
  return raw.startsWith(STATUS_PREFIX) ? raw.slice(STATUS_PREFIX.length) : raw;
}

/** Nutzt den gemeinsamen GameClient (samt Passphrase-Metadaten); der Aufrufer schließt den Client, nicht der Transport. */
export function createGrpcActionTransport(client: GameClient, deadlineMs = 2000): ActionTransport {
  async function call<T>(method: string, request: object): Promise<T> {
    const c = await client.get();
    for (let i = 1; ; i++) {
      const md = await client.metadata();
      try {
        return await new Promise<T>((resolve, reject) => {
          c[method](request, md, { deadline: Date.now() + deadlineMs }, (err: Error | null, res: T) => (err ? reject(err) : resolve(res)));
        });
      } catch (err) {
        // UNAUTHENTICATED heißt: nichts ausgeführt. Nur deshalb ist ein zweiter Versuch (andere Passphrase) auch bei Befehlen sicher
        if ((err as { code?: unknown }).code !== GRPC_UNAUTHENTICATED || !(await client.rejected(md)) || i >= MAX_PASSPHRASES) throw err;
      }
    }
  }
  return {
    async list() {
      const res = await call<{ actions?: { action_name?: string; holdable?: boolean }[] }>('ListTriggerableActions', {});
      return (res.actions ?? []).filter((a) => typeof a.action_name === 'string').map((a) => ({ name: a.action_name!, holdable: a.holdable === true }));
    },
    async trigger(name, holdMs) {
      const req: { action_name: string; hold_ms?: number } = { action_name: name };
      if (holdMs !== undefined) req.hold_ms = holdMs;
      const res = await call<{ status?: unknown; message?: string }>('TriggerGameAction', req);
      return { status: normalizeStatus(res.status), message: res.message || undefined };
    },
  };
}
