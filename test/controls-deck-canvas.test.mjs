// Bedienung der Deck-Fläche (ui/deck/canvas.js) ohne Browser: was auslöst und wie oft, was nie, und was am Ende aufgeräumt ist.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyDown, keyUp, openTimers, pointerCancel, pointerDown, pointerMove, pointerUp, settled, setupDom, skip, tap, tick } from './helpers/miniDom.mjs';
import { deckTemplate } from './helpers/deckApp.mjs';

const { createDeckCanvas, PAGE_LOCK_MS } = skip ? {} : await import('../dist/modules/controls/ui/deck/canvas.js');
const { createPressLock } = await import('../dist/modules/controls/ui/pressLock.js');
const HELD = 'scan-pulse';
const FINGER = { pointerType: 'touch', pointerId: 7 };

/** Fläche mit der Vorlage, Seite SCAN: PING zum Tippen, SCAN zum Halten. */
function setup({ editing = false, page = 'scan', telemetry = false, usesActions = true } = {}) {
  const dom = setupDom();
  const s = { preset: 'a', presses: [], reports: [], edits: [], notices: [], pages: 0, snapshot: null };
  const lock = createPressLock({ isEditing: () => editing });
  const deck = createDeckCanvas({
    profile: () => 'live', preset: () => s.preset, telemetry: () => telemetry, snapshot: () => s.snapshot, usesActions: () => usesActions, available: () => null,
    locked: () => lock.locked(), lock: (ms) => lock.release(ms),
    onPress: (b, ms) => {
      s.presses.push(ms === undefined ? b.id : `${b.id}:${ms}`);
      return true;
    },
    onNotice: (text) => s.notices.push(text), onEdit: (cell) => s.edits.push(cell.id), onFill() {}, canFill: () => false,
    onPage: () => s.pages++, onReport: (shown) => s.reports.push(shown), onMenu() {},
  });
  document.body.append(deck.el);
  const { layout } = deckTemplate();
  deck.render(layout, editing);
  deck.show(page);
  tick(1000); // Sperre nach dem Seitenwechsel vorbei
  return {
    dom, s, deck, layout, lock,
    tile: (id) => deck.el.querySelector(`.dk-tile[data-id="${id}"]`),
    end() {
      deck.destroy();
      lock.destroy();
      dom.restore();
    },
  };
}
const run = (name, options, fn) => test(name, { skip }, async () => {
  const env = setup(options);
  try {
    await fn(env);
  } finally {
    env.end();
  }
});
function setHidden(on) {
  document.hidden = on;
  document.dispatchEvent({ type: 'visibilitychange' });
}

// ---- Genau ein Druck ----
run('Tippen: Maus, Finger und Stift ergeben genau einen Druck', {}, ({ s, tile }) => {
  for (const o of [{}, FINGER, { ...FINGER, pointerType: 'pen' }]) {
    s.presses.length = 0;
    tap(tile('ping'), o);
    tick(1000);
    assert.deepEqual(s.presses, ['ping'], o.pointerType ?? 'mouse');
  }
  s.presses.length = 0;
  tap(tile('ping'), { ...FINGER, click: false }); // Chromium lässt den Klick kurz nach einem Wischen manchmal aus
  assert.deepEqual(s.presses, ['ping'], 'Finger ohne Klick');
});

run('Halten: genau einmal beim Loslassen, mit der Dauer', {}, ({ s, tile }) => {
  for (const o of [{}, FINGER]) {
    s.presses.length = 0;
    pointerDown(tile(HELD), o);
    tick(400);
    assert.deepEqual(s.presses, []);
    pointerUp(tile(HELD), o);
    tick(1000);
    assert.deepEqual(s.presses, [`${HELD}:400`]);
  }
});

run('Enter und Leertaste lösen trotz Wiederholung einmal aus', {}, ({ s, tile }) => {
  for (const key of ['Enter', ' ']) {
    for (const [id, want] of [['ping', 'ping'], [HELD, `${HELD}:300`]]) {
      s.presses.length = 0;
      tile(id).focus();
      keyDown(tile(id), key);
      for (let i = 0; i < 6; i++) {
        tick(50);
        keyDown(tile(id), key, true);
      }
      keyUp(tile(id), key);
      assert.deepEqual(s.presses, [want], `${JSON.stringify(key)} ${id}`);
      tick(1000);
    }
  }
});

run('Seitenkachel mit gehaltener Enter-Taste: ein Wechsel, danach löst nichts aus', {}, ({ deck, s, tile }) => {
  tile('nav-ship').focus();
  keyDown(tile('nav-ship'), 'Enter');
  assert.equal(deck.current().page, 'ship');
  deck.focusTile('gear'); // der Fokus kann während des Haltens auf einer anderen Kachel landen
  for (let i = 0; i < 10; i++) {
    tick(100);
    keyDown(document.activeElement, 'Enter', true);
  }
  assert.equal(deck.current().page, 'ship');
  assert.deepEqual(s.presses, []);
});

