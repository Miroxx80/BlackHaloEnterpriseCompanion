// Schnelle Bereichsaufnahme fürs Live-Lesen (ohne Electron, ohne echten Bildschirm) und Takt des Live-Lesens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frameHash } from '../dist/core/frameHash.js';
import { isBlack, mapRegion, meanDiff, referenceFrame, toRgb, validRegion } from '../dist/desktop/regionMath.js';
import { RegionCapture, STALE_MAX_MS } from '../dist/desktop/regionCapture.js';
import { DEFAULT_LIVE_PACING, ERROR_MAX_PAUSE_MS, FrameRate, liveInterval, livePause, MIN_INTERVAL_MS, SCREENSHOT_MIN_PAUSE_MS } from '../dist/modules/mining/livePacing.js';

const BAND = { x: 636, y: 230, width: 648, height: 352 };

/** Bildschirm w x h als BGRA mit Muster: Pixel (x,y) = R x%256, G y%256, B (x+y)%256. */
function pattern(w, h, fn = (x, y) => [x % 256, y % 256, (x + y) % 256]) {
  const data = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = fn(x, y);
      const i = (y * w + x) * 4;
      data[i] = b;
      data[i + 1] = g;
      data[i + 2] = r;
      data[i + 3] = 255;
    }
  }
  return { data, width: w, height: h, stride: w * 4 };
}

/** Attrappe einer schnellen Aufnahme auf einem Bildschirm (BGRA-Bild). */
function fakeScreen(img, name = 'GDI') {
  const calls = { grab: 0, close: 0 };
  return {
    calls,
    screen: {
      name,
      size: () => ({ width: img.width, height: img.height }),
      grab(x, y, w, h) {
        calls.grab++;
        const data = Buffer.alloc(w * h * 4);
        for (let r = 0; r < h; r++) img.data.copy(data, r * w * 4, ((y + r) * img.width + x) * 4, ((y + r) * img.width + x + w) * 4);
        return { data, stride: w * 4 };
      },
      close: () => calls.close++,
    },
  };
}

