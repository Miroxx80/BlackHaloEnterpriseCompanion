/**
 * Schutz gegen Tastendruck nach dem Bearbeiten: Ein Finger (oder Mausknopf), der dabei aufgesetzt wurde, löst auch
 * nach dem Ende des Modus nichts aus, und danach noch so lange nicht (der Klick kommt erst nach dem Loslassen).
 * Ebenso lange gilt die Sperre ab dem Ende des Modus: Das Speichern kann länger dauern als die Sperre ab dem Loslassen.
 */
const LOCK_AFTER_MS = 600;
/** Ein so lange gehaltener Zeiger ohne Loslassen gilt als verloren (kein Klick mehr zu erwarten). */
const LOCK_STALE_MS = 15000;

/** Sperre für Finger und Mausknöpfe, die beim Bearbeiten aufgesetzt wurden. release() beim Ende des Bearbeitens aufrufen. */
export function createPressLock({ isEditing, target = window, now = () => performance.now() }) {
  const lockedPointers = new Map(); // pointerId -> Zeitpunkt des Aufsetzens
  let lockUntil = 0;
  const onLockDown = (e) => {
    if (isEditing()) lockedPointers.set(e.pointerId, now());
    else lockedPointers.delete(e.pointerId); // derselbe Zeiger kann nicht zweimal unten sein: alter Eintrag ist erledigt
  };
  const onLockUp = (e) => {
    if (lockedPointers.delete(e.pointerId)) lockUntil = now() + LOCK_AFTER_MS;
  };
  target.addEventListener('pointerdown', onLockDown, true);
  target.addEventListener('pointerup', onLockUp, true);
  target.addEventListener('pointercancel', onLockUp, true);

  return {
    locked() {
      const t0 = now();
      for (const [id, t] of lockedPointers) if (t0 - t > LOCK_STALE_MS) lockedPointers.delete(id);
      return lockedPointers.size > 0 || t0 < lockUntil;
    },
    /** Ab jetzt ms lang keine Drücke, eine längere Sperre bleibt. */
    release(ms = LOCK_AFTER_MS) {
      lockUntil = Math.max(lockUntil, now() + ms);
    },
    destroy() {
      target.removeEventListener('pointerdown', onLockDown, true);
      target.removeEventListener('pointerup', onLockUp, true);
      target.removeEventListener('pointercancel', onLockUp, true);
    },
  };
}
