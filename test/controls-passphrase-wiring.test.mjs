// Passphrase-Verdrahtung in Controls: Einstellungen (grpc.passphrase / passphraseAuto / gameDir) -> gRPC-Metadaten.
// Echter Weg über settings.json, Modul-Config und das lokale Testspiel. Die Passphrase darf nirgends hinausgehen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format } from 'node:util';
import { startApp } from './helpers/startApp.mjs';
import { startFakeGame } from './helpers/fakeGame.mjs';
import { parseTelemetryConfig } from '../dist/modules/controls/telemetry/config.js';

const FIX = fileURLToPath(new URL('./fixtures/passphrase/', import.meta.url));
/** Passphrase in test/fixtures/passphrase/valid.xml. */
const PROFILE_SECRET = 'fixture-pass-0001';
const OWN_SECRET = 'eigene-Passphrase-42';
const WRONG_SECRET = 'falsche-Passphrase-99';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('until: Zeit abgelaufen');
    await sleep(50);
  }
}

/** Kanalordner wie beim Spiel: USER\Client\0\Profiles\default\attributes.xml (Inhalt aus einer Fixture). */
function gameDirWith(fixture) {
  const root = mkdtempSync(join(tmpdir(), 'bh-pwire-game-'));
  const dir = join(root, 'USER', 'Client', '0', 'Profiles', 'default');
  mkdirSync(dir, { recursive: true });
  copyFileSync(join(FIX, fixture), join(dir, 'attributes.xml'));
  return root;
}

/** Datenordner mit aktivem Profil (Standard PTU); grpc: Werte unter telemetry.grpc in settings.json (wie aus den Einstellungen). */
function ptuRoot(grpc, { active = 'ptu', others = {} } = {}) {
  const dataRoot = mkdtempSync(join(tmpdir(), 'bh-pwire-'));
  mkdirSync(join(dataRoot, 'core'), { recursive: true });
  const controls = { driver: 'keys', telemetry: { grpc } };
  writeFileSync(join(dataRoot, 'core', 'settings.json'), JSON.stringify({
    version: 2, activeProfile: active, profiles: { ...others, [active]: { modules: { controls } } }, general: { modules: { controls: { enabled: true } } },
  }));
  return dataRoot;
}

/** Alles, was nach außen geht: Logzeilen, REST-Antworten, WS-Nachrichten. */
async function capture(fn) {
  const logged = [];
  const orig = { log: console.log, warn: console.warn, error: console.error };
  console.log = console.warn = console.error = (...a) => logged.push(format(...a));
  try {
    await fn(logged);
  } finally {
    Object.assign(console, orig);
  }
  return logged;
}

async function withApp(dataRoot, game, fn, { controls, services } = {}) {
  const app = await startApp({
    // Port nur hier (Testspiel), Passphrase und Spielordner kommen aus settings.json
    overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock', telemetry: { grpc: { port: game.port } }, ...controls } } },
    ...(services ? { services } : {}),
    dataRoot,
    localConfigPath: join(dataRoot, 'local.json'),
  });
  try { await fn(app); } finally { await app.stop(); }
}

const api = (app, path) => fetch(`http://127.0.0.1:${app.port}/api${path}`);
const telemetry = async (app) => (await api(app, '/controls/telemetry')).json();

function listen(app, ms) {
  return new Promise((resolve, reject) => {
    const msgs = [];
    const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
    ws.onmessage = (e) => msgs.push(String(e.data));
    ws.onerror = () => reject(new Error('WS-Fehler'));
    setTimeout(() => { ws.close(); resolve(msgs); }, ms);
  });
}

/** Texte aller Antworten, in denen Konfiguration oder Status stehen könnte. */
async function outward(app) {
  const texts = [];
  for (const p of ['/modules', '/settings', '/controls/telemetry', '/controls/layout']) texts.push(await (await api(app, p)).text());
  texts.push(...(await listen(app, 400)));
  return texts;
}

function assertNoSecret(texts, secrets) {
  for (const t of texts) for (const s of secrets) assert.equal(t.includes(s), false, `Passphrase ausgegeben in: ${t.slice(0, 200)}`);
}

