// Oberfläche der benannten Layouts ohne Browser: Auswahl je Gerät, Namen, Ablauf des Dialogs „Layouts“, Mitscrollen beim Ziehen.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { attachDrag } from '../dist/modules/controls/ui/drag.js';

const { registerHooks } = nodeModule; // fehlt in älteren Node-Versionen
const skip = registerHooks ? false : 'node:module ohne registerHooks';

/** Antworten der Dialoge der Reihe nach: Wert oder Funktion, die die Optionen des Dialogs bekommt. */
const dialogs = { answers: [], shown: [] };
globalThis.__bhFakeDialogs = async (name, options) => {
  dialogs.shown.push(name);
  assert.ok(dialogs.answers.length, `unerwarteter Dialog ${name}`);
  const answer = dialogs.answers.shift();
  return typeof answer === 'function' ? answer(options) : answer;
};
const FAKE_DIALOGS = `data:text/javascript,${encodeURIComponent(['confirmDialog', 'layoutsDialog', 'nameDialog', 'newLayoutDialog']
  .map((n) => `export const ${n} = (options) => globalThis.__bhFakeDialogs('${n}', options);`).join('\n'))}`;
registerHooks?.({
  resolve: (specifier, context, next) => (specifier === './dialogs.js' && context.parentURL?.endsWith('/presets.js') ? { url: FAKE_DIALOGS, shortCircuit: true } : next(specifier, context)),
});
const ui = registerHooks ? await import('../dist/modules/controls/ui/presets.js') : {};

const GLOBALS = ['localStorage', 'matchMedia', 'window', 'document', 'requestAnimationFrame', 'cancelAnimationFrame'];
const original = GLOBALS.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
const fake = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
afterEach(() => {
  for (const [name, desc] of original) desc ? Object.defineProperty(globalThis, name, desc) : delete globalThis[name];
  Object.assign(dialogs, { answers: [], shown: [] });
});

// ---- Auswahl je Gerät ----
test('Auswahl: je Profil gemerkt, ohne Eintrag Standard', { skip }, () => {
  const data = new Map();
  fake('localStorage', { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)) });
  assert.equal(ui.readChoice('live'), 'standard');
  ui.storeChoice('live', '0123abcd');
  assert.deepEqual([ui.readChoice('live'), ui.readChoice('ptu')], ['0123abcd', 'standard']);
});

test('Auswahl: gesperrter Speicher stört nicht', { skip }, () => {
  const blocked = () => { throw new Error('gesperrt'); };
  fake('localStorage', { getItem: blocked, setItem: blocked });
  assert.equal(ui.readChoice('live'), 'standard');
  assert.doesNotThrow(() => ui.storeChoice('live', 'x'));
});

test('layoutUrl maskiert die ID', { skip }, () => {
  assert.equal(ui.layoutUrl('standard'), '/api/controls/layout?preset=standard');
  assert.equal(ui.layoutUrl('a&b/../c'), '/api/controls/layout?preset=a%26b%2F..%2Fc');
});

// ---- Reihenfolge von Meldungen und Antworten ----
const stand = (preset, rev, available = { x: null }) => ({ preset, rev, layout: { rev }, available });
const answer = (...args) => ({ ...stand(...args), profile: 'live', presets: [] });

test('Reihenfolge: Eine Meldung während der Anfrage gilt vor der Antwort, eine ältere nicht', { skip }, () => {
  const arrivals = ui.createArrivals();
  arrivals.layout(stand('b', 'alt'));
  const since = arrivals.now();
  assert.deepEqual(arrivals.merge(answer('b', 'antwort'), since), answer('b', 'antwort'));
  const next = arrivals.now();
  arrivals.layout(stand('b', 'neu', { x: true }));
  assert.deepEqual(arrivals.merge(answer('b', 'überholt', { x: false }), next), answer('b', 'neu', { x: true }));
});

