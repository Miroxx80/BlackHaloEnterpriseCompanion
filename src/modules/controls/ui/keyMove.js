// Elemente der Fläche mit den Pfeiltasten verschieben und in der Größe ändern. Kein DOM.
// Alle Schritte einer Tastenfolge rechnen vom Layout bei ihrem Beginn (base): Unterwegs Weggeschobenes kehrt so an seinen Platz zurück.
import { GRID } from './geometry.js';
import { find, setBox } from './items.js';

const FAR = 10 * GRID;
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

const boxAt = (layout, ref) => {
  const { x, y, w, h } = find(layout, ref).item;
  return { x, y, w, h };
};

/** Tastendruck -> { dx, dy, resize } in px, null bei anderen Tasten. */
export function arrowStep({ key, shiftKey, ctrlKey, altKey, metaKey }) {
  const direction = Object.hasOwn(ARROWS, key) && ARROWS[key];
  if (!direction || altKey || metaKey) return null;
  const px = shiftKey ? FAR : GRID;
  return { dx: direction[0] * px, dy: direction[1] * px, resize: Boolean(ctrlKey) };
}

/** Beginn einer Tastenfolge. */
export const startMove = (layout, ref) => ({ base: layout, ref, box: boxAt(layout, ref) });

/** Ein Schritt: next ist das neue Layout, session der Stand für den nächsten Schritt (Fläche und Mindestmaß begrenzen ihn schon). */
export function moveStep({ base, ref, box }, { dx, dy, resize }, ctx) {
  const target = resize ? { ...box, w: box.w + dx, h: box.h + dy } : { ...box, x: box.x + dx, y: box.y + dy };
  let next = setBox(base, ref, target, ctx);
  const shifted = box.x - boxAt(next, ref).x;
  // Am rechten Rand wächst nichts nach links
  if (resize && shifted > 0) next = setBox(base, ref, { ...target, w: target.w - shifted }, ctx);
  return { next, session: { base, ref, box: boxAt(next, ref) } };
}
