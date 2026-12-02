// Profil-Ebene in der Config: settings.json -> Profil-Werte kommen bei den Modulen an.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../dist/core/app.js';

const opts = (dataRoot, extra = {}) => ({
  overrides: { server: { host: '127.0.0.1', port: 0 }, ...extra },
  dataRoot,
  localConfigPath: join(dataRoot, 'local.json'),
});
const newRoot = () => mkdtempSync(join(tmpdir(), 'bh-settings-'));
const writeSettings = (dataRoot, obj, raw) => {
  mkdirSync(join(dataRoot, 'core'), { recursive: true });
  writeFileSync(join(dataRoot, 'core', 'settings.json'), raw ?? JSON.stringify(obj));
};
const modules = async (app) => (await fetch(`http://127.0.0.1:${app.port}/api/modules`)).json();
const controls = (mods) => mods.modules.find((m) => m.id === 'controls');

function hello(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const t = setTimeout(() => reject(new Error('Timeout auf core:hello')), 2000);
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === 'core:hello') {
        clearTimeout(t);
        ws.close();
        resolve(msg.payload);
      }
    };
    ws.onerror = () => reject(new Error('WS-Fehler'));
  });
}

async function withApp(o, fn) {
  const app = await startApp(o);
  try {
    await fn(app);
  } finally {
    await app.stop();
  }
}

test('ohne settings.json: wie heute (live, Controls aus, keine Datei)', async () => {
  const dataRoot = newRoot();
  await withApp(opts(dataRoot), async (app) => {
    const mods = await modules(app);
    assert.equal(controls(mods).state, 'disabled');
    assert.equal(mods.profile.profile, 'live');
    assert.equal((await hello(app.port)).modules !== undefined, true);
    assert.equal((await hello(app.port)).profile.profile, 'live');
  });
  assert.equal(existsSync(join(dataRoot, 'core', 'settings.json')), false);
});

test('Profil ptu: Werte kommen bei Controls an (Treiber keys -> läuft)', async () => {
  const dataRoot = newRoot();
  writeSettings(dataRoot, { version: 1, activeProfile: 'ptu', profiles: { ptu: { languagePack: 'standard', modules: { controls: { enabled: true, driver: 'keys', telemetry: { source: 'off' } } } } } });
  await withApp(opts(dataRoot), async (app) => {
    const mods = await modules(app);
    assert.equal(controls(mods).state, 'running');
    assert.equal(mods.profile.profile, 'ptu');
    assert.equal(mods.profile.telemetry.source, 'off');
    const b = await (await fetch(`http://127.0.0.1:${app.port}/api/controls/buttons`)).json();
    assert.equal(b.driver, 'mock');
  });
});

test('Profil ptu mit Standardwerten: Controls läuft mit Treiber keys', async () => {
  const dataRoot = newRoot();
  writeSettings(dataRoot, { version: 1, activeProfile: 'ptu' });
  await withApp(opts(dataRoot), async (app) => {
    assert.equal(controls(await modules(app)).state, 'running');
  });
});

test('Profil ptu mit Treiber game-action (noch nicht eingebaut): Controls meldet klar, warum es nicht startet', async () => {
  const dataRoot = newRoot();
  writeSettings(dataRoot, { version: 1, activeProfile: 'ptu', profiles: { ptu: { modules: { controls: { driver: 'game-action' } } } } });
  await withApp(opts(dataRoot), async (app) => {
    const c = controls(await modules(app));
    assert.equal(c.state, 'failed');
    assert.match(c.error, /game-action/);
  });
});

test('local.json überstimmt das Profil', async () => {
  const dataRoot = newRoot();
  writeSettings(dataRoot, { version: 1, activeProfile: 'ptu', profiles: { ptu: { modules: { controls: { driver: 'keys' } } } } });
  writeFileSync(join(dataRoot, 'local.json'), JSON.stringify({ modules: { controls: { enabled: false } } }));
  await withApp(opts(dataRoot), async (app) => {
    assert.equal(controls(await modules(app)).state, 'disabled');
  });
});

test('Overrides gewinnen weiter (Tests bleiben steuerbar)', async () => {
  const dataRoot = newRoot();
  writeSettings(dataRoot, { version: 1, activeProfile: 'ptu' });
  await withApp(opts(dataRoot, { modules: { controls: { driver: 'mock' } } }), async (app) => {
    assert.equal(controls(await modules(app)).state, 'running');
  });
});

test('kaputte settings.json: Start wie heute', async () => {
  const dataRoot = newRoot();
  writeSettings(dataRoot, null, '{kaputt');
  await withApp(opts(dataRoot), async (app) => {
    const mods = await modules(app);
    assert.equal(controls(mods).state, 'disabled');
    assert.equal(mods.profile.profile, 'live');
  });
});

test('Hub: keine Profil-Ebene, profile null', async () => {
  const dataRoot = newRoot();
  writeSettings(dataRoot, { version: 1, activeProfile: 'ptu' });
  await withApp(opts(dataRoot, { role: 'hub' }), async (app) => {
    const mods = await modules(app);
    assert.equal(mods.profile, null);
    assert.equal(mods.role, 'hub');
  });
});
