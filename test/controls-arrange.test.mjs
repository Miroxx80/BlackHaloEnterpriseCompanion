// Anordnung der Controls-Fläche: fest, automatisch, untereinander.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { settleLayout, autoLayout, fitLayout, arrange, draftFor } from '../dist/modules/controls/ui/arrange.js';
import { overlaps, keyOf, visibleItems, LIMITS } from '../dist/modules/controls/ui/geometry.js';
import { readLayout, parseLayout, layoutToJson } from '../dist/modules/controls/layout.js';

const box = (x, y, w = 100, h = 100) => ({ x, y, w, h });
const boxOf = ({ x, y, w, h }) => [x, y, w, h];
const button = (id, more = {}) => ({ type: 'button', id, label: id, ...more });
const panel = (id, more = {}) => ({ type: 'panel', id, ...more });
const folder = (id, count, more = {}) => ({
  type: 'folder', id, label: id, code: 'XX',
  buttons: Array.from({ length: count }, (_, i) => ({ id: `${id}${i}`, label: `${id} ${i}` })), ...more,
});
const layoutOf = (...items) => ({ version: 2, items });
const withPanels = (...items) => layoutOf(panel('instruments'), panel('ship'), ...items, panel('log'));
const get = (layout, key) => layout.items.find((i) => keyOf(i) === key);
const boxes = (layout) => Object.fromEntries(layout.items.map((i) => [keyOf(i), boxOf(i)]));

function live() {
  const layout = withPanels(folder('start', 5), folder('flight', 3), folder('ship', 7), folder('power', 2), folder('defense', 1));
  get(layout, 'folder:start').buttons[0].guarded = true;
  return layout;
}
const ptu = () => withPanels(folder('main', 4));

function assertNoOverlap(rects, where) {
  rects.forEach((a, i) => rects.slice(i + 1).forEach((b) => assert.equal(overlaps(a, b), false, `${where}: ${a.id} und ${b.id}`)));
}
function assertValid(layout, telemetry, where) {
  assertNoOverlap(visibleItems(layout, telemetry), where);
  for (const f of layout.items.filter((i) => i.type === 'folder')) assertNoOverlap(f.buttons, `${where}, ${f.id}`);
  assert.doesNotThrow(() => parseLayout(layout), where);
}