test('Reihenfolge: Meldungen zu einem anderen Layout ändern die Antwort nicht', { skip }, () => {
  const arrivals = ui.createArrivals();
  const since = arrivals.now();
  arrivals.layout(stand('a', 'neu'));
  arrivals.availability({ preset: 'a', available: { x: false } });
  assert.deepEqual(arrivals.merge(answer('b', 'antwort'), since), answer('b', 'antwort'));
  // Unbekanntes Layout: Der Server antwortet mit einem anderen, dann zählt dessen Meldung
  assert.equal(arrivals.merge(answer('a', 'überholt'), since).rev, 'neu');
});

test('Reihenfolge: Die Antwort einer älteren Anfrage ersetzt keine neuere', { skip }, () => {
  const arrivals = ui.createArrivals();
  const first = arrivals.now();
  arrivals.layout(stand('a', 'dazwischen'));
  const second = arrivals.now();
  assert.equal(arrivals.merge(answer('b', 'zweite'), second).rev, 'zweite');
  assert.equal(arrivals.merge(answer('b', 'erste'), first).rev, 'zweite');
});

test('Reihenfolge: Die Antwort der neueren Anfrage gilt, auch wenn dazwischen nichts gemeldet wurde', { skip }, () => {
  // Änderung während eines Verbindungsabrisses: Die Meldung fehlt, nur die neuere Anfrage kennt den neuen Stand
  for (const order of ['alt zuerst', 'neu zuerst']) {
    const arrivals = ui.createArrivals();
    const first = arrivals.now();
    const second = arrivals.now();
    const old = () => arrivals.merge(answer('b', 'alt'), first).rev;
    const fresh = () => arrivals.merge(answer('b', 'neu'), second).rev;
    assert.deepEqual(order === 'alt zuerst' ? (old(), fresh()) : (fresh(), old()), 'neu', order);
  }
});

test('Reihenfolge: Meldung zwischen zwei Anfragen, in jeder Reihenfolge gilt die zweite Antwort', { skip }, () => {
  for (const order of ['erste zuerst', 'zweite zuerst']) {
    const arrivals = ui.createArrivals();
    const first = arrivals.now();
    arrivals.layout(stand('b', 'gemeldet', { x: null }));
    arrivals.availability({ preset: 'b', available: { x: false } });
    const second = arrivals.now();
    const old = () => arrivals.merge(answer('b', 'alt', { x: null }), first);
    const fresh = () => arrivals.merge(answer('b', 'neu', { x: true }), second);
    if (order === 'erste zuerst') assert.deepEqual(old(), answer('b', 'gemeldet', { x: false }), 'bis dahin gilt die Meldung');
    else fresh();
    assert.deepEqual(order === 'erste zuerst' ? fresh() : old(), answer('b', 'neu', { x: true }), order);
  }
});

test('Reihenfolge: Verfügbarkeit nach zwei Anfragen gilt in jeder Reihenfolge der Antworten', { skip }, () => {
  for (const order of [0, 1]) {
    const arrivals = ui.createArrivals();
    const requests = [['alt', arrivals.now()], ['neu', arrivals.now()]];
    arrivals.availability({ preset: 'b', available: { x: false } });
    if (order) requests.reverse();
    const shown = requests.map(([rev, since]) => arrivals.merge(answer('b', rev, { x: true }), since));
    assert.deepEqual(shown.at(-1), answer('b', 'neu', { x: false }), requests[0][0]);
  }
});

test('Reihenfolge: Eine Layout-Meldung nach zwei Anfragen gilt vor beiden Antworten', { skip }, () => {
  for (const order of [0, 1]) {
    const arrivals = ui.createArrivals();
    const requests = [['alt', arrivals.now()], ['neu', arrivals.now()]];
    arrivals.layout(stand('b', 'gemeldet'));
    if (order) requests.reverse();
    const shown = requests.map(([rev, since]) => arrivals.merge(answer('b', rev), since).rev);
    assert.deepEqual(shown, ['gemeldet', 'gemeldet'], requests[0][0]);
  }
});

