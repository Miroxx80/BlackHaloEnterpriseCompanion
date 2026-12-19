// Spielordner von selbst finden und Passphrasen der Reihe nach versuchen. Prozess- und Laufwerksabfrage sind Attrappen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { channelDir, createPassphraseSource, systemLocator } from '../dist/modules/controls/game/gameDir.js';
import { createGameClient } from '../dist/modules/controls/game/client.js';
import { createGrpcActionTransport } from '../dist/modules/controls/input/actionTransport.js';
import { createGrpcSource } from '../dist/modules/controls/telemetry/grpc.js';
import { startFakeGame, FIXTURE_PROTO } from './helpers/fakeGame.mjs';

const silentLog = { debug() {}, info() {}, warn() {}, error() {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 5000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) assert.fail('until: Zeit abgelaufen');
    await sleep(10);
  }
}
const temp = () => mkdtempSync(join(tmpdir(), 'bh-gamedir-'));

/** Spielprofil mit Passphrase in einen Kanalordner schreiben. */
function profile(dir, pass) {
  const to = join(dir, 'USER', 'Client', '0', 'Profiles', 'default');
  mkdirSync(to, { recursive: true });
  writeFileSync(join(to, 'attributes.xml'), `<Attributes>\n <Attr name="GameTelemetryPassphrase" value="${pass}"/>\n</Attributes>\n`);
  return dir;
}
const exeIn = (dir) => join(dir, 'Bin64', 'StarCitizen.exe');

/** state: { exe, drives } jederzeit änderbar; asked zählt die Laufwerkssuchen. */
function setup(opts = {}, state = {}) {
  const logs = [];
  const counter = { drives: 0 };
  const locator = {
    runningExe: async () => { if (state.exe instanceof Error) throw state.exe; return state.exe ?? null; },
    fixedDrives: async () => { counter.drives++; return state.drives ?? []; },
  };
  const get = createPassphraseSource({ passphraseAuto: true, ...opts }, locator, { ...silentLog, info: (m) => logs.push(m) });
  return { get, state, logs, counter };
}

test('Kanalordner: zwei Ebenen über der StarCitizen.exe, nur lokale Laufwerke', () => {
  const dir = temp();
  assert.equal(channelDir(exeIn(dir)), dir);
  assert.equal(channelDir(null), null);
  if (process.platform === 'win32') {
    assert.equal(channelDir('E:\\Roberts Space Industries\\StarCitizen\\LIVE\\Bin64\\StarCitizen.exe'), 'E:\\Roberts Space Industries\\StarCitizen\\LIVE');
    assert.equal(channelDir('\\\\server\\spiele\\LIVE\\Bin64\\StarCitizen.exe'), null, 'kein Netzwerkpfad');
  }
});

test('laufendes Spiel: Passphrase aus seinem Kanalordner, ohne Laufwerke zu durchsuchen', async () => {
  const dir = profile(temp(), 'pass-live');
  const s = setup({}, { exe: exeIn(dir) });
  assert.deepEqual(await s.get(), ['pass-live']);
  assert.equal(s.counter.drives, 0);
  assert.deepEqual(s.logs, [`Spielprofil mit Passphrase gefunden: ${dir}`]);
});

test('eingestellter Ordner zuerst; ohne Profil mit Passphrase gilt das laufende Spiel', async () => {
  const own = profile(temp(), 'pass-eingestellt');
  const live = profile(temp(), 'pass-live');
  assert.deepEqual(await setup({ gameDir: own }, { exe: exeIn(live) }).get(), ['pass-eingestellt', 'pass-live']);
  assert.deepEqual(await setup({ gameDir: temp() }, { exe: exeIn(live) }).get(), ['pass-live']);
  assert.deepEqual(await setup({ gameDir: join(live, 'gibtsnicht') }, { exe: exeIn(live) }).get(), ['pass-live']);
});

