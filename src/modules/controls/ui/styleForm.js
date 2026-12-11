// Abschnitt „Aussehen“ in den Dialogen von Knopf und Ordner: Vorschau, Auswahl und Zurücksetzen.
import { el, button } from '/ui.js';
import { field, pressGroup } from './formParts.js';
import { PALETTE, parseStyle, parseFolderStyle } from './style.js';

const BORDERS = [['solid', 'Durchgezogen'], ['dashed', 'Gestrichelt'], ['striped', 'Gestreift']];
const WIDTHS = [['thin', 'Dünn'], ['medium', 'Mittel'], ['thick', 'Dick']];
const GLOW = [['off', 'Aus'], ['on', 'An']];
const STANDARD = { border: 'solid', width: 'thin', glow: false };
/** Damit beginnt die Auswahl einer eigenen Farbe: ungefähr die Standardfarben aus shell.css. */
const FIRST_COLOR = { edge: '#454c53', face: '#171a1d', charge: '#ff8f1f' };

/**
 * style: bisheriges Aussehen. preview(style) zeichnet das Beispiel (ein Knoten oder mehrere).
 * charges() sagt, ob der Knopf eine Haltezeit hat: Nur dann ist „Farbe beim Aufladen“ zu sehen, der Wert bleibt sonst erhalten.
 * Ohne charges gilt das Aussehen einem Ordner. hint: fester Hinweis unter der Vorschau, extra: Zeile vor „Aussehen zurücksetzen“.
 */
export function styleForm({ style, preview, charges, hint, extra }) {
  const state = { ...STANDARD, ...style };
  const syncs = []; // zeigen den Stand in den Feldern

  const value = () => (charges ? parseStyle : parseFolderStyle)(state);

  function choices(cls, items, read, write) {
    const btns = pressGroup(cls, items, read(), (v) => {
      write(v);
      refresh();
    });
    syncs.push(() => btns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === read()))));
    return btns;
  }

  const segment = (label, items, read, write) => el('div', { class: `seg look-seg-${items.length}`, role: 'group', 'aria-label': label },
    choices('seg-btn', items.map(([v, text]) => [v, text, text]), read, write));

  function colorField(name, label) {
    const read = () => state[name] ?? '';
    const own = el('input', { type: 'color', oninput: pickOwn, onchange: pickOwn });
    const chosen = el('span', { class: 'sr-only' }, 'gewählt');
    const ownLabel = el('label', { class: 'look-own' }, own, el('span', {}, 'Eigene Farbe ', chosen));
    function pickOwn() {
      state[name] = own.value;
      refresh();
    }
    syncs.push(() => {
      const on = read() !== '' && PALETTE.every(({ hex }) => hex !== read());
      own.value = read() || FIRST_COLOR[name];
      ownLabel.classList.toggle('on', on);
      chosen.hidden = !on;
    });
    const items = [['', 'Standard', 'Standard'], ...PALETTE.map((c) => [c.hex, el('span', { style: { background: c.hex } }), c.name])];
    return field(label, null, el('div', { class: 'look-colors', role: 'group', 'aria-label': label },
      choices('icon-pick', items, read, (v) => (state[name] = v || undefined)), ownLabel));
  }

  const summaryState = el('small');
  const view = el('div', { class: 'look-view', inert: true, 'aria-hidden': 'true' });
  const glowHint = el('p', { class: 'look-hint', role: 'status' });
  const chargeField = charges && colorField('charge', 'Farbe beim Aufladen');
  const summary = el('summary', {}, 'Aussehen', summaryState);
  const details = el('details', { class: 'look-form' }, summary, el('div', { class: 'look-body' },
    view,
    hint ? el('p', { class: 'look-hint' }, hint) : null,
    field('Rand', null, segment('Rand', BORDERS, () => state.border, (v) => (state.border = v))),
    field('Stärke', null, segment('Stärke', WIDTHS, () => state.width, (v) => (state.width = v))),
    colorField('edge', 'Randfarbe'),
    field('Leuchten', null, segment('Leuchten', GLOW, () => (state.glow ? 'on' : 'off'), (v) => (state.glow = v === 'on')), glowHint),
    colorField('face', 'Hintergrund'),
    chargeField,
    extra,
    button('Aussehen zurücksetzen', { iconName: 'reset', onclick: reset }),
  ));
  // Der Abschnitt steht ganz unten: beim Aufklappen ins Bild holen
  summary.addEventListener('click', () => details.open || requestAnimationFrame(() => details.scrollIntoView({ block: 'start' })));

  function reset() {
    for (const name of Object.keys(state)) delete state[name];
    Object.assign(state, STANDARD);
    refresh();
  }

  /** Trifft etwas davon zu, das man im Abschnitt auch sieht? */
  function customized() {
    const { charge, ...look } = value() ?? {};
    return Object.keys(look).length > 0 || Boolean(charge && charges());
  }

  function refresh() {
    for (const sync of syncs) sync();
    if (chargeField) chargeField.hidden = !charges();
    glowHint.textContent = state.glow && !state.edge ? 'Mit einer eigenen Randfarbe ist das Leuchten besser zu sehen.' : '';
    summaryState.textContent = customized() ? 'angepasst' : 'Standard';
    view.replaceChildren(...[preview(value())].flat());
  }

  refresh();
  details.open = customized();
  return { el: details, value, refresh };
}