async function withGame(passphrase, fn) {
  const game = await startFakeGame({ passphrase });
  try { await fn(game); } finally { await game.close(); }
}

test('Config: grpc.passphrase, passphraseAuto (Standard an) und gameDir werden übernommen', () => {
  assert.deepEqual(parseTelemetryConfig({ grpc: {} }), { source: 'off', grpc: { host: '127.0.0.1', port: 2942 }, uiHz: 5, passphraseAuto: true });
  const c = parseTelemetryConfig({ source: 'grpc', grpc: { port: 5000, passphrase: ` ${OWN_SECRET} `, passphraseAuto: false, gameDir: 'D:\\SC\\PTU' } });
  assert.equal(c.passphrase, OWN_SECRET);
  assert.equal(c.passphraseAuto, false);
  assert.equal(c.gameDir, 'D:\\SC\\PTU');
  assert.equal(c.grpc.port, 5000);
  // Eintrag aus den Einstellungen geht vor dem früheren telemetry.passphrase
  assert.equal(parseTelemetryConfig({ passphrase: 'alt', grpc: { passphrase: 'neu' } }).passphrase, 'neu');
  assert.equal(parseTelemetryConfig({ passphrase: 'alt', grpc: { passphrase: '  ' } }).passphrase, 'alt');
  assert.equal(parseTelemetryConfig({ grpc: { passphrase: null, gameDir: '' } }).gameDir, undefined);
  // Fehlermeldungen nennen nie den Wert
  assert.throws(() => parseTelemetryConfig({ grpc: { passphrase: 42 } }), /^Error: telemetry\.grpc\.passphrase muss ein Text sein$/);
  assert.throws(() => parseTelemetryConfig({ grpc: { passphraseAuto: 'ja' } }), /passphraseAuto muss true oder false sein/);
  assert.throws(() => parseTelemetryConfig({ grpc: { gameDir: 7 } }), /gameDir muss ein Text sein/);
  for (const gameDir of ['\\\\server\\PTU', '//server/PTU', '\\/server/PTU', '\\\\?\\C:\\SC', '\\\\.\\C:\\SC', 'relativ']) {
    assert.throws(() => parseTelemetryConfig({ grpc: { gameDir } }), /telemetry\.grpc\.gameDir muss ein Ordner auf einem lokalen Laufwerk sein/, gameDir);
  }
});

test('(a) eigene Passphrase aus den Einstellungen -> verbindet, Wert geht nicht hinaus', async () => {
  // Spielordner mit anderer Passphrase: die eigene Eingabe muss vorgehen
  const dataRoot = ptuRoot({ passphrase: OWN_SECRET, gameDir: gameDirWith('valid.xml') });
  await withGame(OWN_SECRET, async (game) => {
    const logged = await capture(() => withApp(dataRoot, game, async (app) => {
      const snap = await until(async () => {
        const s = await telemetry(app);
        return s.status === 'connected' ? s : null;
      });
      assert.equal(snap.source, 'grpc');
      assertNoSecret(await outward(app), [OWN_SECRET, PROFILE_SECRET]);
    }));
    assert.ok(game.calls.some((c) => c.authorization === `Bearer ${OWN_SECRET}`));
    assert.equal(game.calls.some((c) => c.authorization === `Bearer ${PROFILE_SECRET}`), false, 'Profil-Passphrase nicht benutzt');
    assertNoSecret(logged, [OWN_SECRET, PROFILE_SECRET]);
  });
});

test('(b) keine eigene Passphrase, gameDir mit attributes.xml -> liest das Spielprofil und verbindet', async () => {
  const dataRoot = ptuRoot({ gameDir: gameDirWith('valid.xml') });
  await withGame(PROFILE_SECRET, async (game) => {
    const logged = await capture(() => withApp(dataRoot, game, async (app) => {
      await until(async () => (await telemetry(app)).status === 'connected');
      assertNoSecret(await outward(app), [PROFILE_SECRET]);
    }));
    assert.ok(game.calls.length > 0);
    assert.ok(game.calls.every((c) => c.authorization === `Bearer ${PROFILE_SECRET}`));
    assertNoSecret(logged, [PROFILE_SECRET]);
  });
});

