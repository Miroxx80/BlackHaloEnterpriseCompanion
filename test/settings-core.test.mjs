import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../dist/core/config.js';
import { createCoreSettings, isGameDir, SettingsError } from '../dist/core/settings.js';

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
const SWITCHES = (over = {}) => ({ mining: { enabled: true }, 'mining-location': { enabled: true }, blueprints: { enabled: true }, navigation: { enabled: true }, pairing: { enabled: true }, status: { enabled: true }, dev: { enabled: false }, ...over });
// Standardwerte von Controls, für LIVE und PTU gleich
const GRPC = (over = {}) => ({ port: 2942, passphraseAuto: true, ...over });
const CONTROLS = (over = {}) => ({ enabled: false, driver: 'game-action', telemetry: { source: 'grpc', grpc: GRPC() }, ...over });
const DEFAULT_MODULES = { controls: CONTROLS(), ...SWITCHES() };

test('Standard ohne Datei: live, Controls und Dev aus, übrige Module an, nichts geschrieben', () => {
  const { service, moduleLayer } = make();
  assert.deepEqual(service.get(), { profile: 'live', label: 'LIVE', dataVersion: '5.0', languagePack: 'standard' });
  assert.deepEqual(moduleLayer(), DEFAULT_MODULES);
  const general = service.profiles().general.modules;
  assert.deepEqual(Object.keys(general), ['controls', 'mining', 'mining-location', 'blueprints', 'navigation', 'pairing', 'status', 'dev'], 'jedes Modul außer den Einstellungen');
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

// Controls an: Datei aus Version 1 mit aktivem Profil PTU, dort war Controls im Standard an (übernommen)
const PTU_DEFAULT_MODULES = { controls: CONTROLS({ enabled: true }), ...SWITCHES() };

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
  assert.ok(warned.some((m) => /mock/.test(m) && /game-action/.test(m) && !/PTU/.test(m)), 'Hinweis im Log: frühere Testquelle, Befehle gehen wieder ans Spiel');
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
    assert.deepEqual(moduleLayer(), DEFAULT_MODULES, JSON.stringify(raw));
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
  for (const id of ['live', 'ptu']) {
    assert.throws(() => service.update(id, { modules: { controls: { driver: 'windows' } } }), SettingsError);
    assert.throws(() => service.update(id, { modules: { controls: { telemetry: { source: 'mock' } } } }), SettingsError, 'keine Testquelle mehr');
  }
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
  assert.deepEqual(moduleLayer(), { controls: CONTROLS({ telemetry: { source: 'grpc', grpc: GRPC({ port: 3000 }) } }), ...SWITCHES() });
});

test('local.json-Schalter: Herkunft local, nicht mehr je Profil', () => {
  const { service } = make({ localSwitches: { controls: true, mining: false } });
  const view = service.profiles();
  assert.deepEqual(view.general.modules.controls, { label: 'Controls', enabled: true, enabledSource: 'local' });
  assert.deepEqual(view.general.modules.mining, { label: 'Mining', enabled: false, enabledSource: 'local' });
  assert.deepEqual(view.general.modules.dev, { label: 'Dev', enabled: false, enabledSource: 'settings' });
  assert.deepEqual(view.profiles[0].modules.controls, { driver: 'game-action', telemetry: { source: 'grpc', grpc: { port: 2942, passphraseSet: false, passphraseAuto: true, gameDir: null } } }, 'Controls je Profil nur noch Treiber und Telemetrie');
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
  assert.deepEqual(moduleLayer(), { controls: CONTROLS({ enabled: true }), ...SWITCHES({ dev: { enabled: true }, mining: { enabled: false } }) });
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

// --- LIVE auf 5.0 ---
test('LIVE und PTU: gleiche Spielversion, Treiber und Quellen; StarStrings nur unter LIVE', () => {
  const [live, ptu] = make().service.profiles().profiles;
  const pick = ({ dataVersion, drivers, telemetrySources, modules }) => ({ dataVersion, drivers, telemetrySources, modules });
  assert.deepEqual(pick(live), pick(ptu));
  assert.deepEqual([live.dataVersion, live.drivers, live.telemetrySources], ['5.0', ['game-action', 'keys'], ['off', 'grpc']]);
  assert.deepEqual([live.languagePacks, ptu.languagePacks], [['standard', 'starstrings'], ['standard']]);
});

test('LIVE: gespeicherte Tasten und ausgeschaltete Telemetrie bleiben, Lesen schreibt nichts', () => {
  const text = JSON.stringify({ version: 2, activeProfile: 'live', profiles: { live: { modules: { controls: { driver: 'keys', telemetry: { source: 'off' } } } }, ptu: {} }, general: { modules: { controls: { enabled: true } } } });
  seed(text);
  const { service, moduleLayer } = make();
  assert.deepEqual(moduleLayer().controls, { enabled: true, driver: 'keys', telemetry: { source: 'off', grpc: GRPC() } });
  assert.equal(readFileSync(file, 'utf8'), text);
  service.update('live', { languagePack: 'starstrings' });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).profiles.live, { languagePack: 'starstrings', modules: { controls: { driver: 'keys', telemetry: { source: 'off' } } } });
  // nur eines von beidem gespeichert: Das andere bekommt den neuen Standard
  service.update('ptu', { modules: { controls: { driver: 'keys' } } });
  assert.deepEqual(service.profiles().profiles[1].modules.controls.telemetry.source, 'grpc');
});

