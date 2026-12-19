// gRPC-Telemetriequelle: Stream vom Spiel, Status und Wiederverbindung mit Backoff. Wirft nie nach außen.
import * as grpc from '@grpc/grpc-js';
import type { Logger } from '../../../core/types.js';
import type { GameClient } from '../game/client.js';
import { LoopbackError } from '../game/loopback.js';
import {
  NO_PASSPHRASE_HINT, RESOURCE_EXHAUSTED_REASON, RESOURCE_EXHAUSTED_WAIT_MS, UNAUTHENTICATED_REASON, UNIMPLEMENTED_REASON,
} from '../game/messages.js';
import { SchemaError } from '../game/schema.js';
import { backoffMs, type SourceStatus, type TelemetrySource } from './source.js';

export function createGrpcSource(opts: { client: GameClient; log: Logger; backoff?: (attempt: number) => number }): TelemetrySource {
  const { client, log } = opts;
  const backoff = opts.backoff ?? backoffMs;
  let running = false;
  let attempt = 0;
  let timer: NodeJS.Timeout | null = null;
  let call: grpc.ClientReadableStream<unknown> | null = null;
  let last: SourceStatus | null = null;
  let onFrame: (raw: unknown) => void = () => {};
  let onStatus: (s: SourceStatus) => void = () => {};

  function emit(s: SourceStatus): void {
    if (last && last.status === s.status && last.reason === s.reason) return;
    last = s;
    if (s.status === 'error') log.warn(`Telemetrie: ${s.reason ?? 'Fehler'}`);
    else log.info(`Telemetrie: ${s.status}${s.reason ? ` (${s.reason})` : ''}`);
    onStatus(s);
  }

  function schedule(ms: number): void {
    if (!running) return;
    timer = setTimeout(() => { timer = null; void connect(); }, ms);
  }

  function retryAfterFailure(err: unknown): void {
    if (!running) return;
    if (err instanceof LoopbackError) { emit({ status: 'error', reason: err.message }); return; }
    if (err instanceof SchemaError) { emit({ status: 'error', reason: err.message }); schedule(backoff(5)); return; }
    const code = (err as { code?: number } | null)?.code;
    // Falsche Passphrase ändert sich nicht von selbst: lange Pause statt schneller Schleife (sonst sperrt das Spiel)
    if (code === grpc.status.UNAUTHENTICATED) { emit({ status: 'error', reason: UNAUTHENTICATED_REASON }); schedule(backoff(5)); return; }
    if (code === grpc.status.RESOURCE_EXHAUSTED) {
      emit({ status: 'error', reason: RESOURCE_EXHAUSTED_REASON });
      schedule(Math.max(RESOURCE_EXHAUSTED_WAIT_MS, backoff(attempt++)));
      return;
    }
    if (code === grpc.status.UNIMPLEMENTED) emit({ status: 'error', reason: UNIMPLEMENTED_REASON });
    else emit({ status: 'searching', reason: `Keine Verbindung zu ${client.target()}. Läuft Star Citizen (PTU) und ist die Telemetrie in der user.cfg eingeschaltet? ${NO_PASSPHRASE_HINT}` });
    schedule(backoff(attempt++));
  }

  async function connect(): Promise<void> {
    if (!running) return;
    let c;
    let md: grpc.Metadata;
    try {
      c = await client.get();
      md = await client.metadata();
    } catch (e) {
      retryAfterFailure(e);
      return;
    }
    if (!running) return;
    let stream: grpc.ClientReadableStream<unknown>;
    try {
      stream = c.TelemetryStream({}, md);
    } catch (e) {
      retryAfterFailure(e);
      return;
    }
    call = stream;
    let ended = false;
    const finish = (err: unknown): void => {
      if (ended || call !== stream) return;
      ended = true;
      call = null;
      retryAfterFailure(err);
    };
    stream.on('data', (raw: unknown) => {
      if (!running || call !== stream) return;
      if (last?.status !== 'connected') { attempt = 0; emit({ status: 'connected' }); }
      onFrame(raw);
    });
    stream.on('error', (e: unknown) => finish(e));
    stream.on('end', () => finish(null));
  }

  return {
    start(frame, status) {
      if (running) return;
      running = true;
      attempt = 0;
      last = null;
      onFrame = frame;
      onStatus = status;
      emit({ status: 'searching', reason: `Verbinde mit ${client.target()} …` });
      void connect();
    },
    async stop() {
      running = false;
      if (timer) { clearTimeout(timer); timer = null; }
      const c = call;
      call = null;
      if (c) { c.on('error', () => {}); c.cancel(); }
    },
  };
}
