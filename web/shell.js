// Die Shell: Verbindung, Navigation und Laden der Modul-UIs. Kennt keine konkreten Module.
import { installIcons } from '/icons.js';
import { button, el, icon } from '/ui.js';
import { profileLabel } from '/profileHints.js';

installIcons();
for (const slot of document.querySelectorAll('.mark-slot')) {
  slot.replaceWith(document.getElementById('brand-mark-tpl').content.cloneNode(true));
}

const store = {
  get(k) {
    try { return localStorage.getItem(k) || ''; } catch { return ''; }
  },
  set(k, v) {
    try { localStorage.setItem(k, v); } catch { /* Speicher nicht verfügbar */ }
  },
};

// Muss zu src/core/token.ts passen: nur sichtbare ASCII-Zeichen. Alles andere würde jede Anfrage
// im Browser scheitern lassen ("non ISO-8859-1 code point") und wird deshalb verworfen.
const validToken = (t) => /^[\x21-\x7e]{1,256}$/.test(t);

const params = new URLSearchParams(location.search);
const urlToken = params.get('token');
if (urlToken !== null) {
  if (validToken(urlToken)) store.set('bh-token', urlToken);
  // Token aus der Adresszeile entfernen, damit es nicht sichtbar bleibt (Screenshots, Streams)
  params.delete('token');
  const rest = params.toString();
  history.replaceState(null, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
}
let token = store.get('bh-token');
if (token && !validToken(token)) {
  store.set('bh-token', '');
  token = '';
}

// ---- REST ----
async function request(method, path, body, rawType) {
  const headers = token ? { 'x-bh-token': token } : {};
  if (rawType) headers['content-type'] = rawType;
  else if (body !== undefined) headers['content-type'] = 'application/json';
  const payload = body === undefined ? undefined : rawType ? body : JSON.stringify(body);
  const res = await fetch(path, { method, headers, body: payload }).catch((err) => {
    // Keine Antwort vom Server. Der Text ist je Browser anders, Module erkennen es deshalb an network.
    throw Object.assign(err, { network: true });
  });
  if (res.status === 401) {
    throw Object.assign(
      new Error('Zugangsschlüssel fehlt oder ist falsch. Bitte am PC auf das Handy-Symbol klicken („Verbinden“) und den QR-Code neu scannen oder diese Seite neu laden und den Code eingeben.'),
      { auth: true },
    );
  }
  if (!res.ok) {
    // Module liefern verständliche Meldungen als { error } (z. B. Eingabefehler, HTTP 400)
    let message = `${path}: HTTP ${res.status}`;
    let data = null;
    try {
      data = await res.json();
      if (data && typeof data.error === 'string') message = data.error;
    } catch { /* keine JSON-Antwort */ }
    // body: die ganze Antwort, z. B. der aktuelle Stand bei einem Konflikt (409)
    throw Object.assign(new Error(message), { status: res.status, body: data });
  }
  return res.json();
}

const get = (path) => request('GET', path);
const post = (path, body) => request('POST', path, body ?? {});
const put = (path, body) => request('PUT', path, body ?? {});
const patch = (path, body) => request('PATCH', path, body ?? {});
const del = (path) => request('DELETE', path);
/** Rohe Daten senden (z. B. ein Bild als Blob). */
const postRaw = (path, body, contentType) => request('POST', path, body, contentType || 'application/octet-stream');

// ---- Verbindungsanzeige ----
const connState = document.querySelector('#conn .conn-state');
const connMeta = document.getElementById('conn-meta');
const pillText = document.querySelector('#conn-pill .pill-text');
let everConnected = false;

function setOnline(online) {
  // Vor dem ersten Verbindungsaufbau kein Alarm, nur "Verbinde"
  document.body.classList.toggle('offline', !online && everConnected);
  connState.textContent = online ? 'Verbunden' : everConnected ? 'Getrennt' : 'Verbinde';
  pillText.textContent = online ? 'Online' : everConnected ? 'Offline' : 'Verbinde';
}
connMeta.textContent = location.host;

// ---- Aktives Profil (LIVE/PTU) ----
let profile = null; // ResolvedProfile oder null (Hub)
const profileSubs = new Set();
const chips = [document.getElementById('profile-chip'), document.getElementById('profile-chip-top')];

function setProfile(p) {
  const next = p ?? null;
  if (JSON.stringify(next) === JSON.stringify(profile)) return;
  profile = next;
  const text = profileLabel(profile);
  for (const chip of chips) {
    chip.hidden = !profile;
    if (!profile) continue;
    chip.dataset.profile = profile.profile;
    chip.setAttribute('aria-label', `Aktives Profil: ${text}`);
    chip.replaceChildren(
      Object.assign(document.createElement('span'), { className: 'pc-short', textContent: profile.label }),
      Object.assign(document.createElement('span'), { className: 'pc-ver', textContent: profile.dataVersion }),
    );
  }
  for (const fn of profileSubs) {
    try { fn(profile); } catch (err) { console.error(err); }
  }
}

// ---- Experimentelle Funktionen (Einstellungen -> Allgemein, src/core/experimental.ts) ----
// Stand kommt mit /api/modules, core:hello und bei jeder Änderung als core:experimental (ohne Neustart).
let experimental = { enabled: false, features: [] };
const experimentalSubs = new Set();

function setExperimental(x) {
  const next = { enabled: x?.enabled === true, features: Array.isArray(x?.features) ? x.features : [] };
  if (JSON.stringify(next) === JSON.stringify(experimental)) return;
  experimental = next;
  for (const fn of experimentalSubs) {
    try { fn(experimental); } catch (err) { console.error(err); }
  }
}

// ---- WebSocket mit Auto-Reconnect ----
const listeners = new Map(); // type -> Set<fn>
/** Bei jedem (Wieder-)Verbinden aufgerufen: Module holen dann nach, was sie ohne Verbindung verpasst haben. */
const connectFns = new Set();
/** Bei jedem Abriss aufgerufen, auch nach einem gescheiterten Versuch. */
const disconnectFns = new Set();
let socket = null;
let retry = 1000;

function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  socket = new WebSocket(`${proto}://${location.host}/ws${token ? '?token=' + encodeURIComponent(token) : ''}`);
  socket.onopen = () => {
    retry = 1000;
    everConnected = true;
    setOnline(true);
    for (const fn of connectFns) {
      try { fn(); } catch (err) { console.error(err); }
    }
  };
  socket.onclose = () => {
    setOnline(false);
    for (const fn of disconnectFns) {
      try { fn(); } catch (err) { console.error(err); }
    }
    setTimeout(connect, retry);
    retry = Math.min(retry * 1.5, 5000);
  };
  socket.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.type === 'core:hello') {
      setProfile(msg.payload.profile);
      setExperimental(msg.payload.experimental);
      buildNav(msg.payload.modules);
      document.getElementById('rail-foot').textContent = `BHE-COMPANION v${msg.payload.version ?? '?'} · ${msg.payload.role}`;
      get('/api/status/update').then(showUpdateBadge).catch(() => {});
    }
    if (msg.type === 'settings:changed') setProfile(msg.payload?.current);
    if (msg.type === 'core:experimental') setExperimental(msg.payload);
    // Der Server meldet so kaputte Nachrichten und Fehler in WS-Handlern; nur für die Fehlersuche in der Konsole
    if (msg.type === 'core:error') console.warn('Server:', msg.payload?.message);
    if (msg.type === 'status:update') showUpdateBadge(msg.payload);
    for (const fn of listeners.get(msg.type) ?? []) {
      try { fn(msg.payload); } catch (err) { console.error(err); }
    }
  };
}

