// Abschnitt „Gestaltung (experimentell)“ im Button-Dialog (controls.buttonStyle): Vorschau mit Zuständen, vier
// Farbzeilen (Standard, Palette, eigene Farbe), Rand (Stärke, Stil, Leuchten), Hinweise zur Lesbarkeit und
// „Gestaltung zurücksetzen“. Nur Anzeige und Eingabe: Die Vorschau ist ein inertes div (kein Knopf), sie löst nie
// einen Tastendruck aus. Prüfung und Normalform aus buttonStyle.js (gleich wie der Server).
import { el, icon } from '/ui.js';
import { CELL } from './canvasLayout.js';
import { BORDER_LINES, COLOR_NAMES, PALETTE, STYLE_COLORS, checkStyle, colorError, customColorText, effectiveColors, isHexColor, styleWarnings } from './buttonStyle.js';
import { fillKey, sizeKeyShape } from './keyFace.js';
import { clipPathOf, labelBox } from './shapeGeometry.js';

/** Breite und Höhe der Vorschau höchstens (px); kleiner wird nie vergrößert. */
const PREVIEW_W = 240;
const PREVIEW_H = 180;
const WIDTH_OPTS = [
  ['default', 'Standard'],
  ['none', 'Kein'],
  ['thin', 'Dünn 1 px'],
  ['medium', 'Mittel 2 px'],
  ['thick', 'Dick 4 px'],
];
const LINE_NAMES = { solid: 'Durchgezogen', dashed: 'Gestrichelt', dotted: 'Gepunktet' };
const STATES = [
  ['normal', 'Normal'],
  ['pressed', 'Gedrückt'],
  ['focus', 'Fokus'],
  ['na', 'Nicht verfügbar'],
];

let seq = 0;

/** Zustand des Editors aus einer Gestaltung (Normalform oder null). */
function stateOf(style) {
  const s = style ?? {};
  const st = {};
  for (const k of STYLE_COLORS) st[k] = s[k] ?? null;
  st.width = s.border?.width ?? 'default';
  st.line = s.border?.line ?? 'solid';
  st.glow = !!s.border?.glow;
  return st;
}

/**
 * Editor anlegen. style: gespeicherte Gestaltung (oder null); sample: Beispiel für die Vorschau ({ label, iconName,
 * keyText, isAction, holdText, kind (eckig|schraeg|rund|abgerundet|custom), shape (eigene Form oder null), w, h in
 * Zellen }); open: Abschnitt anfangs aufgeklappt. Gibt { node, get(), setSample(sample) } zurück. get(): { style }
 * (Normalform oder null) oder { error, input } (eigene Farbe ungültig).
 */
