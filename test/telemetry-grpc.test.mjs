import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUNDLED_PROTO_DIR, findProtoFiles, loadGameService, resolveProtoDir, SchemaError } from '../dist/modules/controls/game/schema.js';
import { resolveLoopback, LoopbackError } from '../dist/modules/controls/game/loopback.js';
import { createGameClient } from '../dist/modules/controls/game/client.js';
import { createGrpcSource } from '../dist/modules/controls/telemetry/grpc.js';
import { startFakeGame, FIXTURE_PROTO, BUNDLED_PROTO } from './helpers/fakeGame.mjs';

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
  assert.deepEqual(findProtoFiles(FIXTURE_PROTO), ['sc/game/telemetry/v1/api.proto', 'sc/game/telemetry/v1/types.proto']);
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

test('gRPC-Quelle: Dienst nicht aktiv (UNIMPLEMENTED) -> error mit Hinweis auf den Schalter', async () => {
  const game = await startFakeGame({ implement: ['ListTriggerableActions'] });
  const client = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port: game.port });
  const src = createGrpcSource({ client, log: silentLog, backoff: () => 30 });
  const stats = []; src.start(() => {}, (s) => stats.push(s));
  await until(() => stats.at(-1)?.status === 'error');
  assert.match(stats.at(-1).reason, /Telemetrie im Spiel nicht aktiv: .*„Game Telemetry“ auf „Yes“.*server\.game\.telemetry\.enabled = 1/);
  await src.stop(); client.close(); await game.close();
});

