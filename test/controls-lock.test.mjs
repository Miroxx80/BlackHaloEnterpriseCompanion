// Zeigersperre der Controls-Seite: Nach dem Bearbeiten löst kein Finger versehentlich einen Tastendruck aus.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPressLock } from '../dist/modules/controls/ui/pressLock.js';

/** Sperre mit eigenem EventTarget und eigener Uhr, anfangs im Bearbeitungsmodus. */
function setup() {
  const target = new EventTarget();
  const s = { editing: true, time: 0 };
  const lock = createPressLock({ isEditing: () => s.editing, target, now: () => s.time });
  const pointer = (type, pointerId, time) => {
    s.time = time;
    target.dispatchEvent(Object.assign(new Event(type), { pointerId }));
  };
  const finish = (time) => {
    s.time = time;
    s.editing = false;
    lock.release();
  };
  const lockedAt = (time) => {
    s.time = time;
    return lock.locked();
  };
  return { lock, pointer, finish, lockedAt };
}

test('Sperre nach dem Bearbeiten: Zeiger ist noch unten', () => {
  for (const end of ['pointerup', 'pointercancel']) {
    const { pointer, finish, lockedAt } = setup();
    pointer('pointerdown', 1, 500);
    finish(1000);
    assert.equal(lockedAt(1700), true, 'Zeiger noch unten');
    pointer(end, 1, 2000);
    assert.equal(lockedAt(2599), true, end);
    assert.equal(lockedAt(2600), false, end);
  }
});
test('Sperre nach dem Bearbeiten: ohne Zeiger', () => {
  const { finish, lockedAt } = setup();
  finish(1000);
  assert.equal(lockedAt(1599), true);
  assert.equal(lockedAt(1600), false);
});
test('Verlorener Zeiger sperrt höchstens 15 s', () => {
  const { pointer, finish, lockedAt } = setup();
  pointer('pointerdown', 1, 500);
  finish(1000);
  assert.equal(lockedAt(15500), true);
  assert.equal(lockedAt(15501), false);
});
test('Zeiger außerhalb des Bearbeitens sperrt nicht', () => {
  const { pointer, finish, lockedAt } = setup();
  finish(1000);
  pointer('pointerdown', 1, 2000);
  assert.equal(lockedAt(2000), false);
  pointer('pointerup', 1, 2100);
  assert.equal(lockedAt(2100), false);
});
test('Derselbe Zeiger setzt neu auf: alter Eintrag ist erledigt', () => {
  const { pointer, finish, lockedAt } = setup();
  pointer('pointerdown', 1, 500);
  finish(1000);
  pointer('pointerdown', 1, 2000);
  assert.equal(lockedAt(2000), false);
});
test('destroy: reagiert nicht mehr auf Zeiger', () => {
  const { lock, pointer, finish, lockedAt } = setup();
  lock.destroy();
  pointer('pointerdown', 1, 500);
  finish(1000);
  assert.equal(lockedAt(1600), false);
});
test('Kurze Sperre nach dem Seitenwechsel verkürzt eine laufende nicht', () => {
  const { lock, finish, lockedAt } = setup();
  finish(1000); // bis 1600
  lock.release(300);
  assert.equal(lockedAt(1599), true);
  assert.equal(lockedAt(1600), false);
  lock.release(300);
  assert.deepEqual([lockedAt(1899), lockedAt(1900)], [true, false]);
});
