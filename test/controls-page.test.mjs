// Die ganze Controls-Seite (ui/index.js) ohne Browser, mit nachgebauter Verbindung: Verlassen während einer Antwort, Meldung der
// gezeigten Deck-Seite, Controls zeigt nur das Deck (anlegen, wechseln, wenn es fehlt), freies Layout nur als Rückfall.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openTimers, settled, setupDom, skip } from './helpers/miniDom.mjs';
import { deckTemplate } from './helpers/deckApp.mjs';

const { mount } = skip ? {} : await import('../dist/modules/controls/ui/index.js');
const FREE = { version: 2, items: [{ type: 'button', id: 'licht', label: 'Licht', key: 'l' }] };
const TEMPLATE = { ...deckTemplate(), name: 'Deck' };

/** layouts: ID -> Layout (veränderbar wie auf dem Server), choice: auf diesem Gerät gemerktes Layout, templates: was der Server anbietet. */
async function setup({ layouts = { standard: FREE, a: deckTemplate().layout, b: deckTemplate().layout }, choice, templates = [TEMPLATE], strict = true } = {}) {
  const dom = setupDom();
  if (choice) localStorage.setItem('bh-controls-preset-live', choice);
  for (const id of ['a', 'b']) localStorage.setItem(`bh-controls-deck-live-${id}`, 'self'); // gemerkte Seite je Deck
  const presets = () => Object.keys(layouts).map((id) => ({ id, name: id, ...(layouts[id].version === 3 ? { kind: 'deck' } : {}) }));
  const answer = (id) => ({ preset: id, presets: presets(), layout: layouts[id], rev: 1, driver: 'game-action', telemetry: 'off', profile: 'live', target: 'x', available: {} });
  const presetIn = (url) => new URL(url, 'http://x').searchParams.get('preset') ?? 'standard';
  const s = { sent: [], posted: [], templateGets: 0, gate: null, connect: null, on: {} };
  /** Antwort, die erst nach der Freigabe ankommt. */
  const reply = async (value) => {
    await s.gate;
    return value;
  };
  const api = {
    moduleId: 'controls', meta: { label: 'Controls' },
    get: (url) => {
      if (url.includes('/templates')) {
        s.templateGets++;
        return reply({ templates });
      }
      const id = presetIn(url);
      return reply(answer(layouts[id] ? id : 'standard')); // wie der Server: Gibt es das Layout nicht mehr, kommt Standard
    },
    put: (url) => reply({ ...answer(presetIn(url)), rev: 2 }),
    post: (url, body) => {
      s.posted.push(body);
      const id = `neu${s.posted.length}`;
      layouts[id] = body.layout;
      return reply(answer(id));
    },
    del: () => reply(answer('standard')),
    send: (type, payload) => {
      s.sent.push([type, payload]);
      return true;
    },
    on: (type, fn) => (s.on[type] = fn),
    onConnect: (fn) => (s.connect = fn), onDisconnect() {}, beforeLeave() {},
  };
  const root = document.createElement('main');
  document.body.append(root);
  const cleanup = await mount(root, api);
  await settled();
  if (strict) assert.equal(root.querySelector('.ctl-alert').hidden, true, root.querySelector('.ctl-alert').textContent);
  let left = false;
  const leave = () => {
    if (!left) cleanup();
    left = true;
    root.remove();
  };
  return {
    dom, s, root, leave, layouts,
    /** Das Layout gibt es auf dem Server nicht mehr (z. B. auf einem anderen Gerät gelöscht), die Seite bekommt die neue Liste gemeldet. */
    async removeOnServer(id) {
      delete layouts[id];
      s.on.layouts({ presets: presets() });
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
const run = (name, fn, options) => test(name, { skip }, async () => {
  const page = await setup(options);
  try {
    await fn(page);
  } finally {
    page.end();
  }
});
const views = (s) => s.sent.splice(0).filter(([type]) => type === 'deck-view').map(([, payload]) => payload);

run('Controls zeigt das Deck und hat keine Layout-Auswahl und keinen Layouts-Knopf', async ({ root }) => {
  assert.ok(document.body.classList.contains('deck-open'));
  assert.equal(root.querySelector('.layout-select'), null);
  const labels = root.querySelectorAll('button').map((b) => b.textContent);
  assert.ok(labels.some((t) => /Bearbeiten/.test(t)), labels.join('|'));
  assert.ok(!labels.some((t) => /Layouts/.test(t)), labels.join('|'));
});

for (const id of ['a', 'b']) {
  run(`Das gemerkte Deck ${id} wird gezeigt und mit seinem Layout gemeldet`, async ({ s }) => {
    assert.deepEqual(views(s), [{ preset: id, page: 'self', grid: 'xl' }]);
  }, { choice: id });
}

run('Gemerkt ist das freie Layout: Stattdessen kommt das erste Deck, und das wird gemerkt', async ({ s }) => {
  assert.ok(document.body.classList.contains('deck-open'));
  assert.deepEqual(views(s), [{ preset: 'a', page: 'self', grid: 'xl' }]);
  assert.equal(localStorage.getItem('bh-controls-preset-live'), 'a');
}, { choice: 'standard' });

run('Ohne gemerktes Layout kommt ebenfalls das erste Deck', async ({ s }) => {
  assert.ok(document.body.classList.contains('deck-open'));
  assert.deepEqual(views(s).at(-1), { preset: 'a', page: 'self', grid: 'xl' });
});

run('Gibt es noch kein Deck, wird eins aus der Vorlage angelegt und gezeigt', async ({ s, root }) => {
  assert.equal(s.posted.length, 1);
  assert.deepEqual(s.posted[0], { name: 'Deck', layout: TEMPLATE.layout });
  assert.ok(document.body.classList.contains('deck-open'));
  assert.equal(root.querySelector('.layout-select'), null);
  assert.deepEqual(views(s).at(-1), { preset: 'neu1', page: 'pilot', grid: 'xl' });
}, { layouts: { standard: FREE }, strict: false });

run('Wird das gezeigte Deck anderswo gelöscht, kommt ein anderes Deck, nicht Standard', async ({ s, removeOnServer }) => {
  views(s);
  await removeOnServer('a');
  assert.ok(document.body.classList.contains('deck-open'));
  assert.deepEqual(views(s).at(-1), { preset: 'b', page: 'self', grid: 'xl' });
  assert.equal(s.posted.length, 0, 'ein vorhandenes Deck wird gezeigt, keins angelegt');
}, { choice: 'a' });

run('Wird das letzte Deck gelöscht, entsteht ein neues aus der Vorlage', async ({ s, removeOnServer }) => {
  await removeOnServer('a');
  assert.equal(s.posted.length, 1);
  assert.ok(document.body.classList.contains('deck-open'));
}, { layouts: { standard: FREE, a: deckTemplate().layout }, choice: 'a', strict: false });

run('Ohne erreichbare Vorlage: Fehlermeldung, kein Anlegen, keine Schleife, kein altes Layout auf der Fläche', async ({ s, root }) => {
  assert.equal(s.posted.length, 0);
  assert.equal(s.templateGets, 1, 'nur ein Versuch');
  assert.equal(root.querySelector('.ctl-alert').hidden, false);
  assert.match(root.querySelector('.ctl-alert').textContent, /Vorlage/);
  assert.equal(document.body.classList.contains('deck-open'), false);
  await settled();
  assert.equal(s.templateGets, 1, 'auch nach einer Weile kein zweiter Versuch von selbst');
}, { layouts: { standard: FREE }, templates: [], strict: false });

const LATE = {
  'des Löschens des Decks': (page) => void page.removeOnServer('a'),
  'des Abgleichs nach dem Verbinden': ({ s }) => s.connect(),
  'des Speicherns': ({ click }) => click('Fertig'),
};
for (const [name, begin] of Object.entries(LATE)) {
  run(`Verlassen während ${name}: Die späte Antwort zeigt nichts mehr`, async (page) => {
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
  }, { choice: 'a' });
}