test('Datei mit aktivem PTU, StarStrings und PTU-Passphrase bleibt erhalten; die Passphrase kommt nicht nach LIVE', () => {
  const raw = {
    version: 2, activeProfile: 'ptu',
    profiles: { live: { languagePack: 'starstrings' }, ptu: { modules: { controls: { telemetry: { grpc: { passphrase: 'pilot-vanguard-missile' } } } } } },
    general: { modules: { controls: { enabled: true } } },
  };
  seed(raw);
  const { service, moduleLayer } = make();
  assert.equal(service.get().profile, 'ptu');
  assert.equal(moduleLayer().controls.telemetry.grpc.passphrase, 'pilot-vanguard-missile');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), raw);
  const set = () => service.profiles().profiles.map((p) => p.modules.controls.telemetry.grpc.passphraseSet);
  assert.deepEqual(set(), [false, true]);
  // auch nach Speichern und Wechsel auf LIVE
  service.switchProfile('live');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { ...raw, activeProfile: 'live' });
  const again = make();
  assert.deepEqual([again.service.get().profile, again.service.get().languagePack], ['live', 'starstrings']);
  assert.deepEqual(again.moduleLayer().controls.telemetry.grpc, GRPC());
});

// --- Telemetrie-Passphrase (gRPC) ---
const SECRET = 'pilot-vanguard-missile';
const passPatch = (grpc) => ({ modules: { controls: { telemetry: { grpc } } } });

test('isValidPassphrase: 1 bis 128 druckbare ASCII-Zeichen, kein Leerzeichen am Rand', async () => {
  const { isValidPassphrase, PASSPHRASE_MAX } = await import('../dist/core/settings.js');
  assert.equal(PASSPHRASE_MAX, 128);
  for (const ok of ['a', SECRET, 'mit leer zeichen', '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~', 'x'.repeat(128)]) assert.equal(isValidPassphrase(ok), true, ok);
  for (const bad of ['', ' a', 'a ', '\ta', 'a\n', 'x'.repeat(129), 'pilot-vänguard', 'tab\tinnen', 'bell\u0007', 'del\u007f', 'emoji\u{1F680}', 42, null, undefined, {}]) {
    assert.equal(isValidPassphrase(bad), false, JSON.stringify(bad));
  }
});

test('Passphrase: Standard nicht gesetzt, automatisch an; Ansicht nennt nur passphraseSet', () => {
  const { service } = make();
  for (const p of service.profiles().profiles) {
    assert.deepEqual(p.modules.controls.telemetry, { source: 'grpc', grpc: { port: 2942, passphraseSet: false, passphraseAuto: true, gameDir: null } }, p.id);
  }
});

