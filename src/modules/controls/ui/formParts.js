// Bausteine für Formulare in Dialogen, gemeinsam für dialogs.js und styleForm.js.
import { el } from '/ui.js';

/** Beschriftung mit Hinweis rechts, darunter der Inhalt. */
export const field = (label, hint, ...content) => el('div', { class: 'field' }, el('span', { class: 'field-label' }, label, hint), ...content);

/** Feld als (un)gültig markieren, ungültiges fokussieren; liefert ok. */
export function check(input, ok) {
  input.setAttribute('aria-invalid', String(!ok));
  if (!ok) input.focus();
  return ok;
}

/** Gruppe aus Knöpfen mit aria-pressed, genau einer gedrückt. */
export function pressGroup(cls, items, value, onChange) {
  const btns = items.map(([v, content, label]) =>
    el('button', { type: 'button', class: cls, 'aria-pressed': String(v === value), 'aria-label': label, title: label, 'data-v': v, onclick: () => pick(v) }, content),
  );
  function pick(v) {
    for (const b of btns) b.setAttribute('aria-pressed', String(b.dataset.v === v));
    onChange(v);
  }
  return btns;
}
