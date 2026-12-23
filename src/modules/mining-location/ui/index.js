// Mining Location: Fundorte und Materialien, nach Ort oder nach Material. Nur Anzeige.
// Aussehen: gemeinsame Bausteine aus shell.css, hier nur Ergänzungen mit Präfix "ml-".
import { el, chip, pageHead, panel, button, notice, fmtInt } from '/ui.js';
import { TYPES, byMaterial, filterLocations, materialsOf } from './model.js';

const STYLE = `
/* Breiter als die anderen Seiten: drei Kacheln nebeneinander */
.view.ml { max-width: 1500px; }
.ml-bar { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)) auto; gap: 14px 12px; align-items: end; }
.ml-bar .field { margin: 0; min-width: 0; }
.ml-view { grid-template-columns: repeat(2, minmax(0, 1fr)); max-width: 420px; margin-bottom: 16px; }
.ml-view .seg-btn { --sw: var(--amber); }
.ml-view .seg-btn[aria-pressed="true"] { color: var(--on-amber); }
.ml-count { margin: 20px 0 12px; font-family: var(--font-head); font-size: var(--fs-s); font-weight: 700; letter-spacing: .12em; text-transform: uppercase; color: var(--text-dim); }
.ml-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.ml-grid > .panel { min-width: 0; }
.ml-grid .panel-head { min-height: 42px; padding-left: 14px; }
.ml-grid .panel-head h2 { flex-wrap: wrap; row-gap: 0; padding: 6px 0; font-size: 16px; min-width: 0; overflow-wrap: anywhere; }
.ml-scroll { max-height: 290px; overflow: auto; scrollbar-width: thin; scrollbar-color: var(--line-strong) transparent; }
.ml-note { margin: 0; padding: 8px 14px 0; font-size: var(--fs-xs); color: var(--text-faint); }
.ml-method { display: flex; align-items: baseline; gap: 10px; margin: 0; padding: 9px 14px 5px; font-family: var(--font-head); font-size: 13px; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; color: var(--text-dim); }
.ml-method span { margin-left: auto; font-family: var(--font-mono); font-size: 12px; font-weight: 400; letter-spacing: 0; text-transform: none; color: var(--text-faint); }
.ml-rocks { list-style: none; margin: 0; padding: 0 0 2px; }
.ml-rock { border-top: var(--bw) solid color-mix(in srgb, var(--line) 60%, transparent); }
.ml-rock > summary { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) auto 56px 8px; align-items: center; gap: 10px; min-height: 36px; padding: 3px 14px; cursor: pointer; list-style: none; }
.ml-rock > summary::-webkit-details-marker { display: none; }
.ml-rock > summary:hover { background: var(--s2); }
.ml-rock > summary:focus-visible { outline-offset: -2px; }
.ml-rock > summary::after { content: ""; width: 7px; height: 7px; border-right: 2px solid var(--text-faint); border-bottom: 2px solid var(--text-faint); transform: translateY(-2px) rotate(45deg); }
.ml-rock[open] > summary::after { transform: translateY(2px) rotate(-135deg); }
.ml-name { font-size: 14px; display: flex; flex-wrap: wrap; align-items: center; gap: 2px 10px; min-width: 0; font-weight: 600; }
.ml-sig { font-family: var(--font-mono); font-size: 12px; color: var(--text-faint); }
.ml-p { text-align: right; font-family: var(--font-head); font-stretch: 87.5%; font-size: 16px; font-weight: 700; color: var(--amber); white-space: nowrap; }
.ml-meter { position: absolute; left: 14px; right: 14px; bottom: 0; height: 2px; background: linear-gradient(90deg, var(--amber) var(--w), transparent var(--w)); opacity: .7; }
.ml-rar { padding: 0 5px; border: 1px solid currentColor; border-radius: var(--r-1); font-family: var(--font-head); font-size: 11px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--text-faint); }
.ml-rar[data-r="uncommon"] { color: var(--text-dim); }
.ml-rar[data-r="rare"] { color: var(--amber-hi); }
.ml-rar[data-r="epic"] { color: var(--amber); }
.ml-rar[data-r="legendary"] { color: var(--on-amber); background: var(--amber); border-color: var(--amber); }
.ml-parts { padding: 2px 14px 10px; background: var(--bg); }
.ml-tbl { width: 100%; border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
.ml-tbl th { padding: 6px; font-family: var(--font-head); font-size: 11px; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; color: var(--text-faint); text-align: right; white-space: nowrap; }
.ml-tbl td { padding: 4px 6px; text-align: right; white-space: nowrap; border-top: var(--bw) solid color-mix(in srgb, var(--line) 60%, transparent); }
.ml-tbl :is(th, td):first-child { padding-left: 0; text-align: left; white-space: normal; }
.ml-tbl :is(th, td):last-child { padding-right: 0; }
.ml-tbl small { display: block; font-size: var(--fs-xs); color: var(--text-faint); }
.ml-mat { padding: 0 14px 6px; }
.ml-mat thead th { position: sticky; top: 0; z-index: 1; background: var(--s1); }
.ml-mat .ml-find { font-family: var(--font-head); font-stretch: 87.5%; font-size: 16px; font-weight: 700; color: var(--amber); }
.ml-link { padding: 1px 0; border: 0; background: none; color: var(--text); font: inherit; font-weight: 600; text-align: left; text-decoration: underline; text-decoration-color: var(--line-strong); text-underline-offset: 3px; cursor: pointer; }
.ml-link:hover { color: var(--amber); }
.ml-cluster { margin: 10px 0 0; font-size: var(--fs-xs); color: var(--text-faint); }
.ml-help { margin-top: 20px; }
.ml-help dl { display: grid; gap: 10px; margin: 0; font-size: var(--fs-s); color: var(--text-dim); }
.ml-help dt { font-weight: 700; color: var(--text); }
.ml-help dd { margin: 0; }
.ml-credits { margin: 16px 0 0; font-size: var(--fs-xs); color: var(--text-faint); }
.ml-credits a { color: inherit; }
@media (max-width: 1219px) {
  .ml-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .ml-bar { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 759px) {
  .ml-grid { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 520px) {
  .ml-scroll { max-height: none; }
  .ml-mat thead th { position: static; }
  .ml-rock > summary { min-height: 44px; }
  .ml-link { padding: 5px 0; }
}
`;

