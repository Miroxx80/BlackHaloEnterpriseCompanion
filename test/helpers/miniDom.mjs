// Kleinstes DOM für Tests der Oberfläche: Elemente, Ereignisse mit Capture/Bubbling und AbortSignal, einfache Selektoren, eigene Uhr.
// Kein Layout, kein CSS, innerHTML bleibt Text. Nachgebaut ist, was ein Browser aus Zeigern und Tasten macht (tap, keyDown, keyUp).
import * as nodeModule from 'node:module';

const { registerHooks } = nodeModule; // fehlt in älteren Node-Versionen
const WEB = new URL('../../web/', import.meta.url);
registerHooks?.({ resolve: (s, c, next) => (s === '/ui.js' || s === '/icons.js' ? { url: new URL(s.slice(1), WEB).href, shortCircuit: true } : next(s, c)) });
export const skip = registerHooks ? false : 'node:module ohne registerHooks';

let document;
let window;
let screen = { w: 1280, h: 700 };

// ---------- Ereignisse ----------
class Target {
  #on = [];
  addEventListener(type, fn, options = {}) {
    const { capture = false, signal, once = false } = typeof options === 'boolean' ? { capture: options } : options;
    if (signal?.aborted) return;
    const entry = { type, fn, capture, once };
    this.#on.push(entry);
    signal?.addEventListener('abort', () => this.#drop(entry));
  }
  removeEventListener(type, fn) {
    this.#on = this.#on.filter((e) => e.type !== type || e.fn !== fn);
  }
  #drop(entry) {
    this.#on = this.#on.filter((e) => e !== entry);
  }
  get listenerCount() {
    return this.#on.length;
  }
  run(event, capture) {
    for (const e of [...this.#on]) {
      if (e.type !== event.type || e.capture !== capture) continue;
      if (e.once) this.#drop(e);
      e.fn.call(this, event);
    }
  }
  dispatchEvent(event) {
    event.target = this;
    event.defaultPrevented = false;
    event.preventDefault = () => (event.defaultPrevented = true);
    event.stopPropagation = () => (event.stopped = true);
    const path = [];
    for (let n = this.parentNode; n; n = n.parentNode) path.push(n);
    if (this === document || path.at(-1) === document) path.push(window);
    const steps = [...path.toReversed().map((n) => [n, true]), [this, true], [this, false], ...path.map((n) => [n, false])];
    for (const [n, capture] of steps) if (!event.stopped) n.run(event, capture);
    return !event.defaultPrevented;
  }
}

// ---------- Selektoren: Liste, Nachfahren, tag .klasse #id [attr] [attr="x"] :not(...) ----------
function splitOutside(text, separator) {
  const parts = [''];
  let depth = 0;
  for (const ch of text) {
    if ('(['.includes(ch)) depth++;
    if (')]'.includes(ch)) depth--;
    if (ch === separator && !depth) parts.push('');
    else parts[parts.length - 1] += ch;
  }
  return parts.map((p) => p.trim()).filter(Boolean);
}
const PART = /^(?:([\w-]+|\*)|\.([\w-]+)|#([\w-]+)|\[([\w-]+)(?:="?([^"\]]*)"?)?\]|:not\((.*)\))/;
function fits(node, compound) {
  for (let rest = compound; rest;) {
    const m = PART.exec(rest);
    if (!m) throw new Error(`miniDom kann den Selektor nicht: ${compound}`);
    const [all, tag, cls, id, attr, value, not] = m;
    if (tag && tag !== '*' && node.localName !== tag) return false;
    if (cls && !node.classList.contains(cls)) return false;
    if (id && node.getAttribute('id') !== id) return false;
    if (attr && (!node.hasAttribute(attr) || (value !== undefined && node.getAttribute(attr) !== value))) return false;
    if (not && node.matches(not)) return false;
    rest = rest.slice(all.length);
  }
  return true;
}

// ---------- Knoten ----------
class Node extends Target {
  parentNode = null;
  childNodes = [];
  get parentElement() {
    return this.parentNode instanceof Element ? this.parentNode : null;
  }
  get isConnected() {
    return this === document || Boolean(this.parentNode?.isConnected);
  }
  contains(other) {
    for (let n = other; n; n = n.parentNode) if (n === this) return true;
    return false;
  }
  get textContent() {
    return this.childNodes.map((n) => n.textContent).join('');
  }
  set textContent(text) {
    this.replaceChildren(String(text));
  }
  #insert(at, nodes) {
    const list = nodes.map((n) => (n instanceof Node ? n : new Text(n)));
    const next = this.childNodes[at];
    for (const n of list) n.remove();
    this.childNodes.splice(next ? this.childNodes.indexOf(next) : this.childNodes.length, 0, ...list);
    for (const n of list) n.parentNode = this;
  }
  append(...nodes) {
    this.#insert(this.childNodes.length, nodes);
  }
  prepend(...nodes) {
    this.#insert(0, nodes);
  }
  before(...nodes) {
    this.parentNode?.#insert(this.parentNode.childNodes.indexOf(this), nodes);
  }
  after(...nodes) {
    this.parentNode?.#insert(this.parentNode.childNodes.indexOf(this) + 1, nodes);
  }
  replaceWith(...nodes) {
    this.before(...nodes);
    this.remove();
  }
  replaceChildren(...nodes) {
    for (const n of [...this.childNodes]) n.remove();
    this.append(...nodes);
  }
  remove() {
    if (!this.parentNode) return;
    if (this.contains(document.activeElement)) document.activeElement = document.body;
    this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this), 1);
    this.parentNode = null;
  }
}
class Text extends Node {
  constructor(text) {
    super();
    this.data = String(text);
  }
  get textContent() {
    return this.data;
  }
}
class Style {
  setProperty(name, value) {
    this[name] = value;
  }
}
const kebab = (key) => `data-${String(key).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;

class Element extends Node {
  #attrs = new Map();
  #html = '';
  style = new Style();
  scrollTop = 0;
  scrollHeight = 0;
  offsetWidth = 100;
  constructor(name) {
    super();
    this.localName = name;
    this.dataset = new Proxy({}, {
      get: (_, key) => this.getAttribute(kebab(key)) ?? undefined,
      set: (_, key, value) => {
        this.setAttribute(kebab(key), value);
        return true;
      },
    });
    const list = () => this.className.split(/\s+/).filter(Boolean);
    const write = (names) => (this.className = [...new Set(names)].join(' '));
    this.classList = {
      contains: (c) => list().includes(c),
      add: (...c) => write([...list(), ...c]),
      remove: (...c) => write(list().filter((x) => !c.includes(x))),
      toggle(c, on = !this.contains(c)) {
        if (on) this.add(c);
        else this.remove(c);
        return on;
      },
    };
  }
  setAttribute(name, value) {
    this.#attrs.set(name, String(value));
  }
  getAttribute(name) {
    return this.#attrs.get(name) ?? null;
  }
  hasAttribute(name) {
    return this.#attrs.has(name);
  }
  removeAttribute(name) {
    this.#attrs.delete(name);
  }
  get className() {
    return this.getAttribute('class') ?? '';
  }
  set className(v) {
    this.setAttribute('class', v);
  }
  get id() {
    return this.getAttribute('id') ?? '';
  }
  get value() {
    return this.getAttribute('value') ?? '';
  }
  set value(v) {
    this.setAttribute('value', v);
  }
  get hidden() {
    return this.hasAttribute('hidden');
  }
  set hidden(on) {
    if (on) this.setAttribute('hidden', '');
    else this.removeAttribute('hidden');
  }
  get innerHTML() {
    return this.#html;
  }
  set innerHTML(html) {
    this.replaceChildren();
    this.#html = html;
  }
  get children() {
    return this.childNodes.filter((n) => n instanceof Element);
  }
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  matches(selector) {
    return splitOutside(selector, ',').some((one) => {
      const chain = splitOutside(one, ' ');
      if (!fits(this, chain.pop())) return false;
      for (let n = this.parentElement; chain.length; n = n.parentElement) {
        if (!n) return false;
        if (fits(n, chain.at(-1))) chain.pop();
      }
      return true;
    });
  }
  closest(selector) {
    for (let n = this; n instanceof Element; n = n.parentNode) if (n.matches(selector)) return n;
    return null;
  }
  querySelectorAll(selector) {
    return this.children.flatMap((c) => [...(c.matches(selector) ? [c] : []), ...c.querySelectorAll(selector)]);
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  /** Im Dokument und nicht ausgeblendet. */
  get shown() {
    for (let n = this; n instanceof Element; n = n.parentNode) if (n.hidden) return false;
    return this.isConnected;
  }
  get clientWidth() {
    return this.shown ? screen.w : 0;
  }
  get clientHeight() {
    return this.shown ? screen.h : 0;
  }
  /** Jeder Knopf ist 100 x 100 px groß und liegt bei (0, 0), alles andere ist so breit wie der Bildschirm. */
  getBoundingClientRect() {
    const width = !this.shown ? 0 : this.localName === 'button' ? 100 : screen.w;
    return { left: 0, top: 0, right: width, bottom: 100, width, height: 100 };
  }
  getClientRects() {
    return this.shown ? [this.getBoundingClientRect()] : [];
  }
  scrollIntoView() {}
  focus() {
    if (document.activeElement === this) return;
    document.activeElement.blur();
    document.activeElement = this;
  }
  blur() {
    if (document.activeElement !== this || this === document.body) return;
    this.dispatchEvent({ type: 'focusout' });
    document.activeElement = document.body;
  }
  click() {
    this.dispatchEvent({ type: 'click', detail: 0 });
  }
}

// ---------- Uhr ----------
let clock = 0;
let nextTimer = 1;
const timers = new Map();
const starter = (every) => (fn, ms = 0) => {
  timers.set(nextTimer, { fn, at: clock + ms, every: every ? ms : null });
  return nextTimer++;
};
const stop = (id) => void timers.delete(id);
/** Zeit vergehen lassen. */
export function tick(ms) {
  const end = clock + ms;
  for (;;) {
    const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
    if (!due) break;
    const [id, t] = due;
    clock = Math.max(clock, t.at);
    if (t.every === null) timers.delete(id);
    else t.at += t.every;
    t.fn();
  }
  clock = end;
}
export const openTimers = () => timers.size;
/** Wartende Antworten ankommen lassen (unabhängig von der Uhr). */
export async function settled() {
  for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
}

// ---------- Umgebung ----------
function storage() {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, String(v)), removeItem: (k) => void data.delete(k) };
}

/** Frisches DOM als globale Umgebung, restore() stellt die alte wieder her. wakes: angeforderte Wake Locks. */
export function setupDom() {
  timers.clear();
  screen = { w: 1280, h: 700 };
  document = new Element('#document');
  const html = new Element('html');
  const body = new Element('body');
  Object.defineProperty(document, 'hidden', { value: false, writable: true });
  Object.assign(document, {
    documentElement: html, body, activeElement: body, fullscreenElement: null, elementFromPoint: () => null,
    createElement: (n) => new Element(n), createElementNS: (_, n) => new Element(n), createTextNode: (t) => new Text(t),
  });
  document.append(html);
  html.append(body);
  window = new Target();
  const observers = [];
  const wakes = [];

  class Observer {
    constructor(fn) {
      Object.assign(this, { fn, on: false });
      observers.push(this);
    }
    observe() {
      this.on = true;
    }
    disconnect() {
      this.on = false;
    }
  }
  async function request() {
    const lock = new Target();
    lock.released = false;
    lock.release = async () => {
      lock.released = true;
      lock.run({ type: 'release' }, false);
    };
    wakes.push(lock);
    return lock;
  }

  const globals = {
    document, window, Node, ResizeObserver: Observer, localStorage: storage(), sessionStorage: storage(), CSS: { escape: (s) => s }, navigator: { wakeLock: { request } },
    location: { reloads: 0, reload() { this.reloads++; } }, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    setTimeout: starter(false), clearTimeout: stop, setInterval: starter(true), clearInterval: stop,
  };
  const before = Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  Object.defineProperty(performance, 'now', { value: () => clock, configurable: true, writable: true }); // verdeckt die des Prototyps
  return {
    window, document, observers, wakes,
    resize(w, h) {
      screen = { w, h };
      for (const o of observers) if (o.on) o.fn();
    },
    restore() {
      for (const [name, desc] of before) {
        if (desc) Object.defineProperty(globalThis, name, desc);
        else delete globalThis[name];
      }
      delete performance.now;
    },
  };
}

// ---------- Bedienung, wie sie im Browser ankommt ----------
const pointer = (type) => (target, { pointerType = 'mouse', pointerId = 1, isPrimary = true, x = 50, y = 50 } = {}) => (
  target.dispatchEvent({ type, pointerType, pointerId, isPrimary, button: 0, clientX: x, clientY: y }));
export const pointerDown = pointer('pointerdown');
export const pointerMove = pointer('pointermove');
export const pointerCancel = pointer('pointercancel');
/** Loslassen. click: ob der Browser danach einen Klick schickt. */
export function pointerUp(target, { click = true, ...o } = {}) {
  pointer('pointerup')(target, o);
  if (click && target.localName === 'button') target.dispatchEvent({ type: 'click', detail: 1 });
}
export function tap(target, o) {
  pointerDown(target, o);
  pointerUp(target, o);
}
let spaceOn = null;
/** Enter klickt beim Drücken und bei jeder Wiederholung, die Leertaste erst beim Loslassen. */
export function keyDown(target, key, repeat = false) {
  if (!target.dispatchEvent({ type: 'keydown', key, repeat }) || target.localName !== 'button') return;
  if (key === 'Enter') target.click();
  if (key === ' ') spaceOn = target;
}
export function keyUp(target, key) {
  const ok = target.dispatchEvent({ type: 'keyup', key });
  if (key !== ' ') return;
  if (ok && spaceOn === target) target.click();
  spaceOn = null;
}
