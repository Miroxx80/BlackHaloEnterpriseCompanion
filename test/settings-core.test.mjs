import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCoreSettings, SettingsError } from '../dist/core/settings.js';

const log = { debug() {}, info() {}, warn() {}, error() {} };
let file;
beforeEach(() => {
  file = join(mkdtempSync(join(tmpdir(), 'bh-settings-')), 'core', 'settings.json');
});
const make = (extra = {}) => createCoreSettings({ role: 'companion', file, localSwitches: {}, log, ...extra });
const seed = (obj) => {
  mkdirSync(join(file, '..'));
  writeFileSync(file, typeof obj === 'string' ? obj : JSON.stringify(obj));
};

test('Standard ohne Datei: live wie heute, nichts geschrieben', () => {
  const { service, moduleLayer } = make();
  assert.deepEqual(service.get(), { profile: 'live', label: 'LIVE', dataVersion: '4.10', languagePack: 'standard' });
  assert.deepEqual(moduleLayer(), { controls: { enabled: false, telemetry: { source: 'off' } }, dev: { enabled: false } });
  assert.equal(existsSync(file), false);
});

test('kaputte Datei -> Standard, Datei bleibt unverändert', () => {
  seed('{kaputt');
  const { service } = make();
  assert.equal(service.get().profile, 'live');
  assert.equal(readFileSync(file, 'utf8'), '{kaputt');
});

// Standardwerte von PTU, wie sie bei den Modulen ankommen (Profil-Schicht der Config)
const PTU_DEFAULT_MODULES = { controls: { enabled: true, driver: 'game-action', telemetry: { source: 'grpc', grpc: { port: 2942 } } }, dev: { enabled: false } };

test('ungültige Werte feldweise auf Standard', () => {
  seed({
    version: 1,
    activeProfile: 'ptu',
    profiles: {
      ptu: {
        languagePack: 'starstrings',
        modules: { controls: { enabled: 'ja', driver: 'turbo', telemetry: { source: 'mock', grpc: { port: '2942' } }, extra: 1 }, dev: { enabled: 'ja' } },
      },
      live: { languagePack: 'starstrings' },
    },
  });
  const warned = [];
  const { service, moduleLayer } = make({ log: { ...log, warn: (m) => warned.push(m) } });
  assert.equal(service.get().profile, 'ptu');
  assert.deepEqual(moduleLayer(), PTU_DEFAULT_MODULES, 'die frühere Testquelle "mock" gibt es nicht mehr: Standard grpc');
  assert.ok(warned.some((m) => /mock/.test(m) && /game-action/.test(m)), 'Hinweis im Log: frühere Testquelle, Befehle gehen wieder ans Spiel');
  const [live, ptu] = service.profiles().profiles;
  assert.equal(ptu.languagePack, 'standard');
  assert.equal(live.languagePack, 'starstrings');
});

test('Datei mit anderer Version, kein Objekt oder unbekanntes Profil -> Standard', () => {
  for (const raw of [{ version: 2, activeProfile: 'ptu' }, 'x', { version: 1, activeProfile: 'PU' }]) {
    rmSync(join(file, '..'), { recursive: true, force: true });
    seed(raw);
    const { service, moduleLayer } = make();
    assert.equal(service.get().profile, 'live', JSON.stringify(raw));
    assert.deepEqual(moduleLayer(), { controls: { enabled: false, telemetry: { source: 'off' } }, dev: { enabled: false } }, JSON.stringify(raw));
  }
});

test('update: PTU + StarStrings abgelehnt, nichts gespeichert', () => {
  const { service } = make();
  assert.throws(() => service.update('ptu', { languagePack: 'starstrings' }), SettingsError);
  assert.equal(existsSync(file), false);
});

test('update: LIVE-Sprachpaket ohne Neustart, Listener bekommt neuen Stand, atomar gespeichert', () => {
  const { service } = make();
  const seen = [];
  service.onChange((p) => seen.push(p.languagePack));
  const r = service.update('live', { languagePack: 'starstrings' });
  assert.equal(r.restart, false);
  assert.deepEqual(seen, ['starstrings']);
  assert.equal(service.get().languagePack, 'starstrings');
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).profiles.live.languagePack, 'starstrings');
  assert.equal(existsSync(file + '.tmp'), false);
});

test('update: Port/Treiber/unbekannte Schlüssel geprüft', () => {
  const { service } = make();
  for (const patch of [
    { modules: { controls: { telemetry: { grpc: { port: 0 } } } } },
    { modules: { controls: { telemetry: { grpc: { port: 70000 } } } } },
    { modules: { controls: { telemetry: { grpc: { port: 'abc' } } } } },
    { foo: 1 },
  ]) assert.throws(() => service.update('ptu', patch), SettingsError);
  assert.throws(() => service.update('live', { modules: { controls: { driver: 'game-action' } } }), SettingsError);
  assert.throws(() => service.update('live', { modules: { controls: { telemetry: { source: 'grpc' } } } }), SettingsError);
  assert.throws(() => service.update('ptu', { modules: { controls: { telemetry: { source: 'mock' } } } }), SettingsError, 'keine Testquelle mehr');
  // Dev-Schalter ist allgemein, nicht mehr je Profil
  assert.throws(() => service.update('live', { modules: { dev: { enabled: true } } }), SettingsError);
  assert.throws(() => service.update('ptu', { modules: { dev: { enabled: false } } }), SettingsError);
  assert.throws(() => service.update('xyz', {}), SettingsError);
  assert.equal(existsSync(file), false);
});

