// Seite "Einstellungen": Status (Inhalt vom Modul "status", nur wenn es läuft), Profil (LIVE/PTU), allgemeine Optionen (für alle Profile) und die Optionen je Profil.
// Erlaubte Werte stehen im Server fest; nicht erlaubte Werte erscheinen gesperrt mit Grund.
// Aussehen: gemeinsame Bausteine aus shell.css (u. a. Optionsliste opt-), hier nur wenige Ergänzungen mit Präfix "st-".
import { el, pageHead, panel, notice } from '/ui.js';

const STYLE = `
.st > .note, .st > .panel, .st > .st-error:not(:empty), .st-status > .panel, .st-body > .panel { margin-bottom: 20px; }
.st { --opt-col: minmax(200px, 280px); }
.st-seg { grid-template-columns: repeat(var(--n, 2), minmax(0, 1fr)); }
.st-seg .seg-btn { --sw: var(--amber); }
.st-seg .seg-btn[aria-pressed="true"] { color: var(--on-amber); }
.st-seg .seg-btn[aria-disabled="true"] { opacity: .4; cursor: not-allowed; }
.st-seg .seg-btn[aria-disabled="true"]:hover { background: transparent; color: var(--text-dim); }
.st-reason { display: block; margin-top: 6px; font-size: var(--fs-xs); color: var(--text-faint); }
.st-hint { margin: 12px 0 0; font-size: var(--fs-s); color: var(--text-dim); }
.st-hint.is-warn { color: var(--warn); }
.st-sub { margin: 0 0 12px; font-family: var(--font-head); font-size: var(--fs-xs); font-weight: 600; letter-spacing: .12em; text-transform: uppercase; color: var(--text-faint); }
.st-sum { list-style: none; cursor: pointer; user-select: none; }
.st-sum::-webkit-details-marker { display: none; }
.st-sum:hover { background: var(--s2); }
.st-sum:focus-visible { outline-offset: -2px; }
.st-prof:not([open]) > .st-sum { border-bottom: 0; }
.st-active { color: var(--ok); border-color: color-mix(in srgb, var(--ok) 50%, transparent); }
.st-chev { width: 9px; height: 9px; margin: 0 6px 3px 2px; border-right: 2px solid var(--text-dim); border-bottom: 2px solid var(--text-dim); transform: rotate(45deg); transition: transform .15s; }
.st-prof[open] > .st-sum .st-chev { transform: rotate(-135deg) translate(-2px, -2px); }
.st-sub-ex { margin-top: 24px; }
.st-feat { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 6px; font-size: var(--fs-s); color: var(--text-dim); }
.st-feat li { padding-left: 12px; border-left: 2px solid var(--amber); }
.st-feat b { color: var(--text); font-weight: 600; }
/* Abschnitt Status: links Rechner, rechts Module */
.st-stat-cols { gap: 0; border-top: var(--bw) solid var(--line); }
.st-stat-cols .st-sub { margin: 0; padding: 16px 18px 6px; }
.st-stat-cols > div + div { align-self: stretch; border-left: var(--bw) solid var(--line); }
@media (max-width: 1100px) {
  .st-stat-cols { grid-template-columns: minmax(0, 1fr); }
  .st-stat-cols > div + div { border-left: 0; border-top: var(--bw) solid var(--line); }
}
.st-pass { display: flex; gap: 8px; }
.st-pass .input { flex: 1; min-width: 0; }
@media (prefers-reduced-motion: reduce) { .st-chev { transition: none; } }
`;

