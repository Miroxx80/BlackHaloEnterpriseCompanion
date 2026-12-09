// Dialoge des Bearbeitungsmodus. Alle bauen auf openDialog auf: <dialog class="dlg"> mit showModal(), beim Schließen entfernt.
import { el, icon, panel, button } from '/ui.js';
import { comboFromCodes, isModifierCode } from './keyCapture.js';
import { groupCode } from './layoutOps.js';

const ICONS = {
  key: 'Tastatur', gear: 'Fahrwerk', lights: 'Licht', power: 'Energie', bolt: 'Blitz', quantum: 'Quantum', scan: 'Scan', mine: 'Mining',
  shieldUp: 'Schild', exit: 'Ausstieg', door: 'Tür', target: 'Ziel', up: 'Pfeil', swap: 'Wechsel', missile: 'Rakete', ship: 'Schiff',
  gadget: 'Halterung',
};

let open = null;
/** Offenen Dialog schließen (Ergebnis wie „Abbrechen“). */
export const closeDialog = () => open?.close();

/** build(finish) liefert { body, foot }; finish(wert) schließt mit Ergebnis, sonst (Esc, Abbrechen) kommt null. */
function openDialog({ idx, title }, build) {
  return new Promise((resolve) => {
    let result = null;
    const dlg = el('dialog', { class: 'dlg', 'aria-labelledby': 'dlg-title' });
    const finish = (v) => {
      result = v;
      dlg.close();
    };
    const { body, foot } = build(finish, dlg);
    dlg.append(panel({ idx, title, id: 'dlg-title' }, el('div', { class: 'dlg-body' }, body), el('div', { class: 'dlg-foot' }, foot)));
    dlg.addEventListener('close', () => {
      dlg.remove();
      if (open === dlg) open = null;
      resolve(result);
    });
    closeDialog();
    document.body.append(dlg);
    open = dlg;
    dlg.showModal();
  });
}

const field = (label, hint, ...content) => el('div', { class: 'field' }, el('span', { class: 'field-label' }, label, hint), ...content);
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

/** Feld als (un)gültig markieren, ungültiges fokussieren; liefert ok. */
function check(input, ok) {
  input.setAttribute('aria-invalid', String(!ok));
  if (!ok) input.focus();
  return ok;
}
const filled = (input) => check(input, input.value.trim() !== '');
/** Format wie in layout.ts; ob die Aktion gesperrt ist, prüft der Server beim Speichern. */
const ACTION = /^[a-z][a-z0-9_]{1,63}$/;

/** Gruppe aus Knöpfen mit aria-pressed, genau einer gedrückt. */
function pressGroup(cls, items, value, onChange) {
  const btns = items.map(([v, content, label]) =>
    el('button', { type: 'button', class: cls, 'aria-pressed': String(v === value), 'aria-label': label, title: label, 'data-v': v, onclick: () => pick(v) }, content),
  );
  function pick(v) {
    for (const b of btns) b.setAttribute('aria-pressed', String(b.dataset.v === v));
    onChange(v);
  }
  return btns;
}

/**
 * Knopf ändern/anlegen. templateKey: Taste der Vorlage (null = keine), undefined wenn der Knopf nicht in der Vorlage steht.
 * withAction: Feld „Spiel-Aktion“ zeigen (PTU); ohne bleibt ein vorhandener Wert erhalten.
 * Ergebnis: null | { remove: true } | { button, groupId, index }.
 */