test('Datei speichert nur Nutzerwerte (kein driver nach Sprachpaket-Update)', () => {
  const { service } = make();
  service.update('ptu', { languagePack: 'standard' });
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(saved, { version: 1, activeProfile: 'live', profiles: { live: {}, ptu: { languagePack: 'standard' } } });
  assert.equal(JSON.stringify(saved).includes('driver'), false);
  // geänderter Standard greift trotz vorhandener Datei: fehlende Felder kommen aus dem Code
  const again = createCoreSettings({ role: 'companion', file, localSwitches: {}, log });
  assert.equal(again.service.profiles().profiles[1].modules.controls.driver, 'game-action');
});

test('Schreibfehler: Error, Zustand im Speicher unverändert', () => {
  const { service } = make();
  mkdirSync(file, { recursive: true }); // Zieldatei ist ein Verzeichnis -> rename schlägt fehl
  assert.throws(() => service.update('live', { languagePack: 'starstrings' }), (e) => e instanceof Error && !(e instanceof SettingsError));
  assert.equal(service.get().languagePack, 'standard');
});

test('switchProfile: speichert, fordert genau einen Neustart an', async () => {
  let calls = 0;
  const { service } = make({ requestRestart: () => calls++, restartDelayMs: 0 });
  assert.deepEqual(service.switchProfile('ptu'), { restart: true });
  assert.deepEqual(service.switchProfile('ptu'), { restart: true });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls, 1);
  assert.equal(service.get().profile, 'live', 'läuft bis zum Neustart mit dem alten Profil');
  assert.equal(service.profiles().active, 'ptu');
  assert.equal(service.profiles().running, 'live');
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).activeProfile, 'ptu');
  assert.throws(() => service.switchProfile('xyz'), SettingsError);
});

test('switchProfile ohne requestRestart: gespeichert, restart false', () => {
  const { service } = make();
  assert.deepEqual(service.switchProfile('ptu'), { restart: false });
  assert.equal(service.profiles().restartAvailable, false);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).activeProfile, 'ptu');
});

test('update am laufenden Profil: Controls-Schalter verlangt Neustart, anderes Profil nicht', () => {
  const { service } = make({ requestRestart: () => {} });
  assert.equal(service.update('live', { modules: { controls: { enabled: true } } }).restart, true);
  assert.equal(service.update('ptu', { modules: { controls: { enabled: false } } }).restart, false);
  // ohne Neustart-Zugang: nichts geplant
  assert.equal(make().service.update('live', { modules: { controls: { enabled: false } } }).restart, false);
});

test('laufendes Profil aus Datei: ptu', () => {
  seed({ version: 1, activeProfile: 'ptu', profiles: { ptu: { modules: { controls: { telemetry: { grpc: { port: 3000 } } } } } } });
  const { service, moduleLayer } = make();
  assert.equal(service.get().profile, 'ptu');
  assert.deepEqual(moduleLayer(), { controls: { enabled: true, driver: 'game-action', telemetry: { source: 'grpc', grpc: { port: 3000 } } }, dev: { enabled: false } });
});

test('local.json-Schalter: Herkunft local', () => {
  const { service } = make({ localSwitches: { controls: true } });
  assert.deepEqual(service.profiles().profiles[0].modules.controls, { enabled: true, enabledSource: 'local', driver: 'keys', telemetry: { source: 'off' } });
  assert.equal(service.profiles().profiles[1].modules.controls.enabledSource, 'local');
  assert.deepEqual(service.profiles().general.dev, { enabled: false, enabledSource: 'settings' });
  const dev = make({ localSwitches: { dev: true } }).service.profiles();
  assert.deepEqual(dev.general.dev, { enabled: true, enabledSource: 'local' });
  assert.equal('dev' in dev.profiles[0].modules, false, 'nicht mehr je Profil');
});