test('Passphrase setzen: gespeichert in settings.json, bei Controls aufgelöst, nie in der Ansicht', () => {
  seed({ version: 2, activeProfile: 'ptu' });
  const { service, moduleLayer } = make();
  service.update('ptu', passPatch({ passphrase: SECRET, passphraseAuto: false }));
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(saved.profiles.ptu, { modules: { controls: { telemetry: { grpc: { passphrase: SECRET, passphraseAuto: false } } } } });
  assert.deepEqual(moduleLayer().controls.telemetry.grpc, GRPC({ passphrase: SECRET, passphraseAuto: false }));
  const view = service.profiles();
  assert.equal(JSON.stringify(view).includes(SECRET), false, 'Wert nie in der Ansicht');
  const grpc = view.profiles.find((p) => p.id === 'ptu').modules.controls.telemetry.grpc;
  assert.equal(grpc.passphraseSet, true);
  assert.equal('passphrase' in grpc, false);
  // beim nächsten Start aus der Datei gelesen
  const again = make();
  assert.equal(again.moduleLayer().controls.telemetry.grpc.passphrase, SECRET);
  assert.equal(JSON.stringify(again.service.profiles()).includes(SECRET), false);
});

test('Passphrase überschreiben und löschen (null oder leer); übrige Werte bleiben', () => {
  const { service } = make();
  service.update('ptu', passPatch({ passphrase: SECRET, port: 3000 }));
  service.update('ptu', passPatch({ passphrase: 'neu-123' }));
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).profiles.ptu.modules.controls.telemetry.grpc.passphrase, 'neu-123');
  for (const del of [null, '']) {
    service.update('ptu', passPatch({ passphrase: SECRET }));
    service.update('ptu', passPatch({ passphrase: del }));
    const grpc = JSON.parse(readFileSync(file, 'utf8')).profiles.ptu.modules.controls.telemetry.grpc;
    assert.deepEqual(grpc, { port: 3000 }, `löschen mit ${JSON.stringify(del)}`);
    assert.equal(service.profiles().profiles.find((p) => p.id === 'ptu').modules.controls.telemetry.grpc.passphraseSet, false);
  }
});

test('Passphrase ungültig: abgelehnt, nichts gespeichert, Wert nicht in der Meldung', () => {
  const { service } = make();
  const bad = [' ' + SECRET, SECRET + ' ', 'x'.repeat(129), 'pilot-vänguard-geheim', 'zeile\numbruch', 42, true, {}];
  for (const v of bad) {
    let err;
    assert.throws(() => service.update('ptu', passPatch({ passphrase: v })), (e) => (err = e) instanceof SettingsError, JSON.stringify(v));
    if (typeof v === 'string') assert.equal(err.message.includes(v.trim()), false, 'Wert nicht in der Fehlermeldung');
  }
  assert.throws(() => service.update('ptu', passPatch({ passphraseAuto: 'ja' })), SettingsError);
  assert.throws(() => service.update('ptu', passPatch({ gameDir: 'relativ\\PTU' })), SettingsError);
  assert.throws(() => service.update('ptu', passPatch({ gameDir: 'C:\\SC\\PTU ' })), SettingsError);
  assert.throws(() => service.update('ptu', passPatch({ gameDir: 7 })), SettingsError);
  assert.throws(() => service.update('ptu', passPatch({ geheim: 1 })), SettingsError);
  assert.equal(existsSync(file), false);
});

const GAME_DIR_BAD = ['\\\\server\\freigabe\\PTU', '//server/freigabe/PTU', '\\/server\\PTU', '/\\server\\PTU', '\\\\?\\C:\\SC\\PTU', '\\\\.\\C:\\SC\\PTU',
  '\\\\?\\UNC\\server\\PTU', '//?/C:/SC', '//./pipe/x', '\\??\\C:\\SC', '\\SC\\PTU', 'C:PTU', 'SC\\PTU', 'CC:\\SC', 'C:\\SC\nPTU', '', 'C:\\' + 'x'.repeat(1024)];

test('Spielordner: nur lokale Laufwerke, keine Netzwerk- und Gerätepfade', () => {
  for (const v of GAME_DIR_BAD) {
    assert.equal(isGameDir(v, 'win32'), false, v);
    assert.equal(isGameDir(v, 'linux'), false, v);
  }
  for (const v of ['C:\\SC\\PTU', 'd:\\SC', 'D:/Games/StarCitizen/PTU', 'C:\\Program Files\\Roberts Space Industries\\StarCitizen\\PTU']) assert.equal(isGameDir(v, 'win32'), true, v);
  assert.equal(isGameDir('/home/x/PTU', 'win32'), false);
  assert.equal(isGameDir('/home/x/PTU', 'linux'), true);

  const { service } = make();
  for (const v of GAME_DIR_BAD.filter(Boolean)) {
    assert.throws(() => service.update('ptu', passPatch({ gameDir: v })), (e) => e instanceof SettingsError && /^Spielordner muss ein Ordner auf einem lokalen Laufwerk sein.*keine Netzwerk- oder Gerätepfade/.test(e.message), v);
  }
  assert.equal(existsSync(file), false);
  // In der Datei eingetragen: fällt weg, das Tool sucht selbst
  seed({ version: 2, activeProfile: 'ptu', profiles: { ptu: { modules: { controls: { telemetry: { grpc: { gameDir: GAME_DIR_BAD[0] } } } } } } });
  assert.equal(make().moduleLayer().controls.telemetry.grpc.gameDir, undefined);
});

