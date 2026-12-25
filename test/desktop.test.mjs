// Ende-zu-Ende-Test der Desktop-App (Electron). Braucht Playwright und eine Anzeige
// (unter Linux z. B. "xvfb-run -a npm run test:desktop"). Ohne Playwright laufen nur die Tests, die es nicht brauchen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let electron;
try {
  ({ _electron: electron } = createRequire(import.meta.url)('playwright'));
} catch {
  electron = null;
}

/** Fester freier Port: Nach einem Absturz startet der Server auf demselben Port neu (wie im echten Betrieb). */
const freePort = () =>
  new Promise((resolve) => {
    const srv = createServer().listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });

const until = async (fn, what, ms = 15000) => {
  const end = Date.now() + ms;
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {
      /* weiter versuchen */
    }
    if (Date.now() > end) throw new Error(`Timeout: ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
};

test('Desktop-App: Fenster, QR, Absturz-Neustart, Tray-Betrieb', { skip: !electron && 'playwright nicht installiert' }, async () => {
  const userDir = mkdtempSync(join(tmpdir(), 'bh-desktop-'));
  // Wie beim Windows-Test: Platzhalter aus der Anleitung als Schlüssel übernommen. Die App muss trotzdem laufen.
  mkdirSync(join(userDir, 'config'));
  writeFileSync(join(userDir, 'config', 'local.json'), JSON.stringify({ security: { token: '…bleibt wie es ist…' } }));
  const args = ['.'];
  if (process.getuid?.() === 0) args.push('--no-sandbox'); // nur im Container als root nötig
  const executablePath = createRequire(import.meta.url)('electron'); // Pfad zur electron-Binary aus diesem Projekt
  const app = await electron.launch({ executablePath, args, env: { ...process.env, BH_USER_DIR: userDir, BH_PORT: String(await freePort()) } });

  // Bei einem Fehlschlag: letzten Schritt und das Ende des App-Logs ausgeben (sporadische Fehler nachvollziehen)
  let step = 'Start';
  const mark = (name) => (step = name);
  try {
    const win = await app.firstWindow();
    // Verbindungsanzeige der Shell: Text der Kopf-/Seitenleiste ('Verbunden' / 'Getrennt')
    const isOnline = () => win.evaluate(() => document.querySelector('#conn .conn-state')?.textContent === 'Verbunden');
    await win.waitForSelector('.rail a[data-id="pairing"]', { timeout: 15000 });
    // Controls ist im Standard aus und steht nicht in der Navigation; erste Seite ist Mining, das seine Daten per REST
    // lädt (Token im Header ok)
    assert.equal(await win.locator('nav a[data-id="controls"]').count(), 0);
    await win.waitForSelector('button[aria-label="Am PC einlesen"]', { state: 'attached' });

    mark('Token');
    // Token wurde erzeugt, gespeichert und aus der Adresszeile entfernt
    const local = JSON.parse(readFileSync(join(userDir, 'config', 'local.json'), 'utf8'));
    assert.ok(local.security.token.length >= 20);
    assert.ok(!win.url().includes('token='));
    const port = new URL(win.url()).port;
    const api = (path) => fetch(`http://127.0.0.1:${port}${path}`, { headers: { 'x-bh-token': local.security.token } });
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/modules`)).status, 401);

    mark('Fokus');
    // Fenster ist in allen Ansichten ein normales, fokussierbares Fenster
    await win.evaluate(() => (location.hash = 'navigation'));
    await win.waitForSelector('.nv-pick select');
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFocusable()), true);

    mark('QR');
    // QR-Code-Ansicht
    await win.evaluate(() => (location.hash = 'pairing'));
    await win.waitForSelector('.pair img, .view .note, .view .alert');

    mark('Aufnahme am PC');
    // Knopf "Am PC einlesen": Server bittet die Desktop-App um einen Screenshot, liest ihn (hier ohne Spiel: kein Panel)
    const capInfo = await (await api('/api/mining/ocr')).json();
    assert.equal(capInfo.capture, true);
    const cap = await fetch(`http://127.0.0.1:${port}/api/mining/ocr/capture`, { method: 'POST', headers: { 'x-bh-token': local.security.token } });
    const capOut = await cap.json();
    assert.equal(cap.status, 200, JSON.stringify(capOut));
    assert.equal(capOut.panelFound, false);
    assert.equal(capOut.applied, false);
    await win.evaluate(() => (location.hash = 'mining'));
    await win.waitForSelector('button[aria-label="Am PC einlesen"]:not([hidden])');
    // Live-Lesen der Radar-Signaturen: Ausschnitt-Aufnahme über die Desktop-App läuft
    const liveOn = await fetch(`http://127.0.0.1:${port}/api/mining/signature/live`, { method: 'POST', headers: { 'x-bh-token': local.security.token, 'content-type': 'application/json' }, body: '{"on":true}' });
    assert.equal(liveOn.status, 200);
    await until(async () => (await (await api('/api/mining/signature/live')).json()).status === 'läuft', 'Live läuft', 15000);
    await win.waitForSelector('button[aria-label="Live aus"]');
    await fetch(`http://127.0.0.1:${port}/api/mining/signature/live`, { method: 'POST', headers: { 'x-bh-token': local.security.token, 'content-type': 'application/json' }, body: '{"on":false}' });

    mark('Absturz-Neustart');
    // Server-Prozess abschießen: wird neu gestartet, die Shell verbindet sich wieder
    await until(() => isOnline(), 'verbunden');
    const killed = await app.evaluate(({ app: a }) => {
      const m = a.getAppMetrics().find((p) => p.serviceName === 'Black Halo Server' || p.name === 'Black Halo Server');
      if (!m) return false;
      process.kill(m.pid, 'SIGKILL');
      return true;
    });
    assert.ok(killed, 'Server-Prozess gefunden');
    await until(async () => !(await isOnline()), 'Verbindung weg');
    await until(() => isOnline(), 'wieder verbunden', 20000);
    assert.equal((await api('/api/status')).status, 200);

    mark('Fenster schließen');
    // Fenster schließen: App und Server laufen im Tray weiter, Fensterposition gespeichert
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    await until(async () => (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 0, 'Fenster zu');
    assert.equal((await api('/api/status')).status, 200);
    const desk = JSON.parse(readFileSync(join(userDir, 'desktop.json'), 'utf8'));
    assert.equal(typeof desk.window.width, 'number');

    assert.ok(existsSync(join(userDir, 'logs', 'blackhalo.log')));

    mark('Beenden');
    // Beenden stoppt auch den Server
    await Promise.all([app.waitForEvent('close'), app.evaluate(({ app: a }) => a.quit())]);
    await assert.rejects(api('/api/status'));
  } catch (err) {
    const logFile = join(userDir, 'logs', 'blackhalo.log');
    const tail = existsSync(logFile) ? readFileSync(logFile, 'utf8').split('\n').slice(-30).join('\n') : '(kein Log)';
    console.error(`Fehlgeschlagen im Schritt "${step}": ${err.message}\n--- Ende von blackhalo.log ---\n${tail}`);
    throw err;
  } finally {
    await app.close().catch(() => {});
  }
});