test('gRPC-Quelle: kein Nutzer-Schema -> mitgelieferte Proto, LAN-Host -> error ohne Wiederholung', async () => {
  const empty = mkdtempSync(join(tmpdir(), 'bh-proto-'));
  const c1 = createGameClient({ protoDir: empty, host: '127.0.0.1', port: 1 });
  const s1 = createGrpcSource({ client: c1, log: silentLog, backoff: () => 30 });
  const st1 = []; s1.start(() => {}, (s) => st1.push(s));
  await until(() => /Keine Verbindung/.test(st1.at(-1)?.reason ?? ''));
  assert.ok(!st1.some((s) => s.status === 'error'), 'kein Schema-Fehler');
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

// Mitgelieferte offizielle Proto
test('Schema: mitgelieferte Proto liegt im Build und ist unverändert', () => {
  assert.match(BUNDLED_PROTO_DIR.replace(/\\/g, '/'), /dist\/modules\/controls\/data\/proto\/?$/);
  for (const f of ['api.proto', 'types.proto', 'LICENSE', 'QUELLEN.md']) {
    const rel = join('sc', 'game', 'telemetry', 'v1', f);
    assert.equal(readFileSync(join(BUNDLED_PROTO_DIR, rel), 'utf8'), readFileSync(join(BUNDLED_PROTO, rel), 'utf8'), f);
  }
  assert.deepEqual(findProtoFiles(BUNDLED_PROTO_DIR), ['sc/game/telemetry/v1/api.proto', 'sc/game/telemetry/v1/types.proto']);
  assert.match(readFileSync(join(BUNDLED_PROTO_DIR, 'sc/game/telemetry/v1/LICENSE'), 'utf8'), /^Star Citizen Developer Terms and Licence/);
  assert.equal(typeof loadGameService(BUNDLED_PROTO_DIR), 'function');
});

test('Schema: Nutzer-Ordner mit *.proto hat Vorrang, fehlender/leerer Ordner -> mitgelieferte Proto', () => {
  const empty = mkdtempSync(join(tmpdir(), 'bh-proto-'));
  assert.equal(resolveProtoDir(empty), BUNDLED_PROTO_DIR);
  assert.equal(resolveProtoDir(join(empty, 'gibtsnicht')), BUNDLED_PROTO_DIR);
  const user = mkdtempSync(join(tmpdir(), 'bh-proto-'));
  mkdirSync(join(user, 'x'));
  writeFileSync(join(user, 'x', 'neu.proto'), 'syntax = "proto3"; package sc.game.telemetry.v1; message A {}');
  assert.equal(resolveProtoDir(user), user);
});

test('Schema: eigenes Schema wird einmal geloggt, das mitgelieferte nicht', async () => {
  const infos = [];
  const log = { ...silentLog, info: (m) => infos.push(m) };
  const own = mkdtempSync(join(tmpdir(), 'bh-proto-'));
  const bundled = createGameClient({ protoDir: own, host: '127.0.0.1', port: 1, log });
  await bundled.get();
  bundled.close();
  assert.deepEqual(infos, []);
  cpSync(BUNDLED_PROTO, own, { recursive: true });
  const client = createGameClient({ protoDir: own, host: '127.0.0.1', port: 1, log });
  await client.get();
  await client.get();
  client.close();
  assert.deepEqual(infos, [`Eigenes Schema aus ${own} statt des mitgelieferten`]);
  // Scheitert das Laden, versucht es die Quelle immer wieder: trotzdem nur eine Zeile
  const broken = createGameClient({ protoDir: join(FIXTURES, 'noservice'), host: '127.0.0.1', port: 1, log });
  for (let i = 0; i < 3; i++) await assert.rejects(broken.get(), SchemaError);
  broken.close();
  assert.equal(infos.length, 2);
});

test('gRPC-Client geht nie über einen HTTP-Proxy aus der Umgebung', async () => {
  let viaProxy = 0;
  const proxy = createServer((s) => { viaProxy++; s.on('error', () => {}); s.destroy(); });
  await new Promise((resolve, reject) => proxy.once('error', reject).listen(0, '127.0.0.1', resolve));
  const game = await startFakeGame({ passphrase: 'Pass-Wort-1' });
  const names = ['grpc_proxy', 'https_proxy', 'http_proxy', 'no_grpc_proxy', 'no_proxy'];
  const before = names.map((n) => [n, process.env[n]]);
  const client = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port: game.port, passphrase: 'Pass-Wort-1' });
  const src = createGrpcSource({ client, log: silentLog, backoff: () => 30 });
  try {
    for (const n of names) delete process.env[n];
    process.env.http_proxy = process.env.grpc_proxy = `http://127.0.0.1:${proxy.address().port}`;
    let frames = 0;
    src.start(() => frames++, () => {});
    await until(() => frames > 0 || viaProxy > 0);
    assert.equal(viaProxy, 0);
    assert.equal(game.calls[0].authorization, 'Bearer Pass-Wort-1');
  } finally {
    for (const [n, v] of before) if (v === undefined) delete process.env[n]; else process.env[n] = v;
    await src.stop(); client.close(); await game.close();
    await new Promise((resolve) => proxy.close(resolve));
  }
});

test('gRPC-Quelle: Start ohne Nutzer-Proto-Ordner verbindet mit der mitgelieferten Proto', async () => {
  const game = await startFakeGame();
  const noDir = join(mkdtempSync(join(tmpdir(), 'bh-proto-')), 'controls', 'proto');
  const client = createGameClient({ protoDir: noDir, host: '127.0.0.1', port: game.port });
  const src = createGrpcSource({ client, log: silentLog, backoff: () => 30 });
  const frames = [];
  src.start((f) => frames.push(f), () => {});
  await until(() => frames.length >= 1);
  assert.equal(frames[0].vehicle.state.class_name, 'AEGS_Gladius');
  await src.stop(); client.close(); await game.close();
});

test('Nutzer-Proto ohne Dienst wird nicht stillschweigend durch die mitgelieferte ersetzt', async () => {
  const client = createGameClient({ protoDir: join(FIXTURES, 'noservice'), host: '127.0.0.1', port: 1 });
  await assert.rejects(client.get(), (e) => e instanceof SchemaError && /Dienst .* fehlt/.test(e.message));
  client.close();
});

// Passphrase
const SECRET = 'Geheim-Pass-7Q4zX9';
const statusCode = (name) => ({ UNAUTHENTICATED: 16, RESOURCE_EXHAUSTED: 8 })[name];