test('local.json mit kaputtem JSON: Meldung nennt die Datei, aber nichts aus ihrem Inhalt', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bh-localjson-'));
  const local = join(dir, 'local.json');
  for (const text of [`{"modules":{"controls":{"telemetry":{"grpc":{"passphrase":${SECRET}}}}}}`, `{"security":{"token":"${SECRET}`, SECRET]) {
    writeFileSync(local, text);
    assert.throws(() => loadConfig(process.cwd(), {}, local), (e) => {
      assert.ok(e.message.includes(local) && /kein gültiges JSON/.test(e.message));
      assert.equal(e.message.includes(SECRET.slice(0, 4)), false, 'kein Teil des Inhalts');
      assert.equal(e.cause, undefined);
      return true;
    });
  }
});

test('Spielordner: setzen, leer/null = automatisch', () => {
  seed({ version: 2, activeProfile: 'ptu' });
  const { service, moduleLayer } = make();
  service.update('ptu', passPatch({ gameDir: 'D:\\Games\\StarCitizen\\PTU' }));
  assert.equal(service.profiles().profiles.find((p) => p.id === 'ptu').modules.controls.telemetry.grpc.gameDir, 'D:\\Games\\StarCitizen\\PTU');
  service.update('ptu', passPatch({ gameDir: null }));
  assert.equal(service.profiles().profiles.find((p) => p.id === 'ptu').modules.controls.telemetry.grpc.gameDir, null);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).profiles.ptu.modules, undefined, 'nichts mehr gespeichert');
  assert.equal(moduleLayer().controls.telemetry.grpc.gameDir, undefined);
});

test('Passphrase am laufenden Profil geändert: Neustart wie bei der Telemetrie', () => {
  seed({ version: 2, activeProfile: 'ptu' });
  const { service } = make({ requestRestart: () => {} });
  assert.equal(service.update('ptu', passPatch({ passphrase: SECRET })).restart, true);
  assert.equal(make({ requestRestart: () => {} }).service.update('ptu', passPatch({ passphraseAuto: false })).restart, true);
  // anderes Profil läuft: kein Neustart
  rmSync(join(file, '..'), { recursive: true, force: true });
  assert.equal(make({ requestRestart: () => {} }).service.update('ptu', passPatch({ passphrase: SECRET })).restart, false);
});

test('Passphrase: ungültige Werte in der Datei fallen weg; kaputtes JSON nicht im Log', () => {
  seed({ version: 2, activeProfile: 'ptu', profiles: { ptu: { modules: { controls: { telemetry: { grpc: { passphrase: ' rand ', passphraseAuto: 'ja', gameDir: 'relativ' } } } } } } });
  const { moduleLayer } = make();
  assert.deepEqual(moduleLayer().controls.telemetry.grpc, GRPC());
  rmSync(join(file, '..'), { recursive: true, force: true });
  // Anführungszeichen vergessen: JSON.parse zitiert in der Meldung einen Ausschnitt um die Fehlerstelle
  seed(`{"version":2,"profiles":{"ptu":{"modules":{"controls":{"telemetry":{"grpc":{"passphrase":${SECRET}}}}}}}}`);
  const lines = [];
  const collect = (...a) => lines.push(a.map(String).join(' '));
  make({ log: { debug: collect, info: collect, warn: collect, error: collect } });
  assert.ok(lines.some((l) => /kein gültiges JSON/.test(l)));
  assert.equal(lines.some((l) => l.includes(SECRET.slice(0, 6))), false, 'Passphrase (auch kein Teil davon) nie im Log');
});