test('Bereich: 1920x1080 ist eine reine Kopie (pixelgleich), andere Auflösungen gleiche Geometrie wie der Screenshot', () => {
  assert.ok(validRegion(BAND));
  assert.ok(!validRegion({ ...BAND, x: 1300 }), 'ragt rechts hinaus');
  assert.ok(!validRegion({ ...BAND, width: 0 }));
  assert.ok(!validRegion({ ...BAND, x: 0.5 }));

  const same = mapRegion(BAND, 1920, 1080);
  assert.deepEqual(same, { grab: BAND, x: 0, y: 0, width: 648, height: 352, outWidth: 648, outHeight: 352 });
  // 4K: genau doppelt
  assert.deepEqual(mapRegion(BAND, 3840, 2160).grab, { x: 1272, y: 460, width: 1296, height: 704 });
  // 1440p: y = 230 * 4/3 = 306,67 -> ganzzahliger Lesebereich drumherum, gebrochene Lage darin
  const qhd = mapRegion(BAND, 2560, 1440);
  assert.deepEqual(qhd.grab, { x: 848, y: 306, width: 864, height: 470 });
  assert.ok(Math.abs(qhd.y - 2 / 3) < 1e-9 && Math.abs(qhd.height - 352 * 4 / 3) < 1e-9);
  // 16:10 (1920x1200): alter Weg streckt das 1728x1080-Vorschaubild auf 1920x1080, also Breite und Höhe getrennt
  const wide = mapRegion({ x: 1900, y: 1060, width: 20, height: 20 }, 1920, 1200);
  assert.ok(wide.grab.x + wide.grab.width <= 1920 && wide.grab.y + wide.grab.height <= 1200, 'bleibt auf dem Bildschirm');
  const tall = mapRegion(BAND, 1920, 1200);
  assert.ok(Math.abs(tall.width - 648) < 1e-9 && Math.abs(tall.height - 352 * 1200 / 1080) < 1e-9);
  // Ultrawide: alter Weg schneidet ohne Strecken aus dem 1920 breiten Vorschaubild aus -> gleichmäßig skaliert
  const uw = mapRegion(BAND, 3440, 1440);
  const s = 3440 / 1920;
  assert.ok(Math.abs(uw.width - 648 * s) < 1e-9, 'Breite wie im Vorschaubild');
  assert.ok(Math.abs(uw.height - 352 * (1440 / 804)) < 1e-9, 'Höhe ebenso (Vorschaubild 804 hoch)');
  // Band liegt also bei y ~412..1042 echten Pixeln (nicht 307..776 wie bei getrenntem Strecken)
  assert.deepEqual([uw.grab.y, uw.grab.y + uw.grab.height], [411, 1043]);
  assert.equal(mapRegion(BAND, 2560, 1080).grab.y, 306, '2560x1080: Vorschaubild 1920x810, y = 230 * 1080/810');
  // 32:9 (5120x1440): Vorschaubild nur 540 hoch, das Band wird unten abgeschnitten wie beim alten crop (310 Zeilen)
  const sw = mapRegion(BAND, 5120, 1440);
  assert.deepEqual([sw.outWidth, sw.outHeight], [648, 310]);
  assert.ok(sw.grab.y + sw.grab.height <= 1440);
  assert.equal(mapRegion({ x: 0, y: 600, width: 10, height: 10 }, 5120, 1440), null, 'ganz außerhalb des Vorschaubilds');

  // Kopie: genau die Pixel des Bildschirms als RGB
  const screen = pattern(1920, 1080);
  const grabbed = fakeScreen(screen).screen.grab(same.grab.x, same.grab.y, same.grab.width, same.grab.height);
  const rgb = toRgb({ ...grabbed, width: 648, height: 352 }, same, 648, 352);
  assert.equal(rgb.length, 648 * 352 * 3);
  for (const [x, y] of [[0, 0], [100, 50], [647, 351]]) {
    const i = (y * 648 + x) * 3;
    const sx = 636 + x;
    const sy = 230 + y;
    assert.deepEqual([...rgb.subarray(i, i + 3)], [sx % 256, sy % 256, (sx + sy) % 256]);
  }
});

test('Bereich: Bezugsbild wie Chromiums Vorschaubild (gemessen unter Xvfb, Electron 45)', () => {
  // Bildschirm -> Vorschaubild (desktopCapturer, thumbnailSize 1920x1080) -> was captureScreen daraus macht
  for (const [w, h, tw, th] of [
    [1920, 1080, 1920, 1080],
    [2560, 1440, 1920, 1080],
    [3840, 2160, 1920, 1080],
    [1280, 720, 1920, 1080],
    [1366, 768, 1920, 1079],
    [3440, 1440, 1920, 804],
    [2560, 1080, 1920, 810],
    [3840, 1600, 1920, 800],
    [5120, 1440, 1920, 540],
    [3840, 1080, 1920, 540],
    [1360, 768, 1913, 1080],
    [1920, 1200, 1728, 1080],
    [1680, 1050, 1728, 1080],
    [1280, 1024, 1350, 1080],
  ]) {
    const ref = referenceFrame(w, h);
    if (tw === 1920) {
      // kein Strecken: Bezugsbild = Vorschaubild
      assert.deepEqual([ref.width, ref.height], [1920, th], `${w}x${h}`);
      assert.ok(Math.abs(ref.sx - w / 1920) < 1e-12 && Math.abs(ref.sy - h / th) < 1e-12, `${w}x${h}`);
    } else {
      // gestreckt auf 1920x1080
      assert.deepEqual([ref.width, ref.height, ref.sx, ref.sy], [1920, 1080, w / 1920, h / 1080], `${w}x${h}`);
    }
  }
});

