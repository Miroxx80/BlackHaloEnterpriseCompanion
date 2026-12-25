// Dialoge des Bearbeitungsmodus. Alle bauen auf openDialog auf: <dialog class="dlg"> mit showModal(), beim Schließen entfernt.
import { el, icon, panel, button, fmtDec } from '/ui.js';
import { comboFromCodes, isModifierCode } from './keyCapture.js';
import { LIMITS, GRID, snap } from './geometry.js';
import { folderCode } from './items.js';
import { field, check, pressGroup } from './formParts.js';
import { styleForm } from './styleForm.js';
import { GAUGE_FIELD_LABELS, isPercentField } from './telemetryView.js';
import { keyButton, withGuard, folderNode, tile, tool } from './tiles.js';

const ICONS = {
  key: 'Tastatur', gear: 'Fahrwerk', lights: 'Licht', power: 'Energie', bolt: 'Blitz', quantum: 'Quantum', scan: 'Scan', mine: 'Mining',
  shieldUp: 'Schild', exit: 'Ausstieg', door: 'Tür', target: 'Ziel', up: 'Pfeil', swap: 'Wechsel', missile: 'Rakete', ship: 'Schiff',
  gadget: 'Halterung', wrench: 'Werkzeug',
};

const open = new Set();
/** Offene Dialoge schließen (Ergebnis wie „Abbrechen“). */
export const closeDialog = () => open.forEach((dlg) => dlg.close());

/**
 * build(finish) liefert { body, foot }; finish(wert) schließt mit Ergebnis, sonst (Esc, Abbrechen) kommt null.
 * over: über einen offenen Dialog legen, statt ihn zu schließen.
 */
function openDialog({ idx, title, over = false }, build) {
  return new Promise((resolve) => {
    let result = null;
    const titleId = over ? 'dlg-over-title' : 'dlg-title';
    const dlg = el('dialog', { class: 'dlg', 'aria-labelledby': titleId });
    const finish = (v) => {
      result = v;
      dlg.close();
    };
    const { body, foot } = build(finish, dlg);
    dlg.append(panel({ idx, title, id: titleId }, el('div', { class: 'dlg-body' }, body), el('div', { class: 'dlg-foot' }, foot)));
    dlg.addEventListener('close', () => {
      dlg.remove();
      open.delete(dlg);
      resolve(result);
    });
    if (!over) closeDialog();
    document.body.append(dlg);
    open.add(dlg);
    dlg.showModal();
  });
}

const nameInput = (value) => el('input', { class: 'input', value, maxlength: 40, 'aria-label': 'Name' });
const cancelBtn = (finish) => button('Abbrechen', { onclick: () => finish(null) });
function deleteBtn(finish) {
  const b = button('Löschen', { variant: 'ghost', iconName: 'trash', onclick: () => finish({ remove: true }) });
  b.classList.add('del');
  return b;
}
function relabel(btn, text) {
  btn.setAttribute('aria-label', text);
  btn.querySelector('.lbl').textContent = text;
}

const filled = (input) => check(input, input.value.trim() !== '');
/** Format wie in layout.ts; ob die Aktion gesperrt ist, prüft der Server beim Speichern. */
const ACTION = /^[A-Za-z][A-Za-z0-9_]{1,63}$/;
const ACTION_INFO = 'dlg-action-info';
/** Hinweis am Feld „Spiel-Aktion“ je nach Treiber. */
const ACTION_TEXT = {
  actions: 'Mit Aktion geht der Befehl über die Schnittstelle des Spiels, ohne Aktion wird die Taste gesendet.',
  keys: 'Beim Treiber „Tasten“ wird immer die Taste gesendet. Die Aktion zählt nur beim Treiber „Spielaktion“.',
};

/** Haltedauer in Sekunden. */
const HOLD = { min: 0.1, max: 10 };

/** Zahlenfeld für eine Seite, rastet beim Verlassen ein. */
function sideInput(label, value, min, max) {
  const input = el('input', {
    class: 'input', type: 'number', inputmode: 'numeric', step: GRID, min, max, value, 'aria-label': `${label} in px`,
    onchange: () => Number.isFinite(input.valueAsNumber) && (input.value = snap(input.valueAsNumber)),
  });
  return input;
}

/** In der Vorschau: kein Element darf so heißen, sonst gäbe es die Kennung auf der Seite doppelt. */
const PREVIEW_ID = '_vorschau';

/** Knopf, wie er auf der Seite aussieht, mit Haltezeit daneben noch einmal beim Aufladen. action wie bei keyButton. */
function buttonPreview(b, action) {
  const view = (caption, charging) => {
    const { key } = keyButton(b, { action, editing: false, showState: false });
    if (charging) key.classList.add('charging');
    // „editing“ lässt die eigenen Farben auch ohne Verbindung stehen. Ohne eigenes Aussehen brächte es orange Streifen
    const editing = key.classList.contains('look') ? ' editing' : '';
    return el('div', { class: `look-sample${editing}` }, tile(null, { type: 'button' }, withGuard(b, key)), caption && el('small', {}, caption));
  };
  return b.hold ? [view('Normal'), view('Beim Aufladen', true)] : view();
}