test('Passphrase: richtige Passphrase verbindet, Metadaten "authorization: Bearer <passphrase>"', async () => {
  const game = await startFakeGame({ passphrase: SECRET });
  const client = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port: game.port, passphrase: `  ${SECRET}  ` });
  const src = createGrpcSource({ client, log: silentLog, backoff: () => 30 });
  const stats = [];
  src.start(() => {}, (s) => stats.push(s.status));
  await until(() => stats.at(-1) === 'connected');
  assert.equal(game.calls[0].authorization, `Bearer ${SECRET}`);
  await src.stop(); client.close(); await game.close();
});

test('Passphrase: Getter wird je Aufruf gelesen (auch async), ohne Passphrase keine Metadaten', async () => {
  let current;
  const client = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port: 1, passphrase: async () => current });
  assert.deepEqual((await client.metadata()).get('authorization'), []);
  current = SECRET;
  assert.deepEqual((await client.metadata()).get('authorization'), [`Bearer ${SECRET}`]);
  const none = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port: 1 });
  assert.deepEqual((await none.metadata()).get('authorization'), []);
  // Ungültige Zeichen oder ein werfender Getter: keine Metadaten, kein Fehler mit dem Wert
  for (const bad of [`${SECRET}\nX`, '   ', 'äöü', () => { throw new Error(SECRET); }]) {
    const c = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port: 1, passphrase: bad });
    assert.deepEqual((await c.metadata()).get('authorization'), []);
  }
  client.close(); none.close();
});

for (const [name, pass] of [['fehlt', undefined], ['falsch', 'falsch-123']]) {
  test(`Passphrase ${name} -> UNAUTHENTICATED: error mit Hinweis, lange Pause statt Schleife`, async () => {
    const game = await startFakeGame({ passphrase: SECRET });
    const client = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port: game.port, passphrase: pass });
    const asked = [];
    const src = createGrpcSource({ client, log: silentLog, backoff: (a) => { asked.push(a); return a === 5 ? 60000 : 10; } });
    const stats = [];
    src.start(() => {}, (s) => stats.push(s));
    await until(() => stats.at(-1)?.status === 'error');
    assert.equal(stats.at(-1).reason, 'Passphrase fehlt oder ist falsch (im Spiel: Optionen > Comms)');
    await sleep(300);
    assert.equal(game.calls.length, 1, 'keine schnelle Wiederholung');
    assert.deepEqual(asked, [5]);
    await src.stop(); client.close(); await game.close();
  });
}

test('Passphrase: Spieler erzeugt neue -> offener Stream endet mit UNAUTHENTICATED, Getter mit neuer verbindet wieder', async () => {
  let current = SECRET;
  const game = await startFakeGame({ passphrase: SECRET });
  const client = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port: game.port, passphrase: () => current });
  const src = createGrpcSource({ client, log: silentLog, backoff: () => 50 });
  const stats = [];
  src.start(() => {}, (s) => stats.push(s));
  await until(() => stats.at(-1)?.status === 'connected');
  game.setPassphrase('Neu-Pass-1');
  await until(() => stats.at(-1)?.status === 'error');
  assert.match(stats.at(-1).reason, /Passphrase fehlt oder ist falsch/);
  current = 'Neu-Pass-1';
  await until(() => stats.at(-1)?.status === 'connected');
  assert.equal(game.calls.at(-1).authorization, 'Bearer Neu-Pass-1');
  await src.stop(); client.close(); await game.close();
});

test('RESOURCE_EXHAUSTED: Meldung und mindestens 1 s Pause, auch bei kurzem Backoff', async () => {
  const game = await startFakeGame({ passphrase: SECRET, failWith: statusCode('RESOURCE_EXHAUSTED') });
  const client = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port: game.port, passphrase: SECRET });
  const src = createGrpcSource({ client, log: silentLog, backoff: () => 10 });
  const stats = [];
  src.start(() => {}, (s) => stats.push(s));
  await until(() => stats.at(-1)?.status === 'error');
  assert.match(stats.at(-1).reason, /Zu viele Fehlversuche mit der Passphrase.*mindestens 1 s/);
  const t0 = Date.now();
  await sleep(900);
  assert.equal(game.calls.length, 1, 'vor Ablauf von 1 s kein neuer Versuch');
  game.setFailWith(null);
  await until(() => stats.at(-1)?.status === 'connected');
  assert.ok(Date.now() - t0 >= 900);
  assert.equal(game.calls.length, 2);
  await src.stop(); client.close(); await game.close();
});

