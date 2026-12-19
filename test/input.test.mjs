// Tests für den Eingabe-Teil von "controls". Die Windows-API wird nachgebaut, damit alles
// auch unter Linux läuft. Echte Tastendrücke ans Spiel lassen sich nur am Windows-PC prüfen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startApp } from './helpers/startApp.mjs';
import { tmpPaths } from './helpers/tmpApp.mjs';
import { parseCombo } from '../dist/modules/controls/input/keys.js';
import { runCombo } from '../dist/modules/controls/input/sequence.js';
import { ensureForeground, TargetError } from '../dist/modules/controls/input/foreground.js';
import controls from '../dist/modules/controls/index.js';

const LOCAL = { server: { host: '127.0.0.1', port: 0 } };
const noSleep = async () => {};

test('Tastenangaben: Namen, Aliase, Scancodes, Fehler', () => {
  const c = parseCombo('Alt+N');
  assert.equal(c.spec, 'lalt+n');
  assert.deepEqual(c.keys.map((k) => [k.scan, k.extended]), [[0x38, false], [0x31, false]]);
  assert.deepEqual(parseCombo('rctrl+up').keys.map((k) => k.extended), [true, true]);
  assert.equal(parseCombo('esc').keys[0].name, 'escape');
  assert.equal(parseCombo('f13').keys[0].scan, 0x64);
  assert.throws(() => parseCombo('alt+gibtsnicht'), /Unbekannte Taste "gibtsnicht"/);
  assert.throws(() => parseCombo('alt++n'), /Ungültige/);
  assert.throws(() => parseCombo('alt+lalt'), /doppelt/);
  assert.throws(() => parseCombo(''), /Leere/);
});

test('Kombination: Reihenfolge, Halten, Loslassen auch bei Fehler', async () => {
  const log = [];
  const io = {
    down: (k) => log.push(`down ${k.name}`),
    up: (k) => log.push(`up ${k.name}`),
    sleep: async (ms) => log.push(`sleep ${ms}`),
  };
  await runCombo(parseCombo('lctrl+lshift+f1'), 300, io, { tapMs: 50, comboGapMs: 10 });
  assert.deepEqual(log, [
    'down lctrl', 'sleep 10', 'down lshift', 'sleep 10', 'down f1',
    'sleep 300',
    'up f1', 'sleep 10', 'up lshift', 'sleep 10', 'up lctrl', 'sleep 10',
  ]);

  // Fehler beim Drücken der zweiten Taste: die erste muss trotzdem wieder hoch
  const log2 = [];
  const failing = {
    down: (k) => {
      if (k.name === 'n') throw new Error('kaputt');
      log2.push(`down ${k.name}`);
    },
    up: (k) => log2.push(`up ${k.name}`),
    sleep: noSleep,
  };
  await assert.rejects(runCombo(parseCombo('alt+n'), undefined, failing, { tapMs: 50, comboGapMs: 0 }), /kaputt/);
  assert.deepEqual(log2, ['down lalt', 'up lalt']);
});

test('Kombination: Beginn des Haltens wird gemeldet, der Ablauf der Tasten bleibt gleich', async () => {
  const combo = parseCombo('lctrl+lshift+f1');
  const timing = { tapMs: 50, comboGapMs: 10 };
  const run = async (onDown, failAt) => {
    const log = [];
    const io = {
      down: (k) => {
        if (k.name === failAt) throw new Error('kaputt');
        log.push(`down ${k.name}`);
      },
      up: (k) => log.push(`up ${k.name}`),
      sleep: async (ms) => log.push(`sleep ${ms}`),
    };
    const error = await runCombo(combo, 300, io, timing, onDown && (() => onDown(log))).then(() => null, (e) => e.message);
    return { log, error };
  };
  const before = ['down lctrl', 'sleep 10', 'down lshift', 'sleep 10', 'down f1'];
  const after = ['sleep 300', 'up f1', 'sleep 10', 'up lshift', 'sleep 10', 'up lctrl', 'sleep 10'];
  const report = (log) => log.push('begonnen');

  assert.deepEqual(await run(undefined), { log: [...before, ...after], error: null });
  assert.deepEqual(await run(report), { log: [...before, 'begonnen', ...after], error: null });

  // Zweite Taste scheitert: Es wurde nie gehalten, also keine Meldung
  assert.deepEqual(await run(report, 'lshift'), { log: ['down lctrl', 'sleep 10', 'up lctrl', 'sleep 10'], error: 'kaputt' });

  // Der Rückruf wirft: Die Taste wird trotzdem genauso lange gehalten und losgelassen
  const thrown = await run((log) => {
    report(log);
    throw new Error('Anzeige kaputt');
  });
  assert.deepEqual(thrown, { log: [...before, 'begonnen', ...after], error: null });
});

