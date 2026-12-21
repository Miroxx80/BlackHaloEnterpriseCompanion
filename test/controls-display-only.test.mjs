// Anzeigen, Warnlampen und Layout-Wechsel zeigen nur an: Sie lösen beim Spiel nie eine Aktion aus.
// Ganzer Weg mit lokalem Testspiel, Treiber game-action und offizieller Telemetrie (PTU).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from './helpers/startApp.mjs';
import { startFakeGame } from './helpers/fakeGame.mjs';
import { deckTemplate, withDeckApp } from './helpers/deckApp.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`until: Zeit abgelaufen (${what})`);
    await sleep(25);
  }
}

const LAMPS = ['pwr', 'wpn', 'thr', 'shld', 'cool', 'qdrv', 'radr', 'prox', 'hit', 'misl'];
const LEVELS = ['NOMINAL', 'OFF', 'MINOR_FLASHING', 'MINOR_ON', 'MAJOR_FLASHING', 'MAJOR_ON'];

/** Jedes Bild anders: Lampen laufen durch alle Zustände, Tempo und Schiff wechseln. */
const frame = (i) => ({
  header: { sequence: i + 1 },
  game: { state: 'GAME_STATE_IN_GAME' },
  vehicle: {
    state: {
      class_name: Math.floor(i / 5) % 2 ? 'AEGS_Gladius' : 'MISC_Prospector',
      flight: { instruments: { speed: i } },
      annunciators: Object.fromEntries(LAMPS.map((l, n) => [l, `ANNUNCIATOR_STATE_${LEVELS[(i + n) % LEVELS.length]}`])),
    },
  },
});

const LAYOUT = {
  version: 2,
  items: [
    { type: 'panel', id: 'warnings' },
    { type: 'gauge', id: 'tempo', label: 'Tempo', field: 'vehicle.speed' },
    { type: 'button', id: 'licht', label: 'Licht', key: 'l', action: 'v_lights' },
  ],
};

test('Telemetrie mit allen Warnlampen und Layout-Wechsel: das Spiel bekommt keine Aktion, erst ein Knopfdruck', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-display-'));
  mkdirSync(join(dataRoot, 'core'), { recursive: true });
  writeFileSync(join(dataRoot, 'core', 'settings.json'), JSON.stringify({
    version: 2, activeProfile: 'ptu', profiles: {}, general: { modules: { controls: { enabled: true } } },
  }));
  const game = await startFakeGame({ frame, actions: [{ action_name: 'v_lights', category: 'x', holdable: false }] });
  let app;
  let ws;
  try {
    app = await startApp({
      overrides: {
        server: { host: '127.0.0.1', port: 0 },
        modules: { controls: { driver: 'game-action', telemetry: { source: 'grpc', passphraseAuto: false, grpc: { port: game.port, passphraseAuto: false } } } },
      },
      dataRoot,
      localConfigPath: join(dataRoot, 'local.json'),
      requestRestart: () => {},
    });
    const api = (p, method = 'GET', body) => fetch(`http://127.0.0.1:${app.port}/api/controls${p}`, {
      method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    const { rev, driver } = await (await api('/layout')).json();
    assert.equal(driver, 'game-action');
    const saved = await api('/layout', 'PUT', { layout: LAYOUT, rev });
    assert.equal(saved.status, 200, await saved.text());
    const made = await api('/layouts', 'POST', { name: 'Mining', layout: LAYOUT });
    const second = await made.json();
    assert.equal(made.status, 200, JSON.stringify(second));
    const preset = second.preset ?? second.presets.find((p) => p.name === 'Mining').id;

    const msgs = [];
    ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
    ws.onmessage = (e) => msgs.push(JSON.parse(e.data));
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

    // Alle schweren Zustände müssen wirklich angekommen sein, sonst beweist der Test nichts
    const seen = new Set();
    let switches = 0;
    await until(async () => {
      const snap = await (await api('/telemetry')).json();
      for (const [l, s] of Object.entries(snap.state['vehicle.annunciators'] ?? {})) seen.add(`${l}:${s}`);
      // Wie der automatische Wechsel: nur das andere Layout holen
      const r = await api(`/layout?preset=${encodeURIComponent(switches++ % 2 ? preset : 'standard')}`);
      assert.equal(r.status, 200);
      return LAMPS.every((l) => seen.has(`${l}:majorOn`) && seen.has(`${l}:majorFlashing`));
    }, 'alle Lampen schwer', 15000);
    assert.ok(switches >= 2);
    assert.ok(msgs.some((m) => m.type === 'controls:telemetry'), 'Telemetrie kam bei den Geräten an');

    // Anzeige und Panel lassen sich auch nicht drücken
    for (const id of ['tempo', 'warnings']) assert.equal((await api(`/press/${id}`, 'POST')).status, 404, id);
    await sleep(200);
    assert.deepEqual(game.triggers, [], 'Anzeigen lösen nichts aus');
    assert.equal(game.calls.some((c) => c.method === 'TriggerGameAction'), false);
    assert.equal(msgs.some((m) => m.type === 'controls:pressed'), false);

    // Gegenprobe: ein echter Druck kommt an
    const pressed = await api('/press/licht', 'POST');
    assert.equal(pressed.status, 200, await pressed.text());
    assert.deepEqual(game.triggers, [{ action_name: 'v_lights' }]);
  } finally {
    ws?.close();
    await app?.stop();
    await game.close();
  }
});

test('Oberfläche: Anzeige, Warnlampen und Telemetrie-Ansicht enthalten keinen Weg zum Drücken oder Senden', () => {
  for (const name of ['gauge.js', 'telemetryPanels.js', 'telemetryView.js']) {
    const code = readFileSync(new URL(`../src/modules/controls/ui/${name}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(code, /\bpress\w*\(|\bfetch\(|\bapi\b|\bsend\(|WebSocket|\.click\(/, name);
  }
});

test('Deck: Zeichnen, Verlauf, Form und Auto-Seite enthalten keinen Weg zum Drücken oder Senden', () => {
  const pure = ['draw', 'tiles', 'instruments', 'fields', 'history', 'names', 'shape', 'view', 'edit'].map((n) => `deck/${n}.js`);
  for (const name of [...pure, 'autoSwitch.js']) {
    const code = readFileSync(new URL(`../src/modules/controls/ui/${name}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(code, /\bpress\(|\bonPress\b|\bfetch\(|\bapi\b|\bsend\(|WebSocket|\.click\(/, name);
  }
});

test('Deck mit wechselnder Telemetrie, Seiten und Raster: das Spiel bekommt keine Aktion', async () => {
  const { layout } = deckTemplate();
  await withDeckApp(async ({ game, create, connect }) => {
    const { preset } = await create('Deck', layout);
    const c = await connect();
    for (const grid of ['xl', 'compact']) for (const { id } of layout.pages) c.send('deck-view', { preset, page: id, grid });
    c.send('deck-view', null);
    await until(() => c.of('telemetry').length > 20, 'Telemetrie');
    assert.deepEqual(game.triggers, []);
  }, { telemetry: 'grpc', game: { frame, intervalMs: 20 } });
});
