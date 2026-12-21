// Schwebende Meldung auf der Controls-Seite: Was stehen bleiben soll, überlebt den automatischen Wechsel des Layouts.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as nodeModule from 'node:module';

const { registerHooks } = nodeModule; // fehlt in älteren Node-Versionen
const skip = registerHooks ? false : 'node:module ohne registerHooks';

/** Nur, was feedback.js von einem Element braucht. */
globalThis.__bhFakeEl = () => ({ hidden: false, textContent: '', children: [], classList: { toggle() {} }, setAttribute() {}, contains: () => false, replaceChildren(...c) { this.children = c; } });
const FAKE_UI = `data:text/javascript,${encodeURIComponent(['el', 'icon', 'panel', 'button'].map((n) => `export const ${n} = () => globalThis.__bhFakeEl();`).join('\n'))}`;
registerHooks?.({ resolve: (specifier, context, next) => (specifier === '/ui.js' ? { url: FAKE_UI, shortCircuit: true } : next(specifier, context)) });
const { createFeedback } = registerHooks ? await import('../dist/modules/controls/ui/feedback.js') : {};

before(() => { globalThis.window = new EventTarget(); });
after(() => { delete globalThis.window; delete globalThis.__bhFakeEl; });

test('isSticky: nur bei sichtbarer Meldung mit autoHide: false', { skip }, () => {
  const f = createFeedback({ onUncover() {} });
  f.hideAlert();
  assert.equal(f.isSticky(), false);
  f.showAlert('kurz');
  assert.equal(f.isSticky(), false);
  f.showAlert('bleibt', { autoHide: false });
  assert.equal(f.isSticky(), true);
  f.showError(new Error('auch'));
  assert.equal(f.isSticky(), true);
  f.hideAlert();
  assert.equal(f.isSticky(), false);
  f.destroy();
});

test('Seite: Controls zeigt nur das Deck, kein Layoutwechsel von Hand oder automatisch', () => {
  // index.js läuft nur im Browser: Verdrahtung am Quelltext prüfen
  const src = readFileSync(new URL('../src/modules/controls/ui/index.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /layout-select|manageLayouts|autoSwitchDialog|pickLayout|switchByHand|autoSwitchTo|layoutsDialog/);
  assert.match(src, /async function ensureDeck\(\)/);
  assert.match(src, /if \(loaded && !onDeck\(\)\) ensureDeck\(\);/);
});
