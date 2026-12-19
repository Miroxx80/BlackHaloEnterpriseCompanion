// Neustart im selben Prozess (Runner) und beim Profilwechsel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRunner } from '../dist/core/runner.js';
import { protectGame } from './helpers/startApp.mjs';

const newRunner = (hooks) => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-restart-'));
  return createRunner(
    protectGame({
      overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock' } } },
      dataRoot,
      localConfigPath: join(dataRoot, 'local.json'),
    }),
    hooks,
  );
};
const waitFor = async (fn, ms) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('Timeout');
};

test('Profilwechsel startet die App im selben Prozess neu', async () => {
  let started = 0;
  const runner = newRunner({ onStarted: () => started++ });
  const first = await runner.start();
  try {
    const ws = new WebSocket(`ws://127.0.0.1:${first.port}/ws`);
    await new Promise((r) => (ws.onopen = r));
    const closed = new Promise((r) => (ws.onclose = r));
    const post = () =>
      fetch(`http://127.0.0.1:${first.port}/api/settings/active`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ profile: 'ptu' }),
      });
    // zwei Klicks / zwei Geräte gleichzeitig; der zweite darf am schon stoppenden Server scheitern
    const [a] = await Promise.all([post(), post().catch(() => null)]);
    assert.equal((await a.json()).restart, true);
    await waitFor(() => runner.current() && runner.current() !== first, 10000);
    await closed; // alte WS-Verbindung wurde geschlossen
    const now = runner.current();
    const mods = await (await fetch(`http://127.0.0.1:${now.port}/api/modules`)).json();
    assert.equal(mods.profile.profile, 'ptu');
    assert.ok(mods.modules.filter((m) => m.id !== 'dev' && m.id !== 'controls').every((m) => m.state === 'running'), JSON.stringify(mods.modules));
    // Modul-Schalter gelten allgemein: Controls und Dev auch unter PTU standardmäßig aus
    assert.equal(mods.modules.find((m) => m.id === 'dev').state, 'disabled');
    assert.equal(mods.modules.find((m) => m.id === 'controls').state, 'disabled');

    // Das Modul "settings" sendet nach dem Neustart wieder (genau einmal, kein altes Abo)
    const ws2 = new WebSocket(`ws://127.0.0.1:${now.port}/ws`);
    const msgs = [];
    ws2.onmessage = (e) => msgs.push(JSON.parse(e.data));
    await new Promise((r) => (ws2.onopen = r));
    await waitFor(() => msgs.some((m) => m.type === 'core:hello'), 2000);
    const res = await fetch(`http://127.0.0.1:${now.port}/api/settings/profiles/live`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ languagePack: 'standard' }),
    });
    assert.equal(res.status, 200);
    await waitFor(() => msgs.some((m) => m.type === 'settings:changed'), 2000);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(msgs.filter((m) => m.type === 'settings:changed').length, 1);
    ws2.close();

    assert.equal(started, 2, 'genau ein Neustart');

  } finally {
    await runner.stop();
  }
});

test('Dev-Schalter (allgemein): Neustart, danach läuft das Dev-Modul', async () => {
  let started = 0;
  const runner = newRunner({ onStarted: () => started++ });
  const first = await runner.start();
  try {
    const base = (app) => `http://127.0.0.1:${app.port}`;
    const devState = async (app) => (await (await fetch(`${base(app)}/api/modules`)).json()).modules.find((m) => m.id === 'dev').state;
    assert.equal(await devState(first), 'disabled');
    const res = await fetch(`${base(first)}/api/settings/general`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ modules: { dev: { enabled: true } } }),
    });
    assert.equal((await res.json()).restart, true);
    await waitFor(() => runner.current() && runner.current() !== first, 10000);
    const now = runner.current();
    assert.equal(await devState(now), 'running');
    assert.equal((await fetch(`${base(now)}/api/dev`)).status, 200);
    assert.equal(started, 2);
  } finally {
    await runner.stop();
  }
});

test('runner.restart parallel: ein Neustart', async () => {
  let started = 0;
  const runner = newRunner({ onStarted: () => started++ });
  await runner.start();
  try {
    const [a, b] = await Promise.all([runner.restart(), runner.restart()]);
    assert.equal(a, b);
    assert.equal(runner.current(), a);
    assert.equal(started, 2);
  } finally {
    await runner.stop();
  }
  assert.equal(runner.current(), null);
});

test('bootId ändert sich durch einen Neustart', async () => {
  const runner = newRunner();
  const first = await runner.start();
  try {
    const a = (await (await fetch(`http://127.0.0.1:${first.port}/api/settings`)).json()).bootId;
    const next = await runner.restart();
    const b = (await (await fetch(`http://127.0.0.1:${next.port}/api/settings`)).json()).bootId;
    assert.notEqual(a, b);
  } finally {
    await runner.stop();
  }
});

test('restart nach stop startet nichts mehr', async () => {
  let started = 0;
  const runner = newRunner({ onStarted: () => started++ });
  await runner.start();
  await runner.stop();
  await runner.restart();
  assert.equal(runner.current(), null);
  assert.equal(started, 1);
});

test('stop während eines laufenden Neustarts endet gestoppt', async () => {
  let started = 0;
  const runner = newRunner({ onStarted: () => started++ });
  await runner.start();
  const r = runner.restart().catch(() => null);
  await runner.stop();
  await r;
  assert.equal(runner.current(), null);
  assert.equal(started <= 2, true);
});
