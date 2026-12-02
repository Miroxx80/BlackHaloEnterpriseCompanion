// Seite "Einstellungen": Profil (LIVE/PTU) und die Optionen des gewählten Profils.
// Erlaubte Werte stehen im Server fest; nicht erlaubte Werte erscheinen gesperrt mit Grund.
// Aussehen: gemeinsame Bausteine aus shell.css, hier nur wenige Ergänzungen mit Präfix "st-".
import { el, pageHead, panel, notice } from '/ui.js';

const STYLE = `
.st > .note, .st > .panel { margin-bottom: 20px; }
.st-list { display: grid; margin: 0; padding: 0; list-style: none; }
.st-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(200px, 280px); gap: 8px 20px; align-items: center; padding: 16px 0; border-bottom: var(--bw) solid color-mix(in srgb, var(--line) 60%, transparent); }
.st-row:first-child { padding-top: 0; }
.st-row:last-child { border-bottom: 0; padding-bottom: 0; }
.st-row h3 { margin: 0 0 4px; font-family: var(--font-head); font-stretch: 87.5%; font-size: 17px; font-weight: 700; letter-spacing: .02em; }
.st-row p { margin: 0; font-size: var(--fs-s); color: var(--text-dim); line-height: 1.5; }
.st-seg { grid-template-columns: repeat(var(--n, 2), minmax(0, 1fr)); }
.st-seg .seg-btn { --sw: var(--amber); }
.st-seg .seg-btn[aria-pressed="true"] { color: var(--on-amber); }
.st-seg .seg-btn[aria-disabled="true"] { opacity: .4; cursor: not-allowed; }
.st-seg .seg-btn[aria-disabled="true"]:hover { background: transparent; color: var(--text-dim); }
.st-reason { display: block; margin-top: 6px; font-size: var(--fs-xs); color: var(--text-faint); }
.st-hint { margin: 12px 0 0; font-size: var(--fs-s); color: var(--text-dim); }
.st-hint.is-warn { color: var(--warn); }
.st-msg { margin: 12px 0 0; font-size: var(--fs-s); color: var(--text-dim); }
.st-msg:empty { margin: 0; }
@media (max-width: 620px) {
  .st-row { grid-template-columns: minmax(0, 1fr); }
}
`;

const PACK_NAMES = { standard: 'Standard', starstrings: 'StarStrings' };
const DRIVER_NAMES = { 'game-action': 'Spielaktion', keys: 'Tasten' };
const SOURCE_NAMES = { off: 'Aus', grpc: 'gRPC', mock: 'Test' };
const PACK_REASONS = { starstrings: 'StarStrings gibt es nur für LIVE' };

const ALL_PACKS = ['standard', 'starstrings'];