export function buttonDialog({ button: b, groups, groupId, index, templateKey, withAction, isNew }) {
  return openDialog({ idx: 'KN', title: isNew ? 'Knopf anlegen' : 'Knopf ändern' }, (finish, dlg) => {
    const name = nameInput(b.label);

    // Taste: frei tippbar oder aufnehmen
    const keyInput = el('input', { class: 'input', value: b.key ?? '', placeholder: 'keine Taste', 'aria-label': 'Taste', autocapitalize: 'off', spellcheck: 'false' });
    const keyHint = el('p', { class: 'opt-msg', role: 'status' });
    const recBtn = button('Aufnehmen', { onclick: () => (held ? stopRec(prev) : startRec()) });
    let held = null; // gehaltene Modifier während der Aufnahme
    let prev = '';
    function startRec() {
      held = [];
      prev = keyInput.value;
      keyHint.textContent = '';
      Object.assign(keyInput, { value: '', placeholder: 'Taste drücken …', readOnly: true });
      keyInput.classList.add('rec');
      relabel(recBtn, 'Abbrechen');
      keyInput.focus();
    }
    function stopRec(combo) {
      held = null;
      if (combo === null) keyHint.textContent = 'Diese Taste kennt das Spiel nicht';
      Object.assign(keyInput, { value: combo ?? prev, placeholder: 'keine Taste', readOnly: false });
      keyInput.classList.remove('rec');
      relabel(recBtn, 'Aufnehmen');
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
    keyInput.addEventListener('blur', () => held && stopRec(prev));
    // Der Klick auf „Abbrechen“ nimmt dem Feld den Fokus nicht, sonst startet er die Aufnahme neu
    recBtn.addEventListener('mousedown', (e) => e.preventDefault());

    // Spiel-Aktion (nur PTU)
    const actionInput = el('input', { class: 'input', value: b.action ?? '', placeholder: 'keine Aktion', maxlength: 64, 'aria-label': 'Spiel-Aktion', autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false' });
    const actionHint = el('p', { class: 'opt-msg', role: 'status' });
    /** Leer ist erlaubt (keine Aktion). */
    function actionOk() {
      const value = actionInput.value.trim();
      const ok = check(actionInput, !value || ACTION.test(value));
      actionHint.textContent = ok ? '' : 'Nur Kleinbuchstaben, Ziffern und _ (2 bis 64 Zeichen, vorn ein Buchstabe), z. B. v_lights';
      return ok;
    }

    // Auslösen: Tippen oder Halten
    const holdInput = el('input', { class: 'input', type: 'number', step: 0.1, min: 0.1, max: 10, value: (b.hold ?? 1000) / 1000, 'aria-label': 'Haltedauer in Sekunden' });
    const holdWrap = el('label', { class: 'unit', 'data-unit': 's', hidden: !b.hold }, holdInput);
    let mode = b.hold ? 'hold' : 'tap';
    const seg = el('div', { class: 'seg', role: 'group', 'aria-label': 'Auslösen' },
      pressGroup('seg-btn', [['tap', 'Tippen', 'Tippen'], ['hold', 'Halten', 'Halten']], mode, (v) => {
        mode = v;
        holdWrap.hidden = v !== 'hold';
      }),
    );

    // Symbol
    let iconName = b.icon ?? 'key';
    const icons = el('div', { class: 'icon-picks', role: 'group', 'aria-label': 'Symbol' },
      pressGroup('icon-pick', Object.entries(ICONS).map(([n, label]) => [n, icon(n, 's'), label]), iconName, (v) => (iconName = v)),
    );

    // Position: Tastatur-Alternative zum Ziehen
    let gid = groupId;
    let pos = index;
    const size = () => groups.find((g) => g.id === gid).buttons.filter((x) => x.id !== b.id).length + 1;
    const posText = el('small', { 'aria-live': 'polite' });
    const showPos = () => (posText.textContent = `Platz ${pos + 1} von ${size()}`);
    const groupSel = el('select', { class: 'select', 'aria-label': 'Gruppe', onchange: () => ((gid = groupSel.value), (pos = size() - 1), showPos()) },
      groups.map((g) => el('option', { value: g.id, selected: g.id === groupId }, g.label)),
    );
    const step = (d) => () => ((pos = Math.max(0, Math.min(size() - 1, pos + d))), showPos());
    showPos();

    const apply = () => {
      if (held) stopRec(prev); // laufende Aufnahme: bisherige Taste behalten statt sie zu leeren
      const sec = holdInput.valueAsNumber;
      if (!filled(name) || (mode === 'hold' && !check(holdInput, sec >= 0.1 && sec <= 10))) return;
      if (withAction && !actionOk()) return;
      const { id, state, guarded, note } = b;
      const action = withAction ? actionInput.value.trim() || undefined : b.action;
      const key = keyInput.value.trim() || undefined;
      const hold = mode === 'hold' ? Math.round(sec * 1000) : undefined;
      finish({ button: { id, label: name.value.trim(), key, hold, icon: iconName, guarded, note, action, state }, groupId: gid, index: pos });
    };
    return {
      body: [
        field('Name', null, name),
        field('Taste', templateKey !== undefined ? el('small', {}, `Standard: ${templateKey ?? 'keine'}`) : null, el('div', { class: 'dlg-two' }, keyInput, recBtn), keyHint),
        withAction ? field('Spiel-Aktion', el('small', {}, 'Optional, nötig für Treiber „game-action“'), actionInput, actionHint) : null,
        field('Auslösen', el('small', {}, 'Halten: 0,1–10 s'), seg, holdWrap),
        field('Symbol', null, icons),
        field('Position', posText, el('div', { class: 'dlg-two' }, groupSel,
          button('Nach vorn', { onclick: step(-1) }),
          button('Nach hinten', { onclick: step(1) }),
        )),
      ],
      foot: [isNew ? null : deleteBtn(finish), cancelBtn(finish), button('Übernehmen', { variant: 'primary', iconName: 'check', onclick: apply })],
    };
  });
}

/** Gruppe ändern/anlegen. Ergebnis: null | { remove: true } | { label, code }. */
export function groupDialog({ group, isNew }) {
  return openDialog({ idx: 'GR', title: isNew ? 'Gruppe anlegen' : 'Gruppe ändern' }, (finish) => {
    let codeTouched = !isNew;
    const name = nameInput(group.label);
    const code = el('input', { class: 'input', value: group.code ?? groupCode(group.label), maxlength: 3, 'aria-label': 'Kürzel', autocapitalize: 'characters' });
    name.addEventListener('input', () => codeTouched || (code.value = groupCode(name.value)));
    code.addEventListener('input', () => {
      codeTouched = true;
      code.value = code.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    });
    const apply = () => {
      if (filled(name) && check(code, code.value.length >= 2)) finish({ label: name.value.trim(), code: code.value });
    };
    return {
      body: [field('Name', null, name), field('Kürzel', el('small', {}, '2–3 Zeichen, A–Z und 0–9'), code)],
      foot: [isNew ? null : deleteBtn(finish), cancelBtn(finish), button('Übernehmen', { variant: 'primary', iconName: 'check', onclick: apply })],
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
