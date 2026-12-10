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
    el('span', { class: 'key-label' }, b.label, stateEl),
    el('span', { class: `key-meta${b.hold ? ' hold' : ''}` }, keyMeta(b)),
  );
  return { key, stateEl };
}
