const Ably = require('ably');

function channelName(profileId) {
  return '3a-mission-sync-v1-' + profileId;
}

async function createTokenRequest(apiKey, profileId) {
  const channel = channelName(profileId);
  const client = new Ably.Rest({ key: apiKey, clientId: profileId });
  const tokenRequest = await client.auth.createTokenRequest({
    capability: JSON.stringify({ [channel]: ['subscribe'] }),
    ttl: 60 * 60 * 1000,
  });
  return { channel, tokenRequest };
}

async function publishChange(apiKey, profileId, change) {
  if (!apiKey) return false;
  const client = new Ably.Rest({ key: apiKey, clientId: profileId });
  await client.channels.get(channelName(profileId)).publish('sync-change', change);
  return true;
}

module.exports = { createTokenRequest, publishChange };