const KINDS = { planet: 'Planet', moon: 'Mond', belt: 'Asteroidengürtel', lagrange: 'Lagrange-Punkt', cluster: 'Asteroiden-Cluster', station: 'Station', cave: 'Höhlen' };
const RARITY = { common: 'Common', uncommon: 'Uncommon', rare: 'Rare', epic: 'Epic', legendary: 'Legendary' };
const STORE_KEY = 'bh-mining-location';
const EMPTY = { system: '', type: '', material: '', search: '' };

/** Bis zwei Nachkommastellen, deutsches Komma: 28.5 -> "28,5". */
const num = (n) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 });
const pct = (n) => `${num(n)} %`;

function loadPrefs() {
  let v = null;
  try { v = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch { /* unlesbar: Standard */ }
  const text = (k) => (typeof v?.[k] === 'string' ? v[k] : '');
  return { view: v?.view === 'materials' ? 'materials' : 'places', system: text('system'), type: text('type'), material: text('material'), search: '' };
}
function savePrefs({ search, ...prefs }) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(prefs)); } catch { /* Speicher nicht verfügbar */ }
}

export async function mount(root, api) {
  const style = el('style', {}, STYLE);
  document.head.append(style);
  root.classList.add('ml');
  const head = (meta) => pageHead(api, { title: 'Mining Location', meta });

  let data;
  try {
    data = await api.get('/api/mining-location/data');
  } catch (err) {
    root.append(head(), notice('alert', `Fundorte nicht ladbar: ${err.message}`));
    return () => style.remove();
  }

  const systems = [...new Set(data.locations.map((l) => l.system))].sort((a, b) => b.localeCompare(a)); // Stanton zuerst
  const materials = materialsOf(data);
  const prefs = loadPrefs();
  if (!systems.includes(prefs.system)) prefs.system = '';
  if (!TYPES[prefs.type]) prefs.type = '';
  if (!materials.includes(prefs.material)) prefs.material = '';

  // ---------- Filter ----------
  const views = { places: 'Orte', materials: 'Materialien' };
  const viewBtns = Object.entries(views).map(([id, label]) =>
    el('button', { type: 'button', class: 'seg-btn', 'data-view': id, onclick: () => set({ view: id }) }, label));

  const select = (id, label, all, options) => {
    const s = el('select', { class: 'select', id: `ml-${id}`, onchange: () => set({ [id]: s.value }) },
      el('option', { value: '' }, all), options.map(([value, text]) => el('option', { value }, text)));
    return { node: el('div', { class: 'field' }, el('label', { class: 'field-label', for: `ml-${id}` }, label), s), s };
  };
  const system = select('system', 'System', 'Alle Systeme', systems.map((s) => [s, s]));
  const type = select('type', 'Mining-Art', 'Alle Mining-Arten', Object.entries(TYPES));
  const material = select('material', 'Material', 'Alle Materialien', materials.map((m) => [m, m]));
  const search = el('input', { class: 'input', id: 'ml-search', type: 'search', autocomplete: 'off', placeholder: 'Ort oder Material', oninput: () => set({ search: search.value }) });

  const count = el('p', { class: 'ml-count', role: 'status' });
  const list = el('div', { class: 'ml-grid' });

  // ---------- Ansicht "Orte" ----------
  function rockItem(ore, loc) {
    const rock = data.rocks[ore.rock];
    const parts = el('table', { class: 'ml-tbl' },
      el('thead', {}, el('tr', {}, ['Material', 'Anteil', 'Qualität'].map((h) => el('th', { scope: 'col' }, h)))),
      el('tbody', {}, rock.parts.map((p) => el('tr', {}, el('td', {}, p.material), el('td', {}, `${num(p.min)}–${pct(p.max)}`), el('td', {}, `${p.quality[0]}–${p.quality[1]}`)))));
    const c = loc.extra ? null : rock.cluster; // Gruppengröße nur aus den Spieldaten des Orts bekannt
    return el('li', {}, el('details', { class: 'ml-rock' },
      el('summary', {},
        el('span', { class: 'ml-name' }, rock.name, rock.rarity ? el('span', { class: 'ml-rar', 'data-r': rock.rarity }, RARITY[rock.rarity]) : null),
        el('span', { class: 'ml-sig', title: 'Radar-Signatur eines Brockens' }, el('span', { class: 'sr-only' }, 'Signatur '), fmtInt(ore.signature ?? rock.signature)),
        el('span', { class: 'ml-p' }, pct(ore.p)),
        el('span', { class: 'ml-meter', 'aria-hidden': 'true', style: `--w: ${Math.min(100, ore.p)}%` })),
      el('div', { class: 'ml-parts' }, parts,
        c ? el('p', { class: 'ml-cluster' }, `${c.p < 100 ? `Zu ${pct(c.p)} in Gruppen` : 'In Gruppen'} zu ${c.min === c.max ? c.min : `${c.min} bis ${c.max}`} Brocken.`) : null)));
  }

  function placePanel(loc) {
    return panel(
      { title: loc.name, id: `ml-l-${loc.id}`, tag: [loc.system, KINDS[loc.kind] ?? null, loc.alias && loc.alias !== loc.name ? loc.alias : null].filter(Boolean).join(' · ') },
      el('div', { class: 'ml-scroll', tabindex: '0', role: 'group', 'aria-label': `Vorkommen: ${loc.name}` },
        loc.note ? el('p', { class: 'ml-note' }, loc.note) : null,
        loc.methods.map((m) => [
          el('h3', { class: 'ml-method' }, TYPES[m.type], el('span', {}, m.share === null ? 'feste Vorkommen' : `${pct(m.share)} am Ort`)),
          el('ul', { class: 'ml-rocks' }, m.ores.map((o) => rockItem(o, loc))),
        ])),
    );
  }

  // ---------- Ansicht "Materialien" ----------
  function materialPanel({ material: name, rows }) {
    const line = (r) => el('tr', {},
      el('td', {},
        el('button', { type: 'button', class: 'ml-link', title: 'Alle Vorkommen an diesem Ort zeigen', onclick: () => openPlace(r.loc) }, r.loc.name),
        el('small', {}, [r.loc.system, TYPES[r.type].replace('-Mining', ''), r.rock.name === name ? null : `in ${r.rock.name}`, `Signatur ${fmtInt(r.signature)}`].filter(Boolean).join(' · '))),
      el('td', { class: 'ml-find' }, `≤ ${pct(r.perFind)}`),
      el('td', {}, r.perPlace === null ? 'fest' : `≤ ${pct(r.perPlace)}`));
    return panel({ title: name, id: `ml-m-${name.replace(/\W+/g, '-')}`, tag: rows.length === 1 ? '1 Fundort' : `${rows.length} Fundorte` },
      el('div', { class: 'ml-scroll ml-mat', tabindex: '0', role: 'group', 'aria-label': `Fundorte: ${name}` },
        el('table', { class: 'ml-tbl' },
          el('thead', {}, el('tr', {}, ['Ort', 'Pro Fund', 'Pro Ort'].map((h) => el('th', { scope: 'col' }, h)))),
          el('tbody', {}, rows.map(line)))));
  }

  function openPlace(loc) {
    set({ ...EMPTY, view: 'places', search: loc.name });
    count.scrollIntoView({ block: 'center' });
    search.focus({ preventScroll: true });
  }

  // ---------- Zeichnen ----------
  function set(patch) {
    Object.assign(prefs, patch);
    savePrefs(prefs);
    render();
  }

  function render() {
    for (const b of viewBtns) b.setAttribute('aria-pressed', String(b.dataset.view === prefs.view));
    for (const [id, f] of Object.entries({ system, type, material })) f.s.value = prefs[id];
    if (search.value !== prefs.search) search.value = prefs.search;
    const places = prefs.view === 'places';
    const hits = places ? filterLocations(data, prefs) : byMaterial(data, prefs);
    count.textContent = places ? `${hits.length} ${hits.length === 1 ? 'Ort' : 'Orte'}` : `${hits.length} ${hits.length === 1 ? 'Material' : 'Materialien'}`;
    list.replaceChildren(...(hits.length ? hits.map(places ? placePanel : materialPanel) : [el('p', { class: 'empty' }, 'Nichts gefunden. Filter anpassen oder zurücksetzen.')]));
  }

  const src = data.extraSource;
  const extra = data.locations.filter((l) => l.extra).map((l) => l.name).join(', ');
  const help = [
    ['Prozent am Brocken', 'So oft ist ein Fund dieser Mining-Art genau dieser Brocken. Antippen zeigt, was darin steckt.'],
    ['„am Ort“', 'Wie häufig diese Mining-Art unter allen Vorkommen des Orts ist. Feste Vorkommen liegen immer an derselben Stelle.'],
    ['Pro Fund', 'Höchster Anteil des Materials an dem, was du mit dieser Mining-Art abbaust: Häufigkeit des Brockens mal Gehalt.'],
    ['Pro Ort', 'Wie „Pro Fund“, zusätzlich mal der Häufigkeit der Mining-Art am Ort.'],
    ['Signatur', 'Radar-Wert eines einzelnen Brockens. Eine Gruppe zeigt das Vielfache.'],
  ];

  root.replaceChildren(
    head([chip('Stand', data.version)]),
    panel({}, el('div', { class: 'panel-body' },
      el('div', { class: 'seg ml-view', role: 'group', 'aria-label': 'Ansicht' }, viewBtns),
      el('div', { class: 'ml-bar' }, el('div', { class: 'field' }, el('label', { class: 'field-label', for: 'ml-search' }, 'Suche'), search), system.node, type.node, material.node,
        button('Zurücksetzen', { iconName: 'reset', onclick: () => set({ ...EMPTY }) })))),
    count,
    list,
    panel({ title: 'Was bedeuten die Werte?', id: 'ml-h-help', cls: 'ml-help' }, el('div', { class: 'panel-body' }, el('dl', {}, help.map(([t, d]) => el('div', {}, el('dt', {}, t), el('dd', {}, d)))))),
    el('p', { class: 'ml-credits' }, `Quelle: Spieldaten ${data.build.split('-')[0]} (scunpacked-data), mit ${data.version} abgeglichen. ${extra} und Änderungen aus ${data.version}: `,
      el('a', { href: src.url, target: '_blank', rel: 'noopener noreferrer' }, src.name), `, Stand ${src.date.split('-').reverse().join('.')}. Nach einem Patch können die Werte abweichen.`),
  );
  render();
  return () => style.remove();
}
