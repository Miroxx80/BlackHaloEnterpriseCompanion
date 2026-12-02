import { test } from 'node:test';
import assert from 'node:assert/strict';
import { profileLabel } from '../web/profileHints.js';

test('profileLabel', () => {
  assert.equal(profileLabel({ profile: 'ptu', label: 'PTU', dataVersion: '5.0' }), 'PTU 5.0');
  assert.equal(profileLabel({ profile: 'live', label: 'LIVE', dataVersion: '4.10' }), 'LIVE 4.10');
  assert.equal(profileLabel(null), '');
});
