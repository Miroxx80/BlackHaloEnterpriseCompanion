// Blueprints: Liste aller Baupläne und je Bauplan ein Kalkulator (Materialqualität -> Werte) mit den Aufträgen dafür.
// Nur Anzeige. Aussehen: gemeinsame Bausteine aus shell.css, hier nur Ergänzungen mit Präfix "bp-".
import { el, chip, pageHead, panel, button, notice, fmtInt } from '/ui.js';
import { CATEGORIES, FACETS, MAX_QUALITY, craftResult, effect, facetsOf, filterBlueprints, materialsOf, toggleSlot, totalCosts } from './model.js';

const STYLE = `
.view.bp { max-width: 1500px; }
.bp-cats { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
.bp-cat { display: inline-flex; align-items: center; gap: 8px; min-height: 40px; padding: 0 14px; border: var(--bw) solid var(--line-strong); border-radius: var(--r-1); background: var(--bg); color: var(--text-dim); font-family: var(--font-head); font-stretch: 87.5%; font-size: 14px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; cursor: pointer; }
.bp-cat small { font-family: var(--font-mono); font-size: 11px; font-weight: 400; letter-spacing: 0; opacity: .75; }
.bp-cat:hover { background: var(--s2); color: var(--text); }
.bp-cat[aria-pressed="true"] { background: var(--amber); border-color: var(--amber); color: var(--on-amber); }
.bp-bar { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 14px 12px; align-items: end; }
.bp-wide { grid-column: span 2; }
.bp-check { display: flex; align-items: center; gap: 10px; min-height: var(--field-h); font-size: var(--fs-s); cursor: pointer; }
.bp input[type="checkbox"] { width: 20px; height: 20px; flex: none; margin: 0; accent-color: var(--amber); cursor: pointer; }
.bp-count { margin: 20px 0 12px; font-family: var(--font-head); font-size: var(--fs-s); font-weight: 700; letter-spacing: .12em; text-transform: uppercase; color: var(--text-dim); }
.bp-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.bp-card { position: relative; display: flex; flex-direction: column; gap: 8px; min-width: 0; padding: 12px 14px; border: var(--bw) solid var(--line); border-radius: var(--r-1); background: var(--s1); color: var(--text); font: inherit; text-align: left; cursor: pointer; transition: border-color .12s, background .12s; }
.bp-card:hover { border-color: var(--amber); background: var(--s2); }
.bp-card b { font-family: var(--font-head); font-stretch: 87.5%; font-size: 17px; font-weight: 700; line-height: 1.2; letter-spacing: .03em; overflow-wrap: anywhere; }
.bp-sub { font-size: var(--fs-xs); color: var(--text-faint); }
.bp-costs { display: flex; flex-wrap: wrap; gap: 5px; }
.bp-cost { padding: 2px 7px; border: 1px solid var(--line-strong); border-radius: var(--r-1); background: var(--bg); font-size: 12px; font-variant-numeric: tabular-nums; }
.bp-cost i { font-style: normal; color: var(--amber); }
.bp-foot { display: flex; justify-content: space-between; gap: 10px; margin-top: auto; padding-top: 2px; font-size: var(--fs-xs); color: var(--text-faint); }
.bp-foot .is-on { color: var(--ok); }
.bp-more { display: flex; justify-content: center; margin-top: 16px; }
.bp-credits { margin: 20px 0 0; font-size: var(--fs-xs); color: var(--text-faint); }
.bp-credits a { color: inherit; }

.bp-back { margin: 0 0 14px; }
.bp-calc { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(320px, 1fr); gap: 16px; align-items: start; }
.bp-calc > * { min-width: 0; }
.bp-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 12px; }
.bp-tools span { font-size: var(--fs-s); color: var(--text-dim); }
.bp-tools .btn { min-height: 36px; padding: 0 12px; font-size: 13px; }
.bp-slots { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.bp-slots .panel { display: flex; flex-direction: column; }
.bp-slot-off { opacity: .55; }
.bp-slot { display: grid; gap: 12px; padding: 14px; }
.bp-mat { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 12px; }
.bp-mat strong { font-size: 16px; }
.bp-mat span { font-family: var(--font-head); font-stretch: 87.5%; font-size: 17px; font-weight: 700; color: var(--amber); }
.bp-link { padding: 2px 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; text-decoration: underline; text-decoration-color: var(--line-strong); text-underline-offset: 3px; cursor: pointer; }
.bp-link:hover { color: var(--amber); }
.bp-q { display: grid; grid-template-columns: 84px minmax(0, 1fr); gap: 4px 14px; align-items: center; }
.bp-q label { grid-column: 1 / 3; }
.bp-range { -webkit-appearance: none; appearance: none; width: 100%; height: 32px; margin: 0; background: transparent; cursor: pointer; }
.bp-range::-webkit-slider-runnable-track { height: 6px; background: linear-gradient(90deg, var(--amber) var(--w), var(--s3) var(--w)); }
.bp-range::-moz-range-track { height: 6px; background: linear-gradient(90deg, var(--amber) var(--w), var(--s3) var(--w)); }
.bp-range::-webkit-slider-thumb { -webkit-appearance: none; width: 16px; height: 24px; margin-top: -9px; border: 0; border-radius: 1px; background: var(--text); }
.bp-range::-moz-range-thumb { width: 16px; height: 24px; border: 0; border-radius: 1px; background: var(--text); }
.bp-tbl { width: 100%; border-collapse: collapse; font-size: 14px; font-variant-numeric: tabular-nums; }
.bp-tbl th { padding: 6px; font-family: var(--font-head); font-size: 11px; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; color: var(--text-faint); text-align: right; white-space: nowrap; }
.bp-tbl td { padding: 7px 6px; text-align: right; white-space: nowrap; border-top: var(--bw) solid color-mix(in srgb, var(--line) 60%, transparent); }
.bp-tbl :is(th, td):first-child { padding-left: 0; text-align: left; white-space: normal; }
.bp-tbl :is(th, td):last-child { padding-right: 0; }
.bp-tbl small { display: block; font-size: var(--fs-xs); color: var(--text-faint); }
.bp-up { color: var(--ok); font-weight: 700; }
.bp-down { color: var(--bad); font-weight: 700; }
.bp-dim { margin: 0; font-size: var(--fs-s); color: var(--text-faint); }
.bp-side { position: sticky; top: 16px; display: grid; gap: 12px; }
.bp-side .panel-body { padding: 14px; }
.bp-side h3 { margin: 16px 0 4px; font-family: var(--font-head); font-size: 12px; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; color: var(--text-faint); }
.bp-side h3:first-child { margin-top: 0; }
.bp-num { display: grid; grid-template-columns: 1fr 110px; align-items: center; gap: 12px; margin-bottom: 8px; }
.bp-rewards { margin-top: 16px; }
.bp-rewards .bp-bar { margin-bottom: 8px; }
.bp-scroll { overflow-x: auto; }
@media (max-width: 1219px) { .bp-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 1099px) { .bp-calc { grid-template-columns: minmax(0, 1fr); } .bp-side { position: static; } }
@media (max-width: 759px) { .bp-grid, .bp-slots { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 520px) {
  .bp-bar { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .bp-cat { padding: 0 10px; font-size: 13px; }
}
`;

