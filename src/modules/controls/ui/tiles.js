import { el, icon, fmtDec } from '/ui.js';
import { lookOf } from './style.js';

/** Hinweis in der Bearbeitungsleiste, beschreibt auch jedes Element, das die Pfeiltasten verschieben. */
export const EDIT_INFO = 'ctl-edit-info';

/** Zusatzzeile unter dem Namen: Haltedauer, sonst der Hinweis. */
export const keyMeta = (b) => (b.hold ? `Halten · ${fmtDec(b.hold / 1000, 1)} s` : (b.note ?? ''));

/** Hier ziehen Finger und Stift, siehe drag.js. */
const grip = () => el('span', { class: 'grip', 'aria-hidden': 'true' });

/** Eigenes Aussehen auf Knopf oder Ordner legen: Klassen und Variablen, gezeichnet wird in shell.css. Ohne style unverändert. */
export function applyLook(node, style) {
  const { classes, vars } = lookOf(style);
  node.classList.add(...classes);
  for (const [name, value] of Object.entries(vars)) node.style.setProperty(name, value); // el() setzt keine Variablen
  return node;
}

/** Warnstreifen um einen hervorgehobenen Knopf. Ein eigenes Aussehen ersetzt sie, hervorgehoben bleiben Platz und Schriftgröße. */
export const withGuard = (b, node) => (b.guarded ? el('div', { class: `key-guard${lookOf(b.style).classes.length ? ' look' : ''}` }, node) : node);

/** Knopf zeichnen. action: Aktionsnamen statt Taste zeigen, falls vorhanden. showState: Platz für den Telemetrie-Zustand. */
export function keyButton(b, { action: useAction, editing, showState, onclick }) {
  const action = useAction && b.action;
  const cap = action || b.key || 'Taste fehlt';
  const stateEl = showState && b.state ? el('span', { class: 'key-state' }) : null;
  const key = el(
    'button',
    {
      type: 'button',
      class: 'key',
      'data-id': b.id,
      'aria-label': editing ? `${b.label} ändern` : `${b.label}, ${action ? `Aktion ${action}` : b.key ? `Taste ${b.key}` : 'Taste fehlt'}${b.hold ? ', wird gehalten' : ''}`,
      'aria-describedby': editing ? EDIT_INFO : null,
      'data-f': `k:${b.id}`,
      onclick,
    },
    editing ? grip() : null,
    el('span', { class: 'key-top' }, icon(b.icon ?? 'key', 'l'), el('span', { class: action ? 'keycap keycap-action' : `keycap${b.key ? '' : ' missing'}` }, cap)),
    el('span', { class: 'key-label' }, el('span', { class: 'key-name' }, b.label), stateEl),
    el('span', { class: `key-meta${b.hold ? ' hold' : ''}` }, keyMeta(b)),
  );
  return { key: applyLook(key, b.style), stateEl };
}

const px = (box) => box && { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` };

/** Platz eines Elements auf der Fläche oder im Ordner. ref wie keyOf(), z. B. "button:lights". Ohne box bestimmt das CSS-Grid den Platz. */
export function tile(ref, { type, box, wide }, ...children) {
  return el('div', { class: `tile tile-${type}${wide ? ' wide' : ''}`, 'data-ref': ref, style: px(box) }, children);
}

/** Griff für die Größe in der rechten unteren Ecke einer Kachel. slim: nur der Rand, weil innen ein Knopf bis in die Ecke reicht. */
export function sizer(slim) {
  /** Ohne Ziehen wie ein Klick auf das Element. */
  function onclick(e) {
    const target = e.target.parentElement.querySelector('.key, .ctl-gauge, .panel-head');
    target.focus({ preventScroll: true });
    target.click();
  }
  return el('span', { class: `sizer${slim ? ' slim' : ''}`, 'aria-hidden': 'true', onclick });
}

/** Kleiner Knopf mit Symbol in einer Kachel oder im Kopf eines Ordners oder Panels. */
export function tool(name, label, onclick) {
  return el('button', { type: 'button', class: `k-tool${name === 'trash' ? ' del' : ''}`, 'aria-label': label, title: label, onclick }, icon(name, 's'));
}

/** Kopf per Tastatur und Griff erreichbar machen, um das Element zu verschieben. moveKey wie keyOf(), null: nur Überschrift. */
function setMovable(head, moveKey) {
  const attrs = { tabindex: 0, role: 'group', 'aria-labelledby': head.querySelector('h2').id, 'aria-describedby': EDIT_INFO, 'data-f': `h:${moveKey}` };
  for (const [name, value] of Object.entries(attrs)) {
    if (moveKey) head.setAttribute(name, value);
    else head.removeAttribute(name);
  }
  head.querySelector('.grip')?.remove();
  if (moveKey) head.querySelector('h2').append(grip());
}

/** Ordner: Kopf mit Titel (ohne onToggle kein Knopf) und, wenn offen, der Inhalt. */
export function folderNode(f, { open, onToggle, tools, moveKey }, buttons) {
  const headId = `h-ctl-${f.id}`;
  const n = f.buttons.length;
  const title = [el('span', { class: 'idx' }, f.code), el('span', { class: 'folder-title', title: f.label }, f.label)];
  const toggle = onToggle && el(
    'button',
    { type: 'button', class: 'folder-toggle', 'aria-expanded': String(open), 'data-f': `f:${f.id}`, onclick: onToggle },
    title,
    open ? null : el('span', { class: 'folder-count' }, n === 1 ? '1 Knopf' : `${n} Knöpfe`),
    icon('up', 's'),
  );
  const head = el('div', { class: 'panel-head' }, el('h2', { id: headId }, toggle ?? title), tools.length ? el('span', { class: 'g-tools' }, tools) : null);
  setMovable(head, moveKey);
  const node = el(
    'section',
    { class: 'panel folder', 'aria-labelledby': headId },
    head,
    open ? el('div', { class: 'folder-body' }, buttons) : null,
  );
  return applyLook(node, f.style);
}

/** Werkzeuge im Kopf eines Panels austauschen. Der Knoten selbst bleibt, weil Log und Telemetrie hineinschreiben. */
export function setPanelTools(node, tools, moveKey) {
  const head = node.querySelector('.panel-head');
  head.querySelector('.g-tools')?.remove();
  if (tools.length) head.append(el('span', { class: 'g-tools' }, tools));
  setMovable(head, moveKey);
}
