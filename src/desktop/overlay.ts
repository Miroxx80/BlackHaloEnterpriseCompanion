import { BrowserWindow, screen, type Rectangle } from 'electron';
import type { LogFile } from './log.js';
import { boundsDiffer, LoadRetry, LogLimiter, OverlayWatchdog, pageLogText, type OverlayBeat, type OverlayProbe } from './overlayWatchdog.js';

/** Abstand der Prüfungen (Vordergrund, Sichtbarkeit, Größe, Herzschlag der Seite). */
const CHECK_MS = 5000;
/** So lange darf die Seite für den Herzschlag brauchen, sonst gilt sie als hängend. */
const PROBE_TIMEOUT_MS = 3000;
/** Höchstens ein Neuaufbau in dieser Zeit (falls es dauerhaft scheitert). */
const REBUILD_MIN_MS = 10_000;
/** Nach einem Absturz des Grafikprozesses kurz warten, bis Chromium ihn neu gestartet hat. */
const GPU_REBUILD_DELAY_MS = 1500;
/** Fenster von außen geschlossen: kurz warten (beim Beenden der App räumt hide() das noch ab), dann neu öffnen. */
const CLOSED_REOPEN_MS = 1000;

/**
 * Herzschlag der Overlay-Seite lesen (window.__bhOverlay, gesetzt von overlay.html). Alter wird in der Seite
 * gerechnet. Läuft in der Seite selbst (executeJavaScript), braucht also kein Preload und keine Freigabe.
 */
const PROBE_JS = `(() => {
  const b = window.__bhOverlay;
  if (!b || typeof b.tick !== 'number') return null;
  const n = Date.now();
  return { tickAge: n - b.tick, wsOpen: b.ws === true, wsAge: n - b.wsChanged, hidden: document.visibilityState === 'hidden', authFailed: b.authFailed === true };
})()`;

const fmtBounds = (b: Rectangle) => `${b.width}x${b.height} bei ${b.x},${b.y}`;

/**
 * Overlay über dem Spiel: eigenes, durchsichtiges Fenster über dem Hauptbildschirm. Kein Eingriff ins Spiel
 * (kein DirectX-Hook, kein Einschleusen), nur Anzeige. Funktioniert, wenn Star Citizen als "Randloses Fenster" läuft.
 * - durchklickbar und ohne Fokus: Maus und Tastatur bleiben beim Spiel
 * - von Bildschirmaufnahmen ausgenommen (setContentProtection): die eigene OCR liest es nicht mit
 * - lädt /modules/mining/overlay.html vom lokalen Server, ein Client wie das Handy
 *
 * Selbstheilung (vorher half nur Aus/An im Tray), jede mit Grund im Log (WARN "Overlay: ..."):
 * - Darstellungsprozess abgestürzt/hängt, Grafikprozess abgestürzt, Hauptbildschirm gewechselt, Fenster von außen
 *   geschlossen: Fenster neu aufbauen
 * - Seite nicht geladen: mit wachsendem Abstand neu laden (2 ... 30 s), HTTP-Fehler (Seite fehlt auf dem Server,
 *   z. B. Mining-Modul aus) alle 60 s; der Wachhund greift dabei nicht ein
 * - Vordergrund verloren, unsichtbar, Größe passt nicht mehr zum Bildschirm: wieder setzen
 * - Wachhund (overlayWatchdog.ts): Herzschlag der Seite fehlt, steht, keine Verbindung zum Server: neu laden, dann
 *   neu aufbauen, mit Grenze gegen Schleifen
 * Fehler der Seite (window.onerror, unbehandelte Promises, Konsole "error") landen ebenfalls im Log.
 */