const PAGE = 48;
const START_QUALITY = 500;
const STORE_KEY = 'bh-blueprints';
const SORT_LABELS = { name: 'Name (A–Z)', contracts: 'Meiste Aufträge', materials: 'Wenigste Materialien', time: 'Kürzeste Bauzeit' };
const REWARD_SORTS = { chance: 'Chance, höchste zuerst', rep: 'Ruf, höchster zuerst', title: 'Name (A–Z)' };
const VALUE_LABELS = { Light: 'Leicht', Medium: 'Mittel', Heavy: 'Schwer' };
const SLOT_NEED = (n, of) => `Für diesen Bauplan reichen ${n} von ${of} Materialien. Wähle aus, welche du nimmst.`;
/** Reiter "Mining Location": Schlüssel seiner Filter und abweichende Materialnamen. */
const MINING_KEY = 'bh-mining-location';
const MINING_NAMES = { 'Pressurized Ice': 'Ice', 'Saldynium (Ore)': 'Saldynium' };
const NOT_MINED = new Set(['Yormandi Eye', 'Pouchweed', 'Recycled Material Composite', 'Degnous Root', 'WiDoW', 'Elespo']);

const num = (n, d = 2) => n.toLocaleString('de-DE', { maximumFractionDigits: d });
const amount = (n, unit) => `${num(n, 4)} ${unit}`;
const facetText = (key, v) => (key === 'size' ? `S${v}` : VALUE_LABELS[v] ?? v);
const subline = (b) => [b.type, b.weight && VALUE_LABELS[b.weight], b.size !== undefined && `S${b.size}`, b.grade && `Güte ${b.grade}`, b.class, b.maker].filter(Boolean).join(' · ');

