// Deck, einfache Kacheln: jede Zeile der Zustandstabelle, Texte bleiben in der Kachel und werden maskiert.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { COLORS as C } from '../src/modules/controls/ui/deck/tokens.js';
import { DEFS, bandOf, esc, face, fit, fitValue, isCompact, widthOf } from '../src/modules/controls/ui/deck/draw.js';
import { folder, gauge, lamp, page, toggle, toggleState, trigger } from '../src/modules/controls/ui/deck/tiles.js';
import { assertSound, texts, words } from './controls-deck-svg.mjs';

const one = (svg, t) => texts(svg).find((x) => x.t === t);
const small = { compact: true };

test('Schalter: aus, an, Übergang, wartet', () => {
  const off = toggle({ label: 'GEAR', state: 'off' });
  assert.equal(one(off, 'GEAR').fill, C.value);
  assert.doesNotMatch(off, /class="dk-/);
  const on = toggle({ label: 'GEAR', state: 'on' });
  assert.equal(one(on, 'GEAR').fill, C.ready);
  assert.match(on, /url\(#dk-glow\)/, 'LED leuchtet');
  for (const state of ['deploying', 'waiting']) {
    const s = toggle({ label: 'GEAR', state });
    assert.equal(one(s, 'GEAR').fill, C.caution);
    assert.match(s, /class="dk-spin"/);
    assert.match(s, /class="dk-pulse"/);
  }
  assert.match(toggle({ label: 'GEAR', state: 'retracting' }), /class="dk-spin dk-reverse"/);
});

test('Schalter ohne Wert sieht nie wie "aus" aus', () => {
  assert.doesNotMatch(toggle({ label: 'GEAR', state: 'off' }), /stroke-dasharray/);
  for (const state of ['unknown', undefined, null, 'quatsch', 'constructor']) {
    const s = toggle({ label: 'GEAR', state });
    assert.equal(one(s, 'GEAR').fill, C.absentText, String(state));
    assert.ok(words(s).includes('NO DATA'));
    const c = toggle({ label: 'GEAR', state }, small);
    assert.deepEqual(words(c), ['GEAR']);
    assert.match(c, /stroke-dasharray="9 7"/, 'im kleinen Raster gestrichelt statt Text');
  }
  assert.ok(words(toggle({ label: 'GEAR', state: 'unavailable' })).includes('N/A'));
});

test('Telemetrie-Werte als Schalterzustand', () => {
  const rows = [
    [true, 'on'], [false, 'off'], ['deployed', 'on'], ['retracted', 'off'], ['deploying', 'deploying'], ['retracting', 'retracting'],
    ['on', 'on'], ['off', 'off'], ['unavailable', 'unavailable'], ['open', 'on'], ['closed', 'off'], ['locked', 'on'], ['unlocked', 'off'],
  ];
  for (const [raw, want] of rows) assert.equal(toggleState(raw), want, String(raw));
  assert.equal(toggleState(true, { invert: true }), 'off');
  assert.equal(toggleState(false, { invert: true }), 'on');
  assert.equal(toggleState('unavailable', { invert: true }), 'unavailable');
  for (const raw of [undefined, null, 0, 1, {}, 'toString']) assert.equal(toggleState(raw, { invert: true }), 'unknown');
});

test('Warnlampe: sechs Zustände, kein Wert, Blinken', () => {
  const colors = { off: C.lampOff, nominal: C.lampNominal, minorOn: C.lampMinor, minorFlashing: C.lampMinor, majorOn: C.lampMajor, majorFlashing: C.lampMajor };
  const seen = new Set();
  for (const [state, color] of Object.entries(colors)) {
    const s = lamp({ label: 'SHLD', state });
    assert.ok(s.includes(color), state);
    assert.equal(s.includes('dk-blink'), state.endsWith('Flashing'), state);
    assert.equal(s.includes('dk-fast'), state === 'majorFlashing', state);
    seen.add(s);
  }
  assert.equal(seen.size, 6);
  const none = lamp({ label: 'SHLD' });
  assert.match(none, /stroke-dasharray/);
  assert.ok(words(none).includes('NO DATA'));
  assert.ok(!seen.has(none));
});

test('Blinken höchstens 2 Hz, bei reduzierter Bewegung steht alles', () => {
  const css = readFileSync(new URL('../web/deck.css', import.meta.url), 'utf8');
  const times = [...css.matchAll(/\.(dk-[a-z]+) \{ animation(?:-duration)?: (?:dk-[a-z]+ )?(\d*\.?\d+)s/g)];
  assert.ok(times.length >= 8);
  for (const [, name, time] of times) assert.ok(Number(time) >= 0.5, `${name}: ${time} s`);
  assert.match(css, /prefers-reduced-motion: reduce\) \{\s*\.dk-face \* \{ animation: none !important; \}/);
  const used = [lamp({ label: 'A', state: 'majorFlashing' }), toggle({ label: 'A', state: 'deploying' }), gauge({ label: 'A', text: '1', value: 1, low: { critical: 2 } })].join('');
  for (const [, list] of used.matchAll(/class="([^"]+)"/g)) {
    for (const c of list.split(' ')) if (c !== 'dk-value') assert.ok(css.includes(`.${c}`), c);
  }
});

test('Anzeige: normal, Warnung, kritisch, ohne Wert', () => {
  const th = { low: { warning: 50, danger: 20, critical: 10 } };
  const at = (v) => gauge({ label: 'H2 FUEL', text: String(v), value: v, ratio: v / 100, ...th });
  assert.equal(one(at(73), '73').fill, C.value);
  assert.equal(one(at(50), '50').fill, C.caution);
  assert.equal(one(at(20), '20').fill, C.danger);
  assert.doesNotMatch(at(20), /dk-critical/);
  assert.match(at(9), /dk-critical/);
  for (const text of [null, undefined, '', '  ', NaN, {}]) {
    for (const view of [undefined, 'bar', 'cells', 'tank', 'ring', 'line', 'side', 'segments']) {
      const s = gauge({ label: 'H2 FUEL', text, value: 0, ratio: 0, history: [0.5, 0.6], view, look: 'health', ...th });
      assert.deepEqual(words(s), ['H2 FUEL', '—'], `${view}`);
      assert.equal(one(s, '—').fill, C.absentText);
      assert.ok(!s.includes(C.track), 'kein leerer Balken');
    }
  }
  assert.ok(words(gauge({ label: 'X', text: '0', ratio: 0 })).includes('0'), 'eine echte 0 bleibt 0');
  assert.equal(bandOf(undefined, th), 'ok');
  assert.equal(bandOf(40, { high: { warning: 40 } }), 'warning');
});

test('Anzeige: Darstellungen, Nachlauf, Lücken im Verlauf', () => {
  const g = (o) => gauge({ label: 'SHIELDS', text: '45', value: 45, ratio: 0.45, ...o });
  const seen = new Set(['number', 'bar', 'side', 'tank', 'cells', 'ring', 'segments'].map((view) => g({ view })));
  assert.equal(seen.size, 7);
  const lost = (trail) => g({ view: 'cells', look: 'shield', trail }).split(C.trailShield).length - 1;
  assert.equal(lost(0.7), 4, '0,45 -> 7 Reihen, 0,7 -> 11 Reihen');
  assert.equal(lost(0.2), 0, 'kein Nachlauf unter dem Wert');
  assert.equal(lost(undefined), 0);
  assert.ok(g({ view: 'tank', trail: 0.9, look: 'health' }).includes(C.trailHealth));
  assert.equal(gauge({ label: 'A', text: '5', view: 'bar' }), gauge({ label: 'A', text: '5' }), 'ohne Anteil kein Balken');
  const line = (history) => gauge({ label: 'SPEED', text: '5', view: 'line', history });
  assert.equal(line([0.1, 0.2, null, 0.4, 0.5]).split('mask=').length - 1, 2, 'zwei Stücke, keine Linie über die Lücke');
  assert.doesNotMatch(line([0.1, 0.2, null]), /<circle/, 'kein Punkt ohne jüngsten Wert');
  for (const h of [undefined, [], [0.5], [null], [NaN, 2, -1]]) assertSound(line(h), JSON.stringify(h));
});

test('Aktion, gesperrt, nicht verfügbar, halten', () => {
  const t = (o) => trigger({ label: 'EJECT', icon: 'eject', tint: 'seat_general', ...o });
  assert.equal(one(t({}), 'EJECT').fill, C.action);
  assert.equal(one(t({ danger: true }), 'EJECT').fill, C.danger);
  const locked = t({ danger: true, locked: true, held: true });
  assert.equal(one(locked, 'EJECT').fill, C.actionLocked);
  assert.ok(locked.includes(C.lock), 'Schloss');
  assert.ok(!words(locked).includes('HOLD'));
  assert.ok(!locked.includes(C.danger));
  assert.equal(one(t({ unavailable: true }), 'EJECT').fill, C.actionLocked);
  assert.ok(words(t({ held: true })).includes('HOLD'));
  assert.notEqual(trigger({ label: 'A', held: true }, small), trigger({ label: 'A' }, small), 'Halten bleibt auch klein erkennbar');
  assertSound(trigger({ label: 'A', icon: 'constructor', tint: '__proto__' }), 'unbekanntes Symbol');
});

test('Seite und Ordner', () => {
  const on = page({ label: 'SHIP', active: true, arrow: true, crumb: 'WEP', index: 2, count: 9 });
  assert.deepEqual(words(on), ['WEP', 'SHIP']);
  assert.equal(one(on, 'SHIP').fill, C.face);
  assert.deepEqual(words(page({ label: 'SHIP', active: true, crumb: 'WEP', index: 2, count: 9 }, small)), ['SHIP']);
  assert.deepEqual(words(folder({ label: 'HAPPY', icon: 'fun' })), ['HAPPY', 'FOLDER']);
  assert.deepEqual(words(folder({ label: 'SOCIAL', back: true })), ['SOCIAL', 'BACK']);
  assert.deepEqual(words(folder({ label: 'HAPPY', icon: 'fun' }, small)), ['HAPPY']);
  assertSound(page({ label: 'A', count: 1e9, index: 3 }), 'viele Seiten');
});

test('Schleier: veraltet, offline, tot, INOP, Passphrase', () => {
  const inner = gauge({ label: 'H2 FUEL', text: '73', ratio: 0.73 });
  const veil = (v) => face(inner, { veil: v });
  assert.ok(words(veil('stale')).includes('STALE') && words(veil('stale')).includes('73'), 'letzter Wert bleibt');
  assert.match(veil('stale'), /class="dk-veil"/);
  assert.ok(words(veil('offline')).includes('OFFLINE'));
  assert.match(veil('dead'), /class="dk-still"/);
  assert.ok(veil('dead').includes(C.deadRim));
  assert.deepEqual(words(veil('inop')), ['INOP']);
  assert.deepEqual(words(veil('passphrase')), ['PASSPHRASE']);
  assert.equal(veil('toString'), veil('offline'), 'unbekannter Schleier: lieber offline als echt');
  assert.ok(!words(face(inner)).includes('STALE'));
  for (const v of ['stale', 'offline', 'dead', 'inop', 'passphrase']) {
    for (const compact of [false, true]) assertSound(face(inner, { veil: v, compact }), v);
  }
  assert.equal(face(inner), face(inner), 'gleiche Daten, gleicher Text');
});

const VIEWS = ['number', 'bar', 'side', 'tank', 'cells', 'ring', 'segments', 'line'];
const ALL = {
  toggle: (label, o) => ['on', 'off', 'deploying', 'unknown', 'unavailable'].map((state) => toggle({ label, state }, o)),
  lamp: (label, o) => ['majorFlashing', 'off', undefined].map((state) => lamp({ label, state }, o)),
  trigger: (label, o) => [trigger({ label, icon: 'ping', held: true }, o), trigger({ label, locked: true }, o)],
  page: (label, o) => [page({ label, arrow: true, crumb: label, active: true, count: 9, index: 1 }, o), page({ label }, o)],
  folder: (label, o) => [folder({ label, icon: 'fun' }, o), folder({ label, back: true }, o)],
  gauge: (label, o) => VIEWS.flatMap((view) => [label, '-1234.5', '100', 'OVERDOSE'].map((text) => gauge({ label, text, ratio: 0.5, view, history: [0, 1] }, o))),
};

test('Kein Text ragt aus der Kachel', () => {
  const labels = ['G', 'GEAR', 'WINDCOMP', 'HEART RATE', 'Fahrwerk ausfahren und einfahren', 'WWWWWWWWWWWWWWWWWWWW', '漢字漢字漢字漢字漢字漢字', '🚀'.repeat(20), '', ' ', 'ÄÖÜß', '\u202eGEAR\u0000'];
  for (const [kind, draw] of Object.entries(ALL)) {
    for (const label of labels) {
      for (const compact of [false, true]) for (const svg of draw(label, { compact })) assertSound(svg, `${kind} "${label}"`);
    }
  }
});

test('Kleines Raster: keine Beschriftung unter 18 Einheiten (11 px bei 86 px)', () => {
  assert.equal(isCompact(95), true);
  assert.equal(isCompact(96), false);
  for (const [kind, draw] of Object.entries({ ...ALL, gauge: (label, o) => VIEWS.map((view) => gauge({ label, text: '7', ratio: 0.5, view }, o)) })) {
    for (const label of ['GEAR', 'WINDCOMP', 'HEART RATE', 'Fahrwerk ausfahren']) {
      for (const svg of draw(label, small)) for (const x of texts(svg)) assert.ok(x.size >= 18, `${kind} "${x.t}": ${x.size}`);
    }
  }
});

test('Text von außen bleibt Text', () => {
  const evil = `<script>alert(1)</script>"'&`;
  assert.equal(esc(evil), '&lt;script&gt;alert(1)&lt;/script&gt;&quot;&#39;&amp;');
  for (const draw of Object.values(ALL)) for (const label of [evil, '<b>', '"x=']) for (const svg of draw(label, {})) assertSound(svg, label);
  const s = toggle({ label: '<script>', state: 'on' });
  assert.doesNotMatch(s, /<script/);
  assert.equal(one(s, '<script>').fill, C.ready);
  const attack = '"/><script>x</script>';
  const all = [
    trigger({ label: 'A', icon: attack, tint: attack }), folder({ label: 'A', icon: attack }), page({ label: 'A', index: attack, count: attack }),
    gauge({ label: 'A', text: '1', value: attack, ratio: attack, trail: attack, view: attack, look: attack, history: [attack] }),
    lamp({ label: 'A', state: attack }), toggle({ label: 'A', state: attack }), face('', { veil: attack }),
  ].join('');
  assert.doesNotMatch(all, /script/, 'auch Symbol, Farbe, Zahlen und Darstellung');
});

test('Einpassen: verkleinern vor kürzen, Zahlen bleiben ganz', () => {
  assert.deepEqual(fit('GEAR', 112, 32, 14), { t: 'GEAR', size: 32 });
  const shrunk = fit('HEART RATE', 112, 32, 14);
  assert.ok(shrunk.t === 'HEART RATE' && shrunk.size < 32 && widthOf(shrunk.t, shrunk.size) <= 112);
  assert.match(fit('EINE SEHR LANGE BESCHRIFTUNG', 112, 32, 14).t, /^EINE.*…$/);
  assert.equal(fitValue('1,234,567.89', 62, 44, 18).t, '1,234,567.89');
  const xs = (t) => gauge({ label: 'A', text: t }).match(/<text x="([\d.]+ [\d. ]+)"/)[1];
  assert.equal(xs('11'), xs('88'), 'gleich breite Ziffern');
});

test('Gemeinsame Definitionen: jede Referenz ist vorhanden', () => {
  const all = Object.values(ALL).flatMap((draw) => draw('A', {})).join('');
  const refs = [...`${all}${DEFS}`.matchAll(/url\(#([\w-]+)\)/g)];
  assert.ok(refs.length > 5);
  for (const [, id] of refs) assert.ok(DEFS.includes(`id="${id}"`), id);
});
