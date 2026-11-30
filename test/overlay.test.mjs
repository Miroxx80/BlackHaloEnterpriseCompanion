// Regeln des Overlay-Wachhunds (ohne Electron): wann neu laden, wann neu aufbauen, keine Schleifen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boundsDiffer, LoadRetry, LogLimiter, OverlayWatchdog, overlayProblem, pageLogText, redactToken, WATCHDOG_DEFAULTS } from '../dist/desktop/overlayWatchdog.js';

const ok = { tickAge: 300, wsOpen: true, wsAge: 60_000, hidden: false, authFailed: false };
const beat = (b = {}) => ({ kind: 'beat', beat: { ...ok, ...b } });
const ctx = (now, extra = {}) => ({ now, serverUp: true, loadedAt: 0, ...extra });

/** Alle 5 s prüfen (wie overlay.ts) von t0 bis t1, Entscheidungen mit Zeit sammeln. */
function run(dog, probeAt, t0, t1, extra = {}) {
  const out = [];
  for (let t = t0; t <= t1; t += 5000) {
    const d = dog.check(probeAt(t), ctx(t, extra));
    if (d.action !== 'none' || d.log) out.push({ t, ...d });
  }
  return out;
}

test('Befunde: gesunde Seite, steht, verdeckt, Schlüssel, keine Verbindung (nur mit laufendem Server)', () => {
  assert.equal(overlayProblem(beat(), ctx(100_000)), null);
  assert.match(overlayProblem(beat({ tickAge: 12_000 }), ctx(100_000)), /Seite steht \(letzter Takt vor 12 s\)/);
  assert.match(overlayProblem(beat({ tickAge: NaN }), ctx(100_000)), /Seite steht/);
  assert.match(overlayProblem(beat({ hidden: true }), ctx(100_000)), /verdeckt/);
  assert.match(overlayProblem(beat({ authFailed: true }), ctx(100_000)), /Zugangsschlüssel/);
  assert.match(overlayProblem(beat({ wsOpen: false, wsAge: 25_000 }), ctx(100_000)), /keine Verbindung zum Server seit 25 s/);
  // Server neu gestartet oder gestoppt: fehlende Verbindung ist erwartet
  assert.equal(overlayProblem(beat({ wsOpen: false, wsAge: 25_000 }), ctx(100_000, { serverUp: false })), null);
  // kurz getrennt (Server-Neustart): noch kein Befund
  assert.equal(overlayProblem(beat({ wsOpen: false, wsAge: 5_000 }), ctx(100_000)), null);
  assert.equal(overlayProblem({ kind: 'timeout' }, ctx(100_000)), 'Seite antwortet nicht');
  // Laden und fehlender Herzschlag erst nach einer Weile
  assert.equal(overlayProblem({ kind: 'loading' }, ctx(10_000, { loadedAt: 0 })), null);
  assert.match(overlayProblem({ kind: 'loading' }, ctx(40_000, { loadedAt: 0 })), /lädt seit 40 s/);
  assert.equal(overlayProblem({ kind: 'missing' }, ctx(5_000, { loadedAt: 0 })), null);
  assert.match(overlayProblem({ kind: 'missing' }, ctx(20_000, { loadedAt: 0 })), /kein Herzschlag/);
});

test('Kein Befund bei gescheiterter Ladung oder ohne Server (das erneute Laden kümmert sich darum)', () => {
  // Fehlerseite nach did-fail-load bzw. HTTP 404: egal wie lange, kein Befund
  assert.equal(overlayProblem({ kind: 'failed' }, ctx(600_000)), null);
  // Server gestoppt oder abgestürzt: Seite lädt nicht bzw. hat keinen Herzschlag, das ist erwartet
  assert.equal(overlayProblem({ kind: 'missing' }, ctx(600_000, { serverUp: false })), null);
  assert.equal(overlayProblem({ kind: 'loading' }, ctx(600_000, { serverUp: false })), null);
  // Hängt die Seite selbst, hilft Neuladen auch ohne Server
  assert.equal(overlayProblem({ kind: 'timeout' }, ctx(600_000, { serverUp: false })), 'Seite antwortet nicht');
  // Eine Stunde Serverausfall (Ladefehler, dazwischen Fehlerseite ohne Herzschlag): nie eingreifen
  const dog = new OverlayWatchdog();
  const probe = (t) => (t % 20_000 === 0 ? { kind: 'loading' } : t % 15_000 === 0 ? { kind: 'missing' } : { kind: 'failed' });
  assert.deepEqual(run(dog, probe, 0, 3_600_000, { serverUp: false }), []);
  // Seite fehlt auf dem Server (404, Mining-Modul aus), Server läuft: auch nicht
  assert.deepEqual(run(new OverlayWatchdog(), () => ({ kind: 'failed' }), 0, 3_600_000), []);
});

