// Hilfen für die Deck-Tests: Texte einer Kachel auslesen und prüfen. Kein eigener Test.
import assert from 'node:assert/strict';
import { widthOf } from '../src/modules/controls/ui/deck/draw.js';

const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

/** Alle Texte mit Schriftgröße, Farbe und Ausdehnung in Kachel-Einheiten. */
export function texts(svg) {
  return [...svg.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)].map(([, raw, body]) => {
    const a = Object.fromEntries([...raw.matchAll(/([a-z-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
    const t = decode(body);
    const size = Number(a['font-size']);
    const xs = a.x.split(' ').map(Number);
    const width = widthOf(t, size) + (Number(a['letter-spacing']) || 0) * t.length;
    let left = xs[0] - width / 2;
    if (a['text-anchor'] === 'end') left = xs[0] - width;
    if (a['text-anchor'] === 'start') [left] = xs;
    let right = left + width;
    if (xs.length > 1) [left, right] = [xs[0] - widthOf(t[0], size) / 2, xs.at(-1) + widthOf(t.at(-1), size) / 2];
    return { t, size, left, right, baseline: Number(a.y), top: Number(a.y) - size * 0.74, fill: a.fill };
  });
}
export const words = (svg) => texts(svg).map((x) => x.t);

/** Kein Text ragt aus der Kachel, keine Zahl ist kaputt, das SVG ist geschlossen, es steht keine ID in der Kachel. */
export function assertSound(svg, what) {
  assert.doesNotMatch(svg, /NaN|undefined|Infinity|\[object/, what);
  assert.doesNotMatch(svg, /\sid="/, `${what}: IDs wären je Kachel doppelt`);
  for (const x of texts(svg)) {
    assert.ok(x.left >= 4 && x.right <= 140 && x.top >= 4 && x.baseline <= 140,
      `${what}: "${x.t}" ragt hinaus (${x.left.toFixed(1)} bis ${x.right.toFixed(1)}, y ${x.baseline})`);
  }
  const open = [];
  for (const [, close, name, self] of svg.matchAll(/<(\/?)([a-zA-Z]+)(?:\s[^<>]*?)?(\/?)>/g)) {
    if (close) assert.equal(open.pop(), name, what);
    else if (!self) open.push(name);
  }
  assert.deepEqual(open, [], what);
}
