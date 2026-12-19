// Anzeige (gauge) auf der Controls-Fläche: ein Telemetrie-Wert als Zahl oder Balken. Nur Anzeige, löst nie etwas aus.
import { el } from '/ui.js';
import { gaugeView } from './telemetryView.js';
import { EDIT_INFO } from './tiles.js';

/** Hier ziehen Finger und Stift, siehe drag.js. */
const grip = () => el('span', { class: 'grip', 'aria-hidden': 'true' });

/**
 * Anzeige zeichnen. Beim Bearbeiten ein Knopf, der den Dialog öffnet (onEdit), sonst ein schlichtes Element ohne Klick.
 * update(snapshot) setzt Wert, Farbe und Balken neu.
 */
export function gaugeNode(g, { editing, onEdit }) {
  const value = el('span', { class: 'ctl-gauge-value' });
  const fill = el('i');
  const bar = g.style === 'bar' ? el('span', { class: 'ctl-gauge-bar', 'aria-hidden': 'true' }, fill) : null;
  const node = editing
    ? el('button', { type: 'button', class: 'ctl-gauge', 'data-f': `g:${g.id}`, 'aria-label': `${g.label} ändern`, 'aria-describedby': EDIT_INFO, onclick: onEdit }, grip())
    : el('div', { class: 'ctl-gauge', role: 'group', 'aria-label': g.label });
  node.append(...[el('span', { class: 'ctl-gauge-label' }, g.label), value, bar].filter(Boolean)); // append(null) schriebe "null"

  function update(snapshot) {
    const v = gaugeView(g, snapshot);
    node.className = `ctl-gauge tone-${v.tone}${bar ? ' is-bar' : ''}`;
    value.textContent = v.text;
    if (bar) fill.style.width = v.ratio === null ? '0%' : `${Math.round(Math.max(0, Math.min(1, v.ratio)) * 100)}%`;
  }
  return { node, update };
}
