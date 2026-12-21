import { el, icon, panel, button } from '/ui.js';

const ALERT_MS = 6000;
const AFTER_TOUCH_MS = 1000; // so lange bleibt die Meldung nach dem Loslassen mindestens: Der Klick kommt erst danach
const HELD_MAX_MS = 15000; // länger hält kein Zeiger die Meldung fest (sein Loslassen kann verloren gehen)
const LOG_MAX = 12;

/**
 * Rückmeldung an den Nutzer: schwebende Meldung und Log-Panel mit den letzten Eingaben.
 * onUncover: Unter einem Zeiger, der auf der Meldung lag, liegt jetzt die Fläche. Der nächste Klick gilt keinem Knopf.
 */
export function createFeedback({ onUncover }) {
  let alertTimer = null;
  let timeLeft = null; // ms bis zum Ausblenden, null: bleibt stehen
  let countingSince = 0;
  const pressed = new Set(); // Zeiger, die auf der Meldung aufgesetzt wurden und noch unten sind
  const held = new Set(); // davon die, die sie gerade festhalten
  const off = new AbortController();
  const alertText = el('p');
  const alertEl = el(
    'div',
    { class: 'alert ctl-alert', role: 'alert', hidden: true },
    icon('edge'),
    alertText,
    button('Meldung schließen', { variant: 'ghost', iconName: 'x', iconOnly: true, onclick: closeAlert }),
  );
  const floating = el('span', { hidden: true }); // hält den Platz der Meldung, solange sie an der Leiste hängt
  const logList = el('ul', { class: 'log', hidden: true });
  const logEmpty = el('p', { class: 'panel-body empty' }, 'Noch keine Eingaben.');
  const logEl = panel({ idx: 'LOG', title: 'Rückmeldung', id: 'h-controls-log' }, logList, logEmpty);

  /** Steht eine Meldung da, die nur der Nutzer schließt (autoHide: false)? */
  const isSticky = () => !alertEl.hidden && timeLeft === null;

  function hideAlert() {
    clearTimeout(alertTimer);
    held.clear();
    alertEl.hidden = true;
  }

  function closeAlert() {
    hideAlert();
    onUncover(); // Doppeltipp: Der zweite träfe sonst den Knopf darunter
  }

  /** Zeit zum Ausblenden (neu) starten. Solange ein Zeiger auf der Meldung liegt, steht sie still. */
  function startTimer() {
    clearTimeout(alertTimer);
    if (timeLeft === null) return;
    countingSince = performance.now();
    alertTimer = setTimeout(hideAlert, held.size ? HELD_MAX_MS : timeLeft);
  }

  function onDown(e) {
    letGo(e.pointerId); // derselbe Zeiger kann nicht zweimal unten sein: Das Loslassen ging verloren
    if (!alertEl.contains(e.target)) return;
    if (!held.size && timeLeft !== null) timeLeft = Math.max(AFTER_TOUCH_MS, timeLeft - (performance.now() - countingSince));
    pressed.add(e.pointerId);
    held.add(e.pointerId);
    startTimer();
  }
  function onUp(e) {
    // Die Meldung kann unter dem Finger verschwunden oder durch eine kleinere ersetzt sein
    if (pressed.has(e.pointerId) && !alertEl.contains(document.elementFromPoint(e.clientX, e.clientY))) onUncover();
    letGo(e.pointerId);
  }
  function letGo(pointerId) {
    pressed.delete(pointerId);
    if (held.delete(pointerId) && !held.size) startTimer();
  }
  window.addEventListener('pointerdown', onDown, { capture: true, signal: off.signal });
  window.addEventListener('pointerup', onUp, { capture: true, signal: off.signal });
  window.addEventListener('pointercancel', onUp, { capture: true, signal: off.signal });

  /** Fehlermeldung zeigen. title: optional fett davor (z. B. Button-Name). autoHide: nach ALERT_MS ausblenden. info: Hinweis statt Fehler. */
  function showAlert(text, { title, autoHide = true, info = false } = {}) {
    alertText.replaceChildren(...(title ? [el('b', {}, title), ' '] : []), text);
    alertEl.classList.toggle('is-info', info);
    alertEl.setAttribute('role', info ? 'status' : 'alert');
    alertEl.hidden = false;
    timeLeft = autoHide ? ALERT_MS : null;
    startTimer();
  }

  /** Fehler, der stehen bleibt, bis er geschlossen wird. */
  const showError = (err, title) => showAlert(err.message || String(err), { title, autoHide: false });

  /** Beim Bearbeiten hängt die Meldung unter der klebenden Leiste, sonst verdeckte sie dort „Abbrechen“ und „Fertig“. null: wieder schwebend. */
  function dock(bar) {
    if (bar && !bar.contains(alertEl)) {
      alertEl.replaceWith(floating);
      bar.append(alertEl);
    } else if (!bar && floating.isConnected) {
      floating.replaceWith(alertEl);
    }
  }

  /** Eintrag oben ins Log. */
  function add(label, keySpec, ok) {
    const time = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    logList.prepend(
      el(
        'li',
        {},
        el('time', {}, time),
        el('span', {}, label, keySpec ? el('kbd', {}, keySpec) : null),
        el('span', { class: `st ${ok ? 'ok' : 'bad'}` }, ok ? 'Gesendet' : 'Fehler'),
      ),
    );
    while (logList.children.length > LOG_MAX) logList.lastElementChild.remove();
    logList.hidden = false;
    logEmpty.hidden = true;
  }

  function destroy() {
    clearTimeout(alertTimer);
    off.abort();
  }

  return { alertEl, logEl, add, showAlert, showError, hideAlert, isSticky, dock, destroy };
}
