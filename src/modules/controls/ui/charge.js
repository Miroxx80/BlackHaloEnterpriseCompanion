/** Kommt so lange nach dem Vollwerden keine Rückmeldung (z. B. Nachricht verloren), verschwindet die Füllung. */
const OVERDUE_MS = 3000;

/**
 * Aufladen gehaltener Knöpfe: merkt sich je Knopf die laufende Füllung und wann sie endet. Reine Anzeige, ohne DOM.
 * show(id): Füllung von vorn zeigen, auch wenn schon eine zu sehen ist. hide(id): Füllung entfernen.
 */
export function createCharge({ show, hide, now = () => performance.now() }) {
  const fills = new Map(); // id -> { ms, since, timer }

  function stop(id) {
    const fill = fills.get(id);
    if (!fill) return;
    clearTimeout(fill.timer);
    fills.delete(id);
    hide(id);
  }

  return {
    /** Füllung (neu) beginnen. Eine laufende desselben Knopfs und ihr wartendes finish verfallen. */
    start(id, ms) {
      clearTimeout(fills.get(id)?.timer);
      fills.set(id, { ms, since: now(), timer: setTimeout(() => stop(id), ms + OVERDUE_MS) });
      show(id);
    },
    /** Druck ist fertig: hide, dann done, aber frühestens, wenn die Füllung voll ist. Ohne Füllung sofort done. */
    finish(id, done) {
      const end = () => {
        stop(id);
        done();
      };
      const fill = fills.get(id);
      const left = fill ? fill.ms - (now() - fill.since) : 0;
      if (left <= 0) return end();
      clearTimeout(fill.timer);
      fill.timer = setTimeout(end, Math.ceil(left));
    },
    /** Sofort weg, ein wartendes done kommt nicht mehr. */
    stop,
    clear() {
      for (const id of [...fills.keys()]) stop(id);
    },
    /** Stand der Füllung zum Weiterzeichnen: { ms, elapsed } oder null. */
    progress(id) {
      const fill = fills.get(id);
      return fill ? { ms: fill.ms, elapsed: Math.min(fill.ms, now() - fill.since) } : null;
    },
  };
}
