import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findProtoFiles, loadGameService, SchemaError } from '../dist/modules/controls/game/schema.js';
import { resolveLoopback, LoopbackError } from '../dist/modules/controls/game/loopback.js';
import { createGameClient } from '../dist/modules/controls/game/client.js';
import { createGrpcSource } from '../dist/modules/controls/telemetry/grpc.js';
import { startFakeGame, FIXTURE_PROTO } from './helpers/fakeGame.mjs';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'telemetry');
const silentLog = { debug() {}, info() {}, warn() {}, error() {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return; await sleep(10); }
  assert.fail('until: Zeit überschritten');
}

test('Loopback: nur 127.0.0.1, ::1, localhost (auch aufgelöst)', async () => {
  assert.equal(await resolveLoopback('127.0.0.1'), '127.0.0.1');
  assert.equal(await resolveLoopback('::1'), '[::1]');
  assert.equal(await resolveLoopback('localhost', async () => [{ address: '127.0.0.1' }, { address: '::1' }]), '127.0.0.1');
  await assert.rejects(resolveLoopback('localhost', async () => [{ address: '192.168.1.5' }]), LoopbackError);
  await assert.rejects(resolveLoopback('localhost', async () => [{ address: '127.0.0.1' }, { address: '10.0.0.1' }]), LoopbackError);
  for (const h of ['0.0.0.0', '192.168.0.10', 'example.com', '127.0.0.2', '']) await assert.rejects(resolveLoopback(h), /Nur lokale Adressen/);
});

test('Schema: fehlt, ohne Service, verschachtelt mit Import', () => {
  const empty = mkdtempSync(join(tmpdir(), 'bh-proto-'));
  assert.deepEqual(findProtoFiles(empty), []);
  assert.deepEqual(findProtoFiles(join(empty, 'gibtsnicht')), []);
  assert.throws(() => loadGameService(empty), (e) => e instanceof SchemaError && /Keine Schema-Datei gefunden/.test(e.message));
  assert.throws(() => loadGameService(join(FIXTURES, 'noservice')), /Dienst sc\.game\.telemetry\.v1\.GameTelemetryService fehlt/);
  assert.deepEqual(findProtoFiles(FIXTURE_PROTO), ['sc/game/telemetry/v1/bh_api.proto', 'sc/game/telemetry/v1/bh_types.proto']);
  assert.equal(typeof loadGameService(FIXTURE_PROTO), 'function');
});

test('Schema: kaputte Datei -> SchemaError "nicht lesbar"', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bh-proto-'));
  writeFileSync(join(dir, 'kaputt.proto'), 'syntax = "proto3"; message {');
  assert.throws(() => loadGameService(dir), (e) => e instanceof SchemaError && /^Schema-Datei nicht lesbar: /.test(e.message));
});

test('gRPC-Quelle: verbindet, liefert Rohframes in snake_case, Spielende -> searching, stop räumt auf', async () => {
  const game = await startFakeGame();
  const client = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port: game.port });
  const src = createGrpcSource({ client, log: silentLog, backoff: () => 30 });
  const frames = []; const stats = [];
  src.start((f) => frames.push(f), (s) => stats.push(s));
  await until(() => frames.length >= 3);
  assert.equal(frames[0].vehicle.state.class_name, 'AEGS_Gladius');
  assert.equal(frames[0].vehicle.state.lights_enabled, undefined);
  assert.deepEqual(stats.map((s) => s.status).slice(0, 2), ['searching', 'connected']);
  await game.close();
  await until(() => stats.at(-1).status === 'searching');
  assert.match(stats.at(-1).reason, /Keine Verbindung zu 127\.0\.0\.1:\d+/);
  await src.stop(); client.close();
});

test('gRPC-Quelle: Spiel startet später -> verbindet von selbst', async () => {
  const probe = await startFakeGame(); const port = probe.port; await probe.close();
  const client = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port });
  const src = createGrpcSource({ client, log: silentLog, backoff: () => 30 });
  const stats = []; src.start(() => {}, (s) => stats.push(s.status));
  await until(() => stats.includes('searching'));
  const game = await startFakeGame({ port });
  await until(() => stats.at(-1) === 'connected');
  await src.stop(); client.close(); await game.close();
});

test('gRPC-Quelle: Dienst nicht aktiv (UNIMPLEMENTED) -> error mit user.cfg-Hinweis', async () => {
  const game = await startFakeGame({ implement: ['ListTriggerableActions'] });
  const client = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port: game.port });
  const src = createGrpcSource({ client, log: silentLog, backoff: () => 30 });
  const stats = []; src.start(() => {}, (s) => stats.push(s));
  await until(() => stats.at(-1)?.status === 'error');
  assert.match(stats.at(-1).reason, /Telemetrie im Spiel nicht aktiv: user\.cfg prüfen/);
  await src.stop(); client.close(); await game.close();
});

test('gRPC-Quelle: kein Schema -> error, LAN-Host -> error ohne Wiederholung', async () => {
  const empty = mkdtempSync(join(tmpdir(), 'bh-proto-'));
  const c1 = createGameClient({ protoDir: empty, host: '127.0.0.1', port: 1 });
  const s1 = createGrpcSource({ client: c1, log: silentLog, backoff: () => 30 });
  const st1 = []; s1.start(() => {}, (s) => st1.push(s));
  await until(() => st1.at(-1)?.status === 'error');
  assert.match(st1.at(-1).reason, /Keine Schema-Datei gefunden/);
  await s1.stop(); c1.close();

  const c2 = createGameClient({ protoDir: FIXTURE_PROTO, host: '192.168.0.10', port: 2942 });
  const s2 = createGrpcSource({ client: c2, log: silentLog, backoff: () => 10 });
  const st2 = []; s2.start(() => {}, (s) => st2.push(s));
  await until(() => st2.some((s) => s.status === 'error'));
  await sleep(200);
  const errors = st2.filter((s) => s.status === 'error');
  assert.equal(errors.length, 1);
  assert.match(errors[0].reason, /Nur lokale Adressen/);
  await s2.stop(); c2.close();
});

test('gRPC-Quelle: Backoff wächst ohne Spiel, Log nur bei Statuswechsel', async () => {
  const probe = await startFakeGame(); const port = probe.port; await probe.close();
  const calls = []; const logs = [];
  const log = { debug() {}, info: (m) => logs.push(m), warn: (m) => logs.push(m), error: (m) => logs.push(m) };
  const client = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port });
  const src = createGrpcSource({ client, log, backoff: (a) => { calls.push(a); return 10; } });
  src.start(() => {}, () => {});
  await sleep(300);
  await src.stop(); client.close();
  assert.deepEqual(calls.slice(0, 3), [0, 1, 2]);
  assert.ok(logs.length <= 2, `Logzeilen: ${logs.length}`);
});
