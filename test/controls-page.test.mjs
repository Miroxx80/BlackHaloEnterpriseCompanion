// Die ganze Controls-Seite (ui/index.js) ohne Browser, mit nachgebauter Verbindung: Verlassen während einer Antwort, Meldung der
// gezeigten Deck-Seite, freies Layout mit der Tastatur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyDown, keyUp, openTimers, settled, setupDom, skip, tap, tick } from './helpers/miniDom.mjs';
import { deckTemplate } from './helpers/deckApp.mjs';

const { mount } = skip ? {} : await import('../dist/modules/controls/ui/index.js');
const FREE = { version: 2, items: [{ type: 'button', id: 'licht', label: 'Licht', key: 'l' }] };

async function setup() {
  const dom = setupDom();
  const layouts = { standard: FREE, a: deckTemplate().layout, b: deckTemplate().layout };
  const presets = Object.keys(layouts).map((id) => ({ id, name: id, ...(layouts[id].version === 3 ? { kind: 'deck' } : {}) }));
  const answer = (id) => ({ preset: id, presets, layout: layouts[id], rev: 1, driver: 'game-action', telemetry: 'off', profile: 'live', target: 'x', available: {} });
  const presetIn = (url) => new URL(url, 'http://x').searchParams.get('preset') ?? 'standard';
  const s = { sent: [], gate: null, connect: null };
  /** Antwort, die erst nach der Freigabe ankommt. */
  const reply = async (value) => {
    await s.gate;
    return value;
  };
  const api = {
    moduleId: 'controls', meta: { label: 'Controls' },
    get: (url) => reply(url.includes('/templates') ? { templates: [] } : answer(presetIn(url))),
    put: (url) => reply({ ...answer(presetIn(url)), rev: 2 }),
    post: () => reply(answer('b')),
    del: () => reply(answer('standard')),
    send: (type, payload) => {
      s.sent.push([type, payload]);
      return true;
    },
    on() {}, onConnect: (fn) => (s.connect = fn), onDisconnect() {}, beforeLeave() {},
  };
  const root = document.createElement('main');
  document.body.append(root);
  const cleanup = await mount(root, api);
  assert.equal(root.querySelector('.ctl-alert').hidden, true, root.querySelector('.ctl-alert').textContent);
  let left = false;
  const leave = () => {
    if (!left) cleanup();
    left = true;
    root.remove();
  };
  return {
    dom, s, root, leave,
    async choose(id) {
      const select = root.querySelector('.layout-select');
      select.value = id;
      select.dispatchEvent({ type: 'change' });
      await settled();
    },
    click: (label) => root.querySelectorAll(`button[aria-label="${label}"]`).find((b) => b.shown).click(),
    holdAnswers() {
      let release;
      s.gate = new Promise((r) => (release = r));
      return release;
    },
    end() {
      leave();
      dom.restore();
    },
  };
}
const run = (name, fn) => test(name, { skip }, async () => {
  const page = await setup();
  try {
    await fn(page);
  } finally {
    page.end();
  }
});

run('Deck A und B auf gleicher Seite: Der Wechsel wird mit dem Layout gemeldet', async ({ s, choose }) => {
  const views = () => s.sent.splice(0).filter(([type]) => type === 'deck-view').map(([, payload]) => payload);
  for (const id of ['a', 'b']) localStorage.setItem(`bh-controls-deck-live-${id}`, 'self');
  await choose('a');
  assert.deepEqual(views(), [{ preset: 'a', page: 'self', grid: 'xl' }]);
  await choose('b');
  assert.deepEqual(views(), [{ preset: 'b', page: 'self', grid: 'xl' }]);
  await choose('standard');
  assert.deepEqual(views(), [null]);
});

const LATE = {
  'eines Layoutwechsels': (page) => void page.choose('b'),
  'des Abgleichs nach dem Verbinden': ({ s }) => s.connect(),
  'des Speicherns': ({ click }) => click('Fertig'),
};
for (const [name, begin] of Object.entries(LATE)) {
  run(`Verlassen während ${name}: Die späte Antwort zeigt nichts mehr`, async (page) => {
    await page.choose('a');
    assert.ok(document.body.classList.contains('deck-open'));
    if (name === 'des Speicherns') {
      page.click('Bearbeiten');
      await settled();
    }
    const release = page.holdAnswers();
    begin(page);
    page.leave();
    page.s.sent.length = 0;
    const assertClean = (when) => {
      assert.equal(document.body.classList.contains('deck-open'), false, `deck-open ${when}`);
      assert.equal(openTimers(), 0, `Zeitgeber ${when}`);
      assert.equal(page.dom.window.listenerCount, 0, `Ereignisse ${when}`);
      assert.ok(page.dom.wakes.every((w) => w.released), `Wake Lock ${when}`);
      assert.deepEqual(page.s.sent, [], when);
      assert.equal(location.reloads, 0, when);
    };
    assertClean('nach dem Verlassen');
    release();
    await settled();
    assertClean('nach der Antwort');
  });
}

run('Freies Layout: gehaltene Enter-Taste sendet einmal', async ({ s, root }) => {
  tick(1000);
  const key = root.querySelector('.key');
  s.sent.length = 0;
  key.focus();
  keyDown(key, 'Enter');
  for (let i = 0; i < 5; i++) {
    tick(40);
    keyDown(key, 'Enter', true);
  }
  keyUp(key, 'Enter');
  assert.deepEqual(s.sent, [['press', { id: 'licht', preset: 'standard' }]]);
  tick(1000);
  tap(key);
  assert.equal(s.sent.length, 2, 'danach geht es normal weiter');
});