test('UNAVAILABLE: Hinweis "oder das Spiel hat noch keine Passphrase"', async () => {
  const probe = await startFakeGame(); const port = probe.port; await probe.close();
  const client = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port, passphrase: SECRET });
  const src = createGrpcSource({ client, log: silentLog, backoff: () => 30 });
  const stats = [];
  src.start(() => {}, (s) => stats.push(s));
  await until(() => /Keine Verbindung/.test(stats.at(-1)?.reason ?? ''));
  assert.match(stats.at(-1).reason, /Oder das Spiel hat noch keine Passphrase \(im Spiel: Optionen > Comms\)/);
  await src.stop(); client.close();
});

test('Passphrase erscheint in keinem Log, Status, Fehler oder Antworttext', async () => {
  const { createGrpcActionTransport } = await import('../dist/modules/controls/input/actionTransport.js');
  const { createGameActionDriver } = await import('../dist/modules/controls/input/gameActionDriver.js');
  const { parseCombo } = await import('../dist/modules/controls/input/keys.js');
  const { parseTelemetryConfig } = await import('../dist/modules/controls/telemetry/config.js');
  const seen = [];
  const rec = (...args) => seen.push(args.map((a) => (a instanceof Error ? `${a.message} ${a.stack}` : typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
  const log = { debug: rec, info: rec, warn: rec, error: rec };
  const game = await startFakeGame({ passphrase: 'anderes-Pass-0', actions: [{ action_name: 'v_lights', category: 'x', holdable: false }] });
  const run = async (failWith) => {
    game.setFailWith(failWith);
    const client = createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port: game.port, passphrase: SECRET });
    const src = createGrpcSource({ client, log, backoff: () => 20 });
    src.start(() => {}, (s) => rec(s));
    const driver = createGameActionDriver({ log, transport: createGrpcActionTransport(client), backoff: () => 20 });
    await sleep(150);
    await driver.press(parseCombo('y'), undefined, 'v_lights').catch((e) => rec(e));
    await createGrpcActionTransport(client).list().catch((e) => rec(e, e.details, e.metadata?.toJSON?.()));
    await src.stop(); await driver.stop(); client.close();
  };
  await run(null);
  await run(statusCode('RESOURCE_EXHAUSTED'));
  await game.close();
  await run(null); // Spiel weg: UNAVAILABLE
  assert.throws(() => parseTelemetryConfig({ passphrase: 42 }), (e) => (rec(e), true));
  rec(parseTelemetryConfig({ passphrase: ` ${SECRET} ` }).passphrase === SECRET ? 'config ok' : 'config FEHLT');
  assert.ok(seen.length > 5, `zu wenige Einträge: ${seen.length}`);
  assert.ok(seen.some((s) => /Passphrase fehlt oder ist falsch/.test(s)), 'UNAUTHENTICATED gesehen');
  assert.ok(seen.includes('config ok'));
  for (const s of seen) assert.ok(!s.includes(SECRET), `Passphrase im Log: ${s.replace(SECRET, '***')}`);
  assert.ok(game.calls.some((c) => c.authorization === `Bearer ${SECRET}`), 'wurde tatsächlich gesendet');
});

test('Config: passphrase optional, getrimmt, leer -> weg, falscher Typ -> Fehler ohne Wert', async () => {
  const { parseTelemetryConfig } = await import('../dist/modules/controls/telemetry/config.js');
  assert.equal(parseTelemetryConfig({}).passphrase, undefined);
  assert.equal('passphrase' in parseTelemetryConfig({ passphrase: '   ' }), false);
  assert.equal(parseTelemetryConfig({ passphrase: ' abc ' }).passphrase, 'abc');
  assert.throws(() => parseTelemetryConfig({ passphrase: ['x'] }), /^Error: telemetry\.passphrase muss ein Text sein$/);
});
