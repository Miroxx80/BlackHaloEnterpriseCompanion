import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp } from './helpers/startApp.mjs';
import { tmpPaths } from './helpers/tmpApp.mjs';
import { byMaterial, filterLocations, materialsOf, maxContent } from '../dist/modules/mining-location/ui/model.js';

const data = JSON.parse(readFileSync(new URL('../src/modules/mining-location/data/dataset.json', import.meta.url), 'utf8'));
const mining = JSON.parse(readFileSync(new URL('../src/modules/mining/data/dataset.json', import.meta.url), 'utf8'));
const place = (id) => data.locations.find((l) => l.id === id);

test('Datensatz: alle Orte des Mining-Moduls, gleiche Namen und Schiffs-Anteile, gleicher Build', () => {
  assert.equal(data.build, mining.build);
  for (const l of mining.signatures.locations) {
    const here = place(l.id);
    assert.equal(here?.name, l.name, l.id);
    const ship = here.methods.find((m) => m.type === 'ship');
    assert.deepEqual(ship.ores.map((o) => o.p).sort(), l.ores.map((o) => +(o.p * 100).toFixed(2)).sort(), l.id);
  }
  assert.equal(data.locations.length, mining.signatures.locations.length + data.locations.filter((l) => l.extra).length);
});

test('Datensatz: Verweise stimmen, Anteile ergeben zusammen etwa 100 % (außer feste Vorkommen)', () => {
  assert.equal(new Set(data.locations.map((l) => l.id)).size, data.locations.length);
  for (const l of data.locations) for (const m of l.methods) {
    for (const o of m.ores) assert.equal(data.rocks[o.rock]?.type, m.type, `${l.id} ${o.rock}`);
    if (m.share !== null) assert.ok(Math.abs(m.ores.reduce((s, o) => s + o.p, 0) - 100) < 0.2, `${l.id} ${m.type}`);
  }
});

test('Stand 5.0.0: Euterpe hat andere Anteile beim Fahrzeug-Mining, nirgends steht 0 %', () => {
  assert.equal(data.version, '5.0.0');
  assert.deepEqual(place('HPP_Stanton4c').methods.find((m) => m.type === 'vehicle').ores, [
    { rock: 'vehicle:Glacosite', p: 81.48 }, { rock: 'vehicle:Beradom', p: 11.11 }, { rock: 'vehicle:Feynmaline', p: 7.41 },
  ]);
  for (const l of data.locations) for (const m of l.methods) for (const o of m.ores) assert.ok(o.p > 0, `${l.id} ${o.rock}`);
});

test('Bekannte Werte: Aaron Halo und Agricium wie in der Vorlage', () => {
  const ship = place('HPP_AaronHalo').methods[0];
  assert.equal(ship.share, 84.26);
  assert.deepEqual(ship.ores[0], { rock: 'ship:Beryl', p: 18 });
  assert.equal(maxContent(data.rocks['ship:Agricium'], 'Agricium'), 90);
  const agricium = byMaterial(data, { material: 'Agricium' });
  assert.equal(agricium.length, 1);
  assert.equal(agricium[0].rows[0].perFind.toFixed(2), '25.65');
  const rows = agricium[0].rows.map((r) => r.perFind);
  assert.deepEqual(rows, [...rows].sort((a, b) => b - a), 'beste zuerst');
});

test('Filter: System, Mining-Art, Material und Suche', () => {
  assert.equal(filterLocations(data).length, data.locations.length);
  assert.ok(filterLocations(data, { system: 'Nyx' }).every((l) => l.system === 'Nyx'));
  assert.ok(filterLocations(data, { type: 'hand' }).every((l) => l.methods.length === 1 && l.methods[0].type === 'hand'));
  const quant = filterLocations(data, { material: 'Quantainium' });
  assert.ok(quant.length && quant.every((l) => l.methods.every((m) => m.ores.every((o) => o.rock === 'ship:Quantainium'))));
  assert.deepEqual(filterLocations(data, { search: ' aberDEEN ' }).map((l) => l.id), ['HPP_Stanton1b']);
  assert.deepEqual(filterLocations(data, { search: 'pyro 5e' }).map((l) => l.name), ['Fuego']);
  assert.deepEqual(filterLocations(data, { search: 'gibtesnicht' }), []);
  assert.deepEqual(byMaterial(data, { search: 'riccite' }).map((m) => m.material), ['Riccite']);
  assert.ok(materialsOf(data).includes('Sadaryx'));
  assert.equal(byMaterial(data, { material: 'Sadaryx' })[0].rows[0].perPlace, null, 'feste Vorkommen ohne Wert je Ort');
});

test('API und Oberfläche werden ausgeliefert', async () => {
  const app = await startApp({ overrides: { server: { host: '127.0.0.1', port: 0 } }, ...tmpPaths('bh-minloc-') });
  try {
    const base = `http://127.0.0.1:${app.port}`;
    const got = await (await fetch(`${base}/api/mining-location/data`)).json();
    assert.deepEqual(Object.keys(got), ['build', 'version', 'extraSource', 'rocks', 'locations']);
    assert.equal(got.locations.length, data.locations.length);
    for (const f of ['index.js', 'model.js']) assert.equal((await fetch(`${base}/modules/mining-location/${f}`)).status, 200, f);
  } finally {
    await app.stop();
  }
});