test('Bereich: Verkleinern mittelt die Fläche (4K -> 2x2-Mittel, 1440p anteilig), Farben bleiben', () => {
  // 4K-Bildschirm, auf dem jedes 1080p-Pixel als 2x2-Block mit leicht verschiedenen Werten liegt
  const k4 = pattern(3840, 2160, (x, y) => [100 + (x % 2) * 10 + (y % 2) * 4, 50, 200]);
  const rect = mapRegion(BAND, 3840, 2160);
  const g = fakeScreen(k4).screen.grab(rect.grab.x, rect.grab.y, rect.grab.width, rect.grab.height);
  const rgb = toRgb({ ...g, width: rect.grab.width, height: rect.grab.height }, rect, 648, 352);
  assert.equal(rgb.length, 648 * 352 * 3);
  for (let i = 0; i < rgb.length; i += 3) assert.deepEqual([rgb[i], rgb[i + 1], rgb[i + 2]], [107, 50, 200]);

  // 1440p: senkrechte Kante bei x = 1280 echte Pixel (= 960 in 1080p). Links rot, rechts blau.
  const qhd = pattern(2560, 1440, (x) => (x < 1280 ? [255, 0, 0] : [0, 0, 255]));
  const r2 = mapRegion(BAND, 2560, 1440);
  const g2 = fakeScreen(qhd).screen.grab(r2.grab.x, r2.grab.y, r2.grab.width, r2.grab.height);
  const out = toRgb({ ...g2, width: r2.grab.width, height: r2.grab.height }, r2, 648, 352);
  const px = (x, y) => [...out.subarray((y * 648 + x) * 3, (y * 648 + x) * 3 + 3)];
  assert.deepEqual(px(960 - 636 - 1, 100), [255, 0, 0]);
  assert.deepEqual(px(960 - 636, 100), [0, 0, 255], 'Kante an derselben Stelle wie im 1080p-Bild');
  assert.deepEqual(px(0, 0), [255, 0, 0]);
  assert.deepEqual(px(647, 351), [0, 0, 255]);
});

test('Schwarz erkennen', () => {
  assert.ok(isBlack(Buffer.alloc(300)));
  assert.ok(isBlack(Buffer.alloc(300, 3)), 'Rauschen nahe 0 ist schwarz');
  const b = Buffer.alloc(300);
  b[150] = 40;
  assert.ok(!isBlack(b), 'ein HUD-Pixel reicht');
});

/** Uhr und Zeitgeber zum Weiterdrehen in Tests. */
function fakeClock() {
  let now = 0;
  let timers = [];
  return {
    now: () => now,
    timers: {
      set(fn, ms) {
        const t = { fn, at: now + ms };
        timers.push(t);
        return t;
      },
      clear(t) {
        timers = timers.filter((x) => x !== t);
      },
    },
    advance(ms) {
      now += ms;
      for (const t of timers.filter((x) => x.at <= now)) {
        timers = timers.filter((x) => x !== t);
        t.fn();
      }
    },
  };
}

test('Schnelle Aufnahme: erst beim ersten Bild öffnen, nach 30 s ohne Anfrage schließen, danach wieder öffnen', async () => {
  const clock = fakeClock();
  const fake = fakeScreen(pattern(1920, 1080));
  let opened = 0;
  const logs = [];
  const cap = new RegionCapture({
    open: async () => {
      opened++;
      return fake.screen;
    },
    fallback: async () => assert.fail('kein Rückfall erwartet'),
    log: (level, msg) => logs.push([level, msg]),
    now: clock.now,
    timers: clock.timers,
    idleMs: 30_000,
    staleMs: Infinity,
  });
  assert.equal(opened, 0, 'nichts geöffnet, solange keiner fragt');
  const a = await cap.capture(BAND);
  assert.equal(a.method, 'GDI');
  assert.deepEqual([a.width, a.height, a.channels, a.data.length], [648, 352, 3, 648 * 352 * 3]);
  assert.equal(opened, 1);
  assert.ok(cap.open);
  clock.advance(20_000);
  await cap.capture(BAND);
  clock.advance(20_000);
  assert.ok(cap.open, 'Anfrage vor 20 s: bleibt offen');
  clock.advance(10_001);
  assert.ok(!cap.open, '30 s ohne Anfrage: geschlossen');
  assert.equal(fake.calls.close, 1);
  await cap.capture(BAND);
  assert.equal(opened, 2, 'bei Bedarf wieder geöffnet');
  assert.deepEqual(logs, [['INFO', 'Schnelle Aufnahme aktiv (GDI)']], 'Meldung nur einmal');
  cap.close();
  assert.ok(!cap.open);
});