/** Feld „Taste“: frei tippbar oder aufnehmen. dlg: der Dialog, hint: Hinweis rechts. { node, value(), stop() } */
function keyField(dlg, value, { hint = null, onChange = () => {} } = {}) {
  const input = el('input', { class: 'input', value: value ?? '', placeholder: 'keine Taste', 'aria-label': 'Taste', autocapitalize: 'off', spellcheck: 'false', oninput: onChange });
  const message = el('p', { class: 'opt-msg', role: 'status' });
  const recBtn = button('Aufnehmen', { onclick: () => (held ? stopRec(prev) : startRec()) });
  let held = null; // gehaltene Modifier während der Aufnahme
  let prev = '';
  function startRec() {
    held = [];
    prev = input.value;
    message.textContent = '';
    Object.assign(input, { value: '', placeholder: 'Taste drücken …', readOnly: true });
    input.classList.add('rec');
    relabel(recBtn, 'Abbrechen');
    input.focus();
  }
  function stopRec(combo) {
    held = null;
    if (combo === null) message.textContent = 'Diese Taste kennt das Spiel nicht';
    Object.assign(input, { value: combo ?? prev, placeholder: 'keine Taste', readOnly: false });
    input.classList.remove('rec');
    relabel(recBtn, 'Aufnehmen');
    onChange();
  }
  function onKey(e) {
    if (!held) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'keydown') {
      if (e.repeat) return;
      if (e.code === 'Escape') stopRec(prev);
      else if (isModifierCode(e.code)) held.includes(e.code) || held.push(e.code);
      else stopRec(comboFromCodes([...held, e.code]));
    } else if (held.includes(e.code)) {
      stopRec(comboFromCodes(held)); // nur Modifier gedrückt und wieder losgelassen
    }
  }
  dlg.addEventListener('keydown', onKey, true);
  dlg.addEventListener('keyup', onKey, true);
  // Fokus weg (anderes Feld, anderes Fenster): Aufnahme beenden, die bisherige Taste bleibt
  input.addEventListener('blur', () => held && stopRec(prev));
  // Der Klick auf „Abbrechen“ nimmt dem Feld den Fokus nicht, sonst startet er die Aufnahme neu
  recBtn.addEventListener('mousedown', (e) => e.preventDefault());
  return {
    node: field('Taste', hint && el('small', {}, hint), el('div', { class: 'dlg-two' }, input, recBtn), message),
    /** Während der Aufnahme die bisherige. */
    value: () => (held ? prev : input.value).trim(),
    /** Laufende Aufnahme beenden: bisherige Taste behalten statt sie zu leeren. */
    stop: () => held && stopRec(prev),
  };
}