test('(c) falsche eigene Passphrase, Auto-Lesen aus -> Status error mit Passphrase-Hinweis, Wert weder in Status noch Log', async () => {
  const dataRoot = ptuRoot({ passphrase: WRONG_SECRET, passphraseAuto: false, gameDir: gameDirWith('valid.xml') });
  await withGame(PROFILE_SECRET, async (game) => {
    const logged = await capture(() => withApp(dataRoot, game, async (app) => {
      const snap = await until(async () => {
        const s = await telemetry(app);
        return s.status === 'error' ? s : null;
      });
      assert.match(snap.reason, /Passphrase fehlt oder ist falsch/);
      assertNoSecret(await outward(app), [WRONG_SECRET, PROFILE_SECRET]);
    }));
    assert.ok(game.calls.some((c) => c.authorization === `Bearer ${WRONG_SECRET}`), 'eigene (falsche) Passphrase gesendet');
    assert.ok(logged.some((l) => /Passphrase fehlt oder ist falsch/.test(l)), 'Hinweis im Log');
    assertNoSecret(logged, [WRONG_SECRET, PROFILE_SECRET]);
  });
});

test('(d) passphraseAuto aus -> Spielprofil wird nicht gelesen, Status error', async () => {
  const dataRoot = ptuRoot({ passphraseAuto: false, gameDir: gameDirWith('valid.xml') });
  await withGame(PROFILE_SECRET, async (game) => {
    await capture(() => withApp(dataRoot, game, async (app) => {
      const snap = await until(async () => {
        const s = await telemetry(app);
        return s.status === 'error' ? s : null;
      });
      assert.match(snap.reason, /Passphrase fehlt oder ist falsch/);
    }));
    assert.ok(game.calls.length > 0);
    assert.ok(game.calls.every((c) => c.authorization === null), 'ohne Passphrase gesendet');
  });
});

test('(e) falsche eigene Passphrase, Auto-Lesen an -> Telemetrie und Befehle nehmen die aus dem Spielprofil', async () => {
  const dataRoot = ptuRoot({ passphrase: WRONG_SECRET, gameDir: gameDirWith('valid.xml') });
  await withGame(PROFILE_SECRET, async (game) => {
    game.setActions([{ action_name: 'v_lights', category: 'x', holdable: false }]);
    const controls = { driver: 'game-action', buttons: [{ id: 'licht', label: 'Licht', key: 'l', action: 'v_lights' }] };
    const logged = await capture(() => withApp(dataRoot, game, async (app) => {
      await until(async () => (await telemetry(app)).status === 'connected');
      const before = game.calls.length;
      const r = await fetch(`http://127.0.0.1:${app.port}/api/controls/press/licht`, { method: 'POST' });
      assert.equal(r.status, 200, await r.text());
      assert.deepEqual(game.calls.slice(before).filter((c) => c.method === 'TriggerGameAction').map((c) => c.authorization), [`Bearer ${PROFILE_SECRET}`]);
      assertNoSecret(await outward(app), [WRONG_SECRET, PROFILE_SECRET]);
    }, { controls }));
    const wrong = game.calls.filter((c) => c.authorization === `Bearer ${WRONG_SECRET}`).length;
    assert.ok(wrong >= 1 && wrong <= 2, `falsche Passphrase höchstens einmal je Weg gesendet: ${wrong}`);
    assertNoSecret(logged, [WRONG_SECRET, PROFILE_SECRET]);
  });
});

