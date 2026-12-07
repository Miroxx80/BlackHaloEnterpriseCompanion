import { test } from 'node:test';
import assert from 'node:assert/strict';
import { profileLabel, profileHints } from '../web/profileHints.js';

test('profileLabel', () => {
  assert.equal(profileLabel({ profile: 'ptu', label: 'PTU', dataVersion: '5.0' }), 'PTU 5.0');
  assert.equal(profileLabel({ profile: 'live', label: 'LIVE', dataVersion: '4.10' }), 'LIVE 4.10');
  assert.equal(profileLabel(null), '');
});

const LIVE = { profile: 'live', label: 'LIVE', dataVersion: '4.10', languagePack: 'standard' };
const PTU = { profile: 'ptu', label: 'PTU', dataVersion: '5.0', languagePack: 'standard' };
const BUILD = '4.10.3-LIVE.13165946';
test('LIVE mit Standard-Sprachpaket: keine Hinweise (wie heute)', () => {
  assert.deepEqual(profileHints(LIVE, { dataBuild: BUILD, ocr: true }), []);
});
test('PTU 5.0 mit Daten 4.10: Spieldaten-Hinweis', () => {
  assert.deepEqual(profileHints(PTU, { dataBuild: BUILD }), ['Spieldaten 4.10, Profil PTU 5.0: Werte können abweichen']);
});
test('StarStrings: Hinweis nur mit OCR', () => {
  const ss = { ...LIVE, languagePack: 'starstrings' };
  assert.deepEqual(profileHints(ss, { dataBuild: BUILD, ocr: true }), ['Texterkennung ist auf das Standard-Sprachpaket gelernt']);
  assert.deepEqual(profileHints(ss, { dataBuild: BUILD }), []);
});
test('ohne Profil (Hub) oder ohne Build: nichts', () => {
  assert.deepEqual(profileHints(null, { dataBuild: BUILD, ocr: true }), []);
  assert.deepEqual(profileHints(PTU, { dataBuild: '' }), []);
});
