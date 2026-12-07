import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCoreSettings, sanitizeSettings, DEFAULT_SETTINGS, SettingsError } from '../dist/core/settings.js';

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
  assert.deepEqual(service.get(), { profile: 'live', label: 'LIVE', channelFolder: 'LIVE', dataVersion: '4.10', languagePack: 'standard', telemetry: { source: 'off' } });
  assert.deepEqual(moduleLayer(), { controls: { enabled: false, telemetry: { source: 'off' } } });
  assert.equal(existsSync(file), false);
});

test('kaputte Datei -> Standard, Datei bleibt unverändert', () => {
  seed('{kaputt');
  const { service } = make();
  assert.equal(service.get().profile, 'live');
  assert.equal(readFileSync(file, 'utf8'), '{kaputt');
});

test('ungültige Werte feldweise auf Standard', () => {
  const s = sanitizeSettings({
    version: 1,
    activeProfile: 'ptu',
    profiles: {
      ptu: { languagePack: 'starstrings', modules: { controls: { enabled: 'ja', driver: 'turbo', telemetry: { source: 'grpc', grpc: { port: '2942' } }, extra: 1 } } },
      live: { languagePack: 'starstrings' },
    },
  });
  assert.equal(s.activeProfile, 'ptu');
  assert.deepEqual(s.profiles.ptu, DEFAULT_SETTINGS.profiles.ptu);
  assert.equal(s.profiles.live.languagePack, 'starstrings');
  assert.deepEqual(sanitizeSettings({ version: 2, activeProfile: 'ptu' }), DEFAULT_SETTINGS);
  assert.deepEqual(sanitizeSettings('x'), DEFAULT_SETTINGS);
  assert.equal(sanitizeSettings({ version: 1, activeProfile: 'PU' }).activeProfile, 'live');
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
  assert.deepEqual(service.get().telemetry, { source: 'grpc', grpc: { port: 3000 } });
  assert.deepEqual(moduleLayer(), { controls: { enabled: true, driver: 'game-action', telemetry: { source: 'grpc', grpc: { port: 3000 } } } });
});

test('local.json-Schalter: Herkunft local', () => {
  const { service } = make({ localSwitches: { controls: true } });
  assert.deepEqual(service.profiles().profiles[0].modules.controls, { enabled: true, enabledSource: 'local', driver: 'keys', telemetry: { source: 'off' } });
  assert.equal(service.profiles().profiles[1].modules.controls.enabledSource, 'local');
});

test('Hub: Standard, Änderungen abgelehnt, Datei nicht gelesen', () => {
  seed({ version: 1, activeProfile: 'ptu', profiles: {} });
  const { service, moduleLayer } = createCoreSettings({ role: 'hub', file, localSwitches: {}, log });
  assert.equal(service.get().profile, 'live');
  assert.deepEqual(moduleLayer(), {});
  assert.throws(() => service.update('live', {}), SettingsError);
  assert.throws(() => service.switchProfile('ptu'), SettingsError);
});