const PROFILE_NAMES = { live: 'PU (LIVE)', ptu: 'PTU' };
const PACK_NAMES = { standard: 'Standard', starstrings: 'StarStrings' };
const DRIVER_NAMES = { 'game-action': 'Spielaktion', keys: 'Tasten' };
const DRIVER_TEXT = 'Wie Controls Eingaben an das Spiel sendet. Beim Treiber „Spielaktion“ gilt: Knöpfe ohne Spiel-Aktion senden ihre Taste.';
const SOURCE_NAMES = { off: 'Aus', grpc: 'gRPC' };
const PACK_REASONS = { starstrings: 'StarStrings gibt es nur für LIVE' };
/** Erklärung je Modul-Schalter (Namen kommen vom Server). */
const MODULE_TEXTS = {
  controls: 'Fernbedienung: Buttons am Handy oder Tablet, die Befehle oder Tasten an Star Citizen senden.',
  mining: 'Stein-Scan, Radar-Signaturen und Rechner.',
  'mining-location': 'Fundorte: welches Material es an welchem Ort gibt.',
  blueprints: 'Baupläne mit Materialien, Qualitäts-Kalkulator und Aufträgen.',
  navigation: 'Quantum-Routen und Aaron Halo.',
  pairing: 'Geräte per QR-Code koppeln. Aus: Neue Geräte lassen sich nicht mehr koppeln, gekoppelte bleiben verbunden.',
  status: 'Abschnitt „Status“ oben auf dieser Seite: Systemstatus und App-Updates. Aus: kein Hinweis auf neue Versionen.',
  dev: 'Entwickler-Einstellungen, z. B. Scans als Trainingsdaten speichern; zeigt auch technische Hinweise. Für normale Nutzung aus.',
};
const LOCAL_REASON = 'festgelegt in local.json';
const EXPERIMENTAL_TEXT = 'Achtung: Experimentelle Funktionen befinden sich in der Testphase und können unter Umständen Fehler enthalten.';

const ALL_PACKS = ['standard', 'starstrings'];
const PASSPHRASE_MAX = 128;
const PASSPHRASE_HINT = 'Steht im Spiel unter Optionen > Comms. Eine eigene Eingabe geht vor; lehnt das Spiel sie ab, gilt die aus dem Spielprofil.';
/** Wie im Server: 1 bis 128 druckbare ASCII-Zeichen (Rand-Leerzeichen entfernt die Seite vorher). */
const validPassphrase = (v) => v.length >= 1 && v.length <= PASSPHRASE_MAX && /^[\x20-\x7e]+$/.test(v);

