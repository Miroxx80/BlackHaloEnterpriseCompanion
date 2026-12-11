// Aufladen gehaltener Knöpfe: Beginn und Ende der Füllung, ohne Browser (eigene Uhr, nachgebaute Zeitgeber).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCharge } from '../dist/modules/controls/ui/charge.js';

/** Füllungen mit eigener Uhr. log: Aufrufe in Reihenfolge, wait(ms): Uhr und Zeitgeber gemeinsam weiterstellen. */
function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const log = [];
  let time = 1000;
  const charge = createCharge({ show: (id) => log.push(`show ${id}`), hide: (id) => log.push(`hide ${id}`), now: () => time });
  const wait = (ms) => {
    for (let i = 0; i < ms; i++) {
      time += 1;
      t.mock.timers.tick(1);
    }
  };
  return { charge, log, wait, done: (name = 'done') => () => log.push(name) };
}

test('Füllung beginnt: show einmal, progress zählt mit und endet bei ms', (t) => {
  const { charge, log, wait } = setup(t);
  assert.equal(charge.progress('a'), null);
  charge.start('a', 500);
  assert.deepEqual(charge.progress('a'), { ms: 500, elapsed: 0 });
  wait(200);
  assert.deepEqual(charge.progress('a'), { ms: 500, elapsed: 200 });
  assert.equal(charge.progress('b'), null);
  wait(400);
  assert.deepEqual(charge.progress('a'), { ms: 500, elapsed: 500 });
  assert.deepEqual(log, ['show a']);
});

test('finish nach dem Vollwerden: sofort hide, dann done', (t) => {
  const { charge, log, wait, done } = setup(t);
  charge.start('a', 500);
  wait(520);
  charge.finish('a', done());
  assert.deepEqual(log, ['show a', 'hide a', 'done']);
  assert.equal(charge.progress('a'), null);
  wait(5000);
  assert.deepEqual(log, ['show a', 'hide a', 'done']);
});

test('finish vor dem Vollwerden wartet, dann genau ein done', (t) => {
  const { charge, log, wait, done } = setup(t);
  charge.start('a', 500);
  wait(10);
  charge.finish('a', done());
  wait(489);
  assert.deepEqual(log, ['show a']);
  assert.deepEqual(charge.progress('a'), { ms: 500, elapsed: 499 });
  wait(1);
  assert.deepEqual(log, ['show a', 'hide a', 'done']);
  wait(5000);
  assert.deepEqual(log, ['show a', 'hide a', 'done']);
});

test('finish ohne Füllung: sofort done, kein hide', (t) => {
  const { charge, log, done } = setup(t);
  charge.finish('a', done());
  assert.deepEqual(log, ['done']);
});

test('stop: sofort weg, ein wartendes done kommt nie', (t) => {
  const { charge, log, wait, done } = setup(t);
  charge.start('a', 500);
  wait(100);
  charge.finish('a', done());
  wait(100);
  charge.stop('a');
  assert.deepEqual(log, ['show a', 'hide a']);
  assert.equal(charge.progress('a'), null);
  charge.stop('a');
  wait(5000);
  assert.deepEqual(log, ['show a', 'hide a']);
});

test('Zweites start: wartendes done verfällt, die Füllung beginnt von vorn', (t) => {
  const { charge, log, wait, done } = setup(t);
  charge.start('a', 500);
  wait(10);
  charge.finish('a', done('alt'));
  wait(90);
  charge.start('a', 500);
  assert.deepEqual(charge.progress('a'), { ms: 500, elapsed: 0 });
  wait(499);
  assert.deepEqual(log, ['show a', 'show a']);
  charge.finish('a', done('neu'));
  wait(1);
  assert.deepEqual(log, ['show a', 'show a', 'hide a', 'neu']);
  wait(5000);
  assert.deepEqual(log, ['show a', 'show a', 'hide a', 'neu']);
});

test('Notbremse: Ohne finish verschwindet die Füllung 3000 ms nach dem Vollwerden, ohne done', (t) => {
  const { charge, log, wait } = setup(t);
  charge.start('a', 500);
  wait(3499);
  assert.deepEqual(log, ['show a']);
  wait(1);
  assert.deepEqual(log, ['show a', 'hide a']);
  assert.equal(charge.progress('a'), null);
});

test('clear: alle Füllungen weg, kein Zeitgeber läuft weiter', (t) => {
  const { charge, log, wait, done } = setup(t);
  const open = new Set();
  const { setTimeout: set, clearTimeout: clear } = globalThis;
  t.mock.method(globalThis, 'setTimeout', (...args) => {
    const timer = set(...args);
    open.add(timer);
    return timer;
  });
  t.mock.method(globalThis, 'clearTimeout', (timer) => {
    open.delete(timer);
    clear(timer);
  });
  charge.start('a', 500);
  charge.start('b', 800);
  charge.finish('b', done());
  assert.equal(open.size, 2);
  charge.clear();
  assert.equal(open.size, 0);
  assert.deepEqual(log, ['show a', 'show b', 'hide a', 'hide b']);
  assert.equal(charge.progress('a'), null);
  assert.equal(charge.progress('b'), null);
  wait(5000);
  assert.deepEqual(log, ['show a', 'show b', 'hide a', 'hide b']);
});