/** Feld für eine Spiel-Aktion: in jedem Profil, welche Eingabe zählt, bestimmt der Treiber. { node, input, value(), ok() } */
function actionField(label, value, usesActions, infoId = ACTION_INFO) {
  const input = el('input', { class: 'input', value: value ?? '', placeholder: 'keine Aktion', maxlength: 64, 'aria-label': label, 'aria-describedby': infoId, autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false' });
  const message = el('p', { class: 'opt-msg', role: 'status' });
  return {
    input,
    node: field(label, el('small', {}, 'Optional'), input, el('p', { class: 'look-hint', id: infoId }, usesActions ? ACTION_TEXT.actions : ACTION_TEXT.keys), message),
    value: () => input.value.trim() || undefined,
    /** Leer ist erlaubt (keine Aktion). */
    ok() {
      const text = input.value.trim();
      const ok = check(input, !text || ACTION.test(text));
      message.textContent = ok ? '' : 'Nur Buchstaben, Ziffern und _ (2 bis 64 Zeichen, vorn ein Buchstabe), z. B. v_lights';
      return ok;
    },
  };
}

/**
 * Knopf ändern/anlegen. templateKey: Taste der Vorlage (null = keine), undefined wenn der Knopf nicht in der Vorlage steht.
 * size: null blendet die Maße aus.
 * usesActions: Der Treiber sendet Aktionen, die Vorschau zeigt dann wie die Seite den Aktionsnamen statt der Taste. Bestimmt auch den Hinweis am Feld „Spiel-Aktion“.
 * problem(ergebnis) liefert eine Meldung, wenn das so nicht geht: Der Dialog bleibt dann offen.
 * Ergebnis: null | { remove: true } | { button, folderId, size, styleAll }, styleAll: Aussehen für alle Knöpfe in folderId.
 */
export function buttonDialog({ button: b, folders, folderId, size, templateKey, usesActions, isNew, problem = () => null }) {
  return openDialog({ idx: 'KN', title: isNew ? 'Knopf anlegen' : 'Knopf ändern' }, (finish, dlg) => {
    const name = nameInput(b.label);
    const keys = keyField(dlg, b.key, { hint: templateKey !== undefined ? `Standard: ${templateKey ?? 'keine'}` : null, onChange: () => look.refresh() });
    const game = actionField('Spiel-Aktion', b.action, usesActions);

    // Auslösen: Tippen oder Halten
    const holdInput = el('input', { class: 'input', type: 'number', step: 0.1, ...HOLD, value: (b.hold ?? 1000) / 1000, 'aria-label': 'Haltedauer in Sekunden' });
    const holdWrap = el('label', { class: 'unit', 'data-unit': 's', hidden: !b.hold }, holdInput);
    const holdHint = el('p', { class: 'opt-msg', role: 'status' });
    /** Haltezeit in ms, undefined ohne oder bei leerem Feld. */
    const holdMs = () => (mode === 'hold' && holdInput.valueAsNumber > 0 ? Math.round(holdInput.valueAsNumber * 1000) : undefined);
    function holdOk() {
      const sec = holdInput.valueAsNumber; // leer oder ungültig: NaN, passt nie
      const ok = check(holdInput, sec >= HOLD.min && sec <= HOLD.max);
      holdHint.textContent = ok ? '' : `Bitte eine Zahl eingeben: ${fmtDec(HOLD.min, 1)} bis ${HOLD.max} Sekunden`;
      return ok;
    }
    let mode = b.hold ? 'hold' : 'tap';
    const seg = el('div', { class: 'seg', role: 'group', 'aria-label': 'Auslösen' },
      pressGroup('seg-btn', [['tap', 'Tippen', 'Tippen'], ['hold', 'Halten', 'Halten']], mode, (v) => {
        mode = v;
        holdWrap.hidden = holdHint.hidden = v !== 'hold';
        look.refresh();
      }),
    );

    // Symbol
    let iconName = b.icon ?? 'key';
    const icons = el('div', { class: 'icon-picks', role: 'group', 'aria-label': 'Symbol' },
      pressGroup('icon-pick', Object.entries(ICONS).map(([n, label]) => [n, icon(n, 's'), label]), iconName, (v) => {
        iconName = v;
        look.refresh();
      }),
    );

    // Ordner und Größe
    const folderSel = el('select', { class: 'select', 'aria-label': 'Ordner' },
      [{ id: '', label: 'Kein Ordner' }, ...folders].map((f) => el('option', { value: f.id, selected: f.id === (folderId ?? '') }, f.label)),
    );
    const { minW, maxW, minH, maxH } = LIMITS.button;
    const width = sideInput('Breite', size?.w, minW, maxW);
    const height = sideInput('Höhe', size?.h, minH, maxH);
    const sizeHint = el('p', { class: 'opt-msg', role: 'status' });
    function sizeOk() {
      const fits = (input) => {
        const px = snap(input.valueAsNumber); // leer oder ungültig: NaN, passt nie
        return check(input, px >= Number(input.min) && px <= Number(input.max));
      };
      const ok = [height, width].map(fits).every(Boolean); // sind beide falsch, bekommt das erste Feld den Fokus
      sizeHint.textContent = ok ? '' : `Bitte Zahlen eingeben: Breite ${minW} bis ${maxW} px, Höhe ${minH} bis ${maxH} px`;
      return ok;
    }
    // Aussehen
    const allInput = el('input', { type: 'checkbox' });
    const allRow = el('label', { class: 'look-all' }, allInput, el('span', {}, 'Für alle Knöpfe im Ordner übernehmen', el('small', {}, 'Ersetzt deren Aussehen, auch die Farbe beim Aufladen')));
    const showAll = () => (allRow.hidden = !folderSel.value);
    folderSel.addEventListener('change', showAll);
    showAll();
    const look = styleForm({
      style: b.style,
      preview: (style) => buttonPreview({ ...b, id: PREVIEW_ID, label: name.value.trim() || b.label, key: keys.value(), action: game.value(), hold: holdMs(), icon: iconName, style }, usesActions),
      charges: () => holdMs() !== undefined,
      hint: b.guarded && 'Dieser Knopf ist hervorgehoben. Ein eigenes Aussehen ersetzt die Warnstreifen.',
      extra: allRow,
    });
    for (const input of [name, game.input, holdInput]) input.addEventListener('input', look.refresh);

    const failed = el('p', { class: 'opt-msg', role: 'alert' });

    const apply = () => {
      keys.stop();
      if (!filled(name) || (mode === 'hold' && !holdOk())) return;
      if (!game.ok()) return;
      if (size && !sizeOk()) return;
      const { id, state, guarded, note } = b;
      const result = {
        button: { id, label: name.value.trim(), key: keys.value() || undefined, hold: holdMs(), icon: iconName, guarded, note, action: game.value(), state, style: look.value() },
        folderId: folderSel.value || null,
        size: size && { w: snap(width.valueAsNumber), h: snap(height.valueAsNumber) },
        styleAll: allInput.checked && folderSel.value !== '',
      };
      failed.textContent = problem(result) ?? '';
      if (failed.textContent) failed.scrollIntoView({ block: 'nearest' });
      else finish(result);
    };
    return {
      body: [
        field('Name', null, name),
        keys.node,
        game.node,
        field('Auslösen', el('small', {}, 'Halten: 0,1–10 s'), seg, holdWrap, holdHint),
        field('Symbol', null, icons),
        field('Ordner', null, folderSel),
        size ? field('Größe', el('small', {}, `Breite × Höhe in ${GRID}er-Schritten`), el('div', { class: 'dlg-size' },
          el('div', { class: 'unit', 'data-unit': 'px' }, width), el('span', { 'aria-hidden': 'true' }, '×'), el('div', { class: 'unit', 'data-unit': 'px' }, height),
        ), sizeHint) : null,
        look.el,
        failed,
      ],
      foot: [isNew ? null : deleteBtn(finish), cancelBtn(finish), button('Übernehmen', { variant: 'primary', iconName: 'check', onclick: apply })],
    };
  });
}

/** Was sich an einer Deck-Kachel ändern lässt: Taste und Aktion nur, wo sie etwas auslöst. */
const DECK_SENDS = ['toggle', 'action', 'gauge', 'master', 'operator', 'quantum'];
const DANGER_TEXT = 'Nicht umkehrbar: Im Deck löst die Kachel erst aus, wenn du sie eine Sekunde gedrückt hältst.';
const DECK_TEXT = {
  locked: 'Diese Kachel ist gesperrt: Die Aktion lässt sich nicht rückgängig machen, das Tool löst sie nie aus.',
  page: 'Führt zu einer Seite und sendet nichts.', folder: 'Führt zu einem Ordner und sendet nichts.', status: 'Zeigt den Zustand des Spiels und sendet nichts.',
  lamp: 'Zeigt eine Warnlampe des Schiffs und sendet nichts.', boost: 'Zeigt den Boost und sendet nichts.', mission: 'Zeigt den verfolgten Auftrag und sendet nichts.',
};
const HELD_TEXT = 'Solange gedrückt: Gesendet wird erst beim Loslassen, dann genauso lange. Zum Sprechen (PTT) kommt das also zeitversetzt an.';

/**
 * Kachel eines Decks ändern. pages: auf so vielen Seiten liegt sie. fromTemplate: ihre Fassung in der Vorlage, null: gleich oder dort nicht vorhanden.
 * canOpen: Knopf „Seite öffnen“. changed(werte) liefert die Kachel mit den Eingaben, preview(kachel) ihr Bild (fertiges, maskiertes SVG).
 * Ergebnis: null | { tile } | { clear: true } | { open: true }.
 */
export function deckTileDialog({ tile: t, pages, usesActions, fromTemplate, canOpen, preview, changed }) {
  return openDialog({ idx: 'DK', title: `Kachel ${t.label}` }, (finish, dlg) => {
    const sends = DECK_SENDS.includes(t.type);
    const name = nameInput(t.label);
    const picture = el('div', { class: 'dk-sample', 'aria-hidden': 'true' });
    const keys = keyField(dlg, t.key, { onChange: () => refresh() });
    const main = actionField(t.type === 'master' ? 'Spiel-Aktion zu NAV' : 'Spiel-Aktion', t.action, usesActions);
    const back = t.type === 'master' ? actionField('Spiel-Aktion zurück zu SCM', t.actionNav, usesActions, 'dlg-action-back-info') : null;

    const modes = [['tap', 'Tippen', 'Tippen'], ['hold', 'Feste Zeit', 'Feste Zeit halten'], ...(t.type === 'action' ? [['held', 'Gedrückt', 'Halten, solange gedrückt']] : [])];
    let mode = t.press === 'held' ? 'held' : t.hold ? 'hold' : 'tap';
    const holdInput = el('input', { class: 'input', type: 'number', step: 0.1, ...HOLD, value: (t.hold ?? 1000) / 1000, 'aria-label': 'Haltedauer in Sekunden' });
    const holdWrap = el('label', { class: 'unit', 'data-unit': 's' }, holdInput);
    const message = el('p', { class: 'opt-msg', role: 'status' });
    const showMode = () => {
      holdWrap.hidden = mode !== 'hold';
      message.textContent = mode === 'held' ? HELD_TEXT : '';
    };
    const seg = el('div', { class: `seg${modes.length > 2 ? ' dk-seg' : ''}`, role: 'group', 'aria-label': 'Auslösen' }, pressGroup('seg-btn', modes, mode, (v) => {
      mode = v;
      showMode();
      refresh();
    }));
    showMode();

    // Eigenes Aussehen, für jede Art von Kachel. Die Vorschau oben zeigt es mit, deshalb zeichnet der Abschnitt selbst nichts.
    let look = null;
    const looks = styleForm({
      style: t.style,
      preview: () => {
        if (look) refresh();
        return [];
      },
      hint: 'Zustände wie Fehler, keine Verbindung oder gedrückt haben Vorrang vor deinen Farben. Auf hellem Hintergrund wird zu blasse Schrift automatisch dunkel.',
    });
    look = looks;

    const values = () => ({
      label: name.value.trim(),
      style: look?.value(),
      ...(sends ? {
        key: keys.value() || undefined, action: main.value(), ...(back ? { actionNav: back.value() } : {}),
        hold: mode === 'hold' && holdInput.valueAsNumber > 0 ? Math.round(holdInput.valueAsNumber * 1000) : undefined,
        ...(t.type === 'action' ? { press: mode === 'held' ? 'held' : undefined } : {}),
      } : {}),
    });
    function refresh() {
      const next = changed(values());
      picture.innerHTML = preview({ ...next, label: next.label ?? t.label });
    }
    for (const input of [name, main.input, holdInput]) input.addEventListener('input', refresh);
    refresh();

    function holdOk() {
      const sec = holdInput.valueAsNumber; // leer oder ungültig: NaN, passt nie
      const ok = mode !== 'hold' || (sec >= HOLD.min && sec <= HOLD.max);
      check(holdInput, ok);
      if (!ok) message.textContent = `Bitte eine Zahl eingeben: ${fmtDec(HOLD.min, 1)} bis ${HOLD.max} Sekunden`;
      return ok;
    }
    const apply = () => {
      keys.stop();
      if (!filled(name) || (sends && !(main.ok() && (!back || back.ok()) && holdOk()))) return;
      finish({ tile: changed(values()) });
    };
    const clearBtn = button('Leeren', { title: 'Diesen Platz leeren, nur auf dieser Seite', variant: 'ghost', iconName: 'trash', onclick: () => finish({ clear: true }) });
    clearBtn.classList.add('del');
    return {
      body: [
        el('div', { class: 'dk-dlg-head' }, picture, el('div', {},
          el('p', { class: 'dlg-text' }, DECK_TEXT[t.type] ?? (pages > 1 ? `Liegt auf ${pages} Seiten, die Änderung gilt überall.` : 'Liegt auf einer Seite.')),
          t.danger ? el('p', { class: 'dlg-text' }, DANGER_TEXT) : null,
          canOpen ? button('Seite öffnen', { onclick: () => finish({ open: true }) }) : null,
          fromTemplate ? button('Auf Vorlage zurücksetzen', { iconName: 'reset', onclick: () => finish({ tile: fromTemplate }) }) : null)),
        field('Beschriftung', null, name),
        ...(sends ? [keys.node, main.node, back?.node, field('Auslösen', null, seg, holdWrap, message)] : []),
        looks.el,
      ],
      foot: [clearBtn, cancelBtn(finish), button('Übernehmen', { variant: 'primary', iconName: 'check', onclick: apply })],
    };
  });
}

/**
 * Kachel für einen freien Platz wählen. items: [{ id, label, html }] (html: gezeichnete Kachel), Ergebnis: null | { id }.
 * Das Suchfeld filtert nach Beschriftung.
 */
export function deckCatalogDialog({ items }) {
  return openDialog({ idx: 'DK', title: 'Kachel für diesen Platz' }, (finish) => {
    const search = el('input', { class: 'input', type: 'search', placeholder: 'Suchen', 'aria-label': 'Kachel suchen' });
    const empty = el('p', { class: 'dlg-text', role: 'status', hidden: true }, 'Keine Kachel gefunden.');
    const cards = items.map((item) => {
      const picture = el('span', { class: 'dk-pick-face', 'aria-hidden': 'true' });
      picture.innerHTML = item.html;
      const node = el('button', { type: 'button', class: 'dk-pick', 'data-id': item.id, title: item.label, onclick: () => finish({ id: item.id }) },
        picture, el('span', { class: 'dk-pick-name' }, item.label));
      return { item, node };
    });
    const list = el('div', { class: 'dk-picks' }, cards.map((c) => c.node));
    search.addEventListener('input', () => {
      const q = search.value.trim().toLowerCase();
      let shown = 0;
      for (const { item, node } of cards) {
        const hit = !q || item.label.toLowerCase().includes(q);
        node.hidden = !hit;
        if (hit) shown++;
      }
      empty.hidden = shown > 0;
    });
    return {
      body: [items.length ? el('p', { class: 'dlg-text' }, 'Alle Kacheln, die auf dieser Seite noch fehlen. Eine Kachel darf auf mehreren Seiten liegen.') : el('p', { class: 'dlg-text' }, 'Alle Kacheln liegen schon auf dieser Seite.'), field('Suchen', null, search), list, empty],
      foot: [button('Neue Kachel anlegen', { iconName: 'plus', onclick: () => finish({ create: true }) }), cancelBtn(finish)],
    };
  });
}

/**
 * Eigene Kachel anlegen. kinds: [[type, Name, Erklärung]], fields: { toggle, gauge }: [[Feld, Name]], views: [[view, Name]].
 * Ergebnis: null | { kind, label, field?, view? }. Taste, Aktion und Aussehen stellt danach der Kachel-Dialog ein.
 */
export function deckNewTileDialog({ kinds, fields, views }) {
  return openDialog({ idx: 'DK', title: 'Neue Kachel' }, (finish) => {
    let kind = kinds[0][0];
    const name = nameInput('');
    const fieldSel = el('select', { class: 'select', 'aria-label': 'Wert aus dem Spiel' });
    const viewSel = el('select', { class: 'select', 'aria-label': 'Ansicht' }, views.map(([value, label]) => el('option', { value }, label)));
    const fieldWrap = field('Wert aus dem Spiel', null, fieldSel);
    const viewWrap = field('Ansicht', null, viewSel);
    const hint = el('p', { class: 'dlg-text' });
    const show = () => {
      fieldSel.replaceChildren(...(fields[kind] ?? []).map(([value, label]) => el('option', { value }, label)));
      fieldWrap.hidden = kind === 'action';
      viewWrap.hidden = kind !== 'gauge';
      hint.textContent = kinds.find(([type]) => type === kind)[2];
    };
    const seg = el('div', { class: 'seg dk-seg', role: 'group', 'aria-label': 'Art' }, pressGroup('seg-btn', kinds.map(([type, label]) => [type, label, label]), kind, (v) => {
      kind = v;
      show();
    }));
    show();
    const apply = () => {
      if (!filled(name)) return;
      finish({ kind, label: name.value.trim(), ...(kind === 'action' ? {} : { field: fieldSel.value }), ...(kind === 'gauge' ? { view: viewSel.value } : {}) });
    };
    name.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') apply();
    });
    return {
      body: [field('Art', null, seg), hint, field('Beschriftung', null, name), fieldWrap, viewWrap],
      foot: [cancelBtn(finish), button('Anlegen', { variant: 'primary', iconName: 'check', onclick: apply })],
    };
  });
}