test('Gesunde Seite: nie eingreifen', () => {
  assert.deepEqual(run(new OverlayWatchdog(), () => beat(), 0, 3_600_000), []);
});

test('Einzelner Aussetzer heilt nichts, anhaltender Befund: erst neu laden, dann neu aufbauen', () => {
  const dog = new OverlayWatchdog();
  // 5 s keine Antwort, dann wieder gut
  assert.deepEqual(run(dog, (t) => (t === 10_000 ? { kind: 'timeout' } : beat()), 0, 60_000), []);
  // Ab 100 s hängt die Seite dauerhaft
  const out = run(new OverlayWatchdog(), (t) => (t >= 100_000 ? { kind: 'timeout' } : beat()), 0, 200_000);
  assert.deepEqual(
    out.map((d) => [d.t, d.action]),
    [
      [110_000, 'reload'], // nach graceMs
      [140_000, 'rebuild'], // nach settleMs Ruhe + graceMs
      [170_000, 'rebuild'],
      [200_000, 'rebuild'],
    ],
  );
  assert.equal(out[0].reason, 'Seite antwortet nicht');
});

test('Nach erfolgreicher Heilung und healthyResetMs Ruhe: wieder zuerst nur neu laden', () => {
  const dog = new OverlayWatchdog();
  const bad = (t) => (t >= 100_000 && t < 115_000) || (t >= 300_000 && t < 315_000);
  const out = run(dog, (t) => (bad(t) ? beat({ tickAge: 20_000 }) : beat()), 0, 400_000);
  assert.deepEqual(out.map((d) => d.action), ['reload', 'reload']);
});

test('Keine Schleife: höchstens maxHeals in healWindowMs, dann Pause mit einer Meldung', () => {
  const dog = new OverlayWatchdog();
  const out = run(dog, () => ({ kind: 'timeout' }), 0, 30 * 60_000);
  const heals = out.filter((d) => d.action !== 'none');
  const logs = out.filter((d) => d.log);
  // 10 min Fenster: 5 Heilungen, dann 5 min Pause, dann je Pause ein Versuch
  const inFirstWindow = heals.filter((d) => d.t < 10 * 60_000);
  assert.equal(inFirstWindow.length, WATCHDOG_DEFAULTS.maxHeals + 1, JSON.stringify(heals.map((d) => d.t)));
  assert.equal(logs.length, 1);
  assert.match(logs[0].log, /5 Heilungen in 600 s ohne Erfolg \(zuletzt: Seite antwortet nicht\); weitere Versuche nur noch alle 300 s/);
  // Abstand zweier Heilungen nach der ersten Pause mindestens backoffMs
  const late = heals.filter((d) => d.t > logs[0].t);
  for (let i = 1; i < late.length; i++) assert.ok(late[i].t - late[i - 1].t >= WATCHDOG_DEFAULTS.backoffMs);
  // Insgesamt in 30 min deutlich weniger als ohne Grenze (alle 30 s = 60)
  assert.ok(heals.length <= 12, `Heilungen: ${heals.length}`);
});

test('Heilung von außen (Absturz, Grafikprozess) zählt mit und lässt der neuen Seite Ruhe', () => {
  const dog = new OverlayWatchdog();
  dog.noteHeal(100_000);
  // direkt danach lädt die neue Seite noch und hat keine Verbindung: kein Eingriff in der Ruhezeit
  assert.deepEqual(run(dog, (t) => (t < 115_000 ? beat({ wsOpen: false, wsAge: 30_000 }) : beat()), 100_000, 200_000), []);
});