test('Reihenfolge: Nach dem Speichern steht am Ende der Stand des Servers, egal wann die Antwort kommt', { skip }, () => {
  // Meldungen kommen in der Reihenfolge des Servers: „vorher“ kann beim Absenden noch unterwegs sein, „fremder“ folgt auf den eigenen Stand
  for (const reports of [['eigener'], ['vorher', 'eigener'], ['eigener', 'fremder'], ['vorher', 'eigener', 'fremder']]) {
    for (let at = 0; at <= reports.length; at++) {
      const arrivals = ui.createArrivals();
      const since = arrivals.now();
      const events = reports.toSpliced(at, 0, 'ANTWORT');
      let shown;
      for (const event of events) {
        if (event === 'ANTWORT') shown = arrivals.merge(answer('b', 'eigener'), since).rev;
        else arrivals.layout(stand('b', (shown = event)));
      }
      assert.equal(shown, reports.at(-1), events.join(', '));
    }
  }
});

test('Reihenfolge: Verfügbarkeit gilt, wenn sie nach der Anfrage und nach dem neuesten Layout kam', { skip }, () => {
  const arrivals = ui.createArrivals();
  const report = (x) => arrivals.availability({ preset: 'b', available: { x } });
  report(false);
  let since = arrivals.now();
  assert.deepEqual(arrivals.merge(answer('b', '1', { x: true, y: null }), since).available, { x: true, y: null }, 'älter als die Anfrage');
  since = arrivals.now();
  report(false);
  assert.deepEqual(arrivals.merge(answer('b', '1', { x: true, y: null }), since).available, { x: false, y: null });
  since = arrivals.now();
  report(false);
  arrivals.layout(stand('b', '2', { x: true }));
  assert.deepEqual(arrivals.merge(answer('b', '1'), since).available, { x: true }, 'älter als das Layout');
});

// ---- Namen ----
test('freeName: erste freie Nummer, ohne Groß- und Kleinschreibung, höchstens 40 Zeichen', { skip }, () => {
  const free = (wanted, ...names) => ui.freeName(wanted, names.map((name) => ({ id: name, name })));
  assert.equal(free('Handy hoch'), 'Handy hoch');
  assert.equal(free('Handy hoch', 'Standard', 'HANDY HOCH'), 'Handy hoch 2');
  assert.equal(free('Handy', 'handy', 'Handy 2', 'Handy 4'), 'Handy 3');
  assert.equal(free('Äpfel', 'äpfel'), 'Äpfel 2', 'Ä aus einem oder zwei Zeichen ist derselbe Name');
  const long = 'x'.repeat(40);
  assert.equal(free(long, long), `${'x'.repeat(38)} 2`);
  const tens = [long, ...Array.from({ length: 8 }, (_, i) => `${'x'.repeat(38)} ${i + 2}`)];
  assert.equal(free(long, ...tens), `${'x'.repeat(37)} 10`);
  assert.equal(free(`${'x'.repeat(37)} yz`, `${'x'.repeat(37)} yz`), `${'x'.repeat(37)} 2`, 'kein doppeltes Leerzeichen');
});

test('screenName: Handy und Tablet mit Lage, am PC nach der Breite der Fläche', { skip }, () => {
  const name = (coarse, innerWidth, innerHeight, width = innerWidth) => {
    fake('matchMedia', () => ({ matches: coarse }));
    fake('window', { innerWidth, innerHeight });
    return ui.screenName(width);
  };
  assert.equal(name(true, 390, 844), 'Handy hoch');
  assert.equal(name(true, 844, 390), 'Handy quer');
  assert.equal(name(true, 768, 1024), 'Tablet hoch');
  assert.equal(name(true, 1024, 768), 'Tablet quer');
  assert.equal(name(false, 1920, 1080, 1590), 'PC');
  assert.equal(name(false, 1920, 1080, 900), 'PC');
  assert.equal(name(false, 900, 1080, 895), 'PC schmal');
});

// ---- Ablauf des Dialogs „Layouts“ ----
const STANDARD = { id: 'standard', name: 'Standard' };
const MINING = { id: '0123abcd', name: 'Mining' };

