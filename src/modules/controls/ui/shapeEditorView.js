// Formen-Editor (experimentell, controls.shapeEditor): Dialog zum Zeichnen einer eigenen Button-Form und
// Vorschaubilder der Formen. Rechnen und Prüfen: shapeEditor.js und shapeGeometry.js (wie der Server).
//
// Sicherheit: Der Editor ist ein modaler <dialog>; solange er offen ist, sendet die Controls-Seite nichts
// (pressButton prüft offene Dialoge). Jede Taste im Editor bleibt im Editor (stopPropagation), Esc fragt bei
// ungespeicherten Änderungen nach. Gespeichert wird nur über die REST-API.
import { el, icon } from '/ui.js';
import {
  BULGE_STEP, FRAME_MAX, FRAME_MIN, PART_KEYS, PART_NAMES, POINTS_MAX, POINTS_MIN, SHAPE_NAME_MAX, clipPathOf, labelBox, svgPathOf,
} from './shapeGeometry.js';
import { CELL, cleanText } from './canvasLayout.js';
import { fillKey } from './keyFace.js';
import {
  NEW_FRAME, TEMPLATES, applyTemplate, bulgeAt, bulgeLimit, createHistory, deletePoint, edgeHandle, editorKey, evaluate, fitFrame, growPart,
  historyPush, historyRedo, historyUndo, insertPoint, maskOutline, minFrame, modeOf, movePart, movePoint, nudgePart, nudgePoint, partsClampedBy,
  resizePart, sameState, setBulge, setFrame, setKeyVisible, setLabel, setMode, setPartProp, snapPart, stateFromShape, templateState, toPayload,
  toggleArc,
} from './shapeEditor.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const SHAPES_API = '/api/controls/shapes';
/** Rand um den Rahmen (Zellen), damit Griffe am Rand ganz sichtbar sind. */
const PAD = 0.75;
/** Größte Darstellung einer Zelle im Editor (px); kleine Rahmen werden nicht riesig. */
const CELL_MAX = 56;
/** So weit (px) muss ein Kantengriff gezogen werden, bevor ein Punkt entsteht (sonst ist es ein Antippen). */
const DRAG_SLOP = 6;
/** Zwei Klicks bzw. Antippen auf denselben Kantengriff innerhalb dieser Zeit: Linie <-> Bogen. */
const DOUBLE_TAP_MS = 450;
/** Zellgröße der Vorschau, wenn sie hineinpasst (wie auf der Fläche: 12 px). */
const PREVIEW_CELL = CELL;

const svg = (tag, attrs = {}) => {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) e.setAttribute(k, String(v));
  return e;
};
const de = (v) => String(v).replace('.', ',');

/** Vorschaubild einer Form (SVG, Seitenverhältnis der Form, in die Box eingepasst). */
export function shapeThumb(shape, cls = 'se-thumb') {
  const s = svg('svg', { class: cls, viewBox: `-0.5 -0.5 ${shape.w + 1} ${shape.h + 1}`, 'aria-hidden': 'true' });
  s.append(svg('path', { d: svgPathOf(shape), class: 'se-thumb-fill' }));
  return s;
}

/** Beispiel der Vorschau ohne Angaben. */
const SAMPLE = { label: 'Landeerlaubnis', iconName: 'tower', keyText: 'lalt+n', isAction: false, holdText: '' };

/**
 * Vorschau eines Buttons mit dieser Form (nur Anzeige, kein Knopf: sendet nie). Inhalt über fillKey (keyFace.js),
 * dieselbe Darstellung wie auf der Fläche, auch bei freier Platzierung. sample: Beschriftung, Symbol, Taste, Halten und
 * Größe (w × h Zellen) eines Buttons, der die Form benutzt; ohne Größe der Rahmen der Form.
 */
function previewKey(sample) {
  const key = el('div', { class: 'key', 'data-shape': 'custom' });
  const item = el('div', { class: 'cv-item cv-button is-custom' }, key);
  const box = el('div', { class: 'cv se-pv', 'aria-hidden': 'true' }, item);
  let lastKey = '';
  return {
    box,
    /** Größe der Vorschau in Zellen der Fläche (12 px) für diese Form; ohne Beispiel der Rahmen (1 Formzelle = 2 Zellen). */
    size: (shape) => (sample.w > 0 && sample.h > 0 ? { w: sample.w, h: sample.h } : { w: 2 * shape.w, h: 2 * shape.h }),
    /** shape: normalisierte Form (mit label bzw. parts) oder null (ungültig). maxW/maxH: verfügbarer Platz in px. */
    update(shape, maxW, maxH) {
      box.hidden = !shape;
      if (!shape) return;
      const { w: W, h: H } = this.size(shape);
      const cell = Math.max(3, Math.min(PREVIEW_CELL, Math.floor(maxW / W), Math.floor(maxH / H)));
      box.style.setProperty('--cell', `${cell}px`);
      box.style.width = `${W * cell}px`;
      box.style.height = `${H * cell}px`;
      for (const [k, v] of Object.entries({ x: 0, y: 0, w: W, h: H })) item.style.setProperty(`--${k}`, v);
      const lb = labelBox(shape, W, H);
      for (const k of ['x', 'y', 'w', 'h']) item.style.setProperty(`--lb-${k}`, lb[k]);
      item.style.setProperty('--shape-clip', clipPathOf(shape));
      // Inhalt nur bei geänderter Form neu aufbauen (nicht bei jeder Zeigerbewegung ohne Wirkung)
      const k = JSON.stringify(shape);
      if (k === lastKey) return;
      lastKey = k;
      key.replaceChildren();
      delete key.dataset.layout;
      key.style.removeProperty('--sw');
      key.style.removeProperty('--sh');
      fillKey(key, { shape, label: sample.label, iconName: sample.iconName, keyText: sample.keyText, isAction: sample.isAction, holdText: sample.holdText });
    },
  };
}

/**
 * Editor öffnen. host: Element, an das der Dialog gehängt wird; api: Modul-API (post/put); shape: vorhandene Form
 * (Bearbeiten) oder null (neu); usedBy: Buttons, die sie benutzen (Hinweis); sample: Beispiel für die Vorschau
 * ({ label, iconName, keyText, isAction, holdText, w, h }, fehlende Werte aus SAMPLE: „Landeerlaubnis“, tower, lalt+n).
 * Gibt { done, close() } zurück: done liefert die gespeicherte Form oder null (abgebrochen/geschlossen).
 */