/** Ordner ändern/anlegen. Ergebnis: null | { remove: true } | { label, code, style }. */
export function folderDialog({ folder, isNew }) {
  return openDialog({ idx: 'OR', title: isNew ? 'Ordner anlegen' : 'Ordner ändern' }, (finish) => {
    let codeTouched = !isNew;
    const name = nameInput(folder.label);
    const code = el('input', { class: 'input', value: folder.code ?? folderCode(folder.label), maxlength: 3, 'aria-label': 'Kürzel', autocapitalize: 'characters' });
    name.addEventListener('input', () => codeTouched || (code.value = folderCode(name.value)));
    code.addEventListener('input', () => {
      codeTouched = true;
      code.value = code.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    });
    const codeHint = el('p', { class: 'opt-msg', role: 'status' });
    const codeOk = () => {
      const ok = check(code, code.value.length >= 2);
      codeHint.textContent = ok ? '' : 'Das Kürzel braucht 2 oder 3 Zeichen';
      return ok;
    };
    const look = styleForm({
      style: folder.style,
      preview: (style) => el('div', { class: 'look-folder' },
        folderNode({ id: PREVIEW_ID, label: name.value.trim() || folder.label, code: code.value, buttons: [], style }, { open: true, tools: [] }, [])),
    });
    for (const input of [name, code]) input.addEventListener('input', look.refresh); // nach den Kürzel-Regeln oben
    const apply = () => {
      if (filled(name) && codeOk()) finish({ label: name.value.trim(), code: code.value, style: look.value() });
    };
    return {
      body: [field('Name', null, name), field('Kürzel', el('small', {}, '2–3 Zeichen, A–Z und 0–9'), code, codeHint), look.el],
      foot: [isNew ? null : deleteBtn(finish), cancelBtn(finish), button('Übernehmen', { variant: 'primary', iconName: 'check', onclick: apply })],
    };
  });
}

