// "Halten solange gedrückt": misst, wie lange eine Kachel gedrückt war. Reine Zustandsmaschine: kein DOM, kein Netz, kein Timer.
// Wer sie benutzt, sendet genau dann einen Druck, wenn up() etwas liefert: press { id, preset, ms }.

/** Grenzen der Haltezeit in ms, gleich denen des Servers (HOLD_MS in deckLayout.ts). */
export const HOLD_LIMITS = { min: 50, max: 10000 };

/**
 * Höchstens ein Druck zur gleichen Zeit. pointer: pointerId des Zeigers, bei der Tastatur z. B. "key".
 *   down(id, pointer)  beginnt; false, wenn schon einer läuft (zweiter Finger, Tastenwiederholung)
 *   up(pointer)        beendet: { id, ms } zum Senden, sonst null (anderer Zeiger, abgebrochen, schon gesendet)
 *   cancel(pointer?)   verwirft, es wird nichts gesendet: weggerutscht, pointercancel, Fokus verloren, Seite oder Layout gewechselt,
 *                      Dialog, Verbindung weg. Ohne pointer gilt es für jeden.
 *   active()           { id, ms } des laufenden Drucks, sonst null (Anzeige; solange kein automatischer Seitenwechsel)
 */
export function createHold({ now = () => performance.now() } = {}) {
  let held = null; // { id, pointer, since }
  const elapsed = () => Math.round(Math.min(HOLD_LIMITS.max, Math.max(HOLD_LIMITS.min, now() - held.since)));

  return {
    down(id, pointer) {
      if (held) return false;
      held = { id, pointer, since: now() };
      return true;
    },
    up(pointer) {
      if (!held || held.pointer !== pointer) return null;
      const done = { id: held.id, ms: elapsed() };
      held = null;
      return done;
    },
    cancel(pointer) {
      if (held && (pointer === undefined || held.pointer === pointer)) held = null;
    },
    active: () => (held ? { id: held.id, ms: elapsed() } : null),
  };
}
