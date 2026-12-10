import { el, icon, fmtDec } from '/ui.js';

/** Zusatzzeile unter dem Namen: Haltedauer, sonst der Hinweis. */
export const keyMeta = (b) => (b.hold ? `Halten · ${fmtDec(b.hold / 1000, 1)} s` : (b.note ?? ''));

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
      'data-f': `k:${b.id}`,
      onclick,
    },
    editing ? el('span', { class: 'grip', 'aria-hidden': 'true' }) : null,
    el('span', { class: 'key-top' }, icon(b.icon ?? 'key', 'l'), el('span', { class: action ? 'keycap keycap-action' : `keycap${b.key ? '' : ' missing'}` }, cap)),
    el('span', { class: 'key-label' }, el('span', { class: 'key-name' }, b.label), stateEl),
    el('span', { class: `key-meta${b.hold ? ' hold' : ''}` }, keyMeta(b)),
  );
  return { key, stateEl };
}

const px = (box) => box && { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` };

/** Platz eines Elements auf der Fläche oder im Ordner. ref wie keyOf(), z. B. "button:lights". Ohne box bestimmt das CSS-Grid den Platz. */
export function tile(ref, { type, box, wide }, ...children) {
  return el('div', { class: `tile tile-${type}${wide ? ' wide' : ''}`, 'data-ref': ref, style: px(box) }, children);
}

/** Ordner: Kopf mit Titel (ohne onToggle kein Knopf) und, wenn offen, der Inhalt. */
export function folderNode(f, { open, onToggle, tools }, buttons) {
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
  return el(
    'section',
    { class: 'panel folder', 'aria-labelledby': headId },
    el('div', { class: 'panel-head' }, el('h2', { id: headId }, toggle ?? title), tools.length ? el('span', { class: 'g-tools' }, tools) : null),
    open ? el('div', { class: 'folder-body' }, buttons) : null,
  );
}

/** Werkzeuge im Kopf eines Panels austauschen. Der Knoten selbst bleibt, weil Log und Telemetrie hineinschreiben. */
export function setPanelTools(node, tools) {
  const head = node.querySelector('.panel-head');
  head.querySelector('.g-tools')?.remove();
  if (tools.length) head.append(el('span', { class: 'g-tools' }, tools));
}