test('ohne laufendes Spiel: Standardordner auf allen Laufwerken, in der Reihenfolge LIVE, PTU, EPTU, HOTFIX', async () => {
  const [c, d] = [temp(), temp()];
  profile(join(d, 'Roberts Space Industries', 'StarCitizen', 'PTU'), 'pass-ptu');
  assert.deepEqual(await setup({}, { drives: [c, d] }).get(), ['pass-ptu']);
  mkdirSync(join(c, 'Program Files', 'Roberts Space Industries', 'StarCitizen', 'LIVE'), { recursive: true }); // ohne Profil
  assert.deepEqual(await setup({}, { drives: [c, d] }).get(), ['pass-ptu']);
  profile(join(d, 'Roberts Space Industries', 'StarCitizen', 'LIVE'), 'pass-live');
  assert.deepEqual(await setup({}, { drives: [c, d] }).get(), ['pass-live']);
  profile(join(c, 'Program Files', 'Roberts Space Industries', 'StarCitizen', 'HOTFIX'), 'pass-hotfix');
  assert.deepEqual(await setup({}, { drives: [c, d] }).get(), ['pass-hotfix'], 'erstes Laufwerk zuerst');
});

test('läuft ein Spiel ohne Passphrase, gilt nicht die eines anderen Kanals', async () => {
  const drive = temp();
  profile(join(drive, 'Roberts Space Industries', 'StarCitizen', 'PTU'), 'pass-ptu');
  const live = temp();
  const s = setup({}, { exe: exeIn(live), drives: [drive] });
  assert.deepEqual(await s.get(), []);
  assert.match(s.logs[0], /^Kein Spielprofil mit Passphrase gefunden \(Spiel läuft aus /);
});

test('eigene Eingabe geht vor; ohne Auto-Lesen gilt nur sie; ungültige zählt nicht', async () => {
  const exe = exeIn(profile(temp(), 'pass-live'));
  assert.deepEqual(await setup({ passphrase: 'eigene' }, { exe }).get(), ['eigene', 'pass-live']);
  assert.deepEqual(await setup({ passphrase: 'pass-live' }, { exe }).get(), ['pass-live'], 'nicht doppelt');
  assert.deepEqual(await setup({ passphrase: 'eigene', passphraseAuto: false }, { exe }).get(), ['eigene']);
  assert.deepEqual(await setup({ passphraseAuto: false }, { exe }).get(), []);
  assert.deepEqual(await setup({ passphrase: ' rand ' }, { exe }).get(), ['pass-live']);
});

test('Spielstart, Kanalwechsel und neue Passphrase ohne Neustart; dazwischen gemerkt, Laufwerke nur einmal durchsucht', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const live = profile(temp(), 'pass-live');
  const ptu = profile(temp(), 'pass-ptu');
  const s = setup({}, { drives: [temp()] });
  assert.deepEqual(await s.get(), []);
  s.state.exe = exeIn(live);
  assert.deepEqual(await s.get(), [], 'noch gemerkt');
  t.mock.timers.tick(5000);
  assert.deepEqual(await s.get(), ['pass-live'], 'Spiel gestartet');
  s.state.exe = exeIn(ptu);
  t.mock.timers.tick(5000);
  assert.deepEqual(await s.get(), ['pass-ptu'], 'anderer Kanal');
  profile(ptu, 'pass-neu');
  assert.deepEqual(await s.get(true), ['pass-neu'], 'nach einer Ablehnung sofort');
  s.state.exe = null;
  for (let i = 0; i < 3; i++) { t.mock.timers.tick(5000); assert.deepEqual(await s.get(), []); }
  assert.equal(s.counter.drives, 1);
});

test('Abfrage scheitert: kein Fehler nach außen', async () => {
  assert.deepEqual(await setup({}, { exe: new Error('kein koffi') }).get(), []);
});