/** Hinweis unten in der Seitenleiste, wenn eine neue Version bereitsteht (Link zum Status, auf dem Companion oben in den Einstellungen). */
function showUpdateBadge(u) {
  const foot = document.getElementById('rail-foot');
  foot.querySelector('.upd-badge')?.remove();
  if (u?.status !== 'available') return;
  const a = document.createElement('a');
  a.className = 'upd-badge';
  a.href = '#status';
  a.textContent = `Update v${u.latest} verfügbar`;
  foot.append(a);
}

// ---- API, das jedes Modul bekommt ----
function createApi(entry, meta) {
  const { id: moduleId, subs } = entry;
  return {
    moduleId,
    /** Für den Seitenkopf: { index: '02', label: 'Mining', description: 'Mining Companion' } */
    meta,
    get,
    post,
    put,
    patch,
    del,
    postRaw,
    /**
     * API eines anderen Moduls, um dessen Inhalt hier einzubetten (nav.within). release() löst seine Anmeldungen,
     * spätestens geschieht das beim Verlassen dieser Seite.
     */
    embed(id) {
      const inner = { id, subs: [], beforeLeave: null };
      const release = () => inner.subs.splice(0).forEach((off) => off());
      subs.push(release);
      return { api: createApi(inner, metaById.get(id)), release };
    },
    /** Aktives Profil ({ profile, label, dataVersion, ... }) oder null (Hub). */
    profile: () => profile,
    /** Ruft fn bei jeder Änderung des Profils auf. Wird beim Verlassen des Moduls automatisch entfernt. */
    onProfile(fn) {
      profileSubs.add(fn);
      subs.push(() => profileSubs.delete(fn));
    },
    /** Ist die experimentelle Funktion frei (ID "<modul>.<name>")? Ohne Verbindung oder im Hub: false. */
    experimental: (id) => experimental.enabled && experimental.features.includes(id),
    /** Ruft fn({ enabled, features }) bei jeder Änderung auf (alle Geräte, ohne Neustart). Beim Verlassen entfernt. */
    onExperimental(fn) {
      experimentalSubs.add(fn);
      subs.push(() => experimentalSubs.delete(fn));
    },
    /** Sendet "<modul>:<name>". Gibt false zurück, wenn keine Verbindung besteht. */
    send(name, payload) {
      if (!socket || socket.readyState !== WebSocket.OPEN) return false;
      socket.send(JSON.stringify({ type: `${moduleId}:${name}`, payload }));
      return true;
    },
    /**
     * fn(signal) wird gefragt, bevor ein Seitenwechsel die Ansicht abbaut. Ergebnis false (auch als Promise): hier bleiben.
     * signal bricht ab, wenn sich die Frage erledigt hat (zurück auf dieser Seite, Modul abgeschaltet).
     */
    beforeLeave(fn) {
      entry.beforeLeave = fn;
    },
    /** fn bei jedem Aufbau der Verbindung (auch nach einem Abriss) aufrufen. */
    onConnect(fn) {
      connectFns.add(fn);
      subs.push(() => connectFns.delete(fn));
    },
    /** fn, sobald die Verbindung weg ist. */
    onDisconnect(fn) {
      disconnectFns.add(fn);
      subs.push(() => disconnectFns.delete(fn));
    },
    /** Hört auf "<modul>:<name>". Wird beim Verlassen des Moduls automatisch entfernt. */
    on(name, fn) {
      const type = `${moduleId}:${name}`;
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
      subs.push(() => listeners.get(type)?.delete(fn));
    },
  };
}