/** Seite mit zwei Layouts. calls: Anfragen und Wechsel der Reihe nach. */
function page({ preset = MINING.id, api = {}, switched = true } = {}) {
  const s = { presets: [STANDARD, MINING], preset, width: 355 };
  const calls = [];
  const errors = [];
  const request = (method) => async (url, body) => {
    calls.push([method, url, ...(body === undefined ? [] : [body])]);
    const answer = api[method];
    return typeof answer === 'function' ? answer(url, body) : answer;
  };
  return {
    s, calls, errors,
    run: () => ui.manageLayouts({
      api: { get: request('get'), post: request('post'), patch: request('patch'), del: request('del') },
      state: () => s,
      setPresets: (list) => { s.presets = list; },
      switchTo: async (id) => {
        calls.push(['switch', id]);
        if (switched) s.preset = id;
        return switched;
      },
      create: async (o) => calls.push(['create', o]),
      showError: (err) => errors.push(err.message),
    }),
  };
}
const pick = (action, preset) => ({ action, preset });

test('Dialog: Wechseln schließt, Schließen ändert nichts', { skip }, async () => {
  const p = page();
  dialogs.answers = [({ presets, current, fixed }) => {
    assert.deepEqual([presets, current, fixed], [[STANDARD, MINING], MINING.id, 'standard']);
    return pick('switch', STANDARD);
  }];
  await p.run();
  assert.deepEqual(p.calls, [['switch', 'standard']]);
  dialogs.answers = [null];
  await p.run();
  assert.equal(p.calls.length, 1);
});

test('Dialog: gezeigtes Layout löschen wechselt zuerst zu Standard; klappt das nicht, bleibt es', { skip }, async () => {
  const p = page({ api: { del: { presets: [STANDARD] } } });
  dialogs.answers = [pick('remove', MINING), true, null];
  await p.run();
  assert.deepEqual(p.calls, [['switch', 'standard'], ['del', `/api/controls/layouts/${MINING.id}`]]);
  assert.deepEqual(p.s.presets, [STANDARD]);

  const stuck = page({ switched: false });
  dialogs.answers = [pick('remove', MINING), true];
  await stuck.run();
  assert.deepEqual(stuck.calls, [['switch', 'standard']]);
});

test('Dialog: Löschen abgelehnt schickt nichts, ein anderes Layout löschen wechselt nicht, ein Fehler wird gezeigt', { skip }, async () => {
  const p = page({ preset: 'standard', api: { del: () => { throw new Error('geht nicht'); } } });
  dialogs.answers = [pick('remove', MINING), false, null];
  await p.run();
  assert.deepEqual([p.calls, p.errors], [[], []]);
  dialogs.answers = [pick('remove', MINING), true];
  await p.run();
  assert.deepEqual([p.calls, p.errors], [[['del', `/api/controls/layouts/${MINING.id}`]], ['geht nicht']]);
});

test('Dialog: Umbenennen und Duplizieren', { skip }, async () => {
  const layout = { version: 2, items: [] };
  const api = { patch: { presets: [STANDARD, { ...MINING, name: 'Neu' }] }, get: { preset: MINING.id, layout }, post: { presets: [STANDARD] } };
  const p = page({ api });
  dialogs.answers = [
    pick('rename', MINING), ({ name, submit }) => (assert.equal(name, 'Mining'), submit('Neu')),
    pick('duplicate', MINING), ({ name, submit }) => (assert.equal(name, 'Mining (Kopie)'), submit(name)),
    null,
  ];
  await p.run();
  assert.deepEqual(p.calls, [
    ['patch', `/api/controls/layouts/${MINING.id}`, { name: 'Neu' }],
    ['get', `/api/controls/layout?preset=${MINING.id}`],
    ['post', '/api/controls/layouts', { name: 'Mining (Kopie)', layout }],
  ]);
});

test('Dialog: Duplizieren eines inzwischen gelöschten Layouts kopiert nicht ersatzweise Standard', { skip }, async () => {
  const p = page({ api: { get: { preset: 'standard', layout: {} } } });
  dialogs.answers = [pick('duplicate', MINING), ({ submit }) => assert.rejects(submit('Kopie'), /gibt es nicht mehr/), null];
  await p.run();
  assert.deepEqual(p.calls.map(([method]) => method), ['get']);
});