export class OverlayWindow {
  private win: BrowserWindow | null = null;
  private url: string | null = null;
  private token = '';
  private keepAlive: NodeJS.Timeout | null = null;
  private lastRebuild = 0;
  private rebuildTimer: NodeJS.Timeout | null = null;
  private serverUp = false;
  private loadedAt = 0;
  private probing = false;
  /** Overlay soll an sein (show bis hide). Schließt etwas anderes das Fenster, wird es neu geöffnet. */
  private wanted = false;
  private readonly retry = new LoadRetry();
  private retryTimer: NodeJS.Timeout | null = null;
  /** Jetzige Ladung gescheitert (did-fail-load); Electron meldet danach trotzdem did-finish-load für die Fehlerseite. */
  private loadFailed = false;
  /** HTTP-Fehler der jetzigen Ladung (did-navigate), z. B. 404 wenn das Mining-Modul aus ist. */
  private httpError: string | null = null;
  private shownDisplay: { id: number; scaleFactor: number } | null = null;
  private displayHooked = false;
  /** Größe wurde angepasst; passt sie bei der nächsten Prüfung immer noch nicht, wird neu aufgebaut. */
  private fitTried = false;
  private displayTimer: NodeJS.Timeout | null = null;
  private readonly watchdog = new OverlayWatchdog();
  private readonly pageLog = new LogLimiter(60_000, 10);
  private readonly fitLog = new LogLimiter(10 * 60_000, 5);

  constructor(private readonly log: LogFile) {}

  setServer(port: number, token: string) {
    const q = token ? `?token=${encodeURIComponent(token)}` : '';
    this.token = token;
    this.url = `http://127.0.0.1:${port}/modules/mining/overlay.html${q}`;
    // Neue Adresse (Server neu gestartet): Fehlschläge davor zählen nicht mehr
    this.retry.succeeded();
    if (this.win) this.load(this.win);
  }

  /** Läuft der Server? Ohne Server ist eine fehlende Verbindung der Seite kein Fehler des Overlays. */
  setServerRunning(up: boolean) {
    this.serverUp = up;
  }

  get visible() {
    return Boolean(this.win);
  }

  show() {
    this.wanted = true;
    if (this.win) return;
    this.open();
  }

