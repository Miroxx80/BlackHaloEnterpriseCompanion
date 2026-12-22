// Ort im Mining automatisch: Zuordnung, Höhe, Vorrang der Wahl von Hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AutoPlace, findPlace, PLACE_SETTLE, SURFACE_MAX_ALTITUDE } from '../dist/modules/mining/autoPlace.js';
import { startApp } from './helpers/startApp.mjs';
import { startFakeGame } from './helpers/fakeGame.mjs';

const { locations } = JSON.parse(readFileSync('src/modules/mining/data/dataset.json', 'utf8')).signatures;
const chain = (...names) => names.map((name) => ({ id: `x_${name}`, name }));
const find = (...names) => findPlace(chain(...names), locations)?.id ?? null;

test('Zuordnung: Monde, Planeten, Lagrange-Punkte, Gürtel; sonst nichts', () => {
  assert.equal(find('Stanton', 'Crusader', 'Daymar'), 'HPP_Stanton2b');
  assert.equal(find('Stanton', 'Hurston', 'Aberdeen', 'HDMS-Norgaard'), 'HPP_Stanton1b', 'unbekannter Ort auf dem Mond');
  assert.equal(find('Stanton', 'microTech'), 'HPP_Stanton4');
  assert.equal(find('Pyro', 'Pyro I'), 'HPP_Pyro1');
  assert.equal(find('Stanton', 'Hurston', 'HUR-L1 Green Glade Station'), 'HPP_Lagrange_A', 'nicht Hurston');
  assert.equal(find('Stanton', 'ARC L5'), 'HPP_Lagrange_B');
  assert.equal(find('Pyro', 'PYR2 L4'), 'HPP_Pyro_Warm01');
  assert.equal(find('Stanton', 'Aaron Halo'), 'HPP_AaronHalo');
  assert.equal(find('Nyx', 'Keeger Belt'), 'HPP_Nyx_KeegerBelt');
  for (const c of [[], ['Stanton'], ['Daymar'], ['Stanton', 'Crusader'], ['Pyro', 'Daymar'], ['Stanton', 'Pyro I'], ['Stanton', 'Daymar 2'], ['', '']]) {
    assert.equal(find(...c), null, c.join(' > '));
  }
  // Jeder Ort mit eigenem Namen wird gefunden, der Yela-Gürtel und die freien Pyro-Asteroiden nie
  const missed = locations.filter((l) => !/Lagrange|Pyro_(Warm|Cool)/.test(l.id) && find(l.system, l.name) !== l.id).map((l) => l.id);
  assert.deepEqual(missed.sort(), ['HPP_Pyro_DeepSpaceAsteroids', 'HPP_Stanton2c_Belt']);
});

const snap = (state, status = 'connected') => ({ status, state });
const ship = (altitude) => snap({ 'actor.locomotion': 'seated', ...(altitude !== undefined && { 'vehicle.altitude': altitude }) });
const run = (a, s, c, n = PLACE_SETTLE) => { for (let i = 0; i < n; i++) a.sample(s, c); return a.place; };
const YELA = chain('Stanton', 'Crusader', 'Yela');

test('Yela: auf dem Mond ja, im Gürtel nie', () => {
  const a = new AutoPlace(locations);
  assert.equal(run(a, ship(), YELA, 10), null, 'nur "Yela" ohne Höhe');
  assert.equal(a.gap, 'unclear');
  assert.equal(run(a, ship(SURFACE_MAX_ALTITUDE + 1), YELA, 10), null, 'Höhe gemeldet, aber zu hoch');
  assert.equal(run(a, snap({ 'actor.locomotion': 'onFoot' }), YELA, 10), null, 'zu Fuß, z. B. Grim HEX');
  assert.equal(run(a, ship(800), YELA), 'HPP_Stanton2c');
  assert.equal(run(a, snap({ 'actor.locomotion': 'onFoot' }), YELA, 10), 'HPP_Stanton2c', 'dort ausgestiegen');
  assert.equal(run(a, ship(), YELA), null, 'vom Mond in den Gürtel');
});

