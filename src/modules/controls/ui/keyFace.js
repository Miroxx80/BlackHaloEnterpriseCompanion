// Inhalt eines Knopfs (.key) auf der Controls-Fläche: Fläche der eigenen Form und Symbol, Taste, Beschriftung,
// Zustandszeile. Standardanordnung (ohne shape.parts) oder freie Platzierung (shape.parts, Modus „Frei“ im
// Formen-Editor). Die Fläche (ui/index.js makeKey) und die Vorschau im Formen-Editor benutzen dieselbe Funktion.
//
// Freie Platzierung: Jedes Kästchen liegt absolut in Prozent des Buttons (partPercent aus shapeGeometry.js, hängt nur
// an der Form), Größen und Schrift rechnet allein CSS (web/shell.css, Abschnitt .kp-*) aus --kp-cell (gestreckte
// Zelle) und den Kästchenmaßen (Container-Queries). Kein Nachmessen in JavaScript. Was aus dem Umriss ragt, schneidet
// clip-path am Knopf ab; Klickfläche und Fokusring bleiben die des Umrisses.
//
// Gestaltung (experimentell, buttonStyle.js): Ein gestalteter Knopf (data-styled) zeichnet Fläche, Leuchten und Rand
// für jede Form als SVG in px (outlinePath, derselbe Umriss wie sein clip-path). Die Größe in px kennt erst die
// Anordnung: sizeKeyShape(key, W, H) setzt viewBox und Pfade (ui/index.js place(), Vorschau im Button-Dialog).
import { el, icon } from '/ui.js';
import { isDotted, outlinePath, styleVars } from './buttonStyle.js';
import { partPercent, svgPathOf } from './shapeGeometry.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Fläche und Rand einer eigenen Form (SVG im Entwurfsrahmen, auf den Button gestreckt; Rand innen, siehe shell.css). */
function shapeSvg(shape) {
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

/** Filter für das Leuchten (einmal je Dokument, unsichtbar; display:none würde den Filter abschalten). */
const GLOW_ID = 'bh-key-glow';
function ensureGlowFilter() {
  if (document.getElementById(GLOW_ID)) return;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.setAttribute('style', 'position:absolute;width:0;height:0;overflow:hidden');
  const filter = document.createElementNS(SVG_NS, 'filter');
  filter.id = GLOW_ID;
  for (const [k, v] of Object.entries({ x: '-10%', y: '-10%', width: '120%', height: '120%' })) filter.setAttribute(k, v);
  const blur = document.createElementNS(SVG_NS, 'feGaussianBlur');
  blur.setAttribute('stdDeviation', '3');
  filter.append(blur);
  svg.append(filter);
  document.body.append(svg);
}

/** Eigene Form je Knopf (für sizeKeyShape). */
const styledShapes = new WeakMap();
/** Form, für die ein SVG zuletzt gezeichnet wurde (null = Standardform). */
const sizedShapes = new WeakMap();

/** Fläche, Leuchten, Abstand (Fokus) und Rand eines gestalteten Knopfs; Pfade setzt sizeKeyShape. */
function styledSvg() {
  ensureGlowFilter();
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'key-shape key-shape-px');
  svg.setAttribute('aria-hidden', 'true');
  for (const cls of ['key-shape-fill', 'key-shape-glow', 'key-shape-gap', 'key-shape-edge']) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('class', cls);
    svg.append(path);
  }
  return svg;
}

/**
 * Gestaltung an den Knopf: CSS-Variablen (styleVars) und data-styled, data-styled-face, data-border (none), data-line
 * (dotted), data-glow. Ohne Gestaltung wird alles entfernt (Aussehen wie bis 0.3.9).
 */
export function applyStyle(key, style) {
  for (const k of [...key.style]) if (k.startsWith('--st-')) key.style.removeProperty(k);
  for (const [k, v] of Object.entries(styleVars(style))) key.style.setProperty(k, v);
  const toggle = (name, on) => (on ? key.setAttribute(name, '') : key.removeAttribute(name));
  toggle('data-styled', !!style);
  toggle('data-styled-face', !!style?.face);
  toggle('data-glow', !!style && style.border?.width !== 'none' && !!style.border?.glow);
  if (style?.border?.width === 'none') key.dataset.border = 'none';
  else delete key.dataset.border;
  if (isDotted(style)) key.dataset.line = 'dotted';
  else delete key.dataset.line;
}

/**
 * Umriss eines gestalteten Knopfs auf seine Größe in px setzen (W × H, wie auf der Fläche: Zellen × 12). Ohne
 * gestaltetes SVG passiert nichts. Form aus data-shape (eigene Form aus fillKey).
 */
export function sizeKeyShape(key, W, H) {
  const svg = key?.querySelector(':scope > .key-shape-px');
  if (!svg || !(W > 0) || !(H > 0)) return;
  const view = `0 0 ${W} ${H}`;
  const shape = styledShapes.get(key) ?? null;
  if (svg.getAttribute('viewBox') === view && svg.dataset.kind === key.dataset.shape && sizedShapes.get(svg) === shape) return;
  svg.setAttribute('viewBox', view);
  svg.dataset.kind = key.dataset.shape ?? '';
  sizedShapes.set(svg, shape);
  const d = outlinePath(key.dataset.shape, W, H, shape);
  for (const path of svg.children) path.setAttribute('d', d);
}

/** Zeichen (Codepunkte) einer Zeile; zweizeilig: das längste Wort oder die halbe Länge, je nachdem, was länger ist. */
function textLength(text, lines) {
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
 * style: Gestaltung (Normalform, buttonStyle.js) oder null; mit Gestaltung danach sizeKeyShape aufrufen.
 */
export function fillKey(key, { shape, label, iconName, keyText, isAction = false, holdText = '', withState = false, style = null }) {
  const stateEl = withState ? el('span', { class: 'key-state' }) : null;
  const parts = shape?.parts;
  applyStyle(key, style);
  if (shape) styledShapes.set(key, shape);
  else styledShapes.delete(key);
  const face = style ? styledSvg() : shape ? shapeSvg(shape) : null;
  if (!parts) {
    const metaEl = el('span', { class: `key-meta${holdText ? ' hold' : ''}` }, holdText);
    key.append(
      ...[
        face,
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
  key.append(face, iconBox);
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