test('echte Abfrage sucht nur das Fenster mit diesem Programmnamen', async () => {
  // Name, den es nicht gibt: Das echte Spiel wird hier nie gesucht
  const l = systemLocator('bh-gibt-es-nicht.exe');
  assert.equal(await l.runningExe(), null);
  const drives = await l.fixedDrives();
  if (process.platform === 'win32') assert.ok(drives.length > 0 && drives.every((d) => /^[A-Z]:\\$/.test(d)), drives.join());
  else assert.deepEqual(drives, []);
});

// ---- Abgelehnte Passphrase ----
const clientFor = (game, passphrase) => createGameClient({ protoDir: FIXTURE_PROTO, host: '127.0.0.1', port: game.port, passphrase });
const sent = (game, method) => game.calls.filter((c) => !method || c.method === method).map((c) => c.authorization?.slice(7));

test('Telemetrie: erste Passphrase abgelehnt -> die nächste, danach bleibt es bei ihr', async () => {
  const game = await startFakeGame({ passphrase: 'richtig' });
  const client = clientFor(game, () => ['veraltet', 'richtig']);
  const asked = [];
  const src = createGrpcSource({ client, log: silentLog, backoff: (a) => { asked.push(a); return 20; } });
  const stats = [];
  src.start(() => {}, (s) => stats.push(s.status));
  await until(() => stats.at(-1) === 'connected');
  assert.deepEqual(sent(game), ['veraltet', 'richtig']);
  assert.deepEqual(asked, [], 'keine lange Pause');
  assert.ok(!stats.includes('error'));
  // Auch Befehle fangen nicht wieder mit der abgelehnten an
  await createGrpcActionTransport(client).trigger('v_lights');
  assert.deepEqual(sent(game, 'TriggerGameAction'), ['richtig']);
  await src.stop(); client.close(); await game.close();
});

test('Befehl: erste Passphrase abgelehnt -> einmal mit der nächsten, ausgelöst wird genau einmal', async () => {
  const game = await startFakeGame({ passphrase: 'richtig' });
  const client = clientFor(game, () => ['veraltet', 'richtig']);
  assert.equal((await createGrpcActionTransport(client).trigger('v_lights')).status, 'OK');
  assert.deepEqual(sent(game), ['veraltet', 'richtig']);
  assert.equal(game.triggers.length, 1);
  client.close(); await game.close();
});

test('alle abgelehnt: jede einmal, dann lange Pause; nach der Pause beginnt es von vorn', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const game = await startFakeGame({ passphrase: 'richtig' });
  const client = clientFor(game, () => ['falsch-1', 'falsch-2']);
  const transport = createGrpcActionTransport(client, 3_600_000);
  await assert.rejects(transport.list(), (e) => e.code === 16);
  assert.deepEqual(sent(game), ['falsch-1', 'falsch-2']);
  await assert.rejects(transport.list(), (e) => e.code === 16);
  assert.equal(game.calls.length, 3, 'vor Ablauf der Pause nur ein Versuch je Aufruf');
  t.mock.timers.tick(10_000);
  game.setPassphrase('falsch-2');
  await transport.list();
  assert.deepEqual(sent(game).slice(3), ['falsch-1', 'falsch-2']);
  client.close(); await game.close();
});

test('alle abgelehnt: Telemetrie meldet den Fehler und wartet lange', async () => {
  const game = await startFakeGame({ passphrase: 'richtig' });
  const client = clientFor(game, () => ['falsch-1', 'falsch-2']);
  const asked = [];
  const src = createGrpcSource({ client, log: silentLog, backoff: (a) => { asked.push(a); return 60_000; } });
  const stats = [];
  src.start(() => {}, (s) => stats.push(s));
  await until(() => stats.at(-1)?.status === 'error');
  assert.match(stats.at(-1).reason, /^Passphrase fehlt oder ist falsch/);
  await sleep(300);
  assert.deepEqual(sent(game), ['falsch-1', 'falsch-2']);
  assert.deepEqual(asked, [5]);
  await src.stop(); client.close(); await game.close();
});
