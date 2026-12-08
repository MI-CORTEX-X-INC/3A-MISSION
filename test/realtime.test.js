const test = require('node:test');
const assert = require('node:assert/strict');
const { createTokenRequest } = require('../lib/realtime');

test('Ably client token is limited to subscribing to one profile channel', async () => {
  const profileId = 'a'.repeat(64);
  const result = await createTokenRequest('test.123:ZmFrZXNlY3JldA==', profileId);
  assert.equal(result.channel, '3a-mission-sync-v1-' + profileId);
  assert.deepEqual(JSON.parse(result.tokenRequest.capability), {
    [result.channel]: ['subscribe'],
  });
  assert.equal(result.tokenRequest.ttl, 60 * 60 * 1000);
});
