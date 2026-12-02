// gRPC-Client zum Spiel: Loopback- und Schema-Prüfung, erst nach Erfolg gecacht.
import * as grpc from '@grpc/grpc-js';
import { resolveLoopback } from './loopback.js';
import { loadGameService } from './schema.js';

export interface GameClient {
  get(): Promise<grpc.Client & Record<string, any>>;
  target(): string;
  close(): void;
}

export function createGameClient(opts: { protoDir: string; host: string; port: number }): GameClient {
  let cached: (grpc.Client & Record<string, any>) | null = null;
  let closed = false;
  return {
    async get() {
      if (cached) return cached;
      const addr = await resolveLoopback(opts.host);
      const Service = loadGameService(opts.protoDir);
      if (closed) throw new Error('Client geschlossen');
      cached = new Service(`${addr}:${opts.port}`, grpc.credentials.createInsecure()) as grpc.Client & Record<string, any>;
      return cached;
    },
    target() { return `${opts.host}:${opts.port}`; },
    close() {
      closed = true;
      if (cached) { cached.close(); cached = null; }
    },
  };
}
