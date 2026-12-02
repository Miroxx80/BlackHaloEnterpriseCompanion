// Lokaler gRPC-Testserver mit der Test-Proto (nur Loopback, Port 0 = frei wählen).
import { cpSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';

const here = dirname(fileURLToPath(import.meta.url));
export const FIXTURE_PROTO = join(here, '..', 'fixtures', 'telemetry', 'proto');

export async function startFakeGame({
  port = 0,
  frame = (i) => ({ vehicle: { state: { class_name: 'AEGS_Gladius', flight: { instruments: { speed: i } } } } }),
  intervalMs = 20,
  delayMs = 0,
  actions = [],
  trigger = () => ({ status: 'TRIGGER_GAME_ACTION_STATUS_OK' }),
  implement = ['TelemetryStream', 'TriggerGameAction', 'ListTriggerableActions'],
} = {}) {
  const def = protoLoader.loadSync('sc/game/telemetry/v1/bh_api.proto', {
    keepCase: true, enums: String, longs: Number, defaults: false, oneofs: false, includeDirs: [FIXTURE_PROTO],
  });
  const pkg = grpc.loadPackageDefinition(def);
  const Service = pkg.sc.game.telemetry.v1.GameTelemetryService;
  const triggers = [];
  const timers = new Set();
  const impl = {};
  if (implement.includes('TelemetryStream')) {
    impl.TelemetryStream = (call) => {
      let i = 0;
      const timer = setInterval(() => call.write(frame(i++)), intervalMs);
      timers.add(timer);
      const done = () => { clearInterval(timer); timers.delete(timer); };
      call.on('cancelled', done);
      call.on('close', done);
      call.on('error', done);
    };
  }
  if (implement.includes('TriggerGameAction')) {
    impl.TriggerGameAction = (call, cb) => {
      triggers.push(call.request);
      if (delayMs > 0) setTimeout(() => cb(null, trigger(call.request)), delayMs);
      else cb(null, trigger(call.request));
    };
  }
  if (implement.includes('ListTriggerableActions')) {
    impl.ListTriggerableActions = (_call, cb) => cb(null, { actions });
  }
  const server = new grpc.Server();
  server.addService(Service.service, impl);
  const boundPort = await new Promise((resolve, reject) => {
    server.bindAsync(`127.0.0.1:${port}`, grpc.ServerCredentials.createInsecure(), (err, p) => (err ? reject(err) : resolve(p)));
  });
  return {
    port: boundPort,
    triggers,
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
  cpSync(FIXTURE_PROTO, dest, { recursive: true });
}