test('Desktop-App: Overlay-Fenster über dem Spiel (durchsichtig, ohne Fokus, verbunden)', { skip: !electron && 'playwright nicht installiert' }, async () => {
  const userDir = mkdtempSync(join(tmpdir(), 'bh-overlay-'));
  // Overlay war beim letzten Mal eingeschaltet (Tray-Menü), Fenster startet versteckt ins Tray
  writeFileSync(join(userDir, 'desktop.json'), JSON.stringify({ overlay: true }));
  const args = ['.', '--hidden'];
  if (process.getuid?.() === 0) args.push('--no-sandbox');
  const executablePath = createRequire(import.meta.url)('electron');
  const app = await electron.launch({ executablePath, args, env: { ...process.env, BH_USER_DIR: userDir, BH_PORT: String(await freePort()) } });
  try {
    const page = await until(async () => app.windows().find((w) => w.url().includes('/modules/mining/overlay.html')), 'Overlay-Fenster');
    // Sichtbar erst nach "ready-to-show": darauf warten (sonst Wettlauf mit dem Laden der Seite)
    const props = await until(
      () =>
        app.evaluate(({ BrowserWindow }) => {
          const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('overlay.html'));
          return w?.isVisible() ? { focusable: w.isFocusable(), top: w.isAlwaysOnTop(), visible: true } : null;
        }),
      'Overlay sichtbar',
    );
    assert.deepEqual(props, { focusable: false, top: true, visible: true });
    // Seite hat ihren Stand vom Server (mit Zugangsschlüssel) und folgt dem Schalter vom Handy
    const local = JSON.parse(readFileSync(join(userDir, 'config', 'local.json'), 'utf8'));
    const port = new URL(page.url()).port;
    const res = await fetch(`http://127.0.0.1:${port}/api/mining/overlay`, { method: 'POST', headers: { 'x-bh-token': local.security.token, 'content-type': 'application/json' }, body: '{"visible":false}' });
    assert.deepEqual(await res.json(), { visible: false, contacts: [], serverWarning: null });
    assert.ok(await page.evaluate(() => Boolean(document.getElementById('o'))));
    // Selbstheilung: Darstellung abstürzen lassen -> Fenster wird neu aufgebaut, lädt die Seite wieder, steht oben
    const before = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('overlay.html')).id);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('overlay.html')).webContents.forcefullyCrashRenderer());
    const healed = await until(
      () =>
        app.evaluate(({ BrowserWindow }, old) => {
          const w = BrowserWindow.getAllWindows().find((x) => x.id !== old && x.webContents.getURL().includes('overlay.html') && !x.webContents.isLoading());
          return w ? { top: w.isAlwaysOnTop(), focusable: w.isFocusable(), crashed: w.webContents.isCrashed() } : null;
        }, before),
      'Overlay nach Absturz neu aufgebaut',
      15000,
    );
    assert.deepEqual(healed, { top: true, focusable: false, crashed: false });
    await Promise.all([app.waitForEvent('close'), app.evaluate(({ app: a }) => a.quit())]);
  } finally {
    await app.close().catch(() => {});
  }
});