export function mount(root, api) {
  if (!document.getElementById('st-style')) document.head.append(el('style', { id: 'st-style' }, STYLE));

  let view = null;
  let openState = null; // welche Profil-Kästen aufgeklappt sind; Start: nur das aktive
  let disposed = false;
  let waiting = false; // Neustart läuft: auf den Server warten
  let pollTimer = null;
  const msg = el('p', { class: 'opt-msg', role: 'status', 'aria-live': 'polite' });
  const body = el('div', { class: 'st-body' });
  const pageError = el('div', { class: 'st-error' });

  // ---- Status: eigener Behälter, damit render() ihn nicht neu zeichnet ----
  const statusSlot = el('div', { class: 'st-status' });
  let dropStatus = null; // gesetzt, solange der Abschnitt da ist
  let statusSync = Promise.resolve();
  /** Nummer eines Abschnitts; ohne Status beginnt die Zählung beim Profil. */
  const idx = (n) => String(dropStatus ? n + 1 : n).padStart(2, '0');

  function statusPanel(s) {
    return el(
      'details',
      { class: 'panel upd st-prof', open: true },
      el(
        'summary',
        { class: 'panel-head st-sum' },
        el('h2', { id: 'st-h-status' }, el('span', { class: 'idx' }, '01'), 'Status', el('span', { class: 'tag' }, 'Version, Updates und System')),
        s.serverChip,
        el('span', { class: 'st-chev', 'aria-hidden': 'true' }),
      ),
      s.updBody,
      el('div', { class: 'two-col st-stat-cols' }, el('div', {}, el('h3', { class: 'st-sub' }, 'Rechner'), s.info), el('div', {}, el('h3', { class: 'st-sub' }, 'Module'), s.mods)),
    );
  }

  /** Abschnitt Status zeigen, wenn das Modul läuft, sonst entfernen. Nacheinander, nie zwei zugleich. */
  function syncStatus() {
    statusSync = statusSync.then(async () => {
      try {
        const { modules } = await api.get('/api/modules');
        const on = modules.some((m) => m.id === 'status' && m.state === 'running');
        if (disposed || on === !!dropStatus) return;
        if (!on) {
          dropStatus();
          dropStatus = null;
          statusSlot.replaceChildren();
          return;
        }
        const { createStatus } = await import('/modules/status/index.js');
        if (disposed) return;
        const { api: statusApi, release } = api.embed('status');
        const s = createStatus(statusApi);
        dropStatus = () => {
          s.stop();
          release();
        };
        statusSlot.replaceChildren(statusPanel(s));
      } catch (err) {
        console.warn('Status nicht verfügbar:', err.message); // die übrigen Einstellungen gehen trotzdem
      }
    });
    return statusSync;
  }

  const profileById = (id) => view.profiles.find((p) => p.id === id);

  /** Segment-Schalter. options: [{ value, label, disabled?, reason? }]. */
  function seg(label, options, current, onPick) {
    const g = el('div', { class: 'seg st-seg', role: 'group', 'aria-label': label, style: `--n: ${options.length}` });
    for (const o of options) {
      const b = el('button', {
        type: 'button',
        class: 'seg-btn',
        'aria-pressed': String(o.value === current),
        'aria-disabled': o.disabled ? 'true' : null,
        title: o.disabled ? o.reason : null,
      }, o.label);
      b.addEventListener('click', () => {
        if (o.disabled || o.value === current) return;
        onPick(o.value);
      });
      g.append(b);
    }
    return g;
  }

  function row(title, text, control, reason) {
    return el('li', { class: 'opt-row' }, el('div', {}, el('h3', {}, title), text ? el('p', {}, text) : null), el('div', {}, control, reason ? el('span', { class: 'st-reason' }, reason) : null));
  }

  /** "LIVE: Spielversion 5.0, PTU: Spielversion 5.0" aus den Werten des Servers (dataVersion = Version des Spielkanals, nicht der Spieldaten). */
  function gameVersions() {
    return view.profiles.map((p) => `${p.label}: Spielversion ${p.dataVersion}`).join(', ');
  }

  function profilePanel() {
    const note = waiting
      ? 'Tool startet neu ...'
      : view.active !== view.running
        ? 'Neustart ausstehend: Das Profil wechselt beim nächsten Start.'
        : view.restartAvailable
          ? 'Tool startet kurz neu.'
          : 'Gilt nach dem nächsten Start.';
    const control = seg(
      'Profil',
      view.profiles.map((p) => ({ value: p.id, label: p.label })),
      view.active,
      (id) => switchProfile(id),
    );
    return panel(
      { idx: idx(1), title: 'Profil', id: 'st-h-profile', tag: `läuft: ${profileById(view.running)?.label ?? view.running}` },
      el(
        'div',
        { class: 'panel-body' },
        el('ul', { class: 'opt-list' }, row('Spielkanal', `${gameVersions()}. Sprachpaket, Controls-Treiber und Telemetrie hängen vom Profil ab.`, control)),
        el('p', { class: `st-hint${waiting || view.active !== view.running ? ' is-warn' : ''}`, role: 'status', 'aria-live': 'polite' }, note),
      ),
    );
  }

  /** Aus/An-Schalter; in local.json festgelegt: gesperrt mit Grund. */
  function onOffRow(title, text, ariaLabel, sw, patchFor) {
    const local = sw.enabledSource === 'local';
    return row(
      title,
      text,
      seg(
        ariaLabel,
        [
          { value: false, label: 'Aus', disabled: local, reason: LOCAL_REASON },
          { value: true, label: 'An', disabled: local, reason: LOCAL_REASON },
        ],
        sw.enabled,
        (v) => saveGeneral(patchFor(v)),
      ),
      local ? LOCAL_REASON : null,
    );
  }

  /** Allgemeine Optionen: gelten in jedem Profil (LIVE und PTU). Ein Schalter je Modul, außer den Einstellungen. */
  function generalPanel() {
    const rows = Object.entries(view.general.modules).map(([id, m]) =>
      onOffRow(m.label, MODULE_TEXTS[id] ?? null, `Modul ${m.label}`, m, (v) => ({ modules: { [id]: { enabled: v } } })),
    );
    const ex = view.general.experimental;
    const note = waiting ? 'Tool startet neu ...' : view.restartAvailable ? 'Tool startet beim Umschalten kurz neu.' : 'Gilt nach dem nächsten Start.';
    return panel(
      { idx: idx(2), title: 'Allgemein', id: 'st-h-general', tag: 'alle Profile' },
      el(
        'div',
        { class: 'panel-body' },
        el('h3', { class: 'st-sub' }, 'Module'),
        el('ul', { class: 'opt-list' }, rows),
        el('p', { class: `st-hint${waiting ? ' is-warn' : ''}` }, `Ein ausgeschaltetes Modul wird nicht geladen und verschwindet aus dem Menü. ${note} Die Einstellungen selbst bleiben immer an.`),
        el('h3', { class: 'st-sub st-sub-ex' }, 'Experimentell'),
        el('ul', { class: 'opt-list' }, onOffRow('Experimentelle Funktionen', EXPERIMENTAL_TEXT, 'Experimentelle Funktionen', ex, (v) => ({ experimental: { enabled: v } }))),
        el('p', { class: 'st-hint', id: 'st-ex-list' }, ex.features.length ? 'Aktuell:' : 'Aktuell keine experimentellen Funktionen.'),
        ex.features.length
          ? el('ul', { class: 'st-feat', 'aria-labelledby': 'st-ex-list' }, ex.features.map((f) => el('li', {}, el('b', {}, f.label), ` – ${f.description}`)))
          : null,
      ),
    );
  }

  /**
   * Telemetrie-Passphrase (gilt auch für Befehle des Treibers „Spielaktion“): Der Server gibt den Wert nie heraus, nur passphraseSet. Das Feld ist deshalb nie
   * vorbefüllt; eine Eingabe überschreibt, "Löschen" entfernt sie.
   */
  function passphraseRows(p, g, saveTo) {
    const name = PROFILE_NAMES[p.id];
    const savePass = (v) => saveTo({ modules: { controls: { telemetry: { grpc: { passphrase: v } } } } });
    const input = el('input', {
      class: 'input',
      id: `st-pass-${p.id}`,
      type: 'password',
      autocomplete: 'off',
      spellcheck: 'false',
      maxlength: String(PASSPHRASE_MAX + 64),
      placeholder: g.passphraseSet ? 'gesetzt' : 'nicht gesetzt',
      'aria-label': `Telemetrie-Passphrase ${name}`,
    });
    input.addEventListener('change', () => {
      const v = input.value.trim();
      if (v === '') return;
      if (!validPassphrase(v)) {
        input.setAttribute('aria-invalid', 'true');
        msg.textContent = `Nicht gespeichert: Die Passphrase muss 1 bis ${PASSPHRASE_MAX} druckbare ASCII-Zeichen haben (keine Umlaute).`;
        return;
      }
      input.removeAttribute('aria-invalid');
      input.value = '';
      savePass(v);
    });
    const clear = el('button', { type: 'button', class: 'btn', disabled: g.passphraseSet ? null : true, 'aria-label': `Passphrase ${name} löschen` }, 'Löschen');
    clear.addEventListener('click', () => {
      input.value = '';
      savePass(null);
    });

    const dir = el('input', {
      class: 'input',
      id: `st-gamedir-${p.id}`,
      type: 'text',
      spellcheck: 'false',
      value: g.gameDir ?? '',
      placeholder: 'automatisch',
      'aria-label': `Spielordner ${name}`,
    });
    dir.addEventListener('change', () => {
      const v = dir.value.trim();
      saveTo({ modules: { controls: { telemetry: { grpc: { gameDir: v === '' ? null : v } } } } });
    });

    return [
      row('Telemetrie-Passphrase', PASSPHRASE_HINT, el('div', { class: 'st-pass' }, input, clear)),
      row(
        'Automatisch aus dem Spielprofil lesen',
        'Das Tool liest die Passphrase aus dem Spielprofil, wenn keine eigene eingetragen ist oder das Spiel sie ablehnt.',
        seg(
          `Passphrase automatisch lesen ${name}`,
          [
            { value: false, label: 'Aus' },
            { value: true, label: 'An' },
          ],
          g.passphraseAuto,
          (v) => saveTo({ modules: { controls: { telemetry: { grpc: { passphraseAuto: v } } } } }),
        ),
      ),
      row('Spielordner', 'Ordner des Spielkanals (z. B. LIVE), darin liegt das Spielprofil. Leer: Das Tool findet ihn automatisch.', dir),
    ];
  }

  /** Ein Profil als ein- und aufklappbarer Kasten. Bearbeitbar, egal welches Profil gerade aktiv ist. */
  function profileSection(p) {
    const c = p.modules.controls;
    const rows = [];
    const saveTo = (patch) => save(p.id, patch);

    rows.push(
      row(
        'Sprachpaket',
        'Welche Übersetzung das Spiel nutzt, damit Texte vom Tool erkannt werden.',
        seg(
          `Sprachpaket ${PROFILE_NAMES[p.id]}`,
          ALL_PACKS.map((v) => {
            const disabled = !p.languagePacks.includes(v);
            return { value: v, label: PACK_NAMES[v] ?? v, disabled, reason: disabled ? PACK_REASONS[v] ?? 'Für dieses Profil nicht verfügbar' : null };
          }),
          p.languagePack,
          (v) => saveTo({ languagePack: v }),
        ),
        ALL_PACKS.filter((v) => !p.languagePacks.includes(v)).map((v) => PACK_REASONS[v] ?? 'Für dieses Profil nicht verfügbar')[0],
      ),
    );

    if (p.drivers.length > 1) {
      rows.push(
        row(
          'Controls-Treiber',
          DRIVER_TEXT,
          seg(
            `Treiber ${PROFILE_NAMES[p.id]}`,
            p.drivers.map((v) => ({ value: v, label: DRIVER_NAMES[v] ?? v })),
            c.driver,
            (v) => saveTo({ modules: { controls: { driver: v } } }),
          ),
        ),
      );
    }

    if (p.telemetrySources.length > 1) {
      rows.push(
        row(
          'Telemetrie-Quelle',
          'Woher die Live-Daten aus dem Spiel kommen.',
          seg(
            `Telemetrie-Quelle ${PROFILE_NAMES[p.id]}`,
            p.telemetrySources.map((v) => ({ value: v, label: SOURCE_NAMES[v] ?? v })),
            c.telemetry.source,
            (v) => saveTo({ modules: { controls: { telemetry: { source: v } } } }),
          ),
        ),
      );
    }

    // Der Treiber „Spielaktion“ nutzt dieselbe Schnittstelle, auch bei Telemetrie „Aus“
    if (c.telemetry.source === 'grpc' || c.driver === 'game-action') {
      const input = el('input', {
        class: 'input',
        id: `st-port-${p.id}`,
        type: 'number',
        inputmode: 'numeric',
        min: '1',
        max: '65535',
        step: '1',
        value: String(c.telemetry.grpc?.port ?? ''),
        'aria-label': `Port ${PROFILE_NAMES[p.id]}`,
      });
      input.addEventListener('change', () => {
        const n = Number(input.value);
        if (!Number.isInteger(n) || n < 1 || n > 65535) {
          input.setAttribute('aria-invalid', 'true');
          msg.textContent = 'Nicht gespeichert: Der Port muss eine ganze Zahl von 1 bis 65535 sein.';
          return;
        }
        input.removeAttribute('aria-invalid');
        saveTo({ modules: { controls: { telemetry: { grpc: { port: n } } } } });
      });
      rows.push(row('Port', 'gRPC-Port der Spiel-Schnittstelle (Telemetrie und Befehle).', input));
      if (c.telemetry.grpc) rows.push(...passphraseRows(p, c.telemetry.grpc, saveTo));
    }

    const headId = `st-h-${p.id}`;
    const det = el(
      'details',
      { class: 'panel st-prof', 'data-profile': p.id, open: openState[p.id] ? true : null },
      el(
        'summary',
        { class: 'panel-head st-sum' },
        el(
          'h2',
          { id: headId },
          el('span', { class: 'idx' }, idx(p.id === 'live' ? 3 : 4)),
          PROFILE_NAMES[p.id],
          el('span', { class: 'tag' }, `Spielversion ${p.dataVersion}`),
        ),
        p.id === view.active ? el('span', { class: 'chip st-active' }, el('span', { class: 'dot' }), 'aktiv') : null,
        el('span', { class: 'st-chev', 'aria-hidden': 'true' }),
      ),
      el('div', { class: 'panel-body' }, el('ul', { class: 'opt-list' }, rows)),
    );
    det.addEventListener('toggle', () => {
      openState[p.id] = det.open;
    });
    return det;
  }

  function render() {
    if (!view || disposed) return;
    // Fokus merken: nach dem Neuzeichnen zurück auf den gleichen Schalter
    const active = document.activeElement;
    const keyOf = (n) => n.closest('[aria-label]')?.getAttribute('aria-label') + '|' + n.textContent;
    const focusKey = active && body.contains(active) && active.matches('button.seg-btn') ? keyOf(active) : null;
    body.replaceChildren(profilePanel(), generalPanel(), ...view.profiles.map(profileSection), msg);
    if (focusKey) {
      for (const b of body.querySelectorAll('button.seg-btn')) {
        if (keyOf(b) === focusKey) {
          b.focus();
          break;
        }
      }
    }
  }

  function setView(v) {
    view = v;
    openState ??= { live: v.active === 'live', ptu: v.active === 'ptu' };
    render();
  }

  async function load() {
    try {
      // Zusammen warten, damit der Status die Seite nicht nachträglich nach unten schiebt
      const [v] = await Promise.all([api.get('/api/settings'), syncStatus()]);
      setView(v);
      pageError.replaceChildren();
      return true;
    } catch (err) {
      if (!waiting) pageError.replaceChildren(notice('alert', `Einstellungen nicht erreichbar: ${err.message}`));
      return false;
    }
  }

  /** Nach einem Neustart jede Sekunde nachsehen (höchstens 30 s), bis das gewünschte Profil läuft. */
  function waitForRestart(bootBefore) {
    waiting = true;
    msg.textContent = 'Tool startet neu ...';
    render();
    const started = Date.now();
    clearTimeout(pollTimer);
    const tick = async () => {
      if (disposed) return;
      let ok = false;
      try {
        const v = await api.get('/api/settings');
        if (disposed) return;
        view = v;
        ok = v.bootId !== bootBefore && v.running === v.active;
      } catch { /* Server ist gerade weg: ignorieren */ }
      if (ok) {
        waiting = false;
        msg.textContent = '';
        render();
        return;
      }
      if (Date.now() - started > 30000) {
        waiting = false;
        msg.textContent = 'Das Tool hat sich nicht wie erwartet neu gestartet. Bitte am PC prüfen.';
        render();
        return;
      }
      pollTimer = setTimeout(tick, 1000);
    };
    pollTimer = setTimeout(tick, 1000);
  }

  async function run(fn) {
    if (waiting) return;
    try {
      const bootBefore = view.bootId;
      const out = await fn();
      if (disposed) return;
      msg.textContent = '';
      const { restart, ...rest } = out;
      setView(rest);
      if (restart) waitForRestart(bootBefore);
      return true;
    } catch (err) {
      if (disposed) return;
      msg.textContent = `Nicht gespeichert: ${err.message}`;
    }
  }

  const save = async (profileId, patch) => {
    const ok = await run(() => api.patch(`/api/settings/profiles/${profileId}`, patch));
    // Optionen am laufenden Profil wirken erst nach einem Start; ohne automatischen Neustart sagen wir das
    if (ok && !waiting && patch.modules && profileId === view.running && !view.restartAvailable) msg.textContent = 'Gilt nach dem nächsten Start.';
  };
  // Modul-Schalter gelten im laufenden Profil: wie eine Modul-Option am laufenden Profil. Experimentelle Funktionen
  // wirken sofort (kein Neustart).
  const saveGeneral = async (patch) => {
    const ok = await run(() => api.patch('/api/settings/general', patch));
    if (ok && !waiting && patch.modules && !view.restartAvailable) msg.textContent = 'Gilt nach dem nächsten Start.';
  };
  const switchProfile = (id) => run(() => api.post('/api/settings/active', { profile: id }));

  // Änderungen von anderen Geräten
  api.on('changed', (v) => {
    if (waiting) return;
    setView(v);
  });

  // Nach einem Neustart kann das Status-Modul an oder aus sein
  api.onConnect(() => syncStatus().then(render));

  root.classList.add('st');
  root.replaceChildren(
    pageHead(api, { title: 'Einstellungen', eyebrow: 'Status, Profil und Optionen' }),
    notice('note', 'Gilt für das ganze Tool und alle Geräte.'),
    pageError,
    statusSlot,
    body,
  );
  load();
  return () => {
    disposed = true;
    dropStatus?.();
    clearTimeout(pollTimer);
  };
}