/** Nachgebaute Fenster-Welt: Fenster-ID -> Prozessname. */
function fakeWindows({ windows, foreground, allowSwitch = true, needsUnlock = false, minimized = [] }) {
  const calls = [];
  let fg = foreground;
  let unlocked = false;
  const mini = new Set(minimized);
  return {
    calls,
    api: {
      foreground: () => fg,
      processName: (h) => windows[h] ?? '',
      topLevelWindows: () => Object.keys(windows).map(BigInt),
      isMinimized: (h) => mini.has(h),
      restore: (h) => {
        calls.push(`restore ${h}`);
        mini.delete(h);
      },
      setForeground: (h) => {
        calls.push(`setForeground ${h}`);
        if (allowSwitch && (!needsUnlock || unlocked)) fg = h;
        return fg === h;
      },
      unlockForeground: () => {
        calls.push('unlock');
        unlocked = true;
      },
      sleep: noSleep,
    },
  };
}

const OPTS = { timeoutMs: 100, settleMs: 0 };
const SC = { process: 'StarCitizen.exe' };

test('Vordergrund: Spiel schon vorn -> nichts tun', async () => {
  const w = fakeWindows({ windows: { 1: 'StarCitizen.exe', 2: 'electron.exe' }, foreground: 1n });
  await ensureForeground(w.api, SC, OPTS);
  assert.deepEqual(w.calls, []);
});

test('Vordergrund: Spiel nach vorn holen, minimiert wiederherstellen, Groß-/Kleinschreibung egal', async () => {
  const w = fakeWindows({ windows: { 1: 'starcitizen.exe', 2: 'electron.exe' }, foreground: 2n, minimized: [1n] });
  await ensureForeground(w.api, SC, OPTS);
  assert.deepEqual(w.calls, ['restore 1', 'setForeground 1']);
});

test('Vordergrund: gesperrt -> Alt-Trick, dann klappt es', async () => {
  const w = fakeWindows({ windows: { 1: 'StarCitizen.exe', 2: 'chrome.exe' }, foreground: 2n, needsUnlock: true });
  await ensureForeground(w.api, SC, OPTS);
  assert.deepEqual(w.calls, ['setForeground 1', 'unlock', 'setForeground 1']);
});

test('Vordergrund: Fehler statt blind senden', async () => {
  const notRunning = fakeWindows({ windows: { 2: 'chrome.exe' }, foreground: 2n });
  await assert.rejects(ensureForeground(notRunning.api, SC, OPTS), (e) => e instanceof TargetError && e.code === 'not-running');

  const stuck = fakeWindows({ windows: { 1: 'StarCitizen.exe', 2: 'chrome.exe' }, foreground: 2n, allowSwitch: false });
  await assert.rejects(ensureForeground(stuck.api, SC, OPTS), (e) => e instanceof TargetError && e.code === 'not-foreground');
});

test('controls: Warteschlange, Halten, Überlastschutz', async () => {
  const app = await startApp({
    ...tmpPaths(),
    overrides: {
      ...LOCAL,
      modules: {
        controls: {
          enabled: true,
          driver: 'mock',
          buttons: [
            { id: 'kurz', label: 'Kurz', key: 'alt+n' },
            { id: 'lang', label: 'Lang', key: 'f', hold: 150 },
          ],
        },
      },
    },
  });
  const base = `http://127.0.0.1:${app.port}`;
  const press = (id) => fetch(`${base}/api/controls/press/${id}`, { method: 'POST' }).then((r) => r.status);
  try {
    const list = await (await fetch(`${base}/api/controls/layout`)).json();
    assert.equal(list.driver, 'mock');
    assert.deepEqual(list.layout.items.flatMap((i) => i.buttons ?? []).map((b) => [b.key, b.hold]), [['lalt+n', undefined], ['f', 150]]);

    // Gehaltener Druck dauert so lange wie angegeben
    const t0 = Date.now();
    assert.equal(await press('lang'), 200);
    assert.ok(Date.now() - t0 >= 150);

    // Viele gleichzeitige Drücke: die ersten laufen nacheinander, der Rest wird abgelehnt
    const results = await Promise.all(Array.from({ length: 8 }, () => press('lang')));
    assert.equal(results.filter((s) => s === 200).length, 5);
    assert.equal(results.filter((s) => s === 429).length, 3);
    assert.equal(await press('gibtsnicht'), 404);
  } finally {
    await app.stop();
  }
});

