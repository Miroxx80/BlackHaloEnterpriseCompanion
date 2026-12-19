// Elemente der Fläche mit dem Zeiger verschieben und in der Größe ändern. Wo sie landen, rechnet items.js (dropPlan).
// Maus: ganze Kachel bzw. Titelleiste; Finger und Stift: nur am Griff, damit die Seite über den Kacheln scrollbar bleibt.

const START_PX = 6;
const EDGE_PX = 60; // so nah am Rand scrollt die Seite mit
const SCROLL_PX_S = 600; // höchstens, direkt am Rand
const CLICK_MS = 100; // so lange kann der Klick nach dem Loslassen noch kommen

/** Der Klick nach dem Ziehen soll keinen Dialog öffnen. */
function swallowClick() {
  const off = new AbortController();
  const stop = () => off.abort();
  window.addEventListener('click', (e) => {
    e.stopPropagation();
    e.preventDefault();
    stop();
  }, { capture: true, signal: off.signal });
  window.addEventListener('pointerdown', stop, { capture: true, signal: off.signal });
  setTimeout(stop, CLICK_MS);
}

/** Tiefe im Randstreifen von -1 bis 1, aber nur, wenn seit dem Anfassen dorthin gezogen wurde. */
function pull(at, from, low, high) {
  const depth = at < low + EDGE_PX ? at - low - EDGE_PX : Math.max(0, at - high + EDGE_PX);
  return Math.sign(depth) === Math.sign(at - from) ? Math.max(-1, Math.min(1, depth / EDGE_PX)) : 0;
}

/**
 * ref wie in items.js, kind 'move' | 'size', grab: Abstand des Zeigers zur linken oberen bzw. rechten unteren Ecke,
 * point: Zeiger auf der Fläche. topEdge() und bottomEdge() begrenzen, was zwischen Leisten oben und unten von der Fläche zu sehen ist.
 * Liefert cancel() zum Abbrechen von laufendem Ziehen und stop() für das Ende des Bearbeitens.
 */