/** Ordner mit Knöpfen löschen. Ergebnis: null | 'keep' (Knöpfe werden lose) | 'all'. */
export function deleteFolderDialog({ label, count }) {
  const one = count === 1;
  return openDialog({ idx: 'OR', title: 'Ordner löschen' }, (finish) => ({
    body: el('p', { class: 'dlg-text' }, `Ordner „${label}“ mit ${one ? 'einem Knopf' : `${count} Knöpfen`} löschen? ${one ? 'Behältst du ihn, bleibt er' : 'Behältst du sie, bleiben sie'} ohne Ordner liegen.`),
    foot: [
      cancelBtn(finish),
      button(`Mit ${one ? 'Knopf' : 'Knöpfen'} löschen`, { onclick: () => finish('all') }),
      button(`${one ? 'Knopf' : 'Knöpfe'} behalten`, { variant: 'primary', onclick: () => finish('keep') }),
    ],
  }));
}

/** Eingabefelder für Breite und Höhe in den Grenzen von kind, mit Prüfung. */
function sizeInputs(kind, size) {
  const { minW, maxW, minH, maxH } = LIMITS[kind];
  const width = sideInput('Breite', size?.w, minW, maxW);
  const height = sideInput('Höhe', size?.h, minH, maxH);
  const hint = el('p', { class: 'opt-msg', role: 'status' });
  function ok() {
    const fits = (input) => {
      const px = snap(input.valueAsNumber); // leer oder ungültig: NaN, passt nie
      return check(input, px >= Number(input.min) && px <= Number(input.max));
    };
    const good = [height, width].map(fits).every(Boolean); // sind beide falsch, bekommt das erste Feld den Fokus
    hint.textContent = good ? '' : `Bitte Zahlen eingeben: Breite ${minW} bis ${maxW} px, Höhe ${minH} bis ${maxH} px`;
    return good;
  }
  const node = field('Größe', el('small', {}, `Breite × Höhe in ${GRID}er-Schritten`), el('div', { class: 'dlg-size' },
    el('div', { class: 'unit', 'data-unit': 'px' }, width), el('span', { 'aria-hidden': 'true' }, '×'), el('div', { class: 'unit', 'data-unit': 'px' }, height),
  ), hint);
  return { node, ok, value: () => ({ w: snap(width.valueAsNumber), h: snap(height.valueAsNumber) }) };
}

