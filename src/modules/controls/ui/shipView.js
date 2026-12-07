import { el, panel } from '/ui.js';
import { shipPanel, shipFields } from './telemetryView.js';

/** Schiffsansicht: Bild in der Mitte, Zustandsfelder darum, Knopfleiste darunter (wird von außen angehängt). */
function makeImage(view) {
  // Eigene Umrisse nutzen currentColor: als Maske zeichnen, damit die Farbe aus CSS kommt (img würde schwarz)
  if (view.image.includes('/outlines/')) {
    const node = el('div', { class: 'ship-img is-outline', role: 'img' });
    node.style.setProperty('--ship-mask', `url("${encodeURI(view.image)}")`);
    return node;
  }
  return el('img', { class: 'ship-img', src: view.image, alt: view.title });
}

export function createShipView() {
  const stage = el('div', { class: 'ship-stage' });
  const left = el('div', { class: 'ship-fields ship-left' });
  const right = el('div', { class: 'ship-fields ship-right' });
  const keysSlot = el('div', { class: 'ship-keys' });
  const body = el('div', { class: 'panel-body ship-body' }, el('div', { class: 'ship-main' }, left, stage, right), keysSlot);
  const root = panel({ idx: 'SH', title: 'Schiff', id: 'h-controls-ship' }, body);
  root.classList.add('ship-panel');
  root.hidden = true;
  let shownImage = null;

  function field(f, stale) {
    return el('div', { class: `inst ship-field tone-${f.tone}${stale ? ' is-stale' : ''}` }, el('span', { class: 'inst-label' }, f.label), el('span', { class: 'inst-value' }, f.text));
  }

  function update(snapshot) {
    const view = shipPanel(snapshot);
    if (!view) {
      root.hidden = true;
      stage.replaceChildren();
      shownImage = null;
      return;
    }
    root.hidden = false;
    if (view.mode === 'hint') {
      shownImage = null;
      stage.className = 'ship-stage is-hint';
      stage.replaceChildren(el('p', { class: 'ship-hint' }, view.text));
      left.replaceChildren();
      right.replaceChildren();
      return;
    }
    stage.className = `ship-stage${view.stale ? ' is-stale' : ''}`;
    if (shownImage !== view.image || !stage.querySelector('.ship-img')) {
      stage.replaceChildren(makeImage(view));
      shownImage = view.image;
    }
    stage.querySelector('.ship-img').setAttribute(view.image.includes('/outlines/') ? 'aria-label' : 'alt', view.title);
    let cap = stage.querySelector('.ship-title');
    if (!cap) stage.append((cap = el('p', { class: 'ship-title' })));
    cap.textContent = view.title;
    const fields = shipFields(snapshot);
    left.replaceChildren(...fields.slice(0, 3).map((f) => field(f, view.stale)));
    right.replaceChildren(...fields.slice(3).map((f) => field(f, view.stale)));
  }

  return { el: root, keysSlot, update };
}
