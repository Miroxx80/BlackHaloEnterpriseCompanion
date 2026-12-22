// Mining Companion: Scan eingeben, Loadout wählen, Ergebnis wie Bedrock. Rechnet auf dem PC (POST /api/mining/calc).
// Aussehen: gemeinsame Bausteine aus shell.css (Design "Industrial"), hier nur wenige Ergänzungen mit Präfix "mn-".
import { profileHints } from '/profileHints.js';
import { el, icon, chip, hintChip, pageHead, button, notice, fmtInt, fmtDec } from '/ui.js';

const STYLE = `
.mn-dist { margin: 10px 0 0; font-size: var(--fs-s); color: var(--text-dim); line-height: 1.6; }
.mn-dist b { color: var(--text); font-family: var(--font-mono, monospace); font-weight: 600; white-space: nowrap; }
.mn-sig-list { display: grid; gap: 6px; margin: 12px 0 0; padding: 0; list-style: none; }
.mn-sig-item { display: grid; grid-template-columns: 52px 1fr; gap: 10px; align-items: start; padding: 8px 10px; border: 1px solid var(--line); background: var(--bg-2, transparent); }
.mn-sig-item.out { opacity: .55; }
.mn-sig-item b { font-family: var(--font-head); font-size: 17px; letter-spacing: .02em; }
.mn-sig-pct { font-family: var(--font-mono, monospace); font-size: var(--fs-s); color: var(--accent, inherit); text-align: right; padding-top: 2px; }
.mn-sig-notes { display: block; font-size: var(--fs-s); color: var(--text-dim); margin-top: 2px; }
.mn-sig details { margin-top: 12px; }
.mn-sig summary { cursor: pointer; color: var(--text-dim); font-size: var(--fs-s); }
.mn-sig table { border-collapse: collapse; margin-top: 8px; font-size: var(--fs-s); width: 100%; }
.mn-sig td, .mn-sig th { padding: 3px 8px; border-bottom: 1px solid var(--line); text-align: right; white-space: nowrap; }
.mn-sig td:first-child, .mn-sig th:first-child, .mn-sig td.l { text-align: left; }
.mn-sig .tbl { overflow-x: auto; }
.mn-live { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 4px 0 12px; }
.mn-live-list { display: grid; gap: 6px; margin: 0 0 12px; padding: 0; list-style: none; }
.mn-live-item { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 8px 10px; border: 1px solid var(--line); cursor: pointer; }
.mn-live-item:hover, .mn-live-item:focus-visible { border-color: var(--accent, currentColor); }
.mn-live-item > span { min-width: 0; }
.mn-sig .fields { grid-template-columns: repeat(auto-fill, minmax(min(160px, 100%), 1fr)); }
.mn-sig .field, .mn-sig .select { min-width: 0; max-width: 100%; }
.mn-live-item b, .mn-live-item .mn-sig-notes { overflow-wrap: anywhere; }
.mn-live-item .val { font-family: var(--font-mono, monospace); font-size: 18px; }
.mn-live-item .age { font-size: var(--fs-s); color: var(--text-dim); white-space: nowrap; }
.mn-live-item.old { opacity: .55; }
.mn-live-item.unsure { border-color: var(--warn); border-style: dashed; cursor: default; }
.mn-live-item.unsure:hover { border-color: var(--warn); }
.mn-live-q { font-family: var(--font-head); font-size: 20px; font-weight: 700; color: var(--warn); min-width: 1.2em; text-align: center; }
.mn-live-alts { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; min-width: 0; }
.mn-live-alts .or { font-size: var(--fs-s); color: var(--text-dim); }
.mn-alt { appearance: none; font: inherit; color: inherit; text-align: left; background: transparent; border: 1px solid color-mix(in srgb, var(--warn) 45%, var(--line)); padding: 3px 7px; cursor: pointer; max-width: 100%; }
.mn-alt:hover, .mn-alt:focus-visible { border-color: var(--warn); }
.mn-alt b { font-family: var(--font-head); font-size: 15px; color: var(--warn); overflow-wrap: anywhere; }
.mn-alt small { display: block; font-family: var(--font-mono, monospace); font-size: var(--fs-xs, 11px); color: var(--text-dim); }
.mn-alt.twin { border-style: dotted; }
/* Wahrscheinlichste Möglichkeit groß vorn, die übrigen klein dahinter */
.mn-alt.lead b { font-size: 18px; }
.mn-alt.lead small { font-size: 13px; color: var(--text); }
.mn-alt.minor { padding: 2px 5px; opacity: .8; }
.mn-alt.minor b { font-size: 12px; }
.mn-alt.minor small { font-size: 10px; }
.mn .verdict { cursor: default; }
.mn .result { scroll-margin-top: 20px; }
.mn-editor .panel-body { display: grid; gap: 16px; }
.mn-editor .fields { grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); }
.mn-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.mn-dim { margin: 0; font-size: var(--fs-s); color: var(--text-dim); }
.mn-auto-place { display: flex; align-items: center; gap: 8px; min-height: 36px; font-size: var(--fs-s); }
.mn-msg:empty { display: none; }
.mn-msg { margin: 0; font-size: var(--fs-s); color: var(--bad); }
.mn-empty { margin: 0; padding: 18px; color: var(--text-dim); }
.mn-sync { margin-left: auto; font-size: var(--fs-xs); color: var(--text-faint); }
.mn-sync.bad { color: var(--bad); }
.mn .mn-check { border-color: var(--warn) !important; box-shadow: 0 0 0 1px var(--warn), 0 0 0 4px color-mix(in srgb, var(--warn) 18%, transparent); }
.mn-checkbar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; margin: 0 0 14px; padding: 6px 6px 6px 12px; border: 1px solid var(--warn); background: color-mix(in srgb, var(--warn) 10%, var(--s1)); font-size: 14px; }
.mn-checkbar b { color: var(--warn); font-family: var(--font-head); letter-spacing: .08em; text-transform: uppercase; }
.mn-checkbar .grow { flex: 1; min-width: 160px; font-size: 13px; line-height: 1.35; }
.mn-checkbar .btn { min-height: 34px; padding: 0 12px; }
.mn-ocr-notes { display: grid; gap: 8px; margin: 0 0 16px; }
.mn-scanlive { margin: 0 0 12px; font-family: var(--font-mono, monospace); letter-spacing: .02em; }
.mn-ocr-notes:empty { display: none; }
.mn-variants { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; font-size: var(--fs-s); color: var(--text-dim); }
.mn-variants b { font-family: var(--font-head); letter-spacing: .06em; text-transform: uppercase; font-weight: 700; }
.mn-c-ok { color: var(--ok); }
.mn-c-warn { color: var(--warn); }
.mn-c-bad { color: var(--bad); }
.mn .advice.mn-bad .ic, .mn .advice.mn-bad strong { color: var(--bad); }
.mn-compbar { display: flex; height: 8px; margin-top: 12px; background: var(--s3); overflow: hidden; }
.mn-compbar > i { flex: none; height: 100%; background: var(--oc); box-shadow: inset -1px 0 0 var(--bg-deep); }
.mn-sw { display: inline-block; width: 8px; height: 8px; margin-right: 8px; background: var(--oc); vertical-align: 1px; }
.mn-inert { --oc: repeating-linear-gradient(-45deg, var(--line-strong) 0 3px, var(--s3) 3px 6px); }
@media (max-width: 520px) {
  .mn .page-actions .select { min-width: 0; }
  .mn .result { scroll-margin-top: 72px; }
}

/* ===================== Mining-Cockpit: Anordnung =====================
   ab 1500 px: drei Spalten Radar | Scan | Ergebnis, jede scrollt für sich, die Seite nicht.
   1100–1499 px: links Reiter Radar | Scan, rechts "Radar live" (kurz) und das Ergebnis, immer sichtbar.
   unter 1100 px: Reiter Radar | Scan | Ergebnis (bleiben oben stehen), Ergebnis-Leiste unten. Zwischen 900 und 1099 px
   steht links noch die breite Leiste der Seite (248 px); für zwei Spalten bleibt dort zu wenig Platz. */

/* Seitenkopf in einer Zeile: Titel, Chips, Loadout */
.mn .page-head { align-items: center; gap: 10px 20px; margin-bottom: 14px; padding-bottom: 12px; }
.mn .page-title { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; min-width: 0; }
.mn .page-title .eyebrow { margin: 0; }
.mn .page-title h1 { font-size: 30px; }
.mn .page-meta { margin: 0; }
.mn .page-actions { align-self: center; }
.mn .page-actions .select { width: 300px; min-width: 200px; }
/* Texterkennung: kleine Auswahl im Stil eines Chips */
.mn-engine { display: contents; }
.mn-engine-chip { padding-right: 4px; cursor: pointer; }
.mn-engine-chip:hover { border-color: var(--line-strong); }
.mn-engine-chip:focus-within { outline: 2px solid var(--focus); outline-offset: 2px; }
.mn-chip-select {
  appearance: none; -webkit-appearance: none; height: 100%; margin: 0; padding: 0 20px 0 0; border: 0; border-radius: 0; cursor: pointer;
  background: transparent url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23aeb2b5' stroke-width='3' stroke-linecap='square'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E") no-repeat right 3px center / 12px;
  color: var(--text); font-family: var(--font-mono); font-size: 11px; font-weight: 600;
}
.mn-chip-select:focus { outline: none; }
.mn-chip-select:disabled { opacity: .6; cursor: progress; }
.mn-chip-select option { background: var(--s1); color: var(--text); }
.mn-engine-note { height: auto; min-height: 26px; padding: 3px 10px; white-space: normal; font-family: var(--font-body); font-size: var(--fs-xs); }

/* Reiter (nur unter 1500 px) */
.mn-tabs { display: none; }
.mn-tab {
  appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-width: 0; min-height: 48px; padding: 0 10px;
  border: 0; border-radius: 1px; background: transparent; color: var(--text-dim); cursor: pointer; touch-action: manipulation;
  font-family: var(--font-head); font-stretch: 87.5%; font-weight: 700; font-size: 15px; letter-spacing: .1em; text-transform: uppercase;
}
.mn-tab:hover { color: var(--text); }
.mn-tab .idx { font-family: var(--font-mono); font-size: 12px; font-weight: 500; letter-spacing: 0; color: var(--amber); }
.mn-badge { padding: 1px 6px; font-family: var(--font-mono); font-size: 11px; font-weight: 600; letter-spacing: 0; background: var(--ok); color: var(--on-signal); }
.mn-dot { display: inline-block; width: 8px; height: 8px; flex: none; background: var(--warn); }

/* Serverleistung: eine schmale Leiste über den Spalten */
.mn-srv { --lv: var(--text-dim); display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; flex: none; margin: 0 0 12px; padding: 6px 12px; background: var(--s1); border: var(--bw) solid var(--line); border-left: 4px solid var(--lv); }
.mn-srv[data-level="good"] { --lv: var(--ok); }
.mn-srv[data-level="fair"] { --lv: var(--warn); }
.mn-srv[data-level="bad"] { --lv: var(--bad); }
.mn-srv.is-warning { border-color: var(--bad); background: color-mix(in srgb, var(--bad) 13%, var(--s1)); }
.mn-srv-name { font-family: var(--font-head); font-stretch: 87.5%; font-weight: 700; font-size: 15px; letter-spacing: .1em; text-transform: uppercase; }
.mn-srv-fps { font-family: var(--font-mono); font-size: 16px; font-weight: 600; white-space: nowrap; }
.mn-srv-level { color: var(--lv); font-weight: 600; font-size: var(--fs-s); }
.mn-srv-text { flex: 1 1 200px; min-width: 0; font-size: var(--fs-s); color: var(--text-dim); }
.mn-srv svg.mn-srv-graph { width: 180px; height: 28px; flex: none; }
.mn-srv-graph path { fill: none; stroke: var(--text); stroke-width: 1.5; vector-effect: non-scaling-stroke; }
.mn-srv-graph line { stroke: var(--bad); stroke-width: 1; stroke-dasharray: 3 3; opacity: .7; vector-effect: non-scaling-stroke; }
.mn-srv .btn { min-height: 36px; width: 36px; padding: 0; }
.mn-srv form { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; flex-basis: 100%; padding: 8px 0 4px; border-top: var(--bw) solid var(--line); font-size: var(--fs-s); }
.mn-srv form[hidden] { display: none; }
.mn-srv form label { display: inline-flex; align-items: center; gap: 8px; min-height: 36px; }
.mn-srv form .input { width: 76px; min-height: 36px; height: 36px; }
.mn-srv form .btn { width: auto; padding: 0 12px; }

/* Spalten */
.mn-cockpit { display: grid; grid-template-columns: minmax(340px, .8fr) minmax(0, 1.2fr) minmax(380px, .9fr); gap: 16px; align-items: stretch; }
.mn-col { display: flex; flex-direction: column; gap: 12px; min-width: 0; container-type: inline-size; }
.mn-col > .panel { display: flex; flex-direction: column; }
.mn-col > .panel:last-child { flex: 1 0 auto; }
.mn-col > .panel > .panel-body:last-child { flex: 1 0 auto; }
.mn-sig > .panel-body { display: flex; flex-direction: column; }
.mn-sig details { margin-top: auto; padding-top: 12px; }
.mn-sig .mn-live { justify-content: space-between; margin: 0 0 10px; }
.mn-sig .mn-live:not(:has(> :not(:empty))) { display: none; }
.mn-live-hint { margin: -4px 0 12px; font-size: var(--fs-xs); color: var(--text-faint); }

/* Knöpfe im Kopf der Kästen: Live, Overlay; Am PC einlesen, Screenshot, Zurücksetzen */
.mn-head-actions { display: flex; align-items: center; gap: 6px; }
.mn-sig > .panel-head h2 { white-space: nowrap; }
.mn-sig > .panel-head .tag { display: none; }
.mn-head-actions:not(:has(> .btn:not([hidden]))) { display: none; }
.mn-head-actions .btn[aria-pressed="true"] { background: var(--amber); border-color: var(--amber); color: var(--on-amber); }
.mn-scanhead .mn-sync { margin-left: 0; text-align: right; }
.mn-scan-fields .field { align-content: start; }
.mn-scan-fields .seg { grid-template-columns: repeat(3, minmax(0, 1fr)); }
@container (min-width: 320px) { .mn .mn-scan-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@container (min-width: 600px) { .mn .mn-scan-fields { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px 12px; } }
/* Schmale Felder (2 Spalten am Handy, 4 Spalten am PC): Farbschalter kompakt */
@container (max-width: 459px) or (min-width: 600px) {
  .mn-scan-fields .seg-btn { gap: 4px; padding: 0 2px; font-size: 12px; letter-spacing: .04em; }
  .mn-scan-fields .swatch { width: 7px; height: 7px; }
}
/* Schmale Spalte: Knöpfe in eigener Zeile unter dem Titel des Kastens (Radar ab 420 px, Scan ab 450 px in einer Zeile) */
@container (max-width: 419px) {
  .mn-sig > .panel-head { flex-wrap: wrap; row-gap: 8px; padding-top: 10px; padding-bottom: 10px; }
  .mn-sig .mn-head-actions { flex: 1 1 100%; min-width: 0; }
  .mn-sig .mn-head-actions .btn:not(.btn-icon) { flex: 1 1 0; min-width: 0; }
}
@container (max-width: 449px) {
  .mn-scanhead { flex-wrap: wrap; row-gap: 8px; padding-top: 10px; padding-bottom: 10px; }
  .mn-scanhead .mn-head-actions { flex: 1 1 100%; min-width: 0; }
  /* Breite nach Text (drei Knöpfe verschieden lang), Rest gleichmäßig verteilt */
  .mn-scanhead .mn-head-actions .btn:not(.btn-icon) { flex: 1 1 auto; min-width: 0; }
  .mn-scanhead .mn-sync { margin-left: auto; }
}
/* Mit "Live lesen" sind es drei Text-Knöpfe (~470 px): Unter ~650 px passen sie nicht neben Titel und Status, dann
   auch hier in eine eigene Zeile; unter 520 px wie am Handy kompakt (ohne Symbol). Sonst ragte die Zeile über den
   Kasten hinaus (Seite scrollte seitlich) oder die Beschriftungen würden abgeschnitten. */
@container (min-width: 450px) and (max-width: 649px) {
  .mn-scanhead:has(.mn-scanlive-btn:not([hidden])) { flex-wrap: wrap; row-gap: 8px; padding-top: 10px; padding-bottom: 10px; }
  .mn-scanhead:has(.mn-scanlive-btn:not([hidden])) .mn-head-actions { flex: 1 1 100%; min-width: 0; }
  .mn-scanhead:has(.mn-scanlive-btn:not([hidden])) .mn-head-actions .btn:not(.btn-icon) { flex: 1 1 auto; min-width: 0; }
  .mn-scanhead:has(.mn-scanlive-btn:not([hidden])) .mn-sync { margin-left: auto; }
}
@container (min-width: 380px) and (max-width: 519px) {
  .mn-scanhead:has(.mn-scanlive-btn:not([hidden])) .mn-head-actions { gap: 4px; }
  .mn-scanhead:has(.mn-scanlive-btn:not([hidden])) .mn-head-actions .btn:not(.btn-icon) { gap: 6px; padding: 0 8px; font-size: 13px; letter-spacing: .04em; }
  .mn-scanhead:has(.mn-scanlive-btn:not([hidden])) .mn-head-actions .btn:not(.btn-icon) .ic { display: none; }
}
/* Sicherheitsnetz: Die Knopfzeile wird nie breiter als der Kasten (Beschriftung notfalls gekürzt) */
.mn-scanhead .mn-head-actions { min-width: 0; }
.mn-scanhead .mn-head-actions .btn:not(.btn-icon) { min-width: 0; }
.mn-scanhead .mn-head-actions .btn .lbl { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* Sehr schmal (Handy): Knöpfe enger, Beschriftung notfalls gekürzt statt über den Rand */
@container (max-width: 379px) {
  .mn-head-actions .btn:not(.btn-icon) { gap: 6px; padding: 0 8px; font-size: 13px; letter-spacing: .04em; }
  .mn-head-actions .btn .lbl { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  /* Scan: drei Knöpfe (Live lesen, Am PC einlesen, Screenshot) nebeneinander lesbar: Breite nach Text, ohne Symbol */
  .mn-scanhead .mn-head-actions { gap: 4px; }
  .mn-scanhead .mn-head-actions .btn:not(.btn-icon) { flex: 1 1 auto; padding: 0 6px; }
  .mn-scanhead .mn-head-actions .btn:not(.btn-icon) .ic { display: none; }
}
/* Sehr schmal: lange Erznamen dürfen umbrechen, sonst wird die Erz-Tabelle breiter als die Spalte */
@container (max-width: 379px) { .mn .ores td:first-child { white-space: normal; } }
/* Schmale Spalten: Zusatztexte im Kopf weg, Erz-Tabelle ohne Balken */
@container (max-width: 560px) { .mn-scanhead .tag { display: none; } }
@container (max-width: 489px) {
  .mn .ores .q .bar, .mn .ores tr.main td:first-child::after { display: none; }
  .mn .ores th, .mn .ores td { padding-left: 4px; padding-right: 4px; }
  .mn .ores th:first-child, .mn .ores td:first-child { padding-left: 14px; }
  .mn .ores th:last-child, .mn .ores td:last-child { padding-right: 14px; }
}

/* Zusammensetzung: am Handy einklappbar */
.mn-comp-toggle { display: none; }

/* "Radar live" kurz (nur 1100–1499 px, solange der Reiter Scan offen ist) */
.mn-col > .panel.mn-mini { display: none; flex: none; }
.mn-mini > .panel-head { min-height: 40px; }
.mn-mini > .panel-head h2 { font-size: 14px; }
.mn-mini-state { font-family: var(--font-mono); font-size: 11px; color: var(--text-faint); }
.mn-mini-state.on { color: var(--ok); }
.mn-mini-list { display: grid; gap: 2px; margin: 0; padding: 6px 8px; list-style: none; }
.mn-mini-item {
  display: grid; grid-template-columns: 64px minmax(0, 1fr) 8px; gap: 10px; align-items: center; width: 100%; min-height: 34px; padding: 2px 8px;
  border: var(--bw) solid transparent; background: transparent; color: inherit; font: inherit; font-size: 14px; text-align: left; cursor: pointer;
}
.mn-mini-item:hover { border-color: var(--line-strong); }
.mn-mini-item .val { font-family: var(--font-mono); font-size: 13px; color: var(--text-dim); }
.mn-mini-item .lab { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mn-mini-item > i { width: 8px; height: 8px; background: var(--ok); }
.mn-mini-item.unsure .lab { font-style: italic; color: var(--warn); }
.mn-mini-item.unsure > i { background: var(--warn); }
.mn-mini-item.old { opacity: .55; }

/* Ergebnis-Leiste (nur unter 1100 px, solange der Reiter Ergebnis zu ist) */
.mn-rbar { display: none; }

/* Loadout-Editor: Schublade über den Spalten */
.mn-editor {
  position: fixed; z-index: 50; top: 0; right: 0; bottom: 0; width: min(560px, 100%); overflow-y: auto; overscroll-behavior: contain;
  border-width: 0 0 0 var(--bw); border-radius: 0; box-shadow: -24px 0 48px rgb(0 0 0 / .55);
  padding-bottom: env(safe-area-inset-bottom);
}
.mn-editor > .panel-head { position: sticky; top: 0; z-index: 2; background: var(--s1); padding-top: env(safe-area-inset-top); }
.mn-backdrop { position: fixed; inset: 0; z-index: 45; background: rgb(10 11 13 / .62); }

/* Ab 1100 px: Seite so hoch wie das Fenster, die Spalten scrollen einzeln */
@media (min-width: 1100px) {
  body[data-view="mining"] main { display: flex; flex-direction: column; height: 100vh; height: 100dvh; padding: 18px 24px 20px; }
  body[data-view="mining"] #view { display: flex; flex-direction: column; flex: 1; min-height: 0; }
  .view.mn { display: flex; flex-direction: column; flex: 1; min-height: 0; width: 100%; max-width: none; }
  .mn-cockpit { flex: 1; min-height: 0; grid-template-rows: minmax(0, 1fr); }
  .mn-col { min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 1px; scrollbar-width: thin; scrollbar-color: var(--line-strong) transparent; }
  .mn-col > .panel::before { z-index: 3; }
  /* Kopf bleibt beim Scrollen der Spalte oben stehen. Er trägt die obere Kante und den Eck-Winkel des Kastens selbst
     (liegen ungescrollt genau auf denen des Kastens) und deckt den Rand der Spalte ab, damit nichts darüber durchscheint. */
  .mn-col > .panel > .panel-head:first-child {
    position: sticky; top: -1px; z-index: 2; margin-top: calc(-1 * var(--bw)); border-top: var(--bw) solid var(--line); background: var(--s1);
  }
  .mn-col > .panel > .panel-head:first-child::before {
    content: ""; position: absolute; z-index: 1; top: calc(-1 * var(--bw)); left: calc(-1 * var(--bw)); width: 14px; height: 14px; pointer-events: none;
    background: linear-gradient(var(--amber), var(--amber)) top left / 14px 2px no-repeat, linear-gradient(var(--amber), var(--amber)) top left / 2px 14px no-repeat;
  }
  .mn .panel-head .btn { min-height: 36px; padding: 0 12px; }
  .mn .panel-head .btn-icon { width: 36px; padding: 0; }
}

/* 1500–1799 px: Seitenkopf knapper, damit er in einer Zeile bleibt */
@media (min-width: 1500px) and (max-width: 1799px) {
  .mn .page-title .eyebrow, .mn-chip-model { display: none; }
  .mn .page-actions .select { width: 240px; min-width: 0; }
  .mn .page-actions .btn .lbl { display: none; }
  .mn .page-actions .btn { width: var(--field-h); padding: 0; }
}

/* 1100–1499 px: Tablet quer */
@media (min-width: 1100px) and (max-width: 1499px) {
  .mn .page-title .eyebrow, .mn-chip-model { display: none; }
  .mn .page-actions .select { width: 240px; min-width: 0; }
  .mn .page-actions .btn .lbl { display: none; }
  .mn .page-actions .btn { width: var(--field-h); padding: 0; }
  .mn-cockpit { grid-template-columns: minmax(440px, 1fr) minmax(300px, 420px); grid-template-rows: auto minmax(0, 1fr); row-gap: 0; }
  .mn-tabs { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); grid-column: 1; grid-row: 1; background: var(--s1); border: var(--bw) solid var(--line); border-bottom: 0; }
  .mn-tab[aria-selected="true"] { background: var(--s2); color: var(--text); box-shadow: inset 0 -3px 0 var(--amber); }
  .mn-tab-result { display: none; }
  .mn-col-radar, .mn-col-scan { grid-column: 1; grid-row: 2; }
  .mn-col-res { grid-column: 2; grid-row: 1 / span 2; }
  .mn[data-tab="radar"] .mn-col-scan, .mn:not([data-tab="radar"]) .mn-col-radar { display: none; }
  .mn-col-radar > .panel:first-child::before, .mn-col-scan > .panel:first-child::before,
  .mn-col-radar > .panel:first-child > .panel-head:first-child::before, .mn-col-scan > .panel:first-child > .panel-head:first-child::before { display: none; }
  .mn-col > .panel.mn-mini { display: flex; }
  .mn[data-tab="radar"] .mn-col > .panel.mn-mini { display: none; }
  /* Rechte Spalte knapper, damit Urteil und Laserleistung bei ca. 820 px Höhe ohne Scrollen zu sehen sind */
  .mn-mini > .panel-head { min-height: 36px; }
  .mn-mini-list { padding: 4px 8px; }
  .mn-mini-item { min-height: 28px; }
  .mn-col-res .readout { padding: 14px 16px 12px; }
  .mn-col-res .mass { font-size: 46px; }
  .mn-col-res .ore-main { margin-top: 6px; font-size: 20px; }
  .mn-col-res .stats { margin-top: 10px; }
  .mn-col-res .stats > div { padding: 5px 10px; }
  .mn-col-res .stats dd { font-size: 20px; }
  .mn-col-res .readout-own { margin-top: 6px; }
  .mn-col-res .ores th { padding-top: 7px; padding-bottom: 6px; }
  .mn-col-res .ores td { padding-top: 6px; padding-bottom: 6px; }
  .mn-col-res .result-body { gap: 12px; padding: 14px 16px; }
}

/* Unter 1100 px: Reiter Radar | Scan | Ergebnis, die Seite scrollt */
@media (max-width: 1099px) {
  .mn .page-head { flex-wrap: wrap; }
  .mn .page-title { display: contents; }
  .mn .page-title .eyebrow, .mn-chip-model { display: none; }
  .mn .page-title h1 { flex: none; font-size: 28px; }
  .mn .page-actions { flex: 1 1 200px; width: auto; min-width: 0; margin-left: 0; }
  .mn .page-actions .select { flex: 1; width: auto; min-width: 0; }
  .mn .page-meta { order: 3; flex-basis: 100%; }
  .mn-engine-chip { height: var(--field-h); }
  .mn-cockpit { grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .mn-tabs {
    position: sticky; top: 0; z-index: 15; display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 2px; padding: 2px;
    background: var(--bg); border: var(--bw) solid var(--line-strong); border-radius: var(--r-1); box-shadow: 0 -12px 0 var(--bg);
  }
  .mn-tab { min-height: 44px; font-size: 14px; gap: 6px; padding: 0 6px; }
  .mn-tab .idx { display: none; }
  .mn-tab[aria-selected="true"] { background: var(--amber); color: var(--on-amber); }
  .mn-tab[aria-selected="true"] .mn-badge { background: var(--bg-deep); color: var(--ok); }
  .mn:not([data-tab="radar"]) .mn-col-radar, .mn:not([data-tab="scan"]) .mn-col-scan, .mn:not([data-tab="result"]) .mn-col-res { display: none; }
  /* Zusammensetzung einklappbar */
  .mn-comp-head > h2 { display: none; }
  .mn-comp-toggle {
    display: flex; flex: 1; align-items: center; gap: 10px; min-width: 0; min-height: 48px; padding: 0; border: 0; background: transparent;
    color: var(--text); font: inherit; text-align: left; cursor: pointer;
  }
  .mn-comp-toggle .idx { font-family: var(--font-mono); font-size: 12px; color: var(--amber); }
  .mn-comp-toggle .t { font-family: var(--font-head); font-stretch: 87.5%; font-weight: 700; font-size: 15px; letter-spacing: .1em; text-transform: uppercase; }
  .mn-comp-toggle .s { margin-left: auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; font-size: var(--fs-s); color: var(--text-dim); white-space: nowrap; }
  .mn-comp-toggle[aria-expanded="true"] .s { visibility: hidden; }
  .mn-comp-toggle .ic { transform: rotate(180deg); color: var(--text-dim); }
  .mn-comp-toggle[aria-expanded="true"] .ic { transform: none; }
  .mn-comp-closed .mn-comp-body, .mn-comp-closed .mn-comp-add { display: none; }
  .mn-comp-closed .mn-comp-head { border-bottom: 0; }
  /* Ergebnis-Leiste: Urteil und Kernzahlen, Tippen öffnet den Reiter Ergebnis */
  .mn-rbar {
    position: fixed; z-index: 25; left: calc(var(--rail-w) + 16px); right: 16px; bottom: calc(8px + env(safe-area-inset-bottom));
    display: flex; align-items: center; gap: 10px; min-height: 52px; padding: 6px 12px 6px 22px;
    background: color-mix(in srgb, var(--pc, var(--ok)) 13%, var(--bg)); border: var(--bw) solid color-mix(in srgb, var(--pc, var(--ok)) 55%, transparent);
    box-shadow: 0 6px 18px rgb(0 0 0 / .55); color: var(--text); font-size: 14px; text-align: left; cursor: pointer; touch-action: manipulation;
  }
  .mn-rbar::before { content: ""; position: absolute; inset: 0 auto 0 0; width: 10px; background: repeating-linear-gradient(-45deg, var(--pc, var(--ok)) 0 4px, var(--bg) 4px 8px); }
  .mn-rbar b { flex: none; font-family: var(--font-head); font-stretch: 87.5%; font-weight: 800; font-size: 16px; letter-spacing: .08em; text-transform: uppercase; color: var(--pc, var(--ok)); }
  .mn-rbar span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-dim); font-size: 13px; }
  .mn-rbar .ic { transform: rotate(90deg); color: var(--text-dim); }
  .mn[data-tab="result"] .mn-rbar { display: none; }
  .mn:not([data-tab="result"]):has(.mn-rbar:not([hidden])) .mn-cockpit { padding-bottom: 68px; }
}
@media (max-width: 520px) {
  .mn-chip-build { display: none; }
  .mn-tabs { top: calc(var(--mn-topbar, 53px) + env(safe-area-inset-top)); }
  .mn-rbar { left: 16px; bottom: calc(var(--tabbar-h) + 8px + env(safe-area-inset-bottom)); }
}
`;