/**
 * Anzeige ändern/anlegen: Name, Wert (Telemetrie-Feld), Zahl oder Balken (nur bei Anteilen), Größe (size null blendet sie aus).
 * problem(ergebnis) wie bei buttonDialog. Ergebnis: null | { remove: true } | { gauge: { label, field, style }, size }.
 */
export function gaugeDialog({ gauge: g, size, isNew, problem = () => null }) {
  return openDialog({ idx: 'AZ', title: isNew ? 'Anzeige anlegen' : 'Anzeige ändern' }, (finish) => {
    const name = nameInput(g.label);
    const fieldSel = el('select', { class: 'select', 'aria-label': 'Wert' },
      Object.entries(GAUGE_FIELD_LABELS).map(([value, label]) => el('option', { value, selected: value === g.field }, label)));
    let style = g.style === 'bar' ? 'bar' : 'number';
    const seg = el('div', { class: 'seg', role: 'group', 'aria-label': 'Darstellung' },
      pressGroup('seg-btn', [['number', 'Zahl', 'Zahl'], ['bar', 'Balken', 'Balken']], style, (v) => (style = v)));
    const styleField = field('Darstellung', el('small', {}, 'Balken nur bei Prozentwerten'), seg);
    const showStyle = () => (styleField.hidden = !isPercentField(fieldSel.value));
    fieldSel.addEventListener('change', showStyle);
    showStyle();
    const sizes = size ? sizeInputs('gauge', size) : null;
    const failed = el('p', { class: 'opt-msg', role: 'alert' });
    const apply = () => {
      if (!filled(name) || (sizes && !sizes.ok())) return;
      const result = {
        gauge: { label: name.value.trim(), field: fieldSel.value, style: isPercentField(fieldSel.value) && style === 'bar' ? 'bar' : undefined },
        size: sizes && sizes.value(),
      };
      failed.textContent = problem(result) ?? '';
      if (!failed.textContent) finish(result);
    };
    return {
      body: [
        field('Name', null, name),
        field('Wert', el('small', {}, 'Aus der Telemetrie, ohne sie steht dort „–“'), fieldSel),
        styleField,
        sizes?.node,
        failed,
      ],
      foot: [isNew ? null : deleteBtn(finish), cancelBtn(finish), button('Übernehmen', { variant: 'primary', iconName: 'check', onclick: apply })],
    };
  });
}