test('Dialog: neues Layout mit Zielbreite aus Vorlage, aktuellem Layout oder Standard, auch ohne erreichbare Vorlagen', { skip }, async () => {
  fake('matchMedia', () => ({ matches: true }));
  fake('window', { innerWidth: 390, innerHeight: 844 });
  const template = { id: 'kampf', name: 'Kampf', layout: { version: 2, items: [] } };
  const p = page({ api: { get: { templates: [template] } } });
  dialogs.answers = [{ action: 'new' }, async ({ screens, templates, suggest, submit }) => {
    assert.deepEqual(screens.map((x) => x.width), [null, 355, 710, 685, 865]);
    assert.equal(screens[0].name, 'Handy hoch');
    assert.deepEqual(templates, [template]);
    assert.equal(suggest('mining'), 'mining 2');
    await submit({ name: 'A', width: 710, content: '0' });
    await submit({ name: 'B', width: null, content: 'current' });
    await submit({ name: 'C', width: 355, content: 'standard' });
    return true;
  }];
  await p.run();
  assert.deepEqual(p.calls.slice(1), [
    ['create', { name: 'A', width: 710, content: template.layout }],
    ['create', { name: 'B', width: null, content: 'current' }],
    ['create', { name: 'C', width: 355, content: 'standard' }],
  ]);

  const offline = page({ api: { get: () => { throw new Error('weg'); } } });
  dialogs.answers = [{ action: 'new' }, ({ templates }) => (assert.deepEqual(templates, []), null), null];
  await offline.run();
});

// ---- Mitscrollen beim Ziehen ----
/** Kachel an (100, 300) anfassen, nach toY ziehen und 50 ms am Rand halten; liefert die gescrollten Pixel nach unten. */
function scrolledAt(toY, { topEdge = 100, bottomEdge = 700 } = {}) {
  const target = new EventTarget();
  let frame;
  const scrolled = [];
  fake('window', Object.assign(target, { innerWidth: 1000, innerHeight: 800, scrollBy: (_x, y) => scrolled.push(y) }));
  fake('document', {});
  fake('requestAnimationFrame', (fn) => { frame = fn; return 1; });
  fake('cancelAnimationFrame', () => {});
  const tile = {
    dataset: { ref: 'button:a' }, isConnected: true, setPointerCapture() {}, classList: { add() {}, remove() {} },
    getBoundingClientRect: () => ({ left: 80, top: 280, right: 240, bottom: 410 }), querySelector: () => ({ focus() {} }),
  };
  const el = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, right: 1000 }), scrollBy() {},
    closest: (selector) => ({ '.tile': tile, '.grip': tile })[selector] ?? null,
  });
  const drag = attachDrag(el, {
    canStart: () => true, toCanvas: (x, y) => ({ x, y }), topEdge: () => topEdge, bottomEdge: () => bottomEdge, onPreview() {}, onDrop() {}, onCancel() {},
  });
  const pointer = (type, clientY) => Object.assign(new Event(type), { isPrimary: true, button: 0, buttons: 1, pointerId: 1, pointerType: 'touch', clientX: 100, clientY });
  el.dispatchEvent(pointer('pointerdown', 300));
  target.dispatchEvent(pointer('pointermove', toY));
  frame(performance.now() + 1000); // zählt höchstens als 50 ms
  drag.stop();
  return scrolled.reduce((a, b) => a + b, 0);
}

test('Ziehen scrollt an der Leiste unten mit (bottomEdge), nicht erst am Fensterrand', () => {
  assert.equal(scrolledAt(640), 0, 'genau am Beginn des Randstreifens');
  assert.equal(scrolledAt(670), 15);
  assert.equal(scrolledAt(700), 30);
  assert.equal(scrolledAt(790), 30, 'hinter der Leiste nicht schneller');
  assert.equal(scrolledAt(670, { bottomEdge: 800 }), 0, 'ohne Leiste unten gilt der Fensterrand');
  assert.equal(scrolledAt(770, { bottomEdge: 800 }), 15);
  assert.equal(scrolledAt(130), -15);
});
