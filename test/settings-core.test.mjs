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

// Allgemeine Modul-Schalter (außer Controls), wie sie im Standard bei den Modulen ankommen
const SWITCHES = (over = {}) => ({ mining: { enabled: true }, navigation: { enabled: true }, pairing: { enabled: true }, status: { enabled: true }, dev: { enabled: false }, ...over });
const LIVE_DEFAULT_MODULES = { controls: { enabled: false, telemetry: { source: 'off' } }, ...SWITCHES() };

test('Standard ohne Datei: live, Controls und Dev aus, übrige Module an, nichts geschrieben', () => {
  const { service, moduleLayer } = make();
  assert.deepEqual(service.get(), { profile: 'live', label: 'LIVE', dataVersion: '4.10', languagePack: 'standard' });
  assert.deepEqual(moduleLayer(), LIVE_DEFAULT_MODULES);
  const general = service.profiles().general.modules;
  assert.deepEqual(Object.keys(general), ['controls', 'mining', 'navigation', 'pairing', 'status', 'dev'], 'jedes Modul außer den Einstellungen');
  assert.deepEqual(general.controls, { label: 'Controls', enabled: false, enabledSource: 'settings' });
  assert.deepEqual(general.navigation, { label: 'Sprunghilfen', enabled: true, enabledSource: 'settings' });
  assert.equal(existsSync(file), false);
});

test('kaputte Datei -> Standard, Datei bleibt unverändert', () => {
  seed('{kaputt');
  const { service } = make();
  assert.equal(service.get().profile, 'live');
  assert.equal(readFileSync(file, 'utf8'), '{kaputt');
});

// Standardwerte von PTU, wie sie bei den Modulen ankommen (Einstellungs-Schicht der Config). Controls an: Datei aus
// Version 1 mit aktivem Profil PTU, dort war Controls im Standard an (übernommen)
const PTU_DEFAULT_MODULES = { controls: { enabled: true, driver: 'game-action', telemetry: { source: 'grpc', grpc: { port: 2942 } } }, ...SWITCHES() };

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
  for (const raw of [{ version: 3, activeProfile: 'ptu' }, 'x', { version: 1, activeProfile: 'PU' }, { version: 2, activeProfile: 'PU' }]) {
    rmSync(join(file, '..'), { recursive: true, force: true });
    seed(raw);
    const { service, moduleLayer } = make();
    assert.equal(service.get().profile, 'live', JSON.stringify(raw));
    assert.deepEqual(moduleLayer(), LIVE_DEFAULT_MODULES, JSON.stringify(raw));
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
  // Modul-Schalter sind allgemein, nicht mehr je Profil (Dev seit 0.3.4, Controls seit 0.3.8)
  assert.throws(() => service.update('live', { modules: { dev: { enabled: true } } }), SettingsError);
  assert.throws(() => service.update('ptu', { modules: { dev: { enabled: false } } }), SettingsError);
  assert.throws(() => service.update('live', { modules: { controls: { enabled: true } } }), /unter „Allgemein“/);
  assert.throws(() => service.update('ptu', { modules: { controls: { enabled: false, driver: 'keys' } } }), SettingsError);
  assert.throws(() => service.update('xyz', {}), SettingsError);
  assert.equal(existsSync(file), false);
});

