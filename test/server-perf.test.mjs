// Serverleistung im Mining: Einstufung, Warnung mit Haltezeit, fehlende Werte, API gegen das Testspiel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_SERVER_PERF, parseServerPerfSettings, readServerFps, SERVER_HISTORY, ServerPerf } from '../dist/modules/mining/serverPerf.js';
import { startApp } from './helpers/startApp.mjs';
import { startFakeGame } from './helpers/fakeGame.mjs';

const snap = (serverFps, extra = {}) => ({
  source: 'grpc', status: 'connected', ageMs: 0, hz: 20, seq: 1, ship: null, ...extra,
  state: { 'game.state': 'inGame', 'game.fps': 60, ...(serverFps === undefined ? {} : { 'game.serverFps': serverFps }), ...extra.state },
});
/** Eine Messung pro Sekunde ab Sekunde from. */
const feed = (perf, values, from = 0) => values.map((v, i) => { perf.sample(snap(v), (from + i) * 1000); return perf.state().warning; });

test('Einstufung an den Grenzen: ab 20 gut, ab 10 mäßig, darunter schlecht', () => {
  const perf = new ServerPerf({ ...DEFAULT_SERVER_PERF });
  const level = (v) => { perf.sample(snap(v), 0); return perf.state().level; };
  assert.deepEqual([30, 20, 19.9, 10, 9.9, 0.5].map(level), ['good', 'good', 'fair', 'fair', 'bad', 'bad']);
});

test('Warnung erst nach 5 s durchgehend schlecht, Ende erst nach 5 s durchgehend besser', () => {
  const perf = new ServerPerf({ ...DEFAULT_SERVER_PERF });
  assert.deepEqual(feed(perf, [5, 5, 5, 5, 5, 5]), [false, false, false, false, false, true]);
  assert.equal(perf.overlayLine(), 'Server langsam: 5 FPS');
  assert.deepEqual(feed(perf, [15, 15, 5, 15, 15, 15, 15, 15, 15], 6), [true, true, true, true, true, true, true, true, false]);
  assert.equal(perf.overlayLine(), null);
  // kurzer Ruckler: keine Warnung
  assert.ok(feed(perf, [5, 5, 5, 5, 25, 5, 5, 5, 5], 20).every((w) => !w));
});

test('Ohne Messwert keine Warnung, mit Grund; alte Werte zählen nicht', () => {
  const gap = (s) => readServerFps(s).gap;
  assert.equal(gap(undefined), 'controls');
  assert.equal(gap(snap(5, { status: 'off' })), 'controls');
  assert.equal(gap(snap(5, { status: 'searching' })), 'connection');
  assert.equal(gap(snap(5, { status: 'error' })), 'connection');
  assert.equal(gap(snap(5, { status: 'stale' })), 'frozen');
  assert.equal(gap(snap(5, { status: 'idle' })), 'notInGame');
  assert.equal(gap(snap(5, { state: { 'game.state': 'loading' } })), 'notInGame');
  assert.equal(gap(snap(undefined, { state: { 'game.fps': undefined } })), 'debug');
  assert.equal(gap(snap(undefined)), 'server');
  assert.equal(gap(snap(0)), 'server');

  const perf = new ServerPerf({ ...DEFAULT_SERVER_PERF });
  feed(perf, [5, 5, 5, 5, 5, 5]);
  perf.sample(undefined, 6000);
  const s = perf.state();
  assert.deepEqual([s.fps, s.level, s.warning, s.gap], [null, null, false, 'controls']);
  assert.deepEqual(s.history, [5, 5, 5, 5, 5, 5, null]);
  // Nach der Lücke zählt die Haltezeit neu
  assert.deepEqual(feed(perf, [5, 5], 7), [false, false]);
});

