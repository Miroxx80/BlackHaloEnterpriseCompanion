// gRPC-Client zum Spiel: Loopback- und Schema-Prüfung, erst nach Erfolg gecacht.
import * as grpc from '@grpc/grpc-js';
import { resolveLoopback } from './loopback.js';
import { loadGameService } from './schema.js';

export interface GameClient {
  get(): Promise<grpc.Client & Record<string, any>>;
  target(): string;
  close(): void;
}

type Svc = grpc.Client & Record<string, any>;

/** grpc-js würde sonst bis 120 s zwischen Verbindungsversuchen warten: Spielstart bliebe lange unbemerkt. */
export const CHANNEL_OPTIONS = { 'grpc.initial_reconnect_backoff_ms': 1000, 'grpc.max_reconnect_backoff_ms': 5000 };

export function createGameClient(opts: { protoDir: string; host: string; port: number }): GameClient {
  let cached: Svc | null = null;
  let inflight: Promise<Svc> | null = null;
  let closed = false;
  return {
    get() {
      if (cached) return Promise.resolve(cached);
      inflight ??= (async () => {
        const addr = await resolveLoopback(opts.host);
        const Service = loadGameService(opts.protoDir);
        const c = new Service(`${addr}:${opts.port}`, grpc.credentials.createInsecure(), CHANNEL_OPTIONS) as Svc;
        if (closed) { c.close(); throw new Error('Client geschlossen'); }
        cached = c;
        return c;
      })().catch((e) => { inflight = null; throw e; });
      return inflight;
    },
    target() { return `${opts.host}:${opts.port}`; },
    close() {
      closed = true;
      inflight = null;
      if (cached) { cached.close(); cached = null; }
    },
  };
}
