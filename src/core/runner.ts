import { startApp, type BhApp, type CreateAppOptions } from './app.js';

export interface Runner {
  start(): Promise<BhApp>;
  /** Stoppt die laufende App und startet sie neu. Parallele Aufrufe teilen sich denselben Neustart. Nach stop() passiert nichts mehr (null). */
  restart(): Promise<BhApp | null>;
  stop(): Promise<void>;
  current(): BhApp | null;
}

/** Hält die App und startet sie auf Wunsch im selben Prozess neu (z. B. nach einem Profilwechsel). */
export function createRunner(
  options: CreateAppOptions,
  hooks: { onStarted?(app: BhApp): void; onRestartFailed?(err: unknown): void } = {},
): Runner {
  let app: BhApp | null = null;
  let restarting: Promise<BhApp | null> | null = null;
  let stopped = false;

  const boot = async (): Promise<BhApp> => {
    const next = await startApp({
      ...options,
      requestRestart: () => {
        runner.restart().catch((err) => hooks.onRestartFailed?.(err));
      },
    });
    app = next;
    hooks.onStarted?.(next);
    return next;
  };

  const runner: Runner = {
    start() {
      stopped = false;
      return boot();
    },
    restart() {
      if (stopped) return Promise.resolve(null);
      restarting ??= (async () => {
        try {
          const old = app;
          app = null;
          await old?.stop();
          if (stopped) return null; // stop() kam während des Neustarts
          return await boot();
        } finally {
          restarting = null;
        }
      })();
      return restarting;
    },
    async stop() {
      stopped = true;
      if (restarting) await restarting.catch(() => undefined);
      const old = app;
      app = null;
      await old?.stop();
    },
    current: () => app,
  };
  return runner;
}