test('Desktop-App: Overlay-Wachhund (Herzschlag, Seitenfehler im Log ohne Schlüssel, Größe, Grafikprozess, Ladefehler, von außen geschlossen)', { skip: !electron && 'playwright nicht installiert' }, async () => {
  const userDir = mkdtempSync(join(tmpdir(), 'bh-overlay-heal-'));
  writeFileSync(join(userDir, 'desktop.json'), JSON.stringify({ overlay: true }));
  const args = ['.', '--hidden'];
  if (process.getuid?.() === 0) args.push('--no-sandbox');
  const executablePath = createRequire(import.meta.url)('electron');
  const app = await electron.launch({ executablePath, args, env: { ...process.env, BH_USER_DIR: userDir, BH_PORT: String(await freePort()) } });
  const logFile = join(userDir, 'logs', 'blackhalo.log');
  const logText = () => (existsSync(logFile) ? readFileSync(logFile, 'utf8') : '');
  const overlayWin = () =>
    app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('overlay.html') && !x.webContents.isLoading());
      return w?.isVisible() ? { id: w.id, bounds: w.getBounds(), top: w.isAlwaysOnTop(), focusable: w.isFocusable() } : null;
    });
  let step = 'Start';
  try {
    const first = await until(overlayWin, 'Overlay sichtbar');
    const page = app.windows().find((w) => w.url().includes('/modules/mining/overlay.html'));
    const token = JSON.parse(readFileSync(join(userDir, 'config', 'local.json'), 'utf8')).security.token;

    step = 'Herzschlag';
    // Seite meldet Takt und offene Verbindung, gilt nicht als verdeckt
    const beat = await until(() => page.evaluate(() => (window.__bhOverlay?.ws ? { ...window.__bhOverlay, vis: document.visibilityState } : null)), 'Herzschlag mit Verbindung');
    assert.equal(beat.vis, 'visible');
    assert.ok(Date.now() - beat.tick < 2000);

    step = 'Seite steht';
    // Takt anhalten (Objekt einfrieren: jeder Takt wirft jetzt einen Fehler). Wachhund lädt die Seite neu (gleiches
    // Fenster), der Fehler steht begrenzt und ohne Schlüssel im Log.
    await page.evaluate(() => Object.freeze(window.__bhOverlay));
    await until(() => /Overlay: Seite steht \(letzter Takt vor \d+ s\), lade Seite neu/.test(logText()), 'Wachhund lädt neu', 40000);
    const reloaded = await until(overlayWin, 'Overlay nach Neuladen');
    assert.equal(reloaded.id, first.id, 'nur neu geladen, nicht neu aufgebaut');
    await until(() => page.evaluate(() => window.__bhOverlay?.ws === true && !Object.isFrozen(window.__bhOverlay)), 'neue Seite verbunden', 15000);
    const pageErrors = logText().split('\n').filter((l) => l.includes('Overlay-Seite: [overlay] Fehler'));
    assert.ok(pageErrors.length >= 1 && pageErrors.length <= 2, pageErrors.join('\n'));
    assert.match(pageErrors[0], /TypeError/);

    step = 'Größe';
    // Fenster verrutscht (z. B. nach Auflösungswechsel): wird wieder auf den Hauptbildschirm gelegt
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('overlay.html')).setBounds({ x: 10, y: 10, width: 640, height: 480 }));
    // (Lässt das System das Fenster nicht wachsen, wie unter Linux bei nicht größenveränderbaren Fenstern: neu aufgebaut)
    const fitted = await until(async () => {
      const w = await overlayWin();
      const near = (a, b) => Math.abs(a - b) <= 2; // Rundung (unter X11 z. B. 1279 statt 1280)
      return w && near(w.bounds.width, first.bounds.width) && near(w.bounds.height, first.bounds.height) && near(w.bounds.x, first.bounds.x) ? w : null;
    }, 'Größe wieder angepasst', 30000);
    assert.match(logText(), /Overlay: Größe passte nicht zum Hauptbildschirm \(Prüfung\): 640x480 bei 10,10 statt/);
    if (fitted.id !== first.id) assert.match(logText(), /Overlay: Größe ließ sich nicht anpassen \(640x480 bei 10,10 statt [^)]+\), baue Fenster neu auf/);

    step = 'Grafikprozess';
    // Grafikprozess abstürzen lassen: Overlay wird neu aufgebaut (neues Fenster), bleibt oben und ohne Fokus
    const crashed = await app.evaluate(async ({ BrowserWindow }) => {
      const w = new BrowserWindow({ show: false });
      // Nicht auf das Laden warten: Die Seite lädt nie fertig, weil sie den Grafikprozess beendet
      w.loadURL('chrome://gpucrash').catch(() => {});
      setTimeout(() => w.destroy(), 3000);
      return true;
    });
    assert.ok(crashed);
    if (/Hilfsprozess beendet: GPU/.test(await until(() => (/Hilfsprozess beendet/.test(logText()) ? logText() : '') || null, 'GPU-Meldung', 10000).catch(() => ''))) {
      const rebuilt = await until(async () => {
        const w = await overlayWin();
        return w && w.id !== fitted.id ? w : null;
      }, 'Overlay nach Grafikprozess neu aufgebaut', 20000);
      assert.deepEqual({ top: rebuilt.top, focusable: rebuilt.focusable }, { top: true, focusable: false });
      assert.match(logText(), /Overlay: Grafikprozess beendet \([a-z-]+\), baue Fenster neu auf/);
    } else {
      console.log('Hinweis: chrome://gpucrash hat hier keinen Grafikprozess beendet (z. B. ohne GPU-Prozess), Schritt übersprungen');
    }

    step = 'Ladefehler';
    // Seite nicht erreichbar (wie Server weg): Abstand wächst 2, 4, 8 s. Electron meldet nach did-fail-load auch
    // did-finish-load (für seine Fehlerseite), das darf den Abstand nicht zurücksetzen. Der Wachhund greift nicht ein.
    await app.evaluate(({ session, BrowserWindow }) => {
      session.defaultSession.webRequest.onBeforeRequest((d, cb) => cb({ cancel: d.resourceType === 'mainFrame' && d.url.includes('/modules/mining/overlay.html') }));
      BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('overlay.html')).webContents.reload();
    });
    await until(() => /Overlay: Laden fehlgeschlagen \([^)]*\), neuer Versuch in 8 s, 3\. Fehlschlag in Folge/.test(logText()), 'Abstand 8 s', 25000);
    await app.evaluate(({ session }) => session.defaultSession.webRequest.onBeforeRequest(null));
    await until(() => /Overlay: Seite geladen \(nach 3 Fehlschlägen\)/.test(logText()), 'Seite nach Ladefehlern geladen', 15000);
    const delays = logText().split('\n').filter((l) => l.includes('Overlay: Laden fehlgeschlagen')).map((l) => l.match(/neuer Versuch in (\d+) s/)[1]);
    assert.deepEqual(delays, ['2', '4', '8']);
    assert.doesNotMatch(logText(), /kein Herzschlag|Seite lädt seit/);

    step = 'von außen geschlossen';
    // Etwas anderes als das Tray schließt das Fenster (unter Windows z. B. WM_CLOSE): kommt nach 1 s wieder
    const before = await until(overlayWin, 'Overlay vor dem Schließen');
    await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id).close(), before.id);
    const reopened = await until(async () => {
      const w = await overlayWin();
      return w && w.id !== before.id ? w : null;
    }, 'Overlay nach Schließen von außen wieder da', 20000);
    assert.deepEqual({ top: reopened.top, focusable: reopened.focusable }, { top: true, focusable: false });
    assert.match(logText(), /Overlay: Fenster wurde von außen geschlossen, baue Fenster neu auf/);

    step = 'Log';
    assert.ok(!logText().includes(token), 'Zugangsschlüssel steht im Log');
    await Promise.all([app.waitForEvent('close'), app.evaluate(({ app: a }) => a.quit())]);
    // Beenden schließt das Overlay über hide(): kein "von außen geschlossen"
    assert.equal(logText().split('\n').filter((l) => l.includes('Overlay: Fenster wurde von außen geschlossen')).length, 2, logText());
  } catch (err) {
    console.error(`Fehlgeschlagen im Schritt "${step}": ${err.message}\n--- Ende von blackhalo.log ---\n${logText().split('\n').slice(-40).join('\n')}`);
    throw err;
  } finally {
    await app.close().catch(() => {});
  }
});