test('Datei speichert nur Nutzerwerte (kein driver nach Sprachpaket-Update)', () => {
  const { service } = make();
  service.update('ptu', { languagePack: 'standard' });
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(saved, { version: 2, activeProfile: 'live', profiles: { live: {}, ptu: { languagePack: 'standard' } } });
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

test('update am laufenden Profil: Treiber verlangt Neustart, anderes Profil und Sprachpaket nicht', () => {
  seed({ version: 2, activeProfile: 'ptu' });
  const { service } = make({ requestRestart: () => {} });
  assert.equal(service.update('live', { languagePack: 'starstrings' }).restart, false);
  assert.equal(service.update('ptu', { modules: { controls: { driver: 'keys' } } }).restart, true);
  // ohne Neustart-Zugang: nichts geplant
  assert.equal(make().service.update('ptu', { modules: { controls: { driver: 'game-action' } } }).restart, false);
});

test('laufendes Profil aus Datei: ptu', () => {
  seed({ version: 2, activeProfile: 'ptu', profiles: { ptu: { modules: { controls: { telemetry: { grpc: { port: 3000 } } } } } } });
  const { service, moduleLayer } = make();
  assert.equal(service.get().profile, 'ptu');
  // Version 2 ohne Schalter: Controls aus (Standard), Treiber und Telemetrie aus dem Profil
  assert.deepEqual(moduleLayer(), { controls: { enabled: false, driver: 'game-action', telemetry: { source: 'grpc', grpc: { port: 3000 } } }, ...SWITCHES() });
});

test('local.json-Schalter: Herkunft local, nicht mehr je Profil', () => {
  const { service } = make({ localSwitches: { controls: true, mining: false } });
  const view = service.profiles();
  assert.deepEqual(view.general.modules.controls, { label: 'Controls', enabled: true, enabledSource: 'local' });
  assert.deepEqual(view.general.modules.mining, { label: 'Mining', enabled: false, enabledSource: 'local' });
  assert.deepEqual(view.general.modules.dev, { label: 'Dev', enabled: false, enabledSource: 'settings' });
  assert.deepEqual(view.profiles[0].modules.controls, { driver: 'keys', telemetry: { source: 'off' } }, 'Controls je Profil nur noch Treiber und Telemetrie');
  assert.equal('dev' in view.profiles[0].modules, false);
});

test('Modul-Schalter (allgemein): speichert nur Nutzerwerte, Neustart nur bei Änderung, gilt in jedem Profil', async () => {
  let restarts = 0;
  const { service, moduleLayer } = make({ requestRestart: () => restarts++, restartDelayMs: 0 });
  const seen = [];
  service.onChange((p) => seen.push(p.profile));
  // gleicher Wert: gespeichert, kein Neustart
  assert.equal(service.updateGeneral({ modules: { dev: { enabled: false } } }).restart, false);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { version: 2, activeProfile: 'live', profiles: { live: {}, ptu: {} }, general: { modules: { dev: { enabled: false } } } });
  // mehrere auf einmal; ein geänderter Wert reicht für den Neustart (die Modul-Schicht liest erst der neue Start)
  assert.equal(service.updateGeneral({ modules: { dev: { enabled: true }, controls: { enabled: true }, mining: { enabled: false } } }).restart, true);
  assert.deepEqual(moduleLayer(), { controls: { enabled: true, telemetry: { source: 'off' } }, ...SWITCHES({ dev: { enabled: true }, mining: { enabled: false } }) });
  assert.deepEqual(service.profiles().general.modules.mining, { label: 'Mining', enabled: false, enabledSource: 'settings' });
  assert.deepEqual(seen, ['live', 'live'], 'Listener bekommen den neuen Stand');
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(saved.general, { modules: { controls: { enabled: true }, mining: { enabled: false }, dev: { enabled: true } } });
  assert.deepEqual(saved.profiles, { live: {}, ptu: {} }, 'nicht je Profil gespeichert');
  // andere Updates behalten die allgemeinen Werte
  service.update('ptu', { languagePack: 'standard' });
  service.switchProfile('ptu');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).general, saved.general);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(restarts, 1);
  // nach dem Neustart (neu eingelesen, jetzt PTU): gleiche Schalter, Controls mit dem PTU-Treiber
  const again = createCoreSettings({ role: 'companion', file, localSwitches: {}, log });
  assert.equal(again.service.get().profile, 'ptu');
  assert.deepEqual(again.moduleLayer(), { ...PTU_DEFAULT_MODULES, ...SWITCHES({ dev: { enabled: true }, mining: { enabled: false } }) });
  // wieder aus, ohne Neustart-Zugang
  assert.equal(again.service.updateGeneral({ modules: { dev: { enabled: false } } }).restart, false, 'ohne Neustart-Zugang');
  assert.deepEqual(again.moduleLayer().dev, { enabled: false });
});

