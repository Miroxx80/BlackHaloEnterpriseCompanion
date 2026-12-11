/**
 * Nachfrage des Browsers beim Neuladen und Schließen. Angemeldet ist sie nur, solange es ungespeicherte Änderungen gibt:
 * Sonst bremste sie jedes Neuladen, und die Desktop-App fragte beim Schließen ihres Fensters unnötig nach (siehe desktop/window.ts).
 */
export function createUnloadGuard(target = window) {
  let released = false;
  const ask = (e) => {
    e.preventDefault();
    e.returnValue = true; // ältere Browser
  };

  function set(on) {
    if (on && !released) target.addEventListener('beforeunload', ask);
    else target.removeEventListener('beforeunload', ask);
  }

  return {
    set,
    /** Endgültig abmelden, z. B. bevor die Seite sich selbst neu lädt. */
    release() {
      released = true;
      set(false);
    },
  };
}