const HOLD_BUTTONS = [
  { id: 'kurz', label: 'Kurz', key: 'alt+n' },
  { id: 'lang', label: 'Lang', key: 'f', hold: 150 },
];

test('controls: Aufladen wird nur bei Knöpfen mit Haltezeit an alle gemeldet, vor pressed', async () => {
  const app = await startApp({
    ...tmpPaths(),
    overrides: { ...LOCAL, modules: { controls: { enabled: true, driver: 'mock', telemetry: { source: 'off' }, buttons: HOLD_BUTTONS } } },
  });
  const press = (id) => fetch(`http://127.0.0.1:${app.port}/api/controls/press/${id}`, { method: 'POST' }).then((r) => r.status);
  const msgs = [];
  const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
  ws.onmessage = (e) => {
    const { type, payload } = JSON.parse(e.data);
    if (type === 'controls:charge') msgs.push(['charge', payload]);
    if (type === 'controls:pressed') msgs.push(['pressed', payload.id]);
  };
  /** Wartet auf so viele Nachrichten pressed und leert die Liste. Früher Gesendetes ist dann auch da. */
  const take = async (count) => {
    const end = Date.now() + 10000;
    while (msgs.filter(([type]) => type === 'pressed').length < count) {
      assert.ok(Date.now() < end, `pressed fehlt: ${JSON.stringify(msgs)}`);
      await new Promise((r) => setTimeout(r, 10));
    }
    return msgs.splice(0);
  };
  try {
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });
    assert.equal(await press('kurz'), 200);
    assert.deepEqual(await take(1), [['pressed', 'kurz']]);

    const once = [['charge', { preset: 'standard', id: 'lang', ms: 150 }], ['pressed', 'lang']];
    assert.equal(await press('lang'), 200);
    assert.deepEqual(await take(1), once);

    assert.deepEqual(await Promise.all([press('lang'), press('lang')]), [200, 200]);
    assert.deepEqual(await take(2), [...once, ...once]);
  } finally {
    ws.close();
    await app.stop();
  }
});

/** controls ohne Server: Nachrichten und Zeiten direkt beim Senden, unabhängig vom Netz und von der Last des Rechners. */
async function withModule(broadcast, fn) {
  const routes = {};
  const errors = [];
  const keep = (path, ...args) => { routes[path] = args.at(-1); };
  await controls.setup({
    config: { driver: 'mock', telemetry: { source: 'off' }, buttons: HOLD_BUTTONS },
    dataDir: tmpPaths().dataRoot,
    dir: fileURLToPath(new URL('../dist/modules/controls', import.meta.url)),
    log: { debug() {}, info() {}, warn() {}, error: (...a) => errors.push(a.join(' ')) },
    services: { get: () => undefined, provide() {} },
    http: { get() {}, put() {}, patch() {}, delete() {}, post: keep },
    ws: { on() {}, broadcast, clientCount: () => 0, onDisconnect() {} },
  });
  const press = async (id) => {
    let status = 200;
    const reply = { code: (n) => { status = n; return reply; }, send: (b) => b };
    await routes['/press/:id']({ params: { id }, query: {} }, reply);
    return status;
  };
  try {
    await fn(press, errors);
  } finally {
    await controls.stop();
  }
}

test('controls: Aufladen beginnt mit der Haltezeit, abgelehnte Drücke melden nichts', async () => {
  const sent = [];
  await withModule((type, payload) => sent.push({ type, ms: payload.ms, at: performance.now() }), async (press) => {
    assert.equal(await press('lang'), 200);
    assert.deepEqual(sent.map((m) => [m.type, m.ms]), [['charge', 150], ['pressed', undefined]]);
    const gap = sent[1].at - sent[0].at;
    assert.ok(gap >= 140, `nur ${gap} ms gehalten`);

    sent.length = 0;
    const results = await Promise.all(Array.from({ length: 8 }, () => press('lang')));
    assert.deepEqual(results.sort(), [200, 200, 200, 200, 200, 429, 429, 429]);
    assert.deepEqual(sent.map((m) => [m.type, m.ms]), Array.from({ length: 5 }, () => [['charge', 150], ['pressed', undefined]]).flat());
  });
});