test('Modul-Schalter (allgemein): ungültige Patches mit deutscher Meldung abgelehnt, nichts gespeichert', () => {
  const { service } = make({ requestRestart: () => {} });
  const bad = [
    [{ modules: { settings: { enabled: false } } }, /Einstellungen lassen sich nicht abschalten/],
    [{ modules: { gibtsnicht: { enabled: false } } }, /Unbekanntes Modul in modules: gibtsnicht/],
    [{ modules: { dev: { enabled: 'ja' } } }, /true oder false/],
    [{ modules: { dev: { foo: true } } }, /Unbekannte Einstellung in modules\.dev: foo/],
    [{ modules: { dev: true } }, /modules\.dev muss ein Objekt sein/],
    [{ modules: [] }, /modules muss ein Objekt sein/],
    [{ dev: { enabled: true } }, /Unbekannte Einstellung in Allgemein: dev/],
    [{ foo: 1 }, SettingsError],
    [[], SettingsError],
    ['x', SettingsError],
    [null, SettingsError],
  ];
  for (const [patch, want] of bad) assert.throws(() => service.updateGeneral(patch), want, JSON.stringify(patch));
  assert.equal(existsSync(file), false);
  assert.deepEqual(service.updateGeneral({}), { restart: false });
  assert.deepEqual(service.updateGeneral({ modules: {} }), { restart: false });
});

test('Modul-Schalter (allgemein): local.json legt fest, Wert wird gespeichert, kein Neustart', () => {
  let restarts = 0;
  const { service, moduleLayer } = make({ localSwitches: { dev: true, controls: false }, requestRestart: () => restarts++, restartDelayMs: 0 });
  assert.equal(service.updateGeneral({ modules: { dev: { enabled: false } } }).restart, false);
  assert.equal(service.updateGeneral({ modules: { dev: { enabled: true }, controls: { enabled: true } } }).restart, false);
  assert.deepEqual(service.profiles().general.modules.dev, { label: 'Dev', enabled: true, enabledSource: 'local' });
  assert.deepEqual(service.profiles().general.modules.controls, { label: 'Controls', enabled: false, enabledSource: 'local' });
  assert.deepEqual(moduleLayer().controls.enabled, true, 'gespeicherter Wert; local.json liegt in der Config darüber');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).general, { modules: { controls: { enabled: true }, dev: { enabled: true } } });
  // ein nicht festgelegtes Modul startet weiter neu
  assert.equal(service.updateGeneral({ modules: { mining: { enabled: false } } }).restart, true);
});

test('Übernahme aus Version 1: Dev aus general.dev oder je Profil', () => {
  const cases = [
    [{ live: { modules: { dev: { enabled: false } } }, ptu: { modules: { dev: { enabled: true } } } }, undefined, true],
    [{ live: { modules: { dev: { enabled: false } } }, ptu: { modules: { dev: { enabled: false } } } }, undefined, false],
    [{ live: { modules: { dev: { enabled: true } } } }, undefined, true],
    [{ live: { modules: { dev: { enabled: 'ja' } } } }, undefined, false],
    // allgemeiner Wert aus 0.3.4 bis 0.3.7 gewinnt
    [{ ptu: { modules: { dev: { enabled: true } } } }, { dev: { enabled: false } }, false],
    [{}, { dev: { enabled: true } }, true],
  ];
  for (const [profiles, general, want] of cases) {
    rmSync(join(file, '..'), { recursive: true, force: true });
    seed({ version: 1, activeProfile: 'live', profiles, ...(general ? { general } : {}) });
    const { service, moduleLayer } = make();
    assert.deepEqual(moduleLayer().dev, { enabled: want }, JSON.stringify(profiles));
    assert.deepEqual(service.profiles().general.modules.dev, { label: 'Dev', enabled: want, enabledSource: 'settings' });
  }
});