export function attachDrag(el, { canStart, toCanvas, topEdge, bottomEdge, onPreview, onDrop, onCancel }) {
  let s = null; // Geste vom Aufsetzen bis zum Loslassen; state: 'down' | 'drag' | 'cancelled'

  function onDown(e) {
    if (!e.isPrimary) return;
    stop();
    if (e.button !== 0 || !canStart()) return;
    const tile = e.target.closest('.tile');
    const kind = e.target.closest('.sizer') ? 'size' : 'move';
    const handle = e.pointerType === 'mouse' ? '.tile-button, .tile-gauge, .panel-head' : '.grip';
    if (!tile || (kind === 'move' && (!e.target.closest(handle) || e.target.closest('button:not(.key, .ctl-gauge)')))) return;

    const [type, id] = tile.dataset.ref.split(':');
    const rect = tile.getBoundingClientRect();
    const corner = kind === 'size' ? toCanvas(rect.right, rect.bottom) : toCanvas(rect.left, rect.top);
    const point = toCanvas(e.clientX, e.clientY);
    s = {
      state: 'down', pointerId: e.pointerId, pointerType: e.pointerType, tile, kind, ref: { type, id }, grab: { x: point.x - corner.x, y: point.y - corner.y },
      fromX: e.clientX, fromY: e.clientY, x: e.clientX, y: e.clientY, scrollX: 0, scrollY: 0, off: new AbortController(),
    };
    const events = { pointerdown: onNext, pointermove: onMove, pointerup: onUp, pointercancel: onUp, lostpointercapture: onLost, keydown: onKey, blur: onBlur, scroll: preview };
    for (const [name, fn] of Object.entries(events)) window.addEventListener(name, fn, { capture: true, signal: s.off.signal });
    window.addEventListener('touchmove', onTouchMove, { capture: true, passive: false, signal: s.off.signal });
  }

  /** Neuer Druck derselben Art, egal wo: Das Loslassen ging verloren, der neue Klick zählt. Weitere Finger sind nicht primär. */
  function onNext(e) {
    if (e.isPrimary && e.pointerType === s.pointerType) stop();
  }

  function onMove(e) {
    if (e.pointerId !== s.pointerId) return;
    if (!e.buttons) return stop(); // Loslassen ging verloren
    if (s.state === 'cancelled') return;
    s.x = e.clientX;
    s.y = e.clientY;
    if (s.state === 'down') {
      if (Math.hypot(s.x - s.fromX, s.y - s.fromY) < START_PX) return;
      if (!canStart() || !s.tile.isConnected) return end(); // nicht verbunden: inzwischen neu gezeichnet
      start();
    }
    preview();
  }

  /** Sonst hält der Browser das Loslassen in Bewegung für Schwung und verschluckt den nächsten Tipp. */
  function onTouchMove(e) {
    if (s.state !== 'down' && e.cancelable) e.preventDefault();
  }

  function start() {
    s.state = 'drag';
    s.tile.setPointerCapture(s.pointerId); // meldet auch Bewegung und Loslassen außerhalb des Fensters
    s.tile.classList.add('dragging', `dragging-${s.kind}`);
    s.tile.querySelector('.key, .ctl-gauge, .panel-head').focus({ preventScroll: true }); // danach geht es mit den Pfeiltasten weiter
    s.time = performance.now();
    s.frame = requestAnimationFrame(scroll);
  }

  function preview() {
    if (s.state === 'drag') onPreview(s.ref, s.kind, s.grab, toCanvas(s.x, s.y));
  }

  /** Am Rand mitscrollen: die Seite nach oben und unten, die Fläche nach links und rechts. */
  function scroll(now) {
    const { left, right } = el.getBoundingClientRect();
    const step = (SCROLL_PX_S * Math.min(50, Math.max(0, now - s.time))) / 1000;
    s.time = now;
    // Reste aufheben: Weniger als ein Pixel bewegt nichts
    s.scrollX += step * pull(s.x, s.fromX, Math.max(0, left), Math.min(window.innerWidth, right));
    s.scrollY += step * pull(s.y, s.fromY, Math.max(0, topEdge()), bottomEdge());
    const [dx, dy] = [Math.trunc(s.scrollX), Math.trunc(s.scrollY)];
    s.scrollX -= dx;
    s.scrollY -= dy;
    if (dx) el.scrollBy(dx, 0);
    if (dy) window.scrollBy(0, dy);
    if (dx || dy) preview();
    s.frame = requestAnimationFrame(scroll);
  }

  function onUp(e) {
    if (e.pointerId !== s.pointerId) return;
    if (s.state !== 'down') swallowClick();
    if (s.state !== 'drag' || e.type !== 'pointerup' || !canStart()) return stop();
    const { ref, kind, grab } = s;
    release();
    end();
    onDrop(ref, kind, grab, toCanvas(e.clientX, e.clientY));
  }

  /** Wurde die Kachel neu gezeichnet, meldet es das Dokument statt der Kachel. */
  function onLost(e) {
    if (e.target === s.tile || e.target === document) cancel();
  }

  /** Anderes Fenster im Vordergrund: Das Loslassen käme vielleicht nie an. */
  function onBlur(e) {
    if (e.target === window) cancel();
  }

  function onKey(e) {
    if (e.key !== 'Escape' || s.state !== 'drag') return;
    e.preventDefault();
    e.stopPropagation();
    cancel();
  }

  function release() {
    cancelAnimationFrame(s.frame);
    s.tile.classList.remove('dragging', `dragging-${s.kind}`);
  }

  /** Abbrechen. Die Geste läuft bis zum Loslassen weiter, damit dessen Klick nichts auslöst. */
  function cancel() {
    if (s?.state !== 'drag') return;
    release();
    s.state = 'cancelled';
    onCancel();
  }

  function end() {
    s?.off.abort();
    s = null;
  }

  /** Abbrechen, ohne auf das Loslassen zu warten. */
  function stop() {
    cancel();
    end();
  }

  el.addEventListener('pointerdown', onDown);
  return { cancel, stop };
}
