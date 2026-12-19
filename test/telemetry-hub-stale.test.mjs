// Telemetrie-Hub: Status "stale" (eingefroren) mit fester Uhr.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTelemetryHub } from '../dist/modules/controls/telemetry/hub.js';
import { parseFieldmap } from '../dist/modules/controls/telemetry/model.js';

const quiet = { debug() {}, info() {}, warn() {}, error() {} };
const bundledMap = parseFieldmap(JSON.parse(readFileSync('src/modules/controls/data/fieldmap.json', 'utf8')));

/** Hub mit fester Uhr; der Timer läuft mit, prüft aber nur gegen clock. */
function setup({ clients = 0 } = {}) {
  let onFrame, onStatus;
  const t = { clock: 0, sent: [] };
  const source = { start(f, s) { onFrame = f; onStatus = s; }, async stop() {} };
  const hub = createTelemetryHub({
    kind: 'grpc', source, fieldmap: bundledMap, uiHz: 20, send: (m) => t.sent.push(m), clientCount: () => clients, log: quiet, now: () => t.clock,
  });
  hub.start();
  onStatus({ status: 'connected' });
  t.hub = hub;
  /** Ein Bild zur Zeit at. game: GAME_STATE_-Name, menu: Pausenmenü offen. */
  t.frame = (at, sequence, { game = 'IN_GAME', menu = false, gear = 'DEPLOYED' } = {}) => {
    t.clock = at;
    const g = { state: `GAME_STATE_${game}` };
    if (menu) g.menu_open = true;
    onFrame({ header: { sequence }, game: g, vehicle: { state: { flight: { state: { gear: `VEHICLE_COMPONENT_DEPLOYMENT_STATE_${gear}` } } } } });
  };
  return t;
}

test('Hub stale: gleiche Bildnummer 5 s im Spiel -> stale, Stand bleibt, neue Nummer hebt sofort auf', async () => {
  const t = setup();
  try {
    t.frame(0, 1);
    for (let at = 100; at < 5000; at += 100) t.frame(at, 1);
    assert.equal(t.hub.snapshot().status, 'connected', 'knapp unter 5 s noch nicht');
    t.frame(5000, 1);
    const snap = t.hub.snapshot();
    assert.equal(snap.status, 'stale');
    assert.ok(snap.reason);
    assert.equal(snap.state['vehicle.gear'], 'deployed', 'letzter Wert bleibt stehen');
    assert.equal(snap.state['game.state'], 'inGame');
    assert.equal('frame.sequence' in snap.state, false, 'Bildnummer ist intern');
    t.frame(5050, 2);
    assert.equal(t.hub.snapshot().status, 'connected');
    assert.equal(t.hub.snapshot().reason, undefined);
  } finally {
    await t.hub.stop();
  }
});

test('Hub stale: im Menü, beim Laden und im Hauptmenü nie', async () => {
  for (const opt of [{ menu: true }, { game: 'LOADING' }, { game: 'FRONT_END' }]) {
    const t = setup();
    try {
      for (let at = 0; at <= 12000; at += 100) t.frame(at, 1, opt);
      assert.equal(t.hub.snapshot().status, 'connected', JSON.stringify(opt));
    } finally {
      await t.hub.stop();
    }
  }
});

test('Hub stale: Menü öffnen hebt stale sofort auf, auch bei gleicher Bildnummer', async () => {
  const t = setup();
  try {
    t.frame(0, 1);
    t.frame(5000, 1);
    assert.equal(t.hub.snapshot().status, 'stale');
    for (let at = 5100; at <= 15000; at += 100) {
      t.frame(at, 1, { menu: true });
      assert.equal(t.hub.snapshot().status, 'connected', `t=${at}`);
    }
  } finally {
    await t.hub.stop();
  }
});

test('Hub stale: Clients bekommen beim Wechsel sofort einen vollen Stand', async () => {
  const t = setup({ clients: 1 });
  try {
    t.frame(0, 1);
    t.frame(5000, 1);
    const full = t.sent.filter((m) => m.kind === 'full');
    assert.equal(full.at(-1).status, 'stale');
    assert.equal(full.at(-1).state['vehicle.gear'], 'deployed');
    t.frame(5100, 2);
    assert.equal(t.sent.filter((m) => m.kind === 'full').at(-1).status, 'connected');
    assert.ok(t.sent.every((m) => !('frame.sequence' in (m.state ?? m.changed ?? {}))));
  } finally {
    await t.hub.stop();
  }
});
