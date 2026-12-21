// gRPC-Telemetriequelle: Stream vom Spiel, Status und Wiederverbindung mit Backoff. Wirft nie nach außen.
import * as grpc from '@grpc/grpc-js';
import type { Logger } from '../../../core/types.js';
import type { GameClient } from '../game/client.js';
import { LoopbackError } from '../game/loopback.js';
import {
  RESOURCE_EXHAUSTED_REASON, RESOURCE_EXHAUSTED_WAIT_MS, TELEMETRY_OFF_REASON, UNAUTHENTICATED_REASON, UNIMPLEMENTED_REASON, UNREACHABLE_HINT,
} from '../game/messages.js';
import { SchemaError } from '../game/schema.js';
import { backoffMs, type SourceStatus, type TelemetrySource } from './source.js';

/** Kommt nach dem Öffnen so lange kein Bild, nachfragen, ob das Spiel sonst antwortet. */
const SILENT_MS = 3000;
/** Stummen Stream nur so selten neu öffnen: Das Spiel zählt abgebrochene Streams offenbar weiter mit. */
const REOPEN_MS = 60_000;
/** Pause, bevor nach einer abgelehnten Passphrase die nächste dran ist. */
const NEXT_PASSPHRASE_MS = 500;
const PROBE_DEADLINE_MS = 2000;

export function createGrpcSource(opts: {
  client: GameClient;
  log: Logger;
  backoff?: (attempt: number) => number;
  silentMs?: number;
  reopenMs?: number;
}): TelemetrySource {
  const { client, log } = opts;
  const backoff = opts.backoff ?? backoffMs;
  const silentMs = opts.silentMs ?? SILENT_MS;
  const reopenMs = opts.reopenMs ?? REOPEN_MS;
  let running = false;
  let attempt = 0;
  let timer: NodeJS.Timeout | null = null;
  let watch: NodeJS.Timeout | undefined;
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
    // Alle Passphrasen abgelehnt, das ändert sich nicht von selbst: lange Pause statt schneller Schleife (sonst sperrt das Spiel)
    if (code === grpc.status.UNAUTHENTICATED) { emit({ status: 'error', reason: UNAUTHENTICATED_REASON }); schedule(backoff(5)); return; }
    if (code === grpc.status.RESOURCE_EXHAUSTED) {
      emit({ status: 'error', reason: RESOURCE_EXHAUSTED_REASON });
      schedule(Math.max(RESOURCE_EXHAUSTED_WAIT_MS, backoff(attempt++)));
      return;
    }
    if (code === grpc.status.UNIMPLEMENTED) emit({ status: 'error', reason: UNIMPLEMENTED_REASON });
    else emit({ status: 'searching', reason: `Keine Verbindung zu ${client.target()}. ${UNREACHABLE_HINT}` });
    schedule(backoff(attempt++));
  }

  const searching = (): SourceStatus => ({ status: 'searching', reason: `Verbinde mit ${client.target()} …` });

  /** Stream gescheitert. Hat das Spiel die Passphrase abgelehnt, zuerst eine andere versuchen. */
  async function failed(err: unknown, md: grpc.Metadata): Promise<void> {
    if ((err as { code?: number } | null)?.code === grpc.status.UNAUTHENTICATED && (await client.rejected(md))) {
      if (!running) return;
      emit(searching());
      schedule(NEXT_PASSPHRASE_MS);
      return;
    }
    retryAfterFailure(err);
  }

  /** Antwortet das Spiel außerhalb des Streams? Fragt nur die Aktionsliste ab, löst nichts aus. */
  function probe(c: grpc.Client & Record<string, any>, md: grpc.Metadata): Promise<void> {
    return new Promise((resolve, reject) => {
      c.ListTriggerableActions({}, md, { deadline: Date.now() + PROBE_DEADLINE_MS }, (err: Error | null) => (err ? reject(err) : resolve()));
    });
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
      clearInterval(watch);
      void failed(err, md);
    };
    // Ist die Telemetrie im Spiel aus, nimmt es den Stream an und bleibt stumm, ohne Fehler
    let seen = false;
    let asked = false;
    let lastAt = Date.now();
    clearInterval(watch);
    watch = setInterval(() => {
      if (Date.now() - lastAt >= reopenMs) {
        clearInterval(watch);
        call = null;
        stream.cancel();
        void connect();
        return;
      }
      if (seen || asked) return;
      asked = true;
      probe(c, md).then(
        () => { if (running && call === stream && !seen) emit({ status: 'error', reason: TELEMETRY_OFF_REASON }); },
        (err: unknown) => {
          asked = false; // antwortet gerade nicht: später noch einmal fragen
          if (call !== stream || (err as { code?: number }).code !== grpc.status.UNAUTHENTICATED) return;
          finish(err);
          stream.cancel();
        },
      );
    }, silentMs);
    stream.on('data', (raw: unknown) => {
      if (!running || call !== stream) return;
      seen = true;
      lastAt = Date.now();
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
      emit(searching());
      void connect();
    },
    async stop() {
      running = false;
      if (timer) { clearTimeout(timer); timer = null; }
      clearInterval(watch);
      const c = call;
      call = null;
      if (c) { c.on('error', () => {}); c.cancel(); }
    },
  };
}