  private open() {
    if (this.rebuildTimer) clearTimeout(this.rebuildTimer);
    this.rebuildTimer = null;
    this.hookDisplays();
    const display = screen.getPrimaryDisplay();
    const { bounds } = display;
    this.shownDisplay = { id: display.id, scaleFactor: display.scaleFactor };
    this.fitTried = false;
    const win = new BrowserWindow({
      ...bounds,
      transparent: true,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      show: false,
      backgroundColor: '#00000000',
      // backgroundThrottling aus: Hält Windows das Fenster für verdeckt (z. B. das Spiel schiebt sich kurz davor),
      // würde Chromium sonst aufhören zu zeichnen und Zeitgeber drosseln. Das Overlay zeichnet wenig, kostet nichts.
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, devTools: false, backgroundThrottling: false },
    });
    this.win = win;
    const alive = () => this.win === win && !win.isDestroyed();
    // Über dem Spiel (auch über Vollbild-Fenstern), Maus geht durch
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setIgnoreMouseEvents(true);
    win.setContentProtection(true);
    win.setVisibleOnAllWorkspaces(true);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.once('ready-to-show', () => {
      if (alive()) win.showInactive();
    });
    win.on('closed', () => {
      // hide() und rebuild() setzen this.win vorher selbst zurück; hier also nur, wenn etwas anderes es geschlossen hat
      // (unter Windows z. B. WM_CLOSE von außen oder "Task beenden"). Tray und Einstellungen sagen weiter "an".
      if (this.win !== win) return;
      this.win = null;
      this.stopTimers();
      if (!this.wanted) return;
      this.log.line('WARN', 'Overlay: Fenster wurde von außen geschlossen');
      this.rebuild('Fenster wurde von außen geschlossen', false, CLOSED_REOPEN_MS);
    });
    // 1. Darstellungsprozess abgestürzt oder hängt (z. B. Grafiktreiber-Reset): Fenster neu aufbauen
    win.webContents.on('render-process-gone', (_e, d) => {
      if (alive()) this.rebuild(`Darstellung beendet (${d.reason}, Code ${d.exitCode})`);
    });
    win.on('unresponsive', () => {
      if (alive()) this.rebuild('Fenster reagiert nicht');
    });
    // 2. Seite nicht geladen (Server kurz weg): erneut laden, mit wachsendem Abstand (2, 4, 8 ... höchstens 30 s).
    // Electron 45 meldet für eine gescheiterte Ladung did-fail-load UND danach did-finish-load (für seine Fehlerseite
    // chrome-error://): erfolgreich ist eine Ladung nur ohne did-fail-load und ohne HTTP-Fehler.
    win.webContents.on('did-start-loading', () => {
      if (!alive()) return;
      this.loadedAt = Date.now();
      this.loadFailed = false;
      this.httpError = null;
    });
    win.webContents.on('did-navigate', (_e, _url, code, status) => {
      if (alive() && code >= 400) this.httpError = `HTTP ${code}${status ? ' ' + status : ''}`;
    });
    win.webContents.on('did-fail-load', (_e, code, desc, _url, isMainFrame) => {
      // -3 (ERR_ABORTED): eine neue Ladung hat diese ersetzt, kein Fehler
      if (!isMainFrame || code === -3 || !alive()) return;
      this.loadFailed = true;
      this.retryLater(win, `Laden fehlgeschlagen (${code} ${desc})`);
    });
    win.webContents.on('did-finish-load', () => {
      if (!alive() || this.loadFailed) return;
      if (this.httpError) {
        // Seite gibt es auf dem Server nicht (Mining-Modul aus oder nicht geladen): selten, seltener nachsehen
        this.retryLater(win, `Seite nicht verfügbar (${this.httpError}; Mining-Modul aus oder nicht geladen?)`, true);
        return;
      }
      if (this.retry.count > 0) this.log.line('INFO', `Overlay: Seite geladen (nach ${this.retry.count} Fehlschlägen)`);
      this.retry.succeeded();
    });
    // 3. Fehler der Seite ins Log: Beim nächsten Ausfall steht dort die Ursache (begrenzt, ohne Zugangsschlüssel)
    win.webContents.on('console-message', (details) => {
      const level = details.level;
      const message = String(details.message ?? '');
      if (level !== 'error' && !message.startsWith('[overlay]')) return;
      const text = this.pageLog.take(pageLogText(message, details.sourceId, details.lineNumber, this.token), Date.now());
      if (text) this.log.line('WARN', `Overlay-Seite: ${text}`);
    });
    // 4. Andere Fenster (das Spiel) können sich davor schieben: regelmäßig wieder nach vorn, ohne Fokus
    win.on('always-on-top-changed', (_e, onTop) => {
      if (!onTop && alive()) {
        this.log.line('WARN', 'Overlay: "immer im Vordergrund" verloren, wieder gesetzt');
        win.setAlwaysOnTop(true, 'screen-saver');
      }
    });
    this.keepAlive = setInterval(() => {
      if (!alive()) return;
      win.setAlwaysOnTop(true, 'screen-saver');
      if (!win.isVisible()) {
        this.log.line('WARN', 'Overlay: Fenster war unsichtbar, wieder gezeigt');
        win.showInactive();
      }
      // Einmal komplett neu zeichnen lassen: billig (fast leere Fläche), hilft, falls ein Bild "hängen" geblieben ist
      win.webContents.invalidate();
      this.fit(win, 'Prüfung');
      void this.watch(win);
    }, CHECK_MS);
    this.load(win);
    this.log.line('INFO', `Overlay an (${bounds.width}x${bounds.height}, Skalierung ${display.scaleFactor})`);
  }

  /**
   * Grafikprozess von Chromium abgestürzt (Treiber-Reset, Grafikkarten-Wechsel). Chromium startet ihn neu, ein
   * durchsichtiges Fenster bleibt danach aber gern leer oder schwarz, ohne dass seine Seite abstürzt: neu aufbauen.
   */
  gpuGone(reason: string) {
    if (!this.win) return;
    this.log.line('WARN', `Overlay: Grafikprozess beendet (${reason}), baue Fenster gleich neu auf`);
    const win = this.win;
    setTimeout(() => {
      if (this.win === win) this.rebuild(`Grafikprozess beendet (${reason})`);
    }, GPU_REBUILD_DELAY_MS);
  }

  hide() {
    this.wanted = false;
    this.close();
  }

  private stopTimers() {
    if (this.keepAlive) clearInterval(this.keepAlive);
    this.keepAlive = null;
    if (this.rebuildTimer) clearTimeout(this.rebuildTimer);
    this.rebuildTimer = null;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  /** Fenster schließen, ohne den Wunsch "Overlay an" zu ändern (für hide und rebuild). */
  private close() {
    this.stopTimers();
    const win = this.win;
    if (!win) return;
    this.win = null;
    win.destroy();
    this.log.line('INFO', 'Overlay aus');
  }

  private load(win: BrowserWindow) {
    if (!this.url || win.isDestroyed()) return;
    // Nur eine Ladung zur Zeit: ein wartender Versuch nach Ladefehler ist damit erledigt
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.loadedAt = Date.now();
    void win.loadURL(this.url).catch(() => {}); // Fehler meldet did-fail-load
  }

  /** Ladung gescheitert: später erneut laden (LoadRetry: Abstand und ob es ins Log kommt). */
  private retryLater(win: BrowserWindow, what: string, http = false) {
    const { delay, log } = this.retry.failed(Date.now(), what, http);
    if (log) this.log.line('WARN', `Overlay: ${log}`);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.win === win && !win.isDestroyed()) this.load(win);
    }, delay);
  }

  /**
   * Fenster verwerfen und neu bauen: höchstens einmal pro 10 s, und (außer der Wachhund hat es schon entschieden und
   * gezählt) mit der Schleifen-Grenze des Wachhunds. Läuft auch, wenn das Fenster schon weg ist (von außen geschlossen).
   */
  private rebuild(reason: string, counted = false, minWait = 0) {
    if (!this.wanted) return;
    const now = Date.now();
    const throttle = REBUILD_MIN_MS - (now - this.lastRebuild);
    const wait = Math.max(minWait, throttle);
    if (wait > 0) {
      // Nur ein Neuaufbau wartet; weitere Meldungen in der Zeit (z. B. Absturz und "reagiert nicht" zusammen) nicht
      if (this.rebuildTimer) return;
      if (throttle > minWait) this.log.line('ERROR', `Overlay: ${reason}, wiederholt; neuer Aufbau in ${Math.ceil(wait / 1000)} s`);
      this.later(reason, counted, wait);
      return;
    }
    if (!counted) {
      const gate = this.watchdog.allowHeal(now, reason);
      if (!gate.ok) {
        if (gate.log) this.log.line('ERROR', `Overlay: ${gate.log}`);
        if (!this.rebuildTimer) this.later(reason, counted, gate.retryAt - now);
        return;
      }
    }
    this.lastRebuild = now;
    this.log.line('WARN', `Overlay: ${reason}, baue Fenster neu auf`);
    this.close();
    this.open();
  }

  private later(reason: string, counted: boolean, wait: number) {
    this.rebuildTimer = setTimeout(() => {
      this.rebuildTimer = null;
      this.rebuild(reason, counted);
    }, wait);
  }

  /** Bildschirm-Änderungen (Auflösung, Skalierung, Monitor ab/an): Fenster wieder auf den Hauptbildschirm legen. */
  private hookDisplays() {
    if (this.displayHooked) return;
    this.displayHooked = true;
    const later = (what: string) => {
      // Windows meldet einen Wechsel oft in mehreren Schritten: kurz warten, dann einmal anpassen
      if (this.displayTimer) clearTimeout(this.displayTimer);
      this.displayTimer = setTimeout(() => {
        this.displayTimer = null;
        if (this.win && !this.win.isDestroyed()) this.fit(this.win, what);
      }, 1000);
    };
    screen.on('display-metrics-changed', (_e, _d, changed) => later(`Bildschirm geändert: ${changed.join(', ')}`));
    screen.on('display-added', () => later('Bildschirm angeschlossen'));
    screen.on('display-removed', () => later('Bildschirm entfernt'));
  }

  private fit(win: BrowserWindow, why: string) {
    if (this.win !== win || win.isDestroyed()) return;
    const d = screen.getPrimaryDisplay();
    const before = this.shownDisplay;
    if (before && (d.id !== before.id || d.scaleFactor !== before.scaleFactor)) {
      // Anderer Hauptbildschirm oder andere Skalierung: neu aufbauen (wie Tray Aus/An), Größe allein reicht da nicht
      this.shownDisplay = { id: d.id, scaleFactor: d.scaleFactor };
      this.rebuild(`Hauptbildschirm geändert (${why}; Skalierung ${before.scaleFactor} -> ${d.scaleFactor})`);
      return;
    }
    const cur = win.getBounds();
    if (!boundsDiffer(cur, d.bounds)) {
      this.fitTried = false;
      return;
    }
    if (this.fitTried) {
      // Schon einmal angepasst, hat nicht gehalten (manche Systeme lassen ein nicht größenveränderbares Fenster nicht
      // wachsen): neues Fenster, das von Anfang an passt
      this.fitTried = false;
      this.rebuild(`Größe ließ sich nicht anpassen (${fmtBounds(cur)} statt ${fmtBounds(d.bounds)})`);
      return;
    }
    const text = this.fitLog.take(`Größe passte nicht zum Hauptbildschirm (${why}): ${fmtBounds(cur)} statt ${fmtBounds(d.bounds)}, angepasst`, Date.now());
    if (text) this.log.line('WARN', `Overlay: ${text}`);
    this.fitTried = true;
    win.setBounds(d.bounds);
  }

  /** Herzschlag der Seite lesen und dem Wachhund geben; der entscheidet über Neuladen oder Neuaufbau. */
  private async watch(win: BrowserWindow) {
    if (this.probing) return;
    this.probing = true;
    let probe: OverlayProbe;
    try {
      probe = await this.probe(win);
    } finally {
      this.probing = false;
    }
    if (this.win !== win || win.isDestroyed()) return;
    const decision = this.watchdog.check(probe, { now: Date.now(), serverUp: this.serverUp, loadedAt: this.loadedAt });
    if (decision.action === 'none') {
      if (decision.log) this.log.line('ERROR', `Overlay: ${decision.log}`);
    } else if (decision.action === 'reload') {
      this.log.line('WARN', `Overlay: ${decision.reason}, lade Seite neu`);
      this.load(win);
    } else {
      this.rebuild(decision.reason, true);
    }
  }

  private async probe(win: BrowserWindow): Promise<OverlayProbe> {
    const wc = win.webContents;
    if (wc.isLoading()) return { kind: 'loading' };
    // Gescheitert oder HTTP-Fehler: retryLater lädt neu, der Wachhund soll nicht zusätzlich heilen
    if (this.loadFailed || this.httpError) return { kind: 'failed' };
    let timer: NodeJS.Timeout | undefined;
    try {
      const result: unknown = await Promise.race([
        wc.executeJavaScript(PROBE_JS),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), PROBE_TIMEOUT_MS);
        }),
      ]);
      if (!result || typeof result !== 'object') return { kind: 'missing' };
      const r = result as Record<string, unknown>;
      const beat: OverlayBeat = {
        tickAge: Number(r.tickAge),
        wsOpen: r.wsOpen === true,
        wsAge: Number(r.wsAge),
        hidden: r.hidden === true,
        authFailed: r.authFailed === true,
      };
      return { kind: 'beat', beat };
    } catch (err) {
      return (err as Error).message === 'timeout' ? { kind: 'timeout' } : { kind: 'missing' };
    } finally {
      clearTimeout(timer);
    }
  }
}