export function styleEditor({ style = null, sample, open = false }) {
  const id = `cv-st${++seq}`;
  const st = stateOf(style);
  /** Eigene Farbe je Zeile: Text im Feld (auch ungültig) */
  const customText = {};
  const rows = {};

  // ---- Vorschau ----
  const key = el('div', { class: 'key' });
  const item = el('div', { class: 'cv-item cv-button' }, key);
  const stage = el('div', { class: 'cv cv-st-stage', inert: true, 'aria-hidden': 'true' }, item);
  const pvBox = el('div', { class: 'cv-st-pvbox' }, stage);
  let pvState = 'normal';
  const stateRow = el('div', { class: 'cv-pick cv-st-states', role: 'radiogroup', 'aria-label': 'Zustand in der Vorschau' },
    STATES.map(([v, label]) => el('label', { class: 'cv-pick-opt cv-st-txt' },
      el('input', { type: 'radio', name: `${id}-pv`, value: v, checked: v === pvState }), el('span', {}, label))));
  stateRow.addEventListener('change', (e) => {
    pvState = e.target.value;
    renderPreview();
  });
  const warn = el('div', { class: 'cv-st-warn', role: 'status', 'aria-live': 'polite' });

  function current() {
    const raw = {};
    for (const k of STYLE_COLORS) if (st[k]) raw[k] = st[k];
    if (st.width !== 'default') raw.border = st.width === 'none' ? { width: 'none' } : { width: st.width, line: st.line, glow: st.glow };
    return checkStyle(raw).style ?? null;
  }

  function renderPreview() {
    const s = current();
    const W = sample.w * CELL;
    const H = sample.h * CELL;
    const scale = Math.min(1, PREVIEW_W / W, PREVIEW_H / H);
    pvBox.style.width = `${Math.round(W * scale)}px`;
    pvBox.style.height = `${Math.round(H * scale)}px`;
    stage.style.width = `${W}px`;
    stage.style.height = `${H}px`;
    stage.style.transform = scale < 1 ? `scale(${scale})` : '';
    for (const [k, v] of Object.entries({ x: 0, y: 0, w: sample.w, h: sample.h })) item.style.setProperty(`--${k}`, v);
    const custom = sample.kind === 'custom' && sample.shape;
    item.classList.toggle('is-custom', !!custom);
    if (custom) {
      item.style.setProperty('--shape-clip', clipPathOf(sample.shape));
      const lb = labelBox(sample.shape, sample.w, sample.h);
      for (const k of ['x', 'y', 'w', 'h']) item.style.setProperty(`--lb-${k}`, lb[k]);
    } else for (const k of ['--shape-clip', '--lb-x', '--lb-y', '--lb-w', '--lb-h']) item.style.removeProperty(k);
    key.replaceChildren();
    key.className = 'key';
    delete key.dataset.layout;
    key.removeAttribute('aria-disabled');
    for (const k of ['--sw', '--sh']) key.style.removeProperty(k);
    key.dataset.shape = custom ? 'custom' : sample.kind === 'custom' ? 'eckig' : sample.kind;
    const na = pvState === 'na';
    // Die Vorschau zeigt immer den SVG-Umriss (auch „Standard“), damit Fokus und Zustände hier wie auf der Fläche wirken
    const { metaEl } = fillKey(key, {
      shape: custom ? sample.shape : null,
      label: sample.label || 'Beschriftung',
      iconName: sample.iconName,
      keyText: sample.keyText || 'taste',
      isAction: sample.isAction,
      holdText: sample.holdText,
      style: s ?? {},
    });
    if (na) {
      key.setAttribute('aria-disabled', 'true');
      metaEl.textContent = 'nicht verfügbar';
      metaEl.classList.add('na');
    }
    key.classList.toggle('flash', pvState === 'pressed');
    key.classList.toggle('pv-focus', pvState === 'focus');
    sizeKeyShape(key, W, H);
    const list = styleWarnings(s);
    warn.replaceChildren(...list.map((t) => el('p', {}, icon('info', 's'), el('span', {}, t))));
    warn.hidden = !list.length;
  }

  // ---- Farbzeilen ----
  function colorRow(k) {
    const name = `${id}-${k}`;
    const labelId = `${name}-l`;
    const isPal = (v) => PALETTE.some((p) => p.hex === v);
    const checkedValue = () => (st[k] === null ? '' : isPal(st[k]) ? st[k] : 'custom');
    const std = el('label', { class: 'cv-pick-opt cv-st-txt cv-st-std', title: 'Standard' },
      el('input', { type: 'radio', name, value: '', 'aria-label': `${COLOR_NAMES[k]}: Standard` }), el('span', {}, 'Standard'));
    const swatches = PALETTE.map((p) => el('label', { class: 'cv-pick-opt cv-st-sw', title: p.name },
      el('input', { type: 'radio', name, value: p.hex, 'aria-label': `${COLOR_NAMES[k]}: ${p.name}` }),
      el('span', { class: 'cv-st-chip', style: { background: p.hex } })));
    const startHex = st[k] && !isPal(st[k]) ? st[k] : '';
    customText[k] = startHex;
    const colorIn = el('input', { type: 'color', class: 'cv-st-color', value: startHex || effectiveColors(null)[k] || '#4fb3ff', 'aria-label': `${COLOR_NAMES[k]}: eigene Farbe wählen` });
    const hexIn = el('input', { type: 'text', class: 'input cv-st-hex', value: startHex, maxlength: 7, placeholder: '#rrggbb', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': `${COLOR_NAMES[k]}: eigene Farbe als #rrggbb` });
    const customRadio = el('input', { type: 'radio', name, value: 'custom', 'aria-label': `${COLOR_NAMES[k]}: eigene Farbe` });
    const custom = el('div', { class: 'cv-st-custom' },
      el('label', { class: 'cv-pick-opt cv-st-txt' }, customRadio, el('span', {}, 'Eigene')), colorIn, hexIn);
    const msg = el('p', { class: 'cv-st-msg', id: `${name}-msg`, hidden: true });
    hexIn.setAttribute('aria-describedby', msg.id);
    const group = el('div', { class: 'cv-pick cv-st-swatches', role: 'radiogroup', 'aria-labelledby': labelId }, std, swatches, custom);
    const row = el('fieldset', { class: 'cv-st-row' }, el('legend', { class: 'field-label', id: labelId }, COLOR_NAMES[k]), group, msg);
    const setMsg = (text) => {
      msg.textContent = text;
      msg.hidden = !text;
      hexIn.toggleAttribute('aria-invalid', !!text);
    };
    const useCustom = () => {
      customRadio.checked = true;
      const v = hexIn.value.trim();
      customText[k] = v;
      if (isHexColor(v)) {
        st[k] = v.toLowerCase();
        setMsg('');
      } else {
        st[k] = null;
        setMsg(v ? colorError(k) : '');
      }
      renderPreview();
    };
    group.addEventListener('change', (e) => {
      if (e.target.name !== name) return;
      if (e.target.value === 'custom') {
        hexIn.value = customColorText(hexIn.value, colorIn.value);
        return useCustom();
      }
      st[k] = e.target.value || null;
      setMsg('');
      renderPreview();
    });
    colorIn.addEventListener('input', () => {
      hexIn.value = colorIn.value.toLowerCase();
      useCustom();
    });
    hexIn.addEventListener('input', () => {
      if (isHexColor(hexIn.value.trim())) colorIn.value = hexIn.value.trim().toLowerCase();
      useCustom();
    });
    rows[k] = {
      node: row,
      hexIn,
      sync() {
        const v = checkedValue();
        for (const r of group.querySelectorAll(`input[name="${name}"]`)) r.checked = r.value === v;
        if (v === 'custom') {
          hexIn.value = st[k];
          colorIn.value = st[k];
        }
        setMsg('');
      },
      /** Ungültige eigene Farbe (gewählt, aber kein #rrggbb)? */
      invalid: () => customRadio.checked && !isHexColor(hexIn.value.trim()),
    };
    return row;
  }

  // ---- Rand ----
  const seg = (nameSuffix, opts, labelText) => {
    const name = `${id}-${nameSuffix}`;
    return el('div', { class: 'cv-st-row' },
      el('span', { class: 'field-label', id: `${name}-l` }, labelText),
      el('div', { class: 'cv-pick cv-st-seg', role: 'radiogroup', 'aria-labelledby': `${name}-l` },
        opts.map(([v, label]) => el('label', { class: 'cv-pick-opt cv-st-txt' }, el('input', { type: 'radio', name, value: v }), el('span', {}, label)))));
  };
  const widthRow = seg('width', WIDTH_OPTS, 'Randstärke');
  const lineRow = seg('line', BORDER_LINES.map((l) => [l, LINE_NAMES[l]]), 'Randstil');
  const glowIn = el('input', { type: 'checkbox', id: `${id}-glow` });
  const glowRow = el('label', { class: 'cv-st-check', for: `${id}-glow` }, glowIn, el('span', {}, 'Leuchten'), el('small', {}, 'in Randfarbe, nach innen'));
  widthRow.addEventListener('change', (e) => {
    st.width = e.target.value;
    syncBorder();
    renderPreview();
  });
  lineRow.addEventListener('change', (e) => {
    st.line = e.target.value;
    renderPreview();
  });
  glowIn.addEventListener('change', () => {
    st.glow = glowIn.checked;
    renderPreview();
  });
  function syncBorder() {
    for (const r of widthRow.querySelectorAll('input')) r.checked = r.value === st.width;
    const lineOff = st.width === 'default' || st.width === 'none';
    for (const r of lineRow.querySelectorAll('input')) {
      r.checked = r.value === st.line;
      r.disabled = lineOff;
    }
    glowIn.checked = st.glow;
    glowIn.disabled = st.width === 'none' || st.width === 'default';
    glowRow.classList.toggle('is-off', glowIn.disabled);
  }

  const reset = el('button', { type: 'button', class: 'btn btn-ghost cv-st-reset', onclick: () => {
    Object.assign(st, stateOf(null));
    for (const k of STYLE_COLORS) {
      customText[k] = '';
      rows[k].hexIn.value = '';
      rows[k].sync();
    }
    syncBorder();
    renderPreview();
  } }, icon('undo', 's'), el('span', { class: 'lbl' }, 'Gestaltung zurücksetzen'));

  const colorRows = STYLE_COLORS.map(colorRow);
  const node = el('details', { class: 'cv-st', open: open || undefined },
    el('summary', { class: 'cv-st-sum' }, el('span', {}, 'Gestaltung'), el('small', {}, 'experimentell · Farben und Rand')),
    el('div', { class: 'cv-st-body' },
      el('div', { class: 'cv-st-pv' }, pvBox, stateRow, warn),
      el('div', { class: 'cv-st-colors' }, colorRows),
      el('div', { class: 'cv-st-border' }, widthRow, lineRow, glowRow),
      el('div', { class: 'cv-st-actions' }, reset)));
  for (const k of STYLE_COLORS) rows[k].sync();
  syncBorder();
  renderPreview();

  return {
    node,
    get() {
      for (const k of STYLE_COLORS) {
        if (rows[k].invalid()) {
          node.open = true;
          return { error: colorError(k), input: rows[k].hexIn };
        }
      }
      return { style: current() };
    },
    /** Neues Beispiel (Beschriftung, Symbol, Form, Größe geändert). */
    setSample(next) {
      sample = next;
      renderPreview();
    },
  };
}