/** Fehlendes Panel auswählen. Ergebnis: id oder null. */
export function panelDialog(options) {
  return openDialog({ idx: 'PA', title: 'Panel hinzufügen' }, (finish) => ({
    body: options.map(({ id, label }) => button(label, { iconName: 'plus', onclick: () => finish(id) })),
    foot: cancelBtn(finish),
  }));
}

/**
 * Fußzeile, die etwas auf dem Server anlegt oder ändert: Bei einem Fehler bleibt der Dialog offen und zeigt die Meldung.
 * values() liefert die Eingaben oder null, submit(werte) ändert. Ergebnis des Dialogs: true nach Erfolg.
 */
function submitParts(finish, okLabel, values, submit) {
  const failed = el('p', { class: 'opt-msg', role: 'alert' });
  const ok = button(okLabel, { variant: 'primary', iconName: 'check', onclick: apply });
  async function apply() {
    const v = ok.disabled ? null : values();
    if (!v) return;
    failed.textContent = '';
    ok.disabled = true;
    try {
      await submit(v);
      finish(true);
    } catch (err) {
      failed.textContent = err.network ? 'Keine Verbindung zum PC. Versuch es gleich noch einmal.' : err.message || String(err);
      ok.disabled = false;
    }
  }
  const onEnter = (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    apply();
  };
  return { failed, onEnter, foot: [cancelBtn(finish), ok] };
}

/** Name eines Layouts. submit(name) wie bei submitParts, text: Erklärung darüber. */
export function nameDialog({ title, name, okLabel, text, submit }) {
  return openDialog({ idx: 'LA', title }, (finish) => {
    const input = nameInput(name);
    const { failed, onEnter, foot } = submitParts(finish, okLabel, () => (filled(input) ? input.value.trim() : null), submit);
    input.addEventListener('keydown', onEnter);
    return { body: [text && el('p', { class: 'dlg-text' }, text), field('Name', null, input), failed], foot };
  });
}

/**
 * Layouts wechseln und verwalten. fixed: Dieses Layout lässt sich nur wechseln und duplizieren. auto: Knopf „Automatisch“ zeigen.
 * Ergebnis: null | { action: 'new' | 'auto' } | { action: 'switch' | 'rename' | 'duplicate' | 'remove', preset }.
 */
export function layoutsDialog({ presets, current, fixed, auto = false }) {
  return openDialog({ idx: 'LA', title: 'Layouts' }, (finish) => ({
    body: [
      el('p', { class: 'dlg-text' }, 'Jedes Gerät merkt sich, welches Layout es zeigt. Antippen wechselt.'),
      el('ul', { class: 'layout-list' }, presets.map((preset) => {
        const { id, name } = preset;
        const act = (action) => () => finish({ action, preset });
        const shown = id === current;
        const pick = el('button', { type: 'button', class: 'layout-pick', 'aria-current': shown ? 'true' : null, onclick: shown ? () => finish(null) : act('switch') },
          el('span', {}, name), shown ? el('small', {}, 'Wird gezeigt') : null);
        return el('li', {}, pick,
          id === fixed ? null : tool('wrench', `${name} umbenennen`, act('rename')),
          tool('copy', `${name} duplizieren`, act('duplicate')),
          id === fixed ? null : tool('trash', `${name} löschen`, act('remove')));
      })),
    ],
    foot: [
      button('Schließen', { onclick: () => finish(null) }),
      auto ? button('Automatisch', { iconName: 'swap', onclick: () => finish({ action: 'auto' }) }) : null,
      button('Neues Layout', { variant: 'primary', iconName: 'plus', onclick: () => finish({ action: 'new' }) }),
    ],
  }));
}