test('Verlauf: höchstens eine Minute, ohne Messwerte leer', () => {
  const perf = new ServerPerf({ ...DEFAULT_SERVER_PERF });
  perf.sample(undefined, 0);
  assert.deepEqual(perf.state().history, []);
  feed(perf, Array(SERVER_HISTORY + 10).fill(25));
  assert.equal(perf.state().history.length, SERVER_HISTORY);
  for (let i = 0; i < SERVER_HISTORY; i++) perf.sample(undefined, i);
  assert.deepEqual(perf.state().history, []);
});

test('Einstellungen prüfen; Overlay-Warnung abschaltbar', () => {
  assert.deepEqual(parseServerPerfSettings({ good: 25, bad: 12, overlay: false, x: 1 }), { good: 25, bad: 12, overlay: false });
  for (const bad of [null, {}, { good: 10, bad: 10, overlay: true }, { good: 61, bad: 5, overlay: true }, { good: 20, bad: 0, overlay: true }, { good: '20', bad: 5, overlay: true }, { good: NaN, bad: 5, overlay: true }, { good: 20, bad: 5 }]) {
    assert.equal(parseServerPerfSettings(bad), null, JSON.stringify(bad));
  }
  const perf = new ServerPerf({ good: 20, bad: 10, overlay: false });
  feed(perf, [5, 5, 5, 5, 5, 5]);
  assert.equal(perf.state().warning, true);
  assert.equal(perf.overlayLine(), null);
});

async function until(fn, ms = 12_000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('until: Zeit abgelaufen');
    await new Promise((r) => setTimeout(r, 100));
  }
}

test('API: Messwert vom Testspiel, Warnung im Overlay, Grenzen speichern über Neustart', async () => {
  let debug = { fps: 60 };
  const game = await startFakeGame({ frame: (i) => ({ header: { sequence: i + 1 }, game: { state: 'GAME_STATE_IN_GAME', ...(debug ? { debug } : {}) } }) });
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-srv-'));
  const opts = {
    overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { enabled: true, driver: 'mock', telemetry: { source: 'grpc', grpc: { port: game.port } } } } },
    dataRoot,
    localConfigPath: join(dataRoot, 'local.json'),
  };
  let app = await startApp(opts);
  const get = async (path = '/server-perf') => (await fetch(`http://127.0.0.1:${app.port}/api/mining${path}`)).json();
  const post = (body) => fetch(`http://127.0.0.1:${app.port}/api/mining/server-perf`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    await until(async () => (await get()).gap === 'server');
    debug = null;
    await until(async () => (await get()).gap === 'debug');
    debug = { fps: 60, server: { fps: 14 } };
    const s = await until(async () => { const v = await get(); return v.fps !== null ? v : null; });
    assert.deepEqual([s.fps, s.level, s.warning, s.settings], [14, 'fair', false, DEFAULT_SERVER_PERF]);
    assert.equal((await get('/overlay')).serverWarning, null);

    assert.equal((await post({ good: 10, bad: 20, overlay: true })).status, 400);
    assert.equal((await post({ good: 25, bad: 15, overlay: true })).status, 200);
    await until(async () => (await get()).warning);
    assert.equal((await get('/overlay')).serverWarning, 'Server langsam: 14 FPS');

    await app.stop();
    app = await startApp(opts);
    assert.deepEqual((await get()).settings, { good: 25, bad: 15, overlay: true });
  } finally {
    await app.stop();
    await game.close();
  }
});

test('API: Controls aus und kaputte Einstellungen', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-srv-'));
  mkdirSync(join(dataRoot, 'mining'), { recursive: true });
  writeFileSync(join(dataRoot, 'mining', 'server-perf.json'), '{ kaputt');
  const app = await startApp({ overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { enabled: false } } }, dataRoot, localConfigPath: join(dataRoot, 'local.json') });
  try {
    const s = await (await fetch(`http://127.0.0.1:${app.port}/api/mining/server-perf`)).json();
    assert.deepEqual([s.gap, s.warning, s.settings], ['controls', false, DEFAULT_SERVER_PERF]);
  } finally {
    await app.stop();
  }
});