// Erzfarben für den Balken: aus der Palette abgeleitet (Haupterz bekommt Amber, Inert bleibt grau gestreift)
const ORE_COLORS = [
  'var(--amber)',
  'var(--ok)',
  'var(--warn)',
  'var(--focus)',
  'var(--amber-lo)',
  'color-mix(in srgb, var(--ok) 55%, var(--warn))',
  'color-mix(in srgb, var(--amber) 55%, var(--bad))',
  'var(--text-dim)',
];

/** Früher pro Gerät gespeicherter Scan; wird einmalig auf den Server übernommen, dann gelöscht. */
const LEGACY_SCAN_KEY = 'bh-mining-scan';
const OPTIONS_KEY = 'bh-mining-options';
/** Ort für die Signatur-Suche: lokale Kopie des Orts am PC (für alle Geräte gleich); ältere Versionen hatten ihn nur hier. */
const SIG_LOCATION_KEY = 'bh-mining-sig-location';
/** Zuletzt gewählter Reiter (Radar, Scan, Ergebnis) auf Handy und Tablet, je Gerät. */
const TAB_KEY = 'bh-mining-tab';
const TABS = ['radar', 'scan', 'result'];

const storage = {
  load(key, fallback) {
    try {
      const v = JSON.parse(localStorage.getItem(key) || 'null');
      return v ?? fallback;
    } catch {
      return fallback;
    }
  },
  save(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* Speicher nicht verfügbar */
    }
  },
  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* Speicher nicht verfügbar */
    }
  },
};

const isEmptyDraft = (d) =>
  !d.mass && !d.resistance && !d.instability && !d.scu && !d.gadget && d.parts.every((p) => !p.pct && !p.ore && !p.quality);

const emptyPart = () => ({ pct: '', ore: '', quality: '' });
const emptyScan = () => ({
  mass: '',
  resistance: '',
  resColor: 'white',
  instability: '',
  instColor: 'white',
  scu: '',
  gadget: '',
  parts: [emptyPart()],
  marks: {},
});

// ---- Zahlen aus der Eingabe (HUD-Schreibweisen erlaubt) ----