const noDisplay = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;

test('Desktop-App: Schließen, Neuladen, Profilwechsel und Beenden mit ungespeicherten Änderungen', { skip: noDisplay && 'keine Anzeige', timeout: 120_000 }, async () => {
  const userDir = mkdtempSync(join(tmpdir(), 'bh-unsaved-'));
  mkdirSync(join(userDir, 'config'));
  writeFileSync(join(userDir, 'config', 'local.json'), JSON.stringify({ server: { host: '127.0.0.1' }, modules: { controls: { enabled: true, driver: 'mock', telemetry: { source: 'off' } } } }));
  const args = ['test/helpers/unsavedDriver.mjs'];
  if (process.getuid?.() === 0) args.push('--no-sandbox');
  const child = spawn(createRequire(import.meta.url)('electron'), args, { env: { ...process.env, BH_USER_DIR: userDir, BH_PORT: String(await freePort()) }, stdio: 'ignore' });
  try {
    const code = await new Promise((resolve, reject) => {
      child.once('exit', resolve);
      child.once('error', reject);
    });
    const endedAt = Date.now();
    const { error, beenden, ...seen } = JSON.parse(readFileSync(join(userDir, 'ergebnis.json'), 'utf8'));
    assert.equal(error, undefined);
    const once = ['Weiter bearbeiten']; // einmal gefragt, Esc und X der Frage heißen weiter bearbeiten
    assert.deepEqual(seen, {
      'schließen ohne Änderung': { asked: [] },
      'schließen, weiter bearbeiten': { asked: once, open: true, name: 'Entwurf', editing: true },
      'neu laden, weiter bearbeiten': { asked: once, name: 'Entwurf', editing: true },
      'neu laden, verwerfen': { asked: once, editing: false, kept: false },
      'schließen, verwerfen': { asked: once },
      'nach dem Verwerfen wird wieder gefragt': { asked: once, open: true, name: 'Entwurf 3' },
      Profilwechsel: { asked: [], editing: false, profile: 'ptu' },
    });
    assert.deepEqual(beenden.asked, once);
    assert.equal(code, 0);
    assert.ok(endedAt - beenden.quitAt < 8000, 'Beenden wartet nicht auf die offene Frage');
  } finally {
    if (child.exitCode === null) child.kill();
  }
});