function duration(sec) {
  if (!sec) return 'unbekannt';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.round(sec % 60);
  return [h && `${fmtInt(h)} h`, m && `${m} min`, s && `${s} s`].filter(Boolean).join(' ') || '0 s';
}

/** Wirkung als Text: Faktor in Prozent, Zuschlag als Zahl. */
function effectText({ add, value }) {
  const n = add ? value : (value - 1) * 100;
  const r = +n.toFixed(add ? 0 : 1);
  return `${r > 0 ? '+' : r < 0 ? '−' : '±'}${num(Math.abs(r), 1)}${add ? '' : ' %'}`;
}
const effectClass = (better) => (better > 0 ? 'bp-up' : better < 0 ? 'bp-down' : null);

function loadPrefs() {
  let v = null;
  try { v = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch { /* unlesbar: Standard */ }
  return { cat: CATEGORIES[v?.cat] ? v.cat : '', sort: SORT_LABELS[v?.sort] ? v.sort : 'name', rewardOnly: v?.rewardOnly === true, material: '', search: '', facets: {} };
}
function savePrefs({ cat, sort, rewardOnly }) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify({ cat, sort, rewardOnly })); } catch { /* Speicher nicht verfügbar */ }
}

const field = (id, label, control, cls = '') => el('div', { class: `field ${cls}`.trim() }, el('label', { class: 'field-label', for: id }, label), control);
function select(id, label, options, value, onPick) {
  const s = el('select', { class: 'select', id, onchange: () => onPick(s.value) }, options.map(([v, text]) => el('option', { value: v }, text)));
  s.value = value;
  return field(id, label, s);
}

