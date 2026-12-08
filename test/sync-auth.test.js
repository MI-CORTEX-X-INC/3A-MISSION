const test = require('node:test');
const assert = require('node:assert/strict');
const { createSession, sessionValid, syncProfileId } = require('../lib/sync-auth');

function requestWithCookie(token) {
  return { headers: { cookie: '__Host-3a_sync_session=' + token } };
}

test('signed sync session validates only with its SYNC_KEY', () => {
  const token = createSession('test-sync-key');
  assert.equal(sessionValid(requestWithCookie(token), 'test-sync-key'), true);
  assert.equal(sessionValid(requestWithCookie(token), 'wrong-sync-key'), false);
  assert.equal(sessionValid(requestWithCookie(token + 'x'), 'test-sync-key'), false);
});

test('sync profile namespace is stable and isolated by SYNC_KEY', () => {
  assert.equal(syncProfileId('test-sync-key'), syncProfileId('test-sync-key'));
  assert.notEqual(syncProfileId('test-sync-key'), syncProfileId('another-sync-key'));
});