test('Heilung von außen (z. B. Fenster immer wieder geschlossen): gleiche Schleifen-Grenze', () => {
  const dog = new OverlayWatchdog();
  const got = [];
  // alle 11 s ein Neuaufbau gewünscht (Neuaufbau höchstens alle 10 s)
  for (let t = 0; t <= 30 * 60_000; t += 11_000) {
    const g = dog.allowHeal(t, 'Fenster wurde von außen geschlossen');
    if (g.ok || g.log) got.push({ t, ...g });
  }
  const ok = got.filter((g) => g.ok);
  assert.equal(ok.slice(0, 5).map((g) => g.t).join(','), '0,11000,22000,33000,44000');
  const logs = got.filter((g) => g.log);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].t, 55_000);
  assert.equal(logs[0].retryAt, 55_000 + WATCHDOG_DEFAULTS.backoffMs);
  assert.match(logs[0].log, /5 Heilungen in 600 s ohne Erfolg \(zuletzt: Fenster wurde von außen geschlossen\)/);
  // danach höchstens einer je 5 min
  const late = ok.slice(5);
  assert.ok(late.length >= 5 && late.length <= 6, late.map((g) => g.t).join(','));
  for (let i = 1; i < late.length; i++) assert.ok(late[i].t - late[i - 1].t >= WATCHDOG_DEFAULTS.backoffMs);
  // Gesunde Zeit vor der Serie hebt die Pause nicht auf (gemessen: neues Fenster nach der Pause war sofort "60 s
  // gesund", die nächste Heilung lief ohne Pause und schrieb die ERROR-Zeile erneut)
  const dog3 = new OverlayWatchdog();
  dog3.check(beat(), ctx(0));
  for (let i = 0; i < 6; i++) dog3.allowHeal(i * 11_000, 'x');
  assert.equal(dog3.allowHeal(355_000, 'x').ok, true);
  assert.deepEqual(dog3.check(beat(), ctx(360_000)), { action: 'none' });
  assert.deepEqual(dog3.allowHeal(366_000, 'x'), { ok: false, retryAt: 655_000 });
  // Gesperrt heißt auch: Wachhund heilt in der Pause nicht
  const dog2 = new OverlayWatchdog();
  for (let i = 0; i < 6; i++) dog2.allowHeal(i * 11_000, 'x');
  assert.deepEqual(run(dog2, () => ({ kind: 'timeout' }), 70_000, 55_000 + WATCHDOG_DEFAULTS.backoffMs - 5000), []);
});

test('Erneutes Laden nach Ladefehler: Abstand wächst 2, 4, 8, 16, 30 s, Log wird nicht geflutet', () => {
  const r = new LoadRetry();
  const what = 'Laden fehlgeschlagen (-102 ERR_CONNECTION_REFUSED)';
  let t = 0;
  const steps = [];
  // eine Stunde Server weg
  while (t < 3_600_000) {
    const d = r.failed(t, what);
    steps.push({ t, ...d });
    t += d.delay;
  }
  assert.deepEqual(steps.slice(0, 7).map((s) => s.delay), [2000, 4000, 8000, 16_000, 30_000, 30_000, 30_000]);
  assert.equal(steps[0].log, 'Laden fehlgeschlagen (-102 ERR_CONNECTION_REFUSED), neuer Versuch in 2 s');
  assert.equal(steps[1].log, 'Laden fehlgeschlagen (-102 ERR_CONNECTION_REFUSED), neuer Versuch in 4 s, 2. Fehlschlag in Folge');
  assert.match(steps[4].log, /neuer Versuch in 30 s, 5\. Fehlschlag in Folge; weitere nur noch alle 300 s im Log$/);
  const logged = steps.filter((s) => s.log);
  // 5 am Anfang, dann einer je 5 min: rund 16 Zeilen pro Stunde statt 1800 (alle 2 s)
  assert.ok(steps.length >= 115 && steps.length <= 125, `Versuche: ${steps.length}`);
  assert.ok(logged.length >= 15 && logged.length <= 17, `Logzeilen: ${logged.length}`);
  for (let i = 6; i < logged.length; i++) assert.ok(logged[i].t - logged[i - 1].t >= 300_000);
  // erfolgreiche Ladung: nächste Serie fängt wieder bei 2 s an und steht wieder im Log
  r.succeeded();
  assert.equal(r.count, 0);
  assert.deepEqual(r.failed(t, what), { delay: 2000, log: `${what}, neuer Versuch in 2 s` });
  assert.match(logged[6].log, /, \d+\. Fehlschlag in Folge; weitere nur noch alle 300 s im Log$/);
  // HTTP-Fehler (Seite fehlt, Mining-Modul aus): fest 60 s, Wechsel der Ursache steht sofort im Log
  const h = r.failed(t + 2000, 'Seite nicht verfügbar (HTTP 404 Not Found)', true);
  assert.equal(h.delay, 60_000);
  assert.match(h.log, /^Seite nicht verfügbar \(HTTP 404 Not Found\), neuer Versuch in 60 s, 2\. Fehlschlag in Folge; weitere nur noch alle 300 s im Log$/);
  // bleibt die Seite weg: eine Stunde lang nur eine Zeile je 5 min
  let n = 0;
  for (let k = 1; k <= 60; k++) if (r.failed(t + 2000 + k * 60_000, 'Seite nicht verfügbar (HTTP 404 Not Found)', true).log) n++;
  assert.equal(n, 12);
});

