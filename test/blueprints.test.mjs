import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp } from './helpers/startApp.mjs';
import { tmpPaths } from './helpers/tmpApp.mjs';
import { CATEGORIES, craftResult, curveAt, effect, facetsOf, filterBlueprints, toggleSlot, totalCosts } from '../dist/modules/blueprints/ui/model.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const data = read('../src/modules/blueprints/data/dataset.json');
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg ?? ''} ${a} != ${b}`);
const byName = (name) => ({ ...data.blueprints.find((b) => b.name === name), stats: data.stats });
const greatsword = byName('10-Series Greatsword Cannon');

test('Datensatz: IDs eindeutig, Kategorien und Werte bekannt, Kurven lückenlos bis 1000', () => {
  assert.equal(new Set(data.blueprints.map((b) => b.id)).size, data.blueprints.length);
  for (const b of data.blueprints) {
    assert.ok(CATEGORIES[b.cat], b.id);
    assert.ok(b.slots.length && b.time > 0, b.id);
    assert.ok(b.slots.every((s) => s.material && s.amount > 0), b.id);
    for (const s of b.slots) for (const m of s.mods) {
      assert.ok(data.stats[m.stat], `${b.id} ${m.stat}`);
      m.curve.forEach((c, i) => i && assert.equal(c[0], m.curve[i - 1][1] + 1, `${b.id} ${m.stat}: Lücke`));
      assert.equal(m.curve.at(-1)[1], 1000, `${b.id} ${m.stat}`);
    }
  }
  for (const c of data.contracts) for (const [pool] of c.pools) assert.ok(data.pools[pool]?.length, c.title);
  assert.ok(data.pools.flat().every((i) => i >= -1 && i < data.blueprints.length));
});

test('Abgleich mit StarHead (1718) und sc-craft.tools (1711): zusammen 1721 Baupläne', () => {
  assert.equal(data.blueprints.length, 1721);
  assert.equal(data.blueprints.filter((b) => b.extra).length, 87);
  assert.equal(data.extra.count, 87);
  const count = (re) => data.blueprints.filter((b) => re.test(b.id)).length;
  // StarHead ohne zwei namenlose Kühler und den Cambio-Kanister; sc-craft.tools ohne Metamaterial-Tests, Probe und Propulsor
  assert.equal(data.blueprints.length - count(/javelin|pioneer|salvage_repair_01_filled/), 1718);
  assert.equal(data.blueprints.length - count(/^carryable_/), 1711);
  // Kategorien wie bei StarHead (dort ohne die zwei Kühler und den Kanister)
  const cats = Object.fromEntries(Object.keys(CATEGORIES).map((c) => [c, data.blueprints.filter((b) => b.cat === c).length]));
  assert.deepEqual([cats.armor, cats.fps, cats.attachment - 1, cats.component - 2, cats.gun], [942, 212, 70, 327, 99]);
});

test('Abgleich mit dem Citizen Starter Guide (5.0.205.33738): Rezepte, Wirkung und Grundwerte', () => {
  const recipe = (name) => byName(name).slots.map((s) => [s.material, s.amount, s.unit, s.minQuality ?? 0]);
  assert.deepEqual(recipe('Metamaterial Test #146'), [['Stileron', 1, 'SCU', 700], ['Ouratite', 1, 'SCU', 700]]);
  assert.deepEqual(recipe('Metamaterial Test #152'), [['Titanium', 6, 'SCU', 700], ['Riccite', 2, 'SCU', 700], ['Yormandi Eye', 4, 'Stk', 0]]);
  assert.deepEqual(recipe('Metamaterial Test #173'), [['Savrilium', 10, 'SCU', 600], ['WiDoW', 8, 'SCU', 0], ['Pouchweed', 4, 'Stk', 0]]);
  // Der Power Regulator der Parallax wirkt auf den Schaden, genau einmal
  assert.deepEqual(byName('Parallax Energy Assault Rifle').slots[2].mods, [{ stat: 'weapon_damage', curve: [[0, 1000, 0.9, 1.1]] }]);
  for (const b of data.blueprints) for (const s of b.slots) assert.equal(new Set(s.mods.map((m) => m.stat)).size, s.mods.length, `${b.id} ${s.name}: Wirkung doppelt`);
  // Echte Feuerrate statt Beschreibungstext ("1,100 rpm" wurde als 1 gelesen); Auflade-Waffen behalten den Text
  for (const [name, rate] of [['C54 SMG', 925], ['Arclight Pistol', 700], ['Hellion Pistol', 180], ['Arrowhead Sniper Rifle', 50]]) assert.equal(byName(name).base.weapon_firerate, rate, name);
  assert.equal(byName('Hellion Pistol').base.weapon_damage, 41);
  assert.deepEqual(byName('Hellion Pistol').returns, [['Copper', 0.005, 'SCU'], ['Dolivine', 2, 'Stk']]);
});

test('Aufträge: echte Titel statt Platzhalter, alle Titel von sc-craft.tools dabei', () => {
  const titles = new Set(data.contracts.flatMap((c) => c.title.split(' / ')));
  assert.deepEqual([...titles].filter((t) => /~mission|\||^‹[^›]*›$/.test(t.replace(' | ‹Danger›', ''))), []);
  for (const t of ['Bleeding Edge Tech', 'Getting Our Gear Back', 'Bad at Goodbyes', 'Legendary Info?', 'Convoy Under Attack', 'Shattered Blade Strike', 'Raid on Xenothreat', 'Verified Bounty: ‹TargetName›']) assert.ok(titles.has(t), t);
});

test('Materialien heißen wie im Reiter Mining Location (für den Sprung zu den Fundorten)', () => {
  const ui = readFileSync(new URL('../src/modules/blueprints/ui/index.js', import.meta.url), 'utf8');
  const names = { 'Pressurized Ice': 'Ice', 'Saldynium (Ore)': 'Saldynium' };
  for (const n of Object.keys(names)) assert.ok(ui.includes(`'${n}': '${names[n]}'`), n);
  const mined = new Set(Object.values(read('../src/modules/mining-location/data/dataset.json').rocks).flatMap((r) => r.parts.map((p) => p.material)));
  const missing = [...new Set(data.blueprints.flatMap((b) => b.slots.map((s) => s.material)))].filter((m) => !mined.has(names[m] ?? m));
  assert.deepEqual(missing.sort(), ['Degnous Root', 'Elespo', 'Pouchweed', 'Recycled Material Composite', 'WiDoW', 'Yormandi Eye']);
  for (const m of missing) assert.match(ui, new RegExp(`NOT_MINED = .*'${m}'`), m);
});

test('10-Series Greatsword Cannon: Materialien wie in der Vorlage, Qualität 500 ändert nichts', () => {
  assert.deepEqual(greatsword.slots.map((s) => [s.name, s.material, s.amount, s.unit]), [['Frame', 'Iron', 0.64, 'SCU'], ['Cycler', 'Riccite', 0.09, 'SCU'], ['Barrel', 'Titanium', 0.32, 'SCU']]);
  for (const r of craftResult(greatsword, [500, 500, 500])) {
    near(r.value, 1, r.stat);
    assert.equal(r.better, 0);
    near(r.result, r.base);
  }
});

test('Ergebnis: gleiche Werte multipliziert, Grundwert eingerechnet', () => {
  const max = Object.fromEntries(craftResult(greatsword, [1000, 1000, 1000]).map((r) => [r.stat, r]));
  near(max.health_maxhealth.result, 850 * 1.1);
  near(max.weapon_damage.value, 1.05 * 1.05);
  assert.equal(max.weapon_damage.better, 1);
  const mixed = Object.fromEntries(craftResult(greatsword, [0, 0, 1000]).map((r) => [r.stat, r]));
  near(mixed.health_maxhealth.value, 0.9);
  assert.equal(mixed.health_maxhealth.better, -1);
  near(mixed.weapon_damage.value, 0.95 * 1.05);
});

test('Kurven: Abschnitte, Ränder und Zuschläge', () => {
  const two = [[0, 500, 0.8, 1], [501, 1000, 1, 1.2]];
  for (const [q, v] of [[0, 0.8], [250, 0.9], [500, 1], [501, 1], [1000, 1.2]]) near(curveAt(two, q), v, q);
  const late = [[500, 1000, 1, 1.2]];
  near(curveAt(late, 100), 1, 'unter dem Anfang gilt der Anfang');
  const pips = data.blueprints.flatMap((b) => b.slots.flatMap((s) => s.mods)).find((m) => m.add);
  assert.ok(effect(pips, 0).value < 0 && effect(pips, 1000).value > 0);
  assert.ok(Number.isInteger(effect(pips, 730).value));
});

test('Rückstoß: weniger ist besser', () => {
  const recoil = data.blueprints.flatMap((b) => b.slots.flatMap((s) => s.mods)).find((m) => m.stat === 'weapon_recoil_kick');
  const best = effect(recoil, 1000);
  assert.ok(best.value < 1);
  assert.equal(best.better, 1);
  assert.equal(effect(recoil, 0).better, -1);
});

test('Bedarf und Wahl "2 von 3"', () => {
  assert.deepEqual(totalCosts(greatsword, 3), [['Iron', 1.92, 'SCU'], ['Riccite', 0.27, 'SCU'], ['Titanium', 0.96, 'SCU']]);
  const choose = data.blueprints.find((b) => b.choose);
  assert.equal(choose.choose, 2);
  assert.equal(choose.slots.length, 3);
  assert.equal(totalCosts(choose, 1, [true, false, true]).length, 2);
  assert.deepEqual(toggleSlot([0, 1], 2, 2), [1, 2], 'das am längsten gewählte Teil fällt weg');
  assert.deepEqual(toggleSlot([0, 1], 1, 2), [0, 1], 'abwählen geht nur durch ein anderes');
});

test('API und Filter: Liste, einzelner Bauplan mit Aufträgen, unbekannte ID', async () => {
  const app = await startApp({ overrides: { server: { host: '127.0.0.1', port: 0 } }, ...tmpPaths('bh-blueprints-') });
  try {
    const base = `http://127.0.0.1:${app.port}`;
    const { blueprints: list } = await (await fetch(`${base}/api/blueprints/data`)).json();
    assert.equal(list.length, data.blueprints.length);
    const got = await (await fetch(`${base}/api/blueprints/item?id=${greatsword.id}`)).json();
    const row = list.find((b) => b.id === greatsword.id);
    assert.equal(got.rewards.length, row.contracts);
    assert.ok(got.rewards.length > 0 && got.rewards.every((r) => r.giver === 'Headhunters' && r.systems[0] === 'Pyro' && r.chance === 14.3 && !('pools' in r)));
    assert.equal((await fetch(`${base}/api/blueprints/item?id=gibtesnicht`)).status, 404);
    assert.equal((await fetch(`${base}/api/blueprints/item`)).status, 404);

    assert.deepEqual(filterBlueprints(list, { search: 'greatsword 10-series' }).map((b) => b.id), [greatsword.id]);
    assert.ok(filterBlueprints(list, { rewardOnly: true }).every((b) => b.contracts > 0));
    const s2 = filterBlueprints(list, { cat: 'component', facets: { size: '2', type: 'Cooler' } });
    assert.ok(s2.length && s2.every((b) => b.size === 2 && b.type === 'Cooler'));
    assert.ok(filterBlueprints(list, { material: 'Savrilium' }).every((b) => b.costs.some(([m]) => m === 'Savrilium')));
    assert.deepEqual(facetsOf(list, ''), {});
    assert.deepEqual(facetsOf(list, 'armor').weight, ['Heavy', 'Light', 'Medium']);
    const byCount = filterBlueprints(list, { sort: 'contracts' }).map((b) => b.contracts);
    assert.deepEqual(byCount, [...byCount].sort((a, b) => b - a));
    for (const f of ['index.js', 'model.js']) assert.equal((await fetch(`${base}/modules/blueprints/${f}`)).status, 200, f);
  } finally {
    await app.stop();
  }
});