test('Übernahme aus Version 1: Controls nimmt den Wert, der im aktiven Profil galt', () => {
  const cases = [
    // [aktives Profil, Profile in der Datei, erwartet]
    ['live', {}, false], // Standard LIVE war aus
    ['ptu', {}, true], // Standard PTU war an
    ['live', { live: { modules: { controls: { enabled: true } } }, ptu: { modules: { controls: { enabled: false } } } }, true],
    ['ptu', { live: { modules: { controls: { enabled: true } } }, ptu: { modules: { controls: { enabled: false } } } }, false],
    ['ptu', { ptu: { modules: { controls: { enabled: 'ja' } } } }, true], // ungültig: damaliger Standard
    ['live', { ptu: { modules: { controls: { enabled: true } } } }, false], // nur das aktive Profil zählt
  ];
  for (const [active, profiles, want] of cases) {
    rmSync(join(file, '..'), { recursive: true, force: true });
    seed({ version: 1, activeProfile: active, profiles });
    const infos = [];
    const { service, moduleLayer } = make({ log: { ...log, info: (m) => infos.push(m) } });
    const what = `${active} ${JSON.stringify(profiles)}`;
    assert.equal(moduleLayer().controls.enabled, want, what);
    assert.deepEqual(service.profiles().general.modules.controls, { label: 'Controls', enabled: want, enabledSource: 'settings' }, what);
    assert.ok(infos.some((m) => /Controls: Schalter des aktiven Profils/.test(m)), what);
    // gilt danach in jedem Profil, auch nach einem Profilwechsel
    service.switchProfile(active === 'live' ? 'ptu' : 'live');
    const again = make();
    assert.equal(again.moduleLayer().controls.enabled, want, `${what} nach Wechsel`);
  }
  // local.json zählt bei der Übernahme nicht (gilt ohnehin weiter darüber)
  rmSync(join(file, '..'), { recursive: true, force: true });
  seed({ version: 1, activeProfile: 'ptu' });
  const { service, moduleLayer } = make({ localSwitches: { controls: false } });
  assert.equal(moduleLayer().controls.enabled, true);
  assert.deepEqual(service.profiles().general.modules.controls, { label: 'Controls', enabled: false, enabledSource: 'local' });
});

test('Übernahme aus Version 1: beim nächsten Speichern Version 2, nur noch "general.modules"', () => {
  seed({ version: 1, activeProfile: 'ptu', profiles: { live: { languagePack: 'starstrings', modules: { dev: { enabled: true }, controls: { enabled: true } } }, ptu: { modules: { controls: { enabled: false, driver: 'keys' } } } }, general: { dev: { enabled: false } } });
  const { service } = make();
  service.update('live', { languagePack: 'standard' });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {
    version: 2,
    activeProfile: 'ptu',
    profiles: { live: { languagePack: 'standard' }, ptu: { modules: { controls: { driver: 'keys' } } } },
    general: { modules: { controls: { enabled: false }, dev: { enabled: false } } },
  });
  // Version 2 wird nicht noch einmal übernommen: alter Schalter je Profil und general.dev zählen nicht mehr
  rmSync(join(file, '..'), { recursive: true, force: true });
  seed({ version: 2, activeProfile: 'ptu', profiles: { ptu: { modules: { controls: { enabled: true }, dev: { enabled: true } } } }, general: { dev: { enabled: true } } });
  const infos = [];
  const v2 = make({ log: { ...log, info: (m) => infos.push(m) } });
  assert.equal(v2.moduleLayer().controls.enabled, false);
  assert.equal(v2.moduleLayer().dev.enabled, false);
  assert.deepEqual(infos, []);
});

test('Hub: Standard, Änderungen abgelehnt, Datei nicht gelesen', () => {
  seed({ version: 1, activeProfile: 'ptu', profiles: {} });
  const { service, moduleLayer } = createCoreSettings({ role: 'hub', file, localSwitches: {}, log });
  assert.equal(service.get().profile, 'live');
  assert.deepEqual(moduleLayer(), {});
  assert.throws(() => service.update('live', {}), SettingsError);
  assert.throws(() => service.switchProfile('ptu'), SettingsError);
  assert.throws(() => service.updateGeneral({ modules: { dev: { enabled: true } } }), SettingsError);
});