// ---- Kein Druck ----
run('Wischen blättert und sendet nichts, ein zu kurzes Wischen tut nichts', {}, ({ deck, s, tile }) => {
  const swipe = (from, to) => {
    pointerDown(tile('ping'), { ...FINGER, x: from });
    pointerMove(tile('ping'), { ...FINGER, x: to });
    pointerUp(tile('ping'), { ...FINGER, x: to });
  };
  swipe(100, 60);
  assert.deepEqual([deck.current().page, s.pages], ['scan', 0]);
  swipe(300, 150);
  assert.notEqual(deck.current().page, 'scan');
  assert.equal(s.pages, 1);
  assert.deepEqual(s.presses, []);
});

run('Halten abgebrochen: nichts gesendet', {}, ({ dom, deck, s, tile }) => {
  const breaks = {
    weggerutscht: () => pointerMove(tile(HELD), { ...FINGER, x: 200 }),
    pointercancel: () => pointerCancel(tile(HELD), FINGER),
    blur: () => dom.window.dispatchEvent({ type: 'blur' }),
    Seitenwechsel: () => deck.show('pilot'),
    Dialog() {
      const dialog = document.createElement('dialog');
      dialog.setAttribute('open', '');
      document.body.append(dialog);
      tick(150);
      dialog.remove();
    },
    Verbindungsabbruch: () => deck.setOnline(false),
    Hintergrund() {
      setHidden(true);
      setHidden(false);
    },
    'anderes Layout'() {
      s.preset = 'b';
      deck.render(deckTemplate().layout, false, true);
    },
    'freies Layout': () => deck.render(null),
  };
  for (const [name, abort] of Object.entries(breaks)) {
    const node = tile(HELD);
    pointerDown(node, FINGER);
    tick(200);
    assert.equal(deck.isBusy(), true, name);
    abort();
    pointerUp(node.isConnected ? node : document.body, FINGER);
    tick(1000);
    assert.deepEqual(s.presses, [], name);
    deck.setOnline(true);
    deck.render(deckTemplate().layout);
    deck.show('scan');
    tick(1000);
  }
});

run('Halten mit der Taste: Fokus weg bricht ab', {}, ({ s, tile }) => {
  tile(HELD).focus();
  keyDown(tile(HELD), ' ');
  tick(200);
  tile('ping').focus();
  keyUp(tile('ping'), ' ');
  assert.deepEqual(s.presses, []);
});

run('Verlorenes Loslassen: Der nächste Hauptzeiger verwirft das Halten, auch neben der Fläche', {}, ({ s, tile }) => {
  for (const [name, id] of [['auf einer Kachel', 'mission'], ['neben der Fläche', null]]) {
    pointerDown(tile(HELD)); // pointerup kommt nie an
    tick(3000);
    const next = (id && tile(id)) ?? document.body;
    pointerDown(next);
    pointerUp(next, { click: false });
    assert.deepEqual(s.presses, [], name);
    tick(1000);
  }
});

run('300 ms nach einem Seitenwechsel zählt kein Druck', {}, ({ deck, s, tile }) => {
  deck.show('pilot');
  tick(PAGE_LOCK_MS - 1);
  tap(tile('ping'));
  tap(tile('ping'), FINGER);
  keyDown(tile('ping'), 'Enter');
  assert.deepEqual(s.presses, []);
  tick(1);
  tap(tile('ping'));
  assert.deepEqual(s.presses, ['ping']);
  tick(1000);
  deck.show('scan');
  pointerDown(tile(HELD));
  tick(1000);
  pointerUp(tile(HELD));
  assert.equal(s.presses.length, 1, 'Halten, das in der Sperre begonnen hat');
});

run('Beim Bearbeiten öffnet ein Tipp die Kachel und sendet nichts', { editing: true }, ({ s, tile }) => {
  for (const id of ['ping', HELD]) {
    tap(tile(id));
    tap(tile(id), FINGER);
    keyDown(tile(id), 'Enter');
    tick(500);
  }
  assert.deepEqual(s.edits, ['ping', 'ping', 'ping', HELD, HELD, HELD]);
  assert.deepEqual(s.presses, []);
});