export async function mount(root, api) {
  const style = el('style', {}, STYLE);
  document.head.append(style);
  root.classList.add('bp');
  let disposed = false;
  const cleanup = () => {
    disposed = true;
    style.remove();
  };

  let data;
  try {
    data = await api.get('/api/blueprints/data');
  } catch (err) {
    root.append(pageHead(api, { title: 'Blueprints' }), notice('alert', `Baupläne nicht ladbar: ${err.message}`));
    return cleanup;
  }
  const version = data.build.split('-')[0];
  const newest = data.extra?.build.split('-')[0] ?? version;
  const all = data.blueprints;
  const materials = materialsOf(all);
  const prefs = loadPrefs();
  let shown = PAGE;

  const listView = el('div');
  const detailView = el('div', { hidden: true });
  root.replaceChildren(listView, detailView);

  // ================= Liste =================
  const catBtns = Object.entries({ '': 'Alle', ...CATEGORIES }).map(([id, label]) =>
    el('button', { type: 'button', class: 'bp-cat', 'data-cat': id, onclick: () => set({ cat: id, facets: {} }) }, label, el('small', {}, fmtInt(id ? all.filter((b) => b.cat === id).length : all.length))));
  const search = el('input', { class: 'input', id: 'bp-search', type: 'search', autocomplete: 'off', placeholder: 'Name, Hersteller oder Material', oninput: () => set({ search: search.value }) });
  const rewardOnly = el('input', { type: 'checkbox', onchange: () => set({ rewardOnly: rewardOnly.checked }) });
  const material = select('bp-material', 'Material', [['', 'Alle Materialien'], ...materials.map((m) => [m, m])], '', (v) => set({ material: v }));
  const sort = select('bp-sort', 'Sortieren', Object.entries(SORT_LABELS), prefs.sort, (v) => set({ sort: v }));
  const bar = el('div', { class: 'bp-bar' });
  const count = el('p', { class: 'bp-count', role: 'status' });
  const grid = el('div', { class: 'bp-grid' });
  const more = el('div', { class: 'bp-more' });

  function set(patch) {
    const facetsChange = 'cat' in patch;
    Object.assign(prefs, patch);
    savePrefs(prefs);
    shown = PAGE;
    if (facetsChange) renderBar();
    renderList();
  }

  function renderBar() {
    const facets = Object.entries(facetsOf(all, prefs.cat)).map(([key, values]) =>
      select(`bp-f-${key}`, FACETS[key], [['', 'Alle'], ...values.map((v) => [String(v), facetText(key, v)])], prefs.facets[key] ?? '', (v) => set({ facets: { ...prefs.facets, [key]: v } })));
    bar.replaceChildren(
      field('bp-search', 'Suche', search, 'bp-wide'),
      ...facets,
      material,
      sort,
      el('label', { class: 'bp-check' }, rewardOnly, 'Nur als Belohnung erhältlich'),
      button('Zurücksetzen', { iconName: 'reset', onclick: () => set({ cat: '', facets: {}, material: '', search: '', rewardOnly: false, sort: 'name' }) }),
    );
  }

  function card(b) {
    return el('button', { type: 'button', class: 'bp-card', 'data-id': b.id, onclick: () => open(b.id) },
      el('b', {}, b.name),
      el('span', { class: 'bp-sub' }, subline(b)),
      el('span', { class: 'bp-costs' }, b.costs.map(([m, n, u]) => el('span', { class: 'bp-cost' }, m, ' ', el('i', {}, amount(n, u))))),
      el('span', { class: 'bp-foot' },
        el('span', { class: b.contracts || b.known ? 'is-on' : null }, b.known ? 'Von Anfang an bekannt' : b.contracts ? `${b.contracts} ${b.contracts === 1 ? 'Auftrag' : 'Aufträge'}` : 'Kein Auftrag bekannt'),
        el('span', {}, `Bauzeit ${duration(b.time)}`)));
  }

  function renderList() {
    for (const b of catBtns) b.setAttribute('aria-pressed', String(b.dataset.cat === prefs.cat));
    if (search.value !== prefs.search) search.value = prefs.search;
    rewardOnly.checked = prefs.rewardOnly;
    material.querySelector('select').value = prefs.material;
    sort.querySelector('select').value = prefs.sort;
    const hits = filterBlueprints(all, prefs);
    count.textContent = `${fmtInt(hits.length)} von ${fmtInt(all.length)} Blueprints`;
    grid.replaceChildren(...(hits.length ? hits.slice(0, shown).map(card) : [el('p', { class: 'empty' }, 'Nichts gefunden. Filter anpassen oder zurücksetzen.')]));
    const rest = hits.length - shown;
    more.replaceChildren(...(rest > 0 ? [button(`Weitere ${Math.min(PAGE, rest)} anzeigen`, { onclick: () => {
      const first = shown;
      shown += PAGE;
      renderList();
      grid.children[first]?.focus({ preventScroll: true });
    } })] : []));
  }

  // ================= Einzelner Bauplan =================
  let listScroll = 0;
  let opening = 0;

  function showList() {
    opening++;
    const id = detailView.dataset.id;
    detailView.hidden = true;
    detailView.replaceChildren();
    listView.hidden = false;
    window.scrollTo(0, listScroll);
    grid.querySelector(`[data-id="${CSS.escape(id ?? '')}"]`)?.focus({ preventScroll: true });
  }

  async function open(id) {
    const my = ++opening;
    let bp;
    try {
      bp = await api.get(`/api/blueprints/item?id=${encodeURIComponent(id)}`);
    } catch (err) {
      if (!disposed && my === opening) count.textContent = `Bauplan nicht ladbar: ${err.message}`;
      return;
    }
    if (disposed || my !== opening) return;
    listScroll = window.scrollY;
    detailView.dataset.id = id;
    const back = button('Zurück zur Liste', { onclick: showList });
    detailView.replaceChildren(
      el('div', { class: 'bp-back' }, back),
      pageHead(api, { title: bp.name, eyebrow: 'Blueprint', meta: [chip(CATEGORIES[bp.cat]), ...subline(bp).split(' · ').map((t) => chip(t))] }),
      calculator(bp),
      rewardsPanel(bp),
      credits(),
    );
    listView.hidden = true;
    detailView.hidden = false;
    window.scrollTo(0, 0);
    back.focus({ preventScroll: true });
  }

  /** Zu "Mining Location" mit diesem Material, wenn der Reiter läuft und man es abbauen kann. */
  function materialNode(name) {
    if (NOT_MINED.has(name) || !document.querySelector('a[data-id="mining-location"]')) return el('strong', {}, name);
    return el('strong', {}, el('button', { type: 'button', class: 'bp-link', title: 'Fundorte zeigen', onclick: () => {
      try { localStorage.setItem(MINING_KEY, JSON.stringify({ view: 'materials', material: MINING_NAMES[name] ?? name })); } catch { /* dann ohne Filter */ }
      location.hash = '#mining-location';
    } }, name));
  }

  function calculator(bp) {
    const qualities = bp.slots.map((s) => Math.max(START_QUALITY, s.minQuality ?? 0));
    let picked = bp.slots.map((_, i) => i).slice(0, bp.choose ?? bp.slots.length); // Reihenfolge der Wahl
    let copies = 1;
    const active = () => bp.slots.map((_, i) => picked.includes(i));
    const result = el('div', { 'aria-live': 'polite' });
    const needs = el('div');

    const slots = bp.slots.map((slot, i) => {
      const min = slot.minQuality ?? 0;
      const id = `bp-q-${i}`;
      const number = el('input', { class: 'input', id, type: 'number', inputmode: 'numeric', min, max: MAX_QUALITY, step: 1 });
      const range = el('input', { class: 'bp-range', type: 'range', min, max: MAX_QUALITY, step: 1, 'aria-label': `Qualität ${slot.material} (${slot.name})` });
      const rows = slot.mods.map((mod) => ({ mod, cell: el('td') }));
      const pick = bp.choose ? el('input', { type: 'checkbox', 'aria-label': `${slot.material} verwenden`, onchange: () => {
        picked = toggleSlot(picked, i, bp.choose);
        update();
      } }) : null;
      const node = panel({ title: slot.name, id: `bp-s-${i}`, actions: pick ? [pick] : [] }, el('div', { class: 'bp-slot' },
        el('div', { class: 'bp-mat' }, materialNode(slot.material), el('span', {}, amount(slot.amount, slot.unit))),
        slot.mods.length
          ? [
            el('div', { class: 'bp-q' }, el('label', { class: 'field-label', for: id }, 'Materialqualität', min ? el('small', {}, `mindestens ${min}`) : null), number, range),
            el('table', { class: 'bp-tbl' }, el('tbody', {}, rows.map(({ mod, cell }) => el('tr', {}, el('td', {}, mod.name ?? bp.stats[mod.stat].name), cell)))),
          ]
          : el('p', { class: 'bp-dim' }, `Die Qualität hat hier keinen Einfluss auf die Werte.${min ? ` Mindestens ${min} nötig.` : ''}`)));

      const setQuality = (v) => {
        qualities[i] = Math.min(MAX_QUALITY, Math.max(min, Math.round(v)));
        update();
      };
      range.addEventListener('input', () => setQuality(Number(range.value)));
      number.addEventListener('input', () => {
        const v = Number(number.value);
        if (number.value !== '' && Number.isFinite(v) && v >= min && v <= MAX_QUALITY) setQuality(v);
      });
      number.addEventListener('change', () => setQuality(number.value === '' ? qualities[i] : Number(number.value) || 0));

      return {
        node,
        setQuality: (v) => { qualities[i] = Math.max(min, v); },
        draw() {
          const q = qualities[i];
          range.value = String(q);
          range.style.setProperty('--w', `${((q - min) / (MAX_QUALITY - min)) * 100}%`);
          if (Number(number.value) !== q || number.value === '') number.value = String(q);
          for (const { mod, cell } of rows) {
            const e = effect(mod, q);
            cell.className = effectClass(e.better) ?? '';
            cell.textContent = effectText(e);
          }
          const on = picked.includes(i);
          node.classList.toggle('bp-slot-off', !on);
          if (pick) pick.checked = on;
        },
      };
    });

    function update() {
      for (const s of slots) s.draw();
      const stats = craftResult(bp, qualities, active());
      const value = (n, unit) => `${num(n, 1)}${unit ? ` ${unit}` : ''}`;
      result.replaceChildren(stats.length
        ? el('table', { class: 'bp-tbl' },
          el('thead', {}, el('tr', {}, ['Wert', 'Grundwert', 'Ergebnis'].map((h) => el('th', { scope: 'col' }, h)))),
          el('tbody', {}, stats.map((s) => el('tr', {},
            el('td', {}, s.name),
            el('td', {}, s.base === undefined ? '–' : value(s.base, s.unit)),
            el('td', { class: effectClass(s.better) }, s.result === undefined ? effectText(s) : [value(s.result, s.unit), el('small', {}, effectText(s))])))))
        : el('p', { class: 'bp-dim' }, 'Zu diesem Bauplan ist keine Wirkung der Qualität bekannt.'));
      const table = (rows) => el('table', { class: 'bp-tbl' }, el('tbody', {}, rows.map(([m, n, u]) => el('tr', {}, el('td', {}, m), el('td', {}, amount(n, u))))));
      needs.replaceChildren(
        el('h3', {}, 'Material'), table(totalCosts(bp, copies, active())),
        el('h3', {}, 'Bauzeit'), el('p', { class: 'bp-dim' }, duration((bp.time ?? 0) * copies)),
        ...(bp.returns.length && !bp.choose ? [el('h3', {}, 'Beim Zerlegen zurück'), table(bp.returns.map(([m, n, u]) => [m, +(n * copies).toFixed(4), u]))] : []),
      );
    }

    const copiesInput = el('input', { class: 'input', id: 'bp-copies', type: 'number', inputmode: 'numeric', min: 1, max: 999, step: 1, value: 1 });
    copiesInput.addEventListener('input', () => {
      const n = Math.round(Number(copiesInput.value));
      if (n >= 1 && n <= 999) { copies = n; update(); }
    });
    copiesInput.addEventListener('change', () => { copiesInput.value = String(copies); });

    const presets = [0, 250, 500, 750, 1000].map((q) => button(String(q), { title: `Alle Materialien auf Qualität ${q}`, onclick: () => {
      for (const s of slots) s.setQuality(q);
      update();
    } }));

    const view = el('div', { class: 'bp-calc' },
      el('div', {},
        bp.slots.some((s) => s.mods.length) ? el('div', { class: 'bp-tools' }, el('span', {}, 'Qualität für alle:'), presets) : null,
        bp.choose ? el('p', { class: 'bp-dim', style: 'margin-bottom: 12px' }, SLOT_NEED(bp.choose, bp.slots.length)) : null,
        el('div', { class: 'bp-slots' }, slots.map((s) => s.node))),
      el('div', { class: 'bp-side' },
        panel({ title: 'Ergebnis', id: 'bp-h-result' }, el('div', { class: 'panel-body' }, result)),
        panel({ title: 'Bedarf', id: 'bp-h-need' }, el('div', { class: 'panel-body' }, el('div', { class: 'bp-num' }, el('label', { class: 'field-label', for: 'bp-copies' }, 'Anzahl'), copiesInput), needs))));
    update();
    return view;
  }

  function rewardsPanel(bp) {
    const rows = bp.rewards;
    const head = { title: 'Aufträge mit diesem Bauplan', id: 'bp-h-rewards', cls: 'bp-rewards', tag: rows.length ? String(rows.length) : null };
    if (!rows.length) return panel(head, el('div', { class: 'panel-body' }, el('p', { class: 'bp-dim' }, bp.known ? 'Diesen Bauplan kennst du von Anfang an.' : 'In den Spieldaten steht kein Auftrag, der diesen Bauplan bringt.')));
    const f = { giver: '', type: '', system: '', sort: 'chance' };
    const body = el('tbody');
    const info = el('p', { class: 'bp-dim', role: 'status' });
    const values = (get) => [...new Set(rows.flatMap(get).filter(Boolean))].sort();
    const filter = (key, label, options) => (options.length > 1 ? select(`bp-r-${key}`, label, [['', 'Alle'], ...options.map((o) => [o, o])], '', (v) => { f[key] = v; draw(); }) : null);
    const order = {
      chance: (a, b) => b.chance - a.chance || b.rep - a.rep,
      rep: (a, b) => b.rep - a.rep,
      title: () => 0,
    };
    function draw() {
      const hits = rows
        .filter((r) => (!f.giver || r.giver === f.giver) && (!f.type || r.type === f.type) && (!f.system || r.systems.includes(f.system)))
        .sort((a, b) => order[f.sort](a, b) || a.title.localeCompare(b.title, 'de'));
      info.textContent = `${hits.length} von ${rows.length} Aufträgen`;
      body.replaceChildren(...hits.map((r) => el('tr', {},
        el('td', {}, r.title, el('small', {}, [r.giver, r.rank && `ab ${r.rank}`, r.type, r.illegal && 'illegal', r.once && 'nur einmal'].filter(Boolean).join(' · '))),
        el('td', {}, r.systems.join(', ') || '–'),
        el('td', {}, r.rep ? `+${fmtInt(r.rep)}` : '–'),
        el('td', { class: 'bp-up' }, `${num(r.chance, 1)} %`))));
    }
    draw();
    return panel(head, el('div', { class: 'panel-body' },
      el('div', { class: 'bp-bar' }, filter('giver', 'Auftraggeber', values((r) => r.giver)), filter('type', 'Missionstyp', values((r) => r.type)), filter('system', 'System', values((r) => r.systems)),
        select('bp-r-sort', 'Sortieren', Object.entries(REWARD_SORTS), f.sort, (v) => { f.sort = v; draw(); })),
      info,
      el('div', { class: 'bp-scroll' }, el('table', { class: 'bp-tbl' }, el('thead', {}, el('tr', {}, ['Auftrag', 'System', 'Ruf', 'Chance'].map((h) => el('th', { scope: 'col' }, h)))), body))));
  }

  const credits = () => el('p', { class: 'bp-credits' }, `Quelle: Spieldaten ${version} (scunpacked-data)`,
    data.extra ? [`, ergänzt um ${data.extra.count} Baupläne aus ${newest} von `, data.extra.sources.map((s, i) => [i ? (i === data.extra.sources.length - 1 ? ' und ' : ', ') : null, el('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer' }, s.name)]), ` (Stand ${data.extra.date.split('-').reverse().join('.')})`] : null,
    `. Wirken mehrere Materialien auf denselben Wert, sind ihre Faktoren multipliziert. Nach einem Patch können die Werte abweichen.`);

  listView.append(
    pageHead(api, { title: 'Blueprints', meta: [chip('Stand', newest)] }),
    panel({}, el('div', { class: 'panel-body' }, el('div', { class: 'bp-cats', role: 'group', 'aria-label': 'Kategorie' }, catBtns), bar)),
    count,
    grid,
    more,
    credits(),
  );
  renderBar();
  renderList();
  return cleanup;
}