test('(g) LIVE: eigene Passphrase gilt, steht weder in API, WS noch Log; die von PTU wird nicht benutzt', async () => {
  const others = { ptu: { modules: { controls: { telemetry: { grpc: { passphrase: WRONG_SECRET } } } } } };
  await withGame(OWN_SECRET, async (game) => {
    const logged = await capture(() => withApp(ptuRoot({ passphrase: OWN_SECRET }, { active: 'live', others }), game, async (app) => {
      await until(async () => (await telemetry(app)).status === 'connected');
      assertNoSecret(await outward(app), [OWN_SECRET, WRONG_SECRET]);
    }));
    assert.ok(game.calls.length > 0 && game.calls.every((c) => c.authorization === `Bearer ${OWN_SECRET}`));
    assertNoSecret(logged, [OWN_SECRET, WRONG_SECRET]);
  });
  // LIVE ohne eigene Passphrase: gar keine statt der von PTU
  await withGame(WRONG_SECRET, async (game) => {
    await capture(() => withApp(ptuRoot({}, { active: 'live', others }), game, async (app) => {
      await until(async () => (await telemetry(app)).status === 'error');
    }));
    assert.ok(game.calls.length > 0 && game.calls.every((c) => c.authorization === null));
  });
});

test('(f) nichts eingestellt: Ordner des laufenden Spiels gefunden und verbunden, Ordner im Log, Passphrase nicht', async () => {
  const dir = gameDirWith('valid.xml');
  const services = { 'controls.gameLocator': { runningExe: async () => join(dir, 'Bin64', 'StarCitizen.exe'), fixedDrives: async () => [] } };
  await withGame(PROFILE_SECRET, async (game) => {
    const logged = await capture(() => withApp(ptuRoot({}), game, async (app) => {
      await until(async () => (await telemetry(app)).status === 'connected');
      assertNoSecret(await outward(app), [PROFILE_SECRET]);
    }, { services }));
    assert.ok(logged.some((l) => l.includes(dir)), 'Ordner im Log');
    assertNoSecret(logged, [PROFILE_SECRET]);
  });
});

test('Telemetrie aus, Treiber game-action: Einstellungen werden angenommen, Befehle nutzen Port, Passphrase und Spielordner', async () => {
  const gameDir = gameDirWith('valid.xml');
  const cases = [
    [OWN_SECRET, { passphrase: OWN_SECRET, passphraseAuto: false, gameDir: null }],
    [PROFILE_SECRET, { passphrase: null, passphraseAuto: true, gameDir }],
  ];
  for (const [secret, grpc] of cases) {
    await withGame(secret, async (game) => {
      const dataRoot = ptuRoot({});
      const controls = { driver: 'game-action', buttons: [{ id: 'licht', label: 'Licht', key: 'l', action: 'v_lights' }] };
      await capture(async () => {
        await withApp(dataRoot, game, async (app) => {
          const res = await fetch(`http://127.0.0.1:${app.port}/api/settings/profiles/ptu`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ modules: { controls: { driver: 'game-action', telemetry: { source: 'off', grpc: { port: game.port, ...grpc } } } } }),
          });
          assert.equal(res.status, 200);
          const saved = (await res.json()).profiles.find((p) => p.id === 'ptu').modules.controls;
          assert.deepEqual(saved, {
            driver: 'game-action',
            telemetry: { source: 'off', grpc: { port: game.port, passphraseSet: grpc.passphrase !== null, passphraseAuto: grpc.passphraseAuto, gameDir: grpc.gameDir } },
          });
          // Dieser Lauf startet noch mit Telemetrie. Erst ihren Aufruf abwarten, sonst trifft er nach dem Leeren ein
          await until(() => game.calls.some((c) => c.method === 'TelemetryStream'));
        });
        game.calls.length = 0;
        // Nach dem Neustart gelten die gespeicherten Werte
        await withApp(dataRoot, game, async (app) => {
          assert.equal((await telemetry(app)).source, 'off');
          const pressed = await fetch(`http://127.0.0.1:${app.port}/api/controls/press/licht`, { method: 'POST' });
          assert.equal(pressed.status, 200);
        }, { controls });
      });
      assert.ok(game.calls.some((c) => c.method === 'TriggerGameAction' && c.authorization === `Bearer ${secret}`));
      assert.equal(game.calls.some((c) => c.method === 'TelemetryStream'), false);
    });
  }
});