test('Dev-Modul (allgemein): Standard aus, Schalter speichert nur den Nutzerwert, Neustart nur bei Änderung', async () => {
  let restarts = 0;
  const { service, moduleLayer } = make({ requestRestart: () => restarts++, restartDelayMs: 0 });
  const seen = [];
  service.onChange((p) => seen.push(p.profile));
  assert.deepEqual(service.profiles().general, { dev: { enabled: false, enabledSource: 'settings' } });
  assert.deepEqual(moduleLayer().dev, { enabled: false });
  // gleicher Wert: gespeichert, kein Neustart
  assert.equal(service.updateGeneral({ dev: { enabled: false } }).restart, false);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { version: 1, activeProfile: 'live', profiles: { live: {}, ptu: {} }, general: { dev: { enabled: false } } });
  // an: Neustart (die Modul-Schicht der Config liest erst der neue Start)
  assert.equal(service.updateGeneral({ dev: { enabled: true } }).restart, true);
  assert.deepEqual(moduleLayer().dev, { enabled: true });
  assert.deepEqual(service.profiles().general.dev, { enabled: true, enabledSource: 'settings' });
  assert.deepEqual(seen, ['live', 'live'], 'Listener bekommen den neuen Stand');
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(saved.general, { dev: { enabled: true } });
  assert.deepEqual(saved.profiles, { live: {}, ptu: {} }, 'nicht je Profil gespeichert');
  // andere Updates behalten den allgemeinen Wert
  service.update('ptu', { languagePack: 'standard' });
  service.switchProfile('ptu');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).general, { dev: { enabled: true } });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(restarts, 1);
  // nach dem Neustart (neu eingelesen, jetzt PTU): an, unabhängig vom Profil
  const again = createCoreSettings({ role: 'companion', file, localSwitches: {}, log });
  assert.equal(again.service.get().profile, 'ptu');
  assert.deepEqual(again.moduleLayer().dev, { enabled: true });
  assert.equal(again.service.profiles().general.dev.enabled, true);
  // wieder aus
  assert.equal(again.service.updateGeneral({ dev: { enabled: false } }).restart, false, 'ohne Neustart-Zugang');
  assert.deepEqual(again.moduleLayer().dev, { enabled: false });
});

test('Dev-Modul (allgemein): ungültige Patches abgelehnt, nichts gespeichert', () => {
  const { service } = make({ requestRestart: () => {} });
  for (const patch of [{ dev: { enabled: 'ja' } }, { dev: { foo: true } }, { dev: true }, { foo: 1 }, { dev: { enabled: true }, modules: {} }, [], 'x', null]) {
    assert.throws(() => service.updateGeneral(patch), SettingsError, JSON.stringify(patch));
  }
  assert.equal(existsSync(file), false);
  assert.deepEqual(service.updateGeneral({}), { restart: false });
});

test('Dev-Modul (allgemein): local.json legt fest, Wert wird gespeichert, kein Neustart', () => {
  let restarts = 0;
  const { service, moduleLayer } = make({ localSwitches: { dev: true }, requestRestart: () => restarts++, restartDelayMs: 0 });
  assert.equal(service.updateGeneral({ dev: { enabled: false } }).restart, false);
  assert.equal(service.updateGeneral({ dev: { enabled: true } }).restart, false);
  assert.deepEqual(service.profiles().general.dev, { enabled: true, enabledSource: 'local' });
  assert.deepEqual(moduleLayer().dev, { enabled: true }, 'gespeicherter Wert; local.json liegt in der Config darüber');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).general, { dev: { enabled: true } });
});

test('Dev-Modul: Übernahme aus dem früheren Schalter je Profil', () => {
  const cases = [
    [{ live: { modules: { dev: { enabled: false } } }, ptu: { modules: { dev: { enabled: true } } } }, undefined, true],
    [{ live: { modules: { dev: { enabled: false } } }, ptu: { modules: { dev: { enabled: false } } } }, undefined, false],
    [{ live: { modules: { dev: { enabled: true } } } }, undefined, true],
    [{ live: { modules: { dev: { enabled: 'ja' } } } }, undefined, false],
    // vorhandener allgemeiner Wert gewinnt
    [{ ptu: { modules: { dev: { enabled: true } } } }, { dev: { enabled: false } }, false],
  ];
  for (const [profiles, general, want] of cases) {
    rmSync(join(file, '..'), { recursive: true, force: true });
    seed({ version: 1, activeProfile: 'live', profiles, ...(general ? { general } : {}) });
    const { service, moduleLayer } = make();
    assert.deepEqual(moduleLayer().dev, { enabled: want }, JSON.stringify(profiles));
    assert.deepEqual(service.profiles().general.dev, { enabled: want, enabledSource: 'settings' });
  }
  // beim nächsten Speichern: nur noch "general", kein dev je Profil
  rmSync(join(file, '..'), { recursive: true, force: true });
  seed({ version: 1, activeProfile: 'live', profiles: { live: { languagePack: 'starstrings', modules: { dev: { enabled: true }, controls: { enabled: true } } } } });
  const { service } = make();
  service.update('live', { languagePack: 'standard' });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {
    version: 1,
    activeProfile: 'live',
    profiles: { live: { languagePack: 'standard', modules: { controls: { enabled: true } } }, ptu: {} },
    general: { dev: { enabled: true } },
  });
});

test('Hub: Standard, Änderungen abgelehnt, Datei nicht gelesen', () => {
  seed({ version: 1, activeProfile: 'ptu', profiles: {} });
  const { service, moduleLayer } = createCoreSettings({ role: 'hub', file, localSwitches: {}, log });
  assert.equal(service.get().profile, 'live');
  assert.deepEqual(moduleLayer(), {});
  assert.throws(() => service.update('live', {}), SettingsError);
  assert.throws(() => service.switchProfile('ptu'), SettingsError);
  assert.throws(() => service.updateGeneral({ dev: { enabled: true } }), SettingsError);
});