/** Ganze Zahl: "4,627" / "4.627" / "4627" -> 4627 (Tausendertrennzeichen werden ignoriert). */
function parseInt0(s) {
  const t = String(s).replace(/[\s.,']/g, '');
  return /^\d+$/.test(t) ? Number(t) : null;
}

/** Dezimalzahl: Komma oder Punkt als Dezimaltrennzeichen, "%" am Ende (auch mit Leerzeichen) erlaubt. */
function parseDec(s) {
  const t = String(s).replace(/\s*%\s*$/, '').trim().replace(',', '.');
  return t !== '' && /^\d*\.?\d+$/.test(t) ? Number(t) : null;
}

/** SCU wie im HUD: "5.54", "901.80m" (Milli) -> 0.9018. */
function parseScu(s) {
  const t = String(s).trim().toLowerCase().replace(/\s*scu$/, '');
  const milli = t.endsWith('m');
  const v = parseDec(milli ? t.slice(0, -1) : t);
  return v == null ? null : milli ? v / 1000 : v;
}

/** Zahl mit Vorzeichen (Crafting-Bonus): "10,5", "+10.5", "-5". Leer = 0. */
function parseSigned(s) {
  const t = String(s).replace(/\s*%\s*$/, '').trim().replace(',', '.');
  if (t === '') return 0;
  return /^[+-]?\d*\.?\d+$/.test(t) ? Number(t) : null;
}

/** aria-invalid setzen: nicht leer, aber nicht lesbar. */
function markInvalid(input, parse) {
  input.setAttribute('aria-invalid', String(input.value.trim() !== '' && parse(input.value) == null));
}

const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const fmtExp = (k) => String(k).replace('.', ',');

export async function mount(root, api) {
  const style = el('style', {}, STYLE);
  document.head.append(style);
  root.classList.add('mn');

  let data;
  let store;
  let shared; // { revision, scan } vom Server
  try {
    [data, store, shared] = await Promise.all([api.get('/api/mining/data'), api.get('/api/mining/loadouts'), api.get('/api/mining/scan')]);
  } catch (err) {
    root.append(pageHead(api, { title: 'Mining' }), notice('alert', `Mining-Daten nicht ladbar: ${err.message}`));
    return () => style.remove();
  }

  // Der aktuelle Scan liegt auf dem PC-Server und ist auf allen Geräten gleich (PC-Fenster, Handy, OCR).
  let scan = structuredClone(shared.scan);
  // Kennung dieses Geräts/Fensters, damit eigene Änderungen beim Verteilen nicht doppelt ankommen.
  // (crypto.randomUUID gibt es im LAN über http nicht, daher Math.random)
  const origin = `ui-${Math.random().toString(36).slice(2, 12)}`;
  let pending = []; // noch nicht gesendete Änderungen
  let pendingBase = ''; // OCR-Stand, auf den sie sich beziehen
  let inflight = false;
  let flushTimer = null;
  let retryTimer = null;
  let options = { ...data.defaults, ...storage.load(OPTIONS_KEY, {}) };
  let editing = null; // Kopie des Loadouts im Editor
  let timer = null;
  let seq = 0;
  let ignoredParts = 0;
  /** Handy: Zusammensetzung aufgeklappt? Anfangs nur, wenn schon etwas drinsteht. */
  let compOpen = scan.parts.some((p) => p.ore || p.pct !== '' || p.quality !== '');
  let lastSpoken = '';

  const byId = (list, id) => list.find((x) => x.id === id);
  const active = () => byId(store.loadouts, store.activeId) ?? store.loadouts[0];
  const oreById = new Map(data.ores.map((o) => [o.id, o]));
  // Grenzen vom Server (dieselben, die er beim Rechnen und Speichern prüft): Crafting-Bonus in %, Zeilen der
  // Zusammensetzung, Summe der Anteile ohne Hinweis
  const { powerBonus: BONUS_RANGE, maxParts: MAX_PARTS, pctSum: PCT_SUM } = data.limits;
  const modelName = () => (options.resistanceExponent === 1 ? 'linear' : 'Bedrock-Kurve');

  // ---------- Grundgerüst ----------
  const loadoutSelect = el('select', { class: 'select', 'aria-label': 'Loadout' });
  const editButton = el(
    'button',
    { type: 'button', class: 'btn', 'aria-label': 'Loadout bearbeiten', onclick: () => openEditor(active()) },
    icon('wrench', 's'),
    el('span', { class: 'lbl' }, 'Loadout bearbeiten'),
  );
  const buildChip = chip('Spieldaten', data.build.replace(/-LIVE.*/, ''));
  buildChip.classList.add('mn-chip-build');
  const modelChip = chip('Modell', modelName());
  modelChip.classList.add('mn-chip-model');
  const hintBox = el('span', { class: 'hint-chips' });
  const renderHints = (profile) => hintBox.replaceChildren(...profileHints(profile, { dataBuild: data.build, ocr: true }).map(hintChip));
  // Texterkennung wählen (für alle Geräte, am PC gespeichert): BlackHaloOCR (eigenes Modell, Standard) oder PaddleOCR.
  // Wirkt sofort für Screenshot und Live-Lesen der Radar-Signaturen. Klein im Seitenkopf, im Stil eines Chips.
  const engineSelect = el('select', { class: 'mn-chip-select', 'aria-label': 'Texterkennung' });
  const engineNote = el('span', { class: 'chip is-warn mn-engine-note', role: 'note', hidden: true });
  const engineField = el(
    'span',
    { class: 'mn-engine', hidden: true },
    el('label', { class: 'chip mn-engine-chip' }, 'Texterkennung', engineSelect),
    engineNote,
  );
  // Leistung für "Live lesen" (für alle Geräte, der PC liest; am PC gespeichert): Sparsam (Standard) oder Power.
  // Sichtbar wie der Knopf "Live lesen" nur mit Desktop-App (scanLive.capture).
  const liveModeSelect = el(
    'select',
    { class: 'mn-chip-select', 'aria-label': 'Leistung für Live lesen' },
    el('option', { value: 'sparsam' }, 'Sparsam'),
    el('option', { value: 'power' }, 'Power'),
  );
  const liveModeField = el(
    'span',
    { class: 'mn-engine', hidden: true },
    el(
      'label',
      { class: 'chip mn-engine-chip', title: 'Leistung für Live lesen (gilt für alle Geräte, der PC liest). Sparsam: wie bisher, höchstens ~0,3 CPU-Kern über 10 s. Power: liest nach einem Steinwechsel öfter, kurz bis ~0,9 Kern, über 10 s höchstens ~0,6.' },
      'Live lesen',
      liveModeSelect,
    ),
  );
  const head = pageHead(api, {
    title: 'Mining',
    meta: [buildChip, engineField, liveModeField, modelChip, hintBox],
    actions: [loadoutSelect, editButton],
  });
  renderHints(api.profile());
  api.onProfile(renderHints);

  const scanPanel = el('div', { class: 'panel' });
  const resultContent = el('div', {});
  // Nur das Urteil vorlesen lassen (feste Live-Region, nicht das ganze Ergebnis nach jedem Tastendruck). Liegt außerhalb
  // der Spalten: Ein ausgeblendeter Reiter würde sonst nichts vorlesen.
  const spoken = el('div', { class: 'sr-only', 'aria-live': 'polite' });
  const resultPanel = el(
    'section',
    { class: 'panel result', 'aria-labelledby': 'mn-h-res' },
    el('div', { class: 'panel-head' }, el('h2', { id: 'mn-h-res' }, el('span', { class: 'idx' }, '03'), 'Ergebnis'), el('span', { class: 'live' }, el('i', {}), 'LIVE')),
    resultContent,
  );
  // Loadout-Editor: Schublade über den Spalten (Klick daneben oder Esc schließt). Solange sie offen ist, ist die Seite
  // dahinter gesperrt (inert) und Tab bleibt in der Schublade.
  const editorPanel = el('section', { class: 'panel mn-editor', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'mn-h-editor', hidden: true });
  const editorBackdrop = el('div', { class: 'mn-backdrop', hidden: true, onclick: () => closeEditor() });
  const onEditorKey = (e) => {
    if (editorPanel.hidden) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeEditor();
      return;
    }
    if (e.key !== 'Tab') return;
    const items = [...editorPanel.querySelectorAll('button, input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled && x.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const at = document.activeElement;
    let to = null;
    if (!editorPanel.contains(at)) to = e.shiftKey ? last : first;
    else if (e.shiftKey && at === first) to = last;
    else if (!e.shiftKey && at === last) to = first;
    if (to) {
      e.preventDefault();
      to.focus();
    }
  };
  document.addEventListener('keydown', onEditorKey);

  // ---------- Reiter (Handy und Tablet) ----------
  // Unter 1500 px stehen Radar und Scan auf Reitern, unter 1100 px auch das Ergebnis. Der zuletzt gewählte Reiter bleibt
  // je Gerät gespeichert. Ab 1500 px sind die Reiter ausgeblendet, alle drei Spalten stehen nebeneinander.
  const phoneMq = window.matchMedia('(max-width: 1099px)');
  const wideMq = window.matchMedia('(min-width: 1500px)');
  let tab = TABS.includes(storage.load(TAB_KEY, 'scan')) ? storage.load(TAB_KEY, 'scan') : 'scan';
  const radarCount = el('span', { class: 'mn-badge', hidden: true });
  const scanDot = el('span', { class: 'mn-dot', hidden: true, title: 'Werte bitte prüfen' });
  // Handy: derselbe Punkt am Kopf der Zusammensetzung, wenn darin Felder zu prüfen sind (pflegt updateCheckBar)
  const compDot = el('span', { class: 'mn-dot', hidden: true, title: 'Werte bitte prüfen' });
  const tabButton = (id, ...label) =>
    el('button', { type: 'button', role: 'tab', id: `mn-tab-${id}`, class: `mn-tab mn-tab-${id}`, 'aria-controls': `mn-col-${id}`, 'data-tab': id, onclick: () => selectTab(id, true) }, ...label);
  const tabButtons = [
    tabButton('radar', 'Radar', radarCount),
    tabButton('scan', el('span', { class: 'idx' }, '01'), 'Scan', scanDot),
    tabButton('result', el('span', { class: 'idx' }, '03'), 'Ergebnis'),
  ];
  const tabList = el('div', { class: 'mn-tabs', role: 'tablist', 'aria-label': 'Mining-Bereiche' }, ...tabButtons);
  // Pfeiltasten wechseln den Reiter (wie bei Reitern üblich), Tab springt in den Inhalt
  tabList.addEventListener('keydown', (e) => {
    const shown = tabButtons.filter((b) => b.offsetParent !== null);
    const i = shown.indexOf(document.activeElement);
    if (i < 0) return;
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: shown.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = shown[(to + shown.length) % shown.length];
    selectTab(next.dataset.tab, true);
    next.focus();
  });
  const radarCol = el('div', { class: 'mn-col mn-col-radar', id: 'mn-col-radar' });
  const scanCol = el('div', { class: 'mn-col mn-col-scan', id: 'mn-col-scan' }, scanPanel);
  const resultCol = el('div', { class: 'mn-col mn-col-res', id: 'mn-col-result' });
  const cockpit = el('div', { class: 'mn-cockpit' }, tabList, radarCol, scanCol, resultCol);

  /** Sichtbarer Reiter: Auf dem Tablet steht das Ergebnis immer rechts, dort gilt "Ergebnis" als "Scan". */
  const shownTab = () => (tab === 'result' && !phoneMq.matches ? 'scan' : tab);
  function applyTab() {
    const shown = shownTab();
    root.dataset.tab = shown;
    const tabs = !wideMq.matches;
    for (const b of tabButtons) {
      const on = b.dataset.tab === shown;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    }
    // Reiter-Bereiche nur auszeichnen, solange es Reiter gibt (das Ergebnis auf dem Tablet ist immer sichtbar)
    for (const [col, id] of [[radarCol, 'radar'], [scanCol, 'scan'], [resultCol, 'result']]) {
      const panel = tabs && (id !== 'result' || phoneMq.matches);
      if (panel) {
        col.setAttribute('role', 'tabpanel');
        col.setAttribute('aria-labelledby', `mn-tab-${id}`);
      } else {
        col.removeAttribute('role');
        col.removeAttribute('aria-labelledby');
      }
    }
  }
  /** Reiter wählen; user: vom Nutzer gewählt (merken). Ist die Leiste oben angeheftet, beginnt der neue Inhalt unter ihr. */
  function selectTab(id, user = false) {
    if (!TABS.includes(id)) return;
    tab = id;
    if (user) storage.save(TAB_KEY, id);
    applyTab();
    if (phoneMq.matches) {
      const bar = tabList.getBoundingClientRect();
      const top = cockpit.getBoundingClientRect().top;
      // Leiste angeheftet (Inhalt darüber weggescrollt): so weit zurück, dass sie wieder an ihrem Platz steht
      if (top < bar.top - 1) window.scrollTo({ top: window.scrollY + top - bar.top });
    }
  }
  phoneMq.addEventListener('change', applyTab);
  wideMq.addEventListener('change', applyTab);

  // Handy: Ergebnis-Leiste unten (Urteil und Kernzahlen), Tippen öffnet den Reiter Ergebnis.
  const resultBarWord = el('b', {});
  const resultBarText = el('span', {});
  const resultBar = el(
    'button',
    { type: 'button', class: 'mn-rbar', hidden: true, onclick: () => selectTab('result', true) },
    resultBarWord,
    resultBarText,
    icon('up', 's'),
  );

  let liveClock = null;
  // Was die Texterkennung kann (Aufnahme am PC, Erkennungen): einmal holen, Overlay und OCR-Bereich lesen es beide
  const ocrInfo = api.get('/api/mining/ocr');

  // ---------- Overlay über dem Spiel ----------
  // Fenster einschalten: Tray-Menü der Desktop-App. Hier: Schalter im Kopf des Kastens Radar-Signatur, neben "Live"
  // (für alle Geräte gleich). Nur sichtbar, wenn Black Halo als Desktop-App läuft. info: nur für Fehler.
  function overlayToggle() {
    const visible = button('Overlay an', { iconName: 'target', onclick: () => set({ visible: !state?.visible }) });
    visible.hidden = true;
    visible.title = 'Zeigt beim Live-Lesen die Deutung jeder Radar-Signatur direkt neben dem Marker im Spiel (Fenster im Tray-Menü einschalten)';
    const info = el('span', { class: 'mn-dim', role: 'status' });
    let state = null;
    const render = () => {
      if (!state) return;
      visible.querySelector('.lbl').textContent = state.visible ? 'Overlay aus' : 'Overlay an';
      visible.setAttribute('aria-label', state.visible ? 'Overlay aus' : 'Overlay an');
      visible.setAttribute('aria-pressed', String(state.visible));
      info.textContent = '';
    };
    const set = async (patch) => {
      try {
        state = await api.post('/api/mining/overlay', patch);
        render();
      } catch (err) {
        info.textContent = err.message;
      }
    };
    Promise.all([api.get('/api/mining/overlay'), ocrInfo])
      .then(([s, o]) => {
        state = s;
        visible.hidden = !o.capture;
        render();
      })
      .catch(() => {});
    api.on('overlay', (s) => {
      state = s;
      render();
    });
    return { button: visible, info };
  }
  // ---------- Serverleistung ----------
  // Server-FPS aus der Telemetrie des Spiels, Einstufung und Warnung rechnet der PC (serverPerf.ts).
  function serverBar() {
    const LEVELS = { good: 'gut', fair: 'mäßig', bad: 'schlecht' };
    const GAPS = {
      controls: 'Kein Wert: Die Server-FPS kommen über Controls. Controls unter Einstellungen → Allgemein einschalten.',
      connection: 'Kein Wert: keine Verbindung zur Telemetrie des Spiels.',
      notInGame: 'Kein Wert: gerade nicht im Spiel.',
      offline: 'Kein Wert: keine Verbindung zum PC.',
      frozen: 'Kein Wert: Das Spiel sendet seit einigen Sekunden dasselbe Bild.',
      debug: 'Kein Wert: Im Spiel „Game Telemetry Debug Info“ auf Yes stellen (Optionen, Comms, FOIP, VR & Head Tracking).',
      server: 'Der Server hat noch keine Werte gemeldet.',
    };
    const POINTS = 60; // Messungen in einer Minute (SERVER_HISTORY in serverPerf.ts)
    const svgNode = (tag, attrs) => {
      const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      return n;
    };
    const line = svgNode('path', {});
    const limit = svgNode('line', { x1: 0, x2: POINTS - 1 });
    const graph = svgNode('svg', { class: 'mn-srv-graph', viewBox: `0 0 ${POINTS - 1} 28`, preserveAspectRatio: 'none', role: 'img' });
    graph.append(limit, line);
    const fps = el('span', { class: 'mn-srv-fps' });
    const level = el('span', { class: 'mn-srv-level' });
    const text = el('span', { class: 'mn-srv-text' });
    // Vorgelesen wird nur, wenn eine Warnung kommt oder geht, nicht jede Zahl
    const said = el('span', { class: 'sr-only', role: 'status' });

    const limitInput = (label) => el('input', { class: 'input', type: 'number', min: 1, max: 60, step: 1, required: true, 'aria-label': label });
    const good = limitInput('Gut ab, Server-FPS');
    const bad = limitInput('Schlecht unter, Server-FPS');
    const overlay = el('input', { type: 'checkbox' });
    const message = el('span', { class: 'mn-dim', role: 'status' });
    const form = el(
      'form',
      { hidden: true, onsubmit: (e) => { e.preventDefault(); void save(); } },
      el('label', {}, 'Gut ab', good, 'FPS'),
      el('label', {}, 'Schlecht unter', bad, 'FPS'),
      el('label', {}, overlay, 'Im Overlay warnen'),
      button('Speichern', { iconName: 'save', type: 'submit' }),
      message,
    );
    const toggle = button('Grenzen einstellen', { iconName: 'wrench', iconOnly: true, onclick: () => {
      form.hidden = !form.hidden;
      toggle.setAttribute('aria-expanded', String(!form.hidden));
      message.textContent = '';
      if (!form.hidden) fill();
    } });
    toggle.setAttribute('aria-expanded', 'false');
    const bar = el('section', { class: 'mn-srv', 'aria-label': 'Serverleistung', hidden: true }, el('span', { class: 'mn-srv-name' }, 'Server'), fps, level, graph, text, toggle, form, said);

    let state = null;
    let receivedAt = 0;
    const fill = () => {
      good.value = state.settings.good;
      bad.value = state.settings.bad;
      overlay.checked = state.settings.overlay;
    };
    function render(next) {
      const warned = state?.warning ?? false;
      state = next;
      receivedAt = Date.now();
      const known = state.fps !== null;
      bar.hidden = false;
      bar.dataset.level = state.level ?? 'none';
      bar.classList.toggle('is-warning', state.warning);
      fps.hidden = level.hidden = !known;
      fps.textContent = known ? `${Math.round(state.fps)} FPS` : '';
      level.textContent = LEVELS[state.level] ?? '';
      text.textContent = known ? (state.warning ? 'Server langsam: Der Laser kann verzögert reagieren.' : '') : GAPS[state.gap] ?? 'Kein Wert.';
      if (state.warning !== warned) said.textContent = state.warning ? 'Warnung: Server langsam' : known ? 'Server wieder besser' : '';

      const values = state.history.filter((v) => v !== null);
      graph.style.display = values.length > 1 ? '' : 'none';
      const top = Math.max(30, ...values);
      const y = (v) => (26 - (v / top) * 24).toFixed(1);
      const start = POINTS - state.history.length;
      let pen = 'M';
      line.setAttribute('d', state.history.map((v, i) => {
        if (v === null) { pen = 'M'; return ''; }
        const point = `${pen}${start + i} ${y(v)}`;
        pen = 'L';
        return point;
      }).join(''));
      for (const k of ['y1', 'y2']) limit.setAttribute(k, y(state.settings.bad));
      if (values.length) graph.setAttribute('aria-label', `Server-FPS der letzten Minute: ${Math.round(Math.min(...values))} bis ${Math.round(Math.max(...values))}`);
    }
    async function save() {
      try {
        const saved = await api.post('/api/mining/server-perf', { good: good.valueAsNumber, bad: bad.valueAsNumber, overlay: overlay.checked });
        render(saved);
        message.textContent = saved.notSaved ?? 'Gespeichert.';
      } catch (err) {
        message.textContent = err.message;
      }
    }
    const load = () => api.get('/api/mining/server-perf').then(render).catch(() => {});
    void load();
    api.on('server-perf', render);
    // Mit Messwert meldet sich der PC jede Sekunde. Bleibt das aus, keine alte Zahl stehen lassen und neu nachfragen
    const watch = setInterval(() => {
      if (!state) { void load(); return; }
      if (state.fps !== null && Date.now() - receivedAt > 5000) {
        render({ ...state, fps: null, level: null, warning: false, gap: 'offline' });
      }
      if (state.gap === 'offline') void load();
    }, 2500);
    return { bar, stop: () => clearInterval(watch) };
  }

  // ---------- Radar-Signatur deuten ----------
  // Zahl vom Radar eingeben -> mögliche Vorkommen (Erz x Steine, Bodenfelder, Wracks). Rechnet der PC.
  function signaturePanel() {
    const sig = data.signatures;
    const input = el('input', { class: 'input', inputmode: 'numeric', autocomplete: 'off', placeholder: 'z. B. 16.960', 'aria-label': 'Signatur vom Radar' });
    const place = el(
      'select',
      { class: 'select', 'aria-label': 'Ort (optional)' },
      el('option', { value: '' }, 'Ort: egal'),
      ...['Stanton', 'Pyro', 'Nyx'].map((system) =>
        el('optgroup', { label: system }, ...sig.locations.filter((l) => l.system === system).map((l) => el('option', { value: l.id }, l.name))),
      ),
    );
    place.value = storage.load(SIG_LOCATION_KEY, '') || '';
    if (place.value && !sig.locations.some((l) => l.id === place.value)) place.value = '';
    const out = el('div', { role: 'status', 'aria-live': 'polite' });
    let timer = null;
    let seq = 0;
    const lookup = async () => {
      const text = input.value.trim();
      if (!text) return out.replaceChildren();
      const my = ++seq;
      try {
        const q = new URLSearchParams({ value: text, ...(place.value ? { location: place.value } : {}) });
        const r = await api.get(`/api/mining/signature?${q}`);
        if (my !== seq) return;
        const parts = [
          ...r.notes.map((n) => el('p', { class: 'mn-dim' }, n)),
          el(
            'ul',
            { class: 'mn-sig-list' },
            ...r.candidates.map((c) =>
              el(
                'li',
                { class: `mn-sig-item${c.outOfPlace ? ' out' : ''}` },
                el('span', { class: 'mn-sig-pct' }, `${Math.round(c.weight * 100)} %`),
                el('span', {}, el('b', {}, c.label), c.notes.length ? el('span', { class: 'mn-sig-notes' }, c.notes.join(' · ')) : null),
              ),
            ),
          ),
          r.candidates.length ? null : el('p', { class: 'mn-dim' }, 'Nichts gefunden.'),
        ];
        out.replaceChildren(...parts.filter(Boolean));
      } catch (err) {
        if (my === seq) out.replaceChildren(notice('alert', err.message));
      }
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(lookup, 200);
    };
    input.addEventListener('input', schedule);
    place.addEventListener('change', () => {
      storage.save(SIG_LOCATION_KEY, place.value);
      schedule();
      placeBusyUntil = 0;
      shownAuto = false;
      // Gilt auch fürs Live-Lesen und das Overlay (für alle Geräte gleich)
      sendPlace({ location: place.value });
    });
    const sendPlace = (body) => api.post('/api/mining/signature/live', body).then((s) => { liveState = s; syncPlace(s); renderLive(); }).catch((err) => {
      renderAuto(liveState);
      liveStatus.textContent = err.message;
    });
    // Automatik: Der PC setzt den Ort aus dem Standort im Spiel, wenn er eindeutig ist (autoPlace.ts)
    const auto = el('input', { type: 'checkbox', onchange: () => sendPlace({ auto: auto.checked }) });
    const autoText = el('p', { class: 'mn-dim', role: 'status' });
    const AUTO_GAPS = {
      controls: 'Automatik braucht Controls mit Telemetrie. Es gilt deine Wahl.',
      connection: 'Automatik wartet auf Daten vom Spiel. Es gilt deine Wahl.',
      unclear: 'Automatik: Ort nicht eindeutig (z. B. im Gürtel). Es gilt deine Wahl.',
    };
    const renderAuto = (s) => {
      if (!s?.auto) return;
      auto.checked = s.auto.on;
      const name = sig.locations.find((l) => l.id === s.auto.place)?.name;
      const text = !s.auto.on ? '' : name ? `Automatisch erkannt: ${name}` : AUTO_GAPS[s.auto.gap] ?? '';
      if (autoText.textContent !== text) autoText.textContent = text;
    };
    // Während hier gewählt wird, die Auswahl nicht unter dem Finger ändern. Danach nachholen: Der Ort kann automatisch wechseln
    const PLACE_BUSY_MS = 8000;
    let placeBusyUntil = 0;
    let placeRetry = null;
    let shownAuto = false;
    for (const type of ['pointerdown', 'keydown']) place.addEventListener(type, () => { placeBusyUntil = Date.now() + PLACE_BUSY_MS; });
    /** Ort vom PC übernehmen (anderes Gerät hat ihn geändert), solange hier nicht gerade gewählt wird. */
    const syncPlace = (s) => {
      renderAuto(s);
      if (!s) return;
      const automatic = Boolean(s.auto?.on && s.auto.place);
      // Nie von Hand gewählt (null): Ein automatischer Ort, der wegfällt, darf nicht stehen bleiben
      const next = s.location ?? (shownAuto ? '' : place.value);
      if (next === place.value) {
        shownAuto = automatic;
        return;
      }
      const wait = placeBusyUntil - Date.now();
      if (wait > 0) {
        clearTimeout(placeRetry);
        placeRetry = setTimeout(() => syncPlace(liveState), wait);
        return;
      }
      if (next && !sig.locations.some((l) => l.id === next)) return;
      place.value = next;
      shownAuto = automatic;
      // Im Browser nur die Wahl von Hand merken
      if (!automatic) storage.save(SIG_LOCATION_KEY, place.value);
      if (input.value.trim()) schedule();
    };
    // Live: Zahlen vom Bildschirm (Desktop-App liest das Band um das Fadenkreuz); Tippen übernimmt den Wert oben
    const liveButton = button('Live lesen', { iconName: 'scan', onclick: () => toggleLive() });
    liveButton.hidden = true;
    const liveStatus = el('span', { class: 'mn-dim', role: 'status' });
    const liveList = el('ul', { class: 'mn-live-list', 'aria-label': 'Live gelesene Signaturen' });
    const liveHint = el('p', { class: 'mn-live-hint', hidden: true }, 'Tippen übernimmt den Wert ins Feld Signatur.');
    const overlay = overlayToggle();
    // Tablet: "Radar live" kurz neben dem Scan (rechte Spalte über dem Ergebnis). Tippen öffnet den Reiter Radar
    // (ein sicherer Eintrag übernimmt dabei seinen Wert ins Feld Signatur).
    const miniState = el('span', { class: 'mn-mini-state' });
    const miniList = el('ul', { class: 'mn-mini-list', 'aria-label': 'Live gelesene Signaturen, kurz' });
    const mini = el(
      'section',
      { class: 'panel mn-mini', 'aria-labelledby': 'mn-h-mini', hidden: true },
      el('div', { class: 'panel-head' }, el('h2', { id: 'mn-h-mini' }, 'Radar live'), miniState),
      miniList,
    );
    /** Live war beim letzten Stand an? (null: noch kein Stand) Wird Live eingeschaltet, geht der Reiter Radar auf. */
    let liveWasOn = null;
    let liveState = null;
    /** Texterkennung gewechselt (anderes Gerät oder hier): kurz sagen, warum die Liste leer ist. */
    let liveEngineSwitch = 0;
    let liveEngine = null;
    const age = (t) => {
      const s = Math.max(0, Math.round((Date.now() - t) / 1000));
      return s < 60 ? `vor ${s} s` : `vor ${Math.floor(s / 60)} min`;
    };
    const renderLive = () => {
      if (!liveState) return;
      if (liveEngine && liveState.engine && liveEngine !== liveState.engine) liveEngineSwitch = Date.now();
      liveEngine = liveState.engine ?? liveEngine;
      liveButton.hidden = !liveState.capture;
      const text = liveState.on ? 'Live aus' : 'Live lesen';
      liveButton.querySelector('.lbl').textContent = text;
      liveButton.setAttribute('aria-label', text);
      liveButton.setAttribute('aria-pressed', String(liveState.on));
      // Aufnahme "Screenshot" = langsamer Ersatzweg (schnelle Aufnahme nicht verfügbar, Grund in note)
      const how = liveState.method ? ` ${liveState.method === 'Screenshot' ? 'per Screenshot' : `per ${liveState.method}`}` : '';
      const why = liveState.method === 'Screenshot' && liveState.note ? `, ${liveState.note}` : '';
      const fps = liveState.fps ? ` · ${String(liveState.fps).replace('.', ',')} Bilder/s` : '';
      const engine = liveState.engine ? ` · ${liveState.engine}` : '';
      const switched = Date.now() - liveEngineSwitch < 15000 ? ` · Texterkennung gewechselt – Liste neu` : '';
      liveStatus.textContent = liveState.on
        ? `Live: ${liveState.status}${engine}${switched}${liveState.ms ? ` · ${liveState.ms} ms pro Bild (Aufnahme ${liveState.captureMs}${how}${why}, Erkennung ${liveState.readMs})${fps}` : ''}`
        : '';
      liveList.replaceChildren(...liveState.contacts.map((c) => (c.state === 'uncertain' ? uncertainItem(c) : confirmedItem(c))));
      const n = liveState.contacts.length;
      radarCount.textContent = String(n);
      radarCount.hidden = n === 0;
      liveHint.hidden = n === 0;
      renderMini();
      // Live gerade eingeschaltet (hier oder an einem anderen Gerät): Handy und Tablet zeigen den Reiter Radar. Nicht,
      // während hier gerade ein Scan-Feld bearbeitet wird; der Wechsel gilt nicht als eigene Wahl (wird nicht gemerkt).
      if (liveWasOn === false && liveState.on && !scanCol.contains(document.activeElement)) selectTab('radar');
      liveWasOn = Boolean(liveState.on);
    };
    const renderMini = () => {
      mini.hidden = !liveState.on && !liveState.contacts.length;
      miniState.textContent = liveState.on ? `● ${liveState.fps ? `${String(liveState.fps).replace('.', ',')} Bilder/s` : liveState.status}` : 'aus';
      miniState.classList.toggle('on', Boolean(liveState.on));
      miniList.replaceChildren(
        ...liveState.contacts.map((c) => {
          const unsure = c.state === 'uncertain';
          const lead = unsure ? c.alternatives[0] : null;
          const cls = !unsure && c.kind === 'class' ? c.alternatives[0] : null;
          const value = unsure ? lead?.value : c.value;
          const label = unsure
            ? `${lead?.label ?? 'unsicher'}${c.alternatives.length > 1 || c.more ? ' oder …' : ''}`
            : cls?.label ?? c.candidates?.[0]?.short ?? 'unbekannt';
          const num = value === null || value === undefined ? '…,000' : fmtInt(value);
          return el(
            'li',
            {},
            el(
              'button',
              {
                type: 'button',
                class: `mn-mini-item${unsure ? ' unsure' : ''}${Date.now() - c.lastSeen > 15000 ? ' old' : ''}`,
                'aria-label': `${num} ${label}${unsure ? ' (unsicher)' : ''}: im Radar zeigen`,
                onclick: () => {
                  if (!unsure) takeOver(c.value, cls);
                  selectTab('radar', true);
                },
              },
              el('span', { class: 'val' }, num),
              el('span', { class: 'lab' }, label),
              el('i', { 'aria-hidden': 'true' }),
            ),
          );
        }),
      );
    };
    /**
     * Wert oben übernehmen; die Klasse (Signatur auf ,000, Zahl nicht sicher) setzt keine Zahl und lässt das Feld, wie es
     * ist (eine eigene Eingabe bleibt stehen), sie sagt nur, was sie bedeutet.
     */
    const takeOver = (value, cls) => {
      if (value === null || value === undefined) {
        out.replaceChildren(el('p', { class: 'mn-dim' }, `${cls?.label ?? 'Bodenvorkommen/Bergung'}: ${cls?.note ?? 'Signatur endet auf ,000'}. Die genaue Zahl ist nicht sicher gelesen.`));
        return;
      }
      input.value = fmtInt(value);
      lookup();
    };
    const activate = (fn) => ({
      onclick: fn,
      onkeydown: (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          fn();
        }
      },
    });
    /** Bestätigt: Zahl (bei der Klasse nur, wenn genau bestätigt), Deutung, Alter. Tippen übernimmt den Wert oben. */
    const confirmedItem = (c) => {
      const cls = c.kind === 'class' ? c.alternatives[0] : null;
      const top = c.candidates?.[0];
      return el(
        'li',
        {
          class: `mn-live-item${Date.now() - c.lastSeen > 15000 ? ' old' : ''}`,
          tabindex: '0',
          role: 'button',
          title: cls && c.value === null ? 'Bodenvorkommen/Bergung (Zahl nicht sicher)' : 'Wert oben übernehmen',
          ...activate(() => takeOver(c.value, cls)),
        },
        el('span', { class: 'val' }, c.value !== null ? fmtInt(c.value) : '…,000'),
        el(
          'span',
          {},
          cls ? el('b', {}, cls.label) : top ? el('b', {}, top.short) : 'unbekannt',
          cls ? el('span', { class: 'mn-sig-notes' }, cls.note) : null,
          !cls && c.outOfPlace ? el('span', { class: 'mn-sig-notes' }, `kommt laut Spieldaten nicht bei ${placeName()} vor (Ort richtig? Lesefehler?)`) : null,
          !cls && top && c.candidates.length > 1 ? el('span', { class: 'mn-sig-notes' }, `mehrdeutig: ${c.candidates.map((x) => x.short).join(' / ')}`) : null,
        ),
        el('span', { class: 'age' }, age(c.lastSeen)),
      );
    };
    /**
     * Unsicher (gelb, gestrichelt, "?"): die Alternativen nach Beleg, jede als Deutung ("2× Beryl") mit der Zahl klein
     * darunter; die wahrscheinlichste groß vorn, die übrigen klein dahinter; die Klasse ohne Zahl. Tippen auf eine
     * Alternative übernimmt ihren Wert oben.
     */
    const uncertainItem = (c) => {
      const alts = [];
      c.alternatives.forEach((a, i) => {
        if (i) alts.push(el('span', { class: 'or' }, 'oder'));
        const num = a.value === null ? '…,000' : fmtInt(a.value);
        const more = a.value !== null && a.candidates?.length > 1 ? ` (auch ${a.candidates.slice(1).map((x) => x.short).join(', ')})` : '';
        alts.push(
          el(
            'button',
            {
              type: 'button',
              class: `mn-alt ${i ? 'minor' : 'lead'}${a.seen === 'twin' ? ' twin' : ''}`,
              title: a.value === null ? `${a.note}` : `${a.label}${more}: Wert oben übernehmen${a.seen === 'twin' ? ' (nicht gelesen, aber leicht verwechselbar)' : ''}`,
              onclick: () => takeOver(a.value, a),
            },
            el('b', {}, a.label),
            el('small', {}, num),
          ),
        );
      });
      if (c.more) alts.push(el('span', { class: 'or', title: `${c.more} weitere Möglichkeiten` }, '…'));
      return el(
        'li',
        { class: `mn-live-item unsure${Date.now() - c.lastSeen > 15000 ? ' old' : ''}`, title: 'Unsicher gelesen: eine der Möglichkeiten' },
        el('span', { class: 'mn-live-q', 'aria-label': 'unsicher' }, '?'),
        el('span', { class: 'mn-live-alts' }, ...alts),
        el('span', { class: 'age' }, age(c.lastSeen)),
      );
    };
    const toggleLive = async () => {
      try {
        liveState = await api.post('/api/mining/signature/live', { on: !liveState?.on });
        renderLive();
      } catch (err) {
        liveStatus.textContent = err.message;
      }
    };
    const placeName = () => sig.locations.find((l) => l.id === liveState?.location)?.name ?? 'diesem Ort';
    api.get('/api/mining/signature/live').then((s) => {
      liveState = s;
      // Erster Start mit Ort nur auf diesem Gerät (ältere Version): an den PC geben, sonst den des PCs übernehmen
      if (s.location === null && place.value) api.post('/api/mining/signature/live', { location: place.value }).then((n) => { liveState = n; syncPlace(n); renderLive(); }).catch(() => {});
      syncPlace(s);
      renderLive();
    }).catch(() => {});
    api.on('signatures', (s) => { liveState = s; syncPlace(s); renderLive(); });
    liveClock = setInterval(() => { if (liveState?.contacts.length) renderLive(); }, 1000);

    const rarityDe = { legendary: 'Legendär', epic: 'Episch', rare: 'Selten', uncommon: 'Ungewöhnlich', common: 'Häufig' };
    const maxCols = Math.max(...sig.table.map((t) => t.values.length));
    const table = el(
      'details',
      {},
      el('summary', {}, 'Alle Erz-Signaturen (Basis x Anzahl Steine)'),
      el(
        'div',
        { class: 'tbl' },
        el(
          'table',
          {},
          el('thead', {}, el('tr', {}, el('th', {}, 'Erz'), ...Array.from({ length: maxCols }, (_, i) => el('th', {}, `×${i + 1}`)))),
          el(
            'tbody',
            {},
            ...sig.table.map((t) =>
              el('tr', { title: rarityDe[t.rarity] }, el('td', {}, `${t.name} (${rarityDe[t.rarity]})`), ...Array.from({ length: maxCols }, (_, i) => el('td', {}, t.values[i] ? fmtInt(t.values[i]) : ''))),
            ),
            ...sig.families.map((f) => el('tr', {}, el('td', {}, f.label), el('td', { class: 'l', colspan: String(maxCols) }, `${fmtInt(f.base)} × Anzahl (Feld bis ca. ${f.maxCount})`))),
            ...sig.debris.map((d) => el('tr', {}, el('td', {}, d.label), el('td', { class: 'l', colspan: String(maxCols) }, fmtInt(d.base)))),
          ),
        ),
      ),
    );
    const panel = el(
      'section',
      { class: 'panel mn-sig', 'aria-labelledby': 'mn-h-sig' },
      el(
        'div',
        { class: 'panel-head' },
        el('h2', { id: 'mn-h-sig' }, 'Radar-Signatur', el('span', { class: 'tag' }, 'Vorkommen aus der Ferne erkennen')),
        el('div', { class: 'mn-head-actions' }, liveButton, overlay.button),
      ),
      el(
        'div',
        { class: 'panel-body' },
        el('div', { class: 'mn-live' }, liveStatus, overlay.info),
        liveList,
        liveHint,
        el('div', { class: 'fields' }, el('label', { class: 'field' }, el('span', { class: 'field-label' }, 'Signatur'), input), el('label', { class: 'field' }, el('span', { class: 'field-label' }, 'Ort', el('small', {}, 'optional')), place)),
        el('label', { class: 'mn-auto-place' }, auto, 'Ort automatisch erkennen'),
        autoText,
        out,
        table,
      ),
    );
    return { panel, mini };
  }

  // Aufbau: Kopf, Reiter und Spalten (Radar | Scan | Ergebnis), Ergebnis-Leiste fürs Handy, Editor als Schublade
  const radar = signaturePanel();
  radarCol.append(radar.panel);
  resultCol.append(radar.mini, resultPanel);
  const server = serverBar();
  root.append(head, server.bar, cockpit, resultBar, spoken, editorBackdrop, editorPanel);
  applyTab();

  loadoutSelect.addEventListener('change', async () => {
    const previous = store.activeId;
    try {
      await persist({ ...store, activeId: loadoutSelect.value });
    } catch (err) {
      if (err.status !== 409) store.activeId = previous; // bei 409 gilt der geladene aktuelle Stand
      renderLoadoutSelect();
      showResultMessage(notice('alert', err.message));
      return;
    }
    schedule();
  });

  function renderLoadoutSelect() {
    loadoutSelect.replaceChildren(...store.loadouts.map((l) => el('option', { value: l.id, selected: l.id === store.activeId }, l.name)));
  }

  // ---------- Scan-Eingabe ----------
  function segmented(key, name) {
    const seg = el('div', { class: `seg${scan.marks?.[key] ? ' mn-check' : ''}`, role: 'group', 'aria-label': name, 'data-mark': key });
    const buttons = [['white', 'Weiß'], ['green', 'Grün'], ['red', 'Rot']].map(([v, label]) =>
      el(
        'button',
        {
          type: 'button',
          class: 'seg-btn',
          'data-v': v,
          'aria-pressed': String(v === scan[key]),
          'data-path': `${key}:${v}`,
          onclick: () => {
            scan[key] = v;
            // An Ort und Stelle umschalten, damit der Fokus auf dem Knopf bleibt
            for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.v === v));
            queue({ op: 'set', field: key, value: v });
            clearMark(key);
            schedule();
          },
        },
        el('span', { class: 'swatch' }),
        label,
      ),
    );
    seg.append(...buttons);
    return seg;
  }

  const fieldLabel = (text, small, attrs = {}) => el(attrs.for ? 'label' : 'span', { class: 'field-label', ...attrs }, text, small ? el('small', {}, small) : null);
  const withUnit = (unit, input) => (unit ? el('span', { class: 'unit', 'data-unit': unit }, input) : input);

  function renderScan() {
    const set = (key) => (e) => {
      scan[key] = e.target.value;
      queue({ op: 'set', field: key, value: e.target.value });
      clearMark(key);
      schedule();
    };
    // Ungültige Eingaben rot markieren statt still zu ignorieren
    const parsers = { mass: parseInt0, resistance: parseDec, instability: parseDec, scu: parseScu };
    const num = (key, placeholder, mode = 'decimal', id) => {
      const input = el('input', { class: 'input', id, value: scan[key], placeholder, inputmode: mode, autocomplete: 'off', 'data-path': key });
      input.addEventListener('input', (e) => {
        set(key)(e);
        markInvalid(input, parsers[key]);
      });
      markInvalid(input, parsers[key]);
      return input;
    };

    const gadgetSelect = el(
      'select',
      { class: 'select', onchange: set('gadget'), 'data-path': 'gadget' },
      el('option', { value: '' }, 'keins'),
      data.gadgets.map((g) => el('option', { value: g.id, selected: g.id === scan.gadget }, g.name)),
    );

    // Farbschalter stehen außerhalb des Labels, damit Screenreader sauber vorlesen
    const fields = el(
      'div',
      { class: 'fields mn-scan-fields' },
      el('label', { class: 'field' }, fieldLabel('Masse'), withUnit('kg', num('mass', 'z. B. 4627', 'numeric'))),
      el(
        'div',
        { class: 'field' },
        fieldLabel('Resistenz', null, { for: 'mn-res' }),
        withUnit('%', num('resistance', 'z. B. 56', 'decimal', 'mn-res')),
        segmented('resColor', 'Farbe der Resistenz'),
      ),
      el(
        'div',
        { class: 'field' },
        fieldLabel('Instabilität', null, { for: 'mn-inst' }),
        num('instability', 'z. B. 64,16', 'decimal', 'mn-inst'),
        segmented('instColor', 'Farbe der Instabilität'),
      ),
      // Text-Tastatur: Das HUD zeigt kleine Mengen als "901.80m SCU" (Milli), das "m" braucht Buchstaben
      el('label', { class: 'field' }, fieldLabel('Gesamt-SCU', 'optional'), withUnit('SCU', num('scu', 'z. B. 5,54 oder 901.80m', 'text'))),
      el('label', { class: 'field span-2' }, fieldLabel('Gadget schon am Stein'), gadgetSelect),
    );

    const sumVal = el('span', { class: 'val' });
    const sumFill = el('i', {});
    const sumBox = el('div', { class: 'comp-sum' }, el('b', {}, 'Summe'), el('div', { class: 'bar', 'aria-hidden': 'true' }, sumFill), sumVal);
    const updateSum = () => {
      const values = scan.parts.map((p) => parseDec(p.pct)).filter((v) => v != null);
      const s = values.reduce((a, b) => a + b, 0);
      // Gleiche Grenzen wie der Rechenkern (Hinweis unter 98 % oder über 100,5 %)
      sumBox.classList.toggle('off', values.length > 0 && (s < PCT_SUM[0] || s > PCT_SUM[1]));
      sumFill.style.setProperty('--w', `${Math.min(100, s)}%`);
      sumVal.textContent = `${fmtDec(s, 1)} %`;
      const rows = scan.parts.filter((p) => p.ore || p.pct !== '' || p.quality !== '').length;
      compSummary.textContent = rows ? `${rows} Zeile${rows === 1 ? '' : 'n'} · ${fmtDec(s, 1)} %` : 'leer';
    };
    // Handy: Zusammensetzung einklappbar (Kopf als Knopf); gelber Punkt, wenn darin Felder zu prüfen sind
    const compSummary = el('span', { class: 's' });
    const compToggle = el(
      'button',
      {
        type: 'button',
        class: 'mn-comp-toggle',
        'aria-expanded': String(compOpen),
        'aria-controls': 'mn-comp-body',
        onclick: () => {
          compOpen = !compOpen;
          compToggle.setAttribute('aria-expanded', String(compOpen));
          scanPanel.classList.toggle('mn-comp-closed', !compOpen);
        },
      },
      el('span', { class: 'idx' }, '02'),
      el('span', { class: 't' }, 'Zusammensetzung'),
      compDot,
      compSummary,
      icon('up', 's'),
    );
    scanPanel.classList.toggle('mn-comp-closed', !compOpen);

    const addButton = button('Zeile', {
      variant: 'ghost',
      iconName: 'plus',
      onclick: () => {
        if (scan.parts.length >= MAX_PARTS) return; // wie der Server
        scan.parts.push(emptyPart());
        queue({ op: 'addPart' });
        renderScan();
        scanPanel.querySelector('.comp-row:last-child .input')?.focus();
      },
    });
    addButton.setAttribute('aria-label', 'Zeile hinzufügen');
    addButton.classList.add('mn-comp-add');

    const comp = el(
      'div',
      { class: 'comp' },
      el('div', { class: 'comp-row comp-headrow', 'aria-hidden': 'true' }, el('span', {}, 'Anteil %'), el('span', {}, 'Erz'), el('span', {}, 'Qualität'), el('span', {})),
    );
    scan.parts.forEach((p, i) => {
      const setPart = (key, parse) => (e) => {
        scan.parts[i][key] = e.target.value;
        queue({ op: 'part', index: i, field: key, value: e.target.value });
        clearMark(`parts.${i}.${key}`);
        if (parse) markInvalid(e.target, parse);
        if (key === 'pct') updateSum();
        schedule();
      };
      const pct = el('input', { class: 'input', value: p.pct, placeholder: '%', inputmode: 'decimal', autocomplete: 'off', 'aria-label': 'Anteil in %', 'data-path': `parts.${i}.pct`, oninput: setPart('pct', parseDec) });
      const quality = el('input', { class: 'input', value: p.quality, placeholder: 'Qual.', inputmode: 'numeric', autocomplete: 'off', 'aria-label': 'Qualität', 'data-path': `parts.${i}.quality`, oninput: setPart('quality', parseInt0) });
      markInvalid(pct, parseDec);
      markInvalid(quality, parseInt0);
      comp.append(
        el(
          'div',
          { class: 'comp-row' },
          pct,
          el(
            'select',
            { class: 'select', 'aria-label': 'Erz', 'data-path': `parts.${i}.ore`, onchange: setPart('ore') },
            el('option', { value: '' }, 'Erz wählen'),
            el('option', { value: 'inert', selected: p.ore === 'inert' }, 'Inert (taubes Gestein)'),
            data.ores.map((o) => el('option', { value: o.id, selected: o.id === p.ore }, `${o.name} (${o.form === 'RAW' ? 'Raw' : 'Ore'})`)),
          ),
          quality,
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-ghost btn-icon',
              title: 'Zeile entfernen',
              'aria-label': 'Zeile entfernen',
              onclick: () => {
                scan.parts.splice(i, 1);
                if (!scan.parts.length) scan.parts.push(emptyPart());
                queue({ op: 'removePart', index: i });
                renderScan();
                schedule();
                // Fokus nicht verlieren: auf die nächste Zeile, sonst auf "+ Zeile"
                const rows = scanPanel.querySelectorAll('.comp-row:not(.comp-headrow) .btn-icon');
                (rows[Math.min(i, rows.length - 1)] ?? scanPanel.querySelector('[aria-label="Zeile hinzufügen"]'))?.focus();
              },
            },
            icon('x', 's'),
          ),
        ),
      );
    });
    updateSum();

    const resetButton = button('Zurücksetzen', {
      variant: 'ghost',
      iconName: 'reset',
      iconOnly: true,
      onclick: () => {
        scan = emptyScan();
        queue({ op: 'reset' });
        renderScan();
        schedule();
        scanPanel.querySelector('.input')?.focus();
      },
    });

    scanPanel.replaceChildren(
      el(
        'div',
        { class: 'panel-head mn-scanhead' },
        el('h2', {}, el('span', { class: 'idx' }, '01'), 'Scan', el('span', { class: 'tag' }, 'auf allen Geräten gleich')),
        syncState,
        el('div', { class: 'mn-head-actions' }, scanLiveButton, captureButton, ocrButton, resetButton),
        fileInput,
      ),
      el('div', { class: 'panel-body' }, scanLiveLine, ocrNotes, checkBar, fields),
      el('hr', { class: 'panel-sep' }),
      el('div', { class: 'panel-head mn-comp-head' }, el('h2', {}, el('span', { class: 'idx' }, '02'), 'Zusammensetzung', el('span', { class: 'tag' }, 'optional')), compToggle, addButton),
      el(
        'div',
        { class: 'panel-body mn-comp-body', id: 'mn-comp-body' },
        comp,
        sumBox,
        el(
          'p',
          { class: 'help' },
          icon('info', 's'),
          el('span', {}, 'Farbe wie im Spiel: Weiß = Wert des Steins. Grün/Rot = Wert enthält schon Laser und Module des gewählten Loadouts sowie das Gadget, falls oben eins angegeben ist.'),
        ),
      ),
    );
    // Unsicher gelesene Felder (OCR) gelb markieren
    for (const path of Object.keys(scan.marks ?? {})) {
      scanPanel.querySelector(`[data-path="${path}"]`)?.classList.add('mn-check');
    }
    updateCheckBar();
  }

  // ---------- Rechnen ----------
  function buildRequest() {
    const mass = parseInt0(scan.mass);
    const resistance = parseDec(scan.resistance);
    const instability = parseDec(scan.instability);
    if (mass == null || resistance == null || instability == null) return { missing: true };
    ignoredParts = scan.parts.filter((p) => (p.ore || p.pct !== '') && (!p.ore || parseDec(p.pct) == null)).length;
    const parts = scan.parts
      .filter((p) => p.ore && parseDec(p.pct) != null)
      .map((p) => ({ oreId: p.ore === 'inert' ? null : p.ore, pct: parseDec(p.pct), quality: parseInt0(p.quality) }));
    const l = active();
    return {
      body: {
        scan: {
          mass,
          resistance,
          resistanceColored: scan.resColor !== 'white',
          instability,
          instabilityColored: scan.instColor !== 'white',
          scu: scan.scu === '' ? null : parseScu(scan.scu),
          parts,
          gadgetAttached: scan.gadget || null,
        },
        loadout: { laserId: l.laserId, moduleIds: l.moduleIds, powerBonusPct: l.powerBonusPct ?? 0 },
        options,
      },
    };
  }

  // ---------- Screenshot einlesen (OCR) ----------
  const fileInput = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
  const ocrButton = button('Screenshot einlesen', { iconName: 'scan', onclick: () => fileInput.click() });
  ocrButton.title = 'Screenshot (1920x1080) auswählen oder mit Strg+V einfügen';
  ocrButton.querySelector('.lbl').textContent = 'Screenshot';
  const ocrNotes = el('div', { class: 'mn-ocr-notes' });
  fileInput.addEventListener('change', () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    if (f) readScreenshot(f);
  });
  // Strg+V: Bild aus der Zwischenablage (z. B. nach Druck-Taste oder Snipping-Tool)
  const onPaste = (e) => {
    const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'));
    if (!item) return;
    e.preventDefault();
    readScreenshot(item.getAsFile());
  };
  document.addEventListener('paste', onPaste);

  // Am PC aufnehmen: Hotkeys kommen im Spiel nicht an, deshalb per Knopf (am Handy/Tablet oder im Fenster).
  // Nur sichtbar, wenn Black Halo als Desktop-App läuft.
  const captureButton = button('Am PC einlesen', {
    iconName: 'camera',
    onclick: () => runOcr(() => api.post('/api/mining/ocr/capture', {}), 'Screenshot am PC wird aufgenommen und gelesen ...'),
  });
  captureButton.title = 'Nimmt den Hauptbildschirm des Spiel-PCs auf und liest den Scan (z. B. vom Handy aus, während du im Spiel bist)';
  captureButton.hidden = true;

  // Live lesen: Der PC liest das Scan-Panel selbst, solange der Schalter an ist (für alle Geräte gleich). Werte werden grün,
  // wenn sie 3 s lang gleich gelesen sind (Power zeigt sie vorher schon gelb); was du tippst oder bestätigst, bleibt. Nur
  // Anzeige, steuert nichts im Spiel.
  const scanLiveButton = button('Live lesen', { iconName: 'scan', onclick: () => toggleScanLive() });
  scanLiveButton.title = 'Der PC liest das Scan-Panel laufend und übernimmt die Werte, sobald sie 3 s lang gleich gelesen sind (Power: vorher schon gelb)';
  scanLiveButton.hidden = true;
  scanLiveButton.classList.add('mn-scanlive-btn');
  const scanLiveLine = el('p', { class: 'mn-dim mn-scanlive', role: 'status', hidden: true });
  let scanLive = null;
  /** Kennung des Steins, dessen Hinweise schon angezeigt wurden (Hinweise einmal je Stein, nicht bei jeder Lesung). */
  let scanLiveNotesFor = '';
  const clock = (iso) => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const scanLiveText = (s) => {
    const power = s.mode === 'power' ? ' · Power' : '';
    if (s.status === 'übernommen' && s.appliedAt) return `Live · übernommen ${clock(s.appliedAt)}${power}`;
    return `Live · ${s.status}${power}`;
  };
  const renderLiveMode = (s) => {
    liveModeField.hidden = !s.capture;
    if (!liveModeSelect.disabled) liveModeSelect.value = s.mode === 'power' ? 'power' : 'sparsam';
  };
  const renderScanLive = () => {
    const s = scanLive;
    if (!s) return;
    scanLiveButton.hidden = !s.capture;
    renderLiveMode(s);
    const text = s.on ? 'Live aus' : 'Live lesen';
    scanLiveButton.querySelector('.lbl').textContent = text;
    scanLiveButton.setAttribute('aria-label', text);
    scanLiveButton.setAttribute('aria-pressed', String(Boolean(s.on)));
    scanLiveLine.hidden = !s.on;
    scanLiveLine.textContent = s.on ? scanLiveText(s) : '';
    scanLiveLine.title = s.on && s.ms ? `Letzte Lesung ${s.ms} ms${s.method ? ` · Aufnahme ${s.method}` : ''}` : '';
    // Neuer Stein live übernommen: seine Hinweise einmal zeigen (wie nach "Am PC einlesen"), Dev-Hinweise nur mit Dev-Modul
    if (s.sample && s.sample !== scanLiveNotesFor) {
      scanLiveNotesFor = s.sample;
      dropWitnessNotice();
      ocrNotes.replaceChildren(
        ...(s.notes ?? []).map((n) => notice('note', n, { iconName: 'info' })),
        ...(s.diag ?? []).map((n) => notice('note', n, { title: 'Dev:', iconName: 'wrench' })),
      );
    }
  };
  const toggleScanLive = async () => {
    scanLiveButton.disabled = true;
    try {
      scanLive = await api.post('/api/mining/scan/live', { on: !scanLive?.on });
      renderScanLive();
    } catch (err) {
      ocrNotes.replaceChildren(notice('alert', err.message));
    } finally {
      scanLiveButton.disabled = false;
    }
  };
  api.on('scan-live', (s) => {
    scanLive = s;
    renderScanLive();
  });
  liveModeSelect.addEventListener('change', async () => {
    const want = liveModeSelect.value;
    liveModeSelect.disabled = true;
    try {
      scanLive = await api.post('/api/mining/scan/live/mode', { mode: want });
      // Am PC nicht gespeichert (gilt nur bis zum Neustart)
      if (scanLive.warning) ocrNotes.replaceChildren(notice('alert', scanLive.warning));
    } catch (err) {
      ocrNotes.replaceChildren(notice('alert', err.message));
    } finally {
      liveModeSelect.disabled = false;
      renderScanLive();
    }
  });
  api
    .get('/api/mining/scan/live')
    .then((s) => {
      // Hinweise des Steins, der beim Öffnen schon in den Feldern steht, nicht nochmal zeigen
      scanLiveNotesFor = s.sample;
      scanLive = s;
      renderScanLive();
    })
    .catch(() => {});
  // Seite offen melden: Ohne offene Mining-Seite liest der PC nicht (alle 10 s wiederholt, beim Schließen abgemeldet)
  const watchScan = () => api.send('scan-watch', { on: true });
  watchScan();
  api.onConnect(watchScan);
  const scanWatchTimer = setInterval(watchScan, 10_000);
  // Texterkennung wählen: Auswahl steht im Seitenkopf (engineSelect, siehe Grundgerüst)
  /** "OCR-Scans als Bild speichern" (Menü Dev) an? Nur dann bittet die Leiste auch ohne gelbe Felder ums Bestätigen. */
  let keepSamples = false;
  const showEngine = (info) => {
    if (!info?.engines) return;
    if (typeof info.keepSamples === 'boolean' && info.keepSamples !== keepSamples) {
      keepSamples = info.keepSamples;
      updateCheckBar();
    }
    // Texterkennung abgeschaltet (modules.mining.ocr = false): nichts zu wählen
    if (!info.engines.some((e) => e.available)) {
      engineField.hidden = true;
      return;
    }
    const broken = info.engines.find((e) => e.id === 'blackhalo')?.error;
    engineSelect.replaceChildren(
      ...info.engines.map((e) => el('option', { value: e.id, disabled: !e.available, selected: e.id === info.engineId }, e.available ? e.label : `${e.label} – ${e.error ? 'lädt nicht' : 'nicht installiert'}`)),
    );
    engineSelect.value = info.engineId;
    // Hinweis nur, wenn BlackHaloOCR nicht lädt (sonst ohne Text, die Auswahl spricht für sich)
    engineNote.textContent = broken ? `${broken} PaddleOCR liest.` : '';
    engineNote.hidden = !broken;
    engineField.hidden = false;
  };
  engineSelect.addEventListener('change', async () => {
    const want = engineSelect.value;
    engineSelect.disabled = true;
    try {
      showEngine(await api.post('/api/mining/ocr/engine', { engine: want }));
    } catch (err) {
      ocrNotes.replaceChildren(notice('alert', err.message));
      api.get('/api/mining/ocr').then(showEngine).catch(() => {});
    } finally {
      engineSelect.disabled = false;
    }
  });
  api.on('ocr-engine', showEngine);
  api.on('ocr-samples', (msg) => {
    keepSamples = Boolean(msg?.keepSamples);
    updateCheckBar();
  });
  ocrInfo
    .then((info) => {
      captureButton.hidden = !info.capture;
      showEngine(info);
    })
    .catch(() => {});

  const readScreenshot = (file) =>
    runOcr(() => api.postRaw('/api/mining/ocr?apply=1', file, file.type || 'application/octet-stream'), 'Screenshot wird gelesen ...');

  // Vergleichsbilder (nur "Am PC einlesen" mit gelben Feldern): Der Server nimmt danach noch Bilder auf, nimmt sicher
  // bestätigte Markierungen still weg (kommt als 'scan') und meldet per 'ocr-witness', dass er fertig ist. Solange
  // steht "im Blick halten" da; ein Ergebnis wird nicht angezeigt (steht im Log).
  let witnessNotice = null;
  let witnessSample = '';
  let witnessTimer = null;
  /** Sample der letzten Fertig-Meldung (kann vor der Antwort auf "Am PC einlesen" ankommen). */
  let witnessDone = '';
  const dropWitnessNotice = () => {
    clearTimeout(witnessTimer);
    witnessNotice?.remove();
    witnessNotice = null;
  };
  async function runOcr(request, busyText) {
    ocrButton.disabled = captureButton.disabled = true;
    dropWitnessNotice();
    ocrNotes.replaceChildren(notice('note', busyText, { iconName: 'scan' }));
    try {
      const res = await request();
      // Kein eigener "Gelesen"-Hinweis: Gelbe Felder zählt die Leiste "Werte bitte prüfen", die Erkennung steht in der Auswahl.
      // Technische Hinweise (diag, z. B. anderes FOV umgerechnet) schickt der Server nur bei eingeschaltetem Dev-Modul.
      ocrNotes.replaceChildren(
        ...res.notes.map((n) => notice('note', n, { iconName: res.panelFound ? 'info' : 'edge' })),
        ...(res.diag ?? []).map((n) => notice('note', n, { title: 'Dev:', iconName: 'wrench' })),
      );
      // Fertig-Meldung kam schon vor der Antwort an: kein Hinweis mehr nötig
      if (res.witnesses && res.sample !== witnessDone) {
        witnessSample = res.sample;
        witnessNotice = notice('note', 'Vergleichsbilder laufen ... Scan-Panel noch etwa 2 s im Blick halten.', { iconName: 'scan' });
        ocrNotes.append(witnessNotice);
        // Falls die Meldung ausbleibt (Verbindung kurz weg): Hinweis nicht ewig stehen lassen
        const running = witnessNotice;
        witnessTimer = setTimeout(() => running === witnessNotice && dropWitnessNotice(), 15000);
      }
      if (res.applied) await refreshShared();
    } catch (err) {
      ocrNotes.replaceChildren(notice('alert', err.message));
    } finally {
      ocrButton.disabled = captureButton.disabled = false;
    }
  }

  // Leiste "Werte bitte prüfen": solange Felder gelb markiert sind. "Alles geprüft" nimmt die Markierungen weg und speichert,
  // wenn "OCR-Scans als Bild speichern" an ist, den korrigierten Scan als Wahrheit zum Beispielbild (Trainingsdaten);
  // nur dann steht die Leiste auch ohne gelbe Felder da, bis der Scan bestätigt ist.
  const checkCount = el('span', { class: 'grow' });
  const checkBar = el(
    'div',
    { class: 'mn-checkbar', role: 'status', hidden: true },
    el('b', {}, 'Werte bitte prüfen'),
    checkCount,
    button('Alles geprüft', {
      iconName: 'check',
      onclick: () => {
        queue({ op: 'unmark', sample: scan.ocrSample ?? '' });
        scan.marks = {};
        delete scan.ocrSample;
        renderScan();
      },
    }),
  );
  function updateCheckBar() {
    const n = Object.keys(scan.marks ?? {}).length;
    checkBar.hidden = n === 0 && !(keepSamples && scan.ocrSample);
    scanDot.hidden = n === 0; // gelber Punkt am Reiter Scan
    compDot.hidden = !Object.keys(scan.marks ?? {}).some((k) => k.startsWith('parts.'));
    const confirm = keepSamples ? ', dann bestätigen' : '';
    checkCount.textContent = n
      ? `${n} Feld${n === 1 ? '' : 'er'} unsicher gelesen (gelb markiert). Falsche Werte korrigieren${confirm}.`
      : `Per Screenshot gelesen. Mit dem Spiel vergleichen, falsche Werte korrigieren${confirm}.`;
  }

  // ---------- Abgleich mit dem Server ----------
  const syncState = el('span', { class: 'mn-sync', role: 'status' });
  /** Hinweis "Eingaben nicht übernommen" (bleibt bis zur nächsten Lesung stehen). */
  let lostNotice = null;
  function setSync(ok, text) {
    syncState.textContent = text ?? (ok ? '' : 'Nicht synchronisiert – neuer Versuch läuft');
    syncState.classList.toggle('bad', !ok);
  }

  /** Änderung merken und gebündelt senden. Mehrere Eingaben ins selbe Feld werden zusammengefasst. */
  function queue(op) {
    // Auf welchen OCR-Stand beziehen sich die Änderungen? (Server lehnt ab, wenn inzwischen ein neuer kam)
    if (!pending.length) pendingBase = shared?.scan?.ocrSample ?? '';
    const last = pending[pending.length - 1];
    const sameField = last && last.op === op.op && last.field === op.field && last.index === op.index && (op.op === 'set' || op.op === 'part');
    if (sameField) pending[pending.length - 1] = op;
    else pending.push(op);
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flush, 120);
  }

  async function flush() {
    if (inflight || !pending.length) return;
    inflight = true;
    const ops = pending;
    const base = pendingBase;
    pending = [];
    try {
      const res = await api.post('/api/mining/scan', { ops, origin, base });
      setSync(true);
      shared = res;
      // Antwort ist der volle aktuelle Stand: holt auch verpasste Änderungen anderer Geräte nach
      if (!pending.length) adoptRemote(res.scan);
    } catch (err) {
      if (err.status === 400 || err.status === 409) {
        // Ungültig (z. B. Erz nach Daten-Update unbekannt) oder inzwischen neuer Scan: verwerfen, aktuellen Stand holen.
        // 409 (neuer Scan): Auch was inzwischen getippt wurde, gehörte zum alten Scan. 400 (ein ungültiger Befehl): nur
        // dieses Paket fällt weg, spätere Eingaben werden trotzdem gesendet.
        const lost = ops.length + (err.status === 409 ? pending.length : 0);
        if (err.status === 409) pending = [];
        setSync(false, `Nicht übernommen: ${err.message}`);
        // Deutlich melden, nicht nur in der Statuszeile: Am Handy ging der Hinweis unter, und in der gespeicherten
        // Wahrheit fehlten danach Eingaben, die für den Nutzer eingetragen aussahen.
        lostNotice?.remove();
        lostNotice = notice('alert', `${lost} Eingabe${lost === 1 ? ' wurde' : 'n wurden'} nicht übernommen (${err.message}). Bitte die Felder prüfen und neu eintragen.`);
        ocrNotes.append(lostNotice);
        await refreshShared(true);
      } else {
        pending = [...ops, ...pending];
        pendingBase = base;
        setSync(false);
        clearTimeout(retryTimer);
        retryTimer = setTimeout(flush, 2000);
      }
    } finally {
      inflight = false;
      if (pending.length) flush();
    }
  }

  /**
   * Stand von außen übernehmen (anderes Gerät, Serverantwort, OCR).
   * Noch nicht gesendete eigene Eingaben bleiben erhalten, ebenso das Feld, in dem gerade getippt wird, aber nur für
   * denselben Scan: Ist es ein anderer Stein (andere ocrSample, z. B. "Live lesen" hat gewechselt), gilt der Wert vom
   * Server. Sonst stünde hier weiter der getippte Wert des alten Steins und ginge in die Berechnung ein.
   */
  function adoptRemote(remote) {
    let next = structuredClone(remote);
    for (const op of pending) next = applyLocal(next, op);
    if (JSON.stringify(next) === JSON.stringify(scan)) return;
    const sameScan = (remote.ocrSample ?? '') === (scan?.ocrSample ?? '');
    const active = document.activeElement;
    const path = active && scanPanel.contains(active) ? active.dataset.path : null;
    const caret = sameScan && path && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;
    const typed = sameScan && path && active.tagName === 'INPUT' ? active.value : null;
    scan = next;
    if (typed != null) setPath(scan, path, typed);
    renderScan();
    if (path) {
      const again = scanPanel.querySelector(`[data-path="${path}"]`);
      if (again) {
        again.focus();
        if (caret && again.setSelectionRange) {
          try { again.setSelectionRange(caret[0], caret[1]); } catch { /* nicht jedes Feld */ }
        }
      }
    }
    schedule();
  }

  /** Dieselben Befehle wie der Server, für die Anzeige noch nicht bestätigter Eingaben. */
  function applyLocal(d, op) {
    const n = structuredClone(d);
    n.marks = { ...(n.marks ?? {}) };
    if (op.op === 'set') { n[op.field] = op.value; delete n.marks[op.field]; }
    else if (op.op === 'part' && n.parts[op.index]) { n.parts[op.index][op.field] = op.value; delete n.marks[`parts.${op.index}.${op.field}`]; }
    else if (op.op === 'addPart') n.parts.push(emptyPart());
    else if (op.op === 'removePart') {
      n.parts.splice(op.index, 1);
      if (!n.parts.length) n.parts.push(emptyPart());
      // Markierungen der folgenden Zeilen rutschen nach oben (wie auf dem Server)
      const m = {};
      for (const k of Object.keys(n.marks)) {
        const hit = /^parts\.(\d+)\.(.+)$/.exec(k);
        if (!hit) m[k] = 'check';
        else if (+hit[1] !== op.index) m[+hit[1] > op.index ? `parts.${+hit[1] - 1}.${hit[2]}` : k] = 'check';
      }
      n.marks = m;
    }
    else if (op.op === 'reset') return emptyScan();
    else if (op.op === 'unmark') {
      // Wie auf dem Server: eine Bestätigung für einen anderen OCR-Stand ändert nichts
      if ('sample' in op && (op.sample || undefined) !== n.ocrSample) return n;
      n.marks = {};
      delete n.ocrSample;
    }
    else if (op.op === 'replace') return structuredClone(op.scan);
    return n;
  }

  /** Lokale Änderung an einem Feld entfernt dessen Markierung sofort (Server macht dasselbe). */
  function clearMark(path) {
    if (scan.marks?.[path]) {
      delete scan.marks[path];
      scanPanel.querySelector(`[data-path="${path}"]`)?.classList.remove('mn-check');
      scanPanel.querySelector(`[data-mark="${path}"]`)?.classList.remove('mn-check');
      updateCheckBar();
    }
  }

  function setPath(d, path, value) {
    const m = /^parts\.(\d+)\.(pct|ore|quality)$/.exec(path);
    if (m) { if (d.parts[+m[1]]) d.parts[+m[1]][m[2]] = value; }
    else if (path in d) d[path] = value;
  }

  /** force: Stand auch dann anzeigen, wenn noch Eingaben warten (sie werden darauf angewendet, siehe adoptRemote). */
  async function refreshShared(force = false) {
    try {
      const [s, l] = await Promise.all([api.get('/api/mining/scan'), api.get('/api/mining/loadouts')]);
      shared = s;
      store = l;
      renderLoadoutSelect();
      if (force || !pending.length) adoptRemote(s.scan);
    } catch { /* nächster Versuch beim nächsten Ereignis */ }
  }

  // Änderungen anderer Geräte live übernehmen
  api.on('scan', (msg) => {
    // Anderer Scan (neue OCR, "Alles geprüft"): Hinweis "Vergleichsbilder laufen ..." gehört nicht mehr dazu
    if (witnessNotice && msg.scan.ocrSample !== witnessSample) dropWitnessNotice();
    if (msg.origin === origin) return; // eigene Änderung, schon angezeigt
    // Älter als der bekannte Stand (Nachricht überholt von der Antwort auf eine eigene Änderung): nicht darüberlegen
    if (shared && typeof msg.revision === 'number' && msg.revision <= shared.revision) return;
    // Neuer OCR-Scan: noch nicht gesendete Eingaben gehörten zum alten Scan und werden verworfen
    if (msg.scan.ocrSample && msg.scan.ocrSample !== shared?.scan?.ocrSample && pending.length) {
      pending = [];
      setSync(false, 'Neuer Scan eingelesen, Eingabe zum alten Scan verworfen');
    }
    shared = { revision: msg.revision, scan: msg.scan };
    adoptRemote(msg.scan);
  });
  // Verbindung (neu) aufgebaut: Während sie weg war, verpasste Änderungen holen (z. B. ein neuer Scan vom PC). Ohne das
  // arbeitete das Handy auf dem alten Stand weiter, und der Server lehnte die nächsten Eingaben ab.
  api.onConnect(() => { refreshShared(); });
  api.on('ocr-witness', (msg) => {
    // Vergleichsbilder fertig: "im Blick halten" weg. Was bestätigt wurde, kommt als 'scan' (gelb fällt weg).
    witnessDone = msg.sample;
    if (msg.sample === witnessSample) dropWitnessNotice();
  });
  api.on('loadouts', (next) => {
    store = next;
    renderLoadoutSelect();
    schedule();
  });
  // Handy aus dem Standby zurück: Verbindung war evtl. weg, aktuellen Stand holen
  const onVisible = () => { if (document.visibilityState === 'visible') refreshShared(); };
  document.addEventListener('visibilitychange', onVisible);

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(run, 200);
  }

  async function run() {
    // Zuerst hochzählen: Eine noch laufende ältere Anfrage darf das Ergebnis danach nicht mehr überschreiben
    const mine = ++seq;
    const req = buildRequest();
    if (req.missing) {
      showResultMessage(el('p', { class: 'mn-empty' }, 'Masse, Resistenz und Instabilität eingeben, dann erscheint das Ergebnis.'));
      return;
    }
    try {
      const result = await api.post('/api/mining/calc', req.body);
      if (mine === seq) renderResult(result);
    } catch (err) {
      if (mine === seq) showResultMessage(notice('alert', err.message));
    }
  }

  /** Ergebnisbereich ohne Urteil (Hinweis oder Fehler): Ergebnis-Leiste auf dem Handy ausblenden. */
  function showResultMessage(node) {
    resultBar.hidden = true;
    resultContent.replaceChildren(node.classList.contains('alert') ? el('div', { class: 'result-body' }, node) : node);
  }

  // ---------- Ergebnis ----------
  function verdict(a) {
    switch (a.status) {
      case 'ok':
        return { cls: 'ok', icon: 'check', text: 'SCHAFFBAR', long: 'SCHAFFBAR' };
      case 'slow':
        return { cls: 'warn', icon: 'edge', text: 'SCHAFFBAR – LÄDT LANGSAM', long: 'SCHAFFBAR – LÄDT LANGSAM' };
      case 'edge':
        return { cls: 'warn', icon: 'edge', text: 'GRENZFALL', sub: 'Nur mit voller Leistung, vielleicht', long: 'GRENZFALL – nur mit voller Leistung, vielleicht' };
      case 'too-strong':
        return { cls: 'warn', icon: 'edge', text: 'LASER ZU STARK', sub: tooStrongSub(a), long: `LASER ZU STARK – ${tooStrongSub(a)}` };
      default:
        return { cls: 'bad', icon: 'ban', text: 'NICHT SCHAFFBAR', long: 'NICHT SCHAFFBAR' };
    }
  }

  /** "Ab ca. 30 m Abstand (20 %)": kleinster Abstand, ab dem die Mindestleistung passt. */
  const tooStrongSub = (a) => (a.distances?.length ? `Ab ca. ${a.distances[0].m} m Abstand (${a.distances[0].pct} %)` : `Ca. ${a.backoffM} m Abstand halten`);

  /** Abstand -> Leistung als Zeile ("30 m → 20 % · 35 m → 30 % ..."); Abfall linear angenommen. */
  function distanceLine(a, lead) {
    const rows = a.distances ?? [];
    if (rows.length < 2) return null;
    // Erste Zeile gilt bis zur optimalen Reichweite (außer bei "zu stark": ab diesem Abstand)
    const first = a.status === 'too-strong' ? 'ab ' : 'bis ';
    const items = rows.flatMap((d, i) => [i ? ' · ' : '', el('b', {}, `${i ? '' : first}${d.m} m → ${d.pct} %`)]);
    return el('p', { class: 'mn-dist' }, lead, ' ', ...items);
  }

  const bandText = (a) => (!a.band ? '–' : a.band[0] === a.band[1] ? `${a.band[0]} %` : `${a.band[0]}–${a.band[1]} %`);

  /** Leistungszeile als Knoten, der wichtige Wert fett. */
  function powerLine(a, r) {
    if (a.status === 'impossible') return ['Benötigt ', el('b', {}, `${fmtInt(a.share * 100)} %`), ' der Laserleistung'];
    if (a.status === 'edge') return ['Benötigt rechnerisch ', el('b', {}, `${fmtInt(a.share * 100)} %`), ', also volle Leistung (100 %)'];
    if (a.status === 'too-strong') {
      return ['Schon die Mindestleistung (', el('b', {}, `${Math.round(r.setup.laser.throttleMin * 100)} %`), ') ist zu viel. Mit Abstand sinkt die Leistung:'];
    }
    return [el('b', {}, bandText(a)), ' Laserleistung halten die Ladung stabil'];
  }

  function peekLine(a) {
    if (a.status === 'impossible') return `Benötigt ${fmtInt(a.share * 100)} % Leistung`;
    if (a.status === 'edge') return 'Nur mit voller Leistung, vielleicht';
    if (a.status === 'too-strong') return tooStrongSub(a);
    return `${bandText(a)} Laserleistung`;
  }

  function gauge(a, r, cls) {
    if (!a.band) return null;
    const [from, to] = a.band;
    const g = el(
      'div',
      { class: 'gauge' },
      el(
        'div',
        { class: 'gauge-track', role: 'img', 'aria-label': from === to ? `Laserleistung ${from} Prozent` : `Laserleistung ${from} bis ${to} Prozent` },
        el('span', { class: 'gauge-min' }),
        el('span', { class: 'gauge-band' }),
      ),
      el('div', { class: 'gauge-scale', 'aria-hidden': 'true' }, ['0', '25', '50', '75', '100 %'].map((t) => el('span', {}, t))),
    );
    g.style.setProperty('--from', String(from));
    g.style.setProperty('--to', String(to));
    g.style.setProperty('--min', String(Math.round(r.setup.laser.throttleMin * 100)));
    g.style.setProperty('--c', `var(--${cls})`);
    return g;
  }

  /** Nicht schaffbar, aber ein Gadget reicht: dann "Machbar mit Gadget" statt "Nicht schaffbar". */
  const gadgetRescue = (r) =>
    r.baseline.status === 'impossible' && r.gadgets.kind === 'required' && r.gadgets.best ? r.gadgets.best : null;

  function renderResult(r) {
    const a = r.baseline;
    const rescue = gadgetRescue(r);
    const v = rescue
      ? {
          cls: 'warn',
          icon: 'gadget',
          text: 'MACHBAR MIT GADGET',
          sub: `${rescue.gadget.name} anbringen, dann ${bandText(rescue.assessment)} Laserleistung`,
          long: `MACHBAR MIT GADGET – ${rescue.gadget.name}`,
        }
      : verdict(a);
    const parts = r.rock.parts;

    // Haupterz: größter Gesamtanteil (ohne Inert); Hauptzeile: dessen größter Einzelanteil
    const totals = new Map();
    for (const p of parts) if (p.oreId) totals.set(p.oreId, (totals.get(p.oreId) ?? 0) + p.pct);
    const oreOrder = [...totals.entries()].sort((x, y) => y[1] - x[1]).map(([id]) => id);
    const mainOreId = oreOrder[0] ?? null;
    const mainPart = mainOreId ? parts.filter((p) => p.oreId === mainOreId).sort((x, y) => y.pct - x.pct)[0] : null;
    const color = (p) => (p.oreId ? ORE_COLORS[oreOrder.indexOf(p.oreId) % ORE_COLORS.length] : null);
    const swatchProps = (p, cls) => {
      const s = el('i', { class: `${cls}${p.oreId ? '' : ' mn-inert'}` });
      if (p.oreId) s.style.setProperty('--oc', color(p));
      return s;
    };

    // ---- Anzeige oben ----
    const mainOre = mainOreId ? oreById.get(mainOreId) : null;
    const total = parts.reduce((s, p) => s + p.pct, 0);
    let compBar = null;
    if (parts.length) {
      compBar = el('div', {
        class: 'mn-compbar',
        role: 'img',
        'aria-label': `Zusammensetzung: ${parts.map((p) => `${p.name} ${fmtDec(p.pct, 1)} %`).join(', ')}`,
      });
      for (const p of parts) {
        const seg = swatchProps(p, '');
        seg.style.width = `${(p.pct / Math.max(100, total)) * 100}%`;
        seg.title = `${p.name}: ${fmtDec(p.pct, 1)} %`;
        compBar.append(seg);
      }
    }
    const readout = el(
      'div',
      { class: 'readout' },
      el('div', { class: 'readout-top' }, el('span', { class: 'mass' }, fmtInt(r.rock.mass)), el('span', { class: 'mass-unit' }, 'kg')),
      mainOre ? el('div', { class: 'ore-main' }, mainOre.name, ' ', el('span', {}, mainOre.form === 'RAW' ? '(Raw)' : '(Ore)')) : null,
      el(
        'dl',
        { class: 'stats' },
        el('div', {}, el('dt', {}, 'RES'), el('dd', {}, fmtDec(a.resistancePct, 1), el('small', {}, '%'))),
        el('div', {}, el('dt', {}, 'INST'), el('dd', {}, fmtDec(a.instability, 2))),
        el('div', {}, el('dt', {}, 'SCU'), el('dd', {}, r.rock.scu != null ? fmtDec(r.rock.scu, 2) : '–')),
      ),
      compBar,
      el('p', { class: 'readout-own' }, `Stein: RES ${fmtDec(r.rock.resistanceOwn, 1)} % · INST ${fmtDec(r.rock.instabilityOwn, 2)}`),
    );

    // ---- Erz-Tabelle ----
    const table = parts.length
      ? el(
          'table',
          { class: 'ores' },
          el('thead', {}, el('tr', {}, ['Erz', 'Anteil', 'SCU', 'Qualität'].map((t) => el('th', { scope: 'col' }, t)))),
          el(
            'tbody',
            {},
            parts.map((p) => {
              let q = '–';
              if (p.quality != null && p.oreId) {
                const fill = el('i', {});
                fill.style.setProperty('--w', `${Math.min(100, p.quality / 10)}%`);
                q = el('span', { class: `q${p.quality >= 600 ? ' q-hi' : ''}` }, el('span', { class: 'bar', 'aria-hidden': 'true' }, fill), `Q ${p.quality}`);
              }
              return el(
                'tr',
                { class: p === mainPart ? 'main' : p.oreId ? null : 'inert' },
                el('td', {}, swatchProps(p, 'mn-sw'), p.name),
                el('td', {}, `${fmtDec(p.pct, 1)} %`),
                el('td', {}, p.scu != null ? fmtDec(p.scu) : '–'),
                el('td', {}, q),
              );
            }),
          ),
        )
      : null;

    // ---- Urteil, Leistung, Varianten, Gadget, Hinweise ----
    const body = [];
    const verdictEl = el(
      'div',
      { class: `verdict ${v.cls}` },
      icon(v.icon),
      el(
        'span',
        {},
        el('span', { class: 'verdict-label' }, `Urteil · ${active().name}`),
        el('span', { class: 'verdict-text' }, v.text),
        v.sub ? el('span', { class: 'verdict-sub' }, v.sub) : null,
      ),
    );
    body.push(
      verdictEl,
      el(
        'div',
        { class: 'power' },
        el('p', { class: 'power-line' }, powerLine(a, r)),
        a.status === 'too-strong' ? distanceLine(a, 'Abstand → Leistung:') : gauge(a, r, v.cls),
        a.status === 'too-strong' ? null : distanceLine(a, 'Mit Abstand:'),
        a.nearMaxRange
          ? notice(
              'alert',
              a.nearMaxRange.fromM == null
                ? `Selbst an der maximalen Reichweite (${a.nearMaxRange.maxM} m) ist die Mindestleistung zu viel für diesen Stein. Ein Laser mit niedrigerer Mindestleistung passt besser.`
                : `Kaum zu halten: Die Mindestleistung passt erst ab ca. ${a.nearMaxRange.fromM} m, kurz vor der maximalen Reichweite (${a.nearMaxRange.maxM} m). Ein Laser mit niedrigerer Mindestleistung passt besser.`,
              { iconName: 'edge' },
            )
          : null,
      ),
    );

    // Aktive Module nur zeigen, wenn es ohne sie nicht gut geht (sonst nur Ablenkung)
    const variants = a.status === 'ok' ? [] : r.variants;
    if (variants.length) {
      body.push(
        el(
          'ul',
          { class: 'mn-variants' },
          variants.map((x) => {
            const vv = verdict(x.assessment);
            const detail = x.assessment.status === 'too-strong' ? tooStrongSub(x.assessment) : powerLine(x.assessment, r);
            return el('li', {}, `${cap(x.label)}: `, el('b', { class: `mn-c-${vv.cls}` }, vv.long), ' · ', detail);
          }),
        ),
      );
    }

    const g = r.gadgets;
    const gadgetEffect = (o) =>
      `Resistenz ${fmtDec(a.resistancePct, 1)} → ${fmtDec(o.assessment.resistancePct, 1)} % · Instabilität ${fmtDec(a.instability, 2)} → ${fmtDec(o.assessment.instability, 2)}`;
    const advice = (title, line, sub, bad = false) =>
      el(
        'div',
        { class: `advice${bad ? ' mn-bad' : ''}` },
        icon(bad ? 'ban' : 'gadget'),
        el('p', {}, el('strong', {}, title), line ? el('span', { class: 'line' }, line) : null, sub ? el('span', { class: 'sub' }, sub) : null),
      );
    if (g.kind === 'attached') body.push(advice(`Gadget am Stein: ${r.rock.gadgetAttached.name}`));
    else if (g.kind === 'required') {
      const b = g.best.assessment;
      body.push(advice(`Gadget nötig: ${g.best.gadget.name}`, b.status === 'too-strong' ? `Dann Laser zu stark, ca. ${b.backoffM} m Abstand` : `Dann ${bandText(b)} Laserleistung`, gadgetEffect(g.best)));
    } else if (g.kind === 'recommended') {
      body.push(advice(`Empfohlen: ${g.best.gadget.name}`, `Laserleistung ${fmtInt(a.share * 100)} → ${fmtInt(g.best.assessment.share * 100)} %`, gadgetEffect(g.best)));
    } else if (g.kind === 'optional' && g.best) body.push(advice(`Optional: ${g.best.gadget.name}`, null, gadgetEffect(g.best)));
    else if (g.kind === 'none-helps') body.push(advice('Kein Gadget hilft bei diesem Stein', null, null, true));

    for (const n of r.notes) body.push(notice('note', n, { iconName: 'edge' }));
    if (ignoredParts) body.push(notice('note', `${ignoredParts} Zeile(n) der Zusammensetzung unvollständig (Erz oder Anteil fehlt) und nicht berücksichtigt.`, { iconName: 'edge' }));

    // ---- Fuß: Loadout und Rechenmodell ----
    const mods = [...r.setup.passive, ...r.setup.active];
    const foot = el(
      'footer',
      { class: 'loadout-foot' },
      el(
        'div',
        { class: 'row' },
        icon('ship', 's'),
        el('span', {}, el('b', {}, `${active().name}:`), ` ${r.setup.laser.name}${r.setup.powerBonusPct ? ` (Crafting ${r.setup.powerBonusPct > 0 ? '+' : ''}${fmtDec(r.setup.powerBonusPct, 1)} % Leistung)` : ''}${mods.length ? ' · ' + mods.join(', ') : ''} · max. ${fmtInt(a.maxMass)} kg bei dieser Resistenz`),
      ),
      el(
        'div',
        { class: 'row' },
        icon('bolt', 's'),
        el(
          'span',
          {},
          `Rechenmodell: ${r.options.resistanceExponent === 1 ? 'linear' : `Kurve ${fmtExp(r.options.resistanceExponent)} (wie Bedrock)`} `,
          el(
            'button',
            {
              type: 'button',
              class: 'linkbtn',
              onclick: () => {
                options = { ...options, resistanceExponent: options.resistanceExponent === 1 ? data.defaults.resistanceExponent : 1 };
                storage.save(OPTIONS_KEY, options);
                modelChip.querySelector('b').textContent = modelName();
                schedule();
              },
            },
            'umschalten',
          ),
        ),
      ),
    );

    // Ohne Zusammensetzung gibt es keine Erz-Tabelle (null würde sonst als Text "null" erscheinen)
    resultContent.replaceChildren(...[readout, table, el('div', { class: 'result-body' }, body), foot].filter(Boolean));

    const peekInfo = rescue ? `Mit ${rescue.gadget.name}: ${bandText(rescue.assessment)}` : peekLine(a);
    const said = `${v.long}. ${peekInfo}`;
    if (said !== lastSpoken) {
      lastSpoken = said;
      spoken.textContent = said;
    }

    // Ergebnis-Leiste (Handy): Urteil, Leistung, Masse, Haupterz
    resultBarWord.textContent = v.text;
    resultBarText.textContent = [peekInfo, `${fmtInt(r.rock.mass)} kg`, mainOre?.name].filter(Boolean).join(' · ');
    resultBar.setAttribute('aria-label', `Ergebnis öffnen: ${v.long}. ${resultBarText.textContent}`);
    resultBar.style.setProperty('--pc', `var(--${v.cls})`);
    resultBar.hidden = false;
  }

  // ---------- Loadout-Editor ----------
  /**
   * Speichert eine neue Fassung der Loadouts. Bei einem Konflikt (anderes Gerät hat inzwischen gespeichert)
   * wird der aktuelle Stand übernommen und der Fehler weitergereicht.
   */
  async function persist(next) {
    try {
      store = await api.put('/api/mining/loadouts', { ...next, revision: store.revision });
      renderLoadoutSelect();
    } catch (err) {
      if (err.status === 409 && err.body?.current) {
        store = err.body.current;
        renderLoadoutSelect();
        schedule();
      }
      throw err;
    }
  }

  function openEditor(loadout) {
    editing = structuredClone(loadout);
    renderEditor();
    editorPanel.hidden = false;
    editorBackdrop.hidden = false;
    for (const n of [head, server.bar, cockpit, resultBar]) n.inert = true;
    editorPanel.scrollTop = 0;
    editorPanel.querySelector('input')?.focus({ preventScroll: true });
  }

  function closeEditor() {
    editorPanel.hidden = true;
    editorBackdrop.hidden = true;
    for (const n of [head, server.bar, cockpit, resultBar]) n.inert = false;
    editButton.focus({ preventScroll: true });
  }

  function renderEditor() {
    // Nach dem Neuaufbau den Fokus auf dasselbe Feld zurücksetzen
    const focusKey = editorPanel.contains(document.activeElement) ? document.activeElement.dataset.k : null;
    const ship = byId(data.ships, editing.shipId) ?? data.ships[0];
    const size = ship.heads[0].size;
    const fits = (l) => l.size === size && l.requiredTags.every((t) => t === 'miningMount' || t === ship.id);
    const laser = byId(data.lasers, editing.laserId);
    editing.moduleIds = editing.moduleIds.slice(0, laser.slots);
    const message = el('p', { class: 'mn-msg', role: 'status' });

    const field = (label, input) => el('label', { class: 'field' }, fieldLabel(label), input);

    const slots = Array.from({ length: laser.slots }, (_, i) =>
      field(
        `Modul-Slot ${i + 1}`,
        el(
          'select',
          {
            class: 'select',
            'data-k': `slot-${i}`,
            onchange: (e) => {
              editing.moduleIds[i] = e.target.value;
              editing.moduleIds = editing.moduleIds.filter(Boolean);
              renderEditor();
            },
          },
          el('option', { value: '' }, 'leer'),
          el('optgroup', { label: 'Passiv' }, data.modules.filter((m) => !m.active).map((m) => el('option', { value: m.id, selected: editing.moduleIds[i] === m.id }, m.name))),
          el('optgroup', { label: 'Aktiv' }, data.modules.filter((m) => m.active).map((m) => el('option', { value: m.id, selected: editing.moduleIds[i] === m.id }, `${m.name} (${m.uses}×, ${m.durationS} s)`))),
        ),
      ),
    );

    // Crafting-Bonus: als Text bearbeiten (Komma, Vorzeichen), beim Speichern als Zahl
    if (editing.bonusText === undefined) editing.bonusText = editing.powerBonusPct ? String(editing.powerBonusPct).replace('.', ',') : '';
    const bonusValue = () => parseSigned(editing.bonusText);
    const bonusOk = (v) => v != null && v >= BONUS_RANGE[0] && v <= BONUS_RANGE[1];
    const bonusInput = el('input', {
      class: 'input',
      'data-k': 'bonus',
      value: editing.bonusText,
      placeholder: 'z. B. 10,5',
      inputmode: 'text',
      autocomplete: 'off',
      oninput: (e) => {
        editing.bonusText = e.target.value;
        e.target.setAttribute('aria-invalid', String(!bonusOk(bonusValue())));
        updateSummary();
      },
    });
    bonusInput.setAttribute('aria-invalid', String(!bonusOk(bonusValue())));
    const fmtMod = (v) => (v > 0 ? `+${v}` : `${v}`);
    const summary = el('p', { class: 'mn-dim' });
    function updateSummary() {
      const b = bonusValue();
      const eff = bonusOk(b) && b !== 0 ? ` (mit Crafting ${fmtInt(laser.power * (1 + b / 100))})` : '';
      summary.textContent = `${laser.name}: ${fmtInt(laser.power)} Leistung${eff}, min. ${Math.round(laser.throttleMin * 100)} %, Resistenz ${fmtMod(laser.mods.resistance)} %, Instabilität ${fmtMod(laser.mods.instability)} %, Fenster ${fmtMod(laser.mods.window)} %, ${laser.slots} Slot(s), optimal bis ${laser.rangeFull} m`;
    }
    updateSummary();

    const save = async (asNew) => {
      const b = bonusValue();
      if (!bonusOk(b)) {
        message.textContent = `Crafting-Bonus: Zahl zwischen ${BONUS_RANGE[0]} und ${BONUS_RANGE[1]} eingeben (z. B. 10,5), oder leer lassen.`;
        bonusInput.focus();
        return;
      }
      const { bonusText: _drop, ...rest } = editing;
      const entry = { ...rest, powerBonusPct: b, name: editing.name.trim() || 'Loadout' };
      if (asNew) entry.id = crypto.randomUUID?.() ?? String(Date.now());
      const next = structuredClone(store);
      const i = next.loadouts.findIndex((l) => l.id === entry.id);
      if (i >= 0) next.loadouts[i] = entry;
      else next.loadouts.push(entry);
      next.activeId = entry.id;
      try {
        await persist(next);
        closeEditor();
        schedule();
      } catch (err) {
        message.textContent = err.message;
      }
    };

    const remove = async () => {
      if (store.loadouts.length <= 1) {
        message.textContent = 'Das letzte Loadout kann nicht gelöscht werden.';
        return;
      }
      const next = { ...store, loadouts: store.loadouts.filter((l) => l.id !== editing.id) };
      try {
        await persist(next);
        closeEditor();
        schedule();
      } catch (err) {
        message.textContent = err.message;
      }
    };

    editorPanel.replaceChildren(
      el(
        'div',
        { class: 'panel-head' },
        el('h2', { id: 'mn-h-editor' }, 'Loadout'),
        el('button', { type: 'button', class: 'btn btn-ghost btn-icon', title: 'Schließen', 'aria-label': 'Schließen', onclick: closeEditor }, icon('x', 's')),
      ),
      el(
        'div',
        { class: 'panel-body' },
        el(
          'div',
          { class: 'fields' },
          field('Name', el('input', { class: 'input', 'data-k': 'name', value: editing.name, maxlength: 60, autocomplete: 'off', oninput: (e) => (editing.name = e.target.value) })),
          field(
            'Schiff',
            el(
              'select',
              {
                class: 'select',
                'data-k': 'ship',
                onchange: (e) => {
                  editing.shipId = e.target.value;
                  editing.laserId = byId(data.ships, e.target.value).heads[0].stockLaser;
                  editing.moduleIds = [];
                  renderEditor();
                },
              },
              data.ships.map((s) => el('option', { value: s.id, selected: s.id === ship.id }, s.name)),
            ),
          ),
          field(
            'Laserkopf',
            el(
              'select',
              { class: 'select', 'data-k': 'laser', onchange: (e) => { editing.laserId = e.target.value; renderEditor(); } },
              data.lasers.filter(fits).map((l) => el('option', { value: l.id, selected: l.id === laser.id }, l.name)),
            ),
          ),
          el(
            'label',
            { class: 'field' },
            el('span', { class: 'field-label' }, 'Crafting-Bonus', el('small', {}, 'optional')),
            el('span', { class: 'unit', 'data-unit': '%' }, bonusInput),
          ),
          ...slots,
        ),
        summary,
        el('p', { class: 'mn-dim' }, 'Crafting-Bonus: zusätzliche Laserleistung eines gecrafteten Lasers (z. B. +10,5 %). Das Spiel zeigt ihn im HUD nicht an, deshalb hier eintragen.'),
        store.staleCount ? notice('note', `${store.staleCount} gespeicherte(s) Loadout(s) passen nicht mehr zu den aktuellen Spieldaten und sind ausgeblendet (nicht gelöscht).`) : null,
        el(
          'div',
          { class: 'mn-actions' },
          button('Speichern', { variant: 'primary', iconName: 'save', onclick: () => save(false) }),
          button('Als neues speichern', { iconName: 'copy', onclick: () => save(true) }),
          button('Löschen', { iconName: 'trash', onclick: remove }),
        ),
        message,
      ),
    );
    if (focusKey) editorPanel.querySelector(`[data-k="${focusKey}"]`)?.focus({ preventScroll: true });
  }

  // Einmalig: Scan, der früher nur auf diesem Gerät gespeichert war, auf den Server übernehmen
  const legacy = storage.load(LEGACY_SCAN_KEY, null);
  if (legacy) {
    storage.remove(LEGACY_SCAN_KEY);
    if (isEmptyDraft(scan) && Array.isArray(legacy.parts)) {
      const migrated = { ...emptyScan(), ...legacy, parts: legacy.parts.length ? legacy.parts.slice(0, MAX_PARTS) : [emptyPart()] };
      scan = migrated;
      queue({ op: 'replace', scan: migrated });
    }
  }

  renderLoadoutSelect();
  renderScan();
  run();

  return () => {
    server.stop();
    clearInterval(liveClock);
    clearInterval(scanWatchTimer);
    api.send('scan-watch', { on: false });
    clearTimeout(timer);
    clearTimeout(retryTimer);
    // Noch nicht gesendete Eingaben nicht verlieren
    clearTimeout(flushTimer);
    flush();
    document.removeEventListener('visibilitychange', onVisible);
    document.removeEventListener('paste', onPaste);
    document.removeEventListener('keydown', onEditorKey);
    seq++; // späte Antworten nicht mehr anzeigen
    phoneMq.removeEventListener('change', applyTab);
    wideMq.removeEventListener('change', applyTab);
    style.remove();
  };
}