export function mount(root, api) {
  if (!document.getElementById('st-style')) document.head.append(el('style', { id: 'st-style' }, STYLE));

  let view = null;
  let disposed = false;
  let waiting = false; // Neustart läuft: auf den Server warten
  let pollTimer = null;
  const msg = el('p', { class: 'st-msg', role: 'status', 'aria-live': 'polite' });
  const body = el('div', {});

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
    return el('li', { class: 'st-row' }, el('div', {}, el('h3', {}, title), text ? el('p', {}, text) : null), el('div', {}, control, reason ? el('span', { class: 'st-reason' }, reason) : null));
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
      { idx: '01', title: 'Profil', id: 'st-h-profile', tag: `läuft: ${profileById(view.running)?.label ?? view.running}` },
      el(
        'div',
        { class: 'panel-body' },
        el('ul', { class: 'st-list' }, row('Spielkanal', 'LIVE nutzt die Daten 4.10, PTU die Daten 5.0. Controls, Sprachpaket und Telemetrie hängen vom Profil ab.', control)),
        el('p', { class: `st-hint${waiting || view.active !== view.running ? ' is-warn' : ''}`, role: 'status', 'aria-live': 'polite' }, note),
      ),
    );
  }

  function optionsPanel() {
    const p = profileById(view.active);
    const c = p.modules.controls;
    const rows = [];

    rows.push(
      row(
        'Sprachpaket',
        'Welche Übersetzung das Spiel nutzt, damit Texte vom Tool erkannt werden.',
        seg(
          'Sprachpaket',
          ALL_PACKS.map((v) => {
            const disabled = !p.languagePacks.includes(v);
            return { value: v, label: PACK_NAMES[v] ?? v, disabled, reason: disabled ? PACK_REASONS[v] ?? 'Für dieses Profil nicht verfügbar' : null };
          }),
          p.languagePack,
          (v) => save({ languagePack: v }),
        ),
        ALL_PACKS.filter((v) => !p.languagePacks.includes(v)).map((v) => PACK_REASONS[v] ?? 'Für dieses Profil nicht verfügbar')[0],
      ),
    );

    const local = c.enabledSource === 'local';
    rows.push(
      row(
        'Controls',
        'Schaltet die Seite „Controls“ ein oder aus.',
        seg(
          'Controls',
          [
            { value: false, label: 'Aus', disabled: local, reason: 'festgelegt in local.json' },
            { value: true, label: 'An', disabled: local, reason: 'festgelegt in local.json' },
          ],
          c.enabled,
          (v) => save({ modules: { controls: { enabled: v } } }),
        ),
        local ? 'festgelegt in local.json' : null,
      ),
    );

    if (p.drivers.length > 1) {
      rows.push(
        row(
          'Treiber',
          'Wie Controls Eingaben an das Spiel sendet.',
          seg(
            'Treiber',
            p.drivers.map((v) => ({ value: v, label: DRIVER_NAMES[v] ?? v })),
            c.driver,
            (v) => save({ modules: { controls: { driver: v } } }),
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
            'Telemetrie-Quelle',
            p.telemetrySources.map((v) => ({ value: v, label: SOURCE_NAMES[v] ?? v })),
            c.telemetry.source,
            (v) => save({ modules: { controls: { telemetry: { source: v } } } }),
          ),
        ),
      );
    }

    if (c.telemetry.source === 'grpc') {
      const input = el('input', {
        class: 'input',
        id: 'st-port',
        type: 'number',
        inputmode: 'numeric',
        min: '1',
        max: '65535',
        step: '1',
        value: String(c.telemetry.grpc?.port ?? ''),
        'aria-label': 'Port',
      });
      input.addEventListener('change', () => {
        const n = Number(input.value);
        if (!Number.isInteger(n) || n < 1 || n > 65535) {
          input.setAttribute('aria-invalid', 'true');
          msg.textContent = 'Nicht gespeichert: Der Port muss eine ganze Zahl von 1 bis 65535 sein.';
          return;
        }
        input.removeAttribute('aria-invalid');
        save({ modules: { controls: { telemetry: { grpc: { port: n } } } } });
      });
      rows.push(row('Port', 'gRPC-Port der Telemetrie im Spiel.', input));
    }

    return panel({ idx: '02', title: `Optionen für ${p.label}`, id: 'st-h-options', tag: `Daten ${p.dataVersion}` }, el('div', { class: 'panel-body' }, el('ul', { class: 'st-list' }, rows), msg));
  }

  function render() {
    if (!view || disposed) return;
    // Fokus merken: nach dem Neuzeichnen zurück auf den gleichen Schalter
    const active = document.activeElement;
    const focusKey = active && body.contains(active) ? active.closest('[aria-label]')?.getAttribute('aria-label') + '|' + active.textContent : null;
    body.replaceChildren(profilePanel(), optionsPanel());
    if (focusKey) {
      for (const b of body.querySelectorAll('button.seg-btn')) {
        if (b.closest('[aria-label]')?.getAttribute('aria-label') + '|' + b.textContent === focusKey) {
          b.focus();
          break;
        }
      }
    }
  }

  function setView(v) {
    view = v;
    render();
  }

  async function load() {
    try {
      setView(await api.get('/api/settings'));
      return true;
    } catch (err) {
      if (!waiting) msg.textContent = `Einstellungen nicht erreichbar: ${err.message}`;
      return false;
    }
  }

  /** Nach einem Neustart jede Sekunde nachsehen (höchstens 30 s), bis das gewünschte Profil läuft. */
  function waitForRestart() {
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
        ok = v.running === v.active;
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
      const out = await fn();
      if (disposed) return;
      msg.textContent = '';
      const { restart, ...rest } = out;
      setView(rest);
      if (restart) waitForRestart();
    } catch (err) {
      if (disposed) return;
      msg.textContent = `Nicht gespeichert: ${err.message}`;
    }
  }

  const save = (patch) => run(() => api.patch(`/api/settings/profiles/${view.active}`, patch));
  const switchProfile = (id) => run(() => api.post('/api/settings/active', { profile: id }));

  // Änderungen von anderen Geräten
  api.on('changed', (v) => {
    if (waiting) return;
    setView(v);
  });

  root.classList.add('st');
  root.replaceChildren(
    pageHead(api, { title: 'Einstellungen', eyebrow: 'Profil und Optionen' }),
    notice('note', 'Gilt für das ganze Tool und alle Geräte.'),
    body,
  );
  load();
  return () => {
    disposed = true;
    clearTimeout(pollTimer);
  };
}