test('Wechsel erst nach gleichen Messungen, Verbindungsabriss sofort, kurze Lücken halten', () => {
  const a = new AutoPlace(locations);
  assert.equal(a.sample(undefined, null), false);
  assert.equal(a.gap, 'controls');
  assert.equal(run(a, ship(100), YELA, PLACE_SETTLE - 1), null);
  run(a, ship(100), null, 1);
  assert.equal(run(a, ship(100), YELA, PLACE_SETTLE - 1), null, 'unterbrochen: von vorn');
  assert.equal(run(a, ship(100), YELA, 1), 'HPP_Stanton2c');
  for (const s of ['idle', 'stale']) assert.equal(run(a, snap({}, s), null, 10), 'HPP_Stanton2c', s);
  assert.equal(a.sample(snap({}, 'searching'), null), true);
  assert.deepEqual([a.place, a.gap], [null, 'connection']);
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

test('API: Automatik setzt den Ort, Wahl von Hand geht vor und bleibt nach Neustart', async () => {
  let names = ['Stanton', 'Crusader', 'Daymar', 'Geheimposten'];
  let altitude = 500;
  const game = await startFakeGame({ frame: (i) => ({
    header: { sequence: i + 1 }, game: { state: 'GAME_STATE_IN_GAME' },
    actor: { state: { locomotion: 'ACTOR_LOCOMOTION_STATE_SEATED', location: { hierarchy: names.map((n) => ({ id: n, display_name: n })) } } },
    vehicle: { state: { class_name: 'MISC_Prospector', flight: { instruments: { speed: 1, ...(altitude !== null && { altitude }) } } } },
  }) });
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-auto-'));
  const opts = {
    overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { enabled: true, driver: 'mock', telemetry: { source: 'grpc', grpc: { port: game.port } } } } },
    dataRoot,
    localConfigPath: join(dataRoot, 'local.json'),
  };
  let app = await startApp(opts);
  const url = () => `http://127.0.0.1:${app.port}/api/mining/signature/live`;
  const get = async () => (await fetch(url())).json();
  const post = async (body) => { const r = await fetch(url(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  try {
    const s = await until(async () => { const v = await get(); return v.auto.place ? v : null; });
    assert.equal(s.location, 'HPP_Stanton2b');
    assert.doesNotMatch(JSON.stringify(s), /Geheimposten|Crusader/, 'der Standort selbst bleibt auf dem PC');
    assert.equal((await post({ auto: 'ja' })).status, 400);

    const byHand = await post({ location: 'HPP_AaronHalo' });
    assert.deepEqual([byHand.location, byHand.auto.on], ['HPP_AaronHalo', false], 'Wahl von Hand übersteuert');
    await app.stop();
    app = await startApp(opts);
    await until(async () => (await get()).auto.place);
    assert.deepEqual([(await get()).location, (await get()).auto.on], ['HPP_AaronHalo', false], 'auch nach Neustart');

    assert.equal((await post({ auto: true })).location, 'HPP_Stanton2b');
    names = ['Stanton', 'Crusader', 'Yela'];
    altitude = null;
    const belt = await until(async () => { const v = await get(); return v.auto.place ? null : v; });
    assert.deepEqual([belt.location, belt.auto.gap], ['HPP_AaronHalo', 'unclear'], 'Rückfall auf die Wahl von Hand');
    const chosen = await post({ location: 'HPP_Stanton2c_Belt' });
    assert.deepEqual([chosen.location, chosen.auto.on], ['HPP_Stanton2c_Belt', true], 'Automatik bleibt an');
    altitude = 300;
    assert.equal((await until(async () => { const v = await get(); return v.auto.place ? v : null; })).location, 'HPP_Stanton2c');
  } finally {
    await app.stop();
    await game.close();
  }
});