test('LIVE 1600 ohne Telemetrie', () => {
  const out = autoLayout(live(), 1600, false);
  assert.deepEqual(boxes(out), {
    'panel:instruments': [0, 800, 1600, 310],
    'panel:ship': [0, 1120, 1600, 450],
    'folder:start': [0, 0, 795, 350],
    'folder:flight': [805, 0, 795, 210],
    'folder:ship': [805, 220, 795, 350],
    'folder:power': [0, 360, 795, 210],
    'folder:defense': [0, 580, 795, 210],
    'panel:log': [805, 580, 795, 210],
  });
  assert.deepEqual(get(out, 'folder:start').buttons.map(boxOf), [
    [0, 0, 330, 270], [340, 0, 160, 130], [510, 0, 160, 130], [340, 140, 160, 130], [510, 140, 160, 130],
  ]);
});
test('PTU 1600 mit Telemetrie', () => {
  assert.deepEqual(boxes(autoLayout(ptu(), 1600, true)), {
    'panel:instruments': [0, 0, 1600, 310],
    'panel:ship': [0, 320, 1600, 450],
    'folder:main': [0, 780, 795, 210],
    'panel:log': [805, 780, 795, 210],
  });
});
test('Spaltenzahl', () => {
  const two = (width) => {
    const out = autoLayout(withPanels(folder('a', 1), folder('b', 1)), width, true);
    return [boxOf(get(out, 'folder:a')), boxOf(get(out, 'folder:b')), get(out, 'panel:ship').w];
  };
  assert.deepEqual(two(900), [[0, 780, 900, 210], [0, 1000, 900, 210], 900]);
  assert.deepEqual(two(1069), [[0, 780, 1065, 210], [0, 1000, 1065, 210], 1065]);
  assert.deepEqual(two(1070), [[0, 780, 530, 210], [540, 780, 530, 210], 1070]);
  assert.equal(two(2400)[2], 2400);
  assert.equal(two(5000)[2], 4000, 'Panel höchstens 4000 breit');
});
test('Lose Knöpfe liegen unter allen Spalten, das Log darunter', () => {
  const out = autoLayout(withPanels(button('a'), folder('f', 4), folder('g', 1), button('b', { guarded: true })), 1600, true);
  assert.deepEqual(boxes(out), {
    'panel:instruments': [0, 0, 1600, 310],
    'panel:ship': [0, 320, 1600, 450],
    'folder:f': [0, 780, 795, 210],
    'folder:g': [805, 780, 795, 210],
    'button:a': [0, 1000, 160, 130],
    'button:b': [170, 1000, 330, 270],
    'panel:log': [0, 1280, 795, 210],
  });
  assert.deepEqual(boxes(autoLayout(layoutOf(button('a'), panel('log')), 900, false)), { 'button:a': [0, 0, 160, 130], 'panel:log': [0, 140, 900, 210] });
  assert.deepEqual(autoLayout(layoutOf(), 900, true).items, []);
});
test('Vorlagen und größte Version-1-Layouts: nichts überlappt, der Server nimmt sie an', () => {
  const template = (profile) => JSON.parse(readFileSync(`src/modules/controls/data/layouts/${profile}.json`, 'utf8'));
  const groups = (count, buttons, guarded) => ({
    version: 1,
    groups: Array.from({ length: count }, (_, g) => ({
      id: `g${g}`, label: `G${g}`, code: 'XX',
      buttons: Array.from({ length: buttons }, (_, b) => ({ id: `g${g}b${b}`, label: `B${b}`, guarded: guarded(b) })),
    })),
  });
  const cases = {
    live: template('live'), ptu: template('ptu'), leer: groups(0, 0, () => false), 'leere Gruppen': groups(12, 0, () => false),
    'eine Gruppe hervorgehoben': groups(1, 24, () => true),
    'alles normal': groups(12, 24, () => false), 'alles hervorgehoben': groups(12, 24, () => true), gemischt: groups(12, 24, (b) => b % 3 === 0),
  };
  for (const [name, v1] of Object.entries(cases)) {
    const layout = layoutToJson(readLayout(v1));
    for (const width of [900, 1069, 1070, 1280, 1600, 2400, 3840, 12000]) {
      for (const telemetry of [false, true]) assertValid(autoLayout(layout, width, telemetry), telemetry, `${name} ${width} ${telemetry}`);
    }
  }
});
test('Knöpfe werden nur kleiner, wenn der Platz sonst nicht reicht', () => {
  const guarded = (count) => {
    const f = folder('f', count);
    f.buttons.forEach((b) => { b.guarded = true; });
    return get(autoLayout(layoutOf(f), 1070, false), 'folder:f');
  };
  assert.deepEqual([guarded(14).buttons[0].h, guarded(14).h], [270, 3990]);
  assert.deepEqual([guarded(15).buttons[0].h, guarded(15).h], [130, 770]);
});
test('Maßstab', () => {
  const layout = layoutOf(button('a', box(0, 0)), panel('log', box(1300, 0, 300, 400)), panel('ship', box(0, 2000, 4000, 450)));
  const view = (avail) => { const { mode, scale, width } = arrange(layout, avail, false); return { mode, scale, width }; };
  assert.deepEqual(view(1600), { mode: 'fixed', scale: 1, width: 1600 });
  assert.deepEqual(view(1923), { mode: 'fixed', scale: 1, width: 1920 });
  assert.deepEqual(view(970), { mode: 'fixed', scale: 0.60625, width: 1600 });
  assert.deepEqual(view(880), { mode: 'fixed', scale: 0.55, width: 1600 });
  assert.equal(view(879).mode, 'stack');
  const out = arrange(layout, 1600, false);
  assert.deepEqual(out.items.map(keyOf), ['button:a', 'panel:log']);
  assert.equal(out.height, 400, 'ausgeblendete Panels zählen nicht');
});
test('Eingefrorene Ansicht gilt weiter', () => {
  const layout = layoutOf(button('a', box(0, 0)), panel('log', box(1300, 0, 300, 400)));
  const frozen = { mode: 'fixed', scale: 0.7, width: 1800 };
  // Elemente mit Box, nicht { item, wide } wie untereinander.
  assert.deepEqual(arrange(layout, 500, false, frozen), { ...frozen, height: 400, items: layout.items });
  assert.equal(arrange(layout, 1600, false, { mode: 'stack', scale: 1, width: 390 }).mode, 'stack');
  assert.equal(get(arrange(ptu(), 1000, false, { mode: 'fixed', scale: 1, width: 1600 }), 'folder:main').w, 795);
});
test('Ohne Positionen', () => {
  const out = arrange(live(), 900, false);
  assert.deepEqual([out.mode, out.scale, out.width], ['fixed', 1, 900]);
  assert.deepEqual(out.items, visibleItems(autoLayout(live(), 900, false), false));
  assert.equal(arrange(live(), 899, false).mode, 'stack');
  assert.equal(arrange(layoutOf(), 900, false).mode, 'fixed');
  assert.equal(arrange(layoutOf(), 899, false).mode, 'stack');
});
test('Handy-Reihenfolge', () => {
  const stack = (layout, telemetry = false) => arrange(layout, 390, telemetry, { mode: 'stack', scale: 1, width: 390 }).items;
  const abc = [['a', 200, 0], ['b', 0, 0], ['c', 0, 50]];
  const placed = layoutOf(
    ...abc.map(([id, x, y]) => button(id, box(x, y))),
    folder('f', 0, { ...box(0, 500, 360, 350), buttons: abc.map(([id, x, y]) => ({ id: `f${id}`, label: id, ...box(x, y) })) }),
    panel('ship', box(0, 300)),
  );
  const out = stack(placed);
  assert.deepEqual(out.map((e) => keyOf(e.item)), ['button:b', 'button:a', 'button:c', 'folder:f']);
  assert.deepEqual(out[3].buttons.map((e) => e.button.id), ['fb', 'fa', 'fc']);
  assert.equal(stack(placed, true)[3].item.id, 'ship');

  const listed = stack(layoutOf(button('z'), folder('f', 2), button('a', { guarded: true }), panel('log')));
  assert.deepEqual(listed.map((e) => [e.item.id, e.wide]), [['z', false], ['f', true], ['a', true], ['log', true]]);
  assert.deepEqual(listed[1].buttons.map((e) => [e.button.id, e.wide]), [['f0', false], ['f1', false]]);
  assert.deepEqual(stack(layoutOf(button('a', box(0, 0, 245)), button('b', box(300, 0, 250)))).map((e) => e.wide), [false, true]);
});
test('Telemetrie eingeschaltet: Knopf bleibt, Panel rückt darunter', () => {
  const layout = layoutOf(panel('instruments', box(0, 0, 900, 310)), button('a', box(0, 50, 160, 130)));
  assert.deepEqual(boxes(settleLayout(layout, true)), { 'panel:instruments': [0, 190, 900, 310], 'button:a': [0, 50, 160, 130] });
  assert.deepEqual(boxes(settleLayout(layout, false)), boxes(layout));
  assert.equal(get(arrange(layout, 900, true), 'panel:instruments').y, 190);
  // Gezogenes Panel hat trotzdem Vorrang.
  assert.deepEqual(boxes(settleLayout(layout, true, ['panel:instruments'])), { 'panel:instruments': [0, 0, 900, 310], 'button:a': [0, 320, 160, 130] });
});
test('Überlappung im Ordner lässt ihn wachsen und schiebt den Nachbarn', () => {
  const buttons = ['p', 'q'].map((id) => ({ id, label: id, ...box(0, 0, 160, 130) }));
  const layout = layoutOf(folder('f', 0, { ...box(0, 0, 360, 210), buttons }), folder('g', 0, box(0, 220, 360, 210)));
  const out = settleLayout(layout, false);
  assert.deepEqual(get(out, 'folder:f').buttons.map((b) => b.y), [0, 140]);
  assert.deepEqual(boxes(out), { 'folder:f': [0, 0, 360, 350], 'folder:g': [0, 360, 360, 210] });
  assert.deepEqual(get(settleLayout(layout, false, ['button:q']), 'folder:f').buttons.map((b) => b.y), [140, 0]);
});
test('Ordner wächst in der Breite', () => {
  const buttons = [{ id: 'p', label: 'p', ...box(170, 0, 160, 130) }];
  const out = settleLayout(layoutOf(folder('f', 0, { ...box(0, 0, 200, 210), buttons })), false);
  assert.deepEqual(boxes(out), { 'folder:f': [0, 0, 360, 210] });
});
test('Entwurf zum Bearbeiten', () => {
  const fixed = { mode: 'fixed', scale: 1, width: 1600 };
  const stack = { mode: 'stack', scale: 1, width: 390 };
  assert.deepEqual(draftFor(live(), fixed, false), autoLayout(live(), 1600, false));
  const placed = layoutOf(button('a', box(0, 0)), button('b', box(0, 50)));
  assert.deepEqual(draftFor(placed, fixed, false), settleLayout(placed, false));
  for (const layout of [live(), placed]) {
    const draft = draftFor(layout, stack, false);
    assert.deepEqual(draft, layout);
    assert.notEqual(draft, layout);
    assert.notEqual(draft.items[0], layout.items[0]);
  }
});
// ---- fitLayout: Plätze für eine feste, auch schmale Breite ----
const WIDTHS = [325, 355, 685, 710, 865];
const readJson = (path) => JSON.parse(readFileSync(`src/modules/controls/data/${path}.json`, 'utf8'));
const loose = (count, guarded = () => false) => layoutOf(...Array.from({ length: count }, (_, i) => button(`b${i}`, guarded(i) ? { guarded: true } : {})));
/** Alles außer Plätzen und Reihenfolge. */
const content = (layout) => {
  const strip = ({ x, y, w, h, buttons, ...rest }) => ({ ...rest, ...(buttons && { buttons: sorted(buttons) }) });
  const sorted = (list) => list.map(strip).sort((a, b) => (`${a.type}:${a.id}` < `${b.type}:${b.id}` ? -1 : 1));
  return sorted(layout.items);
};