run('Zeigen und Zeichnen senden nie, auch nicht bei wechselnder Telemetrie', { telemetry: true }, ({ deck, dom, s, layout }) => {
  for (let i = 0; i < 4; i++) {
    for (const { id } of layout.pages) {
      s.snapshot = {
        source: 'grpc', status: ['connected', 'stale', 'error', 'connected'][i],
        state: { 'vehicle.speed': i, 'vehicle.masterMode': i % 2 ? 'nav' : 'scm', [layout.tiles.gear.field]: i ? 'deployed' : 'deploying', 'actor.dead': i === 3 },
      };
      deck.show(id);
      deck.render(layout);
      deck.paint();
      deck.setOnline(i % 2 === 0);
      deck.reconnected();
      dom.resize(i % 2 ? 390 : 1280, 700);
      tick(250);
    }
  }
  assert.deepEqual([s.presses, s.edits, s.pages], [[], [], 0]);
});

const masterId = (layout) => Object.keys(layout.tiles).find((id) => layout.tiles[id].type === 'master');
run('MASTR ohne bekannten Modus: beim Treiber „Spielaktion“ gesperrt, mit Grund', { page: 'pilot' }, ({ s, layout, tile }) => {
  tap(tile(masterId(layout)));
  assert.deepEqual(s.presses, []);
  assert.match(s.notices.at(-1), /Modus/);
});

// ---- Meldung an den Server: welche Kacheln zu sehen sind ----
run('onReport: anderes Deck auf gleicher Seite, versteckter Tab, Neuverbinden, Ende', { page: 'self' }, ({ deck, s, layout }) => {
  const shown = (preset) => ({ preset, page: 'self', grid: 'xl' });
  const reports = () => s.reports.splice(0);
  assert.deepEqual(reports().at(-1), shown('a'));
  deck.render(layout);
  assert.deepEqual(reports(), [], 'nichts Neues');

  localStorage.setItem('bh-controls-deck-live-b', 'self');
  s.preset = 'b';
  deck.render(structuredClone(layout));
  assert.deepEqual(reports(), [shown('b')], 'Deck B, gleiche Seite');

  setHidden(true);
  assert.deepEqual(reports(), [null]);
  deck.render(layout);
  assert.deepEqual(reports(), [], 'versteckt bleibt abgemeldet');
  setHidden(false);
  assert.deepEqual(reports(), [shown('b')]);

  deck.reconnected();
  assert.deepEqual(reports(), [shown('b')], 'der Server kennt sie nicht mehr');
  deck.destroy();
  assert.deepEqual(reports(), [null]);
  deck.reconnected();
  deck.destroy();
  assert.deepEqual(reports(), [], 'danach nichts mehr');
});

run('Deckwechsel mit aufliegendem Finger: gemeldet wird erst, was gezeigt ist', { page: 'self' }, ({ deck, dom, s, layout, tile }) => {
  s.reports.length = 0;
  pointerDown(tile('nav-self'), FINGER);
  s.preset = 'b'; // für b ist noch keine Seite gemerkt
  deck.render(structuredClone(layout));
  deck.paint();
  setHidden(false);
  deck.reconnected();
  dom.resize(1280, 700);
  assert.ok(s.reports.every((r) => r?.preset !== 'b'), JSON.stringify(s.reports));
  pointerCancel(tile('nav-self'), FINGER);
  tick(200);
  assert.deepEqual(s.reports.at(-1), { preset: 'b', page: layout.pages[0].id, grid: 'xl' });
});

// ---- Aufräumen ----
run('destroy(): kein Zeitgeber, keine Ereignisse, kein Wake Lock, und späte Aufrufe wirken nicht', {}, async ({ dom, s, deck, layout, lock, tile }) => {
  await settled();
  assert.equal(dom.wakes.length, 1);
  tap(tile('ping'));
  deck.done('ping');
  const buttons = deck.el.querySelectorAll('button');
  deck.destroy();
  lock.destroy();
  const assertClean = (when) => {
    assert.equal(openTimers(), 0, `Zeitgeber ${when}`);
    assert.equal(dom.window.listenerCount + document.listenerCount, 0, `Ereignisse ${when}`);
    assert.ok(dom.observers.every((o) => !o.on), `ResizeObserver ${when}`);
    assert.ok(dom.wakes.every((w) => w.released), `Wake Lock ${when}`);
  };
  assertClean('nach destroy()');
  s.presses.length = s.reports.length = 0;
  deck.render(layout, false, true);
  deck.show('pilot');
  deck.paint();
  deck.setOnline(true);
  deck.reconnected();
  deck.done('ping');
  for (const node of [...buttons, ...deck.el.querySelectorAll('button')]) node.click();
  await settled();
  assertClean('nach späten Aufrufen');
  assert.deepEqual([s.presses, s.reports], [[], []]);
});

test('Wake Lock, der erst nach destroy() kommt, wird wieder frei', { skip }, async () => {
  const { dom, end } = setup();
  end(); // die Anfrage läuft noch
  await settled();
  assert.ok(dom.wakes.length && dom.wakes.every((w) => w.released));
});
