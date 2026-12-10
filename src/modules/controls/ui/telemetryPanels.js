import { el, panel } from '/ui.js';
import { createShipView } from './shipView.js';
import { statusLine, instrumentRows } from './telemetryView.js';

/** Statuszeile, Instrumente und Schiffsansicht. source: eingestellte Telemetrie-Quelle, für die Anzeige vor den ersten Daten. */
export function createTelemetryPanels(source) {
  const led = el('i', { class: 'led' });
  const text = el('span');
  const statusEl = el('div', { class: 'tm-status', role: 'status' }, led, text);
  const grid = el('div', { class: 'inst-grid' });
  const instrumentsEl = panel({ idx: 'TM', title: 'Instrumente', id: 'h-controls-inst' }, el('div', { class: 'panel-body' }, grid));
  const ship = createShipView();

  function update(snapshot) {
    const snap = snapshot ?? { source, status: 'searching', reason: 'Warte auf Daten', state: {}, hz: 0 };
    const st = statusLine(snap);
    statusEl.className = `tm-status is-${st.tone}`;
    text.textContent = st.text;
    grid.replaceChildren(
      ...instrumentRows(snap).map((r) =>
        el('div', { class: `inst tone-${r.tone}${r.stale ? ' is-stale' : ''}` }, el('span', { class: 'inst-label' }, r.label), el('span', { class: 'inst-value' }, r.value)),
      ),
    );
    ship.update(snap);
  }

  return { statusEl, instrumentsEl, shipEl: ship.el, keysSlot: ship.keysSlot, update };
}
