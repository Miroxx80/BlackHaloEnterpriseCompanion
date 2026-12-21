// Lokaler gRPC-Testserver mit der mitgelieferten offiziellen Proto (nur Loopback, Port 0 = frei wählen).
import { cpSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';

const here = dirname(fileURLToPath(import.meta.url));
/** Offizielle CIG-Proto, wie sie mit dem Tool ausgeliefert wird (src/modules/controls/data/proto). */
export const BUNDLED_PROTO = join(here, '..', '..', 'src', 'modules', 'controls', 'data', 'proto');
/** Früherer Name: Tests, die eine Proto im Datenordner brauchen, nutzen weiter FIXTURE_PROTO. */
export const FIXTURE_PROTO = BUNDLED_PROTO;

const official = JSON.parse(readFileSync(join(here, '..', 'fixtures', 'controls', 'official-actions.json'), 'utf8'));
/** Alle offiziellen Aktionen (CIGs actions.toml) wie aus ListTriggerableActions, für startFakeGame({ actions }). */
export const OFFICIAL_ACTIONS = official.actions.map((name) => ({ action_name: name, category: 'x', holdable: official.holdable.includes(name) }));

/**
 * actions: Antwort auf ListTriggerableActions. hold_ms bei einer nicht haltbaren Aktion (laut actions, sonst laut CIG)
 * ergibt wie im Spiel HOLD_NOT_ALLOWED, ohne dass trigger läuft; triggers enthält jede Anfrage, auch diese.
 * passphrase: erwartete Passphrase. Gesetzt -> jeder Aufruf braucht "authorization: Bearer <passphrase>",
 * sonst UNAUTHENTICATED (wie das Spiel). undefined -> keine Prüfung.
 * silent: wie das Spiel mit ausgeschalteter Telemetrie. Der Stream wird angenommen, es kommen aber weder Bilder noch Fehler.
 * failWith: gRPC-Code, mit dem jeder Aufruf scheitert (z. B. RESOURCE_EXHAUSTED); null -> normal antworten.
 */
export async function startFakeGame({
  port = 0,
  frame = (i) => ({ vehicle: { state: { class_name: 'AEGS_Gladius', flight: { instruments: { speed: i } } } } }),
  intervalMs = 20,
  delayMs = 0,
  actions = [],
  trigger = () => ({ status: 'TRIGGER_GAME_ACTION_STATUS_OK' }),
  implement = ['TelemetryStream', 'TriggerGameAction', 'ListTriggerableActions'],
  passphrase,
  failWith = null,
  silent = false,
} = {}) {
  const def = protoLoader.loadSync('sc/game/telemetry/v1/api.proto', {
    keepCase: true, enums: String, longs: Number, defaults: false, oneofs: false, includeDirs: [BUNDLED_PROTO],
  });
  const pkg = grpc.loadPackageDefinition(def);
  const Service = pkg.sc.game.telemetry.v1.GameTelemetryService;
  const triggers = [];
  /** Je Aufruf: Methode und gesendeter authorization-Wert (oder null). */
  const calls = [];
  const timers = new Set();
  const streams = new Set();
  let expected = passphrase;
  let fail = failWith;
  let quiet = silent;
  let offered = actions;
  const impl = {};

  /** null = erlaubt, sonst Fehlerobjekt für den Aufrufer. */
  function check(method, call) {
    const auth = call.metadata.get('authorization');
    calls.push({ method, authorization: auth.length > 0 ? String(auth[0]) : null });
    if (fail !== null) return { code: fail, details: `test: ${grpc.status[fail]}` };
    if (expected === undefined) return null;
    if (auth.length !== 1 || auth[0] !== `Bearer ${expected}`) return { code: grpc.status.UNAUTHENTICATED, details: 'missing or invalid passphrase' };
    return null;
  }

  if (implement.includes('TelemetryStream')) {
    impl.TelemetryStream = (call) => {
      const denied = check('TelemetryStream', call);
      if (denied) { call.emit('error', denied); return; }
      let i = 0;
      const timer = setInterval(() => { if (!quiet) call.write(frame(i++)); }, intervalMs);
      timers.add(timer);
      streams.add(call);
      const done = () => { clearInterval(timer); timers.delete(timer); streams.delete(call); };
      call.on('cancelled', done);
      call.on('close', done);
      call.on('error', done);
    };
  }
  if (implement.includes('TriggerGameAction')) {
    impl.TriggerGameAction = (call, cb) => {
      const denied = check('TriggerGameAction', call);
      if (denied) { cb(denied); return; }
      const { action_name: name, hold_ms: holdMs } = call.request;
      triggers.push(call.request);
      const known = offered.find((a) => a.action_name === name) ?? OFFICIAL_ACTIONS.find((a) => a.action_name === name);
      const answer = () => (holdMs > 0 && known?.holdable === false ? { status: 'TRIGGER_GAME_ACTION_STATUS_HOLD_NOT_ALLOWED' } : trigger(call.request));
      if (delayMs > 0) setTimeout(() => cb(null, answer()), delayMs);
      else cb(null, answer());
    };
  }
  if (implement.includes('ListTriggerableActions')) {
    impl.ListTriggerableActions = (call, cb) => {
      const denied = check('ListTriggerableActions', call);
      if (denied) { cb(denied); return; }
      cb(null, { actions: offered });
    };
  }
  const server = new grpc.Server();
  server.addService(Service.service, impl);
  const boundPort = await new Promise((resolve, reject) => {
    server.bindAsync(`127.0.0.1:${port}`, grpc.ServerCredentials.createInsecure(), (err, p) => (err ? reject(err) : resolve(p)));
  });
  return {
    port: boundPort,
    triggers,
    calls,
    /** Wie im Spiel "neue Passphrase erzeugen": offene Streams enden mit UNAUTHENTICATED. */
    setPassphrase(next) {
      expected = next;
      for (const call of [...streams]) {
        streams.delete(call);
        call.emit('error', { code: grpc.status.UNAUTHENTICATED, details: 'passphrase changed' });
      }
    },
    setFailWith(code) { fail = code; },
    /** Telemetrie im Spiel aus- oder einschalten; offene Streams bleiben dabei offen. */
    setSilent(on) { quiet = on; },
    setActions(next) { offered = next; },
    /** Zurzeit offene Streams. */
    openStreams: () => streams.size,
    async close() {
      for (const t of timers) clearInterval(t);
      timers.clear();
      server.forceShutdown();
    },
  };
}

export function copyProto(dataRoot) {
  const dest = join(dataRoot, 'controls', 'proto');
  mkdirSync(dest, { recursive: true });
  cpSync(BUNDLED_PROTO, dest, { recursive: true });
}