test('Schnelle Aufnahme: Fehler und schwarze Bilder nehmen den Screenshot, einmal im Log, später neuer Versuch', async () => {
  const clock = fakeClock();
  const screenshot = { width: 648, height: 352, channels: 3, data: Buffer.alloc(648 * 352 * 3, 7) };
  let fallbacks = 0;
  const logs = [];
  let mode = 'fehlt';
  const black = fakeScreen(pattern(1920, 1080, () => [0, 0, 0]));
  const good = fakeScreen(pattern(1920, 1080));
  let opened = 0;
  const cap = new RegionCapture({
    open: async () => {
      opened++;
      if (mode === 'fehlt') throw new Error('GetDC fehlgeschlagen');
      return mode === 'schwarz' ? black.screen : good.screen;
    },
    fallback: async (region) => {
      fallbacks++;
      assert.deepEqual(region, BAND);
      return screenshot;
    },
    log: (level, msg) => logs.push([level, msg]),
    now: clock.now,
    timers: clock.timers,
    retryMs: 60_000,
    blackLimit: 3,
  });
  // Öffnen geht nicht: Screenshot, Grund im Ergebnis, 60 s kein neuer Versuch
  let r = await cap.capture(BAND);
  assert.equal(r.method, 'Screenshot');
  assert.equal(r.note, 'GetDC fehlgeschlagen');
  assert.equal(r.data, screenshot.data);
  await cap.capture(BAND);
  assert.equal(opened, 1, 'kein neuer Versuch innerhalb von retryMs');
  assert.equal(fallbacks, 2);
  // Nach 60 s: neuer Versuch, jetzt schwarz. Einzelne schwarze Bilder: diese Anfrage per Screenshot
  mode = 'schwarz';
  clock.advance(60_000);
  r = await cap.capture(BAND);
  assert.equal(r.method, 'Screenshot');
  assert.equal(opened, 2);
  await cap.capture(BAND);
  assert.equal(black.calls.close, 0, 'zwei schwarze Bilder: noch offen');
  await cap.capture(BAND);
  assert.equal(black.calls.close, 1, 'dreimal schwarz: ausgesetzt');
  assert.equal(fallbacks, 5);
  // Wieder 60 s später: Bildschirm liefert Bilder, schneller Weg läuft wieder
  mode = 'gut';
  clock.advance(60_000);
  r = await cap.capture(BAND);
  assert.equal(r.method, 'GDI');
  assert.equal(r.note, undefined);
  assert.equal(fallbacks, 5);
  // Jede Meldung genau einmal
  const msgs = logs.map((l) => l[1]);
  assert.equal(new Set(msgs).size, msgs.length);
  assert.ok(msgs.includes('Schnelle Aufnahme ausgesetzt (GetDC fehlgeschlagen), 60 s lang Screenshot'));
  assert.ok(msgs.includes('Schnelle Aufnahme ausgesetzt (Bild mehrmals schwarz), 60 s lang Screenshot'));
  // Fehler während der Aufnahme (z. B. Grafiktreiber-Reset): Screenshot, Aufnahme geschlossen
  good.screen.grab = () => {
    throw new Error('BitBlt fehlgeschlagen');
  };
  r = await cap.capture(BAND);
  assert.equal(r.method, 'Screenshot');
  assert.equal(good.calls.close, 1);
  await assert.rejects(cap.capture({ ...BAND, x: 1500 }), /Ungültiger Bildausschnitt/);
});