function fitCases() {
  const big = autoLayout(live(), 1590, true);
  big.items.push(button('riese', box(0, 3000, 800, 600)), button('zwerg', box(900, 3000, 80, 60)));
  const mixed = withPanels(folder('f', 5), button('a', { guarded: true }), folder('g', 0), button('b'), folder('h', 8));
  const full = (guarded) => withPanels(...Array.from({ length: LIMITS.folders }, (_, n) => {
    const f = folder(`f${n}x`, LIMITS.perFolder);
    f.buttons.forEach((b) => { if (guarded) b.guarded = true; });
    return f;
  }), ...loose(LIMITS.loose, () => guarded).items);
  return {
    ...Object.fromEntries(['live', 'ptu'].map((p) => [`Standard ${p}`, layoutToJson(readLayout(readJson(`layouts/${p}`)))])),
    ...Object.fromEntries(['kampf', 'mining', 'salvage'].map((t) => [`Vorlage ${t}`, layoutToJson(parseLayout(readJson(`templates/live/${t}`)))])),
    'mit Plätzen für 1590': autoLayout(live(), 1590, true), 'eigene Größen': big, gemischt: mixed, 'gemischt 1590': autoLayout(mixed, 1590, false),
    'lose, jeder fünfte hervorgehoben': loose(14, (i) => i % 5 === 0), leer: layoutOf(), 'voll normal': full(false), 'voll hervorgehoben': full(true),
  };
}