// ---- Navigation ----
const nav = document.getElementById('nav');
const corner = document.getElementById('corner'); // Symbole über der Verbindungsanzeige (Handy: rechts in der unteren Leiste)
const navLinks = () => document.querySelectorAll('a.nav-item, a.corner-btn');
const view = document.getElementById('view');
let current = null; // { id, cleanup, subs, beforeLeave }
let navKey = '';
let navIds = []; // alle erreichbaren Module, zuerst die im Menü
let metaById = new Map();
let hostOf = new Map(); // eingebettetes Modul -> Modul, auf dessen Seite es steht (nav.within)

let generation = 0; // jeder show()-Aufruf bekommt eine Nummer; nur der neueste darf die Ansicht ändern

async function show(id) {
  const gen = ++generation;
  const stale = () => gen !== generation;

  const prev = current;
  current = null; // sofort, damit ein zweiter Aufruf prev nicht noch einmal abbaut
  if (prev) {
    prev.subs.forEach((off) => off());
    try { await prev.cleanup?.(); } catch (err) { console.error(err); }
  }
  if (stale()) return;

  for (const a of navLinks()) {
    if (a.dataset.id === id) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  document.body.dataset.view = id ?? '';
  view.replaceChildren();
  if (!id) {
    view.innerHTML = '<p class="empty">Keine Module mit Oberfläche aktiv.</p>';
    return;
  }

  const subs = [];
  const entry = { id, cleanup: null, subs, beforeLeave: null };
  current = entry;
  // Eigener Container pro Modul: schreibt ein altes Modul verspätet hinein, landet das im Leeren
  const root = document.createElement('section');
  root.className = 'view';
  root.setAttribute('aria-labelledby', `h-${id}`);
  view.append(root);
  try {
    const m = await import(`/modules/${id}/index.js`);
    if (stale()) return;
    const cleanup = await m.mount(root, createApi(entry, metaById.get(id)));
    if (stale()) {
      // Zu spät fertig geworden: sofort wieder abbauen, ohne die neue Ansicht anzufassen
      subs.forEach((off) => off());
      try { await cleanup?.(); } catch (err) { console.error(err); }
      return;
    }
    entry.cleanup = cleanup;
  } catch (err) {
    console.error(err);
    if (stale()) return;
    const p = document.createElement('p');
    p.className = 'alert view-error';
    p.textContent = `Modul "${id}" konnte nicht angezeigt werden: ${err.message}`;
    root.replaceChildren(p);
  }
}

function buildNav(modules) {
  // Reihenfolge: nav.order (Standard 0), sonst wie vom Server (nach ID); z. B. "Dev" ganz unten.
  // Nur laufende Module: Ausgeschaltete (Einstellungen -> Allgemein) erscheinen gar nicht.
  const shown = modules.filter((m) => m.state === 'running' && m.ui && m.nav);
  // Auch für ausgeschaltete Module: #status führt dann trotzdem zu den Einstellungen (dort steht der Schalter)
  hostOf = new Map(modules.filter((m) => shown.some((h) => h.id === m.nav?.within)).map((m) => [m.id, m.nav.within]));
  const items = shown
    .filter((m) => !hostOf.has(m.id))
    .map((m, i) => ({ m, i }))
    .sort((a, b) => (a.m.nav.order ?? 0) - (b.m.nav.order ?? 0) || a.i - b.i)
    .map(({ m }) => m);
  const inMenu = items.filter((m) => m.nav.place !== 'corner');
  const inCorner = items.filter((m) => m.nav.place === 'corner');
  const key = items.map((m) => m.id).join(',');
  if (key === navKey) return; // nichts geändert (z. B. nach Reconnect)
  navKey = key;
  const metaOf = (m, index) => [m.id, { index, label: m.nav.label, description: m.nav.description ?? m.name }];
  metaById = new Map([...inMenu.map((m, i) => metaOf(m, String(i + 1).padStart(2, '0'))), ...inCorner.map((m) => metaOf(m, null))]);
  navIds = [...inMenu, ...inCorner].map((m) => m.id);
  for (const a of navLinks()) a.remove();
  for (const m of inCorner) {
    const a = document.createElement('a');
    a.className = 'corner-btn';
    a.dataset.id = m.id;
    a.href = `#${m.id}`;
    a.title = m.nav.label;
    a.setAttribute('aria-label', m.nav.label);
    if (m.id === current?.id) a.setAttribute('aria-current', 'page');
    a.append(icon(m.nav.icon ?? 'module'));
    corner.append(a);
  }
  for (const m of inMenu) {
    const meta = metaById.get(m.id);
    const a = document.createElement('a');
    a.className = 'nav-item';
    a.dataset.id = m.id;
    a.href = `#${m.id}`;
    if (m.id === current?.id) a.setAttribute('aria-current', 'page'); // bleibt gezeigt, show() läuft dann nicht
    const label = document.createElement('span');
    label.textContent = m.nav.label;
    const idx = document.createElement('span');
    idx.className = 'nav-idx';
    idx.textContent = meta.index;
    a.append(icon(m.nav.icon ?? 'module'), label, idx);
    nav.append(a);
  }
  route();
}

/** Modul zur Adresse, ohne passendes das erste. */
function wantedId() {
  const hash = location.hash.slice(1);
  const wanted = hostOf.get(hash) ?? hash;
  return navIds.includes(wanted) ? wanted : navIds[0] || null;
}

let asking = null; // AbortController, solange ein Modul vor dem Verlassen nachfragt

async function route() {
  const from = current;
  // Nichts zu fragen: Die Adresse zeigt (wieder) hierher, oder das Modul ist abgeschaltet
  const settled = () => from.id === wantedId() || !navIds.includes(from.id);
  if (asking) {
    if (settled()) asking.abort();
    return; // gefragt wird nur einmal, danach gilt die dann aktuelle Adresse
  }
  if (from?.beforeLeave && !settled()) {
    asking = new AbortController();
    let leave = true; // auch bei einem Fehler im Modul: Die Navigation darf nie hängen bleiben
    try { leave = await from.beforeLeave(asking.signal); } catch (err) { console.error(err); }
    asking = null;
    if (!leave && !settled()) {
      if (pos !== shownPos) history.go(shownPos - pos);
      return;
    }
  }
  shownPos = pos;
  const id = wantedId();
  if (!current || current.id !== id) show(id);
}

// Jeder Eintrag im Verlauf trägt seine Nummer. Bleibt man auf der Seite, führt genau der Schritt zurück, der weggeführt
// hat: Die Adresse stimmt wieder, und Zurück und Vorwärts behalten ihre Ziele.
let pos = history.state?.bhPos; // aktueller Eintrag
let justAdded = false; // er kam beim letzten hashchange neu dazu
if (pos === undefined) numberEntry(0);
let shownPos = pos; // Eintrag der gezeigten Ansicht

function numberEntry(n) {
  pos = n;
  history.replaceState({ ...history.state, bhPos: n }, '');
}

window.addEventListener('hashchange', () => {
  const known = history.state?.bhPos;
  // Schnell hintereinander gewählt: Beim ersten Ereignis gilt schon die letzte Adresse, jedes weitere zählt einen Eintrag nach
  justAdded = known === undefined || (justAdded && known === pos);
  if (justAdded) numberEntry(pos + 1);
  else pos = known;
  route();
});

// ---- Anmelden ohne QR-Code (Laptop): Zahlencode vom PC gegen den Zugangsschlüssel tauschen ----
function showLogin() {
  const input = el('input', {
    class: 'input login-code', id: 'login-code', name: 'code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '12',
    placeholder: '000 000', required: true, 'aria-describedby': 'login-msg',
  });
  const msg = el('p', { class: 'login-msg', id: 'login-msg', role: 'alert' });
  const submit = button('Verbinden', { variant: 'primary', type: 'submit' });
  const fail = (text) => {
    msg.textContent = text;
    input.setAttribute('aria-invalid', 'true');
    input.select();
  };
  const form = el(
    'form',
    {
      class: 'panel login',
      onsubmit: async (ev) => {
        ev.preventDefault();
        submit.disabled = true;
        try {
          const { token: got } = await post('/api/pairing/code', { code: input.value });
          token = got;
          store.set('bh-token', got);
          view.replaceChildren();
          boot();
          // Der WebSocket versucht es mit dem neuen Schlüssel von selbst wieder; dann aber ohne lange Pause
          retry = 1000;
        } catch (err) {
          // 401 heißt hier: Die Route gibt es nicht, „Verbinden“ ist am PC ausgeschaltet
          if (err.auth) fail('Am PC ist das Modul „Verbinden“ ausgeschaltet. Einschalten unter „Einstellungen“ → „Allgemein“.');
          else fail(err.network ? 'Keine Verbindung zum PC. Läuft Black Halo dort noch?' : err.message);
        } finally {
          submit.disabled = false;
        }
      },
    },
    el('h1', {}, 'Mit dem PC verbinden'),
    el('ol', {}, el('li', {}, 'Am Gaming-PC Black Halo öffnen.'), el('li', {}, 'Unten links auf das Handy-Symbol klicken („Verbinden“).'), el('li', {}, 'Den sechsstelligen Code von dort hier eingeben.')),
    el('label', { class: 'field' }, el('span', { class: 'field-label' }, 'Code'), input),
    msg,
    submit,
    el('p', { class: 'login-hint' }, 'Am Handy oder Tablet geht es auch ohne Code: einfach den QR-Code scannen.'),
  );
  view.replaceChildren(form);
  input.focus();
}

// Navigation schon vor dem WebSocket per REST aufbauen, damit die Seite schnell erscheint.
function boot() {
  get('/api/modules')
    .then((d) => {
      setProfile(d.profile);
      setExperimental(d.experimental);
      buildNav(d.modules);
    })
    .catch((err) => {
      if (err.auth) return showLogin();
      const p = document.createElement('p');
      p.className = 'alert view-error';
      p.textContent = `Server nicht erreichbar: ${err.message}`;
      view.replaceChildren(p);
    });
}
boot();
setOnline(false);
connect();
