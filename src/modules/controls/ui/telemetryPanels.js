import { el, panel } from '/ui.js';
import { createShipView } from './shipView.js';
import { statusLine, instrumentRows, warningLamps } from './telemetryView.js';

/** Statuszeile, Instrumente, Schiffsansicht und Warnlampen. source: eingestellte Telemetrie-Quelle, für die Anzeige vor den ersten Daten. */
export function createTelemetryPanels(source) {
  const led = el('i', { class: 'led' });
  const text = el('span');
  const statusEl = el('div', { class: 'tm-status', role: 'status' }, led, text);
  const grid = el('div', { class: 'inst-grid' });
  const instrumentsEl = panel({ idx: 'TM', title: 'Instrumente', id: 'h-controls-inst' }, el('div', { class: 'panel-body' }, grid));
  const ship = createShipView();
  const warnings = createWarningLamps();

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
    warnings.update(snap);
  }

  return { statusEl, instrumentsEl, shipEl: ship.el, warningsEl: warnings.el, update };
}

/** Warnlampen: Knoten bleiben bestehen, sonst finge das Blinken bei jedem Telemetrie-Bild neu an. */
function createWarningLamps() {
  const nodes = warningLamps(null).map((l) => {
    const text = el('span', { class: 'lamp-state' });
    const node = el('div', { class: 'lamp', role: 'listitem', title: l.title }, el('span', { class: 'lamp-label' }, l.label), text);
    return { node, text };
  });
  const grid = el('div', { class: 'lamp-grid', role: 'list' }, nodes.map((n) => n.node));
  const root = panel({ idx: 'WL', title: 'Warnlampen', id: 'h-controls-warn' }, el('div', { class: 'panel-body' }, grid));

  function update(snapshot) {
    warningLamps(snapshot).forEach((l, i) => {
      const { node, text } = nodes[i];
      const cls = `lamp tone-${l.tone}${l.blink ? ' is-blink' : ''}`;
      if (node.className !== cls) node.className = cls;
      if (text.textContent !== l.text) text.textContent = l.text;
      const label = `${l.title}: ${l.text}${l.blink ? ', blinkt' : ''}`;
      if (node.getAttribute('aria-label') !== label) node.setAttribute('aria-label', label);
    });
  }

  return { el: root, update };
}
