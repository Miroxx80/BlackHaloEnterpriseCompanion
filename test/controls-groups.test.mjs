// Gruppenrahmen der Controls-Seite (experimentell, controls.groups): Belegungsregeln (groupGeometry.js, gleiche Datei in
// Server und Oberfläche), Laden und Prüfen, alle Layout-Algorithmen mit Rahmen als Block, Einklappen (collapseView),
// Werkzeugleiste, Gleichheit Server/Oberfläche, Schalter (403) und unveränderte Ergebnisse ohne Rahmen.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../dist/core/app.js';
import { createCanvasStore, layoutConflicts, relocateLayout } from '../dist/modules/controls/canvas.js';
import * as L from '../dist/modules/controls/ui/canvasLayout.js';
import {
  GROUP_LIMITS, GROUP_TITLE_H, MAX_GROUPS, bodyRect, groupOf, isGroupId, membersOf, pairConflict, solidConflict,
} from '../dist/modules/controls/ui/groupGeometry.js';
import { checkShapeGeometry, labelBox, shapeMask } from '../dist/modules/controls/ui/shapeGeometry.js';

const roots = [];
const newRoot = () => {
  const dir = mkdtempSync(join(tmpdir(), 'bh-groups-'));
  roots.push(dir);
  return dir;
};
after(() => roots.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const HOUSE = checkShapeGeometry({ name: 'Haus', points: [{ x: 0, y: 2 }, { x: 6, y: 0 }, { x: 11, y: 1, bulge: 3 }, { x: 11, y: 10 }, { x: 4, y: 10 }, { x: 4, y: 6 }, { x: 0, y: 6 }] }).shape;
const rng = (seed) => {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
};
const ri = (r, a, b) => a + Math.floor(r() * (b - a + 1));
const gid = (i) => `#g-grp${String(i).padStart(5, '0')}`;
const hid = (i) => `#h-hdg${String(i).padStart(5, '0')}`;
const lid = (i) => `#l-lin${String(i).padStart(5, '0')}`;
const kindOf = (id) => L.decorKind(id) ?? (id === '@log' ? 'log' : id === '@telemetry' ? 'telemetry' : id === '@ship' ? 'ship' : 'button');
const G = (x, y, w, h) => ({ rect: { x, y, w, h }, mask: null, group: true });
const E = (x, y, w, h, mask = null) => ({ rect: { x, y, w, h }, mask, group: false });

// ---- Unabhängige Prüfung der Regeln (nicht über groupGeometry.js) ----
const meets = (p, q) => p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h;
const inBody = (e, g) => e.x >= g.x && e.y >= g.y + GROUP_TITLE_H && e.x + e.w <= g.x + g.w && e.y + e.h <= g.y + g.h;
/** Alle Regelverstöße (I1 Zellen nach Masken, I2 Rahmen, I3 Rahmen untereinander, I4 Fläche und Rahmengröße). */
function violations(layout, occ = null, { sizes = true } = {}) {
  const out = [];
  const all = [...layout];
  for (const [id, p] of all) {
    if (p.x < 0 || p.y < 0 || p.x + p.w > 800 || p.y + p.h > 800) out.push(`${id}: außerhalb`);
    if (sizes && /^#g-/.test(id) && (p.w < 12 || p.h < 10 || p.w > 160 || p.h > 200)) out.push(`${id}: Größe`);
  }
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const [a, p] = all[i];
      const [b, q] = all[j];
      if (!meets(p, q)) continue;
      const ga = /^#g-/.test(a);
      const gb = /^#g-/.test(b);
      if (ga && gb) out.push(`${a}/${b}: I3`);
      else if (ga || gb) {
        if (!(ga ? inBody(q, p) : inBody(p, q))) out.push(`${a}/${b}: I2`);
      } else {
        const ma = occ?.(a, p.w, p.h) ?? null;
        const mb = occ?.(b, q.w, q.h) ?? null;
        let hit = false;
        for (let y = Math.max(p.y, q.y); y < Math.min(p.y + p.h, q.y + q.h) && !hit; y++) {
          for (let x = Math.max(p.x, q.x); x < Math.min(p.x + p.w, q.x + q.w) && !hit; x++) {
            hit = (!ma || ma[(y - p.y) * p.w + (x - p.x)] === 1) && (!mb || mb[(y - q.y) * q.w + (x - q.x)] === 1);
          }
        }
        if (hit) out.push(`${a}/${b}: I1`);
      }
    }
  }
  return out;
}
/** Mitglieder je Rahmen (unabhängig berechnet): Map gid -> sortierte IDs. */
function members(layout) {
  const out = new Map();
  for (const [g, p] of layout) {
    if (!/^#g-/.test(g)) continue;
    out.set(g, [...layout].filter(([id, q]) => !/^#g-/.test(id) && inBody(q, p)).map(([id]) => id).sort());
  }
  return out;
}

/**
 * Zufällige gültige Anordnung mit Rahmen, Buttons (einige mit Haus-Form), Panels, Überschriften und Linien; etwa die
 * Hälfte der Elemente liegt in einem Rahmen. Gibt { layout, occ, groups (Map id -> { text, style }), texts } zurück.
 */
function randomLayout(r, { cols = 120, maxGroups = 4, n = 14, panels = true } = {}) {
  const layout = new Map();
  const shaped = new Set();
  const occ = (id, w, h) => (shaped.has(id) ? shapeMask(HOUSE, w, h) : null);
  const groups = new Map();
  const texts = new Map();
  const ng = ri(r, 1, maxGroups);
  for (let i = 0; i < ng; i++) {
    for (let t = 0; t < 40; t++) {
      const rect = { x: ri(r, 0, cols - 12), y: ri(r, 0, 80), w: ri(r, 12, 52), h: ri(r, 10, 40) };
      if (!L.canPlace(layout, gid(i), rect, occ)) continue;
      layout.set(gid(i), rect);
      groups.set(gid(i), { text: `Gruppe ${i}`, style: ['solid', 'dashed', 'hazard'][i % 3] });
      break;
    }
  }
  const ids = [];
  for (let i = 0; i < n; i++) ids.push(`b${i}`);
  if (panels) ids.push('@log', '@telemetry');
  for (let i = 0; i < 3; i++) ids.push(hid(i), lid(i));
  for (const id of ids) {
    const kind = kindOf(id);
    if (kind === 'button' && r() < 0.25) shaped.add(id);
    for (let t = 0; t < 30; t++) {
      let size;
      if (kind === 'button') size = shaped.has(id) ? { w: ri(r, 14, 24), h: ri(r, 10, 20) } : { w: ri(r, 8, 18), h: ri(r, 6, 12) };
      else if (kind === 'heading') size = { w: ri(r, 6, 24), h: ri(r, 2, 4) };
      else if (kind === 'line') size = r() < 0.5 ? { w: ri(r, 4, 20), h: 2 } : { w: 2, h: ri(r, 4, 16) };
      else size = { w: ri(r, 16, 32), h: ri(r, 12, 20) };
      const groupIds = [...groups.keys()];
      let x;
      let y;
      if (groupIds.length && r() < 0.5) {
        const g = layout.get(groupIds[ri(r, 0, groupIds.length - 1)]);
        x = g.x + ri(r, 0, Math.max(0, g.w - size.w));
        y = g.y + GROUP_TITLE_H + ri(r, 0, Math.max(0, g.h - GROUP_TITLE_H - size.h));
      } else {
        x = ri(r, 0, cols - size.w);
        y = ri(r, 0, 120);
      }
      const rect = { x, y, ...size };
      if (!L.canPlace(layout, id, rect, occ)) continue;
      layout.set(id, rect);
      if (kind === 'heading') texts.set(id, `Titel ${id.slice(-1)}`);
      break;
    }
  }
  return { layout, occ, groups, texts, shaped };
}
/** Anordnung im Dateiformat des Servers. */
function toCanvas(layout, groups, texts) {
  const items = {};
  const decor = {};
  for (const [id, p] of layout) {
    const kind = L.decorKind(id);
    if (kind === 'group') decor[id] = { ...p, ...groups.get(id) };
    else if (kind === 'heading') decor[id] = { ...p, text: texts.get(id) ?? 'Titel' };
    else if (kind) decor[id] = { ...p };
    else items[id] = { ...p };
  }
  return { version: 2, cell: 12, name: '', updatedAt: null, items, decor, hidden: [] };
}
const KNOWN = (layout) => new Map([...layout.keys()].filter((id) => !L.decorKind(id)).map((id) => [id, id.startsWith('@') ? 'panel' : 'button']));

// ---- Regeln ----

test('Regeln: pairConflict – im Körper, auf dem Titel, überstehend, außen, Berühren, Rahmen gegen Rahmen, Form mit leeren Ecken', () => {
  const g = G(0, 0, 20, 16); // Titel Zeilen 0-3, Körper Zeilen 4-15
  const cases = [
    [E(2, 4, 8, 6), false, 'ganz im Körper'],
    [E(0, 4, 20, 12), false, 'füllt den Körper genau'],
    [E(2, 2, 8, 6), true, 'ragt in die Titelleiste'],
    [E(0, 0, 8, 2), true, 'liegt auf der Titelleiste'],
    [E(16, 6, 8, 6), true, 'steht rechts über'],
    [E(4, 12, 8, 6), true, 'steht unten über'],
    [E(-4, 6, 8, 6), true, 'steht links über'],
    [E(20, 0, 8, 6), false, 'außen, berührt rechts'],
    [E(0, 16, 8, 6), false, 'außen, berührt unten'],
    [E(40, 40, 8, 6), false, 'weit weg'],
    [E(-8, 0, 8, 6), false, 'außen, berührt links'],
  ];
  for (const [e, want, what] of cases) {
    assert.equal(pairConflict(g, e), want, what);
    assert.equal(pairConflict(e, g), want, `${what} (symmetrisch)`);
  }
  assert.equal(pairConflict(g, G(10, 10, 20, 16)), true, 'Rahmen schneiden sich');
  assert.equal(pairConflict(g, G(20, 0, 12, 10)), false, 'Rahmen berühren sich');
  assert.equal(pairConflict(g, G(4, 6, 12, 10)), true, 'keine Verschachtelung');
  // Eigene Form: nur die linke Spalte belegt; das Rechteck ragt rechts über den Rahmen -> Konflikt (Rechteck zählt)
  const leftOnly = new Uint8Array(48);
  for (let y = 0; y < 6; y++) leftOnly[y * 8] = leftOnly[y * 8 + 1] = 1;
  assert.equal(pairConflict(g, E(16, 6, 8, 6, leftOnly)), true, 'Form mit leeren Zellen über dem Rand');
  assert.equal(pairConflict(E(0, 0, 8, 6, leftOnly), E(2, 0, 6, 6)), false, 'zwei Elemente: Masken zählen (I1)');
  // Solid-Modus: Rahmen belegen ihr ganzes Rechteck
  assert.equal(solidConflict(g, E(2, 4, 8, 6)), true);
  assert.equal(solidConflict(g, E(20, 0, 8, 6)), false);
});

test('Regeln: canPlace hinein und heraus, Automatik (Solid-Modus) legt nie etwas in einen Rahmen', () => {
  const layout = new Map([[gid(0), { x: 0, y: 0, w: 40, h: 24 }], ['b0', { x: 2, y: 4, w: 8, h: 6 }]]);
  assert.equal(L.canPlace(layout, 'b1', { x: 12, y: 4, w: 8, h: 6 }), true, 'in den Körper');
  assert.equal(L.canPlace(layout, 'b1', { x: 12, y: 2, w: 8, h: 6 }), false, 'auf die Titelleiste');
  assert.equal(L.canPlace(layout, 'b1', { x: 36, y: 8, w: 8, h: 6 }), false, 'halb drin');
  assert.equal(L.canPlace(layout, 'b0', { x: 50, y: 0, w: 8, h: 6 }), true, 'heraus');
  assert.equal(L.canPlace(layout, 'b0', { x: 2, y: 18, w: 8, h: 6 }), true, 'im Körper verschieben');
  assert.equal(L.canPlace(layout, 'b0', { x: 2, y: 20, w: 8, h: 6 }), false, 'unten über den Rand');
  assert.equal(L.canPlace(layout, gid(1), { x: 38, y: 0, w: 12, h: 10 }), false, 'Rahmen schneidet Rahmen');
  assert.equal(L.canPlace(layout, gid(1), { x: 40, y: 0, w: 12, h: 10 }), true, 'Rahmen daneben');
  assert.deepEqual(membersOf(layout, gid(0)), ['b0']);
  assert.equal(groupOf(layout, 'b0'), gid(0));
  assert.equal(groupOf(new Map([...layout, ['b0', { x: 60, y: 0, w: 8, h: 6 }]]), 'b0'), null);
  // findFree (Automatik) und findFreeBlock: nie in den Körper, auch wenn er leer ist
  const big = new Map([[gid(0), { x: 0, y: 0, w: 80, h: 60 }]]);
  assert.deepEqual(L.findFree(big, 16, 12, 80, 0, 0), { x: 0, y: 60, w: 16, h: 12 });
  assert.deepEqual(L.findFree(big, 16, 12, 120, 0, 2), { x: 82, y: 0, w: 16, h: 12 });
  for (const r of L.findFreeBlock(big, 4, { w: 16, h: 12 }, 80, 0, 0)) assert.equal(r.y >= 60, true);
  assert.deepEqual(L.findFree(big, 16, 12, 80, 0, 0, null, null, { groupsSolid: false }), { x: 0, y: 4, w: 16, h: 12 }, 'Regelmodus: Körper ist frei');
});

test('completeLayout: Rahmen zuletzt geprüft, ungültige fallen weg (Inhalt bleibt), fehlende Elemente kommen nie in einen Rahmen', () => {
  const elements = [{ id: 'b0', kind: 'button' }, { id: 'b1', kind: 'button' }, { id: 'b2', kind: 'button' }, { id: '@log', kind: 'log' }];
  const saved = { b0: { x: 2, y: 6, w: 8, h: 6 }, b1: { x: 16, y: 6, w: 8, h: 6 } };
  const decor = {
    [hid(0)]: { x: 2, y: 14, w: 12, h: 2, text: 'Im Rahmen' },
    [gid(0)]: { x: 0, y: 2, w: 28, h: 16, text: 'Gruppe', style: 'hazard' },
    [gid(1)]: { x: 20, y: 0, w: 16, h: 12, text: 'schneidet', style: 'solid' }, // schneidet gid(0) und b1 ragt hinein
    [gid(2)]: { x: 40, y: 0, w: 16, h: 12, text: 'Stil', style: 'rot' },
    [gid(3)]: { x: 40, y: 20, w: 16, h: 12, text: '', style: 'dashed' },
    [gid(4)]: { x: 60, y: 0, w: 10, h: 12, text: 'zu schmal', style: 'dashed' },
  };
  const { layout, texts, groups } = L.completeLayout(elements, saved, 120, decor);
  assert.deepEqual([...groups], [[gid(0), { text: 'Gruppe', style: 'hazard' }]]);
  assert.equal(texts.get(hid(0)), 'Im Rahmen');
  assert.deepEqual(membersOf(layout, gid(0)).sort(), [hid(0), 'b0', 'b1'].sort());
  assert.deepEqual(violations(layout), []);
  for (const id of ['b2', '@log']) assert.equal(groupOf(layout, id), null, `${id} nicht im Rahmen`);
  // Ein Rahmen, in den ein gespeichertes Element ragt, fällt weg; das Element bleibt an seinem Platz
  const { layout: l2, groups: g2 } = L.completeLayout(elements, { b0: { x: 2, y: 2, w: 8, h: 6 } }, 120, { [gid(0)]: { x: 0, y: 0, w: 20, h: 16, text: 'X', style: 'solid' } });
  assert.equal(g2.size, 0);
  assert.deepEqual(l2.get('b0'), { x: 2, y: 2, w: 8, h: 6 });
  // Viele Rahmen: höchstens MAX_GROUPS
  const many = {};
  for (let i = 0; i < MAX_GROUPS + 3; i++) many[gid(i)] = { x: (i % 10) * 14, y: 80 + Math.floor(i / 10) * 12, w: 12, h: 10, text: `G${i}`, style: 'solid' };
  assert.equal(L.completeLayout(elements, saved, 160, many).groups.size, MAX_GROUPS);
  // Leere Fläche („Alles löschen“) mit Rahmen: bleibt ohne Elemente
  const empty = L.completeLayout([], {}, 80, { [gid(0)]: { x: 0, y: 0, w: 20, h: 12, text: 'Leer', style: 'solid' } });
  assert.deepEqual([...empty.layout.keys()], [gid(0)]);
});

test('completeLayout: keine gespeicherten Elemente, aber Überschrift/Linie/Rahmen -> automatische Anordnung darunter, nichts geht verloren', () => {
  // Fall: nach „Alles löschen“ nur Überschrift und Rahmen angelegt, dann taucht ein neuer Button (oder mit Telemetrie
  // Instrumente/Schiff) auf. Die automatische Anordnung darf sich nicht ab (0,0) darüberlegen, sonst fiele decor weg.
  const decor = {
    [hid(0)]: { x: 0, y: 0, w: 24, h: 4, text: 'Flug' },
    [lid(0)]: { x: 40, y: 2, w: 2, h: 12 },
    [gid(0)]: { x: 0, y: 6, w: 32, h: 16, text: 'Landung', style: 'hazard' },
  };
  const cases = [
    [{ id: 'vtol', kind: 'button' }],
    [{ id: '@telemetry', kind: 'telemetry' }, { id: '@ship', kind: 'ship' }],
    [{ id: 'a', kind: 'button' }, { id: 'b', kind: 'button' }, { id: 'c', kind: 'button' }, { id: '@log', kind: 'log' }],
  ];
  for (const elements of cases) {
    for (const cols of [32, 80, 112, 160, 400]) {
      // items leer bzw. nur mit Einträgen gelöschter Buttons
      for (const saved of [{}, { weg: { x: 0, y: 0, w: 16, h: 12 } }]) {
        const { layout, texts, groups } = L.completeLayout(elements, saved, cols, decor);
        for (const id of Object.keys(decor)) assert.deepEqual(layout.get(id), { x: decor[id].x, y: decor[id].y, w: decor[id].w, h: decor[id].h }, `${id} bleibt (cols ${cols})`);
        assert.equal(texts.get(hid(0)), 'Flug');
        assert.deepEqual(groups.get(gid(0)), { text: 'Landung', style: 'hazard' });
        for (const e of elements) {
          assert.ok(layout.has(e.id), `${e.id} platziert`);
          assert.equal(groupOf(layout, e.id), null, `${e.id} nicht im Rahmen`);
          assert.ok(layout.get(e.id).y >= 24, `${e.id} unter den Gestaltungselementen`);
        }
        assert.deepEqual(violations(layout), []);
        // Gleiche Gestalt wie die automatische Anordnung, nur nach unten versetzt
        const auto = L.autoLayout(elements, cols);
        for (const [id, p] of auto) assert.deepEqual(layout.get(id), { ...p, y: p.y + 24 });
      }
    }
  }
  // Ohne decor: unverändert die automatische Anordnung ab (0,0)
  const plain = L.completeLayout(cases[2], {}, 112, {});
  assert.deepEqual([...plain.layout], [...L.autoLayout(cases[2], 112)]);
  // Server: GET nach neuem Button liefert decor unverändert; strenges Speichern der Oberflächen-Ansicht behält alles
  const known = new Map([['gear', 'button'], ['@log', 'panel']]);
  const store = createCanvasStore({ dataDir: newRoot(), profile: () => 'live', known, warn: () => {} });
  const dev = '11111111-2222-4333-8444-555555555555';
  store.put(dev, { version: 2, items: {}, hidden: ['gear', '@log'], decor });
  known.set('vtol', 'button');
  const saved = store.get(dev);
  const { layout, texts, groups } = L.completeLayout([{ id: 'vtol', kind: 'button' }], saved.items, 112, saved.decor);
  const items = {};
  const out = {};
  for (const [id, p] of layout) {
    const kind = L.decorKind(id);
    if (kind === 'group') out[id] = { ...p, ...groups.get(id) };
    else if (kind === 'heading') out[id] = { ...p, text: texts.get(id) };
    else if (kind) out[id] = { ...p };
    else items[id] = p;
  }
  const after = store.put(dev, { version: 2, items, decor: out, hidden: ['gear', '@log'] }, { groupEdits: false });
  assert.deepEqual(Object.keys(after.decor).sort(), Object.keys(decor).sort());
  assert.deepEqual(Object.keys(after.items), ['vtol']);
});

test('Rahmen verschieben (mit Inhalt) und Größe ändern', () => {
  const layout = new Map([
    [gid(0), { x: 0, y: 0, w: 24, h: 20 }],
    ['b0', { x: 2, y: 8, w: 8, h: 6 }],
    [hid(0), { x: 12, y: 16, w: 10, h: 2 }],
    ['b1', { x: 28, y: 0, w: 8, h: 6 }],
    [gid(1), { x: 0, y: 24, w: 16, h: 12 }],
  ]);
  assert.equal(L.canMoveGroup(layout, gid(0), { x: 40, y: 0, w: 24, h: 20 }), true, 'frei');
  assert.equal(L.canMoveGroup(layout, gid(0), { x: 8, y: 0, w: 24, h: 20 }), false, 'b1 läge im Weg (Nicht-Mitglied)');
  assert.equal(L.canMoveGroup(layout, gid(0), { x: 0, y: 8, w: 24, h: 20 }), false, 'anderer Rahmen');
  assert.equal(L.canMoveGroup(layout, gid(0), { x: 0, y: 4, w: 24, h: 20 }), true, 'eigene Mitglieder stören nicht');
  assert.equal(L.canMoveGroup(layout, gid(0), { x: -2, y: 0, w: 24, h: 20 }), false, 'außerhalb der Fläche');
  const moved = L.moveGroupBy(layout, gid(0), 40, 6);
  assert.deepEqual(moved.get(gid(0)), { x: 40, y: 6, w: 24, h: 20 });
  assert.deepEqual(moved.get('b0'), { x: 42, y: 14, w: 8, h: 6 });
  assert.deepEqual(moved.get(hid(0)), { x: 52, y: 22, w: 10, h: 2 });
  assert.deepEqual(moved.get('b1'), layout.get('b1'));
  assert.deepEqual(violations(moved), []);
  // Größe: Inhalt abschneiden -> abgelehnt; vergrößern und b1 ganz aufnehmen -> erlaubt, b1 wird Mitglied
  assert.equal(L.canPlace(layout, gid(0), { x: 0, y: 0, w: 20, h: 20 }), false, 'schneidet die Überschrift ab');
  assert.equal(L.canPlace(layout, gid(0), { x: 0, y: 0, w: 24, h: 12 }), false, 'b0 unten abgeschnitten');
  assert.equal(L.canPlace(layout, gid(0), { x: 0, y: 0, w: 24, h: 18 }), true, 'knapp, aber alles drin');
  assert.equal(L.canPlace(layout, gid(0), { x: 0, y: 0, w: 32, h: 20 }), false, 'b1 läge auf der Titelleiste');
  const shifted = new Map([...layout, ['b1', { x: 28, y: 6, w: 8, h: 6 }]]);
  assert.equal(L.canPlace(shifted, gid(0), { x: 0, y: 0, w: 38, h: 20 }), true);
  shifted.set(gid(0), { x: 0, y: 0, w: 38, h: 20 });
  assert.deepEqual(membersOf(shifted, gid(0)).sort(), [hid(0), 'b0', 'b1'].sort());
  // Werkzeugleiste eines Rahmens: immer innen in der Titelleiste
  assert.deepEqual(L.toolbarSpot(layout, gid(1), null, { cols: 80 }), { mode: 'in', dir: 'h', x: 8, y: 24, w: 8, h: 4 });
});

// ---- Einklappen ----

test('keyStep (Pfeiltasten): über die Rahmengrenze ganz hinein/hinaus, Rahmen wächst bis angeschnittene Elemente ganz drin liegen', () => {
  // In Einzelzellen-Schritten (12 px) käme man nie in einen Rahmen hinein oder heraus (halb darin ist ungültig)
  const base = () => new Map([
    [gid(0), { x: 0, y: 0, w: 26, h: 20 }],
    ['gear', { x: 2, y: 6, w: 12, h: 8 }], // Mitglied
    ['lights', { x: 16, y: 26, w: 8, h: 6 }], // außen, unter dem Rahmen
  ]);
  const kind = (id) => kindOf(id);
  // Lichter per Pfeil hoch: 25 … 20, dann Sprung ganz hinein (Körper Zeilen 4..19, Lichter 6 hoch -> y 14)
  let l = base();
  const ys = [];
  for (let i = 0; i < 7; i++) {
    const to = L.keyStep(l, 'lights', kind('lights'), 0, -1, false);
    assert.ok(to, `Schritt ${i}`);
    l.set('lights', to);
    ys.push(to.y);
  }
  assert.deepEqual(ys, [25, 24, 23, 22, 21, 20, 14]);
  assert.equal(groupOf(l, 'lights'), gid(0));
  assert.deepEqual(violations(l), []);
  // Weiter hoch bis an die Titelleiste, dann ganz hinaus geht nicht (oben ist der Rand der Fläche) -> null
  for (let i = 0; i < 12; i++) l.set('lights', L.keyStep(l, 'lights', 'button', 0, -1, false) ?? l.get('lights'));
  assert.equal(l.get('lights').y, 4);
  assert.equal(L.keyStep(l, 'lights', 'button', 0, -1, false), null);
  // Fahrwerk per Pfeil rechts: bis zum Körperrand, dann Sprung ganz hinaus (x 26)
  l = base();
  const xs = [];
  for (let i = 0; i < 13; i++) {
    const to = L.keyStep(l, 'gear', 'button', 1, 0, false);
    assert.ok(to);
    l.set('gear', to);
    xs.push(to.x);
  }
  assert.deepEqual(xs, [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 26]);
  assert.equal(groupOf(l, 'gear'), null);
  assert.deepEqual(violations(l), []);
  // Nie über ein gewöhnliches Element hinweg: direkt neben dem Rahmen liegt etwas -> null
  l = base();
  l.set('gear', { x: 14, y: 6, w: 12, h: 8 });
  l.set('scan', { x: 26, y: 6, w: 12, h: 8 });
  assert.equal(L.keyStep(l, 'gear', 'button', 1, 0, false), null);
  // Rahmen per Umschalt+runter: wächst, bis Lichter (bei y 20) ganz im Körper liegt
  l = base();
  l.set('lights', { x: 0, y: 20, w: 8, h: 6 });
  const g = L.keyStep(l, gid(0), 'group', 0, 1, true);
  assert.deepEqual(g, { x: 0, y: 0, w: 26, h: 26 });
  l.set(gid(0), g);
  assert.equal(groupOf(l, 'lights'), gid(0));
  assert.deepEqual(violations(l), []);
  // Schrumpfen schneidet Inhalt an -> null (kein Sprung)
  l = base();
  l.set(gid(0), { x: 0, y: 0, w: 26, h: 14 });
  assert.equal(L.keyStep(l, gid(0), 'group', 0, -1, true), null);
  // Wachsen in einen anderen Rahmen -> null; Wachsen über die Größengrenze -> null
  l = base();
  l.set(gid(1), { x: 0, y: 21, w: 20, h: 12 });
  l.delete('lights');
  assert.deepEqual(L.keyStep(l, gid(0), 'group', 0, 1, true), { x: 0, y: 0, w: 26, h: 21 });
  l.set(gid(0), { x: 0, y: 0, w: 26, h: 21 });
  assert.equal(L.keyStep(l, gid(0), 'group', 0, 1, true), null);
  l = new Map([[gid(0), { x: 0, y: 0, w: 160, h: 20 }], ['x', { x: 158, y: 6, w: 8, h: 6 }]]);
  assert.equal(L.keyStep(l, gid(0), 'group', 1, 0, true), null);
  // Element auf Titelhöhe rechts neben dem Rahmen: Wachsen nach rechts löst es nie auf -> null
  l = new Map([[gid(0), { x: 0, y: 0, w: 20, h: 20 }], ['x', { x: 20, y: 0, w: 8, h: 6 }]]);
  assert.equal(L.keyStep(l, gid(0), 'group', 1, 0, true), null);
  // Zufallstest: jedes Ergebnis hält alle Regeln
  const r = rng(5);
  let jumps = 0;
  for (let n = 0; n < 300; n++) {
    const { layout, occ } = randomLayout(r, { cols: 80, maxGroups: 3, n: 8 });
    for (const id of layout.keys()) {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        for (const resize of isGroupId(id) ? [true] : [false, true]) {
          const to = L.keyStep(layout, id, kindOf(id), dx, dy, resize, occ);
          if (!to) continue;
          const t = new Map(layout).set(id, to);
          assert.deepEqual(violations(t, occ), [], `Fall ${n}: ${id} ${dx},${dy} ${resize}`);
          if (Math.abs(to.x - layout.get(id).x) + Math.abs(to.y - layout.get(id).y) + Math.abs(to.w - layout.get(id).w) + Math.abs(to.h - layout.get(id).h) > 1) jumps++;
        }
      }
    }
  }
  assert.ok(jumps > 50, `${jumps} Sprünge`);
});

test('groupGrips (Finger): Größen-Griffe außen nur auf freien Zellen, sonst innen auf freiem Rand, sonst schmal', () => {
  // Lägen die Griffe am Handy immer außen, fingen sie Berührungen des Nachbarn darunter ab
  const l = new Map([[gid(0), { x: 0, y: 0, w: 26, h: 20 }]]);
  assert.deepEqual(L.groupGrips(l, gid(0)), { s: 'out', e: 'out', se: 'out' });
  l.set('scan', { x: 14, y: 20, w: 12, h: 8 }); // direkt darunter
  assert.deepEqual(L.groupGrips(l, gid(0)), { s: 'in', e: 'out', se: 'out' }); // Ecke (26,20) ist frei
  l.set('gear', { x: 2, y: 12, w: 12, h: 8 }); // Inhalt am unteren Rand
  assert.deepEqual(L.groupGrips(l, gid(0)), { s: 'thin', e: 'out', se: 'out' });
  l.set('vtol', { x: 26, y: 6, w: 16, h: 12 }); // rechts daneben
  assert.deepEqual(L.groupGrips(l, gid(0)), { s: 'thin', e: 'in', se: 'out' });
  l.set('boost', { x: 26, y: 20, w: 8, h: 6 }); // Ecke belegt, letzte Körperzelle frei
  assert.equal(L.groupGrips(l, gid(0)).se, 'in');
  l.set('scan', { x: 14, y: 12, w: 12, h: 8 }); // Inhalt in der Ecke
  assert.equal(L.groupGrips(l, gid(0)).se, 'thin');
  // Rechts am Fensterrand: außen nur innerhalb der sichtbaren Breite
  const m = new Map([[gid(0), { x: 4, y: 0, w: 28, h: 16 }]]);
  assert.equal(L.groupGrips(m, gid(0), null, { cols: 32 }).e, 'in');
  assert.equal(L.groupGrips(m, gid(0), null, { cols: 34 }).e, 'out');
  // Fremder Rahmen: nur seine Titelleiste zählt, Körper ist Hintergrund
  const n = new Map([[gid(0), { x: 0, y: 0, w: 20, h: 16 }], [gid(1), { x: 0, y: 16, w: 20, h: 12 }]]);
  assert.equal(L.groupGrips(n, gid(0)).s, 'in');
  n.set(gid(1), { x: 20, y: 0, w: 20, h: 12 });
  assert.equal(L.groupGrips(n, gid(0)).e, 'out'); // rechts daneben: dessen Titelleiste in Zeilen 0..3, Griff ab Zeile 4 liegt über dessen Körper
  n.set(gid(1), { x: 20, y: 4, w: 20, h: 12 });
  assert.equal(L.groupGrips(n, gid(0)).e, 'in');
  n.set(gid(1), { x: 20, y: 6, w: 20, h: 16 });
  n.set('lights', { x: 0, y: 8, w: 18, h: 8 }); // Inhalt verdeckt auch die rechten Spalten nicht (x bis 17)
  assert.equal(L.groupGrips(n, gid(0)).e, 'in');
  // Zufallstest: ein Griff "out" schneidet nie eine belegte Zelle eines anderen Elements, "in" nie Inhalt
  const r = rng(17);
  const cell = (x, y, w, h) => ({ x, y, w, h });
  for (let k = 0; k < 300; k++) {
    const { layout, occ } = randomLayout(r, { cols: 100, maxGroups: 4, n: 12 });
    for (const [g, p] of layout) {
      if (!isGroupId(g)) continue;
      const grips = L.groupGrips(layout, g, occ, { cols: 100 });
      const strips = {
        s: { out: cell(p.x + 2, p.y + p.h, p.w - 4, 2), in: cell(p.x + 2, p.y + p.h - 2, p.w - 4, 2) },
        e: { out: cell(p.x + p.w, p.y + GROUP_TITLE_H, 2, p.h - GROUP_TITLE_H - 2), in: cell(p.x + p.w - 2, p.y + GROUP_TITLE_H, 2, p.h - GROUP_TITLE_H - 2) },
        se: { out: cell(p.x + p.w, p.y + p.h, 2, 2), in: cell(p.x + p.w - 2, p.y + p.h - 2, 2, 2) },
      };
      for (const side of ['s', 'e', 'se']) {
        const t = strips[side][grips[side]];
        if (!t) continue; // thin
        for (const [o, q] of layout) {
          if (o === g) continue;
          const hit = isGroupId(o) ? meets({ x: q.x, y: q.y, w: q.w, h: GROUP_TITLE_H }, t) : L.collisions(new Map([[o, q]]), t, null, { occ, self: null }).length > 0;
          assert.ok(!hit, `Fall ${k}: ${g} ${side}=${grips[side]} trifft ${o}`);
        }
      }
    }
  }
});

test('collapseView: Rahmen zeigt nur die Titelleiste, Darunterliegendes rückt nur bei freiem Band nach', () => {
  const layout = new Map([
    [gid(0), { x: 0, y: 0, w: 24, h: 20 }],
    ['b0', { x: 2, y: 4, w: 8, h: 6 }],
    ['b1', { x: 0, y: 22, w: 8, h: 6 }],
    [hid(0), { x: 40, y: 0, w: 8, h: 4 }],
  ]);
  let { view, hiddenIds } = L.collapseView(layout, [gid(0)]);
  assert.deepEqual([...hiddenIds], ['b0']);
  assert.deepEqual(view.get(gid(0)), { x: 0, y: 0, w: 24, h: 4 });
  assert.deepEqual(view.get('b1'), { x: 0, y: 6, w: 8, h: 6 }, 'rückt um 16 nach oben');
  assert.deepEqual(view.get(hid(0)), { x: 40, y: 0, w: 8, h: 4 }, 'liegt über dem Band, bleibt');
  // Ein Element neben dem Rahmen im frei werdenden Band: Platz bleibt frei
  const blocked = new Map([...layout, ['b3', { x: 40, y: 10, w: 8, h: 6 }]]);
  ({ view } = L.collapseView(blocked, [gid(0)]));
  assert.deepEqual(view.get('b1'), { x: 0, y: 22, w: 8, h: 6 });
  // Zwei eingeklappte Rahmen nebeneinander: der erste blockiert, der zweite sieht nur noch die Titelleiste des ersten
  const twin = new Map([
    [gid(0), { x: 0, y: 0, w: 20, h: 20 }],
    [gid(1), { x: 20, y: 0, w: 20, h: 16 }],
    ['b0', { x: 0, y: 24, w: 8, h: 6 }],
  ]);
  ({ view } = L.collapseView(twin, [gid(1), gid(0)]));
  assert.deepEqual(view.get(gid(0)), { x: 0, y: 0, w: 20, h: 4 });
  assert.deepEqual(view.get(gid(1)), { x: 20, y: 0, w: 20, h: 4 });
  assert.deepEqual(view.get('b0'), { x: 0, y: 12, w: 8, h: 6 }, 'erst durch den zweiten nachgerückt (um 12)');
  // Unbekannte IDs werden ignoriert, Ergebnis ist deterministisch
  assert.deepEqual(L.collapseView(layout, ['#g-gibtsnix', 'b0']).view, new Map([...layout].map(([k, v]) => [k, { ...v }])));
});

test('collapseView: Zufallstest – sichtbare Ansicht ohne Überlappung, verborgen genau der Inhalt, Nachrücken nur bei freiem Band', () => {
  const r = rng(4711);
  let shiftedCount = 0;
  let keptCount = 0;
  for (let n = 0; n < 500; n++) {
    const { layout, occ } = randomLayout(r, { cols: 100, maxGroups: 5, n: 10 });
    const groups = [...layout.keys()].filter(isGroupId);
    const collapsed = groups.filter(() => r() < 0.6);
    const { view, hiddenIds } = L.collapseView(layout, collapsed);
    const mem = members(layout);
    assert.deepEqual([...hiddenIds].sort(), collapsed.flatMap((g) => mem.get(g)).sort(), 'verborgen = Inhalt der eingeklappten Rahmen');
    const visible = new Map([...view].filter(([id]) => !hiddenIds.has(id)));
    assert.deepEqual(violations(visible, occ, { sizes: false }), [], `Fall ${n}`);
    for (const g of collapsed) assert.equal(view.get(g).h, GROUP_TITLE_H);
    for (const [id, p] of view) {
      const q = layout.get(id);
      assert.equal(p.x, q.x, 'nur senkrecht');
      assert.equal(p.y <= q.y, true, 'nur nach oben');
      if (!hiddenIds.has(id) && p.y < q.y) shiftedCount++;
      else if (!hiddenIds.has(id)) keptCount++;
    }
    // Reihenfolge der eingeklappten Rahmen spielt keine Rolle
    assert.deepEqual(L.collapseView(layout, collapsed.slice().reverse()).view, view);
    // Nichts eingeklappt: unverändert
    if (n % 50 === 0) assert.deepEqual(L.collapseView(layout, []).view, layout);
  }
  assert.ok(shiftedCount > 100 && keptCount > 100, `${shiftedCount} nachgerückt, ${keptCount} geblieben`);
});

// ---- Algorithmen ----

test('Algorithmen mit Rahmen (Zufallstest): fitWidth, pushDown, resolveOverlaps halten alle Regeln, Inhalt bleibt im Rahmen', () => {
  const r = rng(1234);
  let reflowed = 0;
  let dissolved = 0;
  for (let n = 0; n < 150; n++) {
    const { layout, occ } = randomLayout(r, { cols: 140, maxGroups: 4, n: 10 });
    assert.deepEqual(violations(layout, occ), [], 'Ausgangslage gültig');
    const before = members(layout);
    for (const c of [ri(r, 16, 32), ri(r, 33, 80), ri(r, 81, 240)]) {
      const out = L.fitWidth(layout, kindOf, c, occ);
      assert.deepEqual(violations(out, occ), [], `fitWidth ${c}, Fall ${n}`);
      assert.deepEqual([...out.keys()].filter((id) => !isGroupId(id)).sort(), [...layout.keys()].filter((id) => !isGroupId(id)).sort(), 'kein Element verloren');
      const after = members(out);
      for (const [g, ids] of before) {
        if (!out.has(g)) {
          dissolved++;
          continue;
        }
        assert.deepEqual(after.get(g), ids, `Inhalt von ${g} bei Breite ${c}`);
      }
      for (const [id, p] of out) {
        const k = isGroupId(id) ? 'group' : kindOf(id);
        const lim = k === 'group' ? GROUP_LIMITS : null;
        if (lim) assert.ok(p.w >= lim.minW && p.h >= lim.minH && p.w <= lim.maxW && p.h <= lim.maxH, `${id} ${JSON.stringify(p)}`);
      }
      if (c < 33) reflowed++;
    }
    // pushDown: obere Ebene durcheinander (Rahmen samt Inhalt verschoben), danach wieder gültig, Inhalt bleibt
    const messy = new Map(layout);
    for (const g of [...layout.keys()].filter(isGroupId)) {
      if (r() < 0.5) continue;
      const dy = -ri(r, 0, layout.get(g).y);
      const dx = Math.max(ri(r, -6, 6), -layout.get(g).x);
      // Rahmen samt seinem Inhalt (nicht moveGroupBy: nach dem Verschieben anderer Rahmen kann die Lage täuschen)
      for (const k of [g, ...before.get(g)]) messy.set(k, { ...messy.get(k), x: messy.get(k).x + dx, y: messy.get(k).y + dy });
    }
    for (const gap of [0, 2]) {
      const out = L.pushDown(messy, 140, gap, occ, new Map([...before].map(([g, ids]) => [g, ids])));
      assert.deepEqual(violations(out, occ), [], `pushDown gap ${gap}, Fall ${n}`);
      assert.equal(out.size, messy.size);
      const after = members(out);
      for (const [g, ids] of before) assert.deepEqual(after.get(g), ids);
    }
    // resolveOverlaps: Haus-Buttons werden voll (Rechteck) -> neue Überlappungen, im Rahmen und außen
    const full = (id, w, h) => (id.startsWith('b') ? null : occ(id, w, h));
    const { layout: res } = L.resolveOverlaps(layout, 140, full, []);
    assert.deepEqual(violations(res, full), [], `resolveOverlaps, Fall ${n}`);
    for (const g of before.keys()) assert.deepEqual(res.get(g), layout.get(g), 'Rahmen bleiben, wo sie sind');
  }
  assert.ok(reflowed > 0 && dissolved >= 0);
});

test('fitWidth/reflow: Rahmen wird mit Inhalt schmal angeordnet; zu hoch -> aufgelöst, Inhalt bleibt frei erhalten', () => {
  const layout = new Map([[gid(0), { x: 0, y: 0, w: 120, h: 24 }]]);
  for (let i = 0; i < 6; i++) layout.set(`b${i}`, { x: 2 + i * 18, y: 6, w: 16, h: 12 });
  layout.set('b9', { x: 0, y: 28, w: 16, h: 12 });
  const phone = L.fitWidth(layout, kindOf, 32, null);
  assert.deepEqual(violations(phone), []);
  assert.deepEqual(members(phone).get(gid(0)), ['b0', 'b1', 'b2', 'b3', 'b4', 'b5']);
  assert.equal(phone.get(gid(0)).w <= 32, true);
  assert.equal(groupOf(phone, 'b9'), null);
  // Stauchen auf 80 Spalten (Skalieren): Rahmen und Inhalt schmaler, Inhalt bleibt drin
  const narrow = L.fitWidth(layout, kindOf, 80, null);
  assert.deepEqual(violations(narrow), []);
  assert.deepEqual(members(narrow).get(gid(0)), ['b0', 'b1', 'b2', 'b3', 'b4', 'b5']);
  // Viel Inhalt auf sehr schmaler Fläche: Rahmen würde über 200 Zellen hoch -> aufgelöst
  const tall = new Map([[gid(0), { x: 0, y: 0, w: 160, h: 80 }]]);
  for (let i = 0; i < 36; i++) tall.set(`b${i}`, { x: (i % 9) * 16 + 2, y: 4 + Math.floor(i / 9) * 18, w: 16, h: 16 });
  const out = L.fitWidth(tall, kindOf, 20, null);
  assert.equal(out.has(gid(0)), false, 'aufgelöst');
  assert.equal(out.size, 36);
  assert.deepEqual(violations(out), []);
});

// ---- Gleichheit Server / Oberfläche ----

test('Gleichheit: nachsichtiges Laden im Server = completeLayout der Oberfläche (Zufallsdaten mit ungültigen Rahmen)', () => {
  const r = rng(99);
  const dir = newRoot();
  let dropped = 0;
  let kept = 0;
  for (let n = 0; n < 200; n++) {
    const { layout, occ } = randomLayout(r, { cols: 100, maxGroups: 5, n: 8 });
    // Roh: gültige Anordnung, dazu zufällige (oft ungültige) Rahmen, Überschriften und verschobene Elemente
    const raw = toCanvas(layout, new Map([...layout.keys()].filter(isGroupId).map((g) => [g, { text: `G ${g.slice(-2)}`, style: 'solid' }])), new Map());
    for (let i = 10; i < 10 + ri(r, 0, 5); i++) {
      const style = r() < 0.85 ? ['solid', 'dashed', 'hazard'][ri(r, 0, 2)] : 'rot';
      const text = r() < 0.9 ? `R${i}` : r() < 0.5 ? '' : 'x'.repeat(41);
      raw.decor[gid(i)] = { x: ri(r, 0, 100), y: ri(r, 0, 100), w: ri(r, 8, 60), h: ri(r, 8, 40), text, style };
    }
    for (const id of Object.keys(raw.items)) if (r() < 0.1) raw.items[id] = { ...raw.items[id], x: raw.items[id].x + ri(r, -6, 6), y: Math.max(0, raw.items[id].y + ri(r, -6, 6)) };
    // Server
    const known = KNOWN(layout);
    const store = createCanvasStore({ dataDir: dir, profile: () => 'live', known, occupancy: () => occ, warn: () => {} });
    const dev = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    mkdirSync(join(dir, 'layouts'), { recursive: true });
    writeFileSync(join(dir, 'layouts', `${dev}-live.json`), JSON.stringify(raw));
    const server = store.get(dev);
    // Oberfläche (Elemente in derselben Reihenfolge wie in der Datei)
    const elements = Object.keys(raw.items).map((id) => ({ id, kind: id === '@log' ? 'log' : id === '@telemetry' ? 'telemetry' : 'button' }));
    const client = L.completeLayout(elements, raw.items, 100, raw.decor, occ);
    const serverGroups = Object.keys(server.decor).filter(isGroupId).sort();
    assert.deepEqual([...client.groups.keys()].sort(), serverGroups, `Fall ${n}: dieselben Rahmen`);
    for (const g of serverGroups) assert.deepEqual(client.groups.get(g), { text: server.decor[g].text, style: server.decor[g].style });
    for (const [id, p] of [...Object.entries(server.items), ...Object.entries(server.decor)]) {
      const q = client.layout.get(id);
      assert.deepEqual(q && { x: q.x, y: q.y, w: q.w, h: q.h }, { x: p.x, y: p.y, w: p.w, h: p.h }, `Fall ${n}: ${id}`);
    }
    for (const id of client.layout.keys()) if (L.decorKind(id)) assert.ok(id in server.decor, `Fall ${n}: ${id} nur in der Oberfläche`);
    assert.deepEqual(violations(client.layout, occ), [], `Fall ${n}: Oberfläche gültig`);
    assert.deepEqual(layoutConflicts(server, occ), [], `Fall ${n}: Server gültig`);
    dropped += Object.keys(raw.decor).filter(isGroupId).length - serverGroups.length;
    kept += serverGroups.length;
  }
  assert.ok(dropped > 50 && kept > 50, `${kept} behalten, ${dropped} verworfen`);
});

test('Gleichheit: relocateLayout (Server) = resolveOverlaps (Oberfläche), auch mit Rahmen; Ergebnis besteht die strenge Prüfung', () => {
  const r = rng(2024);
  let moves = 0;
  let dir = newRoot();
  for (let n = 0; n < 200; n++) {
    if (n % 150 === 149) dir = newRoot(); // höchstens MAX_LAYOUT_FILES Dateien je Ordner
    const { layout, occ, groups, texts } = randomLayout(r, { cols: 100, maxGroups: 4, n: 10, panels: false });
    const canvas = toCanvas(layout, groups, texts);
    // Neue Belegung: Haus-Buttons werden zu vollen Rechtecken, zufällig fest
    const full = (id, w, h) => (id.startsWith('b') ? null : occ(id, w, h));
    const fixed = new Set(Object.keys(canvas.items).filter(() => r() < 0.15));
    const server = relocateLayout(canvas, full, fixed);
    const client = L.resolveOverlaps(layout, 1, full, [...fixed]);
    if (server.unplaced.length) continue;
    for (const [id, p] of [...Object.entries(server.layout.items), ...Object.entries(server.layout.decor)]) {
      const q = client.layout.get(id);
      assert.deepEqual(q, { x: p.x, y: p.y, w: p.w, h: p.h }, `Fall ${n}: ${id}`);
    }
    assert.deepEqual(new Set(client.moved), new Set(server.moved), `Fall ${n}: verschoben`);
    assert.deepEqual(layoutConflicts(server.layout, full), []);
    assert.deepEqual(violations(client.layout, full), []);
    moves += server.moved.length;
    // Strenge Prüfung wie planChange.apply
    const known = KNOWN(layout);
    const store = createCanvasStore({ dataDir: dir, profile: () => 'live', known, occupancy: () => full, warn: () => {} });
    const { version, name, items, decor, hidden } = server.layout;
    store.put(`00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, { version, name, items, decor, hidden });
  }
  assert.ok(moves > 10, `${moves} verschoben`);
  // Wanderer: Mitglied passt nach der Änderung nicht mehr in seinen Rahmen und kommt auf die oberste Ebene
  const layout = new Map([[gid(0), { x: 0, y: 0, w: 28, h: 24 }], ['house', { x: 0, y: 4, w: 28, h: 20 }], ['small', { x: 0, y: 16, w: 8, h: 6 }], ['b1', { x: 30, y: 0, w: 8, h: 6 }]]);
  const shaped = (id, w, h) => (id === 'house' ? shapeMask(HOUSE, w, h) : null);
  assert.deepEqual(violations(layout, shaped), []);
  const canvas = toCanvas(layout, new Map([[gid(0), { text: 'Eng', style: 'solid' }]]), new Map());
  const server = relocateLayout(canvas, () => null, new Set(['house']));
  const client = L.resolveOverlaps(layout, 1, () => null, ['house']);
  assert.deepEqual(server.layout.items.small, { x: 30, y: 16, w: 8, h: 6 }, 'neben dem Rahmen, ab seiner Zeile');
  assert.deepEqual(client.layout.get('small'), server.layout.items.small);
  assert.deepEqual(client.moved, ['small']);
  assert.equal(groupOf(client.layout, 'small'), null);
  assert.deepEqual(violations(client.layout, () => null), []);
});

test('planChange: Mitglied bekommt eine größere Form -> neu platziert, Regeln bleiben, apply ist ok', () => {
  const dir = newRoot();
  const shaped = new Set(['house']);
  const oldOcc = (id, w, h) => (shaped.has(id) ? shapeMask(HOUSE, w, h) : null);
  const known = new Map([['house', 'button'], ['small', 'button'], ['other', 'button'], ['out', 'button']]);
  const store = createCanvasStore({ dataDir: dir, profile: () => 'live', known, occupancy: () => oldOcc, warn: () => {} });
  const dev = '0b6f3c1e-8a2d-4f5b-9c7e-1d2e3f4a5b6c';
  // „small“ liegt in der Aussparung des Hauses (unten links), alles in einem Rahmen
  store.put(dev, {
    version: 2,
    items: { house: { x: 2, y: 6, w: 28, h: 20 }, small: { x: 2, y: 18, w: 8, h: 6 }, other: { x: 32, y: 6, w: 8, h: 6 }, out: { x: 0, y: 40, w: 8, h: 6 } },
    decor: { [gid(0)]: { x: 0, y: 2, w: 40, h: 28, text: 'Cockpit', style: 'hazard' } },
  });
  const plan = store.planChange('live', () => null, new Set(['house']));
  assert.equal(plan.conflicts.length, 1);
  assert.deepEqual(plan.conflicts[0].moved, ['small']);
  assert.deepEqual(plan.apply(), [dev]);
  const after = store.get(dev);
  assert.deepEqual(layoutConflicts(after, () => null), []);
  const map = new Map([...Object.entries(after.items), ...Object.entries(after.decor)].map(([k, v]) => [k, { x: v.x, y: v.y, w: v.w, h: v.h }]));
  assert.deepEqual(members(map).get(gid(0)), ['house', 'other', 'small'], 'small bleibt im Rahmen');
  assert.deepEqual(after.decor[gid(0)], { x: 0, y: 2, w: 40, h: 28, text: 'Cockpit', style: 'hazard' });
  // Kein Platz im Rahmen: das Mitglied wandert auf die oberste Ebene (außerhalb jedes Rahmens)
  const tight = createCanvasStore({ dataDir: newRoot(), profile: () => 'live', known, occupancy: () => oldOcc, warn: () => {} });
  tight.put(dev, {
    version: 2,
    items: { house: { x: 0, y: 4, w: 28, h: 20 }, small: { x: 0, y: 16, w: 8, h: 6 } },
    decor: { [gid(0)]: { x: 0, y: 0, w: 28, h: 24, text: 'Eng', style: 'solid' } },
  });
  const p2 = tight.planChange('live', () => null, new Set(['house']));
  p2.apply();
  const a2 = tight.get(dev);
  assert.deepEqual(layoutConflicts(a2, () => null), []);
  assert.equal(groupOf(new Map(Object.entries({ ...a2.items, ...a2.decor })), 'small'), null);
});

// ---- Werkzeugleiste ----

test('toolbarSpot mit Rahmen (Zufallstest): verdeckt nie eine belegte Zelle eines anderen Elements oder eine Titelleiste', () => {
  const r = rng(77);
  const modes = new Set();
  for (let n = 0; n < 300; n++) {
    const { layout, occ, shaped } = randomLayout(r, { cols: 80, maxGroups: 4, n: 12 });
    for (const [id, p] of layout) {
      const inner = shaped.has(id) ? labelBox(HOUSE, p.w, p.h) : null;
      const t = L.toolbarSpot(layout, id, occ, { cols: 80, inner });
      modes.add(t.mode);
      if (isGroupId(id)) {
        assert.equal(t.mode, 'in');
        assert.ok(t.y === p.y && t.h === GROUP_TITLE_H && t.x + t.w === p.x + p.w);
        continue;
      }
      for (const [o, q] of layout) {
        if (o === id) continue;
        if (isGroupId(o)) {
          assert.equal(meets({ x: q.x, y: q.y, w: q.w, h: GROUP_TITLE_H }, t), false, `${id} über Titel ${o}`);
          continue;
        }
        const m = occ(o, q.w, q.h);
        for (let y = Math.max(q.y, Math.floor(t.y)); y < Math.min(q.y + q.h, Math.ceil(t.y + t.h)); y++) {
          for (let x = Math.max(q.x, Math.floor(t.x)); x < Math.min(q.x + q.w, Math.ceil(t.x + t.w)); x++) {
            assert.equal(!m || m[(y - q.y) * q.w + (x - q.x)] === 0, true, `Fall ${n}: Leiste von ${id} über ${o}`);
          }
        }
      }
    }
  }
  assert.deepEqual([...modes].sort(), ['above', 'below', 'compact', 'in', 'left', 'right']);
});

// ---- Ohne Rahmen: alles wie vorher ----

/**
 * Prüfsumme über Oberfläche und Server ohne Rahmen; einmalig mit dem Stand vor den Gruppenrahmen (ff7ec9b) gerechnet.
 * 0.3.10 (12-px-Raster): alle Eingaben verdoppelt. Halbiert man alle Ergebnisse (x, y, w, h; Version 2 -> 1, cell 12 -> 24),
 * ergibt sich genau die alte Prüfsumme 909b58d9… – die neue Fläche rechnet also exakt wie 0.3.9, nur doppelt so fein.
 */
function noGroupRuns() {
  const out = [];
  const dir = newRoot();
  for (let seed = 1; seed <= 80; seed++) {
    let s = seed >>> 0;
    const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const ser = (m) => (m ? [...m].map(([k, v]) => [k, v.x, v.y, v.w, v.h]) : m);
    const n = 1 + Math.floor(r() * 16);
    const elements = Array.from({ length: n }, (_, i) => ({ id: `b${i}`, kind: 'button' }));
    elements.push({ id: '@log', kind: 'log' });
    if (r() < 0.5) elements.push({ id: '@telemetry', kind: 'telemetry' }, { id: '@ship', kind: 'ship' });
    const houses = new Set(elements.filter(() => r() < 0.25).map((e) => e.id).filter((id) => id.startsWith('b')));
    const occ = seed % 2 ? (id, w, h) => (houses.has(id) ? shapeMask(HOUSE, w, h) : null) : null;
    const cols = 2 * (8 + Math.floor(r() * 90));
    const saved = {};
    for (const e of elements) if (r() < 0.75) saved[e.id] = { x: 2 * Math.floor(r() * 40), y: 2 * Math.floor(r() * 30), w: 2 * (4 + Math.floor(r() * 12)), h: 2 * (3 + Math.floor(r() * 9)) };
    for (const e of elements) if (e.kind !== 'button' && saved[e.id]) saved[e.id] = { ...saved[e.id], w: Math.max(16, saved[e.id].w), h: Math.max(12, saved[e.id].h) };
    const decor = {};
    for (let i = 0; i < 5; i++) if (r() < 0.5) decor[`#h-abcdefg${i}`] = { x: 2 * Math.floor(r() * 30), y: 2 * Math.floor(r() * 30), w: 2 * (3 + Math.floor(r() * 10)), h: 2 * (1 + Math.floor(r() * 3)), text: 'Titel' };
    for (let i = 0; i < 4; i++) if (r() < 0.5) decor[`#l-abcdefg${i}`] = r() < 0.5 ? { x: 2 * Math.floor(r() * 30), y: 2 * Math.floor(r() * 30), w: 2 * (2 + Math.floor(r() * 10)), h: 2 } : { x: 2 * Math.floor(r() * 30), y: 2 * Math.floor(r() * 30), w: 2, h: 2 * (2 + Math.floor(r() * 10)) };
    const res = L.completeLayout(elements, saved, cols, decor, occ);
    const layout = res.layout;
    out.push(ser(layout), [...res.texts]);
    const kinds = (id) => L.decorKind(id) ?? elements.find((e) => e.id === id)?.kind ?? 'button';
    for (const c of [12, 24, 34, 40, 66, 80, 160, 240]) out.push(ser(L.fitWidth(layout, kinds, c, occ)));
    const raw = new Map(Object.entries({ ...saved, ...Object.fromEntries(Object.entries(decor).map(([k, v]) => [k, { x: v.x, y: v.y, w: v.w, h: v.h }])) }));
    out.push(ser(L.pushDown(raw, cols, 2, occ)), ser(L.pushDown(raw, cols, 0, occ)));
    const fixed = [...raw.keys()].filter(() => r() < 0.2);
    const ro = L.resolveOverlaps(raw, cols, occ, fixed);
    out.push(ser(ro.layout), ro.moved);
    out.push(L.findFree(layout, 16, 12, cols, 0, 2, occ), L.findFree(layout, 10, 8, cols, 6, 0, occ, 'b0'));
    out.push(L.findFreeBlock(layout, 5, { w: 16, h: 12 }, cols, 0, 2, occ));
    const missing = elements.filter((e) => e.kind === 'button').slice(0, 3);
    const without = new Map([...layout].filter(([k]) => !missing.some((m) => m.id === k)));
    out.push(L.placeNewButtons(without, elements, missing, cols, 0, 2, occ));
    const ids = [...layout.keys()];
    for (let k = 0; k < 6; k++) {
      const id = ids[Math.floor(r() * ids.length)];
      const p = layout.get(id);
      const dx = 2 * (Math.floor(r() * 7) - 3);
      const dy = 2 * (Math.floor(r() * 7) - 3);
      out.push(L.canPlace(layout, id, { ...p, x: p.x + dx, y: p.y + dy }, occ));
      out.push(L.collisions(layout, { x: p.x + dx, y: p.y + dy, w: p.w, h: p.h }, id, { occ, gap: 2 * (k % 2) }));
      const inner = houses.has(id) ? labelBox(HOUSE, p.w, p.h) : null;
      out.push(L.toolbarSpot(layout, id, occ, { cols, inner }));
    }
    const sOcc = occ ?? (() => null);
    const lay = { version: 2, cell: 12, name: '', updatedAt: null, items: Object.fromEntries([...layout].filter(([k]) => !L.decorKind(k))), decor: Object.fromEntries([...layout].filter(([k]) => L.decorKind(k)).map(([k, v]) => [k, res.texts.has(k) ? { ...v, text: res.texts.get(k) } : { ...v }])), hidden: [] };
    const more = new Set(Object.keys(lay.items).filter((id) => id.startsWith('b') && r() < 0.3));
    const bigOcc = (id, w, h) => (more.has(id) ? shapeMask(HOUSE, w, h) : sOcc(id, w, h));
    const fixedSet = new Set([...Object.keys(lay.items)].filter(() => r() < 0.2));
    out.push(layoutConflicts(lay, sOcc), layoutConflicts(lay, bigOcc));
    const rel = relocateLayout(lay, bigOcc, fixedSet);
    const rel2 = relocateLayout({ ...lay, items: saved, decor }, sOcc, fixedSet);
    out.push(rel2.layout.items, rel2.layout.decor, rel2.moved, rel2.unplaced, layoutConflicts({ ...lay, items: saved, decor }, sOcc));
    out.push(rel.layout.items, rel.layout.decor, rel.moved, rel.unplaced);
    const known = new Map(elements.map((e) => [e.id, e.kind === 'button' ? 'button' : 'panel']));
    const store = createCanvasStore({ dataDir: dir, profile: () => 'live', known, occupancy: () => sOcc, warn: () => {}, now: () => new Date(0) });
    const dev = `00000000-0000-4000-8000-${String(seed).padStart(12, '0')}`;
    let put;
    try {
      put = store.put(dev, { version: 2, items: saved, decor });
    } catch (e) {
      put = e.message;
    }
    out.push(put, store.get(dev));
  }
  return createHash('sha256').update(JSON.stringify(out)).digest('hex');
}

test('Regression: ohne Gruppenrahmen rechnen Oberfläche und Server genau wie vorher (Prüfsumme)', () => {
  assert.equal(noGroupRuns(), '9e120f743cb766b38aff828aeca8a25a70536fe8d640ab177b9514652edd0cd8');
});

// ---- REST ----

const DEV_A = '0b6f3c1e-8a2d-4f5b-9c7e-1d2e3f4a5b6c';
const CONFIG = [
  { id: 'gear', label: 'Fahrwerk', key: 'n', icon: 'gear' },
  { id: 'lights', label: 'Lichter', key: 'l', icon: 'lights' },
  { id: 'scan', label: 'Scan', key: 'tab' },
];
async function withApp(dataRoot, fn, controls = {}) {
  const app = await startApp({
    overrides: { server: { host: '127.0.0.1', port: 0 }, modules: { controls: { driver: 'mock', enabled: true, buttons: CONFIG, ...controls } } },
    dataRoot,
    localConfigPath: join(dataRoot, 'local.json'),
  });
  try {
    await fn(`http://127.0.0.1:${app.port}/api/controls`, app);
  } finally {
    await app.stop();
  }
}
const send = async (base, method, path, body) => {
  const res = await fetch(`${base}${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const putCanvas = (base, body) => send(base, 'PUT', `/canvas?device=${DEV_A}`, { version: 2, ...body });
const general = (base, enabled) => send(base.replace('/api/controls', '/api/settings'), 'PATCH', '/general', { experimental: { enabled } });
const GROUP = { x: 0, y: 0, w: 40, h: 24, text: 'Landung', style: 'hazard' };
const INSIDE = { gear: { x: 2, y: 4, w: 16, h: 12 }, lights: { x: 20, y: 4, w: 16, h: 12 }, scan: { x: 44, y: 0, w: 16, h: 12 } };

test('API: Gruppenrahmen speichern und laden; strenge Prüfung mit deutschen Meldungen; Controls 0.9.0', async () => {
  const dataRoot = newRoot();
  await withApp(dataRoot, async (base, app) => {
    assert.equal((await general(base, true)).status, 200);
    const mods = await (await fetch(`http://127.0.0.1:${app.port}/api/modules`)).json();
    assert.equal(mods.modules.find((m) => m.id === 'controls').version, '0.9.0');
    const decor = { [gid(0)]: GROUP, [hid(0)]: { x: 2, y: 18, w: 16, h: 4, text: 'Im Rahmen' }, [gid(1)]: { x: 40, y: 14, w: 20, h: 10, text: 'Leer', style: 'dashed' } };
    let r = await putCanvas(base, { items: INSIDE, decor });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.decor, { [hid(0)]: decor[hid(0)], [gid(0)]: GROUP, [gid(1)]: decor[gid(1)] });
    assert.deepEqual((await send(base, 'GET', `/canvas?device=${DEV_A}`)).body.decor, r.body.decor);
    const bad = [
      [{ [gid(0)]: { ...GROUP, text: '' } }, /Gruppenrahmen "#g-grp00000": Titel darf nicht leer sein/],
      [{ [gid(0)]: { ...GROUP, text: 'x'.repeat(41) } }, /Titel höchstens 40 Zeichen/],
      [{ [gid(0)]: { ...GROUP, text: 'A\nB' } }, /Titel darf keine Steuerzeichen/],
      [{ [gid(0)]: { ...GROUP, text: undefined } }, /Titel muss Text sein/],
      [{ [gid(0)]: { ...GROUP, style: 'rot' } }, /Stil muss solid, dashed oder hazard sein/],
      [{ [gid(0)]: { ...GROUP, style: undefined } }, /Stil muss/],
      [{ [gid(0)]: { ...GROUP, color: 'red' } }, /unbekannte Felder color/],
      [{ [gid(0)]: { ...GROUP, w: 11 } }, /Gruppenrahmen muss mindestens 12×10 Zellen \(144×120 px\)/],
      [{ [gid(0)]: { ...GROUP, h: 201, w: 60 } }, /höchstens 160×200 Zellen/],
      [{ '#g-ABCDEFGH': GROUP }, /Ungültige ID "#g-ABCDEFGH"/],
      [{ '#g-abc': GROUP }, /Ungültige ID/],
      [{ [gid(0)]: { ...GROUP, y: 2 } }, /Gruppenrahmen "#g-grp00000": "gear" ragt in den Rahmen/],
      [{ [gid(0)]: { ...GROUP, w: 30 } }, /"lights" ragt in den Rahmen/],
      [{ [gid(0)]: GROUP, [gid(1)]: { x: 38, y: 14, w: 20, h: 10, text: 'X', style: 'solid' } }, /Gruppenrahmen "#g-grp00001": überlappt Gruppenrahmen "#g-grp00000"/],
      [{ [gid(0)]: GROUP, [hid(0)]: { x: 36, y: 20, w: 8, h: 2, text: 'quer' } }, /"#h-hdg00000" ragt in den Rahmen/],
    ];
    for (const [d, re] of bad) {
      r = await putCanvas(base, { items: INSIDE, decor: d });
      assert.equal(r.status, 400, JSON.stringify(d));
      assert.match(r.body.error, re);
    }
    const many = {};
    for (let i = 0; i < MAX_GROUPS + 1; i++) many[gid(i)] = { x: (i % 10) * 12, y: 40 + Math.floor(i / 10) * 10, w: 12, h: 10, text: 'G', style: 'solid' };
    r = await putCanvas(base, { items: INSIDE, decor: many });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /Höchstens 20 Gruppenrahmen/);
    // 100 Überschriften und 20 Rahmen zusammen sind erlaubt (getrennt gezählt)
    const full = { ...Object.fromEntries(Object.entries(many).slice(0, MAX_GROUPS)) };
    for (let i = 0; i < 100; i++) full[hid(i)] = { x: (i % 10) * 8, y: 80 + Math.floor(i / 10) * 2, w: 6, h: 2, text: 'H' };
    r = await putCanvas(base, { items: INSIDE, decor: full });
    assert.equal(r.status, 200, r.body.error);
    // Nichts gespeichert bei Fehlern: zuletzt gültiger Stand
    assert.equal(Object.keys((await send(base, 'GET', `/canvas?device=${DEV_A}`)).body.decor).length, 120);
  });
});

