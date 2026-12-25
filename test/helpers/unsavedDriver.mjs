// Läuft als Electron-Hauptprozess (test/desktop.test.mjs): startet die echte App und prüft, was beim Schließen und Laden
// mit ungespeicherten Änderungen passiert. Ohne Playwright: Es fängt beforeunload selbst ab, die App bekäme nichts davon mit.
// Ergebnis steht in <BH_USER_DIR>/ergebnis.json.
import { app, BrowserWindow, dialog } from 'electron';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const results = {};
const save = () => writeFileSync(join(process.env.BH_USER_DIR, 'ergebnis.json'), JSON.stringify(results));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 20000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    const v = await Promise.resolve().then(fn).catch(() => null);
    if (v) return v;
  }
  throw new Error(`Timeout: ${what}`);
}

let asked = [];
let answer = 0; // 0: Weiter bearbeiten, 1: Verwerfen, null: noch keine Antwort
dialog.showMessageBox = async (_win, opts) => {
  asked.push(opts.buttons[opts.cancelId]);
  do await sleep(50); while (answer === null); // wie der echte Dialog nie sofort
  return { response: answer, checkboxChecked: false };
};

const win = () => BrowserWindow.getAllWindows()[0];
// true: gilt als Bedienung durch den Nutzer, sonst fragt Chromium nie nach
const run = (code) => win().webContents.executeJavaScript(`(() => { ${code} })()`, true);
const click = (name) => run(`[...document.querySelectorAll('button')].filter((b) => b.getClientRects().length && b.getAttribute('aria-label') === '${name}').at(-1).click()`);
// Kachel GEAR: Ihr zugänglicher Name beginnt mit der Beschriftung ("Entwurf, Fahrwerk: ..., ändern")
const TILE = '.dk-tile[data-id="gear"]';
const name = () => run(`return document.querySelector('${TILE}').getAttribute('aria-label').split(',')[0]`);
const editing = () => run("return Boolean(document.querySelector('.editbar:not([hidden])'))");

async function openControls() {
  if (!win()) app.emit('second-instance');
  await until(() => run("return Boolean(document.querySelector('#nav a[data-id=\"controls\"]'))"), 'Oberfläche');
  await run("location.hash = 'controls'");
  await until(() => run("return document.querySelectorAll('.dk-tile').length > 0"), 'Controls');
}
async function edit(to) {
  await openControls();
  if (!(await editing())) await click('Bearbeiten');
  if (!to) return;
  await run(`document.querySelector('${TILE}').click()`);
  await run(`document.querySelector('dialog[open] input[aria-label="Name"]').value = '${to}'`);
  await click('Übernehmen');
  await until(async () => (await name()) === to, 'Entwurf geändert');
}
async function step(title, fn) {
  asked = [];
  results[title] = await fn();
  save();
}

async function scenario() {
  await until(win, 'Fenster');
  await step('schließen ohne Änderung', async () => {
    await edit();
    win().close();
    await until(() => !win(), 'Fenster zu');
    return { asked };
  });
  await step('schließen, weiter bearbeiten', async () => {
    await edit('Entwurf');
    answer = null;
    win().close();
    await until(() => asked.length, 'Frage');
    win().close(); // noch einmal auf das X
    await sleep(500);
    answer = 0;
    await sleep(300);
    return { asked, open: Boolean(win()), name: await name(), editing: await editing() };
  });
  await step('neu laden, weiter bearbeiten', async () => {
    await run('location.reload()');
    await until(() => asked.length, 'Frage');
    await sleep(500);
    return { asked, name: await name(), editing: await editing() };
  });
  await step('neu laden, verwerfen', async () => {
    answer = 1;
    await run('window.before = true; location.reload()');
    await until(() => run('return !window.before'), 'neu geladen');
    await openControls();
    return { asked, editing: await editing(), kept: (await name()) === 'Entwurf' };
  });
  await step('schließen, verwerfen', async () => {
    await edit('Entwurf 2');
    win().close();
    await until(() => !win(), 'Fenster zu');
    return { asked };
  });
  await step('nach dem Verwerfen wird wieder gefragt', async () => {
    answer = 0;
    await edit('Entwurf 3');
    win().close();
    await until(() => asked.length, 'Frage');
    await sleep(300);
    return { asked, open: Boolean(win()), name: await name() };
  });
  // Wie ein Profilwechsel: Der Server läuft mit anderem Profil weiter, die Seite lädt sich selbst neu
  await step('Profilwechsel', async () => {
    await run(`window.before = true; fetch('/api/settings/active', { method: 'POST', headers: { 'content-type': 'application/json', 'x-bh-token': localStorage.getItem('bh-token') }, body: '{"profile":"ptu"}' })`);
    await until(() => run('return !window.before'), 'neu geladen', 30000);
    await openControls();
    return { asked, editing: await editing(), profile: await run("return document.getElementById('profile-chip').dataset.profile") };
  });
  // Beenden bei offener Frage
  await step('beenden', async () => {
    await edit('Entwurf 4');
    answer = null;
    win().close();
    await until(() => asked.length, 'Frage');
    return { asked, quitAt: Date.now() };
  });
  app.quit();
}

await import('../../dist/desktop/main.js');
scenario().catch((err) => {
  results.error = err.stack;
  save();
  app.exit(1);
});