test('fitLayout: gültig, nichts überlappt, nicht breiter als verlangt, nichts verloren, Eingabe unverändert', () => {
  for (const [name, layout] of Object.entries(fitCases())) {
    for (const width of WIDTHS) {
      for (const telemetry of [false, true]) {
        const where = `${name} ${width} ${telemetry}`;
        const before = structuredClone(layout);
        const out = fitLayout(layout, width, telemetry);
        assert.deepEqual(layout, before, where);
        assertValid(out, true, where); // true: auch ausgeblendete Panels
        assert.deepEqual(content(out), content(layout), where);
        for (const i of out.items) assert.ok(i.x + i.w <= width, `${where}: ${keyOf(i)} endet bei ${i.x + i.w}`);
      }
    }
  }
});
test('fitLayout: Das Ergebnis passt ohne Verkleinern auf den Bildschirm', () => {
  for (const [name, layout] of Object.entries(fitCases())) {
    if (!layout.items.length) continue;
    for (const width of WIDTHS) {
      const out = fitLayout(layout, width, false);
      const view = arrange(out, width, false);
      assert.deepEqual([view.mode, view.scale, view.width], ['fixed', 1, width], `${name} ${width}`);
      assert.deepEqual(view.items, visibleItems(out, false));
    }
  }
});
test('fitLayout: vorhandene Plätze bestimmen die Reihenfolge, auch im Ordner; ohne Plätze die Liste', () => {
  const order = (items) => [...items].sort((a, b) => a.y - b.y || a.x - b.x).map((i) => i.id);
  const abc = [['a', 200, 0], ['b', 0, 0], ['c', 0, 200]];
  const placed = layoutOf(...abc.map(([id, x, y]) => button(id, box(x, y))));
  const inFolder = layoutOf(folder('f', 0, { ...box(0, 0, 400, 500), buttons: abc.map(([id, x, y]) => ({ id, label: id, ...box(x, y) })) }));
  for (const width of WIDTHS) {
    assert.deepEqual(order(fitLayout(placed, width, false).items), ['b', 'a', 'c']);
    assert.deepEqual(order(fitLayout(inFolder, width, false).items[0].buttons), ['b', 'a', 'c']);
    assert.deepEqual(order(fitLayout(layoutOf(button('z'), button('a'), button('m')), width, false).items), ['z', 'a', 'm']);
  }
});
test('fitLayout: zwei Knöpfe nebeneinander am Handy, hervorgehobene über die ganze Reihe, krumme Breiten rasten ein', () => {
  const layout = layoutOf(button('a'), button('b'), button('c', { guarded: true }));
  assert.deepEqual(boxes(fitLayout(layout, 355, false)), { 'button:a': [0, 0, 170, 130], 'button:b': [180, 0, 170, 130], 'button:c': [0, 140, 350, 180] });
  assert.deepEqual(fitLayout(layout, 359.6, false), fitLayout(layout, 355, false));
});

test('Eingabe bleibt unverändert', () => {
  const overlapping = autoLayout(live(), 1600, true);
  overlapping.items.forEach((i) => { i.y = 0; i.buttons?.forEach((b) => { b.x = b.y = 0; }); });
  for (const layout of [live(), overlapping]) {
    const before = structuredClone(layout);
    if (layout === overlapping) settleLayout(layout, true, ['panel:log']);
    autoLayout(layout, 1600, true);
    for (const avail of [390, 1000, 1600]) arrange(layout, avail, true);
    for (const mode of ['fixed', 'stack']) draftFor(layout, { mode, scale: 1, width: 1600 }, true);
    assert.deepEqual(layout, before);
  }
});