test('Schnelle Aufnahme: eingefrorenes Bild erkennen (Vergleich mit Screenshot), stilles Bild seltener prüfen', async () => {
  const clock = fakeClock();
  const frozen = fakeScreen(pattern(1920, 1080));
  // Screenshot zeigt etwas anderes (das Spiel läuft weiter, nur die schnelle Aufnahme steht)
  let shot = { width: 648, height: 352, channels: 3, data: Buffer.alloc(648 * 352 * 3, 90) };
  let fallbacks = 0;
  const logs = [];
  const cap = new RegionCapture({
    open: async () => frozen.screen,
    fallback: async () => {
      fallbacks++;
      return shot;
    },
    log: (level, msg) => logs.push(msg),
    now: clock.now,
    timers: clock.timers,
    staleMs: 3000,
  });
  for (let i = 0; i < 12; i++) {
    const r = await cap.capture(BAND);
    assert.equal(r.method, 'GDI', `Bild ${i}: unter 3 s gleich, noch kein Vergleich`);
    clock.advance(250);
  }
  const r = await cap.capture(BAND);
  assert.equal(fallbacks, 1, 'nach 3 s gleichem Bild: ein Screenshot zum Vergleich');
  assert.equal(r.method, 'Screenshot');
  assert.equal(r.note, 'Bild eingefroren');
  assert.equal(frozen.calls.close, 1, 'schneller Weg ausgesetzt');
  assert.ok(logs.includes('Schnelle Aufnahme ausgesetzt (Bild eingefroren), 60 s lang Screenshot'));

  // Bild steht wirklich still (Screenshot gleich): weiter schnell, nächster Vergleich erst nach doppelter Zeit
  clock.advance(60_000);
  const img = await cap.capture(BAND);
  assert.equal(img.method, 'GDI');
  shot = { ...img, data: Buffer.from(img.data) };
  fallbacks = 0;
  const at = [];
  for (let t = 0; t < 200_000; t += 250) {
    clock.advance(250);
    const before = fallbacks;
    const x = await cap.capture(BAND);
    assert.equal(x.method, 'GDI');
    if (fallbacks > before) at.push(t + 250);
  }
  const gaps = at.slice(1).map((t, i) => t - at[i]);
  assert.deepEqual(gaps.slice(0, 4), [6000, 12000, 24000, 48000], 'Abstand verdoppelt sich');
  assert.ok(gaps.every((g) => g <= STALE_MAX_MS));
  // Sobald sich das Bild ändert, beginnt die Zählung neu
  assert.ok(frameHash(Buffer.from([1, 2, 3])) !== frameHash(Buffer.from([1, 2, 4])));
  assert.equal(meanDiff(Buffer.from([0, 10]), Buffer.from([4, 0])), 7);
  assert.equal(meanDiff(Buffer.from([0]), Buffer.from([0, 0])), Infinity);
});

test('Schnelle Aufnahme: eingefrorenes Bild auch erkannt, wenn Radar-Band und Scan-Panel abwechselnd aufgenommen werden', async () => {
  // Live lesen (Scan-Panel) und Radar teilen sich die Aufnahme. Der Vergleich läuft je Ausschnitt; mit einem einzigen
  // Fingerabdruck wäre bei abwechselnden Ausschnitten nie ein Bild "gleich" und ein Standbild bliebe unbemerkt.
  const PANEL = { x: 1152, y: 392, width: 640, height: 640 };
  const clock = fakeClock();
  const frozen = fakeScreen(pattern(1920, 1080));
  let fallbacks = 0;
  const cap = new RegionCapture({
    open: async () => frozen.screen,
    fallback: async (region) => {
      fallbacks++;
      return { width: region.width, height: region.height, channels: 3, data: Buffer.alloc(region.width * region.height * 3, 90) };
    },
    log: () => {},
    now: clock.now,
    timers: clock.timers,
    staleMs: 3000,
  });
  const methods = [];
  for (let i = 0; i < 20; i++) {
    methods.push((await cap.capture(i % 2 ? PANEL : BAND)).method);
    clock.advance(250);
  }
  assert.ok(fallbacks >= 1, 'Standbild erkannt');
  assert.ok(methods.includes('Screenshot'));
  assert.equal(frozen.calls.close, 1);
});