test('API: nachsichtiges Laden (Datei Version 1, wird verdoppelt) – ungültiger Rahmen fällt weg, sein Inhalt bleibt', async () => {
  const dataRoot = newRoot();
  const dir = join(dataRoot, 'controls', 'layouts');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${DEV_A}-live.json`), JSON.stringify({
    version: 1,
    items: { gear: { x: 1, y: 1, w: 8, h: 6 }, lights: { x: 10, y: 3, w: 8, h: 6 } },
    decor: {
      [gid(0)]: { x: 0, y: 0, w: 20, h: 12, text: 'Titel überdeckt gear', style: 'solid' },
      [gid(1)]: { x: 9, y: 1, w: 12, h: 12, text: 'gültig', style: 'dashed' },
      [gid(2)]: { x: 30, y: 0, w: 10, h: 10, text: 'Stil', style: 'neon' },
      [gid(3)]: { x: 30, y: 20, w: 10, h: 10, text: 'schneidet nichts', style: 'hazard' },
      [gid(4)]: { x: 35, y: 25, w: 10, h: 10, text: 'schneidet gid(3)', style: 'hazard' },
    },
  }));
  await withApp(dataRoot, async (base) => {
    const got = (await send(base, 'GET', `/canvas?device=${DEV_A}`)).body;
    assert.deepEqual(got.items, { gear: { x: 2, y: 2, w: 16, h: 12 }, lights: { x: 20, y: 6, w: 16, h: 12 } });
    assert.deepEqual(Object.keys(got.decor).sort(), [gid(1), gid(3)]);
    assert.deepEqual(got.decor[gid(1)], { x: 18, y: 2, w: 24, h: 24, text: 'gültig', style: 'dashed' });
    assert.equal(got.version, 2);
  });
});

test('API: Schalter aus – neuer Rahmen, Titel oder Stil -> 403; verschieben, Größe, löschen -> 200; 400 vor 403; live umschaltbar', async () => {
  const dataRoot = newRoot();
  await withApp(dataRoot, async (base) => {
    let r = await putCanvas(base, { items: INSIDE, decor: { [gid(0)]: GROUP } });
    assert.equal(r.status, 403, 'Standard aus: neuer Rahmen');
    assert.match(r.body.error, /Gruppenrahmen sind eine experimentelle Funktion.*Verschieben, Größe ändern und Löschen gehen immer/);
    assert.equal((await general(base, true)).status, 200);
    r = await putCanvas(base, { items: INSIDE, decor: { [gid(0)]: GROUP, [gid(1)]: { x: 80, y: 0, w: 20, h: 12, text: 'Zweiter', style: 'solid' } } });
    assert.equal(r.status, 200);
    assert.equal((await general(base, false)).status, 200);
    const moved = { gear: { x: 2, y: 44, w: 16, h: 12 }, lights: { x: 20, y: 44, w: 16, h: 12 }, scan: INSIDE.scan };
    const cases = [
      [{ [gid(0)]: GROUP, [gid(1)]: { x: 80, y: 0, w: 20, h: 12, text: 'Anders', style: 'solid' } }, INSIDE, 403, 'Titel geändert'],
      [{ [gid(0)]: { ...GROUP, style: 'solid' }, [gid(1)]: { x: 80, y: 0, w: 20, h: 12, text: 'Zweiter', style: 'solid' } }, INSIDE, 403, 'Stil geändert'],
      [{ [gid(0)]: GROUP, [gid(2)]: { x: 80, y: 20, w: 20, h: 12, text: 'Neu', style: 'solid' } }, INSIDE, 403, 'neuer Rahmen'],
      [{ [gid(0)]: GROUP, [gid(2)]: { x: 80, y: 20, w: 20, h: 12, text: '', style: 'solid' } }, INSIDE, 400, 'ungültig vor gesperrt'],
      [{ [gid(0)]: { ...GROUP, y: 40 }, [gid(1)]: { x: 80, y: 0, w: 20, h: 12, text: 'Zweiter', style: 'solid' } }, moved, 200, 'mit Inhalt verschoben'],
      [{ [gid(0)]: { ...GROUP, y: 40, w: 60, h: 40 }, [gid(1)]: { x: 80, y: 0, w: 20, h: 12, text: 'Zweiter', style: 'solid' } }, moved, 200, 'Größe geändert'],
      [{ [gid(0)]: { ...GROUP, y: 40, w: 60, h: 40 } }, moved, 200, 'Rahmen gelöscht'],
      [{}, moved, 200, 'alle gelöscht'],
      [{ [gid(1)]: { x: 80, y: 0, w: 20, h: 12, text: 'Zweiter', style: 'solid' } }, moved, 403, 'gelöschten wieder anlegen'],
    ];
    for (const [decor, items, status, what] of cases) {
      r = await putCanvas(base, { items, decor });
      assert.equal(r.status, status, `${what}: ${r.body.error ?? ''}`);
      if (status === 403) assert.match(r.body.error, /experimentelle Funktion/);
    }
    // Live wieder an: anlegen geht ohne Neustart
    assert.equal((await general(base, true)).status, 200);
    r = await putCanvas(base, { items: moved, decor: { [gid(1)]: { x: 80, y: 0, w: 20, h: 12, text: 'Zweiter', style: 'solid' } } });
    assert.equal(r.status, 200);
  });
});

test('API: „Alles löschen“ entfernt auch Rahmen; Schalter aus ändert daran nichts', async () => {
  const dataRoot = newRoot();
  writeFileSync(join(dataRoot, 'local.json'), JSON.stringify({ experimental: { enabled: true } }));
  await withApp(dataRoot, async (base) => {
    assert.equal((await putCanvas(base, { items: INSIDE, decor: { [gid(0)]: GROUP } })).status, 200);
  });
  writeFileSync(join(dataRoot, 'local.json'), JSON.stringify({ experimental: { enabled: false } }));
  await withApp(dataRoot, async (base) => {
    const r = await putCanvas(base, { items: {}, decor: {}, hidden: ['gear', 'lights', 'scan', '@log'] });
    assert.equal(r.status, 200);
    const got = (await send(base, 'GET', `/canvas?device=${DEV_A}`)).body;
    assert.deepEqual([got.items, got.decor, got.hidden], [{}, {}, ['gear', 'lights', 'scan', '@log']]);
  });
  const disk = JSON.parse(readFileSync(join(dataRoot, 'controls', 'layouts', `${DEV_A}-live.json`), 'utf8'));
  assert.deepEqual(disk.decor, {});
});