/**
 * Automatischer Wechsel für dieses Gerät. situations: [{ id, label, fallback }], presets: [{ id, name }], settings: { enabled, map }.
 * Ergebnis: null | { enabled, map }, map ohne Einträge für „—“.
 */
export function autoSwitchDialog({ situations, presets, settings }) {
  return openDialog({ idx: 'LA', title: 'Automatisch wechseln' }, (finish) => {
    const enabled = el('input', { type: 'checkbox', checked: settings.enabled });
    const labelOf = (id) => situations.find((s) => s.id === id)?.label ?? id;
    const selects = situations.map((s) => {
      const known = presets.some((p) => p.id === settings.map[s.id]);
      const select = el('select', { class: 'select', 'aria-label': `Layout bei ${s.label}` },
        el('option', { value: '' }, s.fallback ? `— (wie ${labelOf(s.fallback)})` : '—'),
        presets.map((p) => el('option', { value: p.id }, p.name)));
      select.value = known ? settings.map[s.id] : '';
      return [s, select];
    });
    const values = () => {
      const map = {};
      for (const [s, select] of selects) if (select.value) map[s.id] = select.value;
      return { enabled: enabled.checked, map };
    };
    return {
      body: [
        el('label', { class: 'look-all' }, enabled, el('span', {}, 'Automatisch wechseln',
          el('small', {}, 'Nur auf diesem Gerät. Gewechselt wird, wenn sich die Situation im Spiel ändert; von Hand Gewähltes bleibt bis dahin. Ist ein Deck offen, geht ein hier gewähltes Layout der Auto-Seite vor.'))),
        el('div', { class: 'auto-map' }, selects.map(([s, select]) => field(s.label, null, select))),
      ],
      foot: [cancelBtn(finish), button('Übernehmen', { variant: 'primary', onclick: () => finish(values()) })],
    };
  });
}

/**
 * Neues Layout. screens: [{ label, width, name }], templates: [{ name }]. Solange kein Name eingetippt ist, gilt suggest(name) der Vorlage oder der Größe.
 * submit({ name, width, content }) wie bei submitParts, content: 'current', 'standard' oder die Nummer der Vorlage.
 * sized(content): Richten sich die Plätze nach der Bildschirmgröße? Ein Deck passt sich selbst an, dann fehlt die Auswahl.
 */
export function newLayoutDialog({ screens, templates, suggest, submit, sized = () => true }) {
  return openDialog({ idx: 'LA', title: 'Neues Layout' }, (finish) => {
    const select = (label, options) => el('select', { class: 'select', 'aria-label': label }, options.map(([value, text]) => el('option', { value }, text)));
    const name = nameInput(suggest(screens[0].name));
    const content = select('Inhalt', [['current', 'Aktuelles Layout kopieren'], ['standard', 'Standard-Vorlage'], ...templates.map((t, n) => [n, `Vorlage ${t.name}`])]);
    const screen = select('Bildschirmgröße', screens.map((s, n) => [n, s.label]));
    const screenField = field('Bildschirmgröße', el('small', {}, 'Danach richten sich die Plätze'), screen);
    const deckHint = el('p', { class: 'dlg-text' }, 'Das Deck passt sich jedem Bildschirm selbst an, vom Handy bis zum PC.');
    const showScreen = () => {
      const on = sized(content.value);
      screenField.hidden = !on;
      deckHint.hidden = on;
    };
    content.addEventListener('change', showScreen);
    showScreen();
    let typed = false;
    name.addEventListener('input', () => (typed = true));
    for (const s of [content, screen]) s.addEventListener('change', () => typed || (name.value = suggest(templates[content.value]?.name ?? screens[screen.value].name)));
    const values = () => filled(name) && { name: name.value.trim(), width: screens[screen.value].width, content: content.value };
    const { failed, onEnter, foot } = submitParts(finish, 'Anlegen', values, submit);
    name.addEventListener('keydown', onEnter);
    return {
      body: [field('Name', null, name), field('Inhalt', null, content), screenField, deckHint, failed],
      foot,
    };
  });
}

/** Sicherheitsabfrage: true nur bei Klick auf okLabel. */
export async function confirmDialog(text, okLabel) {
  const ok = await openDialog({ idx: '!', title: 'Bitte bestätigen' }, (finish) => ({
    body: el('p', { class: 'dlg-text' }, text),
    foot: [cancelBtn(finish), button(okLabel, { variant: 'primary', onclick: () => finish(true) })],
  }));
  return ok === true;
}

/**
 * Vor dem Verlassen der Seite: true nur bei „Verwerfen“. Liegt über einem offenen Dialog, dessen Eingaben bleiben also erhalten.
 * signal schließt die Frage, wenn sie sich erledigt hat.
 */
export async function leaveDialog(signal) {
  const leave = await openDialog({ idx: '!', title: 'Änderungen verwerfen?', over: true }, (finish, dlg) => {
    signal.addEventListener('abort', () => dlg.close(), { once: true });
    return {
      body: el('p', { class: 'dlg-text' }, 'Deine Änderungen am Layout sind noch nicht gespeichert. Beim Verwerfen gehen sie verloren.'),
      foot: [
        button('Weiter bearbeiten', { onclick: () => finish(false) }),
        button('Verwerfen', { variant: 'primary', onclick: () => finish(true) }),
      ],
    };
  });
  return leave === true;
}