test('controls: Scheitert das Senden der Anzeige, wird trotzdem gleich lange gehalten', async () => {
  const sent = [];
  await withModule((type) => {
    sent.push({ type, at: performance.now() });
    if (type === 'charge') throw new Error('Leitung weg');
  }, async (press, errors) => {
    assert.deepEqual(await Promise.all([press('lang'), press('lang')]), [200, 200]);
    assert.deepEqual(sent.map((m) => m.type), ['charge', 'pressed', 'charge', 'pressed']);
    for (const i of [0, 2]) assert.ok(sent[i + 1].at - sent[i].at >= 140, 'zu kurz gehalten');
    assert.equal(errors.length, 2);
    assert.match(errors[0], /lang.*Leitung weg/);
  });
});

test('controls: Tippfehler in der Config -> Modul fällt aus, Meldung nennt den Button', async () => {
  const app = await startApp({
    overrides: { ...LOCAL, modules: { controls: { enabled: true, driver: 'mock', buttons: [{ id: 'x', label: 'X', key: 'alt+gibtsnicht' }] } } },
    ...tmpPaths(),
  });
  try {
    const mods = await (await fetch(`http://127.0.0.1:${app.port}/api/modules`)).json();
    const controls = mods.modules.find((m) => m.id === 'controls');
    assert.equal(controls.state, 'failed');
    assert.match(controls.error, /Button #1 \("x"\).*Unbekannte Taste "gibtsnicht"/);
    assert.equal(mods.modules.find((m) => m.id === 'status').state, 'running');
  } finally {
    await app.stop();
  }
});

test('controls: Treiber "windows" außerhalb von Windows -> klare Meldung', { skip: process.platform === 'win32' }, async () => {
  const app = await startApp({ overrides: { ...LOCAL, modules: { controls: { enabled: true, driver: 'windows' } } }, services: { 'controls.keysDriver': undefined }, ...tmpPaths() });
  try {
    const mods = await (await fetch(`http://127.0.0.1:${app.port}/api/modules`)).json();
    assert.match(mods.modules.find((m) => m.id === 'controls').error, /nur unter Windows/);
  } finally {
    await app.stop();
  }
});

test('controls: Ziel ist fest StarCitizen.exe, ein anderes target.process aus local.json wird mit Warnung ignoriert', async () => {
  const paths = tmpPaths();
  writeFileSync(paths.localConfigPath, JSON.stringify({ modules: { controls: { target: { process: 'notepad.exe' } } } }));
  const warned = [];
  const warn = console.warn;
  console.warn = (...a) => warned.push(a.join(' '));
  let app;
  try {
    app = await startApp({ overrides: { ...LOCAL, modules: { controls: { enabled: true, driver: 'mock' } } }, ...paths }, { onRetry: () => (warned.length = 0) });
  } finally {
    console.warn = warn;
  }
  try {
    const b = await (await fetch(`http://127.0.0.1:${app.port}/api/controls/layout`)).json();
    assert.equal(b.target, 'StarCitizen.exe');
    const hits = warned.filter((m) => /\[controls\].*target\.process.*"notepad\.exe".*ignoriert.*StarCitizen\.exe/.test(m));
    assert.equal(hits.length, 1, warned.join('\n'));
  } finally {
    await app.stop();
  }
  // Ohne Eintrag oder mit StarCitizen.exe (früherer Standard in default.json, auch klein geschrieben): keine Warnung
  for (const target of [undefined, { process: 'StarCitizen.exe' }, { process: 'starcitizen.exe' }]) {
    const p = tmpPaths();
    if (target) writeFileSync(p.localConfigPath, JSON.stringify({ modules: { controls: { target } } }));
    const seen = [];
    console.warn = (...a) => seen.push(a.join(' '));
    let other;
    try {
      other = await startApp({ overrides: { ...LOCAL, modules: { controls: { enabled: true, driver: 'mock' } } }, ...p }, { onRetry: () => (seen.length = 0) });
    } finally {
      console.warn = warn;
    }
    await other.stop();
    assert.deepEqual(seen.filter((m) => /target\.process/.test(m)), [], JSON.stringify(target));
  }
});