test('Schlüssel abgelehnt (Server mit neuem Schlüssel): neu laden holt die neue Adresse', () => {
  const out = run(new OverlayWatchdog(), (t) => beat({ authFailed: t >= 50_000 }), 0, 70_000);
  assert.deepEqual(out.map((d) => [d.t, d.action, d.reason]), [[60_000, 'reload', 'Zugangsschlüssel abgelehnt']]);
});

test('Log-Begrenzung: gleiche Meldung einmal je Minute mit Zählung, höchstens 10 verschiedene', () => {
  const lim = new LogLimiter(60_000, 10);
  assert.equal(lim.take('A', 0), 'A');
  for (let t = 1; t < 50; t++) assert.equal(lim.take('A', t * 500), null);
  assert.equal(lim.take('A', 61_000), 'A (seit letzter Meldung 49x wiederholt)');
  const lim2 = new LogLimiter(60_000, 10);
  const shown = Array.from({ length: 30 }, (_, i) => lim2.take(`M${i}`, 1000 + i)).filter(Boolean);
  assert.equal(shown.length, 10);
  assert.match(lim2.take('neu', 70_000), /20 andere unterdrückt/);
  assert.ok(new LogLimiter().take('x'.repeat(2000), 0).length <= 500);
});

test('Zugangsschlüssel nie im Log', () => {
  assert.equal(
    redactToken("WebSocket connection to 'ws://127.0.0.1:4317/ws?token=abc_DEF-123' failed (overlay.html?token=abc_DEF-123:97)"),
    "WebSocket connection to 'ws://127.0.0.1:4317/ws?token=***' failed (overlay.html?token=***:97)",
  );
  // Von Hand gesetzter Schlüssel mit Sonderzeichen: der bekannte Wert wird roh und URL-kodiert ersetzt
  const odd = "a(b)c:d'e";
  const text = `ws?token=${encodeURIComponent(odd)} und Stack ${odd} (overlay.html?token=${encodeURIComponent(odd)}:5)`;
  const red = redactToken(text, odd);
  assert.ok(!red.includes('b)c') && !red.includes(encodeURIComponent(odd)), red);
  assert.equal(red, 'ws?token=*** und Stack *** (overlay.html?token=***:5)');
});

test('Seitenmeldung als eine Logzeile, kurz und ohne Schlüssel', () => {
  // gemessen in Electron 45 (test:desktop): Stack der eigenen Meldung mit voller Adresse samt Schlüssel
  const msg = "[overlay] Fehler: TypeError: Cannot assign to read only property 'tick' of object '#<Object>'\n    at http://127.0.0.1:38989/modules/mining/overlay.html?token=geheim:159:13";
  assert.equal(
    pageLogText(msg, 'http://127.0.0.1:38989/modules/mining/overlay.html?token=geheim', 39, 'geheim'),
    "[overlay] Fehler: TypeError: Cannot assign to read only property 'tick' of object '#<Object>' | at overlay.html?token=***:159:13",
  );
  assert.equal(
    pageLogText("Uncaught TypeError: x is not a function", 'http://127.0.0.1:4317/modules/mining/overlay.html?token=geheim', 12, 'geheim'),
    'Uncaught TypeError: x is not a function (overlay.html?token=***:12)',
  );
});

test('Fenstergröße: Rundung bei Skalierung zählt nicht, echte Abweichung schon', () => {
  const screen = { x: 0, y: 0, width: 1920, height: 1080 };
  assert.equal(boundsDiffer({ x: 0, y: 0, width: 1921, height: 1079 }, screen), false);
  assert.equal(boundsDiffer({ x: 0, y: 0, width: 1536, height: 864 }, screen), true);
  assert.equal(boundsDiffer({ x: -1920, y: 0, width: 1920, height: 1080 }, screen), true);
});
