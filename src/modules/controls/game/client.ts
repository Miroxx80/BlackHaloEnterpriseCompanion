// gRPC-Client zum Spiel: Loopback- und Schema-Prüfung, erst nach Erfolg gecacht. Die Passphrase geht als Metadaten mit.
import * as grpc from '@grpc/grpc-js';
import type { Logger } from '../../../core/types.js';
import { resolveLoopback } from './loopback.js';
import { BUNDLED_PROTO_DIR, loadGameService, resolveProtoDir } from './schema.js';

export interface GameClient {
  get(): Promise<grpc.Client & Record<string, any>>;
  /** Metadaten für jeden Aufruf: "authorization: Bearer <passphrase>", ohne Passphrase leer. */
  metadata(): Promise<grpc.Metadata>;
  /**
   * Das Spiel hat einen Aufruf mit diesen Metadaten als UNAUTHENTICATED abgelehnt. true: Es gibt noch eine andere
   * Passphrase, metadata() liefert ab jetzt die. false: alle abgelehnt, erst nach einer langen Pause wieder versuchen.
   */
  rejected(md: grpc.Metadata): Promise<boolean>;
  target(): string;
  close(): void;
}

type Passphrases = string | readonly string[] | undefined;
/**
 * Fester Wert oder Getter; bei mehreren Passphrasen die bevorzugte zuerst. Der Getter wird vor jedem Aufruf gefragt (neue
 * Passphrase ohne Neustart), nach einer Ablehnung mit fresh = true.
 */
export type PassphraseSource = Passphrases | ((fresh?: boolean) => Passphrases | Promise<Passphrases>);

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

/** Sind alle Passphrasen abgelehnt, frühestens nach dieser Zeit wieder von vorn beginnen (kürzer als die Pause von 30 s). */
const RETRY_ALL_MS = 10_000;

/** Bereinigte Passphrasen. Ein Fehler im Getter zählt als "keine Passphrase": Das Spiel antwortet dann UNAUTHENTICATED. */
async function readPassphrases(source: PassphraseSource, fresh: boolean): Promise<string[]> {
  let raw: unknown;
  try {
    raw = typeof source === 'function' ? await source(fresh) : source;
  } catch {
    return [];
  }
  return (Array.isArray(raw) ? raw : [raw])
    .filter((p): p is string => typeof p === 'string')
    .map((p) => p.trim())
    .filter((p) => PASSPHRASE_RE.test(p));
}

export function createGameClient(opts: { protoDir: string; host: string; port: number; passphrase?: PassphraseSource; log?: Logger }): GameClient {
  let cached: Svc | null = null;
  let inflight: Promise<Svc> | null = null;
  let closed = false;
  let schemaLogged = false;
  /** Vom Spiel abgelehnte Passphrasen, gemeinsam für Telemetrie und Befehle: Was ein Weg lernt, nutzt auch der andere. */
  const refused = new Set<string>();
  let allRefusedAt: number | null = null;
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
      const list = await readPassphrases(opts.passphrase, false);
      let p = list.find((v) => !refused.has(v));
      if (p === undefined && allRefusedAt !== null && Date.now() - allRefusedAt >= RETRY_ALL_MS) {
        refused.clear();
        allRefusedAt = null;
      }
      p ??= list[0];
      if (p !== undefined) md.set('authorization', `Bearer ${p}`);
      return md;
    },
    async rejected(md) {
      const sent = md.get('authorization')[0];
      if (sent !== undefined) refused.add(String(sent).slice('Bearer '.length));
      const list = await readPassphrases(opts.passphrase, true);
      if (list.some((v) => !refused.has(v))) {
        allRefusedAt = null;
        return true;
      }
      allRefusedAt ??= Date.now();
      return false;
    },
    target() { return `${opts.host}:${opts.port}`; },
    close() {
      closed = true;
      inflight = null;
      if (cached) { cached.close(); cached = null; }
    },
  };
}
