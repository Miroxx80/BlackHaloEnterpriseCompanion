// Inhalt eines Knopfs (.key) auf der Controls-Fläche: Fläche der eigenen Form und Symbol, Taste, Beschriftung,
// Zustandszeile. Standardanordnung (wie bis Controls 0.7.0) oder freie Platzierung (shape.parts, Modus „Frei“ im
// Formen-Editor). Die Fläche (ui/index.js makeKey) und die Vorschau im Formen-Editor benutzen dieselbe Funktion.
//
// Freie Platzierung: Jedes Kästchen liegt absolut in Prozent des Buttons (partPercent aus shapeGeometry.js, hängt nur
// an der Form), Größen und Schrift rechnet allein CSS (web/shell.css, Abschnitt .kp-*) aus --kp-cell (gestreckte
// Zelle) und den Kästchenmaßen (Container-Queries). Kein Nachmessen in JavaScript. Was aus dem Umriss ragt, schneidet
// clip-path am Knopf ab; Klickfläche und Fokusring bleiben die des Umrisses.
import { el, icon } from '/ui.js';
import { partPercent, svgPathOf } from './shapeGeometry.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Fläche und Rand einer eigenen Form (SVG im Entwurfsrahmen, auf den Button gestreckt; Rand innen, siehe shell.css). */
export function shapeSvg(shape) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'key-shape');
  svg.setAttribute('viewBox', `0 0 ${shape.w} ${shape.h}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const d = svgPathOf(shape);
  for (const cls of ['key-shape-fill', 'key-shape-edge']) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('class', cls);
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

/** Zeichen (Codepunkte) einer Zeile; zweizeilig: das längste Wort oder die halbe Länge, je nachdem, was länger ist. */
export function textLength(text, lines) {
  const s = String(text ?? '').trim();
  const all = [...s].length;
  if (lines !== 2) return Math.max(1, all);
  const longest = Math.max(0, ...s.split(/\s+/).map((w) => [...w].length));
  return Math.max(1, longest, Math.ceil(all / 2));
}

/** Kästchen der freien Platzierung: span.kp mit Lage (--kp-x/y/w/h in Prozent des Buttons). */
function partBox(shape, box, cls, attrs = {}, vars = {}) {
  const p = partPercent(shape, box);
  const node = el('span', { class: `kp ${cls}`, ...attrs });
  node.style.setProperty('--kp-x', p.left);
  node.style.setProperty('--kp-y', p.top);
  node.style.setProperty('--kp-w', p.width);
  node.style.setProperty('--kp-h', p.height);
  for (const [k, v] of Object.entries(vars)) node.style.setProperty(k, String(v));
  return node;
}

/**
 * Füllt einen leeren Knopf (.key) mit Fläche und Inhalt: Standard- oder freie Anordnung. Gibt { stateEl, metaEl }
 * zurück (Zustand aus der Telemetrie bzw. „Halten · 1,5 s“ / „nicht verfügbar“; null ohne Zustand).
 * shape: eigene Form oder null (Standardform), label: Beschriftung, iconName: Symbol, keyText: angezeigte Taste bzw.
 * Aktion (isAction), holdText: Text der Halten-Zeile ('' ohne Halten), withState: Zustandsanzeige anlegen.
 */
export function fillKey(key, { shape, label, iconName, keyText, isAction = false, holdText = '', withState = false }) {
  const stateEl = withState ? el('span', { class: 'key-state' }) : null;
  const parts = shape?.parts;
  if (!parts) {
    const metaEl = el('span', { class: `key-meta${holdText ? ' hold' : ''}` }, holdText);
    key.append(
      ...[
        shape ? shapeSvg(shape) : null,
        el('span', { class: 'key-top' }, icon(iconName ?? 'key', 'l'), el('span', { class: isAction ? 'keycap keycap-action' : 'keycap' }, keyText)),
        el('span', { class: 'key-label' }, label, stateEl),
        metaEl,
      ].filter(Boolean),
    );
    return { stateEl, metaEl };
  }

  key.dataset.layout = 'free';
  key.style.setProperty('--sw', String(shape.w));
  key.style.setProperty('--sh', String(shape.h));
  const metaEl = el('span', { class: `kp-meta${holdText ? ' hold' : ''}` }, holdText);
  const ic = icon(iconName ?? 'key');
  ic.classList.add('kp-ic');
  const iconBox = partBox(shape, parts.icon, 'kp-icon', { 'data-size': parts.icon.size });
  iconBox.append(ic);
  key.append(shapeSvg(shape), iconBox);
  if (parts.key) {
    const cap = el('span', { class: `kp-cap${isAction ? ' is-action' : ''}` }, el('span', { class: 'kp-cap-t' }, keyText));
    const box = partBox(shape, parts.key, 'kp-key', {}, { '--kp-len': textLength(keyText, 1) });
    box.append(cap);
    key.append(box);
  }
  const t = parts.text;
  const text = partBox(shape, t, 'kp-text', { 'data-size': t.size, 'data-align': t.align, 'data-lines': t.lines }, {
    '--kp-len': textLength(label, t.lines),
    '--kp-len1': textLength(label, 1),
    '--kp-lines': t.lines,
  });
  text.append(
    el(
      'span',
      { class: 'kp-tgrid' },
      el('span', { class: 'kp-lbox' }, el('span', { class: 'kp-label' }, label)),
      el('span', { class: 'kp-sub' }, stateEl, metaEl),
    ),
  );
  key.append(text);
  return { stateEl, metaEl };
}