export function openShapeEditor({ host, api, shape = null, usedBy = [], sample = null }) {
  const ex = { ...SAMPLE };
  for (const [k, v] of Object.entries(sample ?? {})) if (v !== undefined && v !== null && v !== '') ex[k] = v;
  if (!String(ex.label).trim()) ex.label = SAMPLE.label;
  if (!String(ex.keyText ?? '').trim()) ex.keyText = SAMPLE.keyText;
  const isNew = !shape;
  const start = shape ? stateFromShape(shape) : templateState('rechteck', NEW_FRAME.w, NEW_FRAME.h);
  const startName = shape?.name ?? '';
  let hist = createHistory(start);
  let live = null; // Stand während eines Ziehens (noch nicht im Verlauf)
  let sel = null; // { type: 'pt' | 'edge', index } oder { type: 'part', part: 'icon' | 'text' | 'key' }
  let keyPrev = null; // zuletzt ausgeblendete Lage der Taste (Wiedereinblenden in dieser Sitzung)
  let drag = null;
  let busy = false;
  let finished = false;
  let confirmKind = null; // 'discard' | 'relocate'
  let scale = 24;
  let lastGrid = '';
  let lastStatus = null;
  let saveError = ''; // Antwort des Servers beim letzten Speichern (bis zur nächsten Änderung sichtbar)
  let notice = ''; // kurzer Hinweis (flash), bleibt ein paar Sekunden stehen, auch wenn neu gezeichnet wird
  const cur = () => live ?? hist.present;

  // ---- Aufbau ----
  const title = el('h2', { id: 'se-title' }, isNew ? 'Neue Form' : 'Form bearbeiten');
  const closeX = el('button', { type: 'button', class: 'btn btn-ghost btn-icon', 'aria-label': 'Abbrechen', title: 'Abbrechen (Esc)', onclick: () => requestCancel() }, icon('x', 's'));
  const tbtn = (label, iconName, onclick, extra = {}) =>
    el('button', { type: 'button', class: 'btn se-tool', 'aria-label': label, title: label, onclick, ...extra }, icon(iconName, 's'), el('span', { class: 'lbl' }, label));
  const undoBtn = tbtn('Rückgängig', 'undo', () => undo(), { title: 'Rückgängig (Strg+Z)' });
  const redoBtn = tbtn('Wiederholen', 'redo', () => redo(), { title: 'Wiederholen (Strg+Y)' });
  const delBtn = tbtn('Punkt löschen', 'trash', () => removeSelected(), { title: 'Gewählten Punkt löschen (Entf)' });
  const insBtn = tbtn('Punkt einfügen', 'plus', () => insertOnSelected(), { title: 'Punkt in der Mitte der gewählten Kante einfügen' });
  const lineBtn = el('button', { type: 'button', class: 'se-seg-btn', 'aria-pressed': 'false', onclick: () => setEdgeKind(false) }, 'Linie');
  const arcBtn = el('button', { type: 'button', class: 'se-seg-btn', 'aria-pressed': 'false', onclick: () => setEdgeKind(true) }, 'Bogen');
  const edgeSeg = el('span', { class: 'se-seg', role: 'group', 'aria-label': 'Gewählte Kante' }, lineBtn, arcBtn);
  const toolbar = el('div', { class: 'se-toolbar', role: 'toolbar', 'aria-label': 'Formen-Editor' }, undoBtn, redoBtn, delBtn, insBtn, edgeSeg);

  const layer = {
    grid: svg('g', { class: 'se-grid' }),
    frame: svg('rect', { class: 'se-frame' }),
    occFill: svg('path', { class: 'se-occ-fill' }),
    fill: svg('path', { class: 'se-fill' }),
    occ: svg('path', { class: 'se-occ' }),
    edge: svg('path', { class: 'se-edge' }),
    label: svg('rect', { class: 'se-label' }),
    gridQ: svg('g', { class: 'se-grid-q' }),
  };
  const stageSvg = svg('svg', { class: 'se-svg', 'aria-hidden': 'true' });
  stageSvg.append(layer.gridQ, layer.grid, layer.frame, layer.occFill, layer.fill, layer.occ, layer.label, layer.edge);
  const handles = el('div', { class: 'se-handles' });
  const stage = el('div', { class: 'se-stage', role: 'group', 'aria-label': 'Zeichenfläche', tabindex: '-1' }, stageSvg, handles);
  const help = el('p', { class: 'se-help' },
    'Eckpunkt ziehen: verschieben. Kleiner Griff auf einer Kante: ziehen fügt einen Punkt ein, beim Bogen ändert er die Wölbung; ',
    'Doppelklick oder „Linie / Bogen“ wechselt. Tastatur: Punkt wählen, Pfeiltasten verschieben, Entf löscht.');
  const helpFree = el('p', { class: 'se-help', hidden: true },
    'Kästchen ziehen: verschieben, Griff rechts unten: Größe (Raster ¼ Zelle). Tastatur: Kästchen mit Tab wählen, ',
    'Pfeiltasten verschieben, Umschalt+Pfeiltasten ändern die Größe.');
  const legend = el('p', { class: 'se-legend' }, el('span', { class: 'se-key-occ' }), 'Rot umrandet: belegte Zellen bei dieser Größe (dort darf nichts anderes liegen)');
  const stageCol = el('div', { class: 'se-stage-col' }, toolbar, stage, legend, helpFree, help);

  const nameIn = el('input', { class: 'input', id: 'se-name', type: 'text', value: startName, maxlength: SHAPE_NAME_MAX * 2, autocomplete: 'off', spellcheck: 'false', placeholder: 'z. B. Haus' });
  const numIn = (id, label) => el('input', { class: 'input se-num', id, type: 'number', inputmode: 'numeric', min: FRAME_MIN, max: FRAME_MAX, step: 1, 'aria-label': label });
  const wIn = numIn('se-w', 'Breite in Zellen');
  const hIn = numIn('se-h', 'Höhe in Zellen');
  const fitBtn = el('button', { type: 'button', class: 'btn se-small', onclick: () => commitFrame(fitFrame(cur())), title: 'Rahmen eng um die Form legen' }, icon('width', 's'), el('span', { class: 'lbl' }, 'Einpassen'));
  /** Rahmen aus den Eingabefeldern; was nicht übernommen wird, sagt ein Hinweis (statt still zurückzuspringen). */
  const onFrame = () => {
    const s = cur();
    const w = Number(wIn.value);
    const h = Number(hIn.value);
    const range = `${FRAME_MIN} bis ${FRAME_MAX} Zellen, ganze Zahl`;
    if (!wIn.value.trim() || !hIn.value.trim() || !Number.isInteger(w) || !Number.isInteger(h)) {
      flash(`Rahmen nicht übernommen: ${range}.`);
    } else {
      const next = setFrame(s, w, h);
      if (next.w !== w || next.h !== h) {
        const m = minFrame(s);
        flash(w > FRAME_MAX || h > FRAME_MAX || w < FRAME_MIN || h < FRAME_MIN
          ? `Rahmen: ${range}. Übernommen: ${next.w} × ${next.h}.`
          : `Rahmen mindestens ${m.w} × ${m.h} Zellen, so viel braucht die Form. Kleiner: erst Punkte verschieben oder „Einpassen“.`);
      }
      commitFrame(next);
    }
    wIn.value = String(cur().w);
    hIn.value = String(cur().h);
    render();
  };
  wIn.addEventListener('change', onFrame);
  hIn.addEventListener('change', onFrame);
  const frameInfo = el('small', { class: 'se-frame-info' });
  const templates = el('div', { class: 'se-templates' }, TEMPLATES.map((t) =>
    el('button', { type: 'button', class: 'btn se-small', onclick: () => commit(applyTemplate(cur(), t.id)) }, el('span', { class: 'lbl' }, t.label))));
  /** Segment aus Knöpfen mit aria-pressed. items: [[Wert, Beschriftung], ...]; onPick(Wert). */
  const seg = (aria, items, onPick, cls = '') => {
    const btns = items.map(([v, label]) => {
      const b = el('button', { type: 'button', class: 'se-seg-btn', 'aria-pressed': 'false', onclick: () => onPick(v) }, label);
      b.dataset.value = String(v);
      return b;
    });
    const node = el('span', { class: `se-seg se-seg-wrap ${cls}`.trim(), role: 'group', 'aria-label': aria }, btns);
    return { node, btns, set: (value) => btns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === String(value)))) };
  };
  const modeSeg = seg('Beschriftung', [['auto', 'Automatisch'], ['own', 'Eigenes'], ['free', 'Frei']], (m) => changeMode(m));
  // Freie Platzierung: Kästchen wählen, Eigenschaften, Taste ein/aus (jede Änderung ein Schritt im Verlauf)
  const partSeg = seg('Kästchen', PART_KEYS.map((k) => [k, PART_NAMES[k]]), (k) => {
    if (cur().parts?.[k]) select({ type: 'part', part: k });
  });
  const SIZES = [['auto', 'Auto'], ['s', 'S'], ['m', 'M'], ['l', 'L']];
  const iconSizeSeg = seg('Symbolgröße', SIZES, (v) => commit(setPartProp(cur(), 'icon', 'size', v)));
  const textSizeSeg = seg('Textgröße', SIZES, (v) => commit(setPartProp(cur(), 'text', 'size', v)));
  const alignSeg = seg('Textausrichtung', [['left', 'Links'], ['center', 'Mitte'], ['right', 'Rechts']], (v) => commit(setPartProp(cur(), 'text', 'align', v)));
  const linesSeg = seg('Zeilen', [[1, '1'], [2, '2']], (v) => commit(setPartProp(cur(), 'text', 'lines', v)));
  const keyChk = el('input', { type: 'checkbox', id: 'se-keyvis', class: 'se-check-in' });
  keyChk.addEventListener('change', () => {
    const s = cur();
    if (!s.parts) return;
    if (!keyChk.checked && s.parts.key) keyPrev = { ...s.parts.key };
    if (!keyChk.checked && sel?.type === 'part' && sel.part === 'key') sel = null;
    commit(setKeyVisible(s, keyChk.checked, keyPrev));
  });
  const sub = (label, ...body) => el('div', { class: 'se-sub' }, el('span', { class: 'se-sub-label' }, label), ...body);
  const freeGroup = el('div', { class: 'se-free', role: 'group', 'aria-labelledby': 'se-free-t', hidden: true },
    el('span', { class: 'field-label', id: 'se-free-t' }, 'Freie Platzierung', el('small', {}, 'Raster ¼ Zelle')),
    sub('Kästchen', partSeg.node),
    sub('Symbolgröße', iconSizeSeg.node),
    sub('Textgröße', textSizeSeg.node),
    sub('Textausrichtung', alignSeg.node),
    sub('Zeilen', linesSeg.node),
    el('label', { class: 'se-check', for: 'se-keyvis' }, keyChk, el('span', {}, 'Taste anzeigen')));
  const field = (labelEl, ...body) => el('div', { class: 'field' }, labelEl, ...body);
  const preview = previewKey(ex);
  const previewCap = el('small', { class: 'se-pv-cap' });
  const status = el('p', { class: 'se-status', role: 'status', 'aria-live': 'polite' });
  const side = el('div', { class: 'se-side' },
    field(el('label', { class: 'field-label', for: 'se-name' }, 'Name', el('small', {}, `höchstens ${SHAPE_NAME_MAX} Zeichen`)), nameIn),
    field(el('span', { class: 'field-label' }, 'Rahmen', el('small', {}, `${FRAME_MIN} bis ${FRAME_MAX} Zellen`)),
      el('div', { class: 'se-frame-row' }, wIn, el('span', { 'aria-hidden': 'true' }, '×'), hIn, fitBtn), frameInfo),
    field(el('span', { class: 'field-label' }, 'Vorlage', el('small', {}, 'ersetzt den Entwurf, Rückgängig holt ihn zurück')), templates),
    el('div', { class: 'field se-mode' }, el('span', { class: 'field-label' }, 'Beschriftung', el('small', {}, 'wo Symbol, Taste und Text stehen')), modeSeg.node, freeGroup),
  );
  const previewWrap = el('div', { class: 'se-preview' }, preview.box);
  const pvField = el('div', { class: 'field se-pv-field' }, el('span', { class: 'field-label' }, 'Vorschau', previewCap), previewWrap);
  const usedNote = usedBy.length
    ? el('p', { class: 'se-used' }, `Benutzt von ${usedBy.length === 1 ? 'einem Button' : `${usedBy.length} Buttons`}: ${usedBy.slice(0, 6).map((u) => `„${u.label}“ (${String(u.profile).toUpperCase()})`).join(', ')}${usedBy.length > 6 ? ' …' : ''}. Änderungen gelten für alle.`)
    : null;

  const saveBtn = el('button', { type: 'button', class: 'btn btn-primary', onclick: () => void save('') }, icon('save', 's'), el('span', { class: 'lbl' }, 'Speichern'));
  const cancelBtn = el('button', { type: 'button', class: 'btn btn-ghost', onclick: () => requestCancel() }, el('span', { class: 'lbl' }, 'Abbrechen'));
  const confirmText = el('p', { class: 'se-confirm-text' });
  const confirmBack = el('button', { type: 'button', class: 'btn btn-ghost', onclick: () => hideConfirm() }, el('span', { class: 'lbl' }, 'Zurück'));
  const confirmOk = el('button', { type: 'button', class: 'btn btn-danger', onclick: () => onConfirm() }, el('span', { class: 'lbl' }, ''));
  const confirmBar = el('div', { class: 'se-confirm', role: 'alertdialog', 'aria-labelledby': 'se-confirm-t', hidden: true }, confirmText, el('div', { class: 'se-confirm-actions' }, confirmBack, confirmOk));
  confirmText.id = 'se-confirm-t';
  const actions = el('div', { class: 'se-actions' }, cancelBtn, saveBtn);
  const dlg = el('dialog', { class: 'cv-dialog se-dialog', 'aria-labelledby': 'se-title' },
    el('div', { class: 'se' },
      el('div', { class: 'se-head' }, title, closeX),
      usedNote,
      el('div', { class: 'se-body' }, stageCol, side),
      el('div', { class: 'se-foot' }, confirmBar, actions)));

  // ---- Zeichnen ----
  function layout() {
    const s = cur();
    const phone = window.innerWidth <= 620;
    placeInfo();
    const availW = Math.max(160, stageCol.clientWidth || window.innerWidth - 32);
    // Höhe 60 % des Fensters (Handy 46 %), höchstens 720 px: Zellen groß genug, dass auch die Kantengriffe
    // kurzer Kanten (1 Zelle) neben den Eckpunkten erreichbar bleiben
    const availH = Math.max(200, Math.min(window.innerHeight * (phone ? 0.46 : 0.6), 720));
    scale = Math.max(8, Math.min(CELL_MAX, availW / (s.w + 2 * PAD), availH / (s.h + 2 * PAD)));
    stage.style.width = `${(s.w + 2 * PAD) * scale}px`;
    stage.style.height = `${(s.h + 2 * PAD) * scale}px`;
    stage.style.setProperty('--se-cell', `${scale}px`);
  }
  const px = (v) => (v + PAD) * scale;
  /**
   * Prüfung und Vorschau dort, wo sie ohne Scrollen sichtbar sind, ohne Hilfe und Zeichenfläche zu verdrängen:
   * breit (zwei Spalten) oben in der Seitenleiste unter dem Namen, schmal (eine Spalte, shell.css bis 900 px) unter
   * der Hilfe unter der Zeichenfläche. Umgehängt wird nur beim Wechsel (darin liegt nichts Fokussierbares).
   */
  const narrowMq = window.matchMedia('(max-width: 900px)');
  function placeInfo() {
    const host = narrowMq.matches ? stageCol : side;
    if (status.parentNode === host) return;
    if (host === stageCol) stageCol.append(status, pvField);
    else side.insertBefore(pvField, side.children[1] ?? null).after(status);
  }

  function drawGrid(s) {
    const key = `${s.w}x${s.h}`;
    if (key === lastGrid) return;
    lastGrid = key;
    stageSvg.setAttribute('viewBox', `${-PAD} ${-PAD} ${s.w + 2 * PAD} ${s.h + 2 * PAD}`);
    let d = '';
    for (let x = 1; x < s.w; x++) d += `M${x} 0V${s.h}`;
    for (let y = 1; y < s.h; y++) d += `M0 ${y}H${s.w}`;
    layer.grid.replaceChildren(svg('path', { d }));
    // Viertellinien (nur sichtbar, während ein Kästchen gezogen wird)
    let q = '';
    for (let x = 0.25; x < s.w; x += 0.25) if (x % 1) q += `M${x} 0V${s.h}`;
    for (let y = 0.25; y < s.h; y += 0.25) if (y % 1) q += `M0 ${y}H${s.w}`;
    layer.gridQ.replaceChildren(svg('path', { d: q }));
    layer.frame.setAttribute('width', s.w);
    layer.frame.setAttribute('height', s.h);
  }

  /** Griffe je Art in Reihenfolge der Punkte (das DOM ist nach Stapel sortiert, nicht nach Index). */
  const handleLists = { pt: [], mid: [], lbl: [], 'lbl-se': [], part: [], 'part-se': [] };
  /** Griffe angleichen (vorhandene Knöpfe bleiben, damit der Fokus nicht verloren geht). */
  function syncHandles(kind, count, make) {
    const list = handleLists[kind];
    while (list.length > count) list.pop().remove();
    while (list.length < count) {
      const b = make(list.length);
      handles.append(b);
      list.push(b);
    }
    return list;
  }

  function render() {
    const s = cur();
    layout();
    drawGrid(s);
    const ev = evaluate(s);
    const d = svgPathOf({ points: s.points });
    layer.fill.setAttribute('d', d);
    layer.edge.setAttribute('d', d);
    layer.edge.classList.toggle('is-bad', !ev.ok);
    layer.fill.classList.toggle('is-bad', !ev.ok);
    // Belegte Zellen (Maske der normalisierten Form an ihrer Stelle im Entwurf)
    if (ev.ok) {
      const t = `translate(${ev.offset.x} ${ev.offset.y})`;
      layer.occ.setAttribute('d', maskOutline(ev.mask, ev.shape.w, ev.shape.h));
      let cells = '';
      for (let y = 0; y < ev.shape.h; y++) for (let x = 0; x < ev.shape.w; x++) if (ev.mask[y * ev.shape.w + x]) cells += `M${x} ${y}h1v1h-1z`;
      layer.occFill.setAttribute('d', cells);
      layer.occ.setAttribute('transform', t);
      layer.occFill.setAttribute('transform', t);
    } else {
      layer.occ.setAttribute('d', '');
      layer.occFill.setAttribute('d', '');
    }
    const free = !!s.parts;
    const lb = free ? null : s.label ?? (ev.ok ? ev.label : null);
    layer.label.style.display = lb ? '' : 'none';
    layer.label.classList.toggle('is-own', !!s.label);
    if (lb) for (const k of ['x', 'y']) layer.label.setAttribute(k, lb[k]);
    if (lb) {
      layer.label.setAttribute('width', lb.w);
      layer.label.setAttribute('height', lb.h);
    }

    // Griffe: Eckpunkte, Kantenmitten, eigenes Beschriftungsfeld (verschieben, Größe)
    if (sel && sel.index >= s.points.length) sel = null;
    const n = s.points.length;
    const mids = syncHandles('mid', n, () => el('button', { type: 'button', class: 'se-h se-mid', 'data-kind': 'mid', tabindex: '-1' }));
    mids.forEach((b, i) => {
      const p = edgeHandle(s, i);
      b.dataset.index = String(i);
      b.style.left = `${px(p.x)}px`;
      b.style.top = `${px(p.y)}px`;
      const arc = !!s.points[i].bulge;
      b.classList.toggle('is-arc', arc);
      b.classList.toggle('is-sel', sel?.type === 'edge' && sel.index === i);
      const a = s.points[i];
      const q = s.points[(i + 1) % n];
      b.style.setProperty('--angle', `${Math.atan2(q.y - a.y, q.x - a.x)}rad`);
      b.setAttribute('aria-label', `Kante ${i + 1} (${arc ? `Bogen, Wölbung ${de(s.points[i].bulge)}` : 'Linie'})`);
    });
    const pts = syncHandles('pt', n, () => el('button', { type: 'button', class: 'se-h se-pt', 'data-kind': 'pt' }));
    pts.forEach((b, i) => {
      const p = s.points[i];
      b.dataset.index = String(i);
      b.style.left = `${px(p.x)}px`;
      b.style.top = `${px(p.y)}px`;
      b.classList.toggle('is-sel', sel?.type === 'pt' && sel.index === i);
      b.setAttribute('aria-label', `Punkt ${i + 1} von ${n}: x ${p.x}, y ${p.y}`);
      b.tabIndex = sel?.type === 'pt' ? (sel.index === i ? 0 : -1) : i === 0 ? 0 : -1;
    });
    const own = s.label;
    const lh = syncHandles('lbl', own ? 1 : 0, () => el('button', { type: 'button', class: 'se-h se-lbl', 'data-kind': 'lbl', 'aria-label': 'Beschriftungsfeld verschieben', title: 'Beschriftungsfeld verschieben' }, icon('grip', 's')));
    const lr = syncHandles('lbl-se', own ? 1 : 0, () => el('button', { type: 'button', class: 'se-h se-lbl-se', 'data-kind': 'lbl-se', 'aria-label': 'Größe des Beschriftungsfelds', title: 'Größe des Beschriftungsfelds' }));
    if (own) {
      lh[0].style.left = `${px(own.x + 0.5)}px`;
      lh[0].style.top = `${px(own.y + 0.5)}px`;
      lr[0].style.left = `${px(own.x + own.w)}px`;
      lr[0].style.top = `${px(own.y + own.h)}px`;
    }
    // Freie Platzierung: drei Kästchen (DOM-Reihenfolge fest Symbol, Text, Taste), Größengriff am gewählten
    if (sel?.type === 'part' && !s.parts?.[sel.part]) sel = null;
    const partEls = syncHandles('part', free ? PART_KEYS.length : 0, (i) => {
      const k = PART_KEYS[i];
      return el('button', { type: 'button', class: 'se-h se-part', 'data-kind': 'part', 'data-part': k }, el('span', { class: 'se-part-t', 'aria-hidden': 'true' }, PART_NAMES[k]));
    });
    const warned = new Set(ev.ok ? ev.warnParts : []);
    partEls.forEach((b, i) => {
      const k = PART_KEYS[i];
      const p = s.parts[k];
      b.hidden = !p;
      if (!p) return;
      b.style.left = `${px(p.x)}px`;
      b.style.top = `${px(p.y)}px`;
      b.style.width = `${p.w * scale}px`;
      b.style.height = `${p.h * scale}px`;
      b.classList.toggle('is-sel', sel?.type === 'part' && sel.part === k);
      b.classList.toggle('is-warn', warned.has(k));
      b.classList.toggle('is-bad', !ev.ok && ev.errorPart === k);
      b.setAttribute('aria-label', `${PART_NAMES[k]}: x ${de(p.x)}, y ${de(p.y)}, Breite ${de(p.w)}, Höhe ${de(p.h)} Zellen. Pfeiltasten verschieben, Umschalt+Pfeiltasten ändern die Größe`);
    });
    const selPart = sel?.type === 'part' ? s.parts[sel.part] : null;
    const pse = syncHandles('part-se', selPart ? 1 : 0, () => el('button', { type: 'button', class: 'se-h se-part-se', 'data-kind': 'part-se', tabindex: '-1' }));
    if (selPart) {
      // Trefferfläche rechts unten außerhalb des Kästchens (kleine Kästchen bleiben verschiebbar), nie über die Zeichenfläche hinaus
      const hit = matchMedia('(pointer: coarse)').matches ? 44 : 28;
      const cx = px(selPart.x + selPart.w);
      const cy = px(selPart.y + selPart.h);
      const left = Math.max(0, Math.min(cx, (s.w + 2 * PAD) * scale - hit));
      const top = Math.max(0, Math.min(cy, (s.h + 2 * PAD) * scale - hit));
      const h = pse[0];
      h.dataset.part = sel.part;
      h.style.left = `${left}px`;
      h.style.top = `${top}px`;
      h.style.setProperty('--dx', `${cx - left}px`);
      h.style.setProperty('--dy', `${cy - top}px`);
      h.setAttribute('aria-label', `Größe von ${PART_NAMES[sel.part]} (Umschalt+Pfeiltasten)`);
      h.title = `Größe von ${PART_NAMES[sel.part]}`;
    }
    // Stapel per z-index (shell.css): Kantengriffe unten, Beschriftungsfeld und Kästchen, Eckpunkte, das gewählte
    // Kästchen, sein Größengriff ganz oben.
    // Nie im DOM umhängen: Ein Griff unter dem Finger darf nicht aus dem DOM genommen werden (sonst verliert der
    // Browser die Geste und das nächste Antippen löst keinen Klick aus), und der Fokus bliebe nicht erhalten.

    // Werkzeuge
    undoBtn.disabled = !hist.past.length || !!drag;
    redoBtn.disabled = !hist.future.length || !!drag;
    delBtn.disabled = sel?.type !== 'pt' || n <= POINTS_MIN;
    insBtn.disabled = sel?.type !== 'edge' || n >= POINTS_MAX;
    const edgeSel = sel?.type === 'edge';
    edgeSeg.classList.toggle('is-off', !edgeSel);
    lineBtn.disabled = arcBtn.disabled = !edgeSel;
    lineBtn.setAttribute('aria-pressed', String(edgeSel && !s.points[sel.index].bulge));
    arcBtn.setAttribute('aria-pressed', String(edgeSel && !!s.points[sel.index].bulge));
    modeSeg.set(modeOf(s));
    freeGroup.hidden = !free;
    helpFree.hidden = !free;
    if (free) {
      partSeg.set(sel?.type === 'part' ? sel.part : '');
      partSeg.btns[PART_KEYS.indexOf('key')].disabled = !s.parts.key;
      iconSizeSeg.set(s.parts.icon.size);
      textSizeSeg.set(s.parts.text.size);
      alignSeg.set(s.parts.text.align);
      linesSeg.set(s.parts.text.lines);
      keyChk.checked = !!s.parts.key;
    }
    if (document.activeElement !== wIn) wIn.value = String(s.w);
    if (document.activeElement !== hIn) hIn.value = String(s.h);
    frameInfo.textContent = ev.ok
      ? `Gespeichert wird der engste Rahmen: ${ev.shape.w} × ${ev.shape.h} Zellen, ${n} Punkte`
      : `${n} Punkte (${POINTS_MIN} bis ${POINTS_MAX})`;

    // Vorschau und Prüfung
    const pvW = Math.max(120, (previewWrap.clientWidth || stageCol.clientWidth) - 26);
    preview.update(ev.ok ? ev.shape : null, pvW, 160);
    if (ev.ok) {
      const pv = preview.size(ev.shape);
      previewCap.textContent = ex.w > 0 && ex.h > 0 ? `Vorschau ${pv.w} × ${pv.h} Zellen wie „${ex.label}“` : `Vorschau ${pv.w} × ${pv.h} Zellen (Rahmen der Form)`;
    } else previewCap.textContent = 'Keine Vorschau: Form ist ungültig.';
    const name = cleanText(nameIn.value, SHAPE_NAME_MAX);
    const problems = [];
    if (!ev.ok) problems.push(ev.error);
    if (typeof name !== 'string') problems.push(nameIn.value.trim() ? `Name: ${name.error}` : 'Bitte einen Namen eingeben.');
    // Meldung nur bei Änderung neu setzen (Vorlesen nicht bei jeder Zeigerbewegung)
    // Warnungen der freien Platzierung (gelb, je eine Zeile; Speichern bleibt möglich) gehören zum Schlüssel
    const statusKey = `${ev.ok ? '' : ev.error}|${typeof name === 'string' ? '' : problems[problems.length - 1]}|${saveError}|${notice}|${ev.warnings.join('|')}`;
    if (statusKey !== lastStatus) {
      lastStatus = statusKey;
      status.classList.toggle('is-bad', !notice && (!ev.ok || !!saveError));
      status.classList.toggle('is-ok', !notice && problems.length === 0 && !saveError);
      status.replaceChildren(
        notice ? el('span', { class: 'se-hint' }, notice) : saveError
          ? el('span', { class: 'se-bad' }, icon('edge', 's'), `Nicht gespeichert: ${saveError}`)
          : ev.ok ? el('span', { class: 'se-ok' }, icon('check', 's'), 'Form ist gültig.') : el('span', { class: 'se-bad' }, icon('edge', 's'), `Ungültig: ${ev.error}`),
        ...(typeof name !== 'string' && ev.ok ? [' ', el('span', { class: 'se-hint' }, problems[problems.length - 1])] : []),
        ...ev.warnings.map((w) => el('span', { class: 'se-warn' }, icon('edge', 's'), w)),
      );
    }
    saveBtn.disabled = busy || problems.length > 0 || !!confirmKind;
    saveBtn.title = problems.length ? problems.join(' ') : '';
  }

  // ---- Verlauf ----
  /**
   * Fokus im Dialog halten: Nimmt eine Änderung (Rückgängig auf „Automatisch“, Taste ausgeblendet) den fokussierten
   * Griff weg, fiele der Fokus auf <body> und Strg+Z/Strg+Y kämen nicht mehr an. Ersatz: der gedrückte Modus-Knopf.
   */
  function keepFocus() {
    const a = document.activeElement;
    if (a && a !== document.body && dlg.contains(a) && !a.disabled && !a.closest('[hidden]') && a.getClientRects().length) return;
    const btn = modeSeg.btns.find((b) => b.getAttribute('aria-pressed') === 'true');
    (btn ?? stage).focus({ preventScroll: true });
  }
  function commit(next) {
    // Nur einen Fokus im Dialog halten, den die Änderung wegnimmt (nicht beim Verlassen eines Felds per Klick woandershin)
    const hadFocus = dlg.contains(document.activeElement);
    live = null;
    if (next !== hist.present) saveError = '';
    hist = historyPush(hist, next);
    render();
    if (hadFocus && !drag && !finished) keepFocus();
  }
  /** Rahmen ändern oder einpassen; wurden Kästchen dabei geklemmt, sagt es ein Hinweis. */
  function commitFrame(next) {
    const clamped = partsClampedBy(cur(), next);
    commit(next);
    if (clamped) flash('Symbol, Text bzw. Taste an den kleineren Rahmen angepasst.');
  }
  /** Modus der Beschriftung wechseln (ein Schritt im Verlauf). */
  function changeMode(mode) {
    if (mode !== 'free' && sel?.type === 'part') sel = null;
    commit(setMode(cur(), mode));
  }
  function undo() {
    if (drag) return;
    hist = historyUndo(hist);
    render();
    keepFocus();
  }
  function redo() {
    if (drag) return;
    hist = historyRedo(hist);
    render();
    keepFocus();
  }
  const dirty = () => !sameState(hist.present, start) || nameIn.value.trim() !== startName;

  function select(next, focus = true) {
    sel = next;
    render();
    if (!focus || !sel) return;
    const b = sel.type === 'part'
      ? handles.querySelector(`:scope > [data-kind="part"][data-part="${sel.part}"]`)
      : handles.querySelector(`:scope > [data-kind="${sel.type === 'pt' ? 'pt' : 'mid'}"][data-index="${sel.index}"]`);
    b?.focus({ preventScroll: true });
  }
  function removeSelected() {
    if (sel?.type !== 'pt') return;
    const next = deletePoint(cur(), sel.index);
    if (!next) return;
    const i = sel.index;
    sel = { type: 'pt', index: Math.min(i, next.points.length - 1) };
    commit(next);
    select(sel);
  }
  function insertOnSelected() {
    if (sel?.type !== 'edge') return;
    const s = cur();
    const a = s.points[sel.index];
    const b = s.points[(sel.index + 1) % s.points.length];
    const r = insertPoint(s, sel.index, (a.x + b.x) / 2, (a.y + b.y) / 2);
    if (!r) return flash('Hier passt kein Punkt dazwischen (Kante zu kurz).');
    commit(r.state);
    select({ type: 'pt', index: r.index });
  }
  function setEdgeKind(arc) {
    if (sel?.type !== 'edge') return;
    const s = cur();
    if (!!s.points[sel.index].bulge === arc) return;
    commit(toggleArc(s, sel.index));
  }
  let flashTimer = 0;
  function flash(text) {
    clearTimeout(flashTimer);
    notice = text;
    render();
    flashTimer = setTimeout(() => {
      notice = '';
      render();
    }, 4000);
  }
  const FRAME_HINT = 'Der Bogen reicht bis an den Rahmen. Für mehr Wölbung den Rahmen vergrößern.';

  // ---- Zeiger (Maus, Stift, Finger) ----
  const toCells = (e) => {
    const r = stage.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale - PAD, y: (e.clientY - r.top) / scale - PAD };
  };
  stage.addEventListener('pointerdown', (e) => {
    if (busy || confirmKind || drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const h = e.target.closest?.('[data-kind]');
    if (!h) {
      if (sel) select(null);
      return;
    }
    e.preventDefault();
    const kind = h.dataset.kind;
    const index = Number(h.dataset.index ?? 0);
    const part = h.dataset.part ?? null;
    drag = { kind, index, part, pointerId: e.pointerId, x0: e.clientX, y0: e.clientY, c0: toCells(e), base: cur(), moved: false };
    try {
      stage.setPointerCapture(e.pointerId);
    } catch { /* Zeiger schon weg */ }
    if (kind === 'pt') select({ type: 'pt', index });
    else if (kind === 'mid') select({ type: 'edge', index });
    else if (kind === 'part' || kind === 'part-se') select({ type: 'part', part });
    else h.focus({ preventScroll: true });
    stage.classList.add('is-dragging');
    stage.classList.toggle('is-part-drag', kind === 'part' || kind === 'part-se');
  });
  stage.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < DRAG_SLOP) return;
    drag.moved = true;
    const c = toCells(e);
    const base = drag.base;
    if (drag.kind === 'mid' && !base.points[drag.index].bulge && !drag.inserted) {
      // Gerade Kante: Ziehen am Mittelgriff setzt einen neuen Punkt, der dann weiter mitgeht
      const r = insertPoint(base, drag.index, c.x, c.y);
      if (!r) return;
      drag.inserted = true;
      drag.kind = 'pt';
      drag.index = r.index;
      drag.base = r.state;
      live = r.state;
      sel = { type: 'pt', index: r.index };
    }
    if (drag.kind === 'pt') live = movePoint(drag.base, drag.index, c.x, c.y);
    else if (drag.kind === 'mid') {
      // Nie über den Rahmen hinaus (sonst läge die Zeichnung auf der Seitenleiste); passt nichts, bleibt der letzte Stand
      const want = bulgeAt(base, drag.index, c.x, c.y);
      live = setBulge(cur(), drag.index, want);
      if (bulgeLimit(base, drag.index, want).atFrame && notice !== FRAME_HINT) flash(FRAME_HINT);
    }
    else if (drag.kind === 'lbl' && base.label) {
      const dx = Math.round(c.x - drag.c0.x);
      const dy = Math.round(c.y - drag.c0.y);
      live = setLabel(base, { ...base.label, x: base.label.x + dx, y: base.label.y + dy });
    } else if (drag.kind === 'lbl-se' && base.label) {
      const l = base.label;
      live = setLabel(base, { x: l.x, y: l.y, w: Math.min(Math.round(c.x) - l.x, base.w - l.x), h: Math.min(Math.round(c.y) - l.y, base.h - l.y) });
    } else if (drag.kind === 'part' && base.parts?.[drag.part]) {
      const p = base.parts[drag.part];
      live = movePart(base, drag.part, p.x + snapPart(c.x - drag.c0.x), p.y + snapPart(c.y - drag.c0.y));
    } else if (drag.kind === 'part-se' && base.parts?.[drag.part]) {
      // Die Ecke folgt dem Zeiger (mit dem Abstand beim Anfassen) auf dem Viertelraster
      const p = base.parts[drag.part];
      live = resizePart(base, drag.part, snapPart(p.x + p.w + c.x - drag.c0.x) - p.x, snapPart(p.y + p.h + c.y - drag.c0.y) - p.y);
    }
    render();
  });
  const endDrag = (e, commitIt) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const d = drag;
    drag = null;
    stage.classList.remove('is-dragging', 'is-part-drag');
    if (stage.hasPointerCapture?.(e.pointerId)) stage.releasePointerCapture(e.pointerId);
    const next = live;
    live = null;
    if (commitIt && d.moved && next) commit(next);
    else render();
    if (d.kind === 'pt' || d.inserted || d.kind === 'part' || d.kind === 'part-se') select(sel);
    // Doppelklick / doppeltes Antippen auf einen Kantengriff: Linie <-> Bogen (eigene Erkennung, weil der Zeiger
    // auf der Zeichenfläche gefangen ist und dblclick dort ankommt; geht so auch mit dem Finger)
    if (commitIt && !d.moved && d.kind === 'mid') {
      const now = performance.now();
      if (lastTap && lastTap.index === d.index && now - lastTap.t < DOUBLE_TAP_MS) {
        lastTap = null;
        commit(toggleArc(cur(), d.index));
        select({ type: 'edge', index: d.index });
      } else lastTap = { index: d.index, t: now };
    } else if (d.moved) lastTap = null;
  };
  /** Esc während eines Zugs: Zug verwerfen (nichts in den Verlauf), Zeiger loslassen. */
  function cancelDrag() {
    const id = drag.pointerId;
    drag = null;
    live = null;
    lastTap = null;
    stage.classList.remove('is-dragging', 'is-part-drag');
    try {
      if (stage.hasPointerCapture?.(id)) stage.releasePointerCapture(id);
    } catch { /* Zeiger schon weg */ }
    render();
    if (sel) select(sel);
  }
  let lastTap = null;
  stage.addEventListener('pointerup', (e) => endDrag(e, true));
  stage.addEventListener('pointercancel', (e) => endDrag(e, false));
  stage.addEventListener('lostpointercapture', (e) => endDrag(e, true));
  stage.addEventListener('focusin', (e) => {
    const h = e.target.closest?.('[data-kind]');
    if (!h || drag) return;
    const i = Number(h.dataset.index ?? 0);
    if (h.dataset.kind === 'pt' && !(sel?.type === 'pt' && sel.index === i)) select({ type: 'pt', index: i }, false);
    if (h.dataset.kind === 'mid' && !(sel?.type === 'edge' && sel.index === i)) select({ type: 'edge', index: i }, false);
    if (h.dataset.kind === 'part' && !(sel?.type === 'part' && sel.part === h.dataset.part)) select({ type: 'part', part: h.dataset.part }, false);
  });
  stage.addEventListener('contextmenu', (e) => e.preventDefault());

  // ---- Tastatur: bleibt immer im Editor ----
  dlg.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      // Esc selbst behandeln (preventDefault verhindert das Schließen des Dialogs durch den Browser)
      e.preventDefault();
      if (drag) return cancelDrag();
      if (confirmKind) return hideConfirm();
      return requestCancel();
    }
    if (busy || confirmKind) return;
    if (e.target.matches?.('input, textarea, select')) return; // Textfelder: eigenes Rückgängig, Entf, Pfeile
    const act = editorKey(e);
    if (!act || drag) return;
    if (act === 'undo' || act === 'redo') {
      e.preventDefault();
      return act === 'undo' ? undo() : redo();
    }
    if (!stage.contains(e.target)) return; // Löschen und Pfeile nur auf der Zeichenfläche
    if (act === 'delete' && sel?.type === 'pt') {
      e.preventDefault();
      return removeSelected();
    }
    // Kästchen: Pfeile verschieben um ¼ Zelle, Umschalt+Pfeile ändern die Größe (links oben bleibt); Entf wirkt nicht
    if ((act.move || act.resize) && sel?.type === 'part') {
      e.preventDefault();
      const [dx, dy] = act.move ?? act.resize;
      commit(act.move ? nudgePart(cur(), sel.part, dx, dy) : growPart(cur(), sel.part, dx, dy));
      return select(sel);
    }
    // Punkte und Kanten: Umschalt+Pfeil wie Pfeil
    const mv = act.move ?? act.resize;
    if (mv && sel?.type === 'pt') {
      e.preventDefault();
      const next = nudgePoint(cur(), sel.index, mv[0], mv[1]);
      commit(next);
      return select(sel);
    }
    if (mv && sel?.type === 'edge' && cur().points[sel.index].bulge) {
      // Bogen: Pfeil hoch/rechts wölbt weiter nach außen, runter/links nach innen
      e.preventDefault();
      const s = cur();
      const dir = mv[0] + -mv[1];
      const want = (s.points[sel.index].bulge ?? 0) + dir * BULGE_STEP || dir * BULGE_STEP;
      if (bulgeLimit(s, sel.index, want).atFrame) flash(FRAME_HINT);
      commit(setBulge(s, sel.index, want));
      return select(sel);
    }
  });
  dlg.addEventListener('keyup', (e) => e.stopPropagation());
  /** Fokus außerhalb des Dialogs (<body>, z. B. nach Klick auf eine leere Stelle): nur Rückgängig/Wiederholen. */
  const onDocKey = (e) => {
    if (dlg.contains(e.target) || busy || confirmKind || drag) return;
    const act = editorKey(e);
    if (act !== 'undo' && act !== 'redo') return;
    e.preventDefault();
    e.stopPropagation();
    if (act === 'undo') undo();
    else redo();
  };
  document.addEventListener('keydown', onDocKey);
  // Falls der Browser den Dialog trotzdem schließen will (Esc ohne keydown): nachfragen statt verwerfen
  dlg.addEventListener('cancel', (e) => {
    e.preventDefault();
    if (!confirmKind && !drag) requestCancel();
  });
  nameIn.addEventListener('input', () => {
    saveError = '';
    render();
  });

  // ---- Bestätigen (im Editor, kein zweiter Dialog) ----
  let pendingQuery = '';
  function showConfirm(kind, text, okLabel) {
    confirmKind = kind;
    confirmText.textContent = text;
    confirmOk.querySelector('.lbl').textContent = okLabel;
    confirmBar.hidden = false;
    actions.hidden = true;
    render();
    confirmBack.focus();
  }
  function hideConfirm() {
    confirmKind = null;
    confirmBar.hidden = true;
    actions.hidden = false;
    render();
    saveBtn.disabled ? cancelBtn.focus() : saveBtn.focus();
  }
  function onConfirm() {
    const kind = confirmKind;
    hideConfirm();
    if (kind === 'discard') finish(null);
    else if (kind === 'relocate') void save(pendingQuery);
  }
  function requestCancel() {
    if (busy) return;
    if (!dirty()) return finish(null);
    showConfirm('discard', 'Ungespeicherte Änderungen verwerfen?', 'Verwerfen');
  }

  async function save(query) {
    if (busy) return;
    const s = hist.present;
    const ev = evaluate(s);
    const name = cleanText(nameIn.value, SHAPE_NAME_MAX);
    if (!ev.ok || typeof name !== 'string') return render();
    busy = true;
    render();
    try {
      const body = toPayload(s, name);
      const saved = isNew ? await api.post(`${SHAPES_API}${query}`, body) : await api.put(`${SHAPES_API}/${encodeURIComponent(shape.id)}${query}`, body);
      busy = false;
      finish(saved);
    } catch (err) {
      busy = false;
      const msg = err.message || String(err);
      if (err.status === 409 && err.body?.relocate && !query) {
        pendingQuery = '?relocate=1';
        render();
        return showConfirm('relocate', `Form überdeckt andere Elemente: ${msg}`, 'Betroffene Elemente neu platzieren');
      }
      saveError = msg;
      render();
    }
  }

  // ---- Öffnen und Schließen ----
  let resolveDone;
  const done = new Promise((r) => {
    resolveDone = r;
  });
  const opener = document.activeElement;
  const onResize = () => render();
  window.addEventListener('resize', onResize);
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => render()) : null;
  function finish(result) {
    if (finished) return;
    finished = true;
    clearTimeout(flashTimer);
    window.removeEventListener('resize', onResize);
    document.removeEventListener('keydown', onDocKey);
    ro?.disconnect();
    if (dlg.open) dlg.close();
    dlg.remove();
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    resolveDone(result);
  }
  dlg.addEventListener('close', () => finish(null));

  host.append(dlg);
  dlg.showModal();
  ro?.observe(stageCol);
  render();
  (isNew ? nameIn : handles.querySelector('[data-kind="pt"]') ?? nameIn).focus({ preventScroll: true });

  return {
    done,
    /** Von außen schließen (z. B. experimentelle Funktionen ausgeschaltet): ungespeicherte Änderungen gehen verloren. */
    close() {
      drag = null;
      finish(null);
    },
  };
}
