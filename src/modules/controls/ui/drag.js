// Knöpfe im Bearbeitungsmodus per Pointer-Events ziehen, auch in andere Gruppen.
// Maus: ganze Kachel; Touch/Stift: nur am Griff, damit die Seite über den Kacheln scrollbar bleibt.

const START_PX = 6;

/** onDrop(id, groupId, index): index wie placeButton (gezählt ohne den gezogenen Knopf). Liefert eine Abmelde-Funktion. */
export function attachDrag(container, onDrop) {
  let s = null; // { id, key, x, y, active, cancelled, drop }

  const unmark = () => s.drop?.mark?.classList.remove('drop-before', 'drop-after');
  /** Abbruch und Ende: Markierung und Ziehzustand zurücknehmen. */
  const clean = () => {
    unmark();
    s.key.classList.remove('dragging');
  };

  /** Ziel unter dem Zeiger: vor/hinter einem Knopf (nach Mittelpunkt in x) oder ans Ende einer Gruppe. */
  function dropAt(x, y) {
    const hit = document.elementFromPoint(x, y);
    const list = hit?.closest('.keys[data-group]');
    if (!list || !container.contains(list)) return null;
    const ids = [...list.querySelectorAll('.key[data-id]')].map((k) => k.dataset.id).filter((id) => id !== s.id);
    const over = hit.closest('.key[data-id]');
    if (over && over !== s.key) {
      const r = over.getBoundingClientRect();
      const after = x > r.left + r.width / 2;
      return { groupId: list.dataset.group, index: ids.indexOf(over.dataset.id) + (after ? 1 : 0), mark: over, after };
    }
    if (over) return null; // über sich selbst
    return { groupId: list.dataset.group, index: ids.length, mark: list.querySelector('.k-add'), after: false };
  }

  function down(e) {
    const key = e.target.closest('.key[data-id]');
    if (!key || !e.isPrimary || e.button !== 0 || (e.pointerType !== 'mouse' && !e.target.closest('.grip'))) return;
    s = { id: key.dataset.id, key, x: e.clientX, y: e.clientY, active: false, drop: null };
    key.setPointerCapture(e.pointerId);
  }

  function move(e) {
    if (!s || s.cancelled) return;
    if (!s.active) {
      if (Math.hypot(e.clientX - s.x, e.clientY - s.y) < START_PX) return;
      s.active = true;
      s.key.classList.add('dragging');
    }
    unmark();
    s.drop = dropAt(e.clientX, e.clientY);
    s.drop?.mark?.classList.add(s.drop.after ? 'drop-after' : 'drop-before');
  }

  function end(e) {
    if (!s) return;
    const { id, active, drop } = s;
    clean();
    s = null;
    if (!active) return;
    // Der Klick nach dem Ziehen soll keinen Dialog öffnen
    const eat = (ev) => (ev.stopPropagation(), ev.preventDefault());
    window.addEventListener('click', eat, true);
    setTimeout(() => window.removeEventListener('click', eat, true));
    if (e.type === 'pointerup' && drop) onDrop(id, drop.groupId, drop.index);
  }

  /** Escape bricht ab; das Loslassen beendet das Ziehen dann ohne Ablegen. */
  function cancel(e) {
    if (e.key !== 'Escape' || !s?.active) return;
    clean();
    s.drop = null;
    s.cancelled = true;
  }

  const events = { pointerdown: down, pointermove: move, pointerup: end, pointercancel: end, lostpointercapture: end };
  for (const [name, fn] of Object.entries(events)) container.addEventListener(name, fn);
  window.addEventListener('keydown', cancel);
  return () => {
    if (s) end({ type: 'pointercancel' });
    for (const [name, fn] of Object.entries(events)) container.removeEventListener(name, fn);
    window.removeEventListener('keydown', cancel);
  };
}