test('Schnelle Aufnahme: Ultrawide 32:9 liefert das Band so hoch wie der alte Weg (unten abgeschnitten)', async () => {
  const fake = fakeScreen(pattern(5120, 1440));
  const cap = new RegionCapture({ open: async () => fake.screen, fallback: async () => assert.fail('kein Rückfall'), log: () => {} });
  const r = await cap.capture(BAND);
  assert.deepEqual([r.method, r.width, r.height, r.data.length], ['GDI', 648, 310, 648 * 310 * 3]);
  cap.close();
});

test('Live-Takt: etwa 4 Bilder/s, höchstens ein Viertel CPU-Kern, Screenshot wie früher', () => {
  assert.deepEqual(DEFAULT_LIVE_PACING, { intervalMs: 250, minPauseMs: 120, cpuShare: 0.25 });
  // Config signatureIntervalMs: fehlt -> 250, zu klein -> 100, alter Wert 800 bleibt
  assert.equal(liveInterval(undefined), 250);
  assert.equal(liveInterval('x'), 250);
  assert.equal(liveInterval(20), MIN_INTERVAL_MS);
  assert.equal(liveInterval(800), 800);
  const p = (wall, cpu, interval = 250, screenshot = false) => livePause(wall, cpu, { ...DEFAULT_LIVE_PACING, intervalMs: interval }, screenshot);
  // Billiges Bild (40 ms CPU): Takt 250 ms, Mindestpause 120 ms
  assert.equal(p(40, 30), 210);
  assert.equal(p(140, 30), 120);
  // Typisches Bild: 80 ms CPU -> nach 320 ms ab Beginn, also 240 ms Pause (Anteil genau 25 %)
  assert.equal(p(80, 80), 240);
  // Teures Bild (400 ms CPU): wartet entsprechend länger
  assert.equal(p(420, 400), 1180);
  for (const [wall, cpu] of [[10, 5], [80, 80], [100, 95], [420, 400], [900, 300]]) {
    const pause = p(wall, cpu);
    assert.ok(cpu / (wall + pause) <= 0.25 + 1e-9, `${wall}/${cpu}: höchstens 25 % CPU`);
    assert.ok(pause >= 120);
  }
  // Längeres Intervall aus der Config gilt weiter
  assert.equal(p(80, 60, 800), 720);
  // Bild per Screenshot (langsamer Weg): mindestens die alte Pause
  assert.equal(p(787, 78, 250, true), SCREENSHOT_MIN_PAUSE_MS);
  // Fehlgeschlagenes Bild (z. B. Screenshot-Rückfall wirft nach ~700 ms im Hauptprozess, Server-CPU ~0): nicht nach
  // 120 ms gleich wieder, sondern 600 ms, bei weiteren Fehlern doppelt so lang bis 5 s
  assert.equal(livePause(700, 1, DEFAULT_LIVE_PACING, false, 1), 600);
  assert.equal(livePause(700, 1, DEFAULT_LIVE_PACING, false, 2), 1200);
  assert.equal(livePause(700, 1, DEFAULT_LIVE_PACING, false, 3), 2400);
  assert.equal(livePause(10_000, 1, DEFAULT_LIVE_PACING, false, 50), ERROR_MAX_PAUSE_MS);
  assert.equal(livePause(700, 1, DEFAULT_LIVE_PACING, false, 0), 120, 'ohne Fehler wie gehabt');

  const rate = new FrameRate(5000);
  assert.equal(rate.fps(0), 0);
  for (let t = 0; t <= 4000; t += 250) rate.add(t);
  assert.equal(rate.fps(4000), 4);
  assert.equal(rate.fps(10_000), 0, 'lange kein Bild: 0');
});
