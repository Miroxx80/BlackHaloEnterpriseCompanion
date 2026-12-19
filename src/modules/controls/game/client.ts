// gRPC-Client zum Spiel: Loopback- und Schema-Prüfung, erst nach Erfolg gecacht. Die Passphrase geht als Metadaten mit.
import * as grpc from '@grpc/grpc-js';
import type { Logger } from '../../../core/types.js';
import { resolveLoopback } from './loopback.js';
import { BUNDLED_PROTO_DIR, loadGameService, resolveProtoDir } from './schema.js';

export interface GameClient {
  get(): Promise<grpc.Client & Record<string, any>>;
  /** Metadaten für jeden Aufruf: "authorization: Bearer <passphrase>", ohne Passphrase leer. */
  metadata(): Promise<grpc.Metadata>;
  target(): string;
  close(): void;
}

/** Fester Wert oder Getter. Der Getter wird vor jedem Aufruf neu gelesen (neue Passphrase ohne Neustart). */
export type PassphraseSource = string | undefined | (() => string | undefined | Promise<string | undefined>);

type Svc = grpc.Client & Record<string, any>;

const CHANNEL_OPTIONS = {
  // grpc-js würde sonst bis 120 s zwischen Verbindungsversuchen warten: Spielstart bliebe lange unbemerkt
  'grpc.initial_reconnect_backoff_ms': 1000,
  'grpc.max_reconnect_backoff_ms': 5000,
  // grpc-js leitet sonst auch Loopback über http_proxy um, samt Passphrase
  'grpc.enable_http_proxy': 0,
};

/** Nur druckbares ASCII ist als Metadatenwert erlaubt. grpc-js würde sonst mit dem Wert in der Fehlermeldung werfen. */
const PASSPHRASE_RE = /^[\x20-\x7e]+$/;

/** Bereinigte Passphrase oder undefined. Ein Fehler im Getter zählt als "keine Passphrase": Das Spiel antwortet dann UNAUTHENTICATED. */
async function readPassphrase(source: PassphraseSource): Promise<string | undefined> {
  let raw: unknown;
  try {
    raw = typeof source === 'function' ? await source() : source;
  } catch {
    return undefined;
  }
  if (typeof raw !== 'string') return undefined;
  const p = raw.trim();
  return p !== '' && PASSPHRASE_RE.test(p) ? p : undefined;
}

export function createGameClient(opts: { protoDir: string; host: string; port: number; passphrase?: PassphraseSource; log?: Logger }): GameClient {
  let cached: Svc | null = null;
  let inflight: Promise<Svc> | null = null;
  let closed = false;
  let schemaLogged = false;
  return {
    get() {
      if (cached) return Promise.resolve(cached);
      inflight ??= (async () => {
        const addr = await resolveLoopback(opts.host);
        const protoDir = resolveProtoDir(opts.protoDir);
        if (protoDir !== BUNDLED_PROTO_DIR && !schemaLogged) {
          schemaLogged = true;
          opts.log?.info(`Eigenes Schema aus ${protoDir} statt des mitgelieferten`);
        }
        const Service = loadGameService(protoDir);
        const c = new Service(`${addr}:${opts.port}`, grpc.credentials.createInsecure(), CHANNEL_OPTIONS) as Svc;
        if (closed) { c.close(); throw new Error('Client geschlossen'); }
        cached = c;
        return c;
      })().catch((e) => { inflight = null; throw e; });
      return inflight;
    },
    async metadata() {
      const md = new grpc.Metadata();
      const p = await readPassphrase(opts.passphrase);
      if (p !== undefined) md.set('authorization', `Bearer ${p}`);
      return md;
    },
    target() { return `${opts.host}:${opts.port}`; },
    close() {
      closed = true;
      inflight = null;
      if (cached) { cached.close(); cached = null; }
    },
  };
}
